/* V2 co-purchase and cross-sell (shadow). NEW capability: CRM has no co-purchase or cross-sell logic.
 * Pure function. Inputs: invoices (all customers), products, and injected helpers reused from CRM:
 *   isAvailable(productId) -> boolean   (adapter over CRM fifoAvailableQty; default: true)
 * Identity = analysis family (analysisGroupId) or single product, same as candidates-v2 (shared identity()).
 * Rules:
 *  - Support: a pair (A,B) counts only with >= minPairCustomers customers buying both, and B must have >= minBuyers buyers.
 *  - Lift = P(A and B) / (P(A) * P(B)) over the customer base; suggest B for a customer when lift >= minLift.
 *  - Never suggest an identity the customer already buys (any member, recent window) — substitution is not cross-sell.
 *  - Anchors are the customer's RECENT purchases only; stale history does not drive suggestions.
 */
(function (global) {
  'use strict';
  var DAY = 864e5;
  var CFG = { minPairCustomers: 3, minBuyers: 3, minLift: 1.5, anchorWindowDays: 180, ownedWindowDays: 180, historyWindowDays: 365, topK: 3 };
  function t(d) { return new Date(d).getTime(); }
  function identityOf(products, pid) {
    var p = products.filter(function (x) { return x.id === pid; })[0];
    return p && p.analysisGroupId ? 'family:' + p.analysisGroupId : 'product:' + pid;
  }
  function membersOf(products, key) {
    if (key.indexOf('family:') === 0) { var g = key.slice(7); return products.filter(function (x) { return x.analysisGroupId === g; }).map(function (x) { return x.id; }); }
    return [key.slice(8)];
  }
  /** Customer -> { identityKey -> most recent purchase date } within historyWindowDays. */
  function buyerIndex(invoices, products, today, cfg) {
    var now = t(today), byCust = Object.create(null);
    invoices.forEach(function (i) {
      var age = (now - t(i.date)) / DAY; if (age < 0 || age > cfg.historyWindowDays) return;
      var c = String(i.customerId); byCust[c] = byCust[c] || Object.create(null);
      (i.items || []).forEach(function (it) {
        if (!(it.qty > 0)) return;
        var k = identityOf(products, it.productId);
        if (!byCust[c][k] || i.date > byCust[c][k]) byCust[c][k] = i.date;
      });
    });
    return byCust;
  }
  function daysSince(date, today) { return (t(today) - t(date)) / DAY; }

  /** build({invoices, products, today, config, isAvailable}) -> { pairs stats, suggestions }. */
  function build(input) {
    var cfg = Object.assign({}, CFG, input.config || {});
    var products = input.products || [], invoices = input.invoices || [], today = input.today;
    var isAvailable = input.isAvailable || function () { return true; };
    if (input.crm && !input.isAvailable) isAvailable = function (pid) { var a = input.crm.availableQty(pid); return a.value != null && a.value > 0; };   // unknown => not offered
    var idx = buyerIndex(invoices, products, today, cfg);
    var customers = Object.keys(idx), N = customers.length;
    // buyers per identity, and co-buyers per identity pair (over the whole base)
    var nA = Object.create(null), nAB = Object.create(null);
    customers.forEach(function (c) {
      var keys = Object.keys(idx[c]);
      keys.forEach(function (k) { nA[k] = (nA[k] || 0) + 1; });
      for (var i = 0; i < keys.length; i++) for (var j = 0; j < keys.length; j++) {
        if (i === j) continue; var pk = keys[i] + '>' + keys[j]; nAB[pk] = (nAB[pk] || 0) + 1;
      }
    });
    var suggestions = [];
    customers.forEach(function (c) {
      var owned = idx[c];
      var recent = Object.keys(owned).filter(function (k) { return daysSince(owned[k], today) <= cfg.anchorWindowDays; });
      var ownedRecent = {};
      Object.keys(owned).forEach(function (k) { if (daysSince(owned[k], today) <= cfg.ownedWindowDays) ownedRecent[k] = true; });
      var best = Object.create(null);
      recent.forEach(function (A) {
        Object.keys(nA).forEach(function (B) {
          if (B === A || ownedRecent[B]) return;
          var nb = nA[B]; if (nb < cfg.minBuyers) return;
          var n11 = nAB[A + '>' + B] || 0; if (n11 < cfg.minPairCustomers) return;
          var lift = (n11 * N) / (nA[A] * nb);
          if (lift < cfg.minLift) return;
          if (!best[B] || lift > best[B].lift) best[B] = { anchor: A, lift: lift, support: { pairCustomers: n11, anchorBuyers: nA[A], targetBuyers: nb, customers: N } };
        });
      });
      Object.keys(best).sort(function (x, y) { return best[y].lift - best[x].lift; }).slice(0, cfg.topK).forEach(function (B) {
        var mem = membersOf(products, B);
        var available = mem.some(function (pid) { return isAvailable(pid); });   // CRM availableQty via adapter
        if (!available) return;                                          // stock guard (CRM fifo via adapter)
        suggestions.push({ customerId: c, identity: B, productIds: mem, anchorIdentity: best[B].anchor,
          category: 'V2_CROSS_SELL_EXPERIMENTAL', experimental: true, type: 'opportunity', status: 'active', lift: +best[B].lift.toFixed(2), support: best[B].support,
          explain: { causes: ['co-purchase lift'], anchorIdentity: best[B].anchor, lift: +best[B].lift.toFixed(2), support: best[B].support, note: 'experimental: small support, precision not measured' } });
      });
    });
    return { customers: N, suggestions: suggestions, gaps: ['cross_sell_unlabelled_no_ground_truth'] };
  }
  global.BagheriIntelligenceV2CrossSell = Object.freeze({ build: build, CFG: Object.freeze(CFG) });
})(typeof window !== 'undefined' ? window : this);
