/* router.js — pure hash router for SPA shell (Phase 2).
   Routing itself is 100% hash-driven (location.hash + hashchange) — no
   pushState-based routing. history.replaceState is used ONLY to tag the
   current history entry with a navigation-sequence number so push/pop
   direction can be detected later (see navSeq/lastSeq below); it never
   creates a navigation entry or drives routing.
   Does not touch business logic, IndexedDB, or MPA pages.
*/
'use strict';

(function (global) {
  const routes = new Map();
  let currentCleanup = null;
  let started = false;
  let resolving = false;
  // Scroll is stored per browser-history entry, not per hash. The same route
  // can appear more than once in the history stack with different scroll
  // offsets (and query strings can change independently).
  const scrollPositions = new Map();
  const scrollPositionsByHash = new Map();
  const MAX_HASH_SCROLL_ENTRIES = 200;
  let activeEntryId = null;
  let entrySerial = 0;
  let scrollSaveTimer = null;
  let scheduledScrollEntryId = null;
  let latestScrollY = 0;

  function createEntryId() {
    entrySerial += 1;
    return 'bagheri-' + Date.now().toString(36) + '-' + entrySerial.toString(36);
  }

  function readHistoryState() {
    try { return history.state && typeof history.state === 'object' ? history.state : {}; }
    catch (_e) { return {}; }
  }

  function writeHistoryState(patch, url) {
    try {
      const nextState = Object.assign({}, readHistoryState(), patch || {});
      history.replaceState(nextState, '', url || location.href);
      return nextState;
    } catch (_e) { return null; }
  }

  function ensureCurrentEntryId(forceNew) {
    // Read before replaceState: the prior appScrollY is the recovery snapshot
    // to seed the new entry if its identity has to be repaired.
    const state = readHistoryState();
    let id = state.appEntryId;
    if (forceNew || typeof id !== 'string' || !id || (activeEntryId && id === activeEntryId && (location.hash || '#/') !== lastCommittedHash)) {
      id = createEntryId();
      writeHistoryState({ appEntryId: id, appScrollY: 0 });
    }
    activeEntryId = id;
    if (!scrollPositions.has(id)) {
      const y = Number(state.appScrollY);
      scrollPositions.set(id, Number.isFinite(y) && y > 0 ? y : 0);
    }
    return id;
  }

  function saveHashScroll(hash, y) {
    if (!hash) return;
    scrollPositionsByHash.set(hash, y);
    while (scrollPositionsByHash.size > MAX_HASH_SCROLL_ENTRIES) {
      const oldestHash = scrollPositionsByHash.keys().next().value;
      scrollPositionsByHash.delete(oldestHash);
    }
  }

  function saveActiveScroll(y, persist) {
    const id = activeEntryId;
    if (!id) return;
    const value = Math.max(0, Number(y) || 0);
    latestScrollY = value;
    scrollPositions.set(id, value);
    if (lastCommittedHash) saveHashScroll(lastCommittedHash, value);
    if (persist) {
      const state = readHistoryState();
      if (state.appEntryId === id && Math.abs((Number(state.appScrollY) || 0) - value) > 0) {
        writeHistoryState({ appScrollY: value });
      }
    }
  }

  function bindScrollPersistence() {
    if (bindScrollPersistence.bound) return;
    bindScrollPersistence.bound = true;
    function onScroll() {
      saveActiveScroll(window.scrollY || window.pageYOffset || 0, false);
      if (scrollSaveTimer) return;
      const scheduledId = activeEntryId;
      scheduledScrollEntryId = scheduledId;
      scrollSaveTimer = setTimeout(function () {
        scrollSaveTimer = null;
        scheduledScrollEntryId = null;
        if (scheduledId && scheduledId === activeEntryId) saveActiveScroll(latestScrollY, true);
      }, 120);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', function () {
      if (scrollSaveTimer) { clearTimeout(scrollSaveTimer); scrollSaveTimer = null; scheduledScrollEntryId = null; }
      saveActiveScroll(window.scrollY || window.pageYOffset || 0, true);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveActiveScroll(window.scrollY || window.pageYOffset || 0, true);
    });
  }

  /* --- Push/pop direction detection (Navigation Motion Patch) ---
     Every navigate() call tags the resulting history entry with an
     incrementing navSeq (and an isBack flag for explicit back-intent
     calls, e.g. the header Back button). resolve() compares the entry's
     navSeq against the last one it saw to tell forward navigation apart
     from a real browser/gesture Back — this works for both cases because
     assigning location.hash always creates a new entry (tagged via
     replaceState right after), while browser Back/Forward simply restores
     an older/newer entry with whatever navSeq it was tagged with. */
  let navSeq = 0;
  let lastSeq = 0;
  let activeGhost = null;
  let activeGhostTimer = null;
  let lastCommittedHash = '';
  let suppressHashchange = false;
  let allowHashchange = false;
  let pendingExternalNavigation = null;
  let externalGuardPromise = null;

  function normalizePath(raw) {
    if (!raw || raw === '') return '/';
    let p = String(raw).trim();
    if (p.charAt(0) !== '/') p = '/' + p;
    // strip trailing slash except root
    if (p.length > 1 && p.charAt(p.length - 1) === '/') p = p.slice(0, -1);
    return p;
  }

  /** Parse hash: "#/dashboard?id=1" → { path: "/dashboard", params: { id: "1" } } */
  function parseHash() {
    const hash = (location.hash || '').replace(/^#/, '');
    const qIdx = hash.indexOf('?');
    let pathPart = qIdx >= 0 ? hash.slice(0, qIdx) : hash;
    let queryPart = qIdx >= 0 ? hash.slice(qIdx + 1) : '';
    const path = normalizePath(pathPart || '/');
    const params = {};
    if (queryPart) {
      try {
        const sp = new URLSearchParams(queryPart);
        sp.forEach(function (v, k) {
          params[k] = v;
        });
      } catch (e) { /* ignore */ }
    }
    return { path: path, params: params };
  }

  function registerRoute(path, handler) {
    routes.set(normalizePath(path), handler);
  }

  function unmountCurrent() {
    if (typeof currentCleanup === 'function') {
      try {
        currentCleanup();
      } catch (e) {
        console.warn('[router] unmount cleanup error', e);
      }
      currentCleanup = null;
    }
  }

  /* Cancel/remove any in-flight route-ghost (Navigation Motion Patch).
     Called at the start of every resolve() so rapid navigation never
     accumulates ghost layers, timers, or leaves a stale one on screen —
     see spec section 5 (Transition Interruption). */
  /* Route slide classes go on #main and on the large title, so both move together. */
  function routeTargets(main) {
    var t = document.getElementById('page-title');
    return t ? [main, t] : [main];
  }

  function clearActiveGhost() {
    if (activeGhostTimer) {
      clearTimeout(activeGhostTimer);
      activeGhostTimer = null;
    }
    if (activeGhost) {
      try { activeGhost.remove(); } catch (e) {}
      activeGhost = null;
    }
  }

  /* Snapshot the outgoing page (a static HTML clone, not the live node) so
     it can keep appearing to slide away while the router destroys/replaces
     the real #main underneath for the incoming route. Purely decorative:
     aria-hidden + inert + pointer-events:none, cleaned up automatically. */
  function createRouteGhost(main, direction, prevCanvasWhite) {
    try {
      /* Snapshot the whole body (large title + #main) so the title slides with the page. */
      if(main.getElementsByTagName('*').length>750)return null;
      const body = document.getElementById('page-body') || main;
      const rect = body.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const ghost = document.createElement('div');
      ghost.className = 'route-ghost ' + (direction === 'forward' ? 'route-ghost-under' : 'route-ghost-over') +
        (prevCanvasWhite ? ' route-ghost-canvas-white' : '');
      ghost.setAttribute('aria-hidden', 'true');
      try { ghost.inert = true; } catch (e) {}
      ghost.style.top = rect.top + 'px';
      ghost.style.left = rect.left + 'px';
      ghost.style.width = rect.width + 'px';
      ghost.style.height = rect.height + 'px';
      // Remember where the outgoing content really was on screen, so the ghost
      // can be re-aligned to the incoming #main once the header has settled.
      ghost.__routeTop = rect.top;
      ghost.__routeHeight = rect.height;
      // The snapshot wraps the outgoing content in #main so the page's #main-scoped
      // CSS still applies to the copy (it sits outside the live #main, so without this
      // the copy painted unstyled, e.g. a raw black chart and bare cards).
      // Rebuild the snapshot as a <main> with the same classes, so element/ID-scoped
      // page CSS keeps applying to the copy.
      const snapMain = document.createElement('main');
      snapMain.className = String(main.className || '').replace(/route-[\w-]+/g, '').trim();
      snapMain.innerHTML = main.innerHTML;
      const liveTitle = document.getElementById('page-title');
      if (liveTitle) {
        const titleClone = liveTitle.cloneNode(true);
        titleClone.className = String(liveTitle.className || '').replace(/route-[\w-]+/g, '').trim();
        ghost.appendChild(titleClone);
      }
      ghost.appendChild(snapMain);
      // Strip ids from the clone: it briefly coexists with the live #main,
      // and it must never be an addressable duplicate of anything real.
      try {
        var idEls = ghost.querySelectorAll('[id]');
        for (var i = 0; i < idEls.length; i++) { idEls[i].removeAttribute('id'); }
      } catch (e) {}
      snapMain.id = 'main';
      if (ghost.firstChild && ghost.firstChild !== snapMain) {
        ghost.firstChild.removeAttribute('id');
        ghost.firstChild.classList.add('ghost-page-title');
      }
      document.body.appendChild(ghost);
      return ghost;
    } catch (e) {
      return null;
    }
  }

  // Canvas background hook (iOS 26 two-tier patch). Independent of the
  // .vg-route-* namespace by design — see css/visual-grammar.css. Only ever
  // touches these two class names on <html>, never anything else.
  var WHITE_CANVAS_ROUTES = ['/customers', '/products', '/invoices', '/suppliers', '/visits'];
  function applyCanvasClass(path) {
    try {
      var root = document.documentElement;
      if (!root) return;
      var isWhite = WHITE_CANVAS_ROUTES.indexOf(path) !== -1;
      root.classList.remove('vg-canvas-white', 'vg-canvas-grouped');
      root.classList.add(isWhite ? 'vg-canvas-white' : 'vg-canvas-grouped');
    } catch (e) { /* ignore */ }
  }

  /* Header geometry (expanded vs condensed) is derived from window.scrollY.
     Any code that changes scroll must re-sync it in the same task. */
  function syncHeaderToScroll() {
    try {
      if (typeof global.updateHeaderCondensedState === 'function') global.updateHeaderCondensedState();
    } catch (e) { /* ignore */ }
  }

  /* The ghost is a static snapshot positioned with fixed coordinates. The
     header height changes when the target page is restored to its scroll
     position, which moves the real #main; without this the ghost and the
     incoming page disagree vertically for the whole slide. Keep the snapshot's
     content at its original on-screen place and move only its clipping edge
     to the incoming #main's top. */
  function alignGhostToMain(ghost, main) {
    const newTop = main.getBoundingClientRect().top;
    const oldTop = typeof ghost.__routeTop === 'number' ? ghost.__routeTop : newTop;
    const oldHeight = typeof ghost.__routeHeight === 'number' ? ghost.__routeHeight : 0;
    const shift = oldTop - newTop;
    ghost.style.top = newTop + 'px';
    ghost.style.height = Math.max(0, oldHeight + shift) + 'px';
    const inner = ghost.firstChild;
    if (inner) inner.style.marginTop = shift + 'px';
  }

  function resolve() {
    if (resolving) return;
    resolving = true;
    try {
      if (scrollSaveTimer) {
        // hashchange fires after browser history has selected its destination.
        // Flush the outgoing entry's in-memory snapshot first; saveActiveScroll
        // writes history.state only if it still belongs to that same entry.
        if (scheduledScrollEntryId && activeEntryId && scheduledScrollEntryId === activeEntryId) {
          saveActiveScroll(latestScrollY, true);
        }
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = null;
        scheduledScrollEntryId = null;
      }
      const hash = location.hash || '#/';
      const { path, params } = parseHash();
      // Snapshot the OUTGOING canvas before applyCanvasClass() swaps it, so
      // the ghost can keep painting the background it was captured on.
      let prevCanvasWhite = false;
      try { prevCanvasWhite = document.documentElement.classList.contains('vg-canvas-white'); } catch (e) {}
      applyCanvasClass(path);
      const handler = routes.get(path);

      /* --- Direction detection (Navigation Motion Patch) ---
         See navSeq/lastSeq comment near the top of this file. Must run
         before unmountCurrent()/mount so it reflects the entry we are
         actually resolving to, and before the ghost snapshot decision. */
      let direction = 'none';
      try {
        const st = history.state;
        if (st && typeof st.navSeq === 'number') {
          if (st.isBack) direction = 'back';
          else if (st.navSeq > lastSeq) direction = 'forward';
          else if (st.navSeq < lastSeq) direction = 'back';
          lastSeq = st.navSeq;
        }
      } catch (e) { /* ignore */ }

      let reducedMotion = false;
      try {
        reducedMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
      } catch (e) { /* ignore */ }

      // Route transitions are allowed to mount only after the central dirty
      // guard has approved leaving the current sheet/form. navigate() guards
      // programmatic navigation; this branch is only reached for an already
      // approved hashchange (or the initial route).
      if(!(global.__sheetSaveInFlight > 0)){
        try { if(typeof global.closeModal === 'function') global.closeModal(); } catch(_e) {}
        try {
          var externalSheetIds = ['more-overlay', 'shamsi-sheet-root'];
          for(var esi=0; esi<externalSheetIds.length; esi++){
            var externalSheet = document.getElementById(externalSheetIds[esi]);
            if(externalSheet && typeof externalSheet.__closeFn === 'function') externalSheet.__closeFn();
          }
        } catch(_e2) {}
      }

      // Resolve the scroll snapshot belonging to this exact history entry.
      // A route hash is not a unique identity: repeated visits to the same
      // route must retain independent positions.
      const targetEntryId = ensureCurrentEntryId(false);
      const stateScroll = Number(readHistoryState().appScrollY);
      const saved = scrollPositions.has(targetEntryId)
        ? scrollPositions.get(targetEntryId)
        : (Number.isFinite(stateScroll) && stateScroll > 0 ? stateScroll : 0);
      scrollPositions.set(targetEntryId, saved);
      saveHashScroll(hash, saved);

      const main = document.getElementById('main');
      const add=document.getElementById('fab');
      const labels={products:'کالا',customers:'مشتری',invoices:'فاکتور',suppliers:'تأمین‌کننده',visits:'ویزیت',checks:'چک',payments:'دریافت',prospects:'فروشگاه',inventory:'سند انبار'};
      if(add)add.setAttribute('aria-label','افزودن '+(labels[location.hash.split(/[/?]/)[1]]||'رکورد'));
      const shouldAnimate = !!(handler && main && main.firstChild && direction !== 'none' && !reducedMotion);

      // Cancel any transition still in flight before starting a new one —
      // exactly one active ghost/animation at a time (spec section 5).
      clearActiveGhost();
      if (main) {
        routeTargets(main).forEach(function (e) { e.classList.remove('route-push-enter', 'route-pop-enter', 'route-anim-run'); });
      }

      // Snapshot the outgoing page BEFORE unmountCurrent()/mount touch the
      // live #main — the ghost is a static clone, decoupled from the real
      // node, so it keeps rendering correctly regardless of what happens
      // to #main right afterward.
      let ghost = null;
      if (shouldAnimate) {
        ghost = createRouteGhost(main, direction, prevCanvasWhite);
      }

      unmountCurrent();

      if (!handler) {
        if (main) {
          main.innerHTML = '<div class="empty" role="alert"><h2 class="section-title">صفحه پیدا نشد</h2><p>مسیر موردنظر در برنامه ثبت نشده است.</p><button type="button" class="btn secondary" data-router-home>بازگشت به داشبورد</button></div>';
          const home = main.querySelector('[data-router-home]');
          if (home) home.addEventListener('click', function () { navigate('/dashboard'); });
        }
        return;
      }

      try {
        if (main) {
          main.setAttribute('aria-busy', 'true');
          if (shouldAnimate) {
            /* Set the starting off-screen transform BEFORE the incoming
               view writes its content, so nothing flashes in place first. */
            routeTargets(main).forEach(function (e) { e.classList.add(direction === 'forward' ? 'route-push-enter' : 'route-pop-enter'); });
          }
        }
        const result = handler(params);
        if (typeof result === 'function') currentCleanup = result;
      } catch (e) {
        console.error('[router] route mount error', path, e);
        currentCleanup = null;
        if (main) {
          main.innerHTML = '<div class="empty" role="alert"><h2 class="section-title">خطا در بارگذاری صفحه</h2><p>این بخش نتوانست بارگذاری شود.</p><button type="button" class="btn secondary" data-router-retry>تلاش دوباره</button></div>';
          const retry = main.querySelector('[data-router-retry]');
          if (retry) retry.addEventListener('click', function () { resolve(); });
        }
      } finally {
        if (main) {
          main.removeAttribute('aria-busy');
          if (shouldAnimate) {
            /* Double rAF: guarantees the browser has actually painted the
               off-screen starting transform before we flip to the animated
               end-state, so the transition always has something to animate
               from (single rAF can coalesce with the current frame). */
            requestAnimationFrame(function () {
              requestAnimationFrame(function () {
                try { routeTargets(main).forEach(function (e) { e.classList.add('route-anim-run'); }); } catch (e) {}
                if (ghost) { try { ghost.classList.add('route-anim-run'); } catch (e) {} }
              });
            });
            clearTimeout(resolve._transitionTimer);
            resolve._transitionTimer = setTimeout(function () {
              try { routeTargets(main).forEach(function (e) { e.classList.remove('route-push-enter', 'route-pop-enter', 'route-anim-run'); }); } catch (e) {}
            }, 340);
            activeGhost = ghost;
            activeGhostTimer = setTimeout(function () {
              try { if (ghost) ghost.remove(); } catch (e) {}
              if (activeGhost === ghost) { activeGhost = null; activeGhostTimer = null; }
            }, 340);
          } else if (ghost) {
            // Defensive only: ghost is created solely when shouldAnimate.
            try { ghost.remove(); } catch (e) {}
          }
        }
        // Commit the new hash BEFORE restoring scroll. saveActiveScroll() keys
        // its per-route position by lastCommittedHash; if this ran after the
        // restore, the target's scroll (0) was written under the OUTGOING route
        // and overwrote its saved position, so Back returned to the top.
        lastCommittedHash = hash;
        // Restore the target scroll SYNCHRONOUSLY, in this same task and before
        // the first paint. Previously it ran two frames later, so the incoming
        // page was mounted at the OUTGOING scroll offset and the header was
        // sized from that offset (its expanded/condensed geometry depends on
        // scrollY). Changing scroll and header state in one task means no frame
        // ever shows the two disagreeing, and the header's height is final
        // before the ghost is aligned to #main.
        try {
          window.scrollTo(0, saved);
          saveActiveScroll(saved, false);
        } catch (e) { /* ignore */ }
        syncHeaderToScroll();
        if (ghost && main) {
          try { alignGhostToMain(ghost, document.getElementById('page-body') || main); } catch (e) { /* ignore */ }
        }
        // Second pass after two frames: async views (for example the customer
        // detail's watch reconcile) may repaint and reset scroll position.
        // Re-apply only if it actually drifted, so this is a no-op normally.
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            try {
              if ((window.scrollY || window.pageYOffset || 0) !== saved) window.scrollTo(0, saved);
              saveActiveScroll(saved, false);
              syncHeaderToScroll();
            } catch (e) { /* ignore */ }
          });
        });
      }
    } finally {
      resolving = false;
    }
  }

  /**
   * Navigate to a hash path. Does not use History API pushState.
   * Setting location.hash triggers hashchange → resolve.
   * Same-path navigate is a no-op (avoids duplicate mount).
   * @param {object} [opts] - opts.isBack:true marks this call as an explicit
   *   back-intent navigation (e.g. the header Back button), which always
   *   resolves to a 'back' transition regardless of navSeq ordering — see
   *   navigateBack() below and the navSeq comment near the top of this file.
   */
  function navigate(path, queryObj, opts) {
    let p = normalizePath(path);
    let q = '';
    if (queryObj && typeof queryObj === 'object') {
      const sp = new URLSearchParams();
      Object.keys(queryObj).forEach(function (k) {
        if (queryObj[k] != null && queryObj[k] !== '') sp.set(k, String(queryObj[k]));
      });
      const s = sp.toString();
      if (s) q = '?' + s;
    }
    const next = '#' + p + q;
    const cur = location.hash || '#/';
    if (cur === next || cur === '#' + p + q) {
      if (typeof ViewHost !== 'undefined' && ViewHost.refreshCurrent) ViewHost.refreshCurrent();
      return;
    }
    const commit = function(){
      let backRestoreY = 0;
      try {
        const y = window.scrollY || window.pageYOffset || 0;
        if (scrollSaveTimer) { clearTimeout(scrollSaveTimer); scrollSaveTimer = null; scheduledScrollEntryId = null; }
        saveActiveScroll(y, true);
        // The app's header Back button intentionally navigates to a semantic
        // parent route (rather than always calling history.back()). Preserve
        // that existing navigation contract while restoring the parent's last
        // scroll position by its exact hash.
        if (opts && opts.isBack && scrollPositionsByHash.has(next)) {
          backRestoreY = scrollPositionsByHash.get(next);
        }
      } catch (e) {}
      allowHashchange = true;
      location.hash = p + q;
      try {
        navSeq++;
        // Each new entry gets an independent key. Explicit in-app Back uses
        // the saved parent-route position; normal forward navigation starts
        // at the top.
        writeHistoryState({ navSeq: navSeq, isBack: !!(opts && opts.isBack), appEntryId: createEntryId(), appScrollY: backRestoreY }, location.href);
      } catch (e) { /* direction detection just falls back to 'none' */ }
    };
    if(typeof global.__requestAppExit === 'function'){
      if(externalGuardPromise) return;
      externalGuardPromise = Promise.resolve(global.__requestAppExit('route')).then(function(ok){
        if(ok) commit();
      }).finally(function(){ externalGuardPromise = null; });
      return;
    }
    commit();
  }

  /** Explicit back-intent navigation (e.g. header Back button), which always
   *  transitions as a 'back' (pop) regardless of navSeq ordering. */
  function navigateBack(path, queryObj) {
    navigate(path, queryObj, { isBack: true });
  }

  function start() {
    if (started) return;
    started = true;
    try {
      // The router owns restoration; native browser restoration can race the
      // app's route mount and send the page back to the top on iOS Safari/PWA.
      if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
      var initialState = readHistoryState();
      var initialNavSeq = (typeof initialState.navSeq === 'number') ? initialState.navSeq : 0;
      if (typeof initialState.appEntryId !== 'string' || !initialState.appEntryId) {
        initialState.appEntryId = createEntryId();
      }
      if (!Number.isFinite(Number(initialState.appScrollY))) initialState.appScrollY = 0;
      history.replaceState(Object.assign({}, initialState, {navSeq: initialNavSeq}), '', location.href);
      navSeq = initialNavSeq;
      lastSeq = initialNavSeq;
      activeEntryId = initialState.appEntryId;
      scrollPositions.set(activeEntryId, Math.max(0, Number(initialState.appScrollY) || 0));
      lastCommittedHash = location.hash || '#/';
      const initialHash = location.hash || '#/';
      scrollPositionsByHash.set(initialHash, Math.max(0, Number(initialState.appScrollY) || 0));
      latestScrollY = Math.max(0, Number(initialState.appScrollY) || 0);
      bindScrollPersistence();
    } catch (_e) {
      // Scroll restoration remains functional in memory if History API state
      // is unavailable; navigation direction simply falls back to 'none'.
      bindScrollPersistence();
    }
    // FIX 2 (audit P2): when we set the default hash ourselves below, some
    // browsers fire a hashchange for it in addition to the synchronous
    // resolve() we call right after — causing the initial route (Dashboard)
    // to mount, unmount, and mount again on cold start. This flag makes the
    // router skip exactly one upcoming hashchange (the redundant one caused
    // by our own `location.hash = '/'` assignment below), while leaving every
    // other hashchange — including one that never arrives in browsers that
    // don't fire it for this case — completely unaffected. It is a one-shot
    // flag consumed by the very first hashchange event after start(), so it
    // can never suppress a later, real user navigation.
    let suppressNextHashchangeOnce = false;
    window.addEventListener('hashchange', function () {
      if (suppressNextHashchangeOnce) {
        suppressNextHashchangeOnce = false;
        return;
      }
      if (allowHashchange) {
        allowHashchange = false;
        resolve();
        return;
      }
      if (suppressHashchange) {
        suppressHashchange = false;
        const pending = pendingExternalNavigation;
        pendingExternalNavigation = null;
        if (pending && typeof global.__requestAppExit === 'function') {
          Promise.resolve(global.__requestAppExit('external-route')).then(function(ok){
            if(!ok) return;
            allowHashchange = true;
            history.go(-pending.restoreDelta);
          });
        }
        return;
      }
      const dirty = typeof global.__getAppDirtyState === 'function' && global.__getAppDirtyState();
      if (dirty || global.__sheetSaveInFlight > 0) {
        const targetHash = location.hash || '#/';
        const previousHash = lastCommittedHash || '#/';
        if(targetHash === previousHash) { resolve(); return; }
        let restoreDelta = -1; // direct hash/link navigation creates a new entry
        try {
          const st = history.state;
          if(st && typeof st.navSeq === 'number' && st.navSeq < lastSeq) restoreDelta = 1;
          else if(st && typeof st.navSeq === 'number' && st.navSeq > lastSeq) restoreDelta = -1;
        } catch(_e) {}
        pendingExternalNavigation = { targetHash: targetHash, restoreDelta: restoreDelta };
        suppressHashchange = true;
        history.go(restoreDelta);
        return;
      }
      resolve();
    });
    // Initial: if no hash, set default without firing duplicate if possible
    if (!location.hash || location.hash === '#') {
      suppressNextHashchangeOnce = true;
      location.hash = '/';
      // Safety net: if this browser never fires hashchange for the
      // assignment above, the flag must not linger and wrongly swallow the
      // user's first *real* navigation later. Any hashchange task queued by
      // the assignment above is queued before this setTimeout(0) task, so by
      // the time this runs the flag has already been consumed if it was
      // going to be; otherwise this safely resets it to false.
      setTimeout(function () { suppressNextHashchangeOnce = false; }, 0);
      // Covers browsers where the hashchange above never fires at all.
      resolve();
    } else {
      resolve();
    }
  }

  function getCurrent() {
    return parseHash();
  }

  global.AppRouter = {
    registerRoute: registerRoute,
    navigate: navigate,
    navigateBack: navigateBack,
    resolve: resolve,
    start: start,
    getCurrent: getCurrent,
    parseHash: parseHash
  };
})(typeof window !== 'undefined' ? window : this);