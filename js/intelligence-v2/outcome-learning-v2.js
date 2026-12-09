/* V2 learning from outcomes (shadow). NEW capability. Summarises what happened after decisions.
 * It does NOT change any rule or threshold automatically; it reports rates so a human can decide.
 * Input: decisions with { category, outcome } (outcome from seller-decision-store.attachOutcome).
 */
(function (global) {
  'use strict';
  var POSITIVE = { ordered: 1, bought_again: 1, ordered_after_visit: 1, restocked: 1 };
  var NEGATIVE = { no_order: 1, not_needed: 1, lost: 1, competitor: 1 };
  function summarize(decisions) {
    var by = Object.create(null), totals = { decided: 0, withOutcome: 0, positive: 0, negative: 0, neutral: 0 };
    (decisions || []).forEach(function (d) {
      totals.decided++;
      var k = d.category || 'unknown';
      by[k] = by[k] || { decided: 0, withOutcome: 0, positive: 0, negative: 0, neutral: 0, rate: null };
      by[k].decided++;
      if (!d.outcome) return;
      totals.withOutcome++; by[k].withOutcome++;
      if (POSITIVE[d.outcome]) { totals.positive++; by[k].positive++; }
      else if (NEGATIVE[d.outcome]) { totals.negative++; by[k].negative++; }
      else { totals.neutral++; by[k].neutral++; }
    });
    Object.keys(by).forEach(function (k) { by[k].rate = by[k].withOutcome ? +(by[k].positive / by[k].withOutcome).toFixed(2) : null; });
    return { totals: totals, byCategory: by, appliedAutomatically: false, note: 'report only; rules are not changed by outcomes' };
  }
  global.BagheriIntelligenceV2Learning = Object.freeze({ summarize: summarize, POSITIVE: Object.freeze(POSITIVE), NEGATIVE: Object.freeze(NEGATIVE) });
})(typeof window !== 'undefined' ? window : this);
