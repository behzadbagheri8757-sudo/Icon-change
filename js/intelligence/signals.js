/* js/intelligence/signals.js — Signal Engine (MVP, Patch-only).
   ============================================================
   READ-ONLY layer on top of the existing system:

     Existing Data (data.customers/invoices/checks/...)
           |
     Existing calc.js (customerBehavior, customerInvoices, ...)
           |
     THIS FILE (signals.js)
           |
        Signal[]

   Rules followed (per spec):
   - Does not mutate any data.
   - Does not write to IndexedDB.
   - Does not change calc.js, the DB schema, or existing UI.
   - Only reads from customerBehavior(cid) and, where explicitly
     allowed, data.checks / data.customers.
   - No PAYMENT_PATTERN_BREAK, no Cross-sell, no Basket Growth,
     no AI/ML, no invented thresholds beyond what was specified.

   Public API:
     extractCustomerSignals(cid) -> Signal[]

   Signal shape:
     {
       id, customerId, type, category, severity,
       value, unit, reason, confidence, detectedAt,
       actionable, source
     }
   ============================================================ */
'use strict';

(function (global) {

  /* ---------------------------------------------------------
     Small local helpers (kept private to this file — no
     collisions with existing globals, nothing exported besides
     extractCustomerSignals).
     --------------------------------------------------------- */

  function _nowISO() {
    // Consistent with the rest of the app's date handling (todayISO
    // is date-only); detectedAt should carry a real timestamp for
    // traceability, so use a full ISO datetime instead.
    return new Date().toISOString();
  }

  /* v117: shared reference date of the analysis context (ctx.asOfDate); without a context it is the system day. */
  function _sigToday(ctx) {
    if (typeof analysisToday === 'function') return analysisToday(ctx);
    return (typeof todayISO === 'function') ? todayISO() : localDayOf(new Date());
  }

  /* v118 (item 1) — fail-open stays; failures become traceable.
     Each (scope + message) is printed once per session; every occurrence is counted in
     global.__intelErrorCounts so tests and diagnostics can see repeats without log floods. */
  var _intelErrCounts = Object.create(null);
  function _logIntelError(scope, cid, err) {
    try {
      var msg = (err && err.message) ? String(err.message) : String(err);
      var key = scope + '|' + msg;
      var n = (_intelErrCounts[key] || 0) + 1;
      _intelErrCounts[key] = n;
      if (n === 1 && typeof console !== 'undefined' && console && console.error) {
        console.error('[intelligence] ' + scope + ' cid=' + cid + ': ' + msg);
      }
    } catch (eLog) { /* logging must never throw */ }
  }
  function _markPolicyError(list, cid, err) {
    try {
      var msg = (err && err.message) ? String(err.message) : String(err);
      Object.defineProperty(list, '_policyError', { value: msg, enumerable: false, configurable: true, writable: true });
    } catch (eMark) { /* ignore */ }
  }
  global.__intelErrorCounts = _intelErrCounts;
  function _sigDaysAgo(iso, ctx) {
    if (typeof analysisDaysAgo === 'function') return analysisDaysAgo(iso, ctx);
    return (typeof daysAgo === 'function') ? daysAgo(iso) : null;
  }

  function _round(n, dp) {
    const m = Math.pow(10, dp || 0);
    return Math.round((n + Number.EPSILON) * m) / m;
  }

  function _pctChange(from, to) {
    // ((from - to) / from) * 100  -- caller decides direction (decline vs growth)
    if (!from) return null;
    return ((from - to) / from) * 100;
  }

  function _fa(n) {
    // Persian-friendly integer for reason strings; keep plain if not finite.
    if (!isFinite(n)) return String(n);
    return String(Math.round(n));
  }

  /* P-01: sourceLevel is derived from signal category nature.
     'sku'  = Customer×SKU intelligence categories (product-scoped).
     'account' = account / visit / payment behavior categories.
     Used by Risk Engine for double-counting prevention; never removes signals. */
  var SKU_SOURCE_CATEGORIES = {
    SKU_DELAY: true,
    SKU_QUANTITY_DROP: true,
    SKU_FREQUENCY_DROP: true,
    LINE_DROP: true,
    COMBINED_SKU_DETERIORATION: true,
    MULTI_SKU_DECLINE: true,
    SKU_CHURN: true
  };

  function _sourceLevelForCategory(category) {
    return SKU_SOURCE_CATEGORIES[category] ? 'sku' : 'account';
  }

  function _mkSignal(cid, category, opts) {
    return {
      id: 'sig_' + cid + '_' + category,
      customerId: cid,
      type: opts.type,
      category: category,
      severity: opts.severity,
      value: opts.value,
      unit: opts.unit,
      reason: opts.reason,
      confidence: opts.confidence != null ? opts.confidence : 0.9,
      detectedAt: _nowISO(),
      actionable: opts.actionable !== false,
      source: opts.source || 'customerBehavior',
      sourceLevel: opts.sourceLevel || _sourceLevelForCategory(category),
      evidence: opts.evidence || null,
    };
  }

  /* ---------------------------------------------------------
     Product Analysis Group (surgical addition — see models.js/db.js
     data.analysisGroups + product.analysisGroupId).
     Distinguishes "SKU واقعاً از دست رفته" from "SKU افت کرده ولی مشتری
     SKU دیگری از همان گروه تحلیلی را خریده" — Intelligence-layer only,
     no financial/inventory/FIFO/invoice behavior touched.
     --------------------------------------------------------- */

  /** Map productId -> product object, built once per extraction call. */
  function _buildProductsByIdMap() {
    var map = Object.create(null);
    var list = (typeof data !== 'undefined' && Array.isArray(data.products)) ? data.products : [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p && p.id) map[p.id] = p;
    }
    return map;
  }

  function _analysisGroupNameById(gid) {
    if (!gid || typeof data === 'undefined' || !Array.isArray(data.analysisGroups)) return '';
    var g = data.analysisGroups.find(function (x) { return x && x.id === gid; });
    return g ? (g.name || '') : '';
  }

  /**
   * Set of productIds purchased (qty > 0) in the "late half" of the customer's
   * invoice history, using the EXACT same time split calc.js uses for
   * decliningProducts (customerBehavior): sort by date, invoice number as
   * tie-breaker, mid = Math.floor(count/2), late = second half.
   * No new threshold invented — same split, no invoiceCount gate beyond what
   * the split itself implies (an empty/short history naturally yields an
   * empty or trivial late-set).
   * Computed ONCE per extraction call (extractCustomerSignals /
   * extractWatchObservations) and passed down — never re-scanned per signal.
   */
  /* v118 (items 4, 8): the purchase invoices of a customer, valid under the shared predicate and in the
     shared order. Reference day = ctx.asOfDate (through _sigToday). */
  function _purchaseInvoicesOf(cid, ctx) {
    return purchaseInvoicesFor(cid, ctx);   /* v118 step 5: shared list (predicate + fully returned excluded) */
  }
  function _distinctPurchaseDays(list) {
    var seen = Object.create(null), n = 0;
    for (var i = 0; i < list.length; i++) {
      var d = purchaseDayOf(list[i]);
      if (d && !seen[d]) { seen[d] = true; n++; }
    }
    return n;
  }

  function _getConfirmedLateProductIds(cid, ctx) {
    var ids = Object.create(null);
    if (typeof customerInvoices !== 'function') return ids;
    var invs = _purchaseInvoicesOf(cid, ctx);
    var count = invs.length;
    var mid = Math.floor(count / 2);
    var late = invs.slice(mid);
    for (var i = 0; i < late.length; i++) {
      var items = late[i].items || [];
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        if (it && it.productId && it.qty > 0) ids[it.productId] = true;
      }
    }
    return ids;
  }

  /**
   * Group Retention rule (exact, no fuzzy matching):
   * A declined + A.analysisGroupId exists + some B in lateProductIds shares
   * that analysisGroupId + B !== A  =>  true. Any missing piece => false.
   */
  function _isGroupRetained(productIdA, productsById, lateProductIds) {
    if (!productIdA || !productsById || !lateProductIds) return false;
    var prodA = productsById[productIdA];
    var groupId = prodA ? (prodA.analysisGroupId || null) : null;
    if (!groupId) return false;
    var lateIds = Object.keys(lateProductIds);
    for (var i = 0; i < lateIds.length; i++) {
      var pidB = lateIds[i];
      if (pidB === productIdA) continue;
      var prodB = productsById[pidB];
      var groupB = prodB ? (prodB.analysisGroupId || null) : null;
      if (groupB && groupB === groupId) return true;
    }
    return false;
  }

  /* ---------------------------------------------------------
     1-3: Purchase decline / growth (based on sales30 vs salesPrev30)
     --------------------------------------------------------- */
  /* Limited-history guard (minimum caution, NOT a scientific sufficiency rule).
     With a single distinct purchase day, a sales30-vs-salesPrev30 comparison is
     not a purchase PATTERN (one old purchase always reads as a 100% drop), so it
     must not produce PURCHASE_DECLINE_* signals. Checked at generation time,
     before persistence, so previously stored occurrences cannot bypass it.
     Payment events (CHECK_BOUNCED / PAYMENT_OVERDUE) use a separate path and are
     unaffected. The Watch layer (PURCHASE_DECLINE_WATCH) still reports the raw
     drop as a non-scoring early observation. */
  var MIN_PURCHASE_DAYS_FOR_DECLINE = 2;
  /* BEHIND_PATTERN needs at least two distinct-day intervals (3 purchase days);
     one gap is not an established rhythm. */
  var MIN_DISTINCT_INTERVALS_FOR_BEHIND = 2;

  function _purchaseTrendSignals(cid, b, out) {
    if (!(b.salesPrev30 > 0)) return; // false-positive rule: no signal if no baseline
    // Distinct purchase days from customerBehavior; if that field is ever absent,
    // fall back to the invoice count (always present) instead of failing open.
    var purchaseDaysKnown = (typeof b.purchaseDayCount === 'number') ? b.purchaseDayCount
      : ((typeof b.invoiceCount === 'number') ? b.invoiceCount : null);
    var limitedPurchaseHistory = (purchaseDaysKnown != null
      && purchaseDaysKnown < MIN_PURCHASE_DAYS_FOR_DECLINE);

    const declinePct = _pctChange(b.salesPrev30, b.sales30); // positive => decline
    // growthPct: same baseline guard as decline (salesPrev30 > 0 already enforced above)
    const growthPct = ((b.sales30 - b.salesPrev30) / b.salesPrev30) * 100;

    if (!limitedPurchaseHistory && declinePct != null && declinePct >= 30) {
      out.push(_mkSignal(cid, 'PURCHASE_DECLINE_SEVERE', {
        type: 'risk',
        severity: 'critical',
        value: _round(declinePct, 1),
        unit: '%',
        reason: 'خرید ' + _fa(declinePct) + '٪ کاهش یافته است',
        confidence: 0.9,
      }));
      return; // duplication rule: severe suppresses mild
    }

    if (!limitedPurchaseHistory && declinePct != null && declinePct >= 15 && declinePct < 30) {
      out.push(_mkSignal(cid, 'PURCHASE_DECLINE_MILD', {
        type: 'risk',
        severity: 'medium',
        value: _round(declinePct, 1),
        unit: '%',
        reason: 'خرید ' + _fa(declinePct) + '٪ کاهش یافته است',
        confidence: 0.85,
      }));
    }

    if (growthPct != null && growthPct >= 20) {
      out.push(_mkSignal(cid, 'PURCHASE_GROWTH', {
        type: 'opportunity',
        severity: 'high',
        value: _round(growthPct, 1),
        unit: '%',
        reason: 'خرید ' + _fa(growthPct) + '٪ رشد داشته است',
        confidence: 0.85,
      }));
    }
  }

  /* ---------------------------------------------------------
     4: BEHIND_PATTERN — reuse existing behavior flag as-is
     --------------------------------------------------------- */
  function _behindPatternSignal(cid, b, out) {
    if (typeof b.distinctIntervalCount === 'number') {
      // Distinct-purchase-day basis: same-day invoices make no 0-day gaps, and a
      // single gap is not an established pattern.
      if (b.distinctIntervalCount < MIN_DISTINCT_INTERVALS_FOR_BEHIND) return;
      if (b.behindPatternDistinct !== true) return;
    } else if (b.behindPattern !== true) {
      return; // legacy fallback if the distinct-day fields are absent
    }
    out.push(_mkSignal(cid, 'BEHIND_PATTERN', {
      type: 'risk',
      severity: 'high',
      value: b.daysSinceLast,
      unit: 'days',
      reason: 'از الگوی معمول خرید مشتری عقب افتاده است',
      confidence: 0.85,
    }));
  }

  /* ---------------------------------------------------------
     5: CONSECUTIVE_NO_ORDER
     --------------------------------------------------------- */
  function _consecutiveNoOrderSignal(cid, b, out) {
    if (!(b.visitCount >= 2)) return; // false-positive rule
    if (!(b.consecutiveNoOrder >= 2)) return;
    out.push(_mkSignal(cid, 'CONSECUTIVE_NO_ORDER', {
      type: 'risk',
      severity: 'high',
      value: b.consecutiveNoOrder,
      unit: 'count',
      reason: _fa(b.consecutiveNoOrder) + ' ویزیت متوالی بدون سفارش',
      confidence: 0.9,
    }));
  }

  /* ---------------------------------------------------------
     6: BASKET_SHRINK
     --------------------------------------------------------- */
  function _declineEvidenceRow(p) {
    return {
      productId: p.productId, name: p.name,
      earlyQty: p.earlyQty, lateQty: p.lateQty,
      lateGrossQty: p.lateGrossQty, lateReturnQty: p.lateReturnQty, lateNetQty: p.lateNetQty,
      latePurchaseState: p.latePurchaseState,
      quantityQuality: p.quantityQuality,
      uncertaintyReasons: Array.isArray(p.uncertaintyReasons) ? p.uncertaintyReasons.slice() : []
    };
  }
  function _basketShrinkSignal(cid, b, out, productsById, lateProductIds) {
    /* v118 (item 4): the purchase-count gate counts distinct purchase days */
    if (!((typeof b.purchaseDayCount === 'number' ? b.purchaseDayCount : b.invoiceCount) >= 4)) return;
    const declining = Array.isArray(b.decliningProducts) ? b.decliningProducts : [];
    if (!(declining.length >= 1)) return;
    // Product Analysis Group: a decline that's actually a same-group SKU
    // switch isn't a meaningful basket shrink — filter it out before counting.
    const meaningful = declining.filter(function (p) {
      return !(p && _isGroupRetained(p.productId, productsById, lateProductIds));
    });
    if (!(meaningful.length >= 1)) return;
    out.push(_mkSignal(cid, 'BASKET_SHRINK', {
      type: 'risk',
      severity: 'medium',
      value: meaningful.length,
      unit: 'count',
      reason: 'تعدادی از کالاهای سبد خرید کاهش یافته‌اند',
      confidence: 0.75,
      // v117: every involved product with gross / return / net split and any uncertainty kept
      evidence: { affectedProducts: meaningful.map(_declineEvidenceRow) },
    }));
  }

  /* ---------------------------------------------------------
     7: KEY_PRODUCT_LOST
     Uses only fields that actually exist on decliningProducts:
     name, productId, earlyQty, lateQty (see calc.js).
     A product only "existed before" if it appears in
     decliningProducts with earlyQty > 0 (i.e. it was actually
     purchased in the earlier half of the customer's history).
     --------------------------------------------------------- */
  function _keyProductLostSignal(cid, b, out, productsById, lateProductIds) {
    const declining = Array.isArray(b.decliningProducts) ? b.decliningProducts : [];
    const lost = declining.filter(function (p) {
      // v117: a late net of 0 after a return is NOT a purchase stop; uncertain evidence is not firm either.
      return p && p.earlyQty >= 5 && p.lateQty === 0 && p.latePurchaseState === 'no_purchase';
    });
    if (!lost.length) return;

    // Product Analysis Group split: a "lost" SKU whose analysis group is
    // retained via a substitute SKU is not the same signal as a genuinely
    // abandoned product line — see spec §4.4. Existing earlyQty/lateQty
    // threshold above is untouched.
    const hardLost = [];
    const retainedLost = [];
    lost.forEach(function (p) {
      if (_isGroupRetained(p.productId, productsById, lateProductIds)) retainedLost.push(p);
      else hardLost.push(p);
    });

    // decliningProducts (from calc.js) doesn't carry invoice-level
    // presence counts, only aggregated early/late qty — so the
    // ">50% of prior-period invoices" importance boost described in
    // the spec cannot be computed from the data actually available.
    // Per instructions ("اگر ساختار کافی نیست، حدس نزن")، این بخش
    // پیاده‌سازی نشد و confidence بر همان مبنای earlyQty/lateQty ثابت می‌ماند.
    if (hardLost.length > 0) {
      const names = hardLost.map(function (p) { return p.name; }).filter(Boolean);
      const reason = names.length === 1
        ? 'محصول کلیدی «' + names[0] + '» دیگر خریداری نمی‌شود'
        : 'محصولات کلیدی (' + names.join('، ') + ') دیگر خریداری نمی‌شوند';

      out.push(_mkSignal(cid, 'KEY_PRODUCT_LOST', {
        type: 'risk',
        severity: 'high',
        value: hardLost.length,
        unit: 'count',
        reason: reason,
        confidence: 0.8,
        evidence: { hardLost: hardLost, retainedLost: retainedLost },
      }));
      return;
    }

    if (retainedLost.length > 0) {
      const retainedReason = retainedLost.map(function (p) {
        const prod = productsById ? productsById[p.productId] : null;
        const groupName = _analysisGroupNameById(prod ? prod.analysisGroupId : null);
        return 'محصول «' + (p.name || '') + '» دیگر خریداری نمی‌شود، اما گروه تحلیلی «'
          + (groupName || '') + '» با محصول جایگزین حفظ شده است';
      }).join(' — ');

      out.push(_mkSignal(cid, 'KEY_PRODUCT_LOST', {
        type: 'risk',
        severity: 'low',
        value: retainedLost.length,
        unit: 'count',
        reason: retainedReason,
        confidence: 0.7,
        evidence: { hardLost: hardLost, retainedLost: retainedLost },
      }));
    }
  }

  /* ---------------------------------------------------------
     8: LONG_NO_VISIT
     --------------------------------------------------------- */
  function _longNoVisitSignal(cid, b, out, ctx) {
    // Fallback only when visit cadence is unavailable.
    if (typeof visitCadence === 'function' && visitCadence(cid, ctx)) return;
    if (!b.lastVisit) return;
    if ((typeof b.purchaseDayCount === 'number' ? b.purchaseDayCount : b.invoiceCount) < 2) return;

    const lastVisitDate = b.lastVisit.date;
    if (!lastVisitDate) return;
    const days = _sigDaysAgo(lastVisitDate, ctx);
    if (days == null || !isFinite(days)) return;
    if (days < 45) return;

    // Observational / operational — does not contribute to Account Risk by default.
    // Action engine still selects this category for visit recommendations.
    out.push(_mkSignal(cid, 'LONG_NO_VISIT', {
      type: 'opportunity',
      severity: 'medium',
      value: days,
      unit: 'days',
      reason: _fa(days) + ' روز است که مشتری ویزیت نشده است',
      confidence: 0.85,
    }));
  }

  /* ---------------------------------------------------------
     VISIT_OVERDUE — cadence-based (when cadence exists).
     Buffer = min(7, cadence * 0.5). Does not replace LONG_NO_VISIT
     fallback for customers without cadence.
     --------------------------------------------------------- */
  function _visitOverdueSignal(cid, b, out, ctx) {
    if (typeof visitCadence !== 'function') return;
    const cadence = visitCadence(cid, ctx);
    if (!cadence) return;

    let daysSince = null;
    if (b && b.lastVisit && b.lastVisit.date) {
      daysSince = _sigDaysAgo(b.lastVisit.date, ctx);
    }
    if (daysSince == null || !isFinite(daysSince)) {
      const cust = (ctx && typeof ctx.customerById === 'function')
        ? ctx.customerById(cid)
        : (typeof data !== 'undefined' && Array.isArray(data.customers)
            ? data.customers.find(function (c) { return c && c.id === cid; })
            : null);
      if (cust) {
        const visits = (cust && Array.isArray(cust.visits)) ? cust.visits.slice() : [];
        if (visits.length) {
          visits.sort(function (a, b2) {
            return String(b2.date || '').localeCompare(String(a.date || ''));
          });
          if (visits[0] && visits[0].date) {
            daysSince = _sigDaysAgo(visits[0].date, ctx);
          }
        }
      }
    }
    if (daysSince == null || !isFinite(daysSince)) return;

    const buffer = Math.min(7, cadence * 0.5);
    if (daysSince <= cadence + buffer) return;

    const overdue = Math.max(0, daysSince - cadence);
    const severity = overdue > (2 * cadence) ? 'high' : 'medium';

    // Observational / operational — does not contribute to Account Risk by default.
    // Action engine still selects this category for visit recommendations.
    out.push(_mkSignal(cid, 'VISIT_OVERDUE', {
      type: 'opportunity',
      severity: severity,
      value: overdue,
      unit: 'days',
      reason: 'ویزیت ' + _fa(overdue) + ' روز از الگوی معمول عقب افتاده است',
      confidence: 0.8,
    }));
  }

  /* ---------------------------------------------------------
     VISIT_CONVERSION_LOW — low-severity; does not override stronger signals.
     visitCount >= 3 and conversionRate < 0.5
     --------------------------------------------------------- */
  function _visitConversionLowSignal(cid, b, out) {
    if (!b) return;
    if (!(b.visitCount >= 3)) return;
    if (!(typeof b.conversionRate === 'number' && b.conversionRate < 0.5)) return;
    if (out.some(function (s) { return s && s.category === 'VISIT_CONVERSION_LOW'; })) return;

    out.push(_mkSignal(cid, 'VISIT_CONVERSION_LOW', {
      type: 'risk',
      severity: 'low',
      value: _round((b.conversionRate || 0) * 100, 0),
      unit: '%',
      reason: 'ویزیت‌های اخیر به سفارش تبدیل نشده‌اند — بررسی کنید',
      confidence: 0.75,
    }));
  }

  /* ---------------------------------------------------------
     Conditional payment signals — only when data.checks exists
     and is non-empty. Uses data.checks + data.customers directly
     (as explicitly allowed by the spec), never mutated.
     --------------------------------------------------------- */
  function _paymentSignals(cid, out, ctx) {
    if (typeof data === 'undefined' || !Array.isArray(data.checks) || data.checks.length === 0) {
      return;
    }
    const today = _sigToday(ctx);
    const custChecks = (typeof customerChecks === 'function')
      ? customerChecks(cid, ctx)
      : data.checks.filter(function (c) { return c && c.customerId === cid; });
    if (!custChecks.length) return;

    const bounced = custChecks.filter(function (c) { return c.status === 'bounced'; });
    if (bounced.length) {
      out.push(_mkSignal(cid, 'CHECK_BOUNCED', {
        type: 'risk',
        severity: 'critical',
        value: bounced.length,
        unit: 'count',
        reason: bounced.length === 1
          ? 'یک چک برگشتی دارد'
          : _fa(bounced.length) + ' چک برگشتی دارد',
        confidence: 0.95,
        source: 'data.checks',
      }));
    }

    const overdue = custChecks.filter(function (c) {
      return c.status === 'pending' && c.dueDate && c.dueDate < today;
    });
    if (overdue.length) {
      out.push(_mkSignal(cid, 'PAYMENT_OVERDUE', {
        type: 'risk',
        severity: 'high',
        value: overdue.length,
        unit: 'count',
        reason: overdue.length === 1
          ? 'یک چک سررسیدگذشته و وصول‌نشده دارد'
          : _fa(overdue.length) + ' چک سررسیدگذشته و وصول‌نشده دارد',
        confidence: 0.9,
        source: 'data.checks',
      }));
    }
  }

  /* ---------------------------------------------------------
     Main entry point
     --------------------------------------------------------- */

  // Integrated decision rules (formerly alert_policy.js). This is the single final gate.
const CHANGELOG = [
  'C1 شمارش خرید خانواده‌آگاه (analysisGroupId)',
  'C2 گیت ۱٫۵ برابر چرخه فقط برای LINE_DROP / LINE_DROP_WATCH',
  'C3 حذف قانون گرم‌شدن ۹۰ روزه',
  'C4 تغییر واقعی: کاهش مطلق + نسبی ≥۳۰٪ در بازه‌ی اخیر (بازه‌ی دوم فقط تأیید)',
  'C4b توقف منظم فقط «بررسی»: ≥۳ فاصله (≥۴ خرید)، چرخه‌ی پایدار (CV≤۰٫۵)، عقب‌افتادن >۱٫۵ برابر',
  'C5 کالای کلیدی: ≥۳ خرید؛ ۲ خرید فقط «کالای کم‌تکرار — بررسی» با فاصله‌ی ≥۱۴ روز و عقب‌افتادن',
  'C6 تأخیر خرید (SKU_DELAY) → «تأخیر خرید — بررسی کنید»',
  'C7 MULTI_SKU_DECLINE فقط با تغییر واقعی (C4) یا بررسی (C4b/C8) باقی می‌ماند',
  'C8 «کاهش ارزش — بررسی کنید»: تعداد ثابت، ارزش خرید ≥۳۰٪ کمتر از یک چرخه‌ی قبل',
  'V1 حذف‌شد: قانون حجم بر اساس شمارش فاکتور (آزمایش‌شده، ۶ درست حذف و ۴ خطا اضافه کرد). هر قانون حجم آینده باید بر ارزش خرید باشد',
];
const PRIORITY = [
  ['KEY_PRODUCT_LOST','KEY_PRODUCT_LOST_WATCH'],
  ['COMBINED_SKU_DETERIORATION','COMBINED_SKU_WATCH'],
  ['SKU_DELAY','SKU_DELAY_WATCH'],
  ['SKU_FREQUENCY_DROP','SKU_FREQUENCY_DROP_WATCH'],
  ['SKU_QUANTITY_DROP','SKU_QUANTITY_DROP_WATCH'],
  ['LINE_DROP','LINE_DROP_WATCH'],
  ['MULTI_SKU_DECLINE'],
];
const PRODUCT_CATS = new Set(PRIORITY.flat());
const STOP_CATS = new Set(['KEY_PRODUCT_LOST','KEY_PRODUCT_LOST_WATCH','LINE_DROP','LINE_DROP_WATCH']);
const LINE_CATS = new Set(['LINE_DROP','LINE_DROP_WATCH']);
const CHANGE_CATS = new Set(['SKU_FREQUENCY_DROP','SKU_FREQUENCY_DROP_WATCH','SKU_QUANTITY_DROP','SKU_QUANTITY_DROP_WATCH','COMBINED_SKU_DETERIORATION','COMBINED_SKU_WATCH','MULTI_SKU_DECLINE']);
const DELAY_CATS = new Set(['SKU_DELAY','SKU_DELAY_WATCH']);
const VISIT_CATS = new Set(['VISIT_CONVERSION_LOW','CONSECUTIVE_NO_ORDER']);
const VOLUME_CATS = new Set(['PURCHASE_DECLINE_SEVERE','PURCHASE_DECLINE_MILD','BASKET_SHRINK','BASKET_SHRINK_WATCH','BEHIND_PATTERN','BEHIND_PATTERN_WATCH']);
const prio = c => { const i = PRIORITY.findIndex(g => g.includes(c)); return i < 0 ? 99 : i; };
const DAY = 864e5;
const DEFAULTS = {
  bulkOn: true, bulkMult: 2.5,
  pauseOn: true, regMinInv: 4, regWindow: 180, regCv: 0.5, pauseGapMin: 21, pauseReturnDays: 7,
  shareMin: 0.03, shareWindow: 180,
};
function cvOf(arr) { const m = arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : 0; if (!m) return 99; const sd = Math.sqrt(arr.reduce((a,b)=>a+(b-m)**2,0)/arr.length); return sd/m; }
function customerState(ctx, C) {
  const now = d2(ctx.today);
  const inv = ctx.invoices.slice().sort(invoiceOrderCmp);
  const dts = Array.from(new Set(inv.map(i=>String(i.date || '').slice(0,10)).filter(Boolean)));
  const st = { paused: false, returned: false, regular: false, cv: null, lastGap: null, sinceLastInv: null };
  if (!C.pauseOn || dts.length < 3) return st;
  const lastDate = dts[dts.length-1];
  st.lastGap = (d2(lastDate) - d2(dts[dts.length-2])) / DAY;
  st.sinceLastInv = (now - d2(lastDate)) / DAY;
  const gapsOf = arr => { const g = []; for (let i = 1; i < arr.length; i++) g.push((d2(arr[i]) - d2(arr[i-1])) / DAY); return g; };
  const inWin = arr => arr.filter(d => (now - d2(d)) / DAY <= C.regWindow);
  const regAll = inWin(dts); const cvAll = cvOf(gapsOf(regAll));
  if (st.sinceLastInv > C.pauseGapMin && regAll.length >= C.regMinInv && cvAll <= C.regCv) { st.paused = true; st.regular = true; st.cv = cvAll; }
  const before = inWin(dts.slice(0, -1)); const cvB = cvOf(gapsOf(before));
  if (st.lastGap >= C.pauseGapMin && st.sinceLastInv <= C.pauseReturnDays && before.length >= C.regMinInv && cvB <= C.regCv) { st.returned = true; st.regular = true; st.cv = cvB; }
  return st;
}
function shareOf(ctx, famIds, C) {
  const now = d2(ctx.today), W = C.shareWindow * DAY;
  let fam = 0, all = 0;
  for (const i of ctx.invoices) {
    const age = now - d2(i.date); if (age < 0 || age > W) continue;
    /* v118 (item 5): gross after discount (line + allocated invoice discount), returns not subtracted */
    const vals = invoiceLineValues(i); const lines = i.items || [];
    for (let k = 0; k < lines.length; k++) { const it = lines[k]; if (!it || !(it.qty > 0)) continue; const v = vals[k]; all += v; if (famIds.has(it.productId)) fam += v; }
  }
  return all > 0 ? fam / all : 0;
}
// Documented exceptions (name-based overrides, NOT general rules). Each: customer, product, reason, createdAt, reviewAt.
// Effect: the product's change alert is kept as "استثنای مستند — بررسی" instead of being removed by the CV / real-change gate.
const EXCEPTIONS = [
  { customer: 'خشکبار یوکا', product: 'چیتی خمین', reason: 'توقف/کاهش منظم چیتی خمین؛ فاصله‌ی خرید ناپایدار (CV بالا) باعث حذف شده؛ برچسب کاربر: درست', createdAt: '2026-12-06', reviewAt: '2027-01-06' },
  { customer: 'چلک مارکت', product: 'عدس روس', reason: 'کاهش/توقف عدس روس؛ فاصله‌ی خرید ناپایدار (CV بالا) باعث حذف شده؛ برچسب کاربر: درست', createdAt: '2026-12-06', reviewAt: '2027-01-06' },
];
const exceptionFor = (customer, product) => EXCEPTIONS.find(e => e.customer === customer && e.product === product);
const d2 = s => new Date(s).getTime();

/* v118 (item 7): one family resolver for the Intelligence layer. Delegates to resolveFamilyId
   (analysisGroupId || productId) and falls back to productId when the shared resolver is absent. */
function _familyIdOf(ctx, productId) {
  /* Same rule as resolveFamilyId (analysisGroupId || productId), looked up in the context's own product list
     first, so a context that carries its own products is never answered from the global data. */
  var own = (ctx && Array.isArray(ctx.products)) ? ctx.products.find(function (x) { return x && x.id === productId; }) : null;
  if (own) return (own.analysisGroupId != null && own.analysisGroupId !== '') ? own.analysisGroupId : productId;
  if (typeof resolveFamilyId === 'function') {
    try { var r = resolveFamilyId(productId, ctx); if (r != null && r !== '') return r; } catch (eFid) { /* fall back */ }
  }
  return productId;
}
function family(ctx, productId) {
  const p = ctx.products.find(x => x.id === productId);
  if (!(p && p.analysisGroupId)) return new Set([productId]);
  const fid = _familyIdOf(ctx, productId);
  return new Set(ctx.products.filter(x => _familyIdOf(ctx, x.id) === fid).map(x => x.id));
}
function info(ctx, productId) {
  const fam = family(ctx, productId);
  const byDay = new Map();
  for (const invoice of ctx.invoices) {
    const day = String(invoice.date || '').slice(0,10); if (!day) continue;
    const its = (invoice.items || []).filter(it => fam.has(it.productId) && it.qty > 0);
    if (!its.length) continue;
    const rec = byDay.get(day) || { date: day, qty: 0, value: 0 };
    for (const it of its) { rec.qty += it.qty; rec.value += it.qty * (it.price || 0); }
    byDay.set(day, rec);
  }
  const ps = Array.from(byDay.values()).sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const C0 = Object.assign({}, DEFAULTS, ctx.cfg || {});
  const cyc = !C0.bulkOn ? ps : (() => { const qq = ps.map(p=>p.qty).sort((a,b)=>a-b); const mq = qq.length ? qq[Math.floor(qq.length/2)] : 0;
    return ps.filter(p => !(mq > 0 && p.qty > C0.bulkMult * mq)); })();
  const cycDates = cyc.map(p => p.date);
  const dates = ps.map(p => p.date);
  const gaps = []; for (let i = 1; i < cycDates.length; i++) gaps.push((d2(cycDates[i]) - d2(cycDates[i-1])) / DAY);
  const sorted = [...gaps].sort((a,b)=>a-b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length-1)/2] : (sorted[sorted.length/2-1]+sorted[sorted.length/2])/2) : null;
  const last = dates[dates.length-1] || null;
  const sinceLast = last ? (d2(ctx.today) - d2(last)) / DAY : null;
  const q = ps.map(p=>p.qty).sort((a,b)=>a-b);
  const medQty = q.length ? q[Math.floor(q.length/2)] : 0;
  const mean = gaps.length ? gaps.reduce((a,b)=>a+b,0)/gaps.length : 0;
  const sd = gaps.length ? Math.sqrt(gaps.reduce((a,b)=>a+(b-mean)**2,0)/gaps.length) : 0;
  const realGaps = []; for (let i = 1; i < dates.length; i++) realGaps.push((d2(dates[i]) - d2(dates[i-1])) / DAY);
  return { fam, ps, count: ps.length, median, sinceLast, lastGap: realGaps.length ? realGaps[realGaps.length-1] : null, medQty,
           gaps, cv: mean ? sd/mean : 99 };
}
function realChange(pi, ctx, kind) {
  const W = Math.min(60, Math.max(14, Math.round(2 * (pi.median || 0))));
  if (!W) return { ok: false, W: 0 };
  const lowFreq = (pi.median || 0) >= 21;
  const absMin = kind === 'qty' ? 2 * (pi.medQty || 1) : (lowFreq ? 1 : 2);
  const inWin = (lo, hi) => pi.ps.filter(p => { const t = d2(p.date); return t > d2(ctx.today) - hi*DAY && t <= d2(ctx.today) - lo*DAY; });
  const measure = k => { const cur = inWin(k*W, (k+1)*W), prev = inWin((k+1)*W, (k+2)*W);
    const v = arr => kind === 'qty' ? arr.reduce((s,p)=>s+p.qty,0) : arr.length;
    const dec = v(prev) - v(cur); return { c: v(cur), pv: v(prev), dec, rel: v(prev) > 0 ? dec / v(prev) : 0 }; };
  const pass = w => w.dec >= absMin && w.rel >= 0.30;
  const w0 = measure(0), w1 = measure(1);
  return { ok: pass(w0), confirmed: pass(w0) && pass(w1), W, absMin, w0, w1 };
}
function valueDrop(pi, ctx) {
  const W = Math.min(60, Math.max(14, Math.round(pi.median || 0)));   // one cycle for value (C8)
  if (!W) return false;
  const inWin = (lo, hi) => pi.ps.filter(p => { const t = d2(p.date); return t > d2(ctx.today) - hi*DAY && t <= d2(ctx.today) - lo*DAY; });
  const cur = inWin(0, W), prv = inWin(W, 2*W);
  if (!cur.length || !prv.length) return false;
  const vc = cur.reduce((s,p)=>s+p.value,0), vp = prv.reduce((s,p)=>s+p.value,0);
  return vp > 0 && cur.length >= prv.length && (1 - vc/vp) >= 0.30;
}
function applyPolicy(alerts, ctx, cfg = {}) {
  const log = [];
  const C = Object.assign({}, DEFAULTS, cfg); ctx.cfg = C;
  const st = customerState(ctx, C);
  if (ctx.customerName === 'متفرقه') return { kept: [], log: ['R0 non-customer'], survivors: new Set() };
  const validInvoices = ctx.invoices.filter(i => typeof isValidOneOffConversionInvoice !== 'function' || isValidOneOffConversionInvoice(i));
  if (validInvoices.length < 4) return { kept: [], log: ['R1 history<4'], survivors: new Set() };
  const names = ctx.products.map(p => p.name).sort((a,b)=>b.length-a.length);
  const cache = {};
  const I = name => { if (!cache[name]) cache[name] = info(ctx, ctx.products.find(x=>x.name===name).id); return cache[name]; };
  const work = alerts.map(a => ({ ...a, _src: a, mentions: new Set(names.filter(n => a.reason.includes(n))), lowFreqMentions: new Set(), advisory: null, gates: [] }));

  for (const a of work) {
    for (const m of [...a.mentions]) {
      const pi = I(m); const gates = [];
      if (pi.count === 0) { a.mentions.delete(m); continue; }
      if (STOP_CATS.has(a.category)) {                                                    // C5
        const ok3 = pi.count >= 3;
        const ok2 = pi.count === 2 && pi.lastGap != null && pi.lastGap >= 14 && pi.sinceLast > 1.5 * pi.lastGap;
        if (!ok3 && !ok2) { a.mentions.delete(m); log.push(`C5 ${m} purchases=${pi.count} gap=${pi.lastGap?Math.round(pi.lastGap):'-'}d (${a.category})`); continue; }
        if (!ok3) a.lowFreqMentions.add(m);
        gates.push(ok3 ? `purchases=${pi.count}` : `2 purchases, gap ${Math.round(pi.lastGap)}d, overdue → بررسی`);
      } else if (pi.count < 3) { a.mentions.delete(m); log.push(`R3 ${m} family purchases=${pi.count}`); continue; }

      if (pi.sinceLast != null && pi.sinceLast <= 7) { a.mentions.delete(m); log.push(`R4 ${m} recent ${Math.round(pi.sinceLast)}d`); continue; }
      if (C.shareMin > 0 && !exceptionFor(ctx.customerName, m)) {
        const sh = shareOf(ctx, pi.fam, C);
        if (sh < C.shareMin) { a.mentions.delete(m); log.push(`S1 ${m} share ${(sh*100).toFixed(1)}% < ${(C.shareMin*100).toFixed(0)}%`); continue; }
        gates.push(`share ${(sh*100).toFixed(1)}%`);
      }

      if (LINE_CATS.has(a.category)) {                                                    // C2
        if (pi.median == null || !(pi.sinceLast > 1.5 * pi.median)) { a.mentions.delete(m); log.push(`C2 ${m} line-drop not overdue`); continue; }
        gates.push(`overdue ${Math.round(pi.sinceLast)}d>1.5×${Math.round(pi.median)}d`);
      }
      const exc = exceptionFor(ctx.customerName, m);
      if (exc && CHANGE_CATS.has(a.category)) {                                           // documented exception
        a.advisory = a.advisory || 'EXCEPTION_CHECK';
        gates.push(`استثنای مستند (ایجاد ${exc.createdAt}، بازبینی ${exc.reviewAt})`);
      } else if (CHANGE_CATS.has(a.category)) {                                           // C4 / C4b / C8
        const isQty = /QUANTITY/.test(a.category), isFreq = /FREQUENCY/.test(a.category);
        const f = realChange(pi, ctx, 'freq'), q = realChange(pi, ctx, 'qty');
        const coreOk = a.category.startsWith('COMBINED') || a.category === 'MULTI_SKU_DECLINE' ? (f.ok || q.ok) : (isQty ? q.ok : isFreq ? f.ok : false);
        if (coreOk) {
          gates.push(`real-change current window${(f.confirmed||q.confirmed)?' (+confirmed 2nd window)':''} W=${f.W||q.W}d`);
        } else {
          const stop = pi.cv <= (cfg.cvMax || 0.5) && pi.gaps.length >= 3 && pi.sinceLast > 1.5 * pi.median;   // C4b
          if (stop) { a.advisory = a.advisory || 'STOP_CHECK'; gates.push(`STOP-CHECK: ${pi.gaps.length} gaps, CV ${pi.cv.toFixed(2)}, overdue ${Math.round(pi.sinceLast)}d>1.5×${Math.round(pi.median)}d`); }
          else if (valueDrop(pi, ctx)) { a.advisory = a.advisory || 'VALUE_CHECK'; gates.push('VALUE-CHECK: count stable, value −30%+'); }
          else { a.mentions.delete(m); log.push(`C4 ${m} no real change (${a.category})`); continue; }
        }
      }
      a.gates.push(`${m}: ${gates.join(', ')}`);
    }
  }
  const owner = {};
  const ordered = [...work].sort((x,y)=>prio(x.category)-prio(y.category));
  for (const a of ordered) {
    if (!PRODUCT_CATS.has(a.category)) continue;
    for (const m of [...a.mentions]) {
      if (owner[m]) { a.mentions.delete(m); log.push(`R6 dup ${m} (${a.category} vs ${owner[m]})`); }
      else owner[m] = a.category;
    }
  }
  const kept = []; let volume = false; let pauseShown = false;
  for (const a of ordered) {
    if (PRODUCT_CATS.has(a.category)) {
      if (!a.mentions.size) continue;
      const lowFreqProducts = [...a.mentions].filter(m => a.lowFreqMentions.has(m));
      const fullProducts = [...a.mentions].filter(m => !a.lowFreqMentions.has(m));
      const category = DELAY_CATS.has(a.category) ? 'DELAY_CHECK' : (a.advisory || a.category);
      if (fullProducts.length) kept.push({ category, products: fullProducts, reason: a.reason, gates: a.gates, _src: a._src });
      if (lowFreqProducts.length) kept.push({ category: 'LOW_FREQ_CHECK', products: lowFreqProducts, reason: a.reason, gates: a.gates, _src: a._src });
    } else if (VOLUME_CATS.has(a.category) || VISIT_CATS.has(a.category)) {
      if (st.paused || st.returned) {
        if (!pauseShown) { pauseShown = true; kept.push({ category: 'PAUSE_CHECK', products: [], reason: a.reason, gates: [st.paused ? 'paused' : 'returned from pause'], _src: a._src }); }
        log.push(`P1 ${a.category} replaced by PAUSE_CHECK`); continue;
      }
      if (VISIT_CATS.has(a.category)) { kept.push({ category: a.category, products: [], reason: a.reason, gates: [], _src: a._src }); continue; }
      if (volume) { log.push(`R7 extra volume ${a.category}`); continue; }
      volume = true; kept.push({ category: 'ACCOUNT_VOLUME', products: [], reason: a.reason, gates: ['account-level volume (no relative rule in v1.2)'], _src: a._src });
    } else kept.push({ category: a.category, products: [], reason: a.reason, gates: [], _src: a._src });
  }
  const survivors = new Set();
  for (const a of work) {
    if (PRODUCT_CATS.has(a.category)) { if (a.mentions.size) survivors.add(a._src); }
  }
  // volume & other account-level alerts: survive when they produced an entry in `kept`
  for (const k of kept) if (k._src) survivors.add(k._src);
  return { kept, log, CHANGELOG, EXCEPTIONS, survivors };
}


  // Remove the product names the policy pruned out of a reason text (keeps the sentence structure).
  function rewriteReason(reason, removed) {
    let out = reason;
    for (const n of removed) {
      out = out.split('، ' + n).join('').split(n + '، ').join('').split(n).join('');
    }
    return out;
  }
  function apply(cid, signals, watches, env) {
    const isBehavioral = s => s && (s.status == null || s.status === 'active') &&
      (s.type === 'risk' || s.type === 'opportunity') &&
      s.category !== 'CHECK_BOUNCED' && s.category !== 'PAYMENT_OVERDUE';
    const sigCands = (signals || []).filter(isBehavioral);
    const protectedSignals = (signals || []).filter(s => !isBehavioral(s));
    const watchCands = watches || [];
    const all = [...sigCands.map(s => ({ category: s.category, reason: s.reason || '', _kind: 'signal', _obj: s })),
                 ...watchCands.map(w => ({ category: w.category, reason: w.reason || '', _kind: 'watch', _obj: w }))];
    const ctx = { products: env.products || [], invoices: (env.invoices || []).filter(i => typeof isValidOneOffConversionInvoice !== 'function' || isValidOneOffConversionInvoice(i)), today: env.today, customerName: env.customerName, cfg: env.cfg || {} };
    const r = applyPolicy(all, ctx, env.cfg || {});
    // Map each approved object -> the object the app should show (same object if nothing was pruned,
    // else a copy whose reason names only the products that survived the policy).
    const keepSignal = new Map(), keepWatch = new Map();
    for (const s of protectedSignals) keepSignal.set(s, s);
    const names = (ctx.products || []).map(p => p.name);
    const grouped = new Map();
    const ADV = { PAUSE_CHECK: 'مکث یا برگشت از مکث — بررسی کنید', DELAY_CHECK: 'تأخیر خرید — بررسی کنید', LOW_FREQ_CHECK: 'کالای کم‌تکرار — بررسی کنید', VALUE_CHECK: 'کاهش ارزش خرید — بررسی کنید', STOP_CHECK: 'توقف احتمالی — بررسی کنید', EXCEPTION_CHECK: 'استثنای مستند — بررسی کنید', ACCOUNT_VOLUME: 'بررسی حجم خرید حساب' };
    for (const k of r.kept) {
      const item = k._src; if (!item) continue;
      const orig = item._obj;
      const mapTo = item._kind === 'signal' ? keepSignal : keepWatch;
      let g = grouped.get(orig);
      if (!g) { g = { mapTo, names: new Set(), lowFreq: new Set(), advisories: [] }; grouped.set(orig, g); }
      for (const n of (k.products || [])) g.names.add(n);
      if (k.category === 'LOW_FREQ_CHECK') {
        for (const n of (k.products || [])) g.lowFreq.add(n);
        g.advisories.push({ code: k.category, text: ADV[k.category], products: (k.products || []).slice(), reason: (k.products || []).map(n => n + ' کالای کم‌تکرار است؛ فقط دو روز خرید متمایز ثبت شده و فاصله خرید حداقل ۱۴ روز است؛ با توجه به عقب‌افتادگی بیش از ۱٫۵ برابر فاصله قبلی، وضعیت را بررسی کنید.').join(' ') , gates: k.gates || [] });
      } else if (ADV[k.category]) {
        g.advisories.push({ code: k.category, text: ADV[k.category], products: (k.products || []).slice(), gates: k.gates || [] });
      }
    }
    for (const [orig, g] of grouped.entries()) {
      const origNames = names.filter(n => (orig.reason || '').includes(n));
      const survivingNames = [...g.names];
      const removed = origNames.filter(n => !g.names.has(n));
      let repl = orig;
      if (removed.length) repl = Object.assign({}, repl, { reason: rewriteReason(orig.reason || '', removed), _policyPruned: removed });
      if (g.lowFreq.size) {
        const lowNames = [...g.lowFreq];
        const fullNames = survivingNames.filter(n => !g.lowFreq.has(n));
        const lowReason = lowNames.map(n => n + ' کالای کم‌تکرار است؛ فقط دو روز خرید متمایز ثبت شده و فاصله خرید حداقل ۱۴ روز است؛ با توجه به عقب‌افتادگی بیش از ۱٫۵ برابر فاصله قبلی، وضعیت را بررسی کنید.').join(' ');
        if (!fullNames.length) repl = Object.assign({}, repl, { reason: lowReason });
        else repl = Object.assign({}, repl, { reason: rewriteReason(repl.reason || '', lowNames) });
      }
      if (g.advisories.length) {
        const items = g.advisories;
        const first = items[0];
        repl = Object.assign({}, repl, { displayAdvisory: { code: first.code, text: first.text, products: first.products, reason: first.reason || null, gates: first.gates, items: items } });
      }
      g.mapTo.set(orig, repl);
    }
    return { keepSignal, keepWatch, log: r.log };
  }

  var _integratedAlertPolicy = { apply: apply, EXCEPTIONS: EXCEPTIONS, CHANGELOG: CHANGELOG };

  function extractCustomerSignals(cid, ctx, skipMemo) {
    if (ctx && typeof ctx.memo === 'function' && !skipMemo) {
      return ctx.memo('customerSignals', cid, function () {
        return extractCustomerSignals(cid, ctx, true);
      });
    }
    let out = [];
    if (!cid) return out;
    if (typeof customerBehavior !== 'function') return out;

    const b = customerBehavior(cid, ctx);
    if (!b) return out;

    // Product Analysis Group: computed ONCE here and reused by both
    // consumer functions below — never re-scans invoice history per signal.
    const productsById = _buildProductsByIdMap();
    const lateProductIds = _getConfirmedLateProductIds(cid, ctx);

    // Signals 1-3 require at least a comparable previous-30-day baseline;
    // customerBehavior() itself returns 0 (not null) when there's no data,
    // and the false-positive rule (#10) already guards on salesPrev30 > 0.
    _purchaseTrendSignals(cid, b, out);
    _behindPatternSignal(cid, b, out);
    _consecutiveNoOrderSignal(cid, b, out);
    _basketShrinkSignal(cid, b, out, productsById, lateProductIds);
    _keyProductLostSignal(cid, b, out, productsById, lateProductIds);
    _visitOverdueSignal(cid, b, out, ctx);
    _longNoVisitSignal(cid, b, out, ctx);
    _visitConversionLowSignal(cid, b, out);

    // openingBalance is intentionally never inspected here — signals are
    // based only on actual recorded behavior (invoices/visits/checks),
    // never on the pre-existing opening balance itself (spec #7).
    _paymentSignals(cid, out, ctx);

    // ------------------------------------------------------------------
    // PATCH: Product Gap ≠ Account Risk by default.
    // KEY_PRODUCT_LOST / BASKET_SHRINK remain fully generated (reason,
    // value, category, Action visibility). They contribute to Account
    // Risk only when corroborated by at least one independent
    // account-level deterioration signal already present.
    // ------------------------------------------------------------------
    const ACCOUNT_LEVEL_CORROBORATORS = {
      PURCHASE_DECLINE_SEVERE: true,
      PURCHASE_DECLINE_MILD: true,
      BEHIND_PATTERN: true,
      CONSECUTIVE_NO_ORDER: true,
      CHECK_BOUNCED: true,
      PAYMENT_OVERDUE: true
    };
    let hasAccountLevelRisk = false;
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      if (s && s.type === 'risk' && ACCOUNT_LEVEL_CORROBORATORS[s.category]) {
        hasAccountLevelRisk = true;
        break;
      }
    }
    if (!hasAccountLevelRisk) {
      for (let i = 0; i < out.length; i++) {
        const s = out[i];
        if (s && (s.category === 'KEY_PRODUCT_LOST' || s.category === 'BASKET_SHRINK')) {
          s.type = 'opportunity';
        }
      }
    }

    // ------------------------------------------------------------------
    // Customer × SKU Intelligence V1 integration (Handoff order):
    // existing account signals → existing opportunity reclassification
    // → extractSkuSignals → merge → F4 deduplication → return
    // SKU signals must NOT pass through the reclassification patch above.
    // ------------------------------------------------------------------
    _lastDedupeAudit = null;
  var skuSignals = [];
    if (typeof extractSkuSignals === 'function') {
      try {
        skuSignals = extractSkuSignals(cid, ctx) || [];
      } catch (eSku) {
        _logIntelError('sku.extract', cid, eSku);
        skuSignals = [];
      }
    }
    if (skuSignals.length) {
      // v118 (item 2): only an ACTIVE LINE_DROP witness may cover an account signal. Family identity first
      // (it is part of the occurrence key). Witness candidates get the status they WILL have after
      // persistence from a read-only peek (no occurrence is written here). The temporary status is removed
      // right after dedupe; the final persist below sets the real status for signals that survive the gate,
      // so a signal the gate removes leaves no occurrence behind.
      _assignFamilyIds(skuSignals, ctx);
      var _witnessCandidates = skuSignals.filter(function (ss) {
        return ss && ss.category === 'LINE_DROP' && ss.productId != null && ss.productId !== '' &&
               ss.productId !== 'multi' && ss.evidence && ss.evidence.currentBasketPresence === 0;
      });
      for (var wpi = 0; wpi < _witnessCandidates.length; wpi++) {
        var _peek = (typeof peekPersistenceStatus === 'function') ? peekPersistenceStatus(_witnessCandidates[wpi], ctx) : null;
        if (_peek != null) _witnessCandidates[wpi].status = _peek;
      }
      _dedupeSkuAgainstAccountSignals(out, skuSignals, ctx);
      for (var wci = 0; wci < _witnessCandidates.length; wci++) {
        delete _witnessCandidates[wci].status;
      }
      for (var si = 0; si < skuSignals.length; si++) {
        if (skuSignals[si]) {
          // P-01: guarantee sourceLevel on SKU-origin signals (sku_intelligence
          // may not set it; tagging here keeps Risk dominance deterministic).
          if (!skuSignals[si].sourceLevel) {
            skuSignals[si].sourceLevel = _sourceLevelForCategory(skuSignals[si].category) || 'sku';
          }
          out.push(skuSignals[si]);
        }
      }
    }

    // ------------------------------------------------------------------
    // Family identity (runtime only): every product-level signal carries
    //   signal.familyId = analysisGroupId || productId
    // productId is preserved for display/context. familyId is never
    // persisted (it only feeds the persistence KEY string).
    // ------------------------------------------------------------------
    _assignFamilyIds(out, ctx);

    // One final decision source for every direct consumer. Finance is protected inside the gate.
    /* v118 (step 6, item c): the gate runs after dedupe (order unchanged). If the gate removes a witness that
       dedupe relied on, the account signal dedupe removed (or changed) is restored and the gate runs once more on
       the restored list. Restoration never bypasses the gate. */
    var _gateRun = function (list) {
      var _envInvoices = _purchaseInvoicesOf(cid, ctx);
      var _customer = (typeof data !== 'undefined' && data && Array.isArray(data.customers))
        ? data.customers.find(function (c) { return c && c.id === cid; }) : null;
      return _integratedAlertPolicy.apply(cid, list, [], {
        products: (typeof data !== 'undefined' && data && Array.isArray(data.products)) ? data.products : [],
        invoices: (_envInvoices || []).slice(),
        today: _sigToday(ctx), customerName: _customer ? _customer.name : ''
      });
    };
    var _audit = _lastDedupeAudit;
    _lastDedupeAudit = null;
    try {
      var _decision = _gateRun(out);
      out = out.filter(function (sig) { return _decision.keepSignal.has(sig); }).map(function (sig) { return _decision.keepSignal.get(sig); });
      var _restore = _audit ? _dedupeRestoreTargets(_audit, function (w) { return _decision.keepSignal.has(w); }) : [];
      if (_restore.length) {
        var _restoredRefs = new Set();
        _restore.forEach(function (e) { if (e.ref && e.snap) _restoreSig(e.ref, e.snap); _restoredRefs.add(e.ref); });
        var _present = new Set(out);
        var _back = _audit.pre.map(function (e) { return e.ref; }).filter(function (r) { return r && _restoredRefs.has(r) && !_present.has(r); });
        out = _back.concat(out);
        var _decision2 = _gateRun(out);
        out = out.filter(function (sig) { return _decision2.keepSignal.has(sig); }).map(function (sig) { return _decision2.keepSignal.get(sig); });
        _logIntelError('dedupe.restore', cid, { message: 'restored ' + _restore.length + ' account signal(s) after the gate removed their witness' });
      }
    } catch (eDecision) {
      /* fail-open: never break signal extraction; the failure is logged and marked on the output */
      _logIntelError('policy.customerSignals', cid, eDecision);
      _markPolicyError(out, cid, eDecision);
    }

    // ------------------------------------------------------------------
    // P-02 Persistence: record occurrence + set status pending|active.
    // Does not remove signals. Risk only scores status === 'active'.
    // ------------------------------------------------------------------
    // All surviving account and SKU signals are persisted once, after the integrated decision gate.
    _persistSignals(out.filter(function (x) { return x && x.status == null; }), ctx, cid);

    // ------------------------------------------------------------------
    // P-03 Seller Feedback: attach evidence + riskModifier when present.
    // Does not change status (P-02) or sourceLevel (P-01). No removals.
    // ------------------------------------------------------------------
    if (typeof applyFeedbackToSignals === 'function') {
      try {
        applyFeedbackToSignals(out, ctx);
      } catch (eFb) {
        // Fail-open: feedback errors must not break signal extraction.
        _logIntelError('feedback.apply', cid, eFb);
      }
    } else if (typeof applyFeedbackToSignal === 'function') {
      try {
        for (var fi = 0; fi < out.length; fi++) applyFeedbackToSignal(out[fi]);
      } catch (eFb2) { _logIntelError('feedback.applySingle', cid, eFb2); }
    }

    // ------------------------------------------------------------------
    // P-06 Seasonality: suppress false decline signals in historical
    // low seasons. Does not change status/sourceLevel/baseline.
    // ------------------------------------------------------------------
    if (typeof adjustSignalForSeasonality === 'function') {
      try {
        for (var sei = 0; sei < out.length; sei++) {
          if (out[sei]) adjustSignalForSeasonality(out[sei], ctx);
        }
      } catch (eSea) { _logIntelError('seasonality.adjust', cid, eSea); }
    }

    return out;
  }

  function _assignFamilyIds(list, ctx) {
    if (typeof resolveFamilyId !== 'function') return;
    for (var fmi = 0; fmi < list.length; fmi++) {
      var fs = list[fmi];
      if (!fs || fs.familyId != null) continue;
      if (fs.productId == null || fs.productId === '' || fs.productId === 'multi') continue;
      try { fs.familyId = resolveFamilyId(fs.productId, ctx); } catch (eFam) { _logIntelError('family.assign', fs.customerId, eFam); }
    }
  }

  function _persistSignals(list, ctx, cid) {
    if (!list || !list.length || typeof applyPersistence !== 'function') return;
    try {
      // v117: when the context reference date is not the system day, the occurrence is dated by it
      var sysDay = (typeof todayISO === 'function') ? todayISO() : null;
      var asOf = _sigToday(ctx);
      if (sysDay && asOf !== sysDay) {
        for (var i = 0; i < list.length; i++) if (list[i]) list[i].detectedAt = asOf + 'T12:00:00.000Z';
      }
      applyPersistence(list, ctx);
    } catch (ePersist) {
      // Fail-open: persistence errors must not break signal extraction.
      _logIntelError('persistence.apply', cid, ePersist);
    }
  }

  /* F4 (v117) — KEY_PRODUCT_LOST / BASKET_SHRINK deduplication against SKU signals.
     An account-level finding is covered ONLY by a witness that means the same thing for the same SKU:
         skuSignal.category === 'LINE_DROP'
         skuSignal.status === 'active'
         skuSignal.productId === affectedProductId
         skuSignal.evidence.currentBasketPresence === 0     (a real number zero)
     null / undefined / '' / false / '0' are NOT a zero witness (the producer must emit a number; the
     consumer is deliberately not loosened with Number()). SKU_DELAY, pending signals, a shared Family
     without the same SKU, or partial coverage of a multi-product finding never remove the account signal.
     Mutates accountSignals in place; never touches the SKU signals. */
  /* v118 (step 6): one predicate for "exact active zero-presence witness". */
  function _isZeroPresenceWitness(ss) {
    if (!ss || ss.category !== 'LINE_DROP' || ss.status !== 'active') return false;   // v118: explicit ACTIVE only
    if (ss.productId == null || ss.productId === '' || ss.productId === 'multi') return false;
    return !!(ss.evidence && ss.evidence.currentBasketPresence === 0);
  }
  function _skuZeroPresenceWitnesses(skuSignals) {
    var covered = Object.create(null);
    for (var i = 0; i < skuSignals.length; i++) {
      if (_isZeroPresenceWitness(skuSignals[i])) covered[skuSignals[i].productId] = true;
    }
    return covered;
  }
  /* v118 (step 6): pid -> the witness object that covers it (same predicate). */
  function _witnessObjectsByPid(skuSignals) {
    var byPid = Object.create(null);
    for (var i = 0; i < skuSignals.length; i++) {
      var ss = skuSignals[i];
      if (_isZeroPresenceWitness(ss) && !byPid[ss.productId]) byPid[ss.productId] = ss;
    }
    return byPid;
  }

  /* v118 (step 6, item c): snapshot of the mutable account-signal fields, to restore them if the gate removes
     the witness that justified the removal. */
  function _snapSig(s) {
    return { value: s.value, severity: s.severity, reason: s.reason, type: s.type, evidence: s.evidence ? JSON.parse(JSON.stringify(s.evidence)) : s.evidence };
  }
  function _restoreSig(s, snap) {
    s.value = snap.value; s.severity = snap.severity; s.reason = snap.reason; s.type = snap.type;
    s.evidence = snap.evidence ? JSON.parse(JSON.stringify(snap.evidence)) : snap.evidence;
  }
  /* Which account signals must come back: those whose dedupe relied on at least one witness that the gate
     no longer keeps (witnessKept(w) === false), or on a witness that is missing. Pure. */
  function _dedupeRestoreTargets(audit, witnessKept) {
    var targets = [];
    if (!audit || !audit.pre) return targets;
    for (var i = 0; i < audit.pre.length; i++) {
      var entry = audit.pre[i];
      var pids = audit.pidsByRef.get(entry.ref);
      if (!pids || !pids.length) continue;
      var lost = pids.some(function (pid) {
        var w = audit.witnessByPid[pid];
        return !w || !witnessKept(w);
      });
      if (lost) targets.push(entry);
    }
    return targets;
  }
  var _lastDedupeAudit = null;

  /* ==========================================================================================
     v118 step 7 (item 12) — DEDUPE OWNERSHIP MAP. Comment only; no behaviour is defined here.

     Stage 0 — grouping SKU            owner: sku_intelligence.js (resolveFamilyId ~L221, _aggregatePairMap ~L251)
       input : invoice lines by productId
       output: one family id per product (analysisGroupId || productId); one SKU_* / LINE_DROP / COMBINED
               signal per family. Nothing in this file regroups.

     Stage 1 — multi-SKU               owner: sku_intelligence.js (MULTI_SKU_DECLINE, productId 'multi', ~L1237)
       input : per-customer decline across products
       output: one signal with productId 'multi'. 'multi' is never a family and never a witness:
               _isZeroPresenceWitness (signals.js) and the family assignment both skip it.

     Stage 2 — Account/SKU dedupe      owner: _dedupeSkuAgainstAccountSignals (this file)
       input : account signals (BASKET_SHRINK, KEY_PRODUCT_LOST) and the SKU witnesses
               (LINE_DROP, status 'active', currentBasketPresence 0, real productId)
       output: an account signal is removed (fully covered) or its evidence is reduced (partial KPL).
               Step 6 records an audit (pre-dedupe snapshot + witnesses used) for stage 3.

     Stage 3 — policy owner            owner: applyPolicy (R6 owner map) through the gate in extractCustomerSignals
       input : the list after stage 2 (witnesses included)
       output: keep / remove decision (keepSignal). If the gate removed a witness that stage 2 relied on,
               the account signal is restored from its snapshot and the gate runs once more.

     Stage 4 — Watch supersession      owner: extractWatchObservations (WATCH_SUPERSESSION_MAP ~L1516–1530)
       input : Watch observations and the Confirmed signals (override or extractCustomerSignals)
       output: a Watch observation is removed when a Confirmed signal of a superseding category exists for
               the same family (resolveFamilyId). Watch never changes Confirmed output.

     Ownership rule: each stage removes or reduces only what it owns. Stage 3 restores only what stage 2
     removed. Stage 4 only touches Watch output. ========================================================= */
  function _dedupeSkuAgainstAccountSignals(accountSignals, skuSignals, ctx) {
    if (!accountSignals || !skuSignals || !skuSignals.length) return;
    var covered = _skuZeroPresenceWitnesses(skuSignals);
    /* v118 (step 6): audit of what dedupe relied on, read by extractCustomerSignals after the gate */
    var pre = accountSignals.map(function (s) { return { ref: s, snap: s ? _snapSig(s) : null }; });
    var pidsByRef = new Map();
    var curRef = null;
    var isCovered = function (pid) {
      var ok = pid != null && pid !== '' && covered[pid] === true;
      if (ok && curRef) { var arr = pidsByRef.get(curRef) || []; arr.push(pid); pidsByRef.set(curRef, arr); }
      return ok;
    };
    _lastDedupeAudit = { pre: pre, pidsByRef: pidsByRef, witnessByPid: _witnessObjectsByPid(skuSignals) };

    for (var j = accountSignals.length - 1; j >= 0; j--) {
      var s = accountSignals[j];
      if (!s) continue;
      curRef = s;

      if (s.category === 'BASKET_SHRINK') {
        var affected = (s.evidence && Array.isArray(s.evidence.affectedProducts)) ? s.evidence.affectedProducts : null;
        if (!affected || !affected.length) continue;     // nothing provable => keep
        var allCovered = true;
        for (var ai = 0; ai < affected.length; ai++) {
          if (!(affected[ai] && isCovered(affected[ai].productId))) { allCovered = false; break; }
        }
        if (allCovered) accountSignals.splice(j, 1);     // every involved SKU has its own exact active witness
        continue;
      }

      if (s.category === 'KEY_PRODUCT_LOST') {
        var remainingNames = [];
        var remainingHard = [];
        var retainedRemaining = [];
        if (s.evidence && Array.isArray(s.evidence.retainedLost)) {
          retainedRemaining = s.evidence.retainedLost.slice();   // independent part: never dropped by hard-lost removal
        }
        var coveredAny = false;
        if (s.evidence && Array.isArray(s.evidence.hardLost)) {
          var hardLost = s.evidence.hardLost;
          for (var hli = 0; hli < hardLost.length; hli++) {
            var hl = hardLost[hli];
            var hardPid = hl && hl.productId;
            if (isCovered(hardPid)) { coveredAny = true; continue; }   // really covered => removed from the hard part
            remainingHard.push(hl);
            remainingNames.push((hl && hl.name) || hardPid || '');
          }
        } else {
          // legacy shape without evidence lists: nothing provable to remove => leave the signal untouched
          continue;
        }
        if (!coveredAny) continue;                           // no real coverage => untouched

        if (remainingHard.length > 0) {
          s.value = remainingHard.length;
          s.severity = 'high';
          s.reason = remainingNames.length === 1
            ? 'محصول کلیدی «' + remainingNames[0] + '» دیگر خریداری نمی‌شود'
            : 'محصولات کلیدی (' + remainingNames.join('، ') + ') دیگر خریداری نمی‌شوند';
          s.evidence = Object.assign({}, s.evidence, { hardLost: remainingHard, retainedLost: retainedRemaining });
        } else if (retainedRemaining.length > 0) {
          var retainedNames = retainedRemaining.map(function (p) {
            var prod = (typeof data !== 'undefined' && Array.isArray(data.products))
              ? data.products.find(function (x) { return x && p && x.id === p.productId; }) : null;
            var groupName = _analysisGroupNameById(prod ? prod.analysisGroupId : null);
            return 'محصول «' + ((p && p.name) || '') + '» دیگر خریداری نمی‌شود، اما گروه تحلیلی «'
              + (groupName || '') + '» با محصول جایگزین حفظ شده است';
          }).filter(Boolean);
          s.value = retainedRemaining.length;
          s.severity = 'low';
          s.reason = retainedNames.join(' — ');
          s.evidence = Object.assign({}, s.evidence, { hardLost: [], retainedLost: retainedRemaining });
        } else {
          accountSignals.splice(j, 1);
        }
      }
    }
  }

  global.extractCustomerSignals = extractCustomerSignals;
  global._intelligenceDedupeSkuAgainstAccount = _dedupeSkuAgainstAccountSignals;   // test seam
  global._behindPatternWatchForTest = _behindPatternWatch;     // v118 test seam (item 3)
  global._integratedAlertPolicyForTest = _integratedAlertPolicy; // v118 test seam (item 1)
  global._logIntelErrorForTest = _logIntelError;               // v118 test seam (item 1)
  global._familyForTest = family;
  global._dedupeRestoreTargetsForTest = _dedupeRestoreTargets;   // v118 step 6 test seam
  global._lastDedupeAuditForTest = function () { return _lastDedupeAudit; };
  global._witnessObjectsByPidForTest = _witnessObjectsByPid;
  global._restoreSigForTest = _restoreSig;
  global._basketShrinkWatchForTest = _basketShrinkWatch;
  global._keyProductLostWatchForTest = _keyProductLostWatch;   // v118 step 6 test seam (item 1 exception)                               // v118 test seam (item 7)
  global._purchaseInvoicesOfForTest = _purchaseInvoicesOf;      // v118 step 5 test seam
  global._watchRawInvoiceSplitForTest = _watchRawInvoiceSplit;  // v118 step 5 test seam
  global._nowISOForTest = _nowISO;                              // v118 step 5 test seam (labels)
  global._markPolicyErrorForTest = _markPolicyError;           // v118 test seam (item 1)

  /* ============================================================
     WATCH / EARLY WARNING LAYER (frozen spec — implementation only)
     ------------------------------------------------------------
     Independent second pipeline. Does NOT reuse Confirmed signal
     objects for detection — only raw customerBehavior()/invoice data.
     Confirmed pipeline above is completely untouched by everything
     below this line.

     Public API: extractWatchObservations(cid, confirmedSignalsOverride?)
     ============================================================ */

  var WATCH_SUPERSESSION_MAP = {
    'PURCHASE_DECLINE_WATCH': ['PURCHASE_DECLINE_SEVERE', 'PURCHASE_DECLINE_MILD'],
    'BEHIND_PATTERN_WATCH': ['BEHIND_PATTERN'],
    'BASKET_SHRINK_WATCH': ['BASKET_SHRINK'],
    'KEY_PRODUCT_LOST_WATCH': ['KEY_PRODUCT_LOST'],
    'SKU_DELAY_WATCH': ['SKU_DELAY'],
    'SKU_QUANTITY_DROP_WATCH': ['SKU_QUANTITY_DROP'],
    'SKU_FREQUENCY_DROP_WATCH': ['SKU_FREQUENCY_DROP'],
    'LINE_DROP_WATCH': ['LINE_DROP'],
    'COMBINED_SKU_WATCH': [
      'SKU_DELAY',
      'SKU_QUANTITY_DROP',
      'SKU_FREQUENCY_DROP',
      'LINE_DROP',
      'COMBINED_SKU_DETERIORATION'
    ]
  };

  /* ---------------------------------------------------------
     Raw invoice split (early half vs late half), independent of
     customerBehavior().decliningProducts. Used only by
     BASKET_SHRINK_WATCH / KEY_PRODUCT_LOST_WATCH (spec 6C/6D
     explicitly require independence from decliningProducts).
     --------------------------------------------------------- */
  function _watchProductName(pid) {
    if (typeof data === 'undefined' || !Array.isArray(data.products)) return pid || '';
    var p = data.products.find(function (x) { return x && x.id === pid; });
    return (p && p.name) ? p.name : (pid || '');
  }

  function _watchRawInvoiceSplit(cid, ctx) {
    if (typeof customerInvoices !== 'function') return null;
    var invs = _purchaseInvoicesOf(cid, ctx);
    var count = invs.length;
    var dayCount = _distinctPurchaseDays(invs);
    if (dayCount < 2) return null; // v118: minimum two distinct purchase days (spec 6C)
    var mid = Math.floor(count / 2);
    var early = invs.slice(0, mid);
    var late = invs.slice(mid);
    function qtyMap(list) {
      var map = Object.create(null);
      for (var i = 0; i < list.length; i++) {
        var items = list[i].items || [];
        for (var j = 0; j < items.length; j++) {
          var it = items[j];
          if (!it || !it.productId || !(it.qty > 0)) continue;
          if (!map[it.productId]) {
            map[it.productId] = { productId: it.productId, name: it.name || _watchProductName(it.productId), qty: 0 };
          }
          map[it.productId].qty += it.qty;
        }
      }
      return map;
    }
    // v117: gross / return / net + ambiguity per product, same allocation rules as customerBehavior
    var detail = null;
    if (typeof _behaviorProductSplit === 'function' && typeof _behaviorReturnPayments === 'function') {
      try { detail = _behaviorProductSplit(invs, _behaviorReturnPayments(cid, ctx), mid, ctx); } catch (eDet) { _logIntelError('watch.productSplit', cid, eDet); detail = null; }
    }
    return { invoiceCount: count, purchaseDayCount: dayCount, early: qtyMap(early), late: qtyMap(late), detail: detail };
  }

  function _watchDetailFields(split, pid) {
    var d = split && split.detail && split.detail[pid];
    if (!d) return {};
    var r2 = function (n) { return Math.round(n * 100) / 100; };
    return {
      lateGrossQty: r2(d.late.gross), lateReturnQty: r2(d.late.ret), lateNetQty: r2(d.late.gross - d.late.ret),
      latePurchaseState: d.latePurchaseState,
      quantityQuality: d.issues.length ? 'uncertain' : 'certain',
      uncertaintyReasons: d.issues.map(function (i) { return { code: i.code, section: i.section, paymentId: i.paymentId, invoiceId: i.invoiceId }; })
    };
  }
  // KEY_PRODUCT_LOST_WATCH is a purchase STOP: only a firm no_purchase late half qualifies
  // (fully returned / uncertain late halves are not a stop). Without detail (no calc helper) keep legacy.
  function _watchIsNoPurchase(split, pid) {
    if (!split || !split.detail) return true;
    var d = split.detail[pid];
    return !d || d.latePurchaseState === 'no_purchase';
  }

  function _mkWatch(cid, category, opts) {
    return {
      customerId: cid,
      productId: opts.productId != null ? opts.productId : null,
      productName: opts.productName != null ? opts.productName : null,
      category: category,
      level: opts.level,
      reason: opts.reason,
      deviationStrength: opts.deviationStrength,
      source: opts.source,
      watchComponents: opts.watchComponents || null,
      evidence: opts.evidence || null
    };
  }

  /* A) PURCHASE_DECLINE_WATCH — raw sales30 vs salesPrev30, independent
     of PURCHASE_DECLINE_MILD/SEVERE thresholds (spec 6A). */
  function _purchaseDeclineWatch(cid, b, out) {
    if (!(b.salesPrev30 > 0)) return;
    var declinePct = ((b.salesPrev30 - b.sales30) / b.salesPrev30) * 100;
    if (!(declinePct >= 15)) return;
    var level = declinePct >= 25 ? 'high' : (declinePct >= 20 ? 'medium' : 'low');
    out.push(_mkWatch(cid, 'PURCHASE_DECLINE_WATCH', {
      level: level,
      reason: 'نشانه‌های زودهنگام کاهش خرید (حدود ' + _fa(declinePct) + '٪) مشاهده می‌شود',
      deviationStrength: Math.min(1, declinePct / 30),
      source: 'account',
      evidence: { salesPrevious30: b.salesPrev30, salesRecent30: b.sales30, declinePercent: declinePct, comparison: '۳۰ روز قبل در برابر ۳۰ روز اخیر' }
    }));
  }

  /* B) BEHIND_PATTERN_WATCH — daysSinceLast / avgIntervalDays (spec 6B). */
  function _behindPatternWatch(cid, b, out) {
    /* v118 (item 3): denominator = distinct purchase-day average (same field family as the Confirmed
       BEHIND_PATTERN rule). Fallback to the legacy same-day average only when the distinct field is absent. */
    var avgDays = (typeof b.avgDistinctIntervalDays === 'number' && b.avgDistinctIntervalDays > 0)
      ? b.avgDistinctIntervalDays
      : b.avgIntervalDays;
    if (!(avgDays > 0) || b.daysSinceLast == null) return;
    var ratio = b.daysSinceLast / avgDays;
    if (!(ratio >= 0.80)) return;
    var level = ratio >= 0.95 ? 'high' : (ratio >= 0.90 ? 'medium' : 'low');
    out.push(_mkWatch(cid, 'BEHIND_PATTERN_WATCH', {
      level: level,
      reason: 'مشتری در حال نزدیک‌شدن به عقب‌افتادن از الگوی معمول خرید است',
      deviationStrength: Math.min(1, ratio),
      source: 'account',
      evidence: { daysSinceLast: b.daysSinceLast, averageIntervalDays: avgDays, ratio: ratio, comparison: 'فاصله فعلی از خرید در برابر فاصله معمول خرید' }
    }));
  }

  /* C) BASKET_SHRINK_WATCH — raw invoice split, independent of
     customerBehavior().decliningProducts (spec 6C).
     ASSUMPTION (spec gives no level bands for this rule — reported in
     the implementation report, not guessed silently): level is 'medium'
     when >=2 products show a meaningful decline, otherwise 'low'.
     "Meaningful decline" per product: earlyQty >= 2 and lateQty <= earlyQty*0.5
     — chosen independently of calc.js's decliningProducts thresholds
     (which require invoiceCount>=4, earlyQty>=2, lateQty<earlyQty*0.6). */
  function _basketShrinkWatch(cid, out, ctx, productsById, lateProductIds) {
    var split = _watchRawInvoiceSplit(cid, ctx);
    if (!split) return;
    var earlyKeys = Object.keys(split.early);
    var decliningCount = 0;
    for (var i = 0; i < earlyKeys.length; i++) {
      var pid = earlyKeys[i];
      var e = split.early[pid];
      var l = split.late[pid];
      var lateQty = l ? l.qty : 0;
      if (e.qty >= 2 && lateQty <= e.qty * 0.5) {
        // Product Analysis Group: a same-group substitute means this SKU's
        // decline is not a "hard" decline — don't count it (spec §4.7).
        if (_isGroupRetained(pid, productsById, lateProductIds)) continue;
        decliningCount++;
      }
    }
    if (decliningCount < 1) return;
    var level = decliningCount >= 2 ? 'medium' : 'low';
    var affected = [];
    for (var ai = 0; ai < earlyKeys.length; ai++) {
      var apid = earlyKeys[ai];
      var ae = split.early[apid];
      var al = split.late[apid];
      var aq = al ? al.qty : 0;
      if (!(ae.qty >= 2 && aq <= ae.qty * 0.5)) continue;
      if (_isGroupRetained(apid, productsById, lateProductIds)) continue;
      affected.push(Object.assign({ productId: apid, productName: ae.name || _watchProductName(apid), earlyQty: ae.qty, lateQty: aq }, _watchDetailFields(split, apid)));
    }
    out.push(_mkWatch(cid, 'BASKET_SHRINK_WATCH', {
      level: level,
      reason: 'افت مقدار کالاهای مشخص بین نیمه اول و نیمه دوم فاکتورها مشاهده می‌شود',
      deviationStrength: Math.min(1, decliningCount / 2),
      source: 'account',
      evidence: {
        comparison: 'نیمه اول فاکتورها در برابر نیمه دوم فاکتورها',
        invoiceCount: split.invoiceCount,
        earlyInvoiceCount: Math.floor(split.invoiceCount / 2),
        lateInvoiceCount: split.invoiceCount - Math.floor(split.invoiceCount / 2),
        affectedProducts: affected
      }
    }));
  }

  /* D) KEY_PRODUCT_LOST_WATCH — raw split-history, independent of
     customerBehavior().decliningProducts (spec 6D). Exact thresholds
     given by spec: earlyQty >= 3, lateQty === 0.
     ASSUMPTION (spec gives no level bands for this rule — reported,
     not guessed silently): same medium/low convention as 6C above. */
  function _keyProductLostWatch(cid, out, ctx, productsById, lateProductIds) {
    var split = _watchRawInvoiceSplit(cid, ctx);
    if (!split) return;
    var earlyKeys = Object.keys(split.early);
    var lostCount = 0;
    for (var i = 0; i < earlyKeys.length; i++) {
      var pid = earlyKeys[i];
      var e = split.early[pid];
      var l = split.late[pid];
      var lateQty = l ? l.qty : 0;
      if (e.qty >= 3 && lateQty === 0) {
        if (!_watchIsNoPurchase(split, pid)) continue;
        // Product Analysis Group: retained-by-group SKU never becomes a
        // hard-lost Watch item (spec §4.6). Watch lifecycle untouched otherwise.
        if (_isGroupRetained(pid, productsById, lateProductIds)) continue;
        lostCount++;
      }
    }
    if (lostCount < 1) return;
    var level = lostCount >= 2 ? 'medium' : 'low';
    var lostProducts = [];
    for (var li = 0; li < earlyKeys.length; li++) {
      var lpid = earlyKeys[li];
      var le = split.early[lpid];
      var ll = split.late[lpid];
      var lq = ll ? ll.qty : 0;
      if (!(le.qty >= 3 && lq === 0)) continue;
      if (!_watchIsNoPurchase(split, lpid)) continue;
      if (_isGroupRetained(lpid, productsById, lateProductIds)) continue;
      lostProducts.push(Object.assign({ productId: lpid, productName: le.name || _watchProductName(lpid), earlyQty: le.qty, lateQty: lq }, _watchDetailFields(split, lpid)));
    }
    out.push(_mkWatch(cid, 'KEY_PRODUCT_LOST_WATCH', {
      level: level,
      reason: 'توقف زودهنگام خرید یک یا چند محصول کلیدی مشاهده می‌شود',
      deviationStrength: Math.min(1, lostCount / 2),
      source: 'account',
      evidence: {
        comparison: 'نیمه اول فاکتورها در برابر نیمه دوم فاکتورها',
        invoiceCount: split.invoiceCount,
        earlyInvoiceCount: Math.floor(split.invoiceCount / 2),
        lateInvoiceCount: split.invoiceCount - Math.floor(split.invoiceCount / 2),
        lostProducts: lostProducts
      }
    }));
  }

  /* Suppression (spec 11/12): a Watch is suppressed only when a mapped
     Confirmed signal with the SAME customerId+productId identity has
     status === 'active'. Pending Confirmed never suppresses a Watch. */
  function _isWatchSuppressedByConfirmed(watch, confirmedSignals) {
    var superseded = WATCH_SUPERSESSION_MAP[watch.category];
    if (!superseded || !superseded.length || !confirmedSignals || !confirmedSignals.length) return false;
    // Identity = customerId + FAMILY (analysisGroupId||productId, runtime).
    // For products without a group this equals the legacy productId match.
    function _wid(pid, fid) {
      if (pid == null || pid === '' || pid === 'multi') return null;
      if (fid != null && fid !== '') return fid;
      return (typeof resolveFamilyId === 'function') ? resolveFamilyId(pid) : pid;
    }
    var wantPid = _wid(watch.productId, watch.familyId);
    for (var i = 0; i < confirmedSignals.length; i++) {
      var s = confirmedSignals[i];
      if (!s || s.status !== 'active') continue;
      if (superseded.indexOf(s.category) === -1) continue;
      var sPid = _wid(s.productId, s.familyId);
      if (sPid === wantPid) return true;
    }
    return false;
  }

  /* Memo signature of a confirmed-signals override: exactly the fields that
     _isWatchSuppressedByConfirmed reads (status === 'active', a category listed
     in WATCH_SUPERSESSION_MAP, productId, familyId). Overrides that suppress the
     same set of watches share a slot; different ones never do. */
  function _watchOverrideSignature(list) {
    var relevant = Object.create(null);
    var mapKeys = Object.keys(WATCH_SUPERSESSION_MAP);
    for (var i = 0; i < mapKeys.length; i++) {
      var cats = WATCH_SUPERSESSION_MAP[mapKeys[i]];
      for (var j = 0; j < cats.length; j++) relevant[cats[j]] = true;
    }
    var parts = [];
    for (var k = 0; k < list.length; k++) {
      var s = list[k];
      if (!s || s.status !== 'active' || !relevant[s.category]) continue;
      parts.push([s.category, s.productId == null ? '' : s.productId, s.familyId == null ? '' : s.familyId]);
    }
    parts.sort(function (a, b) { return JSON.stringify(a) < JSON.stringify(b) ? -1 : 1; });
    return JSON.stringify(parts);
  }

  /* Main Watch entry point (spec 4/5).
     confirmedSignalsOverride: optional — lets a caller that already
     computed extractCustomerSignals(cid) this render cycle (e.g.
     customer.js, which must call both per spec §15) pass it in to
     avoid a redundant recomputation. When omitted, computed internally. */
  function _extractWatchObservationsRaw(cid, confirmedSignalsOverride, ctx, skipMemo) {
    if (ctx && typeof ctx.memo === 'function' && !skipMemo) {
      // The optional confirmedSignalsOverride is part of the function input.
      // Keep override and self-computed results in separate memo slots so a
      // prior call cannot silently satisfy a later call with a different
      // input shape.
      // For an array override the slot is keyed by the CONTENT that actually
      // drives suppression (see _watchOverrideSignature), so [] (raw) and a
      // real confirmed list can never share a result.
      var watchMemoKey = String(cid) + ':' + (Array.isArray(confirmedSignalsOverride)
        ? 'override:' + _watchOverrideSignature(confirmedSignalsOverride)
        : 'self');
      return ctx.memo('watchObservations', watchMemoKey, function () {
        return extractWatchObservations(cid, confirmedSignalsOverride, ctx, true);
      });
    }
    var out = [];
    if (!cid) return out;
    if (typeof customerBehavior !== 'function') return out;
    var b = customerBehavior(cid, ctx);
    if (!b) return out;

    // Product Analysis Group: computed ONCE here and reused by both
    // consumer Watch functions below — never re-scans invoice history per Watch.
    var productsById = _buildProductsByIdMap();
    var lateProductIds = _getConfirmedLateProductIds(cid, ctx);

    _purchaseDeclineWatch(cid, b, out);
    _behindPatternWatch(cid, b, out);
    _basketShrinkWatch(cid, out, ctx, productsById, lateProductIds);
    _keyProductLostWatch(cid, out, ctx, productsById, lateProductIds);

    if (typeof extractSkuWatchObservations === 'function') {
      try {
        var skuW = extractSkuWatchObservations(cid, ctx) || [];
        for (var i = 0; i < skuW.length; i++) {
          if (skuW[i]) out.push(skuW[i]);
        }
      } catch (eSkuW) { /* fail-open: Watch errors must never break the page */ _logIntelError('watch.skuObservations', cid, eSkuW); }
    }

    var confirmed;
    if (Array.isArray(confirmedSignalsOverride)) {
      confirmed = confirmedSignalsOverride;
    } else {
      confirmed = [];
      if (typeof extractCustomerSignals === 'function') {
        try { confirmed = extractCustomerSignals(cid, ctx) || []; } catch (eConf) { _logIntelError('watch.confirmedForSupersession', cid, eConf); confirmed = []; }
      }
    }

    var visible = [];
    for (var j = 0; j < out.length; j++) {
      if (out[j] && !_isWatchSuppressedByConfirmed(out[j], confirmed)) visible.push(out[j]);
    }
    return visible;
  }

  // Watch observations share the SAME customer-level decision with confirmed signals.
  // R7 (one account-volume advisory) and P1 (pause/return advisory) are global
  // across both sources; evaluating watches alone can emit a second volume alert.
  function extractWatchObservations(cid, confirmedSignalsOverride, ctx, skipMemo) {
    var raw = _extractWatchObservationsRaw(cid, confirmedSignalsOverride, ctx, skipMemo) || [];
    try {
      // Match the legacy combined-policy contract: confirmed signals are ordered
      // before Watch candidates, so R7/P1 resolve once for the whole customer.
      var confirmed = (typeof extractCustomerSignals === 'function')
        ? (extractCustomerSignals(cid, ctx) || [])
        : []; // always include Confirmed for customer-wide R7/P1, even when raw generation passes []
      var invs = _purchaseInvoicesOf(cid, ctx);
      var cust = (typeof data !== 'undefined' && data && Array.isArray(data.customers)) ? data.customers.find(function(c){return c && c.id === cid;}) : null;
      var decision = _integratedAlertPolicy.apply(cid, confirmed, raw, {
        products: (typeof data !== 'undefined' && data && Array.isArray(data.products)) ? data.products : [],
        invoices: (invs || []).slice(),
        today: _sigToday(ctx), customerName: cust ? cust.name : ''
      });
      return raw.filter(function(w){return decision.keepWatch.has(w);}).map(function(w){return decision.keepWatch.get(w);});
    } catch (eDecision) { _logIntelError('policy.watchObservations', cid, eDecision); return raw; }
  }
  global.extractWatchObservations = extractWatchObservations;
  global._extractWatchObservationsRaw = _extractWatchObservationsRaw;
  global.WATCH_SUPERSESSION_MAP = WATCH_SUPERSESSION_MAP;

})(typeof window !== 'undefined' ? window : this);
