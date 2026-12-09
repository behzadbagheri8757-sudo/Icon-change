/* V2 independent candidate generator (shadow). Source: purchase events from invoices only.
 * - Identity: productKey = 'family:<analysisGroupId>' if grouped, else 'product:<productId>'.
 * - One consolidated candidate per (customer, productKey) carrying all causes and their evidence.
 * - Needs >= 3 purchases in the identity family (no candidates from one-off buys).
 * - Bulk one-off buys (qty > 2.5 x median) are excluded from cycle statistics only.
 * - Stock estimate: remaining = lastQty / dailyUse - daysSinceLast. If > 0 the customer is probably still stocked:
 *   repurchase pressure is suppressed (candidate flagged, not promoted).
 * - Complementary products are NOT generated here: no co-purchase evidence model exists yet (reported as a gap).
 * Pure function: no writes, no CRM access.
 */
(function (global) {
  'use strict';
  var DAY = 864e5;
  // Documented exceptions approved by the seller (name-based, with provenance). They bypass the share gate and are marked advisory.
  var EXCEPTIONS = [
    { customer: 'خشکبار یوکا', product: 'چیتی خمین', reason: 'کاهش/توقف منظم چیتی خمین؛ فاصله‌ی خرید ناپایدار', createdAt: '2026-12-06', reviewAt: '2027-01-06' },
    { customer: 'چلک مارکت', product: 'عدس روس', reason: 'کاهش/توقف عدس روس؛ فاصله‌ی خرید ناپایدار', createdAt: '2026-12-06', reviewAt: '2027-01-06' }
  ];
  // EXPERIMENTAL (not validated): customer-level erratic-demand gate. Threshold 0.7 follows Syntetos-Boylan's
  // CV^2 >= 0.49 but is not validated on independent data. Set experimentalErraticGate:false to disable.
  var CFG = { experimentalErraticGate: true, customerErraticCv: 0.70, minPeriods: 3, familyValueDrop: 0.30, minPurchases: 3, bulkMult: 2.5, repurchaseFrom: 0.8, overdueAt: 1.5, minWindowDays: 14, maxWindowDays: 60,
              relDecline: 0.30, stockGuard: true, minInvoices: 4, shareMin: 0.03, shareWindowDays: 180,
              nonCustomerNames: ['متفرقه'], excludeFirstCustomerPurchaseDate: false };
  function t(d) { return new Date(d).getTime(); }
  function median(a) { if (!a.length) return null; var s = a.slice().sort(function (x, y) { return x - y; }); var m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
  function gapsOf(dates) { var g = []; for (var i = 1; i < dates.length; i++) g.push((t(dates[i]) - t(dates[i - 1])) / DAY); return g; }
  function cvOf(a) { if (!a.length) return 99; var m = a.reduce(function (x, y) { return x + y; }, 0) / a.length; if (!m) return 99; var sd = Math.sqrt(a.reduce(function (x, y) { return x + (y - m) * (y - m); }, 0) / a.length); return sd / m; }

  // Customer-level demand regularity: CV of the customer's invoice gaps over the last 180 days.
  // Syntetos-Boylan: CV^2 >= 0.49 (CV >= 0.7) is erratic demand, where product-cycle timing is not reliable.
  function customerInvoiceCv(invoices, today) {
    var now = t(today), dates = Object.create(null);
    invoices.forEach(function (i) { var age = (now - t(i.date)) / DAY; if (age >= 0 && age <= 180) dates[i.date] = true; });
    var ds = Object.keys(dates).sort(); if (ds.length < 4) return null;
    return cvOf(gapsOf(ds));
  }
  function exceptionFor(customerName, memberNames) {
    if (!customerName) return null;
    return EXCEPTIONS.filter(function (e) { return e.customer === customerName && memberNames.indexOf(e.product) >= 0; })[0] || null;
  }
  function identity(products, productId) {
    var p = products.filter(function (x) { return x.id === productId; })[0];
    var g = p && p.analysisGroupId;
    if (g) return { productKey: 'family:' + g, analysisGroupId: g, members: products.filter(function (x) { return x.analysisGroupId === g; }).map(function (x) { return x.id; }) };
    return { productKey: 'product:' + productId, analysisGroupId: null, members: [productId] };
  }
  function purchaseEvents(invoices, members) {
    var set = new Set(members), out = [];
    invoices.forEach(function (i) {
      var its = (i.items || []).filter(function (it) { return set.has(it.productId) && it.qty > 0; });
      if (!its.length) return;
      out.push({ date: i.date, period: String(i.date).slice(0, 7), qty: its.reduce(function (s, it) { return s + it.qty; }, 0),
                 value: its.reduce(function (s, it) { return s + it.qty * (it.price || 0); }, 0), productIds: its.map(function (it) { return it.productId; }) });
    });
    return out.sort(function (a, b) { return String(a.date).localeCompare(String(b.date)); });
  }
  // Agreed rule: >= 3 valid purchases in >= 3 DIFFERENT purchase cycles of the same product.
  // Cycles are the product's own median interval (bulk buys excluded). Three purchases one cycle apart
  // cover two intervals, i.e. three cycles: span / median >= 2. Invoices and lines are never counted.
  function validPeriods(ps, cfg) {
    var dates = Object.create(null); ps.forEach(function (p) { dates[p.date] = true; });
    var distinct = Object.keys(dates).length;
    if (distinct < 3) return 0;
    var qs = ps.map(function (p) { return p.qty; }).sort(function (a, b) { return a - b; });
    var medQ = qs.length ? qs[Math.floor(qs.length / 2)] : 0;
    var cyc = ps.filter(function (p) { return !(medQ > 0 && p.qty > cfg.bulkMult * medQ); });
    var gaps = gapsOf(cyc.map(function (p) { return p.date; }));
    var med = median(gaps);
    if (!med) return 0;
    var span = (t(ps[ps.length - 1].date) - t(ps[0].date)) / DAY;
    return Math.floor(span / med) + 1;       // cycles touched by the purchase sequence
  }
  function valueInWindow(ps, today, lo, hi) {
    var now = t(today);
    return ps.filter(function (p) { var x = t(p.date); return x > now - hi * DAY && x <= now - lo * DAY; })
             .reduce(function (s, p) { return s + p.value; }, 0);
  }
  function valueDropOneCycle(ps, today, med) {
    var W = Math.min(60, Math.max(14, Math.round(med || 0)));
    if (!W) return null;
    var now = t(today);
    var cur = ps.filter(function (p) { var x = t(p.date); return x > now - W * DAY && x <= now; });
    var prv = ps.filter(function (p) { var x = t(p.date); return x > now - 2 * W * DAY && x <= now - W * DAY; });
    // A value trend needs a baseline of at least two orders; one order vs one order is not a trend.
    if (!cur.length || prv.length < 2) return null;
    var vc = cur.reduce(function (s, p) { return s + p.value; }, 0), vp = prv.reduce(function (s, p) { return s + p.value; }, 0);
    if (!(vp > 0) || cur.length < prv.length) return null;
    var drop = 1 - vc / vp;
    return drop >= 0.30 ? { drop: drop, currentValue: vc, previousValue: vp, currentCount: cur.length, previousCount: prv.length, windowDays: W } : null;
  }
  function windowSum(ps, today, lo, hi, kind) {
    var now = t(today);
    return ps.filter(function (p) { var x = t(p.date); return x > now - hi * DAY && x <= now - lo * DAY; })
             .reduce(function (s, p) { return s + (kind === 'qty' ? p.qty : 1); }, 0);
  }

  function evaluateIdentity(ps, today, cfg, crmLast) {
    var dates = ps.map(function (p) { return p.date; });
    var qtys = ps.map(function (p) { return p.qty; });
    var medQty = median(qtys) || 0;
    var cyc = ps.filter(function (p) { return !(medQty > 0 && p.qty > cfg.bulkMult * medQty); });
    var cycGaps = gapsOf(cyc.map(function (p) { return p.date; }));
    var med = median(cycGaps), cv = cvOf(cycGaps);
    var last = ps[ps.length - 1];
    var sinceLast = (t(today) - t(crmLast || last.date)) / DAY;   // CRM last date when available (returns netted)
    var out = { count: ps.length, medQty: medQty, median: med, cv: cv, lastDate: last.date, lastQty: last.qty, sinceLast: sinceLast, causes: [], evidence: {} };
    out.sinceLast = sinceLast;
    if (!med) return out;                                        // no cycle evidence yet
    var dailyUse = medQty / med;
    var remaining = dailyUse > 0 ? last.qty / dailyUse - sinceLast : null;
    out.evidence.dailyUse = dailyUse; out.evidence.remainingDays = remaining;
    out.likelyStocked = cfg.stockGuard && remaining != null && remaining > 0;
    out.evidence.proposeFrom = (function () { var d = Math.max(cfg.repurchaseFrom * med, remaining != null && remaining > 0 ? remaining : 0); return new Date(t(last.date) + d * DAY).toISOString().slice(0, 10); })();
    // cause 1: repurchase timing (not overdue, not stocked)
    var ratio = sinceLast / med;
    if (ratio >= cfg.repurchaseFrom && ratio < cfg.overdueAt && !out.likelyStocked) out.causes.push({ cause: 'REPURCHASE_DUE', ratio: ratio });
    // cause 2: overdue beyond cycle (delay / stop territory)
    if (ratio >= cfg.overdueAt) out.causes.push({ cause: 'OVERDUE', ratio: ratio, stocked: !!out.likelyStocked });
    // cause 3: real decline in the current window (absolute AND relative), window = 2 cycles
    var W = Math.min(cfg.maxWindowDays, Math.max(cfg.minWindowDays, Math.round(2 * med)));
    var lowFreq = med >= 21;
    // Family value confirmation: the family's total value must also fall. If only the mix moved (substitution), no decline.
    var vCur = valueInWindow(ps, today, 0, W), vPrv = valueInWindow(ps, today, W, 2 * W);
    var familyValueDrop = vPrv > 0 ? 1 - vCur / vPrv : 0;
    out.evidence.familyValue = { current: vCur, previous: vPrv, drop: familyValueDrop, windowDays: W };
    var valueConfirmed = familyValueDrop >= cfg.familyValueDrop;
    ['freq', 'qty'].forEach(function (kind) {
      var absMin = kind === 'qty' ? 2 * (medQty || 1) : (lowFreq ? 1 : 2);
      var cur = windowSum(ps, today, 0, W, kind), prv = windowSum(ps, today, W, 2 * W, kind);
      var dec = prv - cur, rel = prv > 0 ? dec / prv : 0;
      if (dec >= absMin && rel >= cfg.relDecline) {
        if (valueConfirmed) out.causes.push({ cause: 'DECLINE_' + kind.toUpperCase(), current: cur, previous: prv, absMin: absMin, rel: rel, windowDays: W, familyValueDrop: familyValueDrop });
        else out.evidence.substitutionShift = { kind: kind, countOrQtyDrop: rel, familyValueDrop: familyValueDrop };   // mix moved, family did not fall
      }
    });
    // cause 4: basket drop (family stopped after regular buying)
    if (out.count >= 4 && sinceLast > 2 * med && sinceLast > 45) out.causes.push({ cause: 'BASKET_DROP', sinceLast: sinceLast });
    // cause 5 (C5b): two purchases only, with a >=14-day gap and overdue beyond 1.5x that gap -> advisory stop check
    if (out.count === 2) {
      var gap2 = (t(ps[1].date) - t(ps[0].date)) / DAY;
      out.lastGap = gap2;
      if (gap2 >= 14 && sinceLast > 1.5 * gap2) out.causes.push({ cause: 'LOW_FREQ_OVERDUE', gap: gap2, sinceLast: sinceLast, advisory: true });
    }
    // cause 6 (C8): count stable, value fell >=30% over one cycle -> advisory value check
    var vd = valueDropOneCycle(ps, today, med);
    if (vd && !out.causes.some(function (c) { return /DECLINE/.test(c.cause); })) out.causes.push(Object.assign({ cause: 'VALUE_DROP', advisory: true }, vd));
    return out;
  }

  /** build(input): input = { customerId, invoices, products, today } -> consolidated candidates (one per productKey). */
  function build(input) {
    var cfg = Object.assign({}, CFG, input.config || {});
    var crm = input.crm || null;                     // BagheriIntelligenceV2CrmAdapter instance (optional)
    var products = input.products || [], allCustomerInvoices = (input.invoices || []).filter(function (i) { return String(i.customerId) === String(input.customerId); });
    var baseline = { mode: 'full_history', excludedFirstPurchaseDate: null, excludedInvoiceCount: 0 };
    if (cfg.excludeFirstCustomerPurchaseDate === true && allCustomerInvoices.length) {
      var firstDate = allCustomerInvoices.map(function (i) { return String(i.date || '').slice(0, 10); }).filter(Boolean).sort()[0];
      if (firstDate) { baseline.mode = 'exclude_first_customer_purchase_date'; baseline.excludedFirstPurchaseDate = firstDate; }
    }
    var invoices = baseline.excludedFirstPurchaseDate ? allCustomerInvoices.filter(function (i) {
      if (String(i.date || '').slice(0, 10) !== baseline.excludedFirstPurchaseDate) return true;
      baseline.excludedInvoiceCount++; return false;
    }) : allCustomerInvoices.slice();
    var today = input.today || new Date().toISOString().slice(0, 10);
    var seen = Object.create(null), out = [], rejected = [];
    var byId = Object.create(null); products.forEach(function (p) { byId[p.id] = p; });
    // Caller-level rules agreed in the alert policy: non-customer entities and minimum sales history.
    if (cfg.nonCustomerNames.indexOf(input.customerName) >= 0) return { candidates: [], rejected: [{ reason: 'non_customer' }], gaps: ['complementary_products_not_implemented'], baseline: baseline };
    if (invoices.length < cfg.minInvoices) return { candidates: [], rejected: [{ reason: 'insufficient_sales_history', invoices: invoices.length }], gaps: ['complementary_products_not_implemented'], baseline: baseline };
    var erraticCv = customerInvoiceCv(invoices, today);
    var erratic = cfg.experimentalErraticGate && erraticCv != null && erraticCv >= cfg.customerErraticCv;
    var nowMs = t(today), shareDen = 0, shareNum = Object.create(null);
    invoices.forEach(function (i) {
      var age = nowMs - t(i.date); if (age < 0 || age > cfg.shareWindowDays * DAY) return;
      (i.items || []).forEach(function (it) { if (!(it.qty > 0)) return; var v = it.qty * (it.price || 0); shareDen += v; shareNum[it.productId] = (shareNum[it.productId] || 0) + v; });
    });
    products.forEach(function (p) {
      var idn = identity(products, p.id);
      if (seen[idn.productKey]) return;
      seen[idn.productKey] = true;
      var ps = purchaseEvents(invoices, idn.members);
      if (ps.length === 0) return;
      if (erratic) { rejected.push({ productKey: idn.productKey, reason: 'erratic_customer_demand', customerCv: +erraticCv.toFixed(2) }); return; }
      var isExc = !!exceptionFor(input.customerName, idn.members.map(function (id) { return byId[id] && byId[id].name; }));
      // Purchase history: single product -> CRM customerProductPurchaseHistory (returns netted); family -> union of members.
      var hist = crm ? crm.productHistory(input.customerId).byProduct : null;
      var crmRows = hist ? idn.members.map(function (id) { return hist[id]; }).filter(Boolean) : [];
      var crmLast = crmRows.length ? crmRows.map(function (r) { return r.lastDate; }).sort().slice(-1)[0] : null;
      var crmDays = crmRows.length ? (idn.analysisGroupId ? null : crmRows[0].purchaseDayCount) : null;
      var history = { source: crm ? (crmRows.length ? 'CRM' : 'CRM-missing-row') : 'V2-invoices', crmPurchaseDays: crmDays, v2Purchases: ps.length, crmLastDate: crmLast };
      if (crmDays != null && crmDays < cfg.minPeriods) { rejected.push({ productKey: idn.productKey, reason: 'insufficient_purchase_days_crm', crmPurchaseDays: crmDays }); return; }
      var periods = validPeriods(ps, cfg);
      if (periods < cfg.minPeriods && ps.length !== 2) { rejected.push({ productKey: idn.productKey, reason: 'insufficient_purchase_periods', periods: periods, purchases: ps.length }); return; }
      if ((nowMs - t(ps[ps.length - 1].date)) / DAY <= 7) { rejected.push({ productKey: idn.productKey, reason: 'recent_purchase' }); return; }   // R4 (v176: sinceLast <= 7)
      // Share gate (agreed): the identity family must hold >= shareMin of the customer's value in the window.
      var famValue = idn.members.reduce(function (s, id) { return s + (shareNum[id] || 0); }, 0);
      var share = shareDen > 0 ? famValue / shareDen : 0;
      if (!isExc && share < cfg.shareMin) { rejected.push({ productKey: idn.productKey, reason: 'below_share_threshold', share: share }); return; }
      var ev = evaluateIdentity(ps, today, cfg, crmLast);
      // v176: with fewer than 3 purchases only the stop-type C5b check may pass (R3 blocks everything else).
      if (ps.length === 2) ev.causes = ev.causes.filter(function (c) { return c.cause === 'LOW_FREQ_OVERDUE'; });
      if (periods < cfg.minPeriods && ps.length !== 2) ev.causes = [];
      // STOP suppresses repurchase/decline pressure on the same identity (a stopped family is not re-pitched as 'due').
      var stopped = ev.causes.some(function (c) { return c.cause === 'BASKET_DROP' || c.cause === 'LOW_FREQ_OVERDUE'; });
      if (stopped) ev.causes = ev.causes.filter(function (c) { return c.cause !== 'REPURCHASE_DUE' && !/DECLINE/.test(c.cause); });
      // Contract rule: a repurchase opportunity may not be raised by the mere passage of days.
      // REPURCHASE_DUE is only kept as supporting evidence when another behavioural cause (decline / overdue) is present.
      var behavioural = ev.causes.some(function (c) { return c.cause !== 'REPURCHASE_DUE'; });
      if (!behavioural) ev.causes = ev.causes.filter(function (c) { return c.cause !== 'REPURCHASE_DUE'; });
      if (!ev.causes.length) { rejected.push({ productKey: idn.productKey, reason: 'no_cause', medianCycleDays: ev.median, sinceLastDays: ev.sinceLast, purchases: ps.length }); return; }
      var stock = null;
      if (crm) {
        var avail = idn.members.map(function (id) { return crm.availableQty(id); });
        var known = avail.filter(function (a) { return a.value != null; });
        // Unknown stock is NOT assumed sellable: sellable is true / false / null (null = unknown).
        stock = { availableQty: known.reduce(function (s, a) { return s + a.value; }, 0), source: known.length ? known[0].source : avail[0].source,
                  sellable: known.length ? known.some(function (a) { return a.value > 0; }) : null };
      }
      var PRI = ['OVERDUE', 'DECLINE_FREQ', 'DECLINE_QTY', 'BASKET_DROP', 'LOW_FREQ_OVERDUE', 'VALUE_DROP', 'REPURCHASE_DUE'];
      var strongest = ev.causes.slice().sort(function (a, b) { return PRI.indexOf(a.cause) - PRI.indexOf(b.cause); })[0];
      var advisory = strongest.cause === 'LOW_FREQ_OVERDUE' ? 'LOW_FREQ_CHECK' : (strongest.cause === 'VALUE_DROP' ? 'VALUE_CHECK' : null);
      var excHit = isExc;
      out.push({
        customerId: String(input.customerId), productKey: idn.productKey, analysisGroupId: idn.analysisGroupId,
        productId: idn.analysisGroupId ? null : p.id, memberIds: idn.members,
        recommendedProductId: (function () {
          var val = Object.create(null);
          ps.forEach(function (x) { x.productIds.forEach(function (pid) { val[pid] = (val[pid] || 0) + x.value; }); });
          var best = null; Object.keys(val).forEach(function (pid) { if (!best || val[pid] > val[best]) best = pid; });
          return best;
        })(),
        purchasePeriods: periods, history: history, stock: stock,
        explain: { causes: ev.causes.map(function (c) { return c.cause; }), purchases: ps.length, periods: periods,
                   sinceLastDays: ev.sinceLast, medianCycleDays: ev.median, cv: ev.cv, proposeFrom: ev.evidence.proposeFrom,
                   remainingDays: ev.evidence.remainingDays, familyValue: ev.evidence.familyValue || null,
                   substitutionShift: ev.evidence.substitutionShift || null, recommendedMember: null,
                   facts: { history: history, stock: stock } },
        category: 'V2_' + (advisory || strongest.cause), advisory: advisory, exception: excHit, type: strongest.cause === 'REPURCHASE_DUE' ? 'opportunity' : 'risk',
        status: 'active', severity: (advisory || ev.likelyStocked) ? 'low' : 'medium',
        causes: ev.causes.map(function (c) { return c.cause; }), likelyStocked: !!ev.likelyStocked,
        evidence: { purchases: ps.length, lastDate: ev.lastDate, lastQty: ev.lastQty, medianCycleDays: ev.median, cv: ev.cv,
                    sinceLastDays: ev.sinceLast, medianQty: ev.medQty, proposeFrom: ev.evidence.proposeFrom,
                    remainingDays: ev.evidence.remainingDays, causeDetail: ev.causes }
      });
    });
    return { candidates: out, rejected: rejected, gaps: ['complementary_products_not_implemented'], baseline: baseline };
  }

  global.BagheriIntelligenceV2Candidates = Object.freeze({ build: build, identity: identity, CFG: Object.freeze(CFG), EXCEPTIONS: Object.freeze(EXCEPTIONS) });
})(typeof window !== 'undefined' ? window : this);
