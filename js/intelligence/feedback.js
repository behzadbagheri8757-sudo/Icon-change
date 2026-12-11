/* js/intelligence/feedback.js — Seller Feedback (P-03)
   ============================================================
   READ-ONLY w.r.t. CRM data. Independent Intelligence storage only.

   Public API:
     recordFeedback(customerId, productId, signalCategory, reasonCode, comment)
     getFeedbackForSignal(signal)
     applyFeedbackToSignal(signal)
     requestFeedbackForCustomer(customerId)

   Storage:
     Memory + localStorage key bagheri_intelligence_seller_feedback
     IndexedDB bagheri_intelligence_db / store seller_feedback
     Never writes CRM / customers / invoices / checks.

   Reason codes (P-03):
     competitor_bought  → riskModifier +20 (negative evidence)
     still_stock        → riskModifier -30 (reducing evidence)
     unknown            → modifier 0, no change

   Does NOT change signal status (P-02). Does NOT remove signals.
   Does NOT alter sourceLevel (P-01).
   ============================================================ */
'use strict';

(function (global) {

  var FEEDBACK_PARAMS = {
    lsKey: 'bagheri_intelligence_seller_feedback',
    idbName: 'bagheri_intelligence_db',
    idbStore: 'seller_feedback',
    idbVersion: 4
  };

  var REASON_MODIFIERS = {
    competitor_bought: 20,
    still_stock: -30,
    // V1 No-Purchase Reason — neutral modifiers (data collection only)
    no_need: 0,
    price_issue: 0,
    liquidity: 0
  };

  var REASON_ACTION_HINT = {
    competitor_bought: 'احتمال خرید از رقیب',
    still_stock: 'موجودی نزد مشتری',
    no_need: 'فعلاً نیاز ندارد',
    price_issue: 'قیمت مناسب نیست',
    liquidity: 'نقدینگی ندارد'
  };

  // in-memory list of feedback records
  var _mem = [];
  var _idb = null;

  function _nowISO() {
    return new Date().toISOString();
  }

  function _uid() {
    return 'fb_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function _loadLS() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      var raw = localStorage.getItem(FEEDBACK_PARAMS.lsKey);
      if (!raw) return;
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) _mem = parsed;
    } catch (e) { /* ignore */ }
  }

  function _saveLS() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return;
      localStorage.setItem(FEEDBACK_PARAMS.lsKey, JSON.stringify(_mem));
    } catch (e) { /* ignore */ }
  }

  function _openIdb(cb) {
    if (typeof indexedDB === 'undefined' || !indexedDB) {
      if (cb) cb(null);
      return;
    }
    try {
      var req = indexedDB.open(FEEDBACK_PARAMS.idbName, FEEDBACK_PARAMS.idbVersion);
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        // Shared bagheri_intelligence_db schema (v4): ensure all Intelligence stores.
        if (!db.objectStoreNames.contains('occurrences')) {
          db.createObjectStore('occurrences', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('seller_feedback')) {
          db.createObjectStore('seller_feedback', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('baseline_cache')) {
          db.createObjectStore('baseline_cache', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('seller_acks')) {
          var _ackSt = db.createObjectStore('seller_acks', { keyPath: 'id' });
          try {
            _ackSt.createIndex('by_customer_status', ['customerId', 'status'], { unique: false });
            _ackSt.createIndex('by_expiry', 'expiresAt', { unique: false });
          } catch (_ackIdxErr) { /* ignore */ }
        }
      };
      req.onsuccess = function (ev) {
        _idb = ev.target.result;
        if (cb) cb(_idb);
      };
      req.onerror = function () { if (cb) cb(null); };
    } catch (e) {
      if (cb) cb(null);
    }
  }


  /* ---------- v117: safe Restore / hydration ----------
     replace = epoch++ -> memory EXACTLY the new snapshot (no merge) -> LS mirror aligned -> snapshot marked
     pending -> written to IndexedDB in ONE transaction (clear + every put) when the DB is ready.
     pending is cleared ONLY in transaction.oncomplete, and only if it still belongs to that snapshot's epoch;
     error / abort / synchronous failures keep it, and the next hydration / write retries (no timers, no queues).
     A hydration read remembers the epoch it started in: a late answer after a replace is ignored entirely. */
  var _epoch = 0;
  var _pending = null;            // { epoch, cbs, writing }
  var _idbState = 'opening';      // 'opening' | 'ready' | 'unavailable'

  function _currentRows() {
    return _mem.slice();
  }

  function _runCbs(snap, ok) {
    var cbs = snap.cbs || [];
    snap.cbs = [];
    for (var i = 0; i < cbs.length; i++) {
      try { cbs[i](ok); } catch (e) { /* caller errors never break storage */ }
    }
  }

  function _flushPending() {
    var snap = _pending;
    if (!snap || snap.writing) return;
    if (!_idb) {
      // no IndexedDB at all (unsupported / failed to open): memory + LS mirror are the persistence layer
      if (_idbState === 'unavailable') { _pending = null; _runCbs(snap, true); }
      return;                      // still opening: the first hydration / write after it is ready flushes
    }
    var tx = null;
    try {
      tx = _idb.transaction(FEEDBACK_PARAMS.idbStore, 'readwrite');
      snap.writing = true;
      tx.oncomplete = function () {
        snap.writing = false;
        if (_pending === snap && _epoch === snap.epoch) { _pending = null; _runCbs(snap, true); }
      };
      var failed = function () {
        snap.writing = false;      // pending stays: retried by the next hydration / write
        _runCbs(snap, false);
      };
      tx.onerror = failed;
      tx.onabort = failed;
      var st = tx.objectStore(FEEDBACK_PARAMS.idbStore);
      st.clear();
      var rows = _currentRows();
      for (var i = 0; i < rows.length; i++) st.put(rows[i]);
    } catch (e) {
      snap.writing = false;
      try { if (tx) tx.abort(); } catch (eA) { /* ignore */ }
      _runCbs(snap, false);
    }
  }

  function replaceAllFeedback(rows, onDone) {
    var prev = _pending;
    _epoch++;
    if (prev) _runCbs(prev, false);       // superseded snapshot: its caller must not assume success
    _mem = (Array.isArray(rows) ? rows : []).filter(function (r) { return r && r.id; }).map(function (r) { return JSON.parse(JSON.stringify(r)); });
    _saveLS();
    _pending = { epoch: _epoch, cbs: (typeof onDone === 'function') ? [onDone] : [], writing: false };
    _flushPending();
    return { epoch: _epoch, dbPending: !!_pending };
  }

  function _idbPut(rec) {
    if (_pending) { _flushPending(); return; }
    if (!_idb || !rec) return;
    try {
      var tx = _idb.transaction(FEEDBACK_PARAMS.idbStore, 'readwrite');
      tx.objectStore(FEEDBACK_PARAMS.idbStore).put(rec);
    } catch (e) { /* ignore */ }
  }

  function _idbHydrate(cb) {
    if (_pending) { _flushPending(); if (cb) cb(false); return; }
    if (!_idb) { if (cb) cb(false); return; }
    try {
      var startEpoch = _epoch;
      var tx = _idb.transaction(FEEDBACK_PARAMS.idbStore, 'readonly');
      var req = tx.objectStore(FEEDBACK_PARAMS.idbStore).getAll();
      req.onsuccess = function () {
        if (_epoch !== startEpoch || _pending) { _flushPending(); if (cb) cb(false); return; }
        var rows = req.result || [];
        // merge by id
        var byId = Object.create(null);
        for (var i = 0; i < _mem.length; i++) byId[_mem[i].id] = _mem[i];
        for (var j = 0; j < rows.length; j++) {
          if (rows[j] && rows[j].id) byId[rows[j].id] = rows[j];
        }
        _mem = Object.keys(byId).map(function (k) { return byId[k]; });
        _saveLS();
        if (cb) cb(true);
      };
      req.onerror = function () { if (cb) cb(false); };
    } catch (e) {
      if (cb) cb(false);
    }
  }

  _loadLS();
  _openIdb(function (db) {
    _idbState = db ? 'ready' : 'unavailable';
    if (db) _idbHydrate(function () {});
    else _flushPending();
  });

  /**
   * Record structured seller feedback.
   * Optional 6th arg `source` (e.g. 'visit' | 'invoice') is additive and
   * ignored by older callers. Does not affect scoring — only metadata.
   */
  function recordFeedback(customerId, productId, signalCategory, reasonCode, comment, source) {
    if (!customerId || !signalCategory) return null;
    var rec = {
      id: _uid(),
      customerId: customerId,
      productId: (productId != null && productId !== '') ? productId : null,
      signalCategory: signalCategory,
      reasonCode: reasonCode || null,
      comment: comment || '',
      createdAt: _nowISO()
    };
    if (source != null && source !== '') {
      rec.source = String(source);
    }
    _mem.push(rec);
    _saveLS();
    _idbPut(rec);
    // ACK: mirror into the unified SellerAck AFTER the legacy write. Legacy write is never
    // rolled back and a failure here never reaches the caller (fail-open).
    try {
      if (typeof createAck === 'function' && typeof ackNormalizeDecision === 'function' && ackNormalizeDecision(reasonCode)) {
        createAck({
          customerId: customerId,
          productId: rec.productId,
          scope: rec.productId ? 'product' : 'account',
          decision: reasonCode,
          source: (source === 'visit' || source === 'invoice') ? source : 'invoice',
          sourceId: null,
          sourceContext: { signalCategory: signalCategory },
          note: rec.comment,
          legacyKey: 'fb:' + rec.id
        });
      }
    } catch (eAck) { console.warn('ACK mirror failed (feedback kept)', eAck); }
    return rec;
  }

  /**
   * BUG-01: Episode relevance for seller feedback.
   *
   * Intelligence already treats customerId|category|productId continuity via
   * persistence's rolling window (PERSISTENCE_PARAMS.windowDays, default 60).
   * Occurrences outside that window are pruned; a signal that returns after the
   * window has cleared is a new episode.
   *
   * Feedback is relevant only when its createdAt falls inside that same window
   * relative to the signal's evaluation date (detectedAt / today). That binds
   * feedback to the current episode without inventing a separate TTL or
   * requiring schema migration.
   *
   * Legacy records without createdAt cannot prove episode membership → not applied.
   */
  /* v118 (step 4): device calendar day of a date or ISO instant (YYYY-MM-DD passes through unchanged). */
  function _feedbackDay(iso) {
    return localDayOf(iso);
  }

  function _daysBetweenFeedback(later, earlier) {
    var a = new Date(String(later).slice(0, 10)).getTime();
    var b = new Date(String(earlier).slice(0, 10)).getTime();
    if (isNaN(a) || isNaN(b)) return null;
    return Math.round((a - b) / 86400000);
  }

  function _persistenceWindowDays() {
    if (typeof PERSISTENCE_PARAMS !== 'undefined' &&
        PERSISTENCE_PARAMS &&
        typeof PERSISTENCE_PARAMS.windowDays === 'number' &&
        isFinite(PERSISTENCE_PARAMS.windowDays) &&
        PERSISTENCE_PARAMS.windowDays > 0) {
      return PERSISTENCE_PARAMS.windowDays;
    }
    return 60; // same default as persistence.js PERSISTENCE_PARAMS.windowDays
  }

  /**
   * True when feedback still belongs to the signal's current episode window.
   * Safe default for missing metadata: false (do not apply stale/unknown).
   */
  /* v118 (item 6): reference day of the TTL evaluation. Set from ctx.asOfDate for the duration of one
     applyFeedbackToSignals call; the system day is used only when no context is given. */
  var _activeAsOf = null;
  function _isFeedbackRelevantToSignal(fb, signal) {
    if (!fb || !signal) return false;
    var fbDay = _feedbackDay(fb.createdAt);
    if (!fbDay) return false; // legacy without createdAt → cannot prove episode link

    /* v118 (item 6): the analysis day first; detectedAt (UTC clock) only when no context exists */
    var asOf = _feedbackDay(_activeAsOf) ||
      _feedbackDay(signal.detectedAt) ||
      _feedbackDay(typeof todayISO === 'function' ? todayISO() : null) ||
      _feedbackDay(new Date());   /* v118 step 5: device day */
    if (!asOf) return false;

    var age = _daysBetweenFeedback(asOf, fbDay);
    if (age == null || age < 0) return false;
    return age <= _persistenceWindowDays();
  }

  function _sameFamily(feedbackPid, signalPid, signal) {
    if (typeof resolveFamilyId !== 'function') return false;
    try {
      var sf = (signal && signal.familyId != null && signal.familyId !== '')
        ? signal.familyId
        : resolveFamilyId(signalPid);
      var ff = resolveFamilyId(feedbackPid);
      return sf != null && ff != null && sf === ff;
    } catch (e) { return false; }
  }

  function getFeedbackForSignal(signal) {
    if (!signal || !signal.customerId || !signal.category) return null;
    var cid = signal.customerId;
    var cat = signal.category;
    var pid = signal.productId != null ? signal.productId : null;
    // latest matching feedback that is still relevant to the current episode
    var best = null;
    for (var i = 0; i < _mem.length; i++) {
      var f = _mem[i];
      if (!f || f.customerId !== cid || f.signalCategory !== cat) continue;
      // productId: if signal has productId, require match; if signal has none, match null/empty feedback
      var fPid = f.productId != null ? f.productId : null;
      if (pid != null && pid !== '') {
        // Exact SKU match (legacy behaviour) is always kept. In addition,
        // Feedback and Signal that resolve — at runtime, from CURRENT
        // product data — to the same Family (analysisGroupId||productId)
        // match, because the Signal's episode identity (persistence) is
        // Family-level. Nothing is written to the stored feedback record.
        if (fPid !== pid) {
          if (fPid == null || fPid === '' || !_sameFamily(fPid, pid, signal)) continue;
        }
      } else {
        if (fPid != null && fPid !== '') continue;
      }
      if (!_isFeedbackRelevantToSignal(f, signal)) continue;
      if (!best || String(f.createdAt) > String(best.createdAt)) best = f;
    }
    return best;
  }

  /**
   * Attach feedback evidence + riskModifier to a signal in place.
   * Never changes status, sourceLevel, type, or removes the signal.
   */
  function applyFeedbackToSignal(signal) {
    if (!signal) return signal;
    var fb = getFeedbackForSignal(signal);
    if (!fb) {
      // no feedback → leave signal unchanged (modifier absent = 0)
      return signal;
    }
    var code = fb.reasonCode;
    var modifier = 0;
    if (code && Object.prototype.hasOwnProperty.call(REASON_MODIFIERS, code)) {
      modifier = REASON_MODIFIERS[code];
    }
    signal.feedback = {
      id: fb.id,
      reasonCode: code,
      comment: fb.comment || '',
      createdAt: fb.createdAt
    };
    signal.riskModifier = modifier;
    if (code && REASON_ACTION_HINT[code]) {
      signal.feedbackHint = REASON_ACTION_HINT[code];
    }
    return signal;
  }

  /**
   * Apply feedback to every signal in an array (in place).
   */
  function applyFeedbackToSignals(signals, ctx) {
    if (!signals || !signals.length) return signals || [];
    var prevAsOf = _activeAsOf;
    _activeAsOf = (ctx && typeof analysisToday === 'function') ? analysisToday(ctx) : null;
    try {
      for (var i = 0; i < signals.length; i++) {
        applyFeedbackToSignal(signals[i]);
      }
    } finally {
      _activeAsOf = prevAsOf;
    }
    return signals;
  }

  /**
   * API for future UI: list signals that could use seller feedback
   * for a customer (does not create UI).
   */
  function requestFeedbackForCustomer(customerId) {
    if (!customerId) return [];
    var signals = [];
    if (typeof extractCustomerSignals === 'function') {
      try {
        signals = extractCustomerSignals(customerId) || [];
      } catch (e) {
        signals = [];
      }
    }
    // only actionable risk/opportunity without existing feedback of known reason
    var out = [];
    for (var i = 0; i < signals.length; i++) {
      var s = signals[i];
      if (!s || !s.category) continue;
      if (s.feedback && s.feedback.reasonCode) continue;
      out.push({
        customerId: s.customerId,
        productId: s.productId != null ? s.productId : null,
        category: s.category,
        type: s.type,
        status: s.status,
        reason: s.reason
      });
    }
    return out;
  }

  function clearIntelligenceFeedback() {
    _mem = [];
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        localStorage.removeItem(FEEDBACK_PARAMS.lsKey);
      }
    } catch (e) { /* ignore */ }
    if (_idb) {
      try {
        var tx = _idb.transaction(FEEDBACK_PARAMS.idbStore, 'readwrite');
        tx.objectStore(FEEDBACK_PARAMS.idbStore).clear();
      } catch (e2) { /* ignore */ }
    }
  }

  global.recordFeedback = recordFeedback;
  global.replaceAllFeedback = replaceAllFeedback;
  global._feedbackExportRows = _currentRows;   // test seam
  global._feedbackDayForTest = _feedbackDay;   // step 4 test seam (item 2)
  global.getFeedbackForSignal = getFeedbackForSignal;
  global.applyFeedbackToSignal = applyFeedbackToSignal;
  global.applyFeedbackToSignals = applyFeedbackToSignals;
  global.requestFeedbackForCustomer = requestFeedbackForCustomer;
  global.clearIntelligenceFeedback = clearIntelligenceFeedback;
  global.FEEDBACK_PARAMS = FEEDBACK_PARAMS;
  global.REASON_MODIFIERS = REASON_MODIFIERS;

})(typeof window !== 'undefined' ? window : this);
