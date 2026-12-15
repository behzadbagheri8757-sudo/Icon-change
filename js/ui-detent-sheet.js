/* DetentSheet — شیت پایینی غیرمودال، دو detent (compact / expanded).
   - ریشه جدا (#detentRoot) و بدون کلاس‌های overlay/sheet: openSheet و dirty-guard مربوط به #modalRoot را لمس نمی‌کند.
   - حرکت با transform (شیت) و ارتفاع قاب، هم‌زمان با یک منحنی؛ لبه پایین قاب همیشه روی لبه پایین صفحه است.
   - ارتفاع compact از محتوا اندازه‌گیری می‌شود و سقف ۵۵٪ ارتفاع صفحه دارد.
   - فقط یک نمونه هم‌زمان. */
(function (global) {
  'use strict';

  var FLICK_VELOCITY = 0.6;      // px/ms
  var TAP_SLOP = 6;              // px
  var ANIM_MS = 320;
  var CLOSE_MS = 320;
  var BACK_WAIT_MS = 400;        // اگر popstate نیامد، شیت در صف را همان لحظه باز کن
  var COMPACT_CAP = 0.55;        // سقف ارتفاع compact نسبت به ارتفاع صفحه

  var reduceMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

  var S = {
    built: false,
    root: null, sheet: null, frame: null, handleZone: null, head: null,
    headerEl: null, titleEl: null, bodyEl: null, actionsEl: null, sizeBtn: null, closeBtn: null,
    open: false, detent: 'compact', cfg: null, offset: 0, compactPx: 0,
    prevFocus: null, drag: null, scrollY: 0,
    pushed: false,            // آیا entry تاریخچه برای این شیت ساخته‌ایم؟
    backPending: false,       // history.back() فرستاده شده و popstate هنوز نیامده
    pendingOpen: null,        // شیتی که باید بعد از popstate باز شود
    backTimer: 0, closeTimer: 0,
    closing: false            // انیمیشن بسته‌شدن هنوز تمام نشده؛ شیت جدید نباید روی آن نشست
  };

  // ارتفاع زیرپیکسلی (offsetHeight گرد می‌شود و ۰٫۴px لبه پایین را بیرون می‌برد)
  /* قفل صفحه‌ی پشت: body با position:fixed ثابت می‌شود؛ اسکرول و پول‌تورفرش صفحه از کار می‌افتند. */
  function lockPage() {
    var b = document.body, de = document.documentElement;
    S.scrollY = global.scrollY || global.pageYOffset || 0;
    b.style.position = 'fixed';
    b.style.top = (-S.scrollY) + 'px';
    b.style.left = '0';
    b.style.right = '0';
    b.style.width = '100%';
    b.style.overscrollBehavior = 'none';
    de.style.overscrollBehavior = 'none';
    b.classList.add('ds-open');
  }

  function unlockPage() {
    var b = document.body, de = document.documentElement;
    b.style.position = '';
    b.style.top = '';
    b.style.left = '';
    b.style.right = '';
    b.style.width = '';
    b.style.overscrollBehavior = '';
    de.style.overscrollBehavior = '';
    b.classList.remove('ds-open');
    global.scrollTo(0, S.scrollY || 0);
  }

  function setInert(on) {
    S.sheet.inert = !!on;
    if (on) S.sheet.setAttribute('inert', ''); else S.sheet.removeAttribute('inert');
  }

  function sheetH() { return S.sheet.getBoundingClientRect().height || 1; }

  function geometry() {
    var h = sheetH();
    return { expanded: 0, compact: h - S.compactPx, closed: h };
  }

  /* offset = جابه‌جایی شیت (translate). ارتفاع قاب = ارتفاع دیدنی = H − offset.
     این‌طور لبه پایین قاب (و فوتر) همیشه روی لبه پایین صفحه می‌ماند. */
  function setOffset(y, animate) {
    S.offset = y;
    S.sheet.classList.toggle('is-animating', !!animate && !reduceMotion);
    S.sheet.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
  }

  // در حین درگ، بدنه با پیشروی انگشت ظاهر یا محو می‌شود (بدون انتظار برای پایان درگ).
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
    if (!S.open) return;
    setDetent(S.detent === 'expanded' ? 'compact' : 'expanded', true);
  }

  /* ارتفاع compact = ارتفاع واقعی دستگیره + سربرگ + نوار اکشن (با safe-area).
     اگر از ۵۵٪ صفحه بیشتر شد، فقط سربرگ کوتاه می‌شود؛ نوار اکشن هرگز بریده نمی‌شود. */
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

  /* ---- درگ: فقط از دستگیره ---- */
  function onHandleDown(e) {
    if (!S.open) return;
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

  /* ---- کیبورد: فقط وقتی فوکوس داخل خود شیت است ---- */
  function syncKeyboard() {
    if (!S.root || !S.open) return;
    var vv = global.visualViewport, ae = document.activeElement;
    var inside = !!(ae && S.sheet.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName));
    var kb = 0;
    if (vv && inside) kb = Math.max(0, Math.round(global.innerHeight - (vv.height + vv.offsetTop)));
    S.root.style.bottom = kb + 'px';
  }

  /* ---- ساخت DOM یک‌بار ---- */
  function build() {
    if (S.built) return;
    S.built = true;
    var root = document.createElement('div');
    root.id = 'detentRoot';
    root.className = 'ds-root is-closed';
    root.innerHTML =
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
    setInert(true);                             // بسته: نه کلیک، نه فوکوس، نه VoiceOver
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
      var btn = e.target.closest && e.target.closest('[data-ds-action]');
      if (!btn || !S.cfg || typeof S.cfg.onAction !== 'function') return;
      e.preventDefault();
      S.cfg.onAction(btn.getAttribute('data-ds-action'));
    });

    document.addEventListener('keydown', function (e) {
      if (S.open && e.key === 'Escape') { e.preventDefault(); close('escape'); }
    });

    // popstate: یا پاپ ناشی از close() است (صف باز شدن)، یا دکمه بازگشت کاربر.
    global.addEventListener('popstate', function () {
      if (S.backPending) {
        S.backPending = false;
        clearTimeout(S.backTimer);
        flushPendingOpen();
        return;
      }
      if (S.open) { S.pushed = false; close('back'); }
    });
    // ناوبری روتر: بدون history.back (روتر با hashchange کار می‌کند؛ back زدن آن را دوباره اجرا می‌کرد).
    global.addEventListener('hashchange', function () {
      if (S.open) { S.pushed = false; close('route'); }
    });

    var rT = 0;
    global.addEventListener('resize', function () {
      if (!S.open) return;
      cancelAnimationFrame(rT);
      rT = requestAnimationFrame(function () { applyCompactSize(); setDetent(S.detent, false); });
    });
    if (global.visualViewport) {
      global.visualViewport.addEventListener('resize', syncKeyboard, { passive: true });
      global.visualViewport.addEventListener('scroll', syncKeyboard, { passive: true });
    }
    document.addEventListener('focusin', syncKeyboard);
    document.addEventListener('focusout', function () { setTimeout(syncKeyboard, 0); });
  }

  function fill(cfg) {
    S.headerEl.innerHTML = cfg.headerHtml || '';
    S.titleEl = S.headerEl.querySelector('[data-ds-title]');
    if (S.titleEl) {
      if (!S.titleEl.id) S.titleEl.id = 'dsTitle';
      S.sheet.setAttribute('aria-labelledby', S.titleEl.id);
      S.sheet.removeAttribute('aria-label');
    } else {
      S.sheet.removeAttribute('aria-labelledby');
      S.sheet.setAttribute('aria-label', 'پنجره');
    }
    S.bodyEl.innerHTML = cfg.bodyHtml || '';
    S.bodyEl.scrollTop = 0;
    S.actionsEl.innerHTML = (cfg.actions || []).map(function (a) {
      return '<button type="button" class="btn ' + (a.primary ? 'primary' : 'secondary') + ' ds-act" data-ds-action="' +
             a.key + '">' + a.label + '</button>';
    }).join('');
  }

  function focusTitle() {
    if (S.titleEl) { try { S.titleEl.focus({ preventScroll: true }); } catch (_) {} }
  }

  /* ---- تاریخچه ---- */
  function pushHistory() {
    try { history.pushState({ dsSheet: 1 }, '', location.href); S.pushed = true; }
    catch (_) { S.pushed = false; }
  }

  /* بستن entry: history.back() ناهمگام است. تا popstate نیامده، باز شدن جدید صف می‌شود
     تا pushState جدید روی entry در حال برگشت نشیند و entry ساختگی بماند یا جای اشتباه برود. */
  function releaseHistoryEntry() {
    if (!S.pushed) return;
    S.pushed = false;
    S.backPending = true;
    try { history.back(); }
    catch (_) { S.backPending = false; return; }
    clearTimeout(S.backTimer);
    S.backTimer = setTimeout(function () {
      if (!S.backPending) return;
      S.backPending = false;
      flushPendingOpen();
    }, BACK_WAIT_MS);
  }

  // شیت بعدی فقط وقتی نمایش داده می‌شود که هم history برگشته باشد و هم انیمیشن بسته‌شدن تمام شده باشد.
  function flushPendingOpen() {
    if (S.backPending || S.closing) return;
    var c = S.pendingOpen;
    S.pendingOpen = null;
    if (c) show(c);
  }

  /* ---- باز و بسته ---- */
  function open(cfg) {
    cfg = cfg || {};
    build();
    if (S.backPending || S.closing) {    // شیت قبلی هنوز در حال بسته شدن است: صف کن؛ محتوا در show() نوشته می‌شود
      S.pendingOpen = cfg;
      return;
    }
    if (S.open) { replaceContent(cfg); return; }
    show(cfg);
  }

  function show(cfg) {
    clearTimeout(S.closeTimer);
    S.root.classList.remove('is-closed');
    setInert(false);
    S.root.classList.add('is-shown');
    S.cfg = cfg;
    fill(cfg);
    if (!S.prevFocus) S.prevFocus = document.activeElement;
    S.open = true;
    lockPage();
    applyCompactSize();
    var initial = cfg.detent === 'expanded' ? 'expanded' : 'compact';
    S.detent = initial;
    setOffset(geometry().closed, false);
    void S.sheet.offsetHeight;           // reflow تا انیمیشن از حالت بسته شروع شود
    setDetent(initial, true);
    pushHistory();
    focusTitle();
  }

  /* جایگزینی محتوا (مشتری دیگر): detent کاربر حفظ می‌شود؛ اسکرول و فوکوس ریست؛ onClose قبلی اجرا می‌شود. */
  function replaceContent(cfg) {
    var prev = S.cfg;
    S.cfg = cfg;
    fill(cfg);
    applyCompactSize();
    setOffset(geometry()[S.detent], false);
    if (prev && prev !== cfg && typeof prev.onClose === 'function') {
      try { prev.onClose('replaced'); } catch (_) {}
    }
    focusTitle();
  }

  function close(reason) {
    if (!S.open) return;
    S.open = false;
    S.drag = null;
    S.sheet.classList.remove('is-dragging');
    setInert(true);
    S.root.classList.remove('is-shown');
    S.closing = true;
    setOffset(geometry().closed, true);
    unlockPage();
    var cfg = S.cfg;
    S.cfg = null;
    releaseHistoryEntry();
    clearTimeout(S.closeTimer);
    S.closeTimer = setTimeout(function () {
      S.closing = false;
      if (S.open) return;
      S.root.classList.add('is-closed');    // visibility:hidden ⇒ سایه و المان‌ها دیده/فوکوس نمی‌شوند
      S.headerEl.innerHTML = ''; S.bodyEl.innerHTML = ''; S.actionsEl.innerHTML = '';
      flushPendingOpen();                   // اگر کاربر در این فاصله شیت دیگری خواسته، حالا نشان بده
    }, CLOSE_MS);
    var prev = S.prevFocus;
    S.prevFocus = null;
    if (prev && prev.isConnected && typeof prev.focus === 'function') {
      try { prev.focus({ preventScroll: true }); } catch (_) {}
    }
    if (cfg && typeof cfg.onClose === 'function') cfg.onClose(reason || 'close');
  }

  global.DetentSheet = {
    CLOSE_MS: CLOSE_MS,
    open: open,
    close: close,
    isOpen: function () { return S.open; },
    detent: function () { return S.detent; },
    setDetent: function (name) { if (S.open) setDetent(name, true); }
  };
})(typeof window !== 'undefined' ? window : this);
