/* Canonical seller decision authority for Intelligence V2 (shadow).
 * - One record per (customerId, productKey). Superseded records are kept in history (never deleted).
 * - Idempotent by eventId; a repeated identical decision (same actionId + decision within the dedupe window)
 *   is not recorded twice.
 * - Persistence is an injected adapter { load(): obj|null, save(obj) }. Default is memory only.
 *   Nothing here touches CRM storage, legacy ACK stores, or CRM schema.
 * - Legacy ACK rows are imported read-only (deep copy, legacyKey dedupe). Originals are never modified.
 */
(function (global) {
  'use strict';
  var ALIASES = { competitor_bought: 'competitor', price_issue: 'price', liquidity: 'other' };
  var VALID = { still_stock:1, no_need:1, not_wanted:1, follow_up_later:1, price:1, competitor:1, quality:1, other:1, dismiss:1, unavailable:1, visit_reviewed:1 };
  var DAYS = { still_stock:7, no_need:14, not_wanted:14, follow_up_later:5, price:5, competitor:7, quality:7, other:7, dismiss:7, unavailable:7, visit_reviewed:7 };
  var DEDUPE_MS = 60 * 1000;
  var state = { rows: Object.create(null), events: Object.create(null), adapter: null };
  var HIST = Object.create(null);                      // append-only history per key (never cleared by supersede)

  function normalize(code) { code = ALIASES[code] || code; return VALID[code] ? code : null; }
  function parseDate(s) { var n = Date.parse(s); return Number.isFinite(n) ? n : null; }
  function keyOf(customerId, productKey) { return [String(customerId), productKey || 'account'].join('|'); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function freeze(o) { return Object.freeze(o); }

  function persist() {
    if (!state.adapter || typeof state.adapter.save !== 'function') return;
    state.adapter.save({ rows: state.rows, events: state.events });
  }
  function configure(adapter) {
    state.adapter = adapter || null;
    var loaded = adapter && typeof adapter.load === 'function' ? adapter.load() : null;
    state.rows = Object.create(null); state.events = Object.create(null);
    if (loaded) {
      Object.keys(loaded.rows || {}).forEach(function (k) { state.rows[k] = loaded.rows[k]; });
      Object.keys(loaded.events || {}).forEach(function (k) { state.events[k] = loaded.events[k]; });
    }
  }
  /** Adapter over a key-value store (e.g. localStorage with a V2-only key). Must be passed explicitly. */
  function createKeyValueAdapter(kv, storageKey) {
    return {
      load: function () { try { var s = kv.getItem(storageKey); return s ? JSON.parse(s) : null; } catch (e) { return null; } },
      save: function (o) { kv.setItem(storageKey, JSON.stringify(o)); }
    };
  }

  /**
   * record(input) -> frozen decision.
   * Idempotent by eventId. A same-decision re-submission for the same actionId inside DEDUPE_MS
   * returns the existing record (no duplicate history entry).
   */
  function record(input) {
    if (!input || !input.customerId) throw new Error('customerId_required');
    var decision = normalize(input.decision);
    if (!decision) throw new Error('invalid_seller_decision');
    var createdAt = input.createdAt || new Date().toISOString();
    var productKey = input.productKey || 'account';
    var k = keyOf(input.customerId, productKey);
    var existing = state.rows[k];
    if (input.eventId && state.events[input.eventId]) return state.events[input.eventId];
    if (existing && existing.decision === decision && input.actionId && existing.actionId === input.actionId &&
        Math.abs(Date.parse(createdAt) - Date.parse(existing.createdAt)) < DEDUPE_MS) {
      return existing;                                    // duplicate submission: not recorded twice
    }
    var expiry = input.expiresAt || new Date(Date.parse(createdAt) + DAYS[decision] * 86400000).toISOString();
    var next = freeze({
      id: input.id || 'v2sd_' + k + '_' + createdAt,
      eventId: input.eventId || null,
      actionId: input.actionId || null,
      customerId: String(input.customerId), productKey: productKey, decision: decision,
      createdAt: createdAt, expiresAt: expiry, followUpAt: input.followUpAt || null,
      reasonCode: input.reasonCode || null,            // why rejected / deferred (rd: reject|defer|other)
      source: input.source || 'seller', note: input.note || '',
      category: input.category || null, proposedAction: input.proposedAction || null,
      supersedes: existing ? existing.id : null,
      outcome: null, outcomeAt: null,                  // result of follow-up, filled later
      feedback: [],                                    // feedback attached by eventId
      provenance: input.provenance ? clone(input.provenance) : null
    });
    state.rows[k] = next;
    if (input.eventId) state.events[input.eventId] = next;
    appendHistory(k, next);
    persist();
    return next;
  }
  function appendHistory(k, rec) { (HIST[k] = HIST[k] || []).push(rec); }
  function history(customerId, productKey) { return (HIST[keyOf(customerId, productKey)] || []).slice(); }

  /** Record the observed result of a follow-up for a decision. Never deletes; sets outcome on the current record. */
  function attachOutcome(decisionId, outcome, at) {
    var k = Object.keys(state.rows).filter(function (x) { return state.rows[x].id === decisionId; })[0];
    if (!k) throw new Error('unknown_decision');
    var cur = state.rows[k];
    var next = freeze(Object.assign({}, cur, { outcome: String(outcome), outcomeAt: at || new Date().toISOString() }));
    state.rows[k] = next; appendHistory(k, next); persist();
    return next;
  }
  /** Attach feedback to a decision, idempotent by feedbackId. */
  function attachFeedback(decisionId, fb) {
    var k = Object.keys(state.rows).filter(function (x) { return state.rows[x].id === decisionId; })[0];
    if (!k) throw new Error('unknown_decision');
    var cur = state.rows[k];
    if (fb && fb.feedbackId && cur.feedback.some(function (f) { return f.feedbackId === fb.feedbackId; })) return cur;
    var next = freeze(Object.assign({}, cur, { feedback: cur.feedback.concat([clone(fb || {})]) }));
    state.rows[k] = next; appendHistory(k, next); persist();
    return next;
  }

  /**
   * importLegacyAck(rows): read-only import. legacyKey dedupe. Source rows are deep-copied and never mutated.
   * Returns { imported, skipped }.
   */
  /** Same product identity rule as the legacy bridge: family > product > account. */
  function legacyProductKey(a) {
    if (a.productKey) return a.productKey;
    if (a.scope === 'product') return a.familyId ? 'family:' + a.familyId : (a.productId ? 'product:' + a.productId : 'account');
    return 'account';
  }
  function importLegacyAck(rows) {
    var imported = 0, skipped = 0;
    // Apply in chronological order so the newest row per key becomes current regardless of array order.
    var ordered = (rows || []).slice().sort(function (x, y) {
      return (Date.parse(x && x.createdAt) || 0) - (Date.parse(y && y.createdAt) || 0);
    });
    ordered.forEach(function (a) {
      // Idempotency is per ACK row id. legacyKey points to the watch observation and is NOT unique per decision.
      if (!a || !a.customerId || !a.id) { skipped++; return; }
      if (state.events['legacy-ack:' + a.id]) { skipped++; return; }
      var decision = normalize(a.decision);
      if (!decision) { skipped++; return; }
      var rec = record({
        customerId: a.customerId, decision: a.decision, productKey: legacyProductKey(a),
        createdAt: a.createdAt, expiresAt: a.expiresAt, followUpAt: a.followUpDate || null,
        source: 'legacy-ack', eventId: 'legacy-ack:' + a.id, actionId: a.legacyKey || a.id,
        provenance: { legacyAckId: a.id, legacyKey: a.legacyKey || null, sourceId: a.sourceId || null, importedFrom: 'ack', status: a.status || null }
      });
      if (rec) imported++;
    });
    return { imported: imported, skipped: skipped };
  }

  function list(customerId, now) {
    var t = now || Date.now();
    return Object.keys(state.rows).map(function (k) { return state.rows[k]; }).filter(function (r) {
      return (!customerId || r.customerId === String(customerId)) && (parseDate(r.expiresAt) || 0) > t;
    });
  }
  function clear() { state.rows = Object.create(null); state.events = Object.create(null); HIST = Object.create(null); persist(); }
  function snapshot() { return clone({ rows: state.rows, events: state.events }); }

  global.BagheriIntelligenceV2DecisionStore = Object.freeze({
    record: record, list: list, clear: clear, normalize: normalize,
    attachOutcome: attachOutcome, attachFeedback: attachFeedback, importLegacyAck: importLegacyAck,
    history: history, configure: configure, createKeyValueAdapter: createKeyValueAdapter, snapshot: snapshot,
    legacyProductKey: legacyProductKey
  });
})(typeof window !== 'undefined' ? window : this);
