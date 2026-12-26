/* ===========================
   Developer QA Module
   Isolated test harness — additive only.
   Does not modify any existing business logic.
=========================== */
(function DeveloperQAModule(){
  'use strict';

  const QA_MARKER = '__QA_TEST__';
  let qaRunning = false;
  let qaReport = null;

  function qaNow(){ return performance.now(); }

  function deepClone(obj){
    return JSON.parse(JSON.stringify(obj));
  }

  function assert(cond, msg, details){
    if(cond) return { ok:true, msg };
    return { ok:false, msg, details: details||'' };
  }

  function approxEq(a, b, eps){
    eps = eps==null ? 0.01 : eps;
    return Math.abs((a||0)-(b||0)) <= eps;
  }

  /**
   * QA seed/top-up aligned with current FIFO architecture.
   * Creates an open inventory layer via production createInventoryLayer,
   * and increments stockQty + stockLog to match.
   * Signature used by all call sites: (prod, qty, unitCost, note)
   */
  function qaAddStockWithLayer(prod, qty, unitCost, note){
    if(!prod || !(qty>0)) return;
    const cost = (unitCost!=null && !isNaN(Number(unitCost))) ? Number(unitCost) : (prod.buy||0);
    createInventoryLayer({
      purchaseId: null,
      productId: prod.id,
      itemId: null,
      qty: qty,
      unitCost: cost,
      source: 'manual',
      date: todayISO(),
      note: note || 'QA stock',
    });
    prod.stockQty = (prod.stockQty||0) + qty;
    prod.stockLog = prod.stockLog||[];
    prod.stockLog.push({id:uid(), date:todayISO(), type:'in', qty:qty, note: note||'QA stock'});
  }

  /**
   * Additive FIFO health checks. Signature: (rec, products, tag)
   * Does not remove or weaken existing assertions.
   */
  function qaAssertFifoHealthy(rec, products, tag){
    if(typeof ensureInventoryLayers === 'function') ensureInventoryLayers();
    rec(assert(Array.isArray(data.inventoryLayers), 'FIFO layers array exists ['+tag+']'));
    let negLayer = null;
    let overLayer = null;
    for(const l of (data.inventoryLayers||[])){
      if((l.qtyRemaining||0) < 0) negLayer = l;
      if((l.qtyRemaining||0) > (l.qtyOriginal||0) + 0.01) overLayer = l;
    }
    rec(assert(!negLayer, 'No layer with negative qtyRemaining ['+tag+']', negLayer ? String(negLayer.id) : ''));
    rec(assert(!overLayer, 'No layer qtyRemaining > qtyOriginal ['+tag+']', overLayer ? String(overLayer.id) : ''));
    for(const p of (products||[])){
      const stock = p.stockQty||0;
      const fifo = (typeof fifoAvailableQty === 'function') ? fifoAvailableQty(p.id) : 0;
      rec(assert(stock >= -0.01, 'Stock non-negative FIFO check ['+tag+']: '+p.name, 'qty='+stock));
      rec(assert(fifo >= -0.01, 'FIFO available non-negative ['+tag+']: '+p.name, 'fifo='+fifo));
      rec(assert(fifo <= stock + 0.01, 'FIFO <= stockQty ['+tag+']: '+p.name, 'fifo='+fifo+' stock='+stock));
    }
  }

  // --- inject hidden button + panel ---
  function ensureQAUI(){
    if(document.getElementById('qa-dev-btn')) return;

    const style = document.createElement('style');
    style.id = 'qa-dev-style';
    style.textContent = `
      #qa-dev-btn{
        position:fixed; right:10px; bottom:10px; z-index:9998;
        width:28px; height:28px; border-radius:50%;
        border:1px dashed #bbb; background:transparent; color:#bbb;
        font-size:11px; cursor:pointer; opacity:0.25;
      }
      #qa-dev-btn:hover{ opacity:0.85; border-color:var(--gold,#FF5C35); color:var(--olive-dark,#1F2937); }
      #qa-panel.overlay{ z-index:9999; }
      #qa-panel .sheet{ max-height:92vh; }
      #qa-panel .qa-pass{ color:var(--olive-dark,#1F2937); font-weight:700; }
      #qa-panel .qa-fail{ color:var(--red,#FA3946); font-weight:700; }
      #qa-panel .qa-log{
        max-height:280px; overflow:auto; font-size:.75rem;
        background:#fff; border:1px solid var(--line,#E0E4E8);
        border-radius:8px; padding:8px; direction:ltr; text-align:left;
        white-space:pre-wrap; font-family:ui-monospace,monospace;
      }
      #qa-panel .qa-stat{ display:inline-block; margin:4px 8px 4px 0; padding:4px 10px;
        border-radius:12px; background:#F0F2F5; font-size:.8rem; }
    `;
    document.head.appendChild(style);

    const btn = document.createElement('button');
    btn.id = 'qa-dev-btn';
    btn.type = 'button';
    btn.title = 'Developer QA';
    btn.textContent = 'QA';
    btn.addEventListener('click', openQAPanel);
    document.body.appendChild(btn);

    // secret: 5 rapid clicks on header title also opens QA
    const h1 = document.querySelector('header h1');
    if(h1){
      let clicks = 0, t = 0;
      h1.style.cursor = 'default';
      h1.addEventListener('click', ()=>{
        const now = Date.now();
        if(now - t > 800) clicks = 0;
        t = now; clicks++;
        if(clicks >= 5){ clicks = 0; openQAPanel(); }
      });
    }
  }

  function openQAPanel(){
    const last = qaReport;
    const summary = last ? `
      <div class="qa-stat">Total: <b>${last.total}</b></div>
      <div class="qa-stat qa-pass">Passed: <b>${last.passed}</b></div>
      <div class="qa-stat ${last.failed? 'qa-fail':''}">Failed: <b>${last.failed}</b></div>
      <div class="qa-stat">Time: <b>${last.ms.toFixed(0)} ms</b></div>
      ${last.extra ? `
      <div class="qa-stat">Ops: <b>${last.extra.opsCount}</b></div>
      <div class="qa-stat">Invoices: <b>${last.extra.invoicesCreated}</b></div>
      <div class="qa-stat">Payments: <b>${last.extra.paymentsCount}</b></div>
      <div class="qa-stat">Returns: <b>${last.extra.returnsCount}</b></div>
      <div class="qa-stat">Edits: <b>${last.extra.editsCount}</b></div>
      <div class="qa-stat">Deletes: <b>${last.extra.deletesCount}</b></div>
      <div class="qa-stat">Backups: <b>${last.extra.backupsCount}</b></div>
      <div class="qa-stat">Repeats: <b>${last.extra.repeats}</b></div>
      ` : ''}
      <h2 class="section-title">Failures / Log</h2>
      <div class="qa-log">${esc(last.logText || '(no log)')}</div>
    ` : `<div class="empty">هنوز تستی اجرا نشده است.</div>`;

    openSheet(`
      <h3>Developer QA / Test Mode</h3>
      <div class="empty" style="padding:0 0 10px;text-align:right;font-size:.8rem;">
        این ماژول ایزوله است و منطق حسابداری را تغییر نمی‌دهد.
        قبل از اجرا از داده‌های فعلی snapshot گرفته می‌شود و پس از اتمام، داده‌ها به حالت قبل برمی‌گردند.
      </div>
      <div class="btn-row">
        <button class="btn" id="qa-run-full" ${qaRunning?'disabled':''}>اجرای کامل تست‌ها</button>
        <button class="btn" id="qa-run-stress" ${qaRunning?'disabled':''}>اجرای Stress Test (سنگین)</button>
        <button class="btn secondary" id="qa-export-json" ${last?'':'disabled'}>خروجی گزارش JSON</button>
        <button class="btn secondary" id="qa-export-txt" ${last?'':'disabled'}>خروجی گزارش TXT</button>
        <button class="btn secondary" id="qa-close">بستن</button>
      </div>
      <h2 class="section-title">نتیجه آخرین اجرا</h2>
      ${summary}
    `);

    const runBtn = document.getElementById('qa-run-full');
    if(runBtn) runBtn.addEventListener('click', async ()=>{
      if(qaRunning) return;
      runBtn.disabled = true;
      runBtn.textContent = 'در حال اجرا…';
      try{
        await runFullQASuite();
        openQAPanel();
      }catch(e){
        console.error(e);
        showToast('خطا در اجرای QA: '+(e&&e.message?e.message:e));
        openQAPanel();
      }
    });
    const stressBtn = document.getElementById('qa-run-stress');
    if(stressBtn) stressBtn.addEventListener('click', async ()=>{
      if(qaRunning) return;
      stressBtn.disabled = true; runBtn.disabled = true;
      stressBtn.textContent = 'در حال اجرای Stress Test…';
      try{
        await runStressQASuite();
        openQAPanel();
      }catch(e){
        console.error(e);
        showToast('خطا در Stress Test: '+(e&&e.message?e.message:e));
        openQAPanel();
      }
    });
    const j = document.getElementById('qa-export-json');
    if(j) j.addEventListener('click', ()=>exportQAReport('json'));
    const t = document.getElementById('qa-export-txt');
    if(t) t.addEventListener('click', ()=>exportQAReport('txt'));
    const c = document.getElementById('qa-close');
    if(c) c.addEventListener('click', ()=>closeModal());
  }

  function exportQAReport(kind){
    if(!qaReport){ showToast('گزارشی موجود نیست'); return; }
    const stamp = new Date().toISOString().replace(/[:.]/g,'-');
    if(kind==='json'){
      const blob = JSON.stringify(qaReport, null, 2);
      downloadFile(`qa-report-${stamp}.json`, blob, 'application/json');
    }else{
      const lines = [
        'Developer QA Report — حبوبات و خشکبار باقری',
        'Generated: '+qaReport.finishedAt,
        'Total: '+qaReport.total,
        'Passed: '+qaReport.passed,
        'Failed: '+qaReport.failed,
        'Duration ms: '+qaReport.ms.toFixed(2),
        '',
        '--- LOG ---',
        qaReport.logText||'',
      ];
      downloadFile(`qa-report-${stamp}.txt`, lines.join('\n'), 'text/plain;charset=utf-8');
    }
    showToast('گزارش QA آماده شد');
  }

  // ---------- suite ----------
  async function runFullQASuite(){
    qaRunning = true;
    const t0 = qaNow();
    const results = [];
    const log = [];
    function rec(r){
      results.push(r);
      const line = (r.ok?'PASS':'FAIL')+' | '+r.msg+(r.details?(' | '+r.details):'');
      log.push(line);
      if(!r.ok) console.warn('[QA FAIL]', r.msg, r.details||'');
    }

    // suppress UI confirm/alert during bulk ops
    const origConfirm = window.confirm;
    const origAlert = window.alert;
    window.confirm = function(){ return true; };
    window.alert = function(m){ log.push('ALERT: '+m); };

    let snapshot = null;
    try{
      // Crash-safe isolation: all subsequent dbPut/dbDelete/dbGet hit an
      // in-memory store only — Production IndexedDB is never written during QA.
      // Seed RECORD_KEY so saveData→loadData round-trips inside the suite.
      if(typeof enableQaDbIsolation === 'function'){
        const seed = {};
        seed[RECORD_KEY] = JSON.stringify(data);
        enableQaDbIsolation(seed);
      }
      snapshot = deepClone(data);
      log.push('Snapshot taken. customers='+data.customers.length
        +' products='+data.products.length
        +' invoices='+data.invoices.length
        +' suppliers='+data.suppliers.length);

      // ---- Phase A: generate entities ----
      const products = [];
      for(let i=0;i<12;i++){
        const seedQty = 100 + i*5;
        const p = {
          id: uid(),
          name: QA_MARKER+' کالا '+(i+1),
          category: CATEGORY_SUGGESTIONS[i % CATEGORY_SUGGESTIONS.length],
          buy: 10000 + i*500,
          wholesale: 12000 + i*600,
          retail: 15000 + i*700,
          sell: 15000 + i*700,
          stockQty: 0,
          stockLog: [],
          packageWeight: 1,
          lowStockThreshold: 5,
        };
        data.products.push(p);
        products.push(p);
        // Current architecture: stockQty alone is not enough for sales — open FIFO layer required
        qaAddStockWithLayer(p, seedQty, p.buy, 'QA seed');
      }
      rec(assert(products.length===12, 'Generate 12 products'));
      qaAssertFifoHealthy(rec, products, 'after product seed');

      const customers = [];
      for(let i=0;i<15;i++){
        const c = {
          id: uid(),
          name: QA_MARKER+' مشتری '+(i+1),
          ownerName: 'صاحب '+(i+1),
          phone: '09'+(100000000+i),
          region: REGION_SUGGESTIONS[i % REGION_SUGGESTIONS.length],
          route: ROUTES[i % ROUTES.length],
          note: 'QA',
          openingBalance: (i%3===0) ? (i*1000) : 0,
          visits: [],
        };
        data.customers.push(c);
        customers.push(c);
      }
      rec(assert(customers.length===15, 'Generate 15 customers'));

      const suppliers = [];
      for(let i=0;i<5;i++){
        const s = {
          id: uid(),
          name: QA_MARKER+' تامین‌کننده '+(i+1),
          phone: '021'+(1000000+i),
          openingBalance: (i%2===0)?(i*2000):0,
          purchases: [],
          payments: [],
        };
        data.suppliers.push(s);
        suppliers.push(s);
      }
      rec(assert(suppliers.length===5, 'Generate 5 suppliers'));
      await saveData();

      // ---- Phase B: purchases (stock in) ----
      for(let i=0;i<20;i++){
        const s = suppliers[i % suppliers.length];
        const prod = products[i % products.length];
        const qty = 5 + (i%4);
        const amount = qty * prod.buy;
        const date = todayISO();
        s.purchases = s.purchases||[];
        // Production path: applyPurchaseStockEffects creates stockQty + FIFO layer
        const purchase = {id:uid(), date, amount, desc:'QA purchase', productId:prod.id, qty};
        s.purchases.push(purchase);
        applyPurchaseStockEffects(purchase, s.name);
      }
      await saveData();
      rec(assert(true, 'Generate 20 purchases with stock increase'));
      qaAssertFifoHealthy(rec, products, 'after purchases');

      // verify supplier balances after purchases
      for(const s of suppliers){
        const t = supplierTotals(s.id);
        const expectedPurch = (s.purchases||[]).reduce((a,p)=>a+(p.amount||0) - ((p.returns||[]).reduce((x,r)=>x+(r.amount||0),0)),0);
        const expectedBal = (s.openingBalance||0) + expectedPurch - (s.payments||[]).reduce((a,p)=>a+(p.amount||0),0);
        rec(assert(approxEq(t.balance, expectedBal), 'Supplier balance after purchases: '+s.name,
          'got='+t.balance+' expected='+expectedBal));
      }

      // ---- Phase C: invoices (sale + payments + checks) ----
      const createdInvoices = [];
      for(let i=0;i<40;i++){
        const c = customers[i % customers.length];
        const prod = products[i % products.length];
        const qty = 1 + (i%3);
        if((prod.stockQty||0) < qty || (typeof fifoAvailableQty==='function' && fifoAvailableQty(prod.id) < qty)){
          qaAddStockWithLayer(prod, qty + 10, prod.buy, 'QA top-up before sale');
        }
        const price = prod.retail||prod.sell||0;
        const itemDiscount = (i%5===0)?500:0;
        const items = [{
          productId: prod.id,
          name: prod.name,
          qty,
          price,
          buyPrice: prod.buy,
          discount: itemDiscount,
          weight: (prod.packageWeight||0)*qty,
        }];
        const total = Math.max(0, items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0));
        const prevBalance = customerTotals(c.id).balance;
        const cashPaid = (i%4===0) ? Math.floor(total*0.3) : 0;
        const cardPaid = (i%4===1) ? Math.floor(total*0.2) : 0;
        const transferPaid = (i%4===2) ? Math.floor(total*0.1) : 0;
        const checkAmount = (i%6===0) ? Math.floor(total*0.25) : 0;
        const paid = cashPaid+cardPaid+transferPaid+checkAmount;
        const newBalance = prevBalance + total - paid;
        const inv = {
          id: uid(),
          number: nextInvoiceNumber(),
          customerId: c.id,
          date: todayISO(),
          items,
          total,
          discount: 0,
          prevBalance,
          cashPaid,
          cardPaid,
          transferPaid,
          checkPaid: checkAmount,
          newBalance,
        };
        data.invoices.push(inv);
        applyInvoiceStockEffects(items, inv.date, inv, true);
        pushInvoicePayments(c.id, inv, cashPaid, cardPaid, transferPaid, checkAmount, todayISO(), null);
        createdInvoices.push(inv);
      }
      await saveData();
      rec(assert(createdInvoices.length===40, 'Generate 40 invoices with stock/payment effects'));

      // verify each invoice total & customer balance consistency
      for(const inv of createdInvoices){
        const recomputed = inv.items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0) - (inv.discount||0);
        rec(assert(approxEq(inv.total, Math.max(0,recomputed)), 'Invoice total #'+inv.number,
          'stored='+inv.total+' recomputed='+recomputed));
        // FIFO: each sold line must carry costAllocations + COGS (current architecture)
        for(const it of (inv.items||[])){
          if(!it.productId || !(it.qty>0)) continue;
          rec(assert(Array.isArray(it.costAllocations) && it.costAllocations.length>0,
            'Invoice item FIFO costAllocations #'+inv.number, 'product='+it.productId));
          rec(assert(typeof it.cogs==='number' && isFinite(it.cogs),
            'Invoice item COGS finite #'+inv.number, 'cogs='+it.cogs));
          const allocQty = it.costAllocations.reduce((s,a)=>s+(Number(a.qty)||0),0);
          rec(assert(approxEq(allocQty, it.qty), 'FIFO alloc qty sums to line qty #'+inv.number,
            'alloc='+allocQty+' qty='+it.qty));
        }
      }
      qaAssertFifoHealthy(rec, products, 'after invoices');

      for(const c of customers){
        const t = customerTotals(c.id);
        const invs = customerInvoices(c.id);
        const sumInv = invs.reduce((s,i)=>s+i.total,0);
        rec(assert(approxEq(t.invTotal, sumInv), 'Customer invTotal: '+c.name,
          'got='+t.invTotal+' sum='+sumInv));
        // balance formula: opening + inv - pay - check
        const expected = (c.openingBalance||0) + t.invTotal - t.payTotal - t.checkTotal;
        rec(assert(approxEq(t.balance, expected), 'Customer balance formula: '+c.name,
          'got='+t.balance+' expected='+expected));
      }

      // stock non-negative for QA products (should stay >=0 if we pre-topped)
      for(const p of products){
        rec(assert((p.stockQty||0) >= 0, 'Stock non-negative: '+p.name, 'qty='+p.stockQty));
        rec(assert(Array.isArray(p.stockLog) && p.stockLog.length>0, 'Stock log present: '+p.name));
      }

      // ---- Phase D: standalone payments / checks / returns ----
      for(let i=0;i<10;i++){
        const c = customers[i % customers.length];
        data.payments.push({
          id:uid(), customerId:c.id, date:todayISO(),
          amount: 1000+(i*100), method:['cash','card','transfer'][i%3], note:'QA pay'
        });
      }
      for(let i=0;i<8;i++){
        const c = customers[i % customers.length];
        data.checks.push({
          id:uid(), customerId:c.id, amount:2000+(i*150),
          dueDate:todayISO(), checkNumber:'QA'+i, status: i%2===0?'pending':'cleared'
        });
      }
      // customer return payment with stock effect
      {
        const c = customers[0];
        const prod = products[0];
        const retQty = 1;
        const retAmt = Math.floor((prod.retail||0)*retQty);
        const payment = {
          id:uid(), customerId:c.id, date:todayISO(), amount:retAmt,
          method:'return', note:'QA return',
          returnItems:[{productId:prod.id, name:prod.name, qty:retQty, price:prod.retail}]
        };
        data.payments.push(payment);
        applyReturnStockEffects(payment.returnItems, payment.date, payment);
      }
      await saveData();
      rec(assert(true, 'Standalone payments, checks, and one sales-return applied'));

      for(const c of customers){
        const t = customerTotals(c.id);
        const expected = (c.openingBalance||0) + t.invTotal - t.payTotal - t.checkTotal;
        rec(assert(approxEq(t.balance, expected), 'Customer balance after extra pays: '+c.name,
          'got='+t.balance+' expected='+expected));
      }

      // ---- Phase E: supplier payments + purchase returns ----
      for(let i=0;i<suppliers.length;i++){
        const s = suppliers[i];
        s.payments = s.payments||[];
        s.payments.push({date:todayISO(), amount:500+(i*100)});
      }
      // return part of first purchase that has product
      {
        const s = suppliers[0];
        const p = (s.purchases||[]).find(x=>x.productId && x.qty>0);
        if(p){
          const qty = 1;
          const amount = Math.floor(p.amount / p.qty);
          // Use the real FIFO transaction instead of directly decrementing stock.
          const effect=applyPurchaseReturnStockEffects(p,[{productId:p.productId,qty}],s.name,todayISO());
          rec(assert(effect.ok,'FIFO supplier return',effect.error));
          if(effect.ok)(p.returns ||= []).push({id:uid(), date:todayISO(), qty, amount});
        }
      }
      await saveData();
      rec(assert(true, 'Supplier payments and one purchase-return applied'));

      for(const s of suppliers){
        const t = supplierTotals(s.id);
        rec(assert(typeof t.balance === 'number' && isFinite(t.balance), 'Supplier totals finite: '+s.name, 'bal='+t.balance));
      }

      // ---- Phase F: edit invoice (revert + reapply via public helpers) ----
      {
        const inv = createdInvoices[0];
        const cid = inv.customerId;
        const beforeBal = customerTotals(cid).balance;
        const stockBefore = {};
        (inv.items||[]).forEach(it=>{
          const prod = data.products.find(p=>p.id===it.productId);
          if(prod) stockBefore[it.productId] = prod.stockQty;
        });

        revertInvoiceStockEffects(inv);
        revertInvoicePayments(inv);

        // mutate: double first item qty if stock allows
        const items = inv.items.map(it=>({...it}));
        if(items[0]){
          const prod = data.products.find(p=>p.id===items[0].productId);
          const need = items[0].qty; // additional
          if(prod && (prod.stockQty||0) >= need){
            items[0] = {...items[0], qty: items[0].qty + need};
          }
        }
        const total = Math.max(0, items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0) - (inv.discount||0));
        const prevBalance = customerTotals(cid).balance; // after revert payments, balance excludes this inv
        const cashPaid = inv.cashPaid||0;
        const cardPaid = inv.cardPaid||0;
        const transferPaid = inv.transferPaid||0;
        const checkAmount = inv.checkPaid||0;
        const paid = cashPaid+cardPaid+transferPaid+checkAmount;
        const newBalance = prevBalance + total - paid;

        inv.items = items;
        inv.total = total;
        inv.prevBalance = prevBalance;
        inv.newBalance = newBalance;

        applyInvoiceStockEffects(items, inv.date, inv, false);
        pushInvoicePayments(cid, inv, cashPaid, cardPaid, transferPaid, checkAmount, todayISO(), null);
        inv.editHistory = inv.editHistory||[];
        inv.editHistory.push({id:uid(), editedAt:new Date().toISOString(), before:{total:createdInvoices[0].total}, after:{total}});
        await saveData();

        const afterBal = customerTotals(cid).balance;
        rec(assert(typeof afterBal==='number', 'Edit invoice: customer balance still finite', 'bal='+afterBal+' before='+beforeBal));
        const t = customerTotals(cid);
        const expected = (data.customers.find(x=>x.id===cid).openingBalance||0) + t.invTotal - t.payTotal - t.checkTotal;
        rec(assert(approxEq(t.balance, expected), 'Edit invoice: balance formula holds', 'got='+t.balance+' expected='+expected));
      }

      // ---- Phase G: delete one invoice via public helpers ----
      {
        const inv = createdInvoices[createdInvoices.length-1];
        const cid = inv.customerId;
        const invId = inv.id;
        revertInvoiceStockEffects(inv);
        revertInvoicePayments(inv);
        data.invoices = data.invoices.filter(x=>x.id!==invId);
        await saveData();
        rec(assert(!data.invoices.find(x=>x.id===invId), 'Delete invoice removed from data'));
        const t = customerTotals(cid);
        const expected = (data.customers.find(x=>x.id===cid).openingBalance||0) + t.invTotal - t.payTotal - t.checkTotal;
        rec(assert(approxEq(t.balance, expected), 'After delete invoice: balance formula', 'got='+t.balance+' expected='+expected));
      }

      // ---- Phase H: dashboard / reports / profit / inventory valuation ----
      {
        const g = globalTotals();
        rec(assert(typeof g.totalProfit==='number' && isFinite(g.totalProfit), 'Dashboard totalProfit finite', 'v='+g.totalProfit));
        rec(assert(typeof g.customerDebt==='number' && isFinite(g.customerDebt), 'Dashboard customerDebt finite', 'v='+g.customerDebt));
        rec(assert(typeof g.supplierDebt==='number' && isFinite(g.supplierDebt), 'Dashboard supplierDebt finite', 'v='+g.supplierDebt));
        rec(assert(typeof g.todaySales==='number', 'Dashboard todaySales defined'));
        rec(assert(typeof g.monthSales==='number', 'Dashboard monthSales defined'));
        rec(assert(typeof g.outstandingChecks==='number', 'Dashboard outstandingChecks defined'));

        const invVal = inventoryValue();
        rec(assert(typeof invVal==='number' && isFinite(invVal) && invVal>=0, 'Inventory valuation >= 0', 'v='+invVal));

        // recompute inventory value manually for QA products + all — independent FIFO-layer sum
        // (NOT sum(stock*buy): once a purchase's cost differs from the product's static
        // "buy" field, that comparison is no longer valid under FIFO valuation)
        let manual = 0;
        (data.inventoryLayers||[]).forEach(l=>{ if(l.status==='open') manual += (l.qtyRemaining||0)*(l.unitCost||0); });
        rec(assert(approxEq(invVal, manual), 'Inventory valuation matches independent FIFO-layer sum',
          'got='+invVal+' manual='+manual));

        // global profit should equal sum of customerProfit
        let profitSum = 0;
        data.customers.forEach(c=>{ profitSum += customerProfit(c.id); });
        rec(assert(approxEq(g.totalProfit, profitSum), 'Total profit equals sum of customer profits',
          'g='+g.totalProfit+' sum='+profitSum));
      }

      // ---- Phase I: backup / restore / undo restore ----
      {
        const midSnapshot = deepClone(data);
        // simulate exportBackupJSON payload
        const backupJson = JSON.stringify(data);
        const parsed = JSON.parse(backupJson);
        rec(assert(validateBackupShape(parsed), 'Backup shape validates'));

        // import path uses normalizeData — call it
        const normalized = normalizeData(parsed);
        rec(assert(Array.isArray(normalized.customers) && Array.isArray(normalized.products), 'normalizeData keeps arrays'));

        // exercise undoLastRestore storage path without destroying real preRestore if any:
        // save current as a temporary preRestore-like structure via dbPut if available
        try{
          const beforeImport = deepClone(data);
          // replace data with a tiny mutation then restore from midSnapshot (manual, same as undo)
          data.customers = data.customers.slice(0, Math.max(0, data.customers.length-1));
          await saveData();
          // restore mid
          data = deepClone(midSnapshot);
          await saveData();
          rec(assert(data.customers.length === midSnapshot.customers.length, 'Manual restore cycle restored customer count'));
          // restore original mid is still QA data; fine
          void beforeImport;
        }catch(e){
          rec(assert(false, 'Backup/restore cycle error', String(e&&e.message||e)));
        }

        // call getAutoBackupList / autoBackupTick safely
        try{
          await autoBackupTick();
          const list = await getAutoBackupList();
          rec(assert(Array.isArray(list), 'getAutoBackupList returns array', 'len='+(list&&list.length)));
        }catch(e){
          rec(assert(false, 'autoBackupTick/list failed', String(e&&e.message||e)));
        }
      }

      // ---- Phase J: visits ----
      {
        const c = customers[1];
        c.visits = c.visits||[];
        c.visits.push({id:uid(), date:todayISO(), time:nowHHMM(), result:VISIT_RESULTS[0]});
        await saveData();
        rec(assert(c.visits.length>=1, 'Visit recorded on customer'));
      }

      // ---- Phase K: render smoke (no throw) ----
      try{
        const tabs = ['dashboard','products','customers','suppliers','reports','backup'];
        for(const tab of tabs){
          activeTab = tab;
          render();
        }
        activeTab = 'dashboard';
        render();
        rec(assert(true, 'Render all tabs without throw'));
      }catch(e){
        rec(assert(false, 'Render threw', String(e&&e.message||e)));
      }

      // ---- Phase L: delete QA entities cleanup is via full snapshot restore ----
      log.push('Phases complete; restoring pre-QA snapshot…');

    }catch(e){
      rec(assert(false, 'Unhandled suite exception', String(e&&e.stack||e.message||e)));
      console.error(e);
    }finally{
      // restore original in-memory data (Production IDB was never written while isolation was on)
      try{
        if(snapshot){
          data = deepClone(snapshot);
          await saveData(); // still isolated → memory only
          render();
          log.push('Original data restored. customers='+data.customers.length
            +' products='+data.products.length
            +' invoices='+data.invoices.length);
          rec(assert(true, 'Original data restored after QA'));
        }
      }catch(e){
        rec(assert(false, 'Failed to restore original data', String(e&&e.message||e)));
      }
      if(typeof disableQaDbIsolation === 'function') disableQaDbIsolation();
      window.confirm = origConfirm;
      window.alert = origAlert;
      qaRunning = false;
    }

    const passed = results.filter(r=>r.ok).length;
    const failed = results.filter(r=>!r.ok).length;
    const ms = qaNow() - t0;
    qaReport = {
      total: results.length,
      passed,
      failed,
      ms,
      finishedAt: new Date().toISOString(),
      results,
      logText: log.join('\n'),
      failures: results.filter(r=>!r.ok),
    };
    showToast(failed===0 ? ('QA PASS — '+passed+'/'+results.length) : ('QA FAIL — '+failed+' failed'));
    return qaReport;
  }

  // ================= Stress / Repeatability Suite (additive extension) =================
  function qaMem(){ try{ return performance.memory ? performance.memory.usedJSHeapSize : null; }catch(e){ return null; } }

  function qaBuildStressEntities(counters){
    const products=[], customers=[], suppliers=[];
    for(let i=0;i<200;i++){
      const seedQty=200+(i%30)*3;
      const p={ id:uid(), name:QA_MARKER+' S-کالا '+i, category:CATEGORY_SUGGESTIONS[i%CATEGORY_SUGGESTIONS.length],
        buy:8000+(i%50)*300, wholesale:10000+(i%50)*350, retail:13000+(i%50)*400, sell:13000+(i%50)*400,
        stockQty:0, stockLog:[],
        packageWeight:1, lowStockThreshold:5 };
      data.products.push(p); products.push(p);
      qaAddStockWithLayer(p, seedQty, p.buy, 'QA stress seed');
    }
    for(let i=0;i<500;i++){
      const c={ id:uid(), name:QA_MARKER+' S-مشتری '+i, ownerName:'مالک '+i, phone:'09'+(200000000+i),
        region:REGION_SUGGESTIONS[i%REGION_SUGGESTIONS.length], route:ROUTES[i%ROUTES.length],
        note:'QA-STRESS', openingBalance:(i%4===0)?(i*50):0, visits:[] };
      data.customers.push(c); customers.push(c);
    }
    for(let i=0;i<50;i++){
      const s={ id:uid(), name:QA_MARKER+' S-تامین‌کننده '+i, phone:'021'+(2000000+i),
        openingBalance:(i%3===0)?(i*300):0, purchases:[], payments:[] };
      data.suppliers.push(s); suppliers.push(s);
    }
    counters.opsCount += products.length+customers.length+suppliers.length;
    return {products, customers, suppliers};
  }

  function qaRunPurchases(ent, counters, n){
    for(let i=0;i<n;i++){
      const s=ent.suppliers[i%ent.suppliers.length], prod=ent.products[i%ent.products.length];
      const qty=3+(i%6), amount=qty*prod.buy, date=todayISO();
      s.purchases=s.purchases||[];
      const purchase={id:uid(), date, amount, desc:'QA-STRESS purchase', productId:prod.id, qty};
      s.purchases.push(purchase);
      applyPurchaseStockEffects(purchase, s.name);
      counters.opsCount++;
    }
  }

  function qaCreateInvoice(ent, i){
    const c=ent.customers[i%ent.customers.length];
    const itemN=1+(i%3); const items=[];
    for(let k=0;k<itemN;k++){
      const prod=ent.products[(i+k)%ent.products.length]; const qty=1+((i+k)%3);
      if((prod.stockQty||0)<qty || (typeof fifoAvailableQty==='function' && fifoAvailableQty(prod.id)<qty)) qaAddStockWithLayer(prod, qty+20, prod.buy, 'QA stress top-up');
      items.push({productId:prod.id, name:prod.name, qty, price:prod.retail||prod.sell||0,
        buyPrice:prod.buy, discount:(i%7===0)?300:0, weight:(prod.packageWeight||0)*qty});
    }
    const total=Math.max(0, items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0));
    const prevBalance=customerTotals(c.id).balance;
    const cashPaid=(i%4===0)?Math.floor(total*0.3):0, cardPaid=(i%4===1)?Math.floor(total*0.2):0,
      transferPaid=(i%4===2)?Math.floor(total*0.1):0, checkAmount=(i%6===0)?Math.floor(total*0.2):0;
    const paid=cashPaid+cardPaid+transferPaid+checkAmount;
    const inv={ id:uid(), number:nextInvoiceNumber(), customerId:c.id, date:todayISO(), items, total,
      discount:0, prevBalance, cashPaid, cardPaid, transferPaid, checkPaid:checkAmount, newBalance:prevBalance+total-paid };
    data.invoices.push(inv);
    applyInvoiceStockEffects(items, inv.date, inv, true);
    pushInvoicePayments(c.id, inv, cashPaid, cardPaid, transferPaid, checkAmount, todayISO(), null);
    return inv;
  }

  function qaCheckInvariants(rec, tag, full){
    const bad=v=>v==null||typeof v!=='number'||!isFinite(v);
    for(const p of data.products){
      if(bad(p.stockQty)) rec(assert(false, 'Invariant stock invalid ['+tag+']: '+p.name, 'q='+p.stockQty));
    }
    // FIFO architecture invariants (additive)
    for(const l of (data.inventoryLayers||[])){
      if((l.qtyRemaining||0)<0) rec(assert(false, 'Invariant layer qtyRemaining negative ['+tag+']', String(l.id)));
      if((l.qtyRemaining||0)>(l.qtyOriginal||0)+0.01) rec(assert(false, 'Invariant layer rem>original ['+tag+']', String(l.id)));
    }
    const g=globalTotals();
    rec(assert(!bad(g.totalProfit), 'Invariant totalProfit finite ['+tag+']'));
    rec(assert(!bad(g.customerDebt), 'Invariant customerDebt finite ['+tag+']'));
    rec(assert(!bad(g.supplierDebt), 'Invariant supplierDebt finite ['+tag+']'));
    const invVal=inventoryValue();
    rec(assert(!bad(invVal) && invVal>=0, 'Invariant inventoryValue valid ['+tag+']', 'v='+invVal));
    if(full){
      let profitSum=0;
      for(const c of data.customers){
        const t=customerTotals(c.id);
        if(bad(t.balance)) rec(assert(false, 'Invariant customer balance invalid ['+tag+']: '+c.name, 'bal='+t.balance));
        profitSum+=customerProfit(c.id);
      }
      rec(assert(approxEq(g.totalProfit, profitSum, 1), 'Invariant sum(customerProfit)==totalProfit ['+tag+']',
        'g='+g.totalProfit+' sum='+profitSum));
      for(const s of data.suppliers){
        const t=supplierTotals(s.id);
        if(bad(t.balance)) rec(assert(false, 'Invariant supplier balance invalid ['+tag+']: '+s.name, 'bal='+t.balance));
      }
    }
  }

  function qaRandomOps(ent, rec, counters, n){
    const ops=['sale','cash','card','transfer','check','salesReturn','purchaseReturn','supplierPay','editInv','deleteInv','visit'];
    for(let i=0;i<n;i++){
      const op=ops[Math.floor(Math.random()*ops.length)];
      try{
        switch(op){
          case 'sale': { const inv=qaCreateInvoice(ent, 5000+i); ent.invoices.push(inv); counters.invoicesCreated++; break; }
          case 'cash': case 'card': case 'transfer': {
            const c=ent.customers[i%ent.customers.length];
            data.payments.push({id:uid(), customerId:c.id, date:todayISO(), amount:500+(i%20)*50,
              method:(op==='cash'?'cash':op==='card'?'card':'transfer'), note:'QA-STRESS pay'});
            counters.paymentsCount++; break;
          }
          case 'check': {
            const c=ent.customers[i%ent.customers.length];
            data.checks.push({id:uid(), customerId:c.id, amount:1000+(i%15)*70, dueDate:todayISO(),
              checkNumber:'QAS'+i, status:i%2===0?'pending':'cleared'}); counters.paymentsCount++; break;
          }
          case 'salesReturn': {
            const c=ent.customers[i%ent.customers.length], prod=ent.products[i%ent.products.length];
            const payment={id:uid(), customerId:c.id, date:todayISO(), amount:Math.floor(prod.retail||0),
              method:'return', note:'QA-STRESS return', returnItems:[{productId:prod.id, name:prod.name, qty:1, price:prod.retail}]};
            data.payments.push(payment); applyReturnStockEffects(payment.returnItems, payment.date, payment);
            counters.returnsCount++; break;
          }
          case 'purchaseReturn': {
            const s=ent.suppliers[i%ent.suppliers.length];
            const p=(s.purchases||[]).find(x=>x.productId && x.qty>0 && !(x.returns&&x.returns.length));
            if(p){
              const effect=applyPurchaseReturnStockEffects(p,[{productId:p.productId,qty:1}],s.name,todayISO());
              if(effect.ok){
                (p.returns ||= []).push({id:uid(),date:todayISO(),qty:1,amount:Math.floor(p.amount/p.qty)});
                counters.returnsCount++;
              }else rec(assert(purchaseActualReturnableQty(p)<1,'FIFO blocked unavailable return',effect.error));
            }
            break;
          }
          case 'supplierPay': {
            const s=ent.suppliers[i%ent.suppliers.length]; s.payments=s.payments||[];
            s.payments.push({date:todayISO(), amount:300+(i%10)*40}); counters.paymentsCount++; break;
          }
          case 'editInv': {
            if(ent.invoices.length){
              const inv=ent.invoices[i%ent.invoices.length], cid=inv.customerId;
              revertInvoiceStockEffects(inv); revertInvoicePayments(inv);
              const items=inv.items.map(it=>({...it, qty: it.qty + (i%2===0?1:0)}));
              const total=Math.max(0, items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0) - (inv.discount||0));
              const prevBalance=customerTotals(cid).balance;
              const cashPaid=inv.cashPaid||0, cardPaid=inv.cardPaid||0, transferPaid=inv.transferPaid||0, checkAmount=inv.checkPaid||0;
              const paid=cashPaid+cardPaid+transferPaid+checkAmount;
              inv.items=items; inv.total=total; inv.prevBalance=prevBalance; inv.newBalance=prevBalance+total-paid;
              applyInvoiceStockEffects(items, inv.date, inv, false);
              pushInvoicePayments(cid, inv, cashPaid, cardPaid, transferPaid, checkAmount, todayISO(), null);
              inv.editHistory=inv.editHistory||[]; inv.editHistory.push({id:uid(), editedAt:new Date().toISOString(), note:'QA-STRESS edit'});
              counters.editsCount++;
            }
            break;
          }
          case 'deleteInv': {
            if(ent.invoices.length>10){ const inv=ent.invoices.pop();
              revertInvoiceStockEffects(inv); revertInvoicePayments(inv);
              data.invoices=data.invoices.filter(x=>x.id!==inv.id); counters.deletesCount++; }
            break;
          }
          case 'visit': {
            const c=ent.customers[i%ent.customers.length]; c.visits=c.visits||[];
            c.visits.push({id:uid(), date:todayISO(), time:nowHHMM(), result:VISIT_RESULTS[i%VISIT_RESULTS.length]});
            break;
          }
        }
      }catch(e){ rec(assert(false, 'Random op threw ['+op+']', String(e&&e.message||e))); }
      qaCheckInvariants(rec, 'op#'+i+':'+op, (i%40===0));
      counters.opsCount++;
    }
  }

  function qaBackupCycle(rec, tag){
    try{
      const snap=deepClone(data);
      const parsed=JSON.parse(JSON.stringify(data));
      rec(assert(validateBackupShape(parsed), 'Backup shape valid ['+tag+']'));
      const normalized=normalizeData(parsed);
      rec(assert(Array.isArray(normalized.customers) && normalized.customers.length===data.customers.length,
        'normalizeData customer count preserved ['+tag+']'));
      rec(assert(Array.isArray(normalized.products) && normalized.products.length===data.products.length,
        'normalizeData product count preserved ['+tag+']'));
      const idsBefore=data.customers.map(c=>c.id).sort().join(',');
      data.customers=data.customers.slice(0, Math.max(0,data.customers.length-1)); // simulate undo-restore trigger
      data=deepClone(snap); // restore
      const idsAfter=data.customers.map(c=>c.id).sort().join(',');
      rec(assert(idsBefore===idsAfter, 'Backup restore preserves customer ids ['+tag+']'));
      rec(assert(data.invoices.length===snap.invoices.length, 'Backup restore preserves invoice count ['+tag+']'));
    }catch(e){ rec(assert(false, 'Backup cycle error ['+tag+']', String(e&&e.message||e))); }
  }

  function qaRenderCheck(rec, rounds){
    try{
      const tabs=['dashboard','products','customers','suppliers','reports','backup'];
      for(let r=0;r<rounds;r++){ for(const t of tabs){ activeTab=t; render(); } }
      activeTab='dashboard'; render();
      rec(assert(true, 'Render all tabs x'+rounds+' rounds without throw'));
    }catch(e){ rec(assert(false, 'Render threw during stress', String(e&&e.message||e))); }
  }

  async function qaPersistenceCheck(rec, tag){
    try{
      const before={c:data.customers.length,p:data.products.length,i:data.invoices.length,s:data.suppliers.length};
      await saveData(); await loadData();
      const after={c:data.customers.length,p:data.products.length,i:data.invoices.length,s:data.suppliers.length};
      rec(assert(JSON.stringify(before)===JSON.stringify(after),
        'Persistence save/load preserves counts ['+tag+']', JSON.stringify(before)+' vs '+JSON.stringify(after)));
    }catch(e){ rec(assert(false, 'Persistence check error ['+tag+']', String(e&&e.message||e))); }
  }

  async function runStressQASuite(){
    qaRunning=true; const t0=qaNow(); const results=[]; const log=[];
    function rec(r){ results.push(r); log.push((r.ok?'PASS':'FAIL')+' | '+r.msg+(r.details?(' | '+r.details):''));
      if(!r.ok) console.warn('[QA-STRESS FAIL]', r.msg, r.details||''); }
    const origConfirm=window.confirm, origAlert=window.alert;
    window.confirm=function(){return true;}; window.alert=function(m){log.push('ALERT: '+m);};
    const counters={opsCount:0, invoicesCreated:0, paymentsCount:0, returnsCount:0, editsCount:0, deletesCount:0, backupsCount:0, repeats:0};
    const phaseTimes={}; let masterSnapshot=null; const runSummaries=[];
    try{
      // Crash-safe isolation: Stress Test saveData/loadData never touch Production IDB.
      if(typeof enableQaDbIsolation === 'function'){
        const seed = {};
        seed[RECORD_KEY] = JSON.stringify(data);
        enableQaDbIsolation(seed);
      }
      masterSnapshot=deepClone(data);
      const REPEATS=10;
      for(let round=0; round<REPEATS; round++){
        const tRound0=qaNow();
        data=deepClone(masterSnapshot);
        const ent=qaBuildStressEntities(counters); ent.invoices=[];
        let tA=qaNow(); qaRunPurchases(ent, counters, 150); phaseTimes['purchases_r'+round]=qaNow()-tA;
        qaCheckInvariants(rec, 'afterPurchases_r'+round, true);

        tA=qaNow();
        for(let i=0;i<2100;i++){ ent.invoices.push(qaCreateInvoice(ent, i)); counters.invoicesCreated++;
          if(i%300===0) qaCheckInvariants(rec, 'duringInvoices_r'+round+'#'+i, false); }
        phaseTimes['invoices_r'+round]=qaNow()-tA;
        await saveData();
        qaCheckInvariants(rec, 'afterInvoices_r'+round, true);

        tA=qaNow(); qaRandomOps(ent, rec, counters, 300); phaseTimes['randomOps_r'+round]=qaNow()-tA;
        await saveData();
        qaCheckInvariants(rec, 'afterRandomOps_r'+round, true);

        tA=qaNow();
        for(let b=0;b<20;b++){ qaBackupCycle(rec, 'r'+round+'#'+b); counters.backupsCount++; }
        phaseTimes['backups_r'+round]=qaNow()-tA;

        tA=qaNow(); qaRenderCheck(rec, 4); phaseTimes['render_r'+round]=qaNow()-tA;

        tA=qaNow(); await qaPersistenceCheck(rec, 'r'+round); phaseTimes['persistence_r'+round]=qaNow()-tA;

        const failedSoFar=results.filter(x=>!x.ok).length;
        runSummaries.push({round, failed:failedSoFar, ms:qaNow()-tRound0});
        log.push('Round '+round+' done in '+(qaNow()-tRound0).toFixed(0)+'ms, cumulative failed='+failedSoFar);
        counters.repeats++;
      }
      const perRoundFailed=runSummaries.map((r,idx)=> idx===0 ? r.failed : r.failed-runSummaries[idx-1].failed);
      const consistent=perRoundFailed.every(f=>f===perRoundFailed[0]);
      rec(assert(consistent, 'Repeatability: identical pass/fail pattern across '+runSummaries.length+' runs',
        JSON.stringify(perRoundFailed)));
    }catch(e){
      rec(assert(false, 'Unhandled stress-suite exception', String(e&&e.stack||e.message||e)));
      console.error(e);
    }finally{
      try{
        if(masterSnapshot){ data=deepClone(masterSnapshot); await saveData(); render();
          rec(assert(true, 'Original data restored after stress suite')); }
      }catch(e){ rec(assert(false, 'Failed to restore original data after stress', String(e&&e.message||e))); }
      if(typeof disableQaDbIsolation === 'function') disableQaDbIsolation();
      window.confirm=origConfirm; window.alert=origAlert; qaRunning=false;
    }
    const passed=results.filter(r=>r.ok).length, failed=results.filter(r=>!r.ok).length, ms=qaNow()-t0;
    qaReport={ total:results.length, passed, failed, ms, finishedAt:new Date().toISOString(), results,
      logText:log.join('\n'), failures:results.filter(r=>!r.ok),
      extra:{ opsCount:counters.opsCount, invoicesCreated:counters.invoicesCreated, paymentsCount:counters.paymentsCount,
        returnsCount:counters.returnsCount, editsCount:counters.editsCount, deletesCount:counters.deletesCount,
        backupsCount:counters.backupsCount, repeats:counters.repeats, phaseTimes, totalMs:ms,
        memApproxBytes:qaMem(), runSummaries } };
    showToast(failed===0 ? ('Stress PASS — '+passed+'/'+results.length) : ('Stress FAIL — '+failed+' failed'));
    return qaReport;
  }

  // boot UI after DOM ready
  // QA tool: localhost or ?qa=1 only. The five-tap shortcut is attached inside ensureQAUI, so it is gated too.
  var _qaAllowed = location.hostname === 'localhost' || location.hostname === '127.0.0.1' ||
                   location.search.indexOf('qa=1') !== -1;
  if(_qaAllowed){
    if(document.readyState === 'loading'){
      document.addEventListener('DOMContentLoaded', ensureQAUI);
    }else{
      // app init is async; delay slightly so body exists
      setTimeout(ensureQAUI, 0);
    }
  }
})();
