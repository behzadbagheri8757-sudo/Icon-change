/* V2 pipeline (shadow): wires existing CRM facts into V2 modules. No CRM business logic is recomputed here.
 *   crm (injected: the existing CRM functions) -> adapter -> candidates -> unit margin -> prioritise -> explanations
 * Cross-sell is included ONLY as an experimental, separately labelled output.
 */
(function (global) {
  'use strict';
  // Family unit cost = quantity-weighted average of member FIFO unit costs (weights: each member's total sold quantity).
  // Members with no FIFO cost are excluded and their share is reported (coverage), never silently replaced.
  function unitMarginByIdentity(invoices, products, identityOf, adapter, candidates, allInvoices) {
    var sum = Object.create(null), qty = Object.create(null), soldAll = Object.create(null);
    invoices.forEach(function (i) { (i.items || []).forEach(function (it) { if (it.qty > 0) { var k = identityOf(it.productId); sum[k] = (sum[k] || 0) + it.qty * (it.price || 0); qty[k] = (qty[k] || 0) + it.qty; } }); });
    (allInvoices || []).forEach(function (i) { (i.items || []).forEach(function (it) { if (it.qty > 0) soldAll[it.productId] = (soldAll[it.productId] || 0) + it.qty; }); });
    candidates.forEach(function (c) {
      var k = c.productKey, members = c.memberIds || [];
      var price = qty[k] ? sum[k] / qty[k] : null;
      var num = 0, den = 0, known = [];
      members.forEach(function (id) {
        var cost = adapter.fifoUnitCost(id);
        if (cost.value == null) return;
        var w = soldAll[id] || 0; if (w <= 0) return;
        num += cost.value * w; den += w; known.push(id);
      });
      var cost = den > 0 ? num / den : null;
      c._unitMargin = (price != null && cost != null) ? price - cost : null;
      c._unitCost = cost;
      c._costSource = den > 0 ? 'CRM:productFifoUnitCost (weighted by sold qty)' : 'missing';
      c._costCoverage = members.length ? known.length + '/' + members.length : '0/0';
    });
  }
  function run(input) {
    var BI = global.BagheriIntelligenceV2Candidates, BP = global.BagheriIntelligenceV2Prioritize, BX = global.BagheriIntelligenceV2CrossSell, BA = global.BagheriIntelligenceV2CrmAdapter;
    var adapter = BA.makeAdapter(input.crm);
    var cands = [];
    var customers = input.customers || [];
    customers.forEach(function (c) {
      var r = BI.build({ customerId: c.id, customerName: c.name, invoices: input.invoices, products: input.products, today: input.today, crm: adapter });
      r.candidates.forEach(function (x) { x.customerName = c.name; cands.push(x); });
    });
    var identityOf = function (pid) { return BI.identity(input.products, pid).productKey; };
    // margin per customer's candidate uses invoices of that customer only
    customers.forEach(function (c) {
      var mine = cands.filter(function (x) { return x.customerId === String(c.id); });
      unitMarginByIdentity(input.invoices.filter(function (i) { return String(i.customerId) === String(c.id); }), input.products, identityOf, adapter, mine, input.invoices);
    });
    customers.forEach(function (c) {
      var p = adapter.profit(c.id);
      cands.forEach(function (x) { if (x.customerId === String(c.id)) x._customerProfit = p; });
    });
    // Behaviour context from the CRM's own customerBehavior (not recomputed): attached as a fact only.
    customers.forEach(function (c) {
      var b = input.crm && typeof input.crm.behavior === 'function' ? input.crm.behavior(c.id) : null;
      cands.forEach(function (x) { if (x.customerId === String(c.id)) x._behavior = b ? { behindPattern: b.behindPattern, daysSinceLast: b.daysSinceLast, avgIntervalDays: b.avgIntervalDays, source: 'CRM:customerBehavior' } : null; });
    });
    var ranked = BP.rank(cands, { today: input.today, adapter: adapter });
    ranked.forEach(function (x) { if (x.explanation) x.explanation.facts.customerProfit = x._customerProfit ? { value: x._customerProfit.value, source: x._customerProfit.source } : null; });
    var cross = null;
    if (input.includeCrossSell) {
      cross = BX.build({ invoices: input.invoices, products: input.products, today: input.today, crm: adapter });
      var priceSum = Object.create(null), priceQty = Object.create(null);
      input.invoices.forEach(function (i) { (i.items || []).forEach(function (it) { if (it.qty > 0) { var k = identityOf(it.productId); priceSum[k] = (priceSum[k] || 0) + it.qty * (it.price || 0); priceQty[k] = (priceQty[k] || 0) + it.qty; } }); });
      var soldAll = Object.create(null);
      input.invoices.forEach(function (i) { (i.items || []).forEach(function (it) { if (it.qty > 0) soldAll[it.productId] = (soldAll[it.productId] || 0) + it.qty; }); });
      var candKeys = Object.create(null); cands.forEach(function (x) { candKeys[x.customerId + '|' + x.productKey] = true; });
      var kept = [], dropped = [];
      cross.suggestions.forEach(function (s) {
        var key = s.identity;
        if (candKeys[s.customerId + '|' + key]) { dropped.push({ customerId: s.customerId, identity: key, reason: 'duplicate_of_candidate' }); return; }
        var num = 0, den = 0;
        s.productIds.forEach(function (id) { var c = adapter.fifoUnitCost(id); if (c.value != null && soldAll[id] > 0) { num += c.value * soldAll[id]; den += soldAll[id]; } });
        var cost = den > 0 ? num / den : null, price = priceQty[key] ? priceSum[key] / priceQty[key] : null;
        var margin = (cost != null && price != null) ? price - cost : null;
        if (margin == null) { dropped.push({ customerId: s.customerId, identity: key, reason: 'margin_unknown' }); return; }
        if (margin < 0) { dropped.push({ customerId: s.customerId, identity: key, reason: 'negative_margin', margin: margin }); return; }
        s.economics = { unitMargin: +margin.toFixed(0), unitCost: +cost.toFixed(0), source: 'CRM:productFifoUnitCost (weighted)' };
        kept.push(s);
      });
      cross.suggestions = kept; cross.droppedByRules = dropped;
    }
    return { candidates: ranked, crossSell: cross, parityNote: 'history from CRM customerProductPurchaseHistory (single product); family union from V2 members' };
  }
  global.BagheriIntelligenceV2Pipeline = Object.freeze({ run: run });
})(typeof window !== 'undefined' ? window : this);
/* Seller action and outcome helpers (shadow). They only RECORD into the decision store and READ outcomes; no rule changes. */
(function (global) {
  'use strict';
  function actionFor(candidate) {
    return { customerId: candidate.customerId, productKey: candidate.productKey, decision: 'visit_reviewed',
             actionId: 'act:' + candidate.customerId + ':' + candidate.productKey + ':' + candidate.category,
             category: candidate.category, proposedAction: candidate.proposedAction, source: 'V2-shadow' };
  }
  global.BagheriIntelligenceV2Actions = Object.freeze({ actionFor: actionFor });
})(typeof window !== 'undefined' ? window : this);
