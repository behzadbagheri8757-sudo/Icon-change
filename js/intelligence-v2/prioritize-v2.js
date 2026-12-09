/* V2 prioritisation, action proposal and explanation (shadow).
 * Pure. Weights are fixed, documented, and NOT tuned to labels:
 *   priority = 0.35*evidence + 0.25*severity + 0.20*economic + 0.20*timing
 *   evidence : purchasePeriods capped at 6, /6                     (V2 purchase-history validation)
 *   severity : cause order (OVERDUE, BASKET_DROP, DECLINE, ...)    (V2 fixed table)
 *   economic : unit margin x median quantity, normalised in batch  (sale price from invoices, cost from CRM FIFO)
 *   timing   : visit due now (CRM visitOverdueDays>0) = 1; within 7 days of proposeFrom = 0.5; else 0
 * Stock guard: if CRM says nothing is sellable, a sales offer becomes 'check_stock_first'.
 */
(function (global) {
  'use strict';
  var SEVERITY = { V2_OVERDUE: 0.9, V2_BASKET_DROP: 0.8, V2_DECLINE_FREQ: 0.7, V2_DECLINE_QTY: 0.7, V2_REPURCHASE_DUE: 0.4,
                   V2_LOW_FREQ_CHECK: 0.2, V2_VALUE_CHECK: 0.3, V2_CROSS_SELL_EXPERIMENTAL: 0.3 };
  var ACTION = { V2_OVERDUE: 'offer_restock', V2_BASKET_DROP: 'ask_reason_for_stop', V2_DECLINE_FREQ: 'review_reduced_purchases',
                 V2_DECLINE_QTY: 'review_reduced_quantity', V2_REPURCHASE_DUE: 'offer_restock', V2_LOW_FREQ_CHECK: 'check_only',
                 V2_VALUE_CHECK: 'check_only', V2_CROSS_SELL_EXPERIMENTAL: 'offer_new_product_experimental' };
  var OFFER = { offer_restock: 1, offer_new_product_experimental: 1 };
  var DAY = 864e5;
  function timingOf(visit, proposeFrom, today) {
    var overdue = visit && visit.overdueDays && visit.overdueDays.value;
    if (overdue != null && overdue > 0) return { value: 1, why: 'CRM: visit overdue by ' + overdue + ' days', source: visit.overdueDays.source };
    if (proposeFrom) { var d = (new Date(today) - new Date(proposeFrom)) / DAY; if (d >= -7) return { value: d >= 0 ? 1 : 0.5, why: 'proposeFrom ' + proposeFrom, source: 'V2' }; }
    return { value: 0, why: 'not yet due', source: 'V2' };
  }
  /** rank(items, {today, adapter, unitMargin}) -> sorted items with priority, parts, action and explanation. */
  function rank(items, opts) {
    var today = opts.today, adapter = opts.adapter || null;
    var margins = items.map(function (c) { return c._unitMargin || 0; });
    var maxMargin = Math.max.apply(null, [1].concat(margins));
    var out = items.map(function (c, i) {
      var ev = Math.min(6, c.purchasePeriods || 0) / 6;
      var sev = SEVERITY[c.category] != null ? SEVERITY[c.category] : 0.3;
      var econ = Math.max(0, Math.min(1, (c._unitMargin || 0) / maxMargin));
      var visit = adapter ? adapter.visit(c.customerId) : null;
      var tim = timingOf(visit, c.evidence && c.evidence.proposeFrom, today);
      var pr = 0.35 * ev + 0.25 * sev + 0.20 * econ + 0.20 * tim.value;
      var action = ACTION[c.category] || 'review';
      var stockBlocked = c.stock && c.stock.sellable !== true;          // false (none sellable) or null (unknown): no sales offer
      if (stockBlocked && OFFER[action]) action = 'check_stock_first';
      return Object.assign({}, c, { priority: +pr.toFixed(3),
        priorityParts: { evidence: +ev.toFixed(2), severity: sev, economic: +econ.toFixed(2), timing: tim.value },
        proposedAction: action, _i: i,
        explanation: {
          why: c.category + ' — causes: ' + ((c.explain && c.explain.causes) || []).join(', '),
          evidence: c.explain || null,
          facts: { history: c.history || null, stock: c.stock || null, timing: tim, visit: visit ? { cadenceDays: visit.cadenceDays, overdueDays: visit.overdueDays } : null,
                   margin: { unitMargin: c._unitMargin == null ? null : +c._unitMargin.toFixed(0), unitCost: c._unitCost == null ? null : +c._unitCost.toFixed(0), costSource: c._costSource || null, costCoverage: c._costCoverage || null, normalised: +econ.toFixed(2) },
                   customerBehavior: c._behavior || null },
          score: { priority: +pr.toFixed(3), parts: { evidence: +ev.toFixed(2), severity: sev, economic: +econ.toFixed(2), timing: tim.value } },
          action: action, stockBlocked: !!stockBlocked
        } });
    });
    return out.sort(function (a, b) { return b.priority - a.priority || a._i - b._i; }).map(function (x) { delete x._i; return x; });
  }
  global.BagheriIntelligenceV2Prioritize = Object.freeze({ rank: rank, ACTION: Object.freeze(ACTION), SEVERITY: Object.freeze(SEVERITY) });
})(typeof window !== 'undefined' ? window : this);
