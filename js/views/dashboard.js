/* js/views/dashboard.js — Daily Command Center
   UI/derived metrics only. Existing accounting logic remains authoritative.
*/
'use strict';

(function (global) {
  const ICON_MAP = { invoice:'invoice', users:'users', box:'cube', card:'creditcard', truck:'truck', bank:'bank', visit:'visit', chart:'chartBar', gear:'cog', warehouse:'warehouse', shop:'buildingStorefront', target:'target', growth:'growth', game:'trophy', actions:'checklist', summary:'chartDoc', quick:'plusCircle', invoiceSection:'invoice', visitSection:'visit' };
  const URGENCY_ICON_MAP = { critical:'urgencyCritical', high:'urgencyHigh', medium:'urgencyMedium', low:'urgencyLow' };
  function dashboardIcon(key, size) { var name=ICON_MAP[key]||key; return (typeof AppIcons!=='undefined' && AppIcons.render) ? AppIcons.render(name,{size:size||20}) : ''; }
  function urgencyIcon(level) { return dashboardIcon(URGENCY_ICON_MAP[level]||URGENCY_ICON_MAP.low,20); }

  function dashSectionHead(ico, title, href, action, badge) {
    return '<div class="dashboard-block-head"><div class="dash-section-label"><span class="dash-section-ico" aria-hidden="true">' + ico + '</span><span>' + title + '</span>' + (badge || '') + '</div>' + (href ? '<a class="section-action" href="' + href + '">' + action + '</a>' : '') + '</div>';
  }

  function normalizeDigits(v) {
    return String(v || '').replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); }).replace(/[٠-٩]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); });
  }

  /* HTML: برای مبلغ منفی LRM پیش از علامت می‌گذارد تا «-» سمت چپ عدد بماند. */
  function money(v, compact) {
    if(typeof v==='number'&&!Number.isFinite(v))return 'نامشخص';
    var neg = (Math.round(Number(v) || 0) < 0) ? '\u200E' : '';
    return neg + toman(v, compact) + ' <span class="num-unit">ت</span>';
  }

  var dashboardCustomerVisibilityCache = Object.create(null);
  function dashboardVisibleCustomerById(cid){
    if(!cid) return true;
    if(Object.prototype.hasOwnProperty.call(dashboardCustomerVisibilityCache,cid)) return dashboardCustomerVisibilityCache[cid];
    var customer=(data.customers||[]).find(function(c){return c && c.id===cid;});
    var visible=!customer || typeof oneOffDashboardVisible!=='function' || oneOffDashboardVisible(customer,data);
    dashboardCustomerVisibilityCache[cid]=visible;
    return visible;
  }


  /* Quick Actions delegate directly to the add-* forms. Customer selection now
     lives inside each form, so this layer must not open a separate picker. */
  function quickActionPickCustomer(title, fn) {
    // Customer selection now belongs to the destination form itself.
    if (typeof fn === 'function') fn();
  }

  function quickActionsHtml() {
    const gameShortcut = '<a class="section-action" href="#/game">بازی فروش ←</a>';
    function qaIco(name) {
      const paths = {
        invoice: '<path d="M7 3.75h7l4 4v12.5H7z"/><path d="M14 3.75v4h4M9.5 12h6M9.5 15.5h6"/>',
        visit: '<path d="M19 10.1c0 5.1-7 10.1-7 10.1S5 15.2 5 10.1a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/>',
        card: '<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M3.8 9.5h16.4M7 14h4"/>',
        shop: '<path d="M4 10.5V20h16v-9.5M3.5 10.5l2-6h13l2 6"/><path d="M3.5 10.5a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 2 0M9 20v-5h6v5"/>'
      };
      return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || '') + '</svg>';
    }
    return '<div class="dashboard-block dash-quick-actions-block">' +
      '<div class="dashboard-block-head dash-quick-actions-head">' + gameShortcut + '</div>' +
    '</div>' +
    '<div class="dash-quick-actions-dock" aria-label="اقدامات سریع">' +
      '<div class="dash-qa-overlay" aria-hidden="true"></div>' +
      '<div class="dash-glass-capsule" data-open="false">' +
        '<button type="button" class="dash-glass-trigger" aria-label="اقدام سریع" aria-haspopup="menu" aria-expanded="false" aria-controls="dash-glass-actions">' +
          '<span class="dash-glass-trigger-ico dash-glass-trigger-ico-bolt" aria-hidden="true"><svg viewBox="0 0 24 24" width="23" height="23" fill="none"><path d="M13.2 2.8 5.8 13h5.1l-.7 8.2L18.2 10h-5.1l.1-7.2Z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
          '<span class="dash-glass-trigger-ico dash-glass-trigger-ico-close" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none"><path d="m6.5 6.5 11 11m0-11-11 11" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
          '<span class="dash-glass-trigger-label">اقدام سریع</span>' +
        '</button>' +
        '<div class="dash-glass-actions" id="dash-glass-actions" role="menu" aria-hidden="true">' +
          '<button type="button" class="dash-glass-action" role="menuitem" data-qa="invoice" aria-label="فاکتور" title="فاکتور" tabindex="-1"><span class="dash-glass-action-ico" aria-hidden="true">' + qaIco('invoice') + '</span><span class="dash-glass-action-label">فاکتور</span></button>' +
          '<button type="button" class="dash-glass-action" role="menuitem" data-qa="visit" aria-label="ویزیت" title="ویزیت" tabindex="-1"><span class="dash-glass-action-ico" aria-hidden="true">' + qaIco('visit') + '</span><span class="dash-glass-action-label">ویزیت</span></button>' +
          '<button type="button" class="dash-glass-action" role="menuitem" data-qa="payment" aria-label="پرداخت" title="پرداخت" tabindex="-1"><span class="dash-glass-action-ico" aria-hidden="true">' + qaIco('card') + '</span><span class="dash-glass-action-label">پرداخت</span></button>' +
          '<a class="dash-glass-action" data-qa="evaluation" role="menuitem" href="#/evaluation" aria-label="ارزیابی مغازه" title="ارزیابی مغازه" tabindex="-1"><span class="dash-glass-action-ico" aria-hidden="true">' + qaIco('shop') + '</span><span class="dash-glass-action-label">ارزیابی مغازه</span></a>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function bindQuickActions(root) {
    // Dispose the previous body-level dock before querying the freshly rendered one.
    if (global.__dashGlassCapsuleCleanup) {
      var previousCleanup = global.__dashGlassCapsuleCleanup;
      global.__dashGlassCapsuleCleanup = null;
      previousCleanup();
    }
    const capsule = root.querySelector('.dash-glass-capsule');
    if (!capsule) return;
    const trigger = capsule.querySelector('.dash-glass-trigger');
    const actions = capsule.querySelector('.dash-glass-actions');

    /* Dim overlay lives on <body>, not inside the dock, so no transformed ancestor
       can clip it. Its bottom edge stops at the tab bar, so the bar is never dimmed. */
    const overlay = root.querySelector('.dash-qa-overlay');
    if (!overlay) return;

    function haptic() {
      try { if (typeof navigator.vibrate === 'function') navigator.vibrate(10); } catch (_e) {}
    }

    /* States: closed (+ optional .is-collapsed) ↔ data-open="true" (menu).
       The menu is the same element morphing via CSS; this function only flips state. */
    function setOpen(open, restoreFocus) {
      const wasOpen = capsule.getAttribute('data-open') === 'true';
      if (wasOpen === open) return;
      capsule.setAttribute('data-open', open ? 'true' : 'false');
      if (open) haptic();
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      trigger.setAttribute('aria-label', open ? 'بستن اقدام سریع' : 'اقدام سریع');
      actions.setAttribute('aria-hidden', open ? 'false' : 'true');
      actions.querySelectorAll('[role="menuitem"]').forEach(function (item) {
        item.setAttribute('tabindex', open ? '0' : '-1');
      });
      overlay.classList.toggle('is-visible', open);
      document.documentElement.classList.toggle('qa-menu-open', open);
      if (!open && restoreFocus) trigger.focus();
    }

    /* Collapse on scroll: passive listener, one rAF per frame. Accumulates same-direction
       movement and collapses after 8px of downward travel (past the top 24px),
       expands after 8px of upward travel. */
    let lastY = 0, acc = 0, framePending = false;
    function applyScrollState() {
      framePending = false;
      const y = Math.max(0, global.scrollY || global.pageYOffset || 0);
      const dy = y - lastY;
      lastY = y;
      acc = ((acc >= 0 && dy >= 0) || (acc <= 0 && dy <= 0)) ? acc + dy : dy;
      if (acc > 8 && y > 24) capsule.classList.add('is-collapsed');
      else if (acc < -8) capsule.classList.remove('is-collapsed');
    }
    function onScroll() {
      /* While the menu is open the page is not closed by scrolling: a tiny drift during a
         tap must not dismiss the menu before the item is activated. */
      if (!framePending) { framePending = true; global.requestAnimationFrame(applyScrollState); }
    }

    function onDocumentClick(e) {
      if (capsule.getAttribute('data-open') === 'true' && !capsule.contains(e.target)) setOpen(false, false);
    }
    function onKeyDown(e) {
      if (e.key === 'Escape' && capsule.getAttribute('data-open') === 'true') {
        e.preventDefault(); setOpen(false, true);
      }
    }

    trigger.addEventListener('click', function () {
      setOpen(capsule.getAttribute('data-open') !== 'true', false);
    });
    overlay.addEventListener('click', function () { setOpen(false, false); });
    /* iOS ignores overflow:hidden for touch scrolling on some versions: stop the drag itself. */
    overlay.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false });
    capsule.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-qa]');
      if (!btn) return;
      const kind = btn.getAttribute('data-qa');
      if (kind === 'invoice') quickActionPickCustomer('فاکتور جدید', function () { if (typeof openAddInvoice === 'function') openAddInvoice(); });
      else if (kind === 'payment') quickActionPickCustomer('ثبت دریافت', function () { if (typeof openAddTransaction === 'function') openAddTransaction(); });
      else if (kind === 'visit') quickActionPickCustomer('ثبت ویزیت', function () { if (typeof openAddVisit === 'function') openAddVisit(); });
      if (kind !== 'evaluation') haptic();
      setOpen(false, false);
    });
    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, { passive: true });
    if (window.visualViewport) window.visualViewport.addEventListener('scroll', onScroll, { passive: true });

    global.__dashGlassCapsuleCleanup = function () {
      document.removeEventListener('click', onDocumentClick, true);
      document.documentElement.classList.remove('qa-menu-open');
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll);
      if (window.visualViewport) window.visualViewport.removeEventListener('scroll', onScroll);
      // The dock is portalled to <body>; remove it with the dashboard lifecycle.
      var dock = document.querySelector('body > .dash-quick-actions-dock');
      if (dock) dock.remove();
    };
  }

  /* «کارهای پیشنهادی امروز» — pure UI read of the existing Action Engine.
     No decision logic here: sorting, urgency, action text and reason all
     come from calculateAllCustomerActions() as-is. This function only
     looks up the customer's name (read-only) and renders the existing
     dashboard-block/ledger-row markup used elsewhere on this page. */
  function todaysActionsHtml(ctx) {
    // Prefer unified queue; fall back to legacy customer-only actions.
    let items = [];
    try {
      if (typeof calculateAllActions === 'function') {
        items = (calculateAllActions(ctx) || []).filter(function (a) {
          return a && a.actionType !== 'no_action' && dashboardVisibleCustomerById(a.customerId);
        });
      } else if (typeof calculateAllCustomerActions === 'function') {
        items = (calculateAllCustomerActions(ctx) || []).filter(function (a) {
          return a && a.actionType !== 'no_action' && dashboardVisibleCustomerById(a.customerId);
        });
      }
    } catch (e) { return ''; }
    if (!items.length) {
      return '<div class="dashboard-block">' +
        dashSectionHead(dashboardIcon('actions',20), 'کارهای پیشنهادی امروز', '', '') +
        '<div class="dash-activity">' +
          '<div class="empty" style="padding:18px 8px;text-align:center;">' +
            '<div style="font-weight:600;color:var(--vg-color-text);margin-bottom:4px;">امروز کار ضروری نداری</div>' +
            '<div class="sub" style="opacity:.85;">وضعیت مشتری‌ها و پتانسیل‌ها تحت کنترل است.</div>' +
          '</div>' +
        '</div></div>';
    }

    // Max Top 5 by unifiedScore (already sorted by calculateAllActions)
    items = items.slice(0, 5);

    const visibleItems = items.slice(0, 3);
    const hiddenItems = items.slice(3);

    function renderRow(a) {
      const isProspect = a.type === 'prospect';
      const name = a.name || (function () {
        if (a.customerId && typeof data !== 'undefined') {
          const cust = (data.customers || []).find(function (c) { return c.id === a.customerId; });
          return cust ? cust.name : '—';
        }
        return '—';
      })();
      const badge = isProspect ? 'پتانسیل' : 'مشتری';
      const urgency = a.urgency || 'low';
      const icon = urgencyIcon(urgency);
      const actionText = a.action || '';
      const why = a.reason || '';
      const whyNow = a.whyNow || '';
      const href = isProspect
        ? ('#/prospect?id=' + encodeURIComponent(a.prospectId || ''))
        : ('#/customer?id=' + encodeURIComponent(a.customerId || ''));
      const lines = [];
      lines.push('<span class="action-person">' + esc(name) +
        '</span> <span class="action-badge">' + esc(badge) + '</span>');
      if (actionText) {
        lines.push('<span class="action-main">' + esc(actionText) + '</span>');
      }
      if (why) {
        lines.push('<span class="action-why"><span class="action-meta-label">چرا:</span> ' + esc(why) + '</span>');
      }
      if (whyNow) {
        lines.push('<span class="action-why-now"><span class="action-meta-label-now">الان:</span> ' + esc(whyNow) + '</span>');
      }
      return '<a class="ledger-row action-row action-row-' + esc(urgency) + '" href="' + href + '">' +
        '<span class="amount action-urgency action-urgency-' + esc(urgency) + '" aria-label="اولویت ' + esc(urgency) + '">' + icon + '</span>' +
        '<span class="name action-content">' + lines.join('') + '</span>' +
        '<span class="filler"></span>' +
      '</a>';
    }

    const visibleRows = visibleItems.map(renderRow).join('');
    let hiddenBlock = '';
    if (hiddenItems.length) {
      const hiddenRows = hiddenItems.map(renderRow).join('');
      hiddenBlock =
        '<div class="dash-action-more" data-action-more hidden>' + hiddenRows + '</div>' +
        '<button type="button" class="dash-action-toggle" data-action-toggle aria-expanded="false">' +
          '<span data-action-toggle-label>نمایش ' + enToFaDigits(String(hiddenItems.length)) + ' کار دیگر</span>' +
          '<span class="dash-action-toggle-ico" aria-hidden="true">›</span>' +
        '</button>';
    }

    const riskCount = items.filter(function (a) {
      return a && (a.urgency === 'critical' || a.urgency === 'high');
    }).length;
    const riskBadge = riskCount > 0
      ? '<span class="dash-risk-badge" title="تعداد موارد بحرانی/پراهمیت در همین لیست">' + riskCount + ' مورد مهم</span>'
      : '';

    return '<div class="dashboard-block">' + dashSectionHead(dashboardIcon('actions',20), 'کارهای پیشنهادی امروز', '', '', riskBadge) + '<div class="dash-activity dash-action-queue">' + visibleRows + hiddenBlock + '</div></div>';
  }

  /* Toggles the collapsed remainder of the Action Queue (items 3-5).
     Presentation-only: does not alter which actions exist, their order, or count. */
  function bindActionQueueToggle(root) {
    const btn = root.querySelector('[data-action-toggle]');
    const more = root.querySelector('[data-action-more]');
    const label = root.querySelector('[data-action-toggle-label]');
    if (!btn || !more) return;
    const hiddenCount = more.querySelectorAll('.action-row').length;
    btn.addEventListener('click', function () {
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      if (expanded) {
        more.hidden = true;
        btn.setAttribute('aria-expanded', 'false');
        btn.classList.remove('is-open');
        if (label) label.textContent = 'نمایش ' + hiddenCount + ' کار دیگر';
      } else {
        more.hidden = false;
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-open');
        if (label) label.textContent = 'نمایش کمتر';
      }
    });
  }

  /* --- Watch / Early Warning + Lifecycle (additive) ---
     Generation still comes from extractWatchObservations via
     reconcileWatchLifecycle. The Dashboard no longer lists individual
     Watch rows here — it shows one compact summary card that links to
     the full Watch List (#/watches). Per-occurrence rendering now lives
     in js/views/watches.js (WatchesView / WatchDetailView), which reads
     the same existing public Watch API used below. */
  function watchSummaryHtml(ctx) {
    var rows = [];
    try { rows = typeof getActiveWatchOccurrences === 'function' ? (getActiveWatchOccurrences() || []) : []; } catch (e) { rows = []; }
    if (!rows.length) return '';
    var allActiveCount = rows.length;   /* full count, before the top-2 slice */
    rows = rows.slice().sort(function (a, b) {
      var rank = { critical: 4, high: 3, medium: 2, low: 1 };
      return (rank[b.level || b.severity] || 0) - (rank[a.level || a.severity] || 0) || String(b.lastEvaluatedAt || '').localeCompare(String(a.lastEvaluatedAt || ''));
    }).slice(0, 2);
    var total = 0;
    try { var sum = typeof getWatchLifecycleSummary === 'function' ? getWatchLifecycleSummary() : null; total = sum && Number.isFinite(sum.active) ? sum.active : allActiveCount; } catch (e2) { total = allActiveCount; }
    function label(o) {
      var product = o && o.productName;
      if (!product && o && o.productId && Array.isArray(data.products)) {
        var p = data.products.find(function (x) { return x && x.id === o.productId; });
        product = p && p.name;
      }
      if (product) return product;
      if (o && o.watchCategory && global.BagheriPresent && global.BagheriPresent.watchLabel) {
        try { return global.BagheriPresent.watchLabel(o.watchCategory); } catch (e) {}
      }
      return 'هشدار نیازمند بررسی';
    }
    function body(o) {
      if (global.BagheriPresent && global.BagheriPresent.watchSentence) {
        try { return global.BagheriPresent.watchSentence(o) || ''; } catch (e) {}
      }
      return (o && o.generatedReason) || 'یک نشانه در رفتار خرید این مشتری دیده شده است.';
    }
    var cards = rows.map(function (o) {
      var cid = o.customerId || '';
      var customer = (data.customers || []).find(function (c) { return c.id === cid; });
      var sev = o.severity || o.level || 'medium';
      var sevLabel = sev === 'critical' ? 'فوری' : sev === 'high' ? 'زیاد' : sev === 'medium' ? 'متوسط' : 'کم';
      return '<a class="bp-dashboard-watch-card" href="#/watch?id=' + encodeURIComponent(o.id || '') + '">' +
        '<span class="bp-dashboard-watch-main"><span class="bp-dashboard-watch-title">' +
          (customer ? '<strong class="bp-watch-customer-name">' + esc(customer.name) + '</strong><span class="bp-watch-sep"> · </span>' : '') +
          esc(label(o)) + '</span>' +
        '<span class="bp-dashboard-watch-reason">' + esc(body(o)) + '</span>' +
        '</span><span class="bp-dashboard-watch-severity bp-sev-' + esc(sev) + '">' + esc(sevLabel) + '</span></a>';
    }).join('');
    return '<div class="dashboard-block bp-dashboard-watch-block">' +
      dashSectionHead(dashboardIcon('actions',20), 'هشدارهای زودهنگام', '#/watches', 'همه ' + enToFaDigits(total) + ' مورد') +
      '<div class="bp-dashboard-watch-list">' + cards + '</div>' +
      '</div>';
  }

  function dashboardAlertBar(ctx) {
    var att = { count: 0, totalBalance: 0, rows: [] };
    var overdueChecks = [];
    var dueSoonChecks = [];
    var followups = 0, lowStock = 0;

    try {
      if (ctx && typeof ctx.receivableAttention === 'function') {
        var rawAtt=ctx.receivableAttention();
        var visibleRows=(rawAtt.rows||[]).filter(function(r){return dashboardVisibleCustomerById(r.customerId);});
        att={count:visibleRows.length,totalBalance:visibleRows.reduce(function(sum,r){return sum+(Number(r.balance)||0);},0),rows:visibleRows};
      }
    } catch (e1) {}

    try {
      var todayMs = new Date(todayISO() + 'T00:00:00').getTime();
      var allChecks = (typeof data !== 'undefined' && Array.isArray(data.checks)) ? data.checks : [];
      allChecks.forEach(function (c) {
        if (!c || !c.dueDate || !dashboardVisibleCustomerById(c.customerId)) return;
        // همان تعریف checkStatusLabel در checks.js: فقط 'cleared' نادیده گرفته می‌شود
        if (c.status === 'cleared' || c.status === 'bounced') return;

        var dueMs = new Date(c.dueDate + 'T00:00:00').getTime();
        if (!isFinite(dueMs)) return;

        var diffDays = Math.round((dueMs - todayMs) / 86400000);

        if (diffDays < 0) overdueChecks.push(c);
        else if (diffDays <= 3) dueSoonChecks.push(c);
      });
    } catch (e2) {}

    // چک‌های پرداختی به تامین‌کننده (جدا از data.checks): سررسیدگذشته / نزدیک سررسید / برگشتی.
    // برگشتی فقط وقتی هشدار است که هنوز بدهی باز به همان تامین‌کننده مانده (چک برگشتی = بدهی برگشته).
    var supOverdue = 0, supDueSoon = 0, supBounced = 0;
    try {
      if (typeof supplierCheckEntries === 'function') {
        supplierCheckEntries().forEach(function (e) {
          if (e.status === 'pending' && e.dueDiff !== null) {
            if (e.dueDiff < 0) supOverdue++;
            else if (e.dueDiff <= 3) supDueSoon++;
          } else if (e.status === 'bounced') {
            var st = typeof supplierTotals === 'function' ? supplierTotals(e.supplier.id) : null;
            if (st && st.balance > 0) supBounced++;
          }
        });
      }
    } catch (e5) {}

    // موارد قبلی نوار (حفظ شده تا رگرسیون ایجاد نشود)
    try {
      followups = typeof getPendingWatchFollowUps === 'function'
        ? (getPendingWatchFollowUps() || []).filter(function (o) {
            // همان قاعده‌ی صفحه‌ی هشدارها: مشتری غیرفعال شمرده نمی‌شود
            var cu = (data.customers || []).find(function (x) { return x && x.id === o.customerId; });
            return isTrackedCustomer(cu);
          }).length
        : 0;
    } catch (e3) {}
    try { lowStock = typeof lowStockProducts === 'function' ? (lowStockProducts() || []).length : 0; } catch (e4) {}

    if (!(att.count || overdueChecks.length || dueSoonChecks.length || supOverdue || supDueSoon || supBounced || followups || lowStock)) return '';

    /* هر مورد یک ردیف کامل (iOS list row): متن راست، مقدار/توضیح کنار آن، فلش در انتها. */
    function row(href, count, label, meta, extraAttr) {
      return '<a class="bp-alert-row" href="' + href + '"' + (extraAttr || '') + '>' +
        '<span class="bp-alert-row-text"><strong>' + enToFaDigits(count) + '</strong> ' + label + '</span>' +
        (meta ? '<span class="bp-alert-row-meta">' + meta + '</span>' : '') +
        '<span class="bp-alert-row-chev" aria-hidden="true"></span>' +
      '</a>';
    }

    var bits = [];
    if (att.count > 0) bits.push(row('#', att.count, 'مشتری نیازمند پیگیری', money(att.totalBalance), ' data-attention="1"'));
    if (overdueChecks.length > 0) bits.push(row('#/checks?filter=overdue', overdueChecks.length, 'چک سررسیدگذشته'));
    if (dueSoonChecks.length > 0) bits.push(row('#/checks?filter=dueSoon', dueSoonChecks.length, 'چک نزدیک سررسید'));
    if (supBounced > 0) bits.push(row('#/checks?side=supplier&filter=bounced', supBounced, 'چک برگشتیِ پرداختی به تامین‌کننده'));
    if (supOverdue > 0) bits.push(row('#/checks?side=supplier&filter=overdue', supOverdue, 'چک پرداختی سررسیدگذشته'));
    if (supDueSoon > 0) bits.push(row('#/checks?side=supplier&filter=dueSoon', supDueSoon, 'چک پرداختی نزدیک سررسید'));
    if (followups) bits.push(row('#/watches?filter=followup', followups, 'پیگیری‌های باز'));
    if (lowStock) bits.push(row('#/inventory', lowStock, 'کالای کم‌موجودی'));

    return '<div class="bp-dashboard-alert" role="status">' +
      '<div class="bp-dashboard-alert-head">' +
        '<span class="bp-dashboard-alert-dot" aria-hidden="true"></span>' +
        '<span class="bp-dashboard-alert-label">نیازمند رسیدگی</span>' +
      '</div>' +
      '<div class="bp-dashboard-alert-items">' + bits.join('') + '</div>' +
    '</div>';
  }

  function openAttentionSheet(ctx) {
    var att = { count: 0, rows: [] };
    try {
      if (ctx && typeof ctx.receivableAttention === 'function') {
        var rawAtt=ctx.receivableAttention();
        var visibleRows=(rawAtt.rows||[]).filter(function(r){return dashboardVisibleCustomerById(r.customerId);});
        att={count:visibleRows.length,totalBalance:visibleRows.reduce(function(sum,r){return sum+(Number(r.balance)||0);},0),rows:visibleRows};
      }
    } catch (e) {}
    if (!att.rows.length) return;

    var rowsHtml = att.rows.map(function (r) {
      var line = receivableAttentionDesc(r);   // one wording shared with Customer Detail / Quick View
      if (r.legacyBalance > 0) line += ' · بدهی قدیمی جدا: ' + money(r.legacyBalance);
      return '<button type="button" class="bp-attention-row" data-attention-cid="' + esc(r.customerId) + '">' +
        '<span class="bp-attention-row-name">' + esc(r.name) + '</span>' +
        '<span class="bp-attention-row-meta">' + money(r.balance) + ' · ' + line + '</span>' +
      '</button>';
    }).join('');

    openSheet(
      '<h3>مشتریان نیازمند پیگیری</h3>' +
      '<div class="empty" style="padding:0 0 10px;text-align:right;font-size:.78rem;">' +
        enToFaDigits(att.count) + ' مشتری با مانده حداقل ۱۰ میلیون تومان و نیازمند بررسی پرداخت' +
      '</div>' +
      '<div class="bp-attention-list">' + rowsHtml + '</div>'
    );

    var root = document.getElementById('modalRoot');
    if (!root) return;
    root.querySelectorAll('[data-attention-cid]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cid = btn.getAttribute('data-attention-cid');
        try {
          if (typeof closeModal === 'function') closeModal();
        } catch (e) {}
        setTimeout(function () {
          if (typeof openCustomerQuickView === 'function') {
            openCustomerQuickView(cid);
          }
        }, 330);
      });
    });
  }

  function bindAttentionLink(root, ctx) {
    var attLink = root.querySelector('[data-attention]');
    if (!attLink) return;
    attLink.addEventListener('click', function (e) {
      e.preventDefault();
      if (typeof openAttentionSheet === 'function') openAttentionSheet(ctx);
    });
  }

  function todaySnapshotHtml(ctx) {
    var now = new Date();
    var sales = 0, invoices = 0, received = 0, visits = 0;
    try {
      var invs = data.invoices || [];
      invs.forEach(function (i) { if (typeof isSameDay === 'function' && isSameDay(i.date, now)) { sales += Number(i.total) || 0; invoices++; } });
      (data.payments || []).forEach(function (p) { if (typeof isSameDay === 'function' && isSameDay(p.date, now) && ['cash','card','transfer'].indexOf(p.method) !== -1) received += Number(p.amount) || 0; });
      (data.customers || []).forEach(function (c) { (c.visits || []).forEach(function (v) { if (typeof isSameDay === 'function' && isSameDay(v.date, now)) visits++; }); });
    } catch (e) {}
    return '<div class="dashboard-block bp-dashboard-snapshot"><div class="dashboard-block-head"><div class="dash-section-label"><span class="dash-section-ico" aria-hidden="true">' + dashboardIcon('summary',20) + '</span><span>خلاصه امروز</span></div></div>' +
      '<div class="bp-dashboard-snapshot-grid">' +
      '<div class="bp-dashboard-snapshot-item"><span>فروش امروز</span><strong>' + toman(sales, true) + '</strong><small>' + enToFaDigits(invoices) + ' فاکتور · تومان</small></div>' +
      '<div class="bp-dashboard-snapshot-item"><span>ویزیت</span><strong>' + enToFaDigits(visits) + '</strong><small>امروز</small></div>' +
      '<div class="bp-dashboard-snapshot-item"><span>دریافت</span><strong>' + toman(received, true) + '</strong><small>تومان</small></div>' +
      '</div></div>';
  }


  function recentInvoicesHtml(ctx) {
    const invs = (data.invoices || []).filter(function(inv){return dashboardVisibleCustomerById(inv && inv.customerId);}).slice().sort(function (a, b) {
      return (b.date || '').localeCompare(a.date || '') || String(b.number || '').localeCompare(String(a.number || ''));
    }).slice(0, 5);
    if (!invs.length) return '';
    const rows = invs.map(function (inv) {
      const cust = ctx && typeof ctx.customerById === 'function'
        ? ctx.customerById(inv.customerId)
        : (data.customers || []).find(function (c) { return c.id === inv.customerId; });
      return '<a class="ledger-row" href="#/invoice?id=' + encodeURIComponent(inv.id) + '"><span class="name">فاکتور #' + esc(String(inv.number || '')) + '<span class="sub">' + esc(cust ? cust.name : '—') + ' — ' + faDate(inv.date) + '</span></span><span class="filler"></span><span class="amount">' + money(inv.total) + '</span></a>';
    }).join('');
    /* Inner section only — parent .dash-activity-group provides the surface */
    return '<div class="dash-activity-section">' + dashSectionHead(dashboardIcon('invoiceSection',20), 'آخرین فاکتورها', '#/invoices', 'همه ←') + '<div class="dash-activity">' + rows + '</div></div>';
  }

  function recentVisitsHtml() {
    const items = [];
    (data.customers || []).forEach(function (c) {
      if(!dashboardVisibleCustomerById(c.id)) return;
      (c.visits || []).forEach(function (v) { items.push({ customerId: c.id, name: c.name, date: v.date, time: v.time, result: v.result }); });
    });
    items.sort(function (a, b) { return (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || ''); });
    const top = items.slice(0, 5);
    if (!top.length) return '';
    const rows = top.map(function (v) {
      return '<a class="ledger-row" href="#/customer?id=' + encodeURIComponent(v.customerId) + '"><span class="name">' + esc(v.name) + '<span class="sub">' + faDate(v.date) + (v.time ? ' ' + esc(v.time) : '') + (v.result ? ' — ' + esc(v.result) : '') + '</span></span><span class="filler"></span><span class="amount">ویزیت</span></a>';
    }).join('');
    /* Inner section only — parent .dash-activity-group provides the surface */
    return '<div class="dash-activity-section">' + dashSectionHead(dashboardIcon('visitSection',20), 'آخرین ویزیت‌ها', '#/visits', 'همه ←') + '<div class="dash-activity">' + rows + '</div></div>';
  }

  function targetHtml(metrics) {
    const target = typeof getMonthlySalesTarget === 'function' ? getMonthlySalesTarget() : 0;
    const sales = Number(metrics.mtdSales) || 0;
    const rawPct = target > 0 ? Math.round((sales / target) * 100) : 0;
    const pct = Math.min(100, Math.max(0, rawPct));
    const capped = pct;
    const done = target > 0 && sales >= target;

    /* فقط دکمهٔ آیکون قابل کلیک است؛ بقیهٔ نوار صرفاً نمایشی است. */
    function targetTitleHtml() {
      return '<div class="bp-target-strip-title">' +
        '<button type="button" class="bp-target-strip-settings-btn" data-monthly-target aria-label="تنظیم هدف فروش این ماه">' +
          dashboardIcon('target',20) +
        '</button>' +
        '<strong>هدف فروش این ماه</strong>' +
      '</div>';
    }

    if (!(target > 0)) {
      return '<div class="bp-target-strip is-empty">' +
        '<div class="bp-target-strip-head">' +
          targetTitleHtml() +
          '<button type="button" class="bp-target-strip-settings" data-monthly-target>تنظیم ›</button>' +
        '</div>' +
        '<div class="bp-target-strip-empty-text">هنوز هدفی برای این ماه تعیین نشده</div>' +
      '</div>';
    }

    let status = { cls: 'ontrack', icon: '✓', text: 'روی برنامه' };
    let daysLeft = 0;
    let requiredDaily = 0;
    if (!done) {
      const monthLen = (metrics.jy && metrics.jm && typeof jalaliMonthLength === 'function')
        ? jalaliMonthLength(metrics.jy, metrics.jm) : null;
      if (monthLen) {
        daysLeft = Math.max(0, monthLen - (metrics.jd || 0));
        const expectedFraction = Math.min(1, (metrics.jd || 0) / monthLen);
        const expectedSales = target * expectedFraction;
        if (sales >= expectedSales * 1.05) status = { cls: 'ahead', icon: '↑', text: 'جلوتر از برنامه' };
        else if (sales <= expectedSales * 0.95) status = { cls: 'behind', icon: '⚠', text: 'عقب‌تر از برنامه' };
        requiredDaily = daysLeft > 0 ? Math.round(Math.max(0, target - sales) / daysLeft) : 0;
      }
    }

    const progressClass = pct > 0 ? ' has-progress' : '';

    /* Progress capsule — a glass capsule with a green liquid that fills from the right (RTL).
       Presentation only: the value comes from the same `pct` as before; the fill is capped at 100%. */
    function capsuleHtml(p) {
      var fill = Math.max(0, Math.min(100, p));
      return '<div class="bp-target-capsule" role="progressbar" aria-label="پیشرفت فروش ماه ' + enToFaDigits(String(p)) + ' درصد" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(fill) + '">' +
        '<span class="bp-cap-liquid" style="--fill:' + fill + '%">' +
          '<svg class="bp-cap-wave" viewBox="0 0 240 20" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="M0 10 Q30 2 60 10 T120 10 T180 10 T240 10 V20 H0 Z"/></svg>' +
          '<i class="bp-cap-bubble b1"></i><i class="bp-cap-bubble b2"></i><i class="bp-cap-bubble b3"></i>' +
        '</span>' +
      '</div>' +
      '';
    }

    return '<div class="bp-target-strip ' + (done ? 'is-done' : 'is-' + status.cls) + progressClass + '">' +
      '<div class="bp-target-strip-head">' +
        targetTitleHtml() +
        '<span class="bp-target-strip-status">' + (done ? '✓ رسید' : status.icon + ' ' + status.text) + '</span>' +
      '</div>' +
      '<div class="bp-target-strip-body">' +
        '<div class="bp-target-meta">' +
          '<span class="bp-target-meta-sales"><strong class="bp-target-strip-current">' + toman(sales, true, target) + '</strong><span class="bp-target-strip-target"> از ' + toman(target, true) + '</span> <small class="num-unit">تومان</small></span>' +
          '<span class="bp-target-meta-pct"><strong>' + enToFaDigits(String(pct)) + '</strong><em>٪</em></span>' +
          (done ? '<span class="bp-target-strip-congrats">آفرین!</span>' : '<span class="bp-target-meta-need">نیاز روزانه <strong>' + toman(requiredDaily, true) + '</strong> <span class="num-unit">ت</span></span>') +
        '</div>' +
        '<div class="bp-target-capsule-row">' + capsuleHtml(pct) + '</div>' +
        '<div class="bp-target-foot">' +
          (!done && daysLeft > 0 ? '<span class="bp-target-strip-days">' + enToFaDigits(String(daysLeft)) + ' روز مانده</span>' : '') +
        '</div>' +
      '</div>' +
    '</div>';
  }

  function bindMonthlyTarget(root, refresh) {
    const targetBtns = root.querySelectorAll('[data-monthly-target]');
    if (!targetBtns.length) return;
    targetBtns.forEach(function (btn) { btn.addEventListener('click', onMonthlyTargetClick); });
    function onMonthlyTargetClick(e) {
      e.preventDefault(); e.stopPropagation();
      const current = typeof getMonthlySalesTarget === 'function' ? getMonthlySalesTarget() : 0;
      openSheet(
        '<div class="sheet-title">هدف فروش این ماه</div>' +
        '<div class="field"><label>مبلغ هدف (تومان)</label>' +
        '<input id="monthly-target-input" type="text" inputmode="decimal" autocomplete="off" value="' + (current ? formatAmountForInput(current) : '') + '">' +
        '</div>' +
        '<div style="display:flex;gap:8px;margin-top:12px;justify-content:flex-end">' +
        '<button type="button" class="btn" id="monthly-target-cancel">انصراف</button>' +
        '<button type="button" class="btn primary" id="monthly-target-save">ذخیره</button>' +
        '</div>'
      );
      const input = document.getElementById('monthly-target-input');
      if(input && typeof reformatAmountInputEl === 'function') reformatAmountInputEl(input);
      if(input) input.focus();
      const save = document.getElementById('monthly-target-save');
      const cancel = document.getElementById('monthly-target-cancel');
      if(cancel) cancel.addEventListener('click', closeModal);
      if(save) save.addEventListener('click', function(){
        const raw = input ? input.value : '';
        const normalized = normalizeDigits(raw).replace(/[,_\s٬]/g, '');
        const value = Number(normalized);
        if (!(value > 0)) { if (typeof showToast === 'function') showToast('هدف باید بیشتر از صفر باشد'); return; }
        if (typeof setMonthlySalesTarget === 'function') setMonthlySalesTarget(value);
        closeModal();
        refresh();
      });
    }
  }

  function formatAmountForInput(value){
    if (value === null || value === undefined || String(value).trim() === '' || !isFinite(Number(value))) return '';
    return toman(value);
  }

  async function renderInto(root, isStale, ctx) {
    dashboardCustomerVisibilityCache = Object.create(null);
    // Lifecycle reconcile before painting Watch summary (additive; fail-open)
    if (typeof reconcileWatchLifecycle === 'function') {
      try { await reconcileWatchLifecycle(null, ctx); } catch (eRec) { console.warn('watch lifecycle reconcile failed', eRec); }
    }
    const metrics = typeof commandCenterMetrics === 'function' ? commandCenterMetrics(new Date(), ctx) : { mtdSales: globalTotals(ctx).monthSales, mtdProfit: 0, salesDeltaPct: null, profitDeltaPct: null };
    const g = globalTotals(ctx);
    const invVal = inventoryValue();
    if (typeof isStale === 'function' && isStale()) return;

    /* Semantic composition (presentation only):
         A. Today's Focus  — target + action queue (primary attention)
         B. Financial Health — profit / inventory / debt (one surface, stacked rows)
         C. Quick Actions — tools (de-emphasized)
         D. Recent Activity — invoices + visits (one activity surface)
         Data sources, helpers, IDs, and event bindings are unchanged. */
     const alertBar = dashboardAlertBar(ctx);
    const todaySnapshot = todaySnapshotHtml(ctx);
    const focusActions = todaysActionsHtml(ctx);
    const watchSummary = watchSummaryHtml(ctx);
    const namedOneOffConversions = namedOneOffConversionHtml();
    const activityInvoices = recentInvoicesHtml(ctx);
    const activityVisits = recentVisitsHtml();
    const activityBody = activityInvoices + activityVisits;
    const activityBlock = activityBody
      ? ('<div class="dashboard-block dash-activity-group">' +
          '<div class="dashboard-block-head"><div class="dash-section-label"><span class="dash-section-ico" aria-hidden="true">' + dashboardIcon('summary',20) + '</span><span>فعالیت اخیر</span></div></div>' +
          activityBody +
        '</div>')
      : '';

    root.innerHTML =
      '<div class="dashboard-shell">' +
      '<div class="dayline"><time>'+esc(document.getElementById('header-date')?.dataset?.fullText || new Intl.DateTimeFormat('fa-IR',{weekday:'long',day:'numeric',month:'long'}).format(new Date()))+'</time><span id="network-status" role="status">'+(navigator.onLine?'متصل':'آفلاین')+'</span></div>' +
      todaySnapshot +
      alertBar +
      namedOneOffConversions +
      commitmentsGroupHtml() +
      targetHtml(metrics) +

      /* A — Today's Focus */
      '<div class="dash-focus">' +
        '<div class="dash-focus-actions">' + focusActions + '</div>' +
      '</div>' +
      watchSummary +

      /* B — Financial Health (same metrics; stacked rows for mobile) */
      '<div class="dashboard-block dash-health">' +
        '<div class="dashboard-block-head"><div class="dash-section-label"><span class="dash-section-ico" aria-hidden="true">' + dashboardIcon('card',20) + '</span><span>وضعیت مالی</span></div></div>' +
        '<div class="dash-health-surface">' +
          '<div class="dash-health-row"><span class="dash-health-label">سود این ماه</span><span class="dash-health-value">' + money(metrics.mtdProfit) + '</span></div>' +
          '<div class="dash-health-row"><span class="dash-health-label">ارزش موجودی</span><span class="dash-health-value">' + money(invVal) + '</span></div>' +
          '<a class="dash-health-row dash-health-link" href="#/customers?filter=debt"><span class="dash-health-label">بدهی مشتریان</span><span class="dash-health-value debt">' + money(g.customerDebt) + '</span></a>' +
        '</div>' +
      '</div>' +

      /* C — Quick Actions (tools) */
      quickActionsHtml() +

      /* D — Recent Activity */
      activityBlock +
      '</div>';

     bindMonthlyTarget(root, function () { renderInto(root, isStale, ctx); });
    bindNamedOneOffDashboard(root);
    bindActionQueueToggle(root);
    // Viewport chrome must not live inside the page that the router translates.
    // A transform on #main otherwise becomes the containing block for position:fixed.
    var quickDock = root.querySelector('.dash-quick-actions-dock');
    if (quickDock && quickDock.parentNode !== document.body) document.body.appendChild(quickDock);
    bindQuickActions(document.body);
    bindAttentionLink(root, ctx);
    if (typeof PromiseUI !== 'undefined') PromiseUI.bindDashboard(root);
    if (typeof DeliveryUI !== 'undefined') DeliveryUI.bindDashboard(root);
    if (typeof VisitPlanUI !== 'undefined') VisitPlanUI.bindDashboard(root);
  }

  /* Dashboard sub-pages: #/dashboard?section=… Renderers are registered here as each
     section is moved out of the home screen. Unknown sections fall back to home. */
  var DASH_SECTION_TITLES = {};
  function sectionTitle(section) { return DASH_SECTION_TITLES[section] || ''; }

  /* Dashboard: two tappable cards (وعده‌های پرداخت / قول‌های تحویل) with the total open count.
     Tapping one opens the commitments page with that tab selected. Visit plans keep their own block. */
  function commitmentCountHtml(n) { return enToFaDigits(String(n)); }
  function commitmentCard(tab, label, n) {
    return '<a class="cm-card" href="#/dashboard?section=commitments&tab=' + tab + '">' +
      '<span class="cm-card-count">' + commitmentCountHtml(n) + '</span>' +
      '<span class="cm-card-label">' + label + '<span class="cm-card-chev" aria-hidden="true">›</span></span>' +
      '</a>';
  }
  function openPaymentCount() {
    return typeof PaymentPromises !== 'undefined' ? PaymentPromises.pendingList().filter(function(p){return dashboardVisibleCustomerById(p.customerId);}).length : 0;
  }
  function openDeliveryCount() {
    return typeof DeliveryPromises !== 'undefined' ? DeliveryPromises.pendingAll().filter(function(p){return dashboardVisibleCustomerById(p.customerId);}).length : 0;
  }
  function commitmentsGroupHtml() {
    var visit = typeof VisitPlanUI !== 'undefined' ? (VisitPlanUI.dashboardHtml() || '') : '';
    return '<div class="dashboard-block-head"><div class="dash-section-label"><span>تعهدات و پیگیری‌ها</span></div></div>' +
      '<section class="dash-commitments">' +
      '<div class="cm-cards">' +
        commitmentCard('payment', 'وعده‌های پرداخت', openPaymentCount()) +
        commitmentCard('delivery', 'قول‌های تحویل', openDeliveryCount()) +
      '</div>' +
      visit +
      '</section>';
  }

  function namedOneOffConversionHtml(){
    if(typeof namedOneOffConversionCandidates!=='function') return '';
    var candidates=namedOneOffConversionCandidates();
    if(!candidates.length) return '';
    var cards=candidates.map(function(row){
      var c=row.customer;
      return '<article class="named-oneoff-card">'+
        '<div class="named-oneoff-main"><strong>'+esc(c.name||'—')+'</strong><span>'+enToFaDigits(row.count)+' فاکتور معتبر ثبت‌شده</span></div>'+
        '<p>این شخص تاکنون '+enToFaDigits(row.count)+' فاکتور خرید داشته است. آیا می‌خواهی او را به مشتریان اضافه کنی؟</p>'+
        '<div class="named-oneoff-actions"><button type="button" data-oneoff-convert="'+esc(c.id)+'">تکمیل اطلاعات و تبدیل به مشتری</button><button type="button" class="secondary" data-oneoff-defer="'+esc(c.id)+'">فعلاً نه، بعداً یادآوری شود</button></div>'+
      '</article>';
    }).join('');
    return '<section class="dashboard-block named-oneoff-conversion"><div class="dashboard-block-head"><div class="dash-section-label"><span>پیشنهاد تبدیل به مشتری</span></div></div><div class="named-oneoff-list">'+cards+'</div></section>';
  }

  function bindNamedOneOffDashboard(root){
    if(!root || root.__namedOneOffBound) return;
    root.__namedOneOffBound=true;
    root.addEventListener('click',async function(e){
      var convert=e.target.closest('[data-oneoff-convert]');
      if(convert){ if(typeof openConvertOneOffCustomer==='function') openConvertOneOffCustomer(convert.getAttribute('data-oneoff-convert')); return; }
      var defer=e.target.closest('[data-oneoff-defer]');
      if(defer){
        var cid=defer.getAttribute('data-oneoff-defer');
        var customer=(data.customers||[]).find(function(c){return c && c.id===cid;});
        if(!customer || !customer.oneOffType || customer.oneOffType!=='named') return;
        var snapshot=JSON.parse(JSON.stringify(data));
        customer.conversionDeferredAtEventSeq=Math.max(0,Number(customer.conversionEventSeq)||0);
        try{await saveData(); if(typeof render==='function') render();}
        catch(err){restoreDataInPlace(snapshot);}
        return;
      }
      var migrate=e.target.closest('[data-oneoff-migrate]');
      if(migrate){
        var key=migrate.getAttribute('data-oneoff-migrate');
        var report=typeof getNamedOneOffMigrationReport==='function' ? getNamedOneOffMigrationReport() : null;
        var group=report && report.groups.find(function(g){return g.key===key;});
        if(!group || group.blockedReason) return;
        var targetSelect=Array.from(root.querySelectorAll('[data-oneoff-target]')).find(function(el){return el.getAttribute('data-oneoff-target')===key;});
        var targetChoice=targetSelect ? targetSelect.value : '';
        if(!targetChoice){ if(typeof showToast==='function') showToast('ابتدا حساب مقصد را انتخاب کنید'); return; }
        var targetLabel=targetChoice==='new' ? 'حساب مستقل جدید' : ((group.existingCustomers||[]).find(function(c){return 'existing:'+c.id===targetChoice;})||{}).name||'حساب انتخاب‌شده';
        var ok=await appConfirm('سوابق دارای نام دقیق «'+group.name+'» به «'+targetLabel+'» منتقل شوند؟ این عملیات فقط با تأیید شما انجام می‌شود.');
        if(!ok) return;
        var result=await migrateNamedOneOffBuyerGroup(key,targetChoice);
        if(result && result.ok){ if(typeof showToast==='function') showToast('سوابق به حساب مستقل منتقل شد'); if(typeof render==='function') render(); }
        else if(typeof appAlert==='function') appAlert((result && result.error) || 'مهاجرت انجام نشد');
      }
    });
  }

  /* Commitments page: #/dashboard?section=commitments[&tab=payment|delivery].
     Two segments switch between payment promises and delivery promises in place. */
  function renderCommitmentsPage(root, tab) {
    var active = tab === 'delivery' ? 'delivery' : 'payment';
    root.innerHTML = '<div class="dashboard-shell dash-push">' +
      '<div class="segmented-control cm-seg" id="cm-seg">' +
        '<button type="button" class="chip' + (active === 'payment' ? ' active' : '') + '" data-cm="payment">وعده‌های پرداخت</button>' +
        '<button type="button" class="chip' + (active === 'delivery' ? ' active' : '') + '" data-cm="delivery">قول‌های تحویل</button>' +
      '</div>' +
      '<div id="cm-body"></div>' +
      '</div>';

    function show(which) {
      var body = root.querySelector('#cm-body');
      if (!body) return;
      var isPay = which === 'payment';
      var html = isPay
        ? (typeof PromiseUI !== 'undefined' ? PromiseUI.allListHtml() : '')
        : (typeof DeliveryUI !== 'undefined' ? DeliveryUI.allListHtml() : '');
      var n = isPay ? openPaymentCount() : openDeliveryCount();
      body.innerHTML = n
        ? '<div class="lp-summary-row"><div class="lp-summary"><span class="lp-count">' + commitmentCountHtml(n) + ' مورد باز</span></div></div>' + html
        : '<div class="cm-empty">تعهدی وجود ندارد.</div>';
      if (isPay && typeof PromiseUI !== 'undefined') PromiseUI.bindDashboard(body);
      if (!isPay && typeof DeliveryUI !== 'undefined') DeliveryUI.bindDashboard(body);
      root.querySelectorAll('#cm-seg [data-cm]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-cm') === which);
      });
    }

    root.querySelectorAll('#cm-seg [data-cm]').forEach(function (b) {
      b.addEventListener('click', function () { show(b.getAttribute('data-cm')); });
    });
    show(active);
  }

  function mount(root, params) {
    if (!root) return function () {};
    const nav = document.getElementById('nav');
    if (nav) nav.style.display = 'none';
    var section = params && params.section ? String(params.section) : null;
    if (section === 'commitments') {
      if (typeof setHeaderTitle === 'function') setHeaderTitle('تعهدات و پیگیری‌ها', {});
      renderCommitmentsPage(root, params && params.tab ? String(params.tab) : 'payment');
      return function () {};
    }
    if (section && typeof setHeaderTitle === 'function' && sectionTitle(section)) setHeaderTitle(sectionTitle(section), {});
    let cancelled = false;
    let refreshToken = null;
    const isStale = function () { return cancelled; };
    function refreshDashboard() {
      var ctx = typeof createComputationContext === 'function'
        ? createComputationContext({ data: data })
        : null;
      renderInto(root, isStale, ctx).catch(function (e) { if (!cancelled) console.error('DashboardView refresh failed', e); });
    }
    refreshDashboard();
    if (typeof ViewHost !== 'undefined' && ViewHost.setRefresh) refreshToken = ViewHost.setRefresh(refreshDashboard);
    return function unmount() {
      cancelled = true;
      if (typeof ViewHost !== 'undefined' && ViewHost.clearRefresh) ViewHost.clearRefresh(refreshToken);
      refreshToken = null;
      if (global.__dashGlassCapsuleCleanup) {
        var cleanupQuickActions = global.__dashGlassCapsuleCleanup;
        global.__dashGlassCapsuleCleanup = null;
        cleanupQuickActions();
      }
      if (nav) nav.style.display = '';
      root.innerHTML = '';
    };
  }

  global.NamedOneOffMigrationUI = {
    renderForSearch: function(query){
      var q=typeof normalizeOneOffBuyerName==='function' ? normalizeOneOffBuyerName(query) : String(query||'').trim().toLowerCase();
      if(!q || typeof getNamedOneOffMigrationReport!=='function') return '';
      var report=getNamedOneOffMigrationReport();
      var groups=(report.groups||[]).filter(function(g){
        var name=typeof normalizeOneOffBuyerName==='function' ? normalizeOneOffBuyerName(g.name) : String(g.name||'').trim().toLowerCase();
        return name.indexOf(q)!==-1;
      });
      if(!groups.length) return '';
      var cards=groups.map(function(g){
        var reviewHint=g.invoices.length>1 ? '<p class="named-oneoff-migration-warning">همهٔ فاکتورهای دارای این نام دقیق به یک حساب منتقل می‌شوند؛ فقط در صورت تأیید تعلق آن‌ها به یک شخص ادامه دهید.</p>' : '';
        var allocated=(g.unlinkedPayments||0)+(g.unlinkedChecks||0);
        var allocatedHint=allocated ? '<span>'+enToFaDigits(g.unlinkedPayments||0)+' پرداخت و '+enToFaDigits(g.unlinkedChecks||0)+' چک بدون invoiceId با تخصیص مشخص</span>' : '';
        var options='<option value="">انتخاب حساب مقصد…</option>'+(g.existingCustomers||[]).map(function(c){return '<option value="existing:'+esc(c.id)+'">حساب موجود: '+esc(c.name)+' · مانده '+toman(c.balance)+' ت'+(c.phone?' · '+esc(c.phone):'')+'</option>';}).join('')+'<option value="new">ساخت حساب مستقل جدید</option>';
        var state=g.blockedReason ? '<p class="named-oneoff-migration-warning">'+esc(g.blockedReason)+'</p>' : '<div class="named-oneoff-migration-target"><select data-oneoff-target="'+esc(g.key)+'">'+options+'</select><button type="button" class="named-oneoff-migrate-btn" data-oneoff-migrate="'+esc(g.key)+'">تأیید و انتقال</button></div>';
        return '<article class="named-oneoff-migration-row"><div><strong>'+esc(g.name)+'</strong><span>'+enToFaDigits(g.invoices.length)+' فاکتور · '+enToFaDigits(g.linkedPayments)+' پرداخت متصل · '+enToFaDigits(g.linkedChecks)+' چک متصل</span>'+allocatedHint+reviewHint+'</div>'+state+'</article>';
      }).join('');
      return '<section class="dashboard-block named-oneoff-migration"><div class="dashboard-block-head"><div class="named-oneoff-migration-heading"><span class="named-oneoff-migration-tab">سوابق قدیمی</span><span class="named-oneoff-migration-caption">منطبق با نام جست‌وجوشده</span></div></div><div class="named-oneoff-migration-list">'+cards+'</div></section>';
    },
    bind: bindNamedOneOffDashboard
  };
  global.DashboardView = { mount: mount, unmount: function () {} };
})(typeof window !== 'undefined' ? window : this);