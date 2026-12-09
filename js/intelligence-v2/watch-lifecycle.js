/* V2 Watch = follow-up cycle for seller actions (shadow).
 * Owns: lifecycle state, due dates, link to a seller decision, observed outcome, append-only history.
 * Does NOT own: detection (candidates) or seller decision authority (seller-decision-store).
 * Legacy watch occurrences are imported by explicit semantic mapping only; unknown legacy states are reported, not guessed.
 */
(function (global) {
  'use strict';
  var states = { open:1, snoozed:1, follow_up:1, resolved:1, dismissed:1 };
  var ACTIVE = { open:1, snoozed:1, follow_up:1 };
  var rows = Object.create(null);
  var adapter = null;

  function persist() { if (adapter && typeof adapter.save === 'function') adapter.save({ rows: rows }); }
  function configure(a) {
    adapter = a || null; rows = Object.create(null);
    var loaded = adapter && typeof adapter.load === 'function' ? adapter.load() : null;
    if (loaded && loaded.rows) Object.keys(loaded.rows).forEach(function (k) { rows[k] = loaded.rows[k]; });
  }
  function nowIso(meta) { return (meta && meta.at) || new Date().toISOString(); }

  function transition(id, nextState, meta) {
    if (!id || !states[nextState]) throw new Error('invalid_watch_transition');
    var prev = rows[id] || { id:id, state:'open', history:[] };
    if (prev.state === 'resolved' || prev.state === 'dismissed') {
      if (nextState !== 'open') throw new Error('terminal_watch_requires_reopen');
    }
    var at = nowIso(meta);
    var next = {
      id: id, state: nextState, updatedAt: at,
      dueAt: (meta && meta.dueAt) || (nextState === 'snoozed' || nextState === 'follow_up' ? prev.dueAt || null : null),
      decisionId: prev.decisionId || null, outcome: prev.outcome || null, outcomeAt: prev.outcomeAt || null,
      history: prev.history.slice()
    };
    next.history.push({ type:'state', from:prev.state, to:nextState, at:at, reason:(meta && meta.reason) || '' });
    rows[id] = next; persist();
    return JSON.parse(JSON.stringify(next));
  }
  /** Link the watch to the seller decision that acted on it (append-only). */
  function linkDecision(id, decisionId, at) {
    var prev = rows[id]; if (!prev) throw new Error('unknown_watch');
    if (prev.decisionId === decisionId) return JSON.parse(JSON.stringify(prev));   // idempotent
    var next = JSON.parse(JSON.stringify(prev));
    next.decisionId = decisionId; next.updatedAt = at || new Date().toISOString();
    next.history.push({ type:'link_decision', decisionId:decisionId, at:next.updatedAt });
    rows[id] = next; persist(); return JSON.parse(JSON.stringify(next));
  }
  /** Record the observed result of the action (append-only; does not change lifecycle state by itself). */
  function recordOutcome(id, outcome, at) {
    var prev = rows[id]; if (!prev) throw new Error('unknown_watch');
    var next = JSON.parse(JSON.stringify(prev));
    next.outcome = String(outcome); next.outcomeAt = at || new Date().toISOString(); next.updatedAt = next.outcomeAt;
    next.history.push({ type:'outcome', outcome:next.outcome, at:next.outcomeAt });
    rows[id] = next; persist(); return JSON.parse(JSON.stringify(next));
  }
  /** Active follow-ups whose dueAt has arrived. */
  function dueAt(nowMs) {
    var t = nowMs || Date.now();
    return Object.keys(rows).map(function (k) { return rows[k]; }).filter(function (r) {
      return ACTIVE[r.state] && r.dueAt && Date.parse(r.dueAt) <= t;
    }).map(function (r) { return JSON.parse(JSON.stringify(r)); });
  }
  function get(id) { return rows[id] ? JSON.parse(JSON.stringify(rows[id])) : null; }
  function list(state) { return Object.keys(rows).map(function (k) { return get(k); }).filter(function (r) { return !state || r.state === state; }); }
  function clear() { rows = Object.create(null); persist(); }

  /**
   * Import legacy watch occurrences by explicit mapping (idempotent by legacy id).
   *  active + snoozeUntil in future -> snoozed (dueAt = snoozeUntil)
   *  active                          -> open
   *  resolved                        -> resolved (resolution kept as reason)
   *  dismissed                       -> dismissed
   *  anything else                   -> NOT imported; reported as unmapped
   */
  function importLegacy(events, nowMs) {
    var t = nowMs || Date.now(), imported = 0, skipped = 0, unmapped = [];
    (events || []).forEach(function (e) {
      if (!e || !e.id) { unmapped.push({ reason:'no_id' }); return; }
      var id = 'lw:' + e.id;
      if (rows[id]) { skipped++; return; }                              // idempotent
      var target = null, reason = 'legacy:' + (e.status || '');
      if (e.status === 'active') {
        if (e.snoozeUntil && Date.parse(e.snoozeUntil) > t) { target = 'snoozed'; }
        else target = 'open';
      } else if (e.status === 'resolved') { target = 'resolved'; reason = 'legacy:' + (e.resolution || 'resolved'); }
      else if (e.status === 'dismissed') { target = 'dismissed'; }
      if (!target) { unmapped.push({ id: e.id, status: e.status || null }); return; }
      var at = e.lastEvaluatedAt || e.firstDetectedAt || new Date(t).toISOString();
      var row = {
        id: id, state: target, updatedAt: at, dueAt: target === 'snoozed' ? e.snoozeUntil : null,
        decisionId: null, outcome: null, outcomeAt: null,
        history: [{ type:'import', from:null, to:target, at:at, reason:reason, legacyId:e.id }],
        provenance: { legacyId: e.id, customerId: e.customerId || null, category: e.watchCategory || null,
          productId: e.productId || null, firstDetectedAt: e.firstDetectedAt || null }
      };
      rows[id] = row; imported++;
    });
    persist();
    return { imported: imported, skipped: skipped, unmapped: unmapped };
  }

  global.BagheriIntelligenceV2Watch = Object.freeze({
    transition: transition, get: get, list: list, clear: clear, states: Object.freeze(states),
    linkDecision: linkDecision, recordOutcome: recordOutcome, dueAt: dueAt,
    importLegacy: importLegacy, configure: configure
  });
})(typeof window !== 'undefined' ? window : this);
