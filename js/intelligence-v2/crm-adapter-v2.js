/* V2 adapter over EXISTING CRM computations (shadow). Nothing here recomputes CRM business logic.
 * The caller injects the CRM functions (in the app: the globals; in tests: the real CRM files loaded over a backup).
 * Every fact carries its source so each recommendation can be audited.
 *   productHistory(cid) -> customerProductPurchaseHistory   (purchase days and last date, returns netted by CRM)
 *   profit(cid)         -> customerProfit                   (customer profit)
 *   fifoUnitCost(pid)   -> productFifoUnitCost              (FIFO unit cost)
 *   availableQty(pid)   -> fifoAvailableQty                 (company stock available to sell)
 *   visitCadence(cid)   -> visitCadence                     (expected days between visits)
 *   visitOverdueDays(cid) -> visitOverdueDays               (days overdue; >0 = visit due now)
 * Missing function => fact is null with source 'missing' (never a silent default).
 */
(function (global) {
  'use strict';
  function call(fn, args, source) {
    if (typeof fn !== 'function') return { value: null, source: 'missing:' + source };
    try { var v = fn.apply(null, args); return { value: (v === undefined ? null : v), source: 'CRM:' + source }; }
    catch (e) { return { value: null, source: 'error:' + source + ':' + e.message }; }
  }
  /** makeAdapter(crm) -> object with normalised, source-tagged accessors. */
  function makeAdapter(crm) {
    crm = crm || {};
    var histCache = Object.create(null);
    return {
      productHistory: function (cid) {
        var k = String(cid);
        if (!histCache[k]) histCache[k] = call(crm.productHistory, [cid], 'customerProductPurchaseHistory');
        var rows = histCache[k].value; var byP = Object.create(null);
        if (Array.isArray(rows)) rows.forEach(function (r) { byP[String(r.productId)] = r; });
        return { byProduct: byP, source: histCache[k].source };
      },
      profit: function (cid) { return call(crm.profit, [cid], 'customerProfit'); },
      fifoUnitCost: function (pid) { return call(crm.fifoUnitCost, [pid], 'productFifoUnitCost'); },
      availableQty: function (pid) { return call(crm.availableQty, [pid], 'fifoAvailableQty'); },
      visit: function (cid) {
        return { cadenceDays: call(crm.visitCadence, [cid], 'visitCadence'),
                 overdueDays: call(crm.visitOverdueDays, [cid], 'visitOverdueDays') };
      }
    };
  }
  global.BagheriIntelligenceV2CrmAdapter = Object.freeze({ makeAdapter: makeAdapter });
})(typeof window !== 'undefined' ? window : this);
