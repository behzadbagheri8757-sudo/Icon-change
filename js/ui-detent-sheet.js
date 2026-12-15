/* DetentSheet — شیت پایینی غیرمودال، دو detent (compact / expanded).
   وضعیت: closed | open | closing ؛ هر گذار نسل (gen) را بالا می‌برد.
   تایمرها و callbackها نسل خودشان را نگه می‌دارند و اگر نسل عوض شده باشد اثری ندارند.
   تمام کلاس‌ها، قفل صفحه، inert و نمایش فوتر فقط در sync() تنظیم می‌شوند. */
(function (global) {
  'use strict';

  var FLICK_VELOCITY = 0.6;   // px/ms
  var TAP_SLOP = 6;           // px
  var CLOSE_MS = 320;         // مدت انیمیشن بسته‌شدن
  var BACK_WAIT_MS = 400;     // مهلت صبر برای popstate بعد از history.back
  var STALE_WINDOW_MS = 1500; // popstate دیرهنگام را در این بازه نادیده بگیر
  var COMPACT_CAP = 0.55;

  var reduceMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var S = {
    built: false,
    root: null, sheet: null, frame: null, handleZone: null, head: null,
    headerEl: null, titleEl: null, bodyEl: null, actionsEl: null, sizeBtn: null, closeBtn: null,
    state: 'closed',
    gen: 0,
    cfg: null,                // محتوای نمایش‌داده‌شده
    pending: null,            // آخرین درخواست باز شدن که در حین closing رسیده
    detent: 'compact', offset: 0, compactPx: 0, drag: null,
    locked: false, scrollY: 0,
    pushed: false,            // entry تاریخچه‌ای که برای شیت باز ساخته‌ایم
    closeAnimDone: true,      // انیمیشن بسته‌شدن تمام شده؟
    backDone: true,           // popstate ما رسیده (یا لازم نبود)؟
    closeTimer: 0, backTimer: 0,
    stale: 0, staleUntil: 0,  // popstate‌های دیرهنگامی که باید نادیده گرفته شوند
    prevFocus: null,
    kbd: false                // آخرین ورودی کیبورد بوده؟ (برای حلقه‌ی فوکوس)
  };

  /* ---------- قفل صفحه (idempotent) ---------- */
  function lockPage() {
    if (S.locked) return;
    S.locked = true;
    S.scrollY = global.scrollY || global.pageYOffset || 0;
    var b = document.body, de = document.documentElement;
    b.style.position = 'fixed';
    b.style.top = (-S.scrollY) + 'px';
    b.style.left = '0';
    b.style.right = '0';
    b.style.width = '100%';
    b.style.overscrollBehavior = 'none';
    de.style.overscrollBehavior = 'none';
  }

  function unlockPage() {
    if (!S.locked) return;
    S.locked = false;
    var b = document.body, de = document.documentElement;
    b.style.position = '';
    b.style.top = '';
    b.style.left = '';
    b.style.right = '';
    b.style.width = '';
    b.style.overscrollBehavior = '';
    de.style.overscrollBehavior = '';
    global.scrollTo(0, S.scrollY || 0);
  }

  /* ---------- تنها جای تنظیم حالت DOM ---------- */
  function setInert(on) {
    S.sheet.inert = !!on;
    if (on) S.sheet.setAttribute('inert', ''); else S.sheet.removeAttribute('inert');
  }

  function sync() {
    if (!S.root) return;
    var visible = S.state !== 'closed';
    if (visible) lockPage(); else unlockPage();       // قفل فقط وقتی چیزی دیده می‌شود
    document.body.classList.toggle('ds-open', visible);
    S.root.classList.toggle('is-shown', S.state === 'open');
    S.root.classList.toggle('is-closed', S.state === 'closed');
    setInert(S.state !== 'open');
  }

  /* ---------- هندسه و detent ---------- */
  function sheetH() { return S.sheet.getBoundingClientRect().height || 1; }

  function geometry() {
    var h = sheetH();
    return { expanded: 0, compact: h - S.compactPx, closed: h };
  }

  function setOffset(y, animate) {
    S.offset = y;
    S.sheet.classList.toggle('is-animating', !!animate && !reduceMotion);
    S.sheet.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
  }

  function revealBody(y) {
    var g = geometry();
    var span = (g.compact - g.expanded) || 1;
    var p = Math.min(1, Math.max(0, (g.compact - y) / span));
    S.bodyEl.style.opacity = p.toFixed(3);
    S.bodyEl.style.visibility = p > 0 ? 'visible' : 'hidden';
  }

  function clearBodyReveal() {
    S.bodyEl.style.opacity = '';
    S.bodyEl.style.visibility = '';
  }

  function setDetent(name, animate) {
    clearBodyReveal();
    S.detent = name;
    S.sheet.setAttribute('data-detent', name);
    if (S.sizeBtn) {
      var exp = name === 'expanded';
      S.sizeBtn.setAttribute('aria-expanded', exp ? 'true' : 'false');
      S.sizeBtn.setAttribute('aria-label', exp ? 'کوچک‌تر کردن پنجره' : 'بزرگ‌تر کردن پنجره');
    }
    setOffset(geometry()[name], animate);
    if (S.cfg && typeof S.cfg.onChange === 'function') S.cfg.onChange(name);
  }

  function toggleDetent() {
    if (S.state !== 'open') return;
    setDetent(S.detent === 'expanded' ? 'compact' : 'expanded', true);
  }

  function applyCompactSize() {
    var vh = global.innerHeight || document.documentElement.clientHeight || 1;
    var cap = Math.floor(vh * COMPACT_CAP);
    S.head.style.maxHeight = '';
    S.head.style.overflow = '';
    var hz = S.handleZone.offsetHeight, ac = S.actionsEl.offsetHeight;
    var natural = hz + S.head.offsetHeight + ac;
    if (natural > cap) {
      S.head.style.maxHeight = Math.max(0, cap - hz - ac) + 'px';
      S.head.style.overflow = 'hidden';
      natural = cap;
    }
    S.compactPx = natural;
    document.body.style.setProperty('--ds-foot-h', ac + 'px');
  }

  function nearest(y, g) {
    var best = 'compact', bd = Infinity;
    ['expanded', 'compact', 'closed'].forEach(function (k) {
      var d = Math.abs(y - g[k]);
      if (d < bd) { bd = d; best = k; }
    });
    return best;
  }

  /* ---------- درگ (فقط از دستگیره) ---------- */
  function onHandleDown(e) {
    if (S.state !== 'open') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    S.drag = { id: e.pointerId, startY: e.clientY, startOff: S.offset,
               lastY: e.clientY, lastT: e.timeStamp, vel: 0, moved: false, from: S.detent };
    try { S.handleZone.setPointerCapture(e.pointerId); } catch (_) {}
    S.sheet.classList.add('is-dragging');
  }

  function onHandleMove(e) {
    var d = S.drag;
    if (!d || e.pointerId !== d.id) return;
    var dy = e.clientY - d.startY;
    if (Math.abs(dy) > TAP_SLOP) d.moved = true;
    var g = geometry();
    var y = d.startOff + dy;
    if (y < g.expanded) y = g.expanded + (y - g.expanded) * 0.2;
    if (y > g.closed) y = g.closed;
    setOffset(y, false);
    revealBody(y);
    var dt = e.timeStamp - d.lastT;
    if (dt > 0) d.vel = (e.clientY - d.lastY) / dt;
    d.lastY = e.clientY; d.lastT = e.timeStamp;
  }

  function onHandleUp(e) {
    var d = S.drag;
    if (!d || e.pointerId !== d.id) return;
    S.drag = null;
    S.sheet.classList.remove('is-dragging');
    try { S.handleZone.releasePointerCapture(e.pointerId); } catch (_) {}
    if (!d.moved) { toggleDetent(); return; }
    var target;
    if (d.vel > FLICK_VELOCITY) target = d.from === 'expanded' ? 'compact' : 'closed';
    else if (d.vel < -FLICK_VELOCITY) target = 'expanded';
    else target = nearest(S.offset, geometry());
    if (target === 'closed') close('drag');
    else setDetent(target, true);
  }

  function onHandleCancel(e) {
    var d = S.drag;
    if (!d || e.pointerId !== d.id) return;
    S.drag = null;
    S.sheet.classList.remove('is-dragging');
    setDetent(S.detent, true);
  }

  /* ---------- کیبورد: فقط وقتی فوکوس داخل شیت است ---------- */
  function syncKeyboard() {
    if (!S.root || S.state !== 'open') return;
    var vv = global.visualViewport, ae = document.activeElement;
    var inside = !!(ae && S.sheet.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    var kb = 0;
    if (vv && inside) kb = Math.max(0, Math.round(global.innerHeight - (vv.height + vv.offsetTop)));
    S.root.style.bottom = kb + 'px';
  }

  /* ---------- تپ بیرون: یک listener مرکزی (capture + pointerdown) ----------
     - داخل شیت: کاری نمی‌کند.
     - ردیف مشتری: کاری نمی‌کند؛ هندل کلیک خود صفحه محتوا را جایگزین می‌کند.
     - هر تپ دیگر (جستجو، فیلتر، فضای خالی، هدر، +، منو): شیت را همان لحظه می‌بندد
       و رویداد را نمی‌خورد، تا عمل آن عنصر بعد از آن اجرا شود.
     pointerdown قبل از فوکوس و قبل از باز شدن کیبورد است، پس بستن زودتر از کیبورد انجام می‌شود. */
  var ROW_SELECTOR = '[data-open-customer],[data-attention-cid]';

  function onOutsidePointer(e) {
    if (S.state !== 'open') return;
    var t = e.target;
    if (!t || !t.nodeType) return;
    if (S.root.contains(t)) return;
    if (t.closest && t.closest(ROW_SELECTOR)) return;
    close('outside');
  }

  /* ---------- ساخت DOM ---------- */
  function build() {
    if (S.built) return;
    S.built = true;
    var root = document.createElement('div');
    root.id = 'detentRoot';
    root.className = 'ds-root is-closed';
    root.innerHTML =
      '<div class="ds-scrim" aria-hidden="true"></div>' +
      '<section class="ds-sheet" data-detent="compact" role="dialog" aria-modal="false" aria-label="پنجره">' +
        '<div class="ds-frame">' +
          '<div class="ds-handle-zone"><div class="ds-handle" aria-hidden="true"></div></div>' +
          '<header class="ds-head">' +
            '<div class="ds-head-main"></div>' +
            '<div class="ds-head-tools">' +
              '<button type="button" class="ds-size ds-sr" aria-expanded="false" aria-label="بزرگ‌تر یا کوچک‌تر کردن پنجره">بزرگ‌تر</button>' +
              '<button type="button" class="ds-close" aria-label="بستن">×</button>' +
            '</div>' +
          '</header>' +
          '<div class="ds-body"></div>' +
        '</div>' +
      '</section>' +
      '<footer class="ds-actions" role="group" aria-label="اقدام‌ها"></footer>';
    document.body.appendChild(root);

    S.root = root;
    S.sheet = root.querySelector('.ds-sheet');
    S.frame = root.querySelector('.ds-frame');
    S.handleZone = root.querySelector('.ds-handle-zone');
    S.head = root.querySelector('.ds-head');
    S.headerEl = root.querySelector('.ds-head-main');
    S.bodyEl = root.querySelector('.ds-body');
    S.actionsEl = root.querySelector('.ds-actions');
    S.sizeBtn = root.querySelector('.ds-size');
    S.closeBtn = root.querySelector('.ds-close');

    ['touchstart', 'touchmove'].forEach(function (t) {
      root.addEventListener(t, function (e) { e.stopPropagation(); }, { passive: true });
    });
    S.handleZone.addEventListener('pointerdown', onHandleDown);
    S.handleZone.addEventListener('pointermove', onHandleMove);
    S.handleZone.addEventListener('pointerup', onHandleUp);
    S.handleZone.addEventListener('pointercancel', onHandleCancel);
    S.sizeBtn.addEventListener('click', toggleDetent);
    S.closeBtn.addEventListener('click', function () { close('button'); });

    root.addEventListener('click', function (e) {
      if (S.state !== 'open') return;
      var btn = e.target.closest && e.target.closest('[data-ds-action]');
      if (!btn || !S.cfg || typeof S.cfg.onAction !== 'function') return;
      e.preventDefault();
      S.cfg.onAction(btn.getAttribute('data-ds-action'));
    });

    document.addEventListener('keydown', function (e) {
      S.kbd = true;
      if (S.state === 'open' && e.key === 'Escape') { e.preventDefault(); close('escape'); }
    });
    document.addEventListener('pointerdown', onOutsidePointer, true);
    document.addEventListener('pointerdown', function () { S.kbd = false; }, true);

    global.addEventListener('popstate', onPopState);
    global.addEventListener('hashchange', function () {
      if (S.state === 'open') { S.pushed = false; close('route'); }   // ناوبری روتر: history.back نزن
    });

    var rT = 0;
    global.addEventListener('resize', function () {
      if (S.state !== 'open') return;
      cancelAnimationFrame(rT);
      rT = requestAnimationFrame(function () { applyCompactSize(); setDetent(S.detent, false); });
    });
    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', syncKeyboard, { passive: true });
      global.visualViewport.addEventListener('scroll', syncKeyboard, { passive: true });
    }
    document.addEventListener('focusin', syncKeyboard);
    document.addEventListener('focusout', function () { setTimeout(syncKeyboard, 0); });

    sync();
  }

  /* popstate: یا برگشتن از entry شیت قبلی (صف بسته‌شدن)، یا دکمه‌ی بازگشت کاربر */
  function onPopState() {
    if (S.stale > 0) {
      if (Date.now() < S.staleUntil) { S.stale--; return; }
      S.stale = 0;
    }
    if (S.state === 'closing' && !S.backDone) {
      clearTimeout(S.backTimer);
      S.backDone = true;
      settle();
      return;
    }
    if (S.state === 'open') { S.pushed = false; close('back'); }
  }

  /* ---------- محتوا: همه‌ی بخش‌ها در یک بلوک همگام نوشته می‌شوند ---------- */
  function fill(cfg) {
    var h = cfg.headerHtml || '';
    var b = cfg.bodyHtml || '';
    var a = (cfg.actions || []).map(function (act) {
      return '<button type="button" class="btn ' + (act.primary ? 'primary' : 'secondary') + ' ds-act" data-ds-action="' +
             act.key + '">' + act.label + '</button>';
    }).join('');
    S.headerEl.innerHTML = h;
    S.bodyEl.innerHTML = b;
    S.actionsEl.innerHTML = a;
    S.titleEl = S.headerEl.querySelector('[data-ds-title]');
    if (S.titleEl) {
      if (!S.titleEl.id) S.titleEl.id = 'dsTitle';
      S.sheet.setAttribute('aria-labelledby', S.titleEl.id);
      S.sheet.removeAttribute('aria-label');
    } else {
      S.sheet.removeAttribute('aria-labelledby');
      S.sheet.setAttribute('aria-label', 'پنجره');
    }
    S.bodyEl.scrollTop = 0;
  }

  function clearContent() {
    S.headerEl.innerHTML = '';
    S.bodyEl.innerHTML = '';
    S.actionsEl.innerHTML = '';
    S.titleEl = null;
  }

  function focusTitle() {
    if (!S.titleEl) return;
    S.sheet.classList.toggle('ds-no-ring', !S.kbd);   // لمسی: بدون حلقه؛ کیبوردی: حلقه می‌ماند
    try { S.titleEl.focus({ preventScroll: true }); } catch (_) {}
  }

  /* ---------- انتقال‌ها: open / replaceContent / show / close / settle ---------- */
  function modalVisible() {
    return !!document.querySelector('#modalRoot .overlay.show') || document.body.classList.contains('cs-search-open');
  }

  function open(cfg) {
    cfg = cfg || {};
    build();
    if (modalVisible()) { if (typeof cfg.onClose === 'function') { try { cfg.onClose('blocked'); } catch (_) {} } return; }
    if (S.state === 'open') { replaceContent(cfg); return; }
    if (S.state === 'closing') {
      // شیت قبلی هنوز می‌رود: این درخواست را نگه دار تا کاملاً بسته شود (بدون پرش و بدون محتوای نیمه‌کاره)
      var old = S.pending;
      S.pending = cfg;
      if (old && old !== cfg && typeof old.onClose === 'function') { try { old.onClose('superseded'); } catch (_) {} }
      return;
    }
    show(cfg);
  }

  function show(cfg) {
    S.gen++;
    clearTimeout(S.closeTimer);
    clearTimeout(S.backTimer);
    S.state = 'open';
    S.cfg = cfg;
    fill(cfg);
    if (!S.prevFocus) S.prevFocus = document.activeElement;
    applyCompactSize();
    var initial = cfg.detent === 'expanded' ? 'expanded' : 'compact';
    S.detent = initial;
    setOffset(geometry().closed, false);
    void S.sheet.offsetHeight;           // reflow: انیمیشن از حالت بسته شروع شود
    sync();                              // قفل + ds-open + نمایش فوتر
    setDetent(initial, true);
    pushHistory();
    focusTitle();
  }

  function replaceContent(cfg) {
    var prev = S.cfg;
    S.cfg = cfg;
    fill(cfg);
    applyCompactSize();
    setOffset(geometry()[S.detent], false);
    if (prev && prev !== cfg && typeof prev.onClose === 'function') { try { prev.onClose('replaced'); } catch (_) {} }
    focusTitle();
  }

  function pushHistory() {
    try { history.pushState({ dsSheet: 1 }, '', location.href); S.pushed = true; }
    catch (_) { S.pushed = false; }
  }

  function close(reason) {
    if (S.state !== 'open') return;
    var g = ++S.gen;
    var cfg = S.cfg;
    S.cfg = null;
    S.state = 'closing';
    S.drag = null;
    S.sheet.classList.remove('is-dragging');
    S.closeAnimDone = false;
    S.backDone = !S.pushed;
    setOffset(geometry().closed, true);
    sync();                              // فوتر می‌رود، inert می‌شود، قفل می‌ماند تا بسته شدن کامل
    if (S.pushed) {
      S.pushed = false;
      try { history.back(); } catch (_) { S.backDone = true; }
    }
    S.closeTimer = setTimeout(function () {
      if (g !== S.gen) return;
      S.closeAnimDone = true;
      settle();
    }, CLOSE_MS);
    if (!S.backDone) {
      S.backTimer = setTimeout(function () {
        if (g !== S.gen || S.backDone) return;
        // popstate نیامد: دیرتر ممکن است بیاید؛ آن را نادیده بگیر
        S.stale++;
        S.staleUntil = Date.now() + STALE_WINDOW_MS;
        S.backDone = true;
        settle();
      }, BACK_WAIT_MS);
    }
    var prev = S.prevFocus;
    S.prevFocus = null;
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      try { prev.focus({ preventScroll: true }); } catch (_) {}
    }
    if (cfg && typeof cfg.onClose === 'function') cfg.onClose(reason || 'close');
  }

  /* settle: تنها جایی که از closing به closed می‌رود و محتوا را پاک می‌کند.
     فقط وقتی انیمیشن و popstate هر دو تمام شده باشند. */
  function settle() {
    if (S.state !== 'closing' || !S.closeAnimDone || !S.backDone) return;
    clearTimeout(S.closeTimer);
    clearTimeout(S.backTimer);
    S.state = 'closed';
    clearContent();
    sync();
    var next = S.pending;
    S.pending = null;
    if (next) {
      if (modalVisible()) { if (typeof next.onClose === 'function') { try { next.onClose('blocked'); } catch (_) {} } }
      else show(next);
    }
  }

  global.DetentSheet = {
    CLOSE_MS: CLOSE_MS,
    open: open,
    close: close,
    isOpen: function () { return S.state === 'open'; },
    state: function () { return S.state; },
    detent: function () { return S.detent; },
    setDetent: function (name) { if (S.state === 'open') setDetent(name, true); }
  };
})(typeof window !== 'undefined' ? window : this);
