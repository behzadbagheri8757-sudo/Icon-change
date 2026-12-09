/* BAGHERI V2 live test routing — read-only, no legacy data mutation. */
(function (global) {
  'use strict';
  function safeCall(fn, args) { try { return typeof fn === 'function' ? fn.apply(null, args || []) : null; } catch (e) { return null; } }
  function today() { return typeof global.todayISO === 'function' ? global.todayISO() : new Date().toISOString().slice(0,10); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  function digits(s) { return String(s).replace(/[0-9]/g, function(d){ return '۰۱۲۳۴۵۶۷۸۹'[Number(d)]; }); }
  function crmBridge() {
    return {
      productHistory: function(cid) { return safeCall(global.customerProductPurchaseHistory, [cid]) || []; },
      profit: function(cid) { return safeCall(global.customerProfit, [cid]); },
      fifoUnitCost: function(pid) { return safeCall(global.productFifoUnitCost, [pid]); },
      availableQty: function(pid) { return safeCall(global.fifoAvailableQty, [pid]); },
      visitCadence: function(cid) { return safeCall(global.visitCadence, [cid]); },
      visitOverdueDays: function(cid) { return safeCall(global.visitOverdueDays, [cid]); },
      behavior: function(cid) { return safeCall(global.customerBehavior, [cid]); }
    };
  }
  function run() {
    // `data` is a top-level lexical binding in models.js, not window.data.
    var crmData = typeof data !== 'undefined' ? data : null;
    if (!crmData || !Array.isArray(crmData.customers) || !Array.isArray(crmData.invoices) || !Array.isArray(crmData.products))
      return { candidates: [], error: 'داده‌های CRM هنوز بارگذاری نشده‌اند.' };
    if (!global.BagheriIntelligenceV2Pipeline || !global.BagheriIntelligenceV2Candidates)
      return { candidates: [], error: 'ماژول‌های کامل V2 بارگذاری نشده‌اند.' };
    var customers = crmData.customers.filter(function(c){
      if (!c || c.active === false || c.oneOff) return false;
      return typeof global.isTrackedCustomer !== 'function' || global.isTrackedCustomer(c);
    });
    var result = global.BagheriIntelligenceV2Pipeline.run({
      customers: customers,
      invoices: crmData.invoices,
      products: crmData.products,
      today: today(),
      crm: crmBridge(),
      includeCrossSell: false
    });
    result = result || { candidates: [] };
    result.candidates = (result.candidates || []).map(function(x){
      var customer = customers.find(function(c){ return String(c.id) === String(x.customerId); });
      var product = crmData.products.find(function(p){ return p && String(p.id) === String(x.recommendedProductId || x.productId); });
      x.customerName = customer ? customer.name : '—';
      x.recommendedProductName = product ? product.name : (x.productKey || '—');
      return x;
    });
    result.customerCount = customers.length;
    result.generatedAt = today();
    return result;
  }
  function label(c) {
    var m = { V2_OVERDUE:'تأخیر خرید', V2_BASKET_DROP:'توقف یا افت خرید', V2_DECLINE_FREQ:'کاهش دفعات خرید', V2_DECLINE_QTY:'کاهش مقدار خرید', V2_LOW_FREQ_CHECK:'بررسی کم‌فرکانسی', V2_VALUE_CHECK:'بررسی افت ارزش', V2_REPURCHASE_DUE:'فرصت سفارش مجدد' };
    return m[c] || c || 'نیازمند بررسی';
  }
  function level(c) { return c.severity === 'high' || c.severity === 'critical' ? 'زیاد' : c.severity === 'medium' ? 'متوسط' : 'مشاهده‌ای'; }
  function explanation(c) {
    var e = c.explain || {}, a = [];
    if (e.purchases != null) a.push(digits(e.purchases) + ' نوبت خرید');
    if (e.sinceLastDays != null) a.push(digits(Math.round(e.sinceLastDays)) + ' روز از آخرین خرید');
    if (e.medianCycleDays != null) a.push('فاصله معمول ' + digits(Math.round(e.medianCycleDays)) + ' روز');
    if (e.causes && e.causes.length) a.push(e.causes.join('، '));
    return a.join(' · ');
  }
  global.BagheriV2LiveTest = Object.freeze({ run: run, label: label, level: level, explanation: explanation, digits: digits, esc: esc });

  // Replace only the Watch-list consumer. Legacy Watch code remains loaded and untouched.
  global.WatchesView = {
    mount: function(root) {
      if (!root) return function(){};
      var cancelled = false, refreshToken = null;
      var nav = document.getElementById('nav'); if (nav) nav.style.display = '';
      function paint() {
        if (cancelled) return;
        var result;
        try { result = run(); } catch(e) { result = { candidates: [], error: e && e.message || String(e) }; }
        var rows = result.candidates || [];
        var grouped = Object.create(null), order = [];
        rows.forEach(function(c){ var k=String(c.customerId); if(!grouped[k]){grouped[k]={name:c.customerName,items:[]};order.push(k);} grouped[k].items.push(c); });
        var body = order.map(function(k){
          var g=grouped[k];
          var items=g.items.map(function(c){
            var href='#/customer?id='+encodeURIComponent(c.customerId);
            var facts=explanation(c);
            return '<a class="watch-list-row tx-row" href="'+href+'"><div class="watch-list-main"><div class="watch-list-title tx-row-title">'+esc(c.recommendedProductName)+' · '+esc(label(c.category))+'</div><div class="watch-list-text">'+esc(facts || (c.explain && c.explain.causes || []).join('، '))+'</div></div><div class="watch-list-meta"><span class="watch-severity-badge watch-severity-'+esc(c.severity || 'low')+'">'+esc(level(c))+'</span></div></a>';
          }).join('');
          return '<section class="watch-customer-group"><div class="watch-customer-head"><span class="watch-customer-name">'+esc(g.name)+'</span><span class="watch-customer-count">'+digits(g.items.length)+' مورد</span></div><div class="watch-customer-items">'+items+'</div></section>';
        }).join('');
        root.innerHTML = '<div class="watch-page-head"><div><h2 class="section-title">پیشنهادهای Intelligence V2</h2><div class="watch-page-hint">حالت آزمایشی · خروجی مستقیم موتور V2 از داده‌های فعلی CRM · بدون ثبت یا تغییر داده</div></div></div>'+
          '<div class="lp-summary-row"><div class="lp-summary"><span class="lp-count">'+digits(rows.length)+' تصمیم</span><span class="lp-count">'+digits(order.length)+' مشتری</span><span class="lp-count">'+digits(result.customerCount || 0)+' مشتری بررسی‌شده</span></div></div>'+
          (result.error ? '<div class="empty watch-empty">'+esc(result.error)+'</div>' : '')+
          (rows.length ? body : '<div class="empty watch-empty">V2 در حال حاضر پیشنهادی تولید نکرده است.</div>')+
          '<div class="report-note" style="margin:16px 4px">این صفحه فقط خروجی آزمایشی V2 را نمایش می‌دهد. داده‌های Watch قبلی حذف یا غیرفعال نشده‌اند؛ این صفحه و خلاصه داشبورد از آن‌ها استفاده نمی‌کنند.</div>';
      }
      paint();
      if (global.ViewHost && global.ViewHost.setRefresh) refreshToken=global.ViewHost.setRefresh(paint);
      return function(){ cancelled=true; if(global.ViewHost && global.ViewHost.clearRefresh) global.ViewHost.clearRefresh(refreshToken); root.innerHTML=''; };
    },
    unmount: function(){}
  };
})(typeof window !== 'undefined' ? window : this);
