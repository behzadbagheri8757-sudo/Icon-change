/* js/computation-bank.js — execution-scoped derived-data bank.
 *
 * A context is created at the start of a render/reconcile execution and
 * discarded when that execution finishes. It never writes to storage and it
 * never survives a data refresh. The small public surface is intentional:
 * callers pass the context explicitly to pure calculation layers.
 */
'use strict';

var RECEIVABLE_ATTENTION_DEFAULTS = {
  amountFloor: 10000000,
  daysFloor: 10
};


/* ---- v117: shared analysis reference date (asOfDate) ---------------------------------------
 * ctx.asOfDate is the reference DAY for time-based analysis (not a historical replay of the CRM).
 * Calendar-day arithmetic only: Date.UTC on Y/M/D components, never a division of two local
 * midnights (a DST change would make that 23h/25h). Invalid / missing dates => null. */
function _analysisDayNumber(value) {
  if (value == null || value === '') return null;
  var y, m, d;
  if (Object.prototype.toString.call(value) === '[object Date]') {
    if (isNaN(value.getTime())) return null;
    y = value.getFullYear(); m = value.getMonth() + 1; d = value.getDate();
  } else {
    var mt = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
    if (!mt) return null;
    y = +mt[1]; m = +mt[2]; d = +mt[3];
  }
  if (!(y >= 1000 && y <= 9999) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return null;
  var t = Date.UTC(y, m - 1, d);
  var chk = new Date(t);
  // real calendar validity (rejects 2026-02-30, 2026-13-01 ...): regex alone is not enough
  if (chk.getUTCFullYear() !== y || chk.getUTCMonth() !== m - 1 || chk.getUTCDate() !== d) return null;
  return Math.round(t / 86400000);
}
function _analysisNormalizeDay(value) {
  var n = _analysisDayNumber(value);
  if (n == null) return null;
  var dt = new Date(n * 86400000);
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
}
/* Reference day of a context; without a (valid) context date it is the system's today. */
function analysisToday(ctx) {
  var v = ctx && _analysisNormalizeDay(ctx.asOfDate);
  if (v) return v;
  var t = (typeof todayISO === 'function') ? _analysisNormalizeDay(todayISO()) : null;
  if (t) return t;
  var n = new Date();
  return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0');
}
/* asOfDate - isoDate in whole calendar days. Future date => negative (caller clamps). Invalid => null. */
function analysisDaysAgo(isoDate, ctx) {
  var a = _analysisDayNumber(analysisToday(ctx));
  var b = _analysisDayNumber(isoDate);
  if (a == null || b == null) return null;
  return a - b;
}
/* ISO day = reference day minus n calendar days. */
function analysisISODaysAgo(n, ctx) {
  var a = _analysisDayNumber(analysisToday(ctx));
  if (a == null) return null;
  var dt = new Date((a - Number(n)) * 86400000);
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
}

/* v118 (group B) — shared invoice helpers for the Intelligence layer. Pure functions, global.

   Item 4 — «خرید معتبر» predicate: a valid ISO day, not after the reference day, total > 0, at least one
   line with qty > 0, and NOT fully returned. A fully returned invoice is the one calc.js classifies as
   'full' by _relationshipInvoiceReturnState (every ordered product returned in full). Partial returns keep
   the invoice a purchase. Rule counts use the distinct purchase day (purchaseDayOf).
   purchaseInvoicesFor() is the single list every Intelligence consumer uses (step 5).

   Item 5 — line values for shares and SKU revenue: qty*price minus line discount, then the invoice-level
   discount (fixed amount, or percent of the line total when discountType === 'percent') allocated to each
   line in proportion to its value. Gross after discount; returns are not subtracted (same as before).

   Item 8 — invoice order: date, then invoice number (string order, identical to calc.js), then id. */
function isValidPurchaseInvoice(inv, asOfISO) {
  if (!inv) return false;
  var day = String(inv.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  if (asOfISO && day > String(asOfISO).slice(0, 10)) return false;
  if (!((Number(inv.total) || 0) > 0)) return false;
  var items = inv.items || [];
  for (var i = 0; i < items.length; i++) {
    if (items[i] && (Number(items[i].qty) || 0) > 0) return true;
  }
  return false;
}
function purchaseDayOf(inv) { return String((inv && inv.date) || '').slice(0, 10); }

/* v118 (step 5) — the purchase invoices of one customer, in the shared order: valid under the predicate and
   not fully returned (calc.js _relationshipReturnIndex + _relationshipInvoiceReturnState). If the return index
   is not available (no context payments), only the predicate applies and the caller is told via the
   error hook (the fail-open path never breaks the signal). */
function purchaseInvoicesFor(cid, ctx) {
  if (typeof customerInvoices !== 'function') return [];
  var asOf = analysisToday(ctx);
  var valid = customerInvoices(cid, ctx).filter(function (inv) { return isValidPurchaseInvoice(inv, asOf); });
  var idx = null;
  if (valid.length && typeof _relationshipReturnIndex === 'function' && ctx && typeof ctx.customerPayments === 'function') {
    var ids = Object.create(null);
    for (var i = 0; i < valid.length; i++) { if (valid[i].id) ids[valid[i].id] = true; }
    try { idx = _relationshipReturnIndex(cid, ids, ctx); } catch (eIdx) { idx = null; }
  }
  var out = valid.filter(function (inv) {
    if (!idx || !inv.id) return true;
    return (typeof _relationshipInvoiceReturnState !== 'function') ||
      _relationshipInvoiceReturnState(inv, idx.byInv[inv.id]) !== 'full';
  });
  return out.slice().sort(invoiceOrderCmp);
}

/* v118 (step 4) — calendar day on the DEVICE clock (same definition as todayISO), for a Date or an ISO
   instant. A plain YYYY-MM-DD is returned unchanged (it is already a business day). UTC slicing of an
   instant gives the wrong day for 00:00–03:30 in Iran (UTC+03:30), so it is not used for day keys. */
function localDayOf(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  var d = (value instanceof Date) ? value : new Date(value);
  if (isNaN(d.getTime())) return null;
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function invoiceOrderCmp(a, b) {
  return String(a.date || '').localeCompare(String(b.date || ''))
    || String(a.number || '').localeCompare(String(b.number || ''))
    || String(a.id || '').localeCompare(String(b.id || ''));
}
function invoiceDiscountAmount(inv, base) {
  var d = Number(inv && inv.discount) || 0;
  if (!(d > 0) || !(base > 0)) return 0;
  return (inv.discountType === 'percent') ? Math.min(base, base * d / 100) : Math.min(base, d);
}
function invoiceLineValues(inv) {
  var items = (inv && inv.items) || [];
  var vals = new Array(items.length), sum = 0, i;
  for (i = 0; i < items.length; i++) {
    var it = items[i];
    vals[i] = 0;
    if (!it || !((Number(it.qty) || 0) > 0)) continue;
    var v = it.qty * (Number(it.price) || 0) - (Number(it.discount) || 0);
    vals[i] = v;
    sum += v;
  }
  var disc = invoiceDiscountAmount(inv, sum);
  if (disc > 0 && sum > 0) {
    for (i = 0; i < items.length; i++) vals[i] = vals[i] - disc * vals[i] / sum;
  }
  return vals;
}

(function (global) {
  function createComputationContext(options) {
    options = options || {};
    var source = options.data || global.data || {};
    var values = Object.create(null);
    function byBuyer(table,id){
      const index=memoStable('buyerIndexes',table,function(){
        const groups=new Map();
        for(const row of source[table]||[]){
          if(!row)continue;
          if(!groups.has(row.customerId))groups.set(row.customerId,[]);
          groups.get(row.customerId).push(row);
        }
        return groups;
      });
      return index.get(id)||[];
    }

    /* v117: reference date. options.asOfDate > options.referenceDate (legacy callers) > today. */
    var initialAsOf = _analysisNormalizeDay(options.asOfDate) ||
      _analysisNormalizeDay(options.referenceDate) ||
      (typeof todayISO === 'function' ? _analysisNormalizeDay(todayISO()) : null) ||
      _analysisNormalizeDay(new Date());

    /* v118 (item 9) — memo freshness. Every memo entry belongs to one data state: the lengths of the source
       arrays plus ctx.dataEpoch. When that state changes, all memo buckets and the SKU pair-map cache are
       cleared. A change to a record that keeps every length (for example a quantity edit) is NOT detected
       by the signature: the caller must call ctx.invalidate() after such a mutation. */
    var _dataSig = null;
    function _sourceSig() {
      var d = source || {};
      function L(a) { return Array.isArray(a) ? a.length : -1; }
      return [L(d.invoices), L(d.payments), L(d.customers), L(d.products), L(d.checks),
              L(d.paymentPromises), L(d.deliveryPromises), L(d.inventoryLayers), L(d.returns),
              ctx.dataEpoch].join('|');
    }
    function _syncData() {
      var sig = _sourceSig();
      if (sig === _dataSig) return;
      _dataSig = sig;
      var keys = Object.keys(values);
      for (var i = 0; i < keys.length; i++) delete values[keys[i]];
      ctx.aggregatePairMapCache = Object.create(null);
    }

    function memoCore(bucket, key, producer, dateKey) {
      _syncData();
      var group = values[bucket];
      if (!group) group = values[bucket] = Object.create(null);
      var normalized = (dateKey ? dateKey + '|' : '') + String(key == null ? '__default__' : key);
      if (Object.prototype.hasOwnProperty.call(group, normalized)) return group[normalized];
      var value = producer();
      group[normalized] = value;
      return value;
    }
    /* Public memo: the CURRENT ctx.asOfDate is part of the key (read at call time, so changing
       ctx.asOfDate on the same context, A -> B -> A, never serves another date's result). */
    function memo(bucket, key, producer) {
      return memoCore(bucket, key, producer, analysisToday(ctx));
    }
    /* Date-independent raw indexes (invoices of a customer, product by id ...) are not rebuilt
       when only the reference date changes. */
    function memoStable(bucket, key, producer) {
      return memoCore(bucket, key, producer, '');
    }

    var ctx = {
      data: source,
      values: values,
      asOfDate: initialAsOf,
      memo: memo,
      memoStable: memoStable,
      aggregatePairMapCache: Object.create(null),
      dataEpoch: 0,
      /* Call after mutating a source record in place without changing any array length. */
      invalidate: function () { ctx.dataEpoch = (ctx.dataEpoch || 0) + 1; _syncData(); },

      customerInvoices: function (cid) {
        return memoStable('customerInvoices', cid, function () {
          return byBuyer('invoices',cid);
        });
      },
      customerPayments: function (cid) {
        return memoStable('customerPayments', cid, function () {
          return byBuyer('payments',cid);
        });
      },
      customerChecks: function (cid) {
        return memoStable('customerChecks', cid, function () {
          return byBuyer('checks',cid);
        });
      },
      /* Pending payment promise of a customer (js/payment-promises.js). A customer with an active
         promise is handled by the promise flow, not by the generic receivable follow-up. */
      activePromise: function (cid) {
        return memoStable('activePromise', cid, function () {
          var best = null;
          (source.paymentPromises || []).forEach(function (p) {
            if (!p || p.customerId !== cid || p.status !== 'pending') return;
            if (!best || String(p.promiseDate) < String(best.promiseDate)) best = p;
          });
          return best;
        });
      },
      customerById: function (cid) {
        return memoStable('customerById', cid, function () {
          return (source.customers || []).find(function (row) {
            return row && row.id === cid;
          }) || null;
        });
      },
      productById: function (pid) {
        return memoStable('productById', pid, function () {
          return (source.products || []).find(function (row) {
            return row && row.id === pid;
          }) || null;
        });
      },
      receivableAttention: function (opts) {
        opts = opts || {};
        var amountFloor = Number.isFinite(Number(opts.amountFloor))
          ? Number(opts.amountFloor)
          : RECEIVABLE_ATTENTION_DEFAULTS.amountFloor;
        var daysFloor = Number.isFinite(Number(opts.daysFloor))
          ? Number(opts.daysFloor)
          : RECEIVABLE_ATTENTION_DEFAULTS.daysFloor;
        var memoKey = amountFloor + '|' + daysFloor;

        return memo('receivableAttention', memoKey, function () {
          var out = { count: 0, totalBalance: 0, rows: [], byCustomerId: {}, legacyByCustomerId: {}, promisedByCustomerId: {} };
          var customers = Array.isArray(source.customers) ? source.customers : [];

          for (var i = 0; i < customers.length; i++) {
            var c = customers[i];
            if (!c || c.active === false) continue;

            var t = null;
            try {
              t = (typeof customerTotals === 'function')
                ? customerTotals(c.id, ctx)
                : null;
            } catch (e) { t = null; }
            if (!t || !(t.balance > 0)) continue;

            // ---- Payment follow-up (single logic for dashboard + customer page) ----
            // The follow-up period belongs to the LATEST invoice:
            //   start  = invoice.dueDate (if the seller set one) else invoice.date
            //   grace  = 0 days when dueDate is set (appears ON the chosen date),
            //            daysFloor (10) days when only the invoice date is known
            //   amount = what is still unpaid on THAT invoice only (FIFO remainder, capped by the balance)
            // Debt left on earlier invoices / opening balance is kept, shown separately as
            // legacyBalance, and never changes the count or amount of the new period.
            var cycle = null;
            try { cycle = _paymentCycle(c.id, ctx, t); } catch (eCy) { cycle = null; }
            if (cycle) {
              if (cycle.legacyBalance > 0) out.legacyByCustomerId[c.id] = { amount: cycle.legacyBalance, oldestDate: cycle.legacyOldestDate };
              if (!cycle.invoice || !(cycle.remaining >= amountFloor)) continue;
              var startDate = cycle.dueDate || cycle.invoice.date;
              var graceDays = cycle.dueDate ? 0 : daysFloor;
              var dsc = analysisDaysAgo(startDate, ctx);
              if (dsc == null || !isFinite(dsc) || dsc < graceDays) continue;   // not due yet => no follow-up
              var rowC = {
                customerId: c.id, name: c.name || '', balance: cycle.remaining,
                refDate: startDate, refKind: cycle.dueDate ? 'invoice_due' : 'invoice_date',
                daysSince: Math.round(dsc), invoiceId: cycle.invoice.id,
                legacyBalance: cycle.legacyBalance || 0, totalBalance: t.balance
              };
              // Active payment promise => follow-up belongs to the promise (snoozed until it is resolved).
              var promisedC = ctx.activePromise(c.id);
              if (promisedC && !isAggregateOneOffCustomer(c)) { out.promisedByCustomerId[c.id] = promisedC; continue; }
              out.rows.push(rowC);
              out.byCustomerId[c.id] = rowC;
              continue;
            }

            // ---- fallback (allocation unavailable): previous behaviour ----
            if (!(t.balance >= amountFloor)) continue;
            var lastDate = null;
            var refKind = 'payment';

            var pays = ctx.customerPayments(c.id) || [];
            for (var p = 0; p < pays.length; p++) {
              var pay = pays[p];
              if (!pay || !pay.date) continue;
              if (['cash', 'card', 'transfer'].indexOf(pay.method) === -1) continue;
              if (!lastDate || String(pay.date) > String(lastDate)) lastDate = String(pay.date);
            }

            var chks = ctx.customerChecks(c.id) || [];
            for (var k = 0; k < chks.length; k++) {
              var ch = chks[k];
              if (!ch || ch.status !== 'cleared') continue;
              var d = ch.dueDate || ch.date;
              if (!d) continue;
              if (!lastDate || String(d) > String(lastDate)) lastDate = String(d);
            }

            if (!lastDate) {
              refKind = 'no_payment_history';
              var invs = ctx.customerInvoices(c.id) || [];
              for (var v = 0; v < invs.length; v++) {
                var inv = invs[v];
                if (!inv || !inv.date) continue;
                if (!lastDate || String(inv.date) > String(lastDate)) lastDate = String(inv.date);
              }
            }
            if (!lastDate) continue;

            var days = analysisDaysAgo(lastDate, ctx);
            if (days == null || !isFinite(days) || days < daysFloor) continue;

            var promised = ctx.activePromise(c.id);
            if (promised && !isAggregateOneOffCustomer(c)) { out.promisedByCustomerId[c.id] = promised; continue; }
            var row = {
              customerId: c.id,
              name: c.name || '—',
              balance: t.balance,
              refDate: lastDate,
              refKind: refKind,
              daysSince: Math.round(days)
            };
            out.rows.push(row);
            out.byCustomerId[c.id] = row;
          }

          out.rows.sort(function (a, b) {
            return b.balance - a.balance
              || b.daysSince - a.daysSince
              || String(a.name).localeCompare(String(b.name), 'fa');
          });
          out.count = out.rows.length;
          out.totalBalance = out.rows.reduce(function (s, r) { return s + r.balance; }, 0);
          return out;
        });
      }
    };

    return ctx;
  }

  // Payment cycle of a customer = latest invoice + its own unpaid remainder; everything older is "legacy".
  function _paymentCycle(cid, ctx, totals) {
    if (typeof customerFifoAllocation !== 'function') return null;
    var invs = (ctx.customerInvoices(cid) || []).filter(function (i) { return i && i.date; });
    var alloc = customerFifoAllocation(cid);
    if (!alloc || !alloc.invRemain) return null;
    var latest = null;
    for (var i = 0; i < invs.length; i++) {
      var inv = invs[i];
      if (!latest || String(inv.date) > String(latest.date) ||
          (String(inv.date) === String(latest.date) && (Number(inv.number) || 0) > (Number(latest.number) || 0))) latest = inv;
    }
    var balance = totals && totals.balance > 0 ? totals.balance : 0;
    var rem = latest ? Math.max(0, Number(alloc.invRemain[latest.id]) || 0) : 0;
    rem = Math.min(rem, balance);                       // returns / credits can settle more than the FIFO sees
    var legacy = 0, oldest = null;
    for (var j = 0; j < invs.length; j++) {
      if (latest && invs[j].id === latest.id) continue;
      var r = Math.max(0, Number(alloc.invRemain[invs[j].id]) || 0);
      if (r > 0.5) { legacy += r; if (!oldest || String(invs[j].date) < String(oldest)) oldest = String(invs[j].date); }
    }
    var opening = Math.max(0, Number(alloc.openingRemaining) || 0);
    if (opening > 0.5) legacy += opening;
    legacy = Math.min(legacy, Math.max(0, balance - rem));   // never show more legacy than the real balance
    var due = (latest && typeof latest.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(latest.dueDate)) ? latest.dueDate : null;
    return { invoice: latest, remaining: rem, dueDate: due, legacyBalance: legacy, legacyOldestDate: oldest };
  }

  global.createComputationContext = createComputationContext;
})(typeof window !== 'undefined' ? window : this);