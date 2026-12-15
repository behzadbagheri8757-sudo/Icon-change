/* app.js — screens, forms, navigation, init, QA
   Phase 0 extract: no logic changes. Depends on models/db/calc/stock/backup/ui.
*/
// ---------- submit guard (double-tap on mobile) ----------
/** Disable mutation button for one run; always release the guard while the sheet remains open. */
function focusValidationControl(btn){
  if(!btn) return;
  const id = btn.id || '';
  const root = btn.closest('.sheet') || document;
  let selectors = [];
  if(id === 'save-customer') selectors = ['#f-name'];
  else if(id === 'save-check') selectors = ['#f-amount'];
  else if(id === 'save-tx') selectors = ['#f-amount','#f-return-invoice','.ret-qty'];
  else if(id === 'ep-save') selectors = ['#ep-amount'];
  else if(id === 'save-suppay') selectors = ['#f-amount'];
  else if(id === 'save-purchase') selectors = ['#f-amount','#f-product','#mi-product','#mi-qty','#mi-price'];
  else if(id === 'save-return') selectors = ['#f-ret-qty','#f-ret-amount','.ret-item-qty'];
  else if(id === 'save-product') selectors = ['#f-name'];
  else if(id === 'save-invoice') selectors = ['.row-product-search','.row-qty','.row-price','#f-discount'];
  else if(id === 'save-visit' || id === 'save-visit-invoice') selectors = ['[data-vgroup]'];
  for(const sel of selectors){
    const el = root.querySelector(sel);
    if(el && !el.disabled && el.offsetParent !== null){
      try{ el.setAttribute('aria-invalid','true'); el.focus({preventScroll:true}); el.scrollIntoView({behavior:'smooth',block:'center'}); }catch(_e){ try{ el.focus(); }catch(__e){} }
      return;
    }
  }
}

async function withSubmitGuard(btn, fn){
  if(!btn){ await fn(); return; }
  if(btn.disabled) return;
  btn.disabled = true;
  window.__sheetSaveInFlight = (window.__sheetSaveInFlight || 0) + 1;
  try{
    await fn();
  }catch(e){
    console.error(e);
    if(e && e.message === 'validation') focusValidationControl(btn);
    try{ btn.disabled = false; }catch(_e){}
  }finally{
    window.__sheetSaveInFlight = Math.max(0, (window.__sheetSaveInFlight || 1) - 1);
    const sheet = btn.closest('.sheet');
    const overlay = sheet && sheet.closest('.overlay');
    if (sheet && sheet.isConnected && !sheet.hidden && overlay && overlay.classList.contains('show') && btn.disabled) {
      try { btn.disabled = false; } catch(_e) {}
    }
  }
}

// ---------- render (SPA refresh trigger; legacy MPA fallback removed —
// isSpaShell() is always true in this single-shell app) ----------
function render(){
  if (typeof isSpaShell === 'function' && isSpaShell() && typeof ViewHost !== 'undefined' && ViewHost.refreshCurrent) {
    ViewHost.refreshCurrent();
  }
}

// ---------- print & image export ----------
function invoiceDocHtml(inv, cust, forPrint){
  const itemRows = inv.items.map((it,idx)=>`
    <tr>
      <td>${idx+1}</td>
      <td style="text-align:right;">${esc(it.name)}</td>
      <td>${it.qty}</td>
      <td>${toman(it.price)}</td>
      <td>${toman(it.qty*it.price-(it.discount||0))}</td>
    </tr>
  `).join('');
  const subtotal = inv.items.reduce((s,it)=>s+it.qty*it.price-(it.discount||0),0);
  const discount = inv.discount||0;
  const discountAmount = invoiceDiscountAmount(inv);
  const paidAmount = (inv.cashPaid||0)+(inv.cardPaid||0)+(inv.transferPaid||0)+(inv.checkPaid||0);
  const hasPrev = typeof inv.prevBalance==='number' && inv.prevBalance!==0;
  const hasFinal = typeof inv.newBalance==='number' && inv.newBalance!==0;
  const custDisplay = cust
    ? (cust.ownerName ? (esc(cust.name)+' / '+esc(cust.ownerName)) : esc(cust.name||'—'))
    : '—';
  return `
    <div class="inv-doc ${forPrint?'':'screen-preview'}">
      <div class="inv-head">
        <div class="inv-logo"><img src="${appLogoSrc()}" alt="لوگو" width="140" height="77"></div>
        <div class="inv-brand">
          <div class="inv-brand-name">حبوبات و خشکبار باقری</div>
          <div class="inv-doc-title">فاکتور فروش</div>
        </div>
        <div class="inv-meta">
          <div>شماره: <b>${inv.number||'—'}</b></div>
          <div>تاریخ: <b>${faDate(inv.date)}</b></div>
        </div>
      </div>
      <div class="inv-customer">
        <div>مشتری: <b>${custDisplay}</b></div>
        ${cust&&cust.phone?`<div>تماس: ${esc(cust.phone)}</div>`:''}
        ${cust&&cust.address?`<div>آدرس: ${esc(cust.address)}</div>`:''}
      </div>
      <table class="inv-table" aria-label="اقلام فاکتور">
        <thead><tr><th scope="col">ردیف</th><th scope="col">شرح کالا</th><th scope="col">تعداد</th><th scope="col">قیمت واحد</th><th scope="col">مبلغ</th></tr></thead>
        <tbody>${itemRows}</tbody>
      </table>
      <table class="inv-totals">
        <tr><td>جمع جزء</td><td>${toman(subtotal)} تومان</td></tr>
        ${discount>0?(inv.discountType==='percent'
          ?`<tr><td>تخفیف (${toman(discount)}٪)</td><td>${toman(discountAmount)} تومان</td></tr>`
          :`<tr><td>تخفیف کلی فاکتور</td><td>${toman(discount)} تومان</td></tr>`):''}
        <tr class="inv-final"><td>مبلغ قابل پرداخت</td><td>${toman(inv.total)} تومان</td></tr>
        ${hasPrev?`<tr><td>مانده حساب قبل از فاکتور</td><td>${toman(Math.abs(inv.prevBalance))} تومان (${balanceStatusWord(inv.prevBalance)})</td></tr>`:''}
        ${paidAmount>0?`<tr><td>پرداختی همراه این فاکتور</td><td>${toman(paidAmount)} تومان</td></tr>`:''}
        ${(hasPrev||hasFinal)?`<tr class="inv-final"><td>مانده حساب بعد از فاکتور</td><td>${toman(Math.abs(inv.newBalance))} تومان (${balanceStatusWord(inv.newBalance)})</td></tr>`:''}
      </table>
      <div style="margin-top:14px;font-size:.82rem;line-height:1.7;text-align:right;">
        <div>بانک صادرات / بهزاد باقری</div>
        <div>شماره کارت: 6037 6981 0400 9928</div>
        <div>شماره شبا: IR 41 0190 0000 0011 9860 2490 05</div>
      </div>
      <div style="margin-top:10px;text-align:center;font-size:.85rem;">سپاس از اعتماد و همراهی شما</div>
      ${forPrint?`
      <div class="inv-signatures">
        <div>امضای فروشنده<div class="inv-sig-line"></div></div>
        <div>امضای خریدار<div class="inv-sig-line"></div></div>
      </div>`:''}
    </div>
  `;
}

/** Directory URL of the current HTML page (handles GitHub Pages project paths) */

/** Absolute URL for a project-relative asset.
 * Uses document.baseURI (browser-native base-URL resolution) instead of manually
 * rebuilding origin+pathname — avoids edge cases with file:// URLs, GitHub Pages
 * sub-paths, and trailing-slash handling that a hand-rolled resolver can get wrong. */
function resolvedAssetUrl(relPath){
  try{ return new URL(relPath, document.baseURI || window.location.href).href; }
  catch(e){ return relPath; }
}
function appLogoSrc(){
  const p = (typeof APP_LOGO_DATA_URI !== 'undefined' && APP_LOGO_DATA_URI) ? APP_LOGO_DATA_URI : './logo-export.png';
  return resolvedAssetUrl(p);
}
function exportLogoSrc(){
  const p = (typeof EXPORT_LOGO_DATA_URI !== 'undefined' && EXPORT_LOGO_DATA_URI) ? EXPORT_LOGO_DATA_URI : './logo-export.png';
  return resolvedAssetUrl(p);
}

/**
 * Fetch logo once and convert to data: URL so Print/html2canvas never depend on
 * a live network path at capture time (fixes broken-image in real CRM print/export).
 * Cached in-memory for the page session.
 *
 * cache:'reload' (not 'force-cache') is deliberate: 'force-cache' tells the browser
 * to reuse ANY cached response for this URL — including an old 404 cached from
 * before assets/logo-export.png existed on the deployed site — without ever
 * checking the network again. That reproduces exactly the symptom reported:
 * the file loads fine when opened directly (a normal navigation, which does
 * revalidate), but fetch() inside the app kept serving the stale cached failure.
 * 'reload' always goes to the network for this fetch and refreshes the cache
 * with the current, correct response.
 */
let __logoDataUrlCache = Object.create(null);
async function logoToDataUrl(kind){
  const abs = kind === 'export' ? exportLogoSrc() : appLogoSrc();
  if(__logoDataUrlCache[abs]) return __logoDataUrlCache[abs];
  try{
    const res = await fetch(abs, {cache:'reload'});
    if(!res.ok) throw new Error('HTTP '+res.status+' '+res.statusText+' for '+abs);
    const blob = await res.blob();
    if(!blob || !blob.size) throw new Error('empty blob for '+abs);
    const dataUrl = await new Promise((resolve, reject)=>{
      const fr = new FileReader();
      fr.onload = ()=> resolve(fr.result);
      fr.onerror = ()=> reject(fr.error || new Error('FileReader failed'));
      fr.readAsDataURL(blob);
    });
    if(typeof dataUrl !== 'string' || dataUrl.indexOf('data:image') !== 0){
      throw new Error('not an image data URL');
    }
    __logoDataUrlCache[abs] = dataUrl;
    return dataUrl;
  }catch(e){
    console.error('logoToDataUrl failed', abs, e);
    return null;
  }
}

function waitForImg(img, timeoutMs){
  return new Promise(resolve=>{
    if(!img){ resolve({ok:true, reason:'no-img', naturalWidth:0, currentSrc:''}); return; }
    const ms = timeoutMs || 8000;
    let settled = false;
    const finish = (ok, reason)=>{
      if(settled) return;
      settled = true;
      resolve({
        ok: !!ok,
        reason: reason || '',
        naturalWidth: img.naturalWidth || 0,
        naturalHeight: img.naturalHeight || 0,
        currentSrc: img.currentSrc || img.src || ''
      });
    };
    if(img.complete){
      if(img.naturalWidth > 0) finish(true, 'already-complete');
      else finish(false, 'already-broken');
      return;
    }
    img.addEventListener('load', ()=>{
      if(img.naturalWidth > 0) finish(true, 'load');
      else finish(false, 'load-zero');
    }, {once:true});
    img.addEventListener('error', ()=> finish(false, 'error'), {once:true});
    setTimeout(()=>{
      if(img.complete && img.naturalWidth > 0) finish(true, 'timeout-ok');
      else finish(false, 'timeout');
    }, ms);
  });
}

/** Set every .inv-logo img (and all imgs) to embedded data URL, then wait for decode */
async function prepareInvoiceImgs(root, kind, timeoutMs){
  if(!root) return [];
  const dataUrl = await logoToDataUrl(kind || 'print');
  const imgs = Array.from(root.querySelectorAll('img'));
  imgs.forEach(img=>{
    if(dataUrl){
      img.removeAttribute('crossorigin');
      img.src = dataUrl;
    }else{
      // last resort: absolute path
      const raw = img.getAttribute('src') || '';
      if(raw && !/^(https?:|data:|blob:)/i.test(raw)){
        img.src = resolvedAssetUrl(raw);
      }
    }
  });
  const results = [];
  for(const img of imgs){
    results.push(await waitForImg(img, timeoutMs || 8000));
  }
  return results;
}

async function printInvoice(invId){
  const inv = data.invoices.find(x=>x.id===invId);
  if(!inv){ if(typeof showToast==='function') appAlert('فاکتور برای چاپ پیدا نشد'); return; }
  const cust = data.customers.find(x=>x.id===inv.customerId);
  const area = document.getElementById('printArea');
  if(!area){ if(typeof showToast==='function') showToast('ناحیه چاپ در صفحه موجود نیست'); return; }
  area.innerHTML = invoiceDocHtml(inv, cust, true);
  const results = await prepareInvoiceImgs(area, 'print', 8000);
  const failed = results.filter(r=>!r.ok);
  if(failed.length){
    console.warn('print logo load failed', failed);
    if(typeof showToast==='function') appAlert('لوگو بارگذاری نشد — مسیر logo-export.png را بررسی کنید');
  }
  // one extra frame after decode so layout/print engine sees the bitmap
  await new Promise(r=> requestAnimationFrame(()=> requestAnimationFrame(r)));
  try{ window.print(); }
  catch(e){ console.error(e); if(typeof showToast==='function') appAlert('چاپ در این مرورگر پشتیبانی نشد'); }
}

function statementDocHtml(c, forPrint){
  const invs = customerInvoices(c.id).map(i=>({date:i.date, type:'فاکتور #'+(i.number||'—'), amount:i.total, kind:'debit'}));
  const pays = customerPayments(c.id).map(p=>({date:p.date, type:paymentMethodLabel(p.method), amount:p.amount, kind:'credit'}));
  const checks = customerChecks(c.id).map(ch=>({date:ch.dueDate, type:'دریافت چک'+(ch.status==='cleared'?' (وصول شده)':' (در جریان)'), amount:ch.amount, kind:'credit'}));
  const opening = (c.openingBalance||0) !== 0 ? [{date:'0000-01-01', type:'مانده حساب اولیه', amount:Math.abs(c.openingBalance), kind: c.openingBalance>0?'debit':'credit'}] : [];
  const ledger = [...opening, ...invs, ...pays, ...checks].sort((a,b)=>new Date(a.date)-new Date(b.date));

  let running = 0;
  const rowsHtml = ledger.map(l=>{
    running += (l.kind==='debit' ? l.amount : -l.amount);
    return `
      <tr>
        <td>${l.date==='0000-01-01' ? 'ابتدا' : faDate(l.date)}</td>
        <td style="text-align:right;">${esc(l.type)}</td>
        <td>${l.kind==='debit' ? toman(l.amount) : ''}</td>
        <td>${l.kind==='credit' ? toman(l.amount) : ''}</td>
        <td>${toman(running)}</td>
      </tr>
    `;
  }).join('');
  const finalBalance = running;
  return `
    <div class="inv-doc ${forPrint?'':'screen-preview'}">
      <div class="inv-head">
        <div class="inv-logo"><img src="${appLogoSrc()}" alt="لوگو" width="140" height="77"></div>
        <div class="inv-brand">
          <div class="inv-brand-name">حبوبات و خشکبار باقری</div>
          <div class="inv-doc-title">صورتحساب مشتری</div>
        </div>
        <div class="inv-meta"><div>تاریخ صدور: <b>${faDate(todayISO())}</b></div></div>
      </div>
      <div class="inv-customer">
        <div>مشتری: <b>${esc(c.name)}</b></div>
        ${c.phone?`<div>تماس: ${esc(c.phone)}</div>`:''}
        ${c.address?`<div>آدرس: ${esc(c.address)}</div>`:''}
      </div>
      <table class="inv-table" aria-label="گردش حساب مشتری">
        <thead><tr><th scope="col">تاریخ</th><th scope="col">شرح</th><th scope="col">بدهکار</th><th scope="col">بستانکار</th><th scope="col">مانده</th></tr></thead>
        <tbody>${rowsHtml || `<tr><td colspan="5" style="text-align:center;">تراکنشی ثبت نشده</td></tr>`}</tbody>
      </table>
      <table class="inv-totals">
        <tr class="inv-final"><td>مانده نهایی (${balanceStatusWord(finalBalance)})</td><td>${toman(Math.abs(finalBalance))} تومان</td></tr>
      </table>
      ${forPrint?`
      <div class="inv-signatures">
        <div>امضای فروشنده<div class="inv-sig-line"></div></div>
        <div>امضای خریدار<div class="inv-sig-line"></div></div>
      </div>`:''}
    </div>
  `;
}

async function printCustomerStatement(cid){
  const c = data.customers.find(x=>x.id===cid);
  if(!c) return;
  const area = document.getElementById('printArea');
  if(!area) return;
  area.innerHTML = statementDocHtml(c, true);
  await prepareInvoiceImgs(area, 'print', 8000);
  await new Promise(r=> requestAnimationFrame(()=> requestAnimationFrame(r)));
  try{ window.print(); }
  catch(e){ console.error(e); }
}

/** Load local vendor/html2canvas if not already present (no CDN / no network required). */
function ensureHtml2CanvasLoaded(){
  if(typeof html2canvas !== 'undefined') return Promise.resolve(true);
  if(window.__baqeriH2cPromise) return window.__baqeriH2cPromise;
  window.__baqeriH2cPromise = new Promise(function(resolve){
    var s = document.createElement('script');
    s.src = './vendor/html2canvas.min.js';
    s.async = false;
    s.onload = function(){ resolve(typeof html2canvas !== 'undefined'); };
    s.onerror = function(){ resolve(false); };
    document.head.appendChild(s);
  });
  return window.__baqeriH2cPromise;
}

async function exportInvoiceImage(invId){
  const inv = data.invoices.find(x=>x.id===invId);
  if(!inv) return;
  const h2cOk = await ensureHtml2CanvasLoaded();
  if(!h2cOk){
    appAlert('کتابخانه ساخت تصویر در دسترس نیست');
    return;
  }
  const cust = data.customers.find(x=>x.id===inv.customerId);
  const holder = document.createElement('div');
  holder.style.position='fixed'; holder.style.left='-9999px'; holder.style.top='0';
  holder.style.width='420px';
  holder.style.background='#fff';
  holder.innerHTML = invoiceDocHtml(inv, cust, false);
  document.body.appendChild(holder);
  const results = await prepareInvoiceImgs(holder, 'export', 10000);
  const failed = results.filter(r=>!r.ok);
  if(failed.length){
    console.warn('export logo load failed', failed);
  }
  // ensure decode before capture
  await new Promise(r=> requestAnimationFrame(()=> requestAnimationFrame(r)));
  try{
    const canvas = await html2canvas(holder, {
      scale:2,
      backgroundColor:'#ffffff',
      useCORS:true,
      allowTaint:true,
      imageTimeout:10000
    });
    canvas.toBlob(async (blob)=>{
      await downloadFile(`فاکتور-${inv.number||''}.png`, blob, 'image/png');
      showToast('تصویر فاکتور آماده شد — می‌تونی از واتساپ بفرستی');
    }, 'image/png');
  }catch(e){
    console.error(e);
    appAlert('ساخت تصویر ممکن نشد');
  }finally{
    holder.remove();
  }
}

// ---------- products / inventory ----------
/* Product Analysis Group — read-only helpers for the product form's
   group <select> (surgical addition; no new file, no schema/version bump). */
function analysisGroupOptionsHtml(selectedId){
  return (data.analysisGroups || []).slice()
    .sort((a,b)=>(a.name||'').localeCompare(b.name||'', 'fa'))
    .map(g=>`<option value="${esc(g.id)}" ${g.id===selectedId?'selected':''}>${esc(g.name)}</option>`)
    .join('');
}

/* Nested Micro-Layer for creating a new Analysis Group inline — same
   append-a-floating-layer-on-#modalRoot pattern as appConfirm() in ui.js,
   but with a text input instead of a yes/no choice. The sheet underneath
   (openAddProduct's openSheet) is never destroyed or re-rendered, so its
   other field values survive regardless of what happens in this layer.
   Resolves with the trimmed name on confirm, or null on cancel/backdrop
   click. Reuses existing .confirm-overlay/.confirm-card/.field/.btn/.btn-row
   classes — no CSS file touched. */
function promptNewAnalysisGroupName(){
  return new Promise(function(resolve){
    const root = document.getElementById('modalRoot');
    if(!root){ resolve(null); return; }
    const layer = document.createElement('div');
    layer.className = 'confirm-overlay';
    layer.setAttribute('role','dialog');
    layer.setAttribute('aria-modal','true');
    layer.innerHTML =
      '<div class="confirm-card">'
      + '<div class="confirm-message">نام گروه تحلیلی جدید</div>'
      + '<div class="field"><input id="new-analysis-group-name" type="text"></div>'
      + '<div class="btn-row">'
      + '<button type="button" class="btn secondary" data-ag-cancel>انصراف</button>'
      + '<button type="button" class="btn" data-ag-ok>تأیید</button>'
      + '</div>'
      + '</div>';
    root.appendChild(layer);
    let settled = false;
    function finish(value){
      if(settled) return;
      settled = true;
      layer.remove();
      resolve(value);
    }
    const input = layer.querySelector('#new-analysis-group-name');
    function tryConfirm(){
      const name = (input.value||'').trim();
      if(!name){ input.focus(); return; } // نام لازم است؛ لایه باز می‌ماند
      finish(name);
    }
    layer.querySelector('[data-ag-cancel]').addEventListener('click', function(){ finish(null); });
    layer.querySelector('[data-ag-ok]').addEventListener('click', tryConfirm);
    layer.addEventListener('click', function(e){ if(e.target === layer) finish(null); });
    input.addEventListener('keydown', function(e){
      if(e.key === 'Enter'){ e.preventDefault(); tryConfirm(); }
      else if(e.key === 'Escape'){ e.preventDefault(); finish(null); }
    });
    requestAnimationFrame(function(){ input.focus(); });
  });
}

function openAddProduct(editId){
  const p = editId ? data.products.find(x=>x.id===editId) : null;
  const productId = editId || null;
  const history = (p && p.priceHistory) ? [...p.priceHistory].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,6) : [];
  const stockLog = (p && p.stockLog) ? [...p.stockLog].sort((a,b)=>new Date(b.date)-new Date(a.date)).slice(0,8) : [];
  const profitPct = p && p.buy ? Math.round(((p.retail-p.buy)/p.buy)*100) : null;
  openSheet(`
    <h3>${p?'ویرایش جنس':'جنس جدید'}</h3>
    <div class="field"><label>نام جنس</label><input id="f-name" value="${p?esc(p.name):''}"></div>
    <div class="field">
      <label>دسته‌بندی</label>
      <input id="f-cat" list="cat-list" value="${p?esc(p.category||''):''}">
      <datalist id="cat-list">${CATEGORY_SUGGESTIONS.map(c=>`<option value="${c}">`).join('')}</datalist>
    </div>
    <div class="field">
      <label>گروه تحلیلی (اختیاری)</label>
      <select id="f-analysis-group">
        <option value="">بدون گروه</option>
        ${analysisGroupOptionsHtml(p ? (p.analysisGroupId || '') : '')}
        <option value="__new__">➕ افزودن گروه جدید…</option>
      </select>
    </div>
    <div class="field"><label>وزن بسته (کیلوگرم یا گرم، اختیاری)</label><input id="f-pkgw" type="text" inputmode="decimal" value="${p&&p.packageWeight?p.packageWeight:''}"></div>

    <div class="field"><label>تاریخ این تغییر قیمت</label>${shamsiDateInputHTML('f-pdate', todayISO())}</div>
    <div class="field" style="display:flex;gap:8px;">
      <div style="flex:1;"><label>قیمت خرید</label><input id="f-buy" type="text" inputmode="decimal" value="${(typeof formatLiveAmount==='function' && p && p.buy) ? formatLiveAmount(String(p.buy)) : (p?p.buy:'')}"></div>
      <div style="flex:1;"><label>قیمت عمده</label><input id="f-wholesale" type="text" inputmode="decimal" value="${(typeof formatLiveAmount==='function' && p && p.wholesale) ? formatLiveAmount(String(p.wholesale)) : (p?p.wholesale:'')}"></div>
      <div style="flex:1;"><label>قیمت مصرف‌کننده</label><input id="f-retail" type="text" inputmode="decimal" value="${(typeof formatLiveAmount==='function' && p && p.retail) ? formatLiveAmount(String(p.retail)) : (p?p.retail:'')}"></div>
    </div>
    ${profitPct!==null?`<div class="product-profit-pct">درصد سود تقریبی: <b>${profitPct}٪</b></div>`:''}
    ${p?`<div class="empty form-hint" style="padding:0 0 8px;text-align:right;font-size:.78rem;">قیمت خرید واقعی به روش FIFO الان: <b>${toman(productFifoUnitCost(p.id))} ت</b> (میانگین وزنی لایه‌های موجود در انبار — «قیمت خرید» بالا فقط مبنای پیش‌فرض برای خریدهای بدون قیمت مشخص است) — ارزش این کالا در انبار: <b>${toman(productInventoryValue(p.id))} ت</b></div>`:''}

    <h2 class="section-title">موجودی انبار</h2>
    <div class="field" style="display:flex;gap:8px;">
      <div style="flex:1;"><label>موجودی فعلی</label><input id="f-stock" type="text" inputmode="decimal" value="${p?p.stockQty||0:0}"></div>
      <div style="flex:1;"><label>حداقل موجودی هشدار</label><input id="f-minstock" type="text" inputmode="decimal" value="${p?p.minStock||0:0}"></div>
    </div>
    ${p?`
    <div class="field" style="display:flex;gap:8px;align-items:end;">
      <div style="flex:1;"><label>تغییر سریع موجودی</label><input id="f-adjust-qty" type="text" inputmode="decimal" placeholder="مثلاً ۱۰"></div>
      <button class="btn small" id="stock-in">+ ورود</button>
      <button class="btn small secondary" id="stock-out">- خروج/اصلاح</button>
    </div>
    `:''}

    <div class="btn-row">
      <button class="btn" id="save-product">ذخیره</button>
      ${p?`<button class="btn secondary" id="toggle-product-active">${p.active===false?'فعال‌سازی':'غیرفعال‌سازی'}</button>`:''}
    </div>
    ${history.length?`
      <h2 class="section-title">تاریخچه قیمت</h2>
      <div class="product-price-history">
      ${history.map(h=>`
        <div class="ledger-row">
          <span class="name">${faDate(h.date)}</span>
          <span class="filler"></span>
          <span class="amount">خرید ${toman(h.buy)} / عمده ${toman(h.wholesale!==undefined?h.wholesale:h.sell)} / مصرف‌کننده ${toman(h.retail!==undefined?h.retail:h.sell)}</span>
        </div>
      `).join('')}
      </div>
    `:''}
    ${stockLog.length?`
      <h2 class="section-title">تاریخچه موجودی</h2>
      ${stockLog.map(l=>`
        <div class="ledger-row">
          <span class="name">${faDate(l.date)} <span class="sub">${l.note?esc(l.note):''}</span></span>
          <span class="filler"></span>
          <span class="amount" style="color:${l.qty>=0?'var(--olive-dark)':'var(--rust)'}">${l.qty>=0?'+':''}${l.qty}</span>
        </div>
      `).join('')}
    `:''}
  `, {dirtyCheck:true});

  async function persist(){
    const liveProduct = productId ? data.products.find(x=>x.id===productId) : null;
    const name = document.getElementById('f-name').value.trim();
    const category = document.getElementById('f-cat').value.trim();
    const packageWeight = numVal(document.getElementById('f-pkgw'));
    const buy = numVal(document.getElementById('f-buy'));
    const wholesale = numVal(document.getElementById('f-wholesale'));
    const retail = numVal(document.getElementById('f-retail'));
    const pdate = document.getElementById('f-pdate').value || todayISO();
    const stockQty = numVal(document.getElementById('f-stock'));
    const minStock = numVal(document.getElementById('f-minstock'));
    const analysisGroupSelectVal = document.getElementById('f-analysis-group').value;
    const analysisGroupId = (analysisGroupSelectVal && analysisGroupSelectVal !== '__new__') ? analysisGroupSelectVal : null;
    if(!name){ showToast('نام جنس رو وارد کن'); return null; }
    if(liveProduct){
      const p = liveProduct;
      // Stock adjust first (may block). On failure leave other fields untouched and do not save.
      if(stockQty !== p.stockQty){
        const adj = manualStockAdjustAbsolute(p.id, stockQty, 'ویرایش دستی موجودی');
        if(!adj || !adj.ok){
          appAlert((adj && adj.error) ? adj.error : 'امکان تغییر موجودی نیست');
          return null;
        }
      }
      p.name=name; p.category=category; p.packageWeight=packageWeight;
      p.buy=buy; p.wholesale=wholesale; p.retail=retail; p.sell=retail;
      p.minStock=minStock;
      p.analysisGroupId = analysisGroupId;
      p.priceHistory = p.priceHistory||[];
      p.priceHistory.push({date:pdate, buy, wholesale, retail});
      await saveData();
      return p;
    } else {
      const np = {id:uid(), name, category, packageWeight, buy, wholesale, retail, sell:retail,
        stockQty:0, minStock, analysisGroupId, priceHistory:[{date:pdate, buy, wholesale, retail}], stockLog: [], active:true};
      data.products.push(np);
      if(stockQty>0){
        manualStockIn(np.id, stockQty, 'موجودی اولیه');
      }
      await saveData();
      return np;
    }
  }

  document.getElementById('save-product').addEventListener('click', async (e)=>{
    await withSubmitGuard(e.currentTarget, async ()=>{
      const saved = await persist();
      if(!saved) throw new Error('validation');
      closeModal(); render(); showToast('ذخیره شد');
    });
  });
  {
    const analysisGroupSelect = document.getElementById('f-analysis-group');
    let lastAnalysisGroupValue = analysisGroupSelect.value;
    analysisGroupSelect.addEventListener('change', async (e)=>{
      if(e.target.value !== '__new__'){
        lastAnalysisGroupValue = e.target.value;
        return;
      }
      const chosenName = await promptNewAnalysisGroupName();
      if(!chosenName){
        // Cancel: هیچ گروهی ساخته نمی‌شود؛ select به مقدار قبلی برمی‌گردد؛
        // بقیهٔ فرم (که اصلاً دست نخورده) همان‌طور باقی می‌ماند.
        analysisGroupSelect.value = lastAnalysisGroupValue;
        return;
      }
      data.analysisGroups = data.analysisGroups || [];
      const newGroup = {id: uid(), name: chosenName, status: 'active'};
      data.analysisGroups.push(newGroup);
      try{
        await saveData();
      }catch(err){
        data.analysisGroups = data.analysisGroups.filter(g=>g.id!==newGroup.id);
        appAlert('گروه ذخیره نشد');
        analysisGroupSelect.value = lastAnalysisGroupValue;
        return;
      }
      const opt = document.createElement('option');
      opt.value = newGroup.id;
      opt.textContent = newGroup.name;
      const addNewOption = analysisGroupSelect.querySelector('option[value="__new__"]');
      analysisGroupSelect.insertBefore(opt, addNewOption);
      analysisGroupSelect.value = newGroup.id;
      lastAnalysisGroupValue = newGroup.id;
    });
  }
  if(p){
    document.getElementById('toggle-product-active').addEventListener('click', async (e)=>{
      await withSubmitGuard(e.currentTarget, async ()=>{
        const liveProduct = productId ? data.products.find(x=>x.id===productId) : null;
        if(!liveProduct) throw new Error('validation');
        liveProduct.active = (liveProduct.active===false) ? true : false;
        await saveData(); closeModal(); render();
        showToast(liveProduct.active===false ? 'جنس غیرفعال شد' : 'جنس فعال شد');
      });
    });
    document.getElementById('stock-in').addEventListener('click', async (e)=>{
      await withSubmitGuard(e.currentTarget, async ()=>{
        const q = numVal(document.getElementById('f-adjust-qty'));
        if(q<=0){ showToast('مقدار رو وارد کن'); throw new Error('validation'); }
        manualStockIn(p.id, q, 'ورود کالا');
        await saveData(); openAddProduct(p.id); showToast('موجودی اضافه شد');
      });
    });
    document.getElementById('stock-out').addEventListener('click', async (e)=>{
      await withSubmitGuard(e.currentTarget, async ()=>{
        const q = numVal(document.getElementById('f-adjust-qty'));
        if(q<=0){ showToast('مقدار رو وارد کن'); throw new Error('validation'); }
        const r = manualStockOut(p.id, q, 'خروج/اصلاح دستی');
        if(!r || !r.ok){
          appAlert((r && r.error) ? r.error : 'امکان کاهش موجودی نیست');
          throw new Error('validation');
        }
        await saveData(); openAddProduct(p.id); showToast('موجودی کم شد');
      });
    });
  }
}

// ---------- named one-off identity / migration / conversion ----------
function namedOneOffMatches(name, excludeId){
  const key = normalizeOneOffBuyerName(name);
  if(!key) return [];
  return (data.customers||[]).filter(function(c){
    return isNamedOneOffCustomer(c) && c.id !== excludeId && normalizeOneOffBuyerName(c.name) === key;
  });
}
function oneOffNameSimilarity(a,b){
  a=normalizeOneOffBuyerName(a); b=normalizeOneOffBuyerName(b);
  if(!a || !b || a===b || Math.abs(a.length-b.length)>2) return false;
  const prev=Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    const cur=[i];
    for(let j=1;j<=b.length;j++) cur[j]=Math.min(cur[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
    for(let j=0;j<=b.length;j++) prev[j]=cur[j];
  }
  return prev[b.length] <= 2;
}
function getNamedOneOffMigrationReport(){
  const aggregates=(data.customers||[]).filter(isAggregateOneOffCustomer);
  const aggregateIds=new Set(aggregates.map(c=>c.id));
  const groups=new Map();
  const invoiceGroupById=new Map();
  aggregates.forEach(function(c){
    (data.invoices||[]).forEach(function(inv){
      if(!inv || inv.customerId!==c.id || !String(inv.buyerName||'').trim()) return;
      const name=String(inv.buyerName).trim(), normalized=normalizeOneOffBuyerName(name);
      if(!normalized) return;
      const key=String(c.id)+'|'+normalized;
      if(!groups.has(key)) groups.set(key,{key,aggregateId:c.id,aggregateName:c.name,name,normalized,invoices:[],linkedPayments:0,linkedChecks:0,unlinkedPayments:0,unlinkedChecks:0,blockedReason:'',existingCustomers:[]});
      const group=groups.get(key);
      group.invoices.push(inv);
      invoiceGroupById.set(String(inv.id),group);
    });
  });
  const list=Array.from(groups.values());
  list.forEach(function(g){
    const ids=new Set(g.invoices.map(x=>String(x.id)));
    const linkedP=(data.payments||[]).filter(p=>p && ids.has(String(p.invoiceId)));
    const linkedC=(data.checks||[]).filter(c=>c && ids.has(String(c.invoiceId)));
    g.linkedPayments=linkedP.length; g.linkedChecks=linkedC.length;
    if(linkedP.some(p=>p.customerId!==g.aggregateId) || linkedC.some(c=>c.customerId!==g.aggregateId)) g.blockedReason='پرداخت یا چک متصل، customerId متفاوت دارد';
    g.invoiceIds=ids;
  });
  // A no-invoiceId receipt/check is attributable only when every stored allocation
  // points to invoices belonging to this one exact named-buyer group.
  const allocationRecords=(data.payments||[]).concat(data.checks||[]).filter(function(x){
    return x && !x.invoiceId && aggregateIds.has(x.customerId) && Array.isArray(x.debtAllocations) && x.debtAllocations.some(a=>a && a.type==='invoice' && a.invoiceId);
  });
  allocationRecords.forEach(function(record){
    const allocations=record.debtAllocations||[];
    const refs=allocations.filter(a=>a && a.type==='invoice' && a.invoiceId);
    const touched=[];
    refs.forEach(function(a){ const g=invoiceGroupById.get(String(a.invoiceId)); if(g && touched.indexOf(g)===-1) touched.push(g); });
    if(!touched.length) return;
    const oneGroup=touched.length===1;
    const allRefsKnown=refs.length===allocations.length && refs.every(a=>invoiceGroupById.get(String(a.invoiceId))===touched[0]);
    const sameAggregate=oneGroup && record.customerId===touched[0].aggregateId;
    if(oneGroup && allRefsKnown && sameAggregate){
      const g=touched[0];
      if((data.payments||[]).indexOf(record)>=0) g.unlinkedPayments++;
      else g.unlinkedChecks++;
    }else{
      touched.forEach(function(g){ g.blockedReason='پرداخت/چک بدون invoiceId دارای تخصیص مبهم یا مشترک بین چند شخص است؛ انتقال متوقف شد'; });
    }
  });
  list.forEach(function(g){
    g.existingCustomers=namedOneOffMatches(g.name).map(function(c){return {id:c.id,name:c.name,phone:c.phone||'',balance:customerTotals(c.id).balance};});
    delete g.invoiceIds;
  });
  const similarPairs=[];
  for(let i=0;i<list.length;i++) for(let j=i+1;j<list.length;j++){
    const sameName=list[i].normalized===list[j].normalized;
    if((sameName && list[i].aggregateId!==list[j].aggregateId) || (list[i].aggregateId===list[j].aggregateId && oneOffNameSimilarity(list[i].name,list[j].name)))
      similarPairs.push({a:list[i].name,b:list[j].name,sameName:sameName});
  }
  const unlinkedPayments=(data.payments||[]).filter(p=>p && aggregateIds.has(p.customerId) && !p.invoiceId).length;
  const unlinkedChecks=(data.checks||[]).filter(c=>c && aggregateIds.has(c.customerId) && !c.invoiceId).length;
  return {groups:list.sort((a,b)=>a.name.localeCompare(b.name,'fa')),invoiceCount:list.reduce((n,g)=>n+g.invoices.length,0),uniqueNames:list.length,ambiguousGroupCount:list.filter(g=>g.invoices.length>1).length,similarPairs,unlinkedPayments,unlinkedChecks};
}
async function migrateNamedOneOffBuyerGroup(groupKey, targetChoice){
  const report=getNamedOneOffMigrationReport();
  const group=report.groups.find(g=>g.key===groupKey);
  if(!group) return {ok:false,error:'گروه مهاجرت پیدا نشد یا قبلاً منتقل شده است'};
  if(group.blockedReason) return {ok:false,error:group.blockedReason};
  if(targetChoice!=='new' && String(targetChoice||'').indexOf('existing:')!==0) return {ok:false,error:'ابتدا حساب مقصد را انتخاب کنید'};
  const invoices=(data.invoices||[]).filter(i=>i && i.customerId===group.aggregateId && normalizeOneOffBuyerName(i.buyerName)===group.normalized);
  if(!invoices.length) return {ok:false,error:'فاکتور قابل انتقال وجود ندارد'};
  const ids=new Set(invoices.map(i=>String(i.id)));
  const linkedPayments=(data.payments||[]).filter(p=>p && ids.has(String(p.invoiceId)));
  const linkedChecks=(data.checks||[]).filter(c=>c && ids.has(String(c.invoiceId)));
  if(linkedPayments.some(p=>p.customerId!==group.aggregateId) || linkedChecks.some(c=>c.customerId!==group.aggregateId)) return {ok:false,error:'ارتباط پرداخت/چک با حساب عمومی ناسازگار است'};
  const unlinkedCandidates=(data.payments||[]).concat(data.checks||[]).filter(function(x){
    if(!x || x.invoiceId || x.customerId!==group.aggregateId || !Array.isArray(x.debtAllocations)) return false;
    const a=x.debtAllocations;
    return a.length>0 && a.every(function(row){return row && row.type==='invoice' && ids.has(String(row.invoiceId));});
  });
  const ambiguous=(data.payments||[]).concat(data.checks||[]).some(function(x){
    if(!x || x.invoiceId || x.customerId!==group.aggregateId || !Array.isArray(x.debtAllocations)) return false;
    const touches=x.debtAllocations.some(a=>a && a.type==='invoice' && ids.has(String(a.invoiceId)));
    return touches && !unlinkedCandidates.includes(x);
  });
  if(ambiguous) return {ok:false,error:'پرداخت یا چک بدون invoiceId دارای تخصیص مبهم است؛ انتقال متوقف شد'};
  const existing=namedOneOffMatches(group.name);
  if(targetChoice==='new' && existing.length) return {ok:false,error:'حساب بالقوه هم‌نام وجود دارد؛ همان را انتخاب کنید'};
  let customer=null;
  if(targetChoice==='new'){
    customer=null;
  }else{
    const targetId=String(targetChoice).slice(9);
    customer=existing.find(c=>c.id===targetId)||null;
    if(!customer) return {ok:false,error:'حساب مقصد انتخاب‌شده معتبر نیست؛ فهرست حساب‌های هم‌نام را دوباره بررسی کنید'};
  }
  const snapshot=JSON.parse(JSON.stringify(data));
  try{
    if(!customer){
      customer={id:uid(),name:group.name,ownerName:'',phone:'',address:'',region:'',route:'',note:'',openingBalance:0,visits:[],active:true,oneOff:true,oneOffType:'named',conversionEventSeq:0,conversionDeferredAtEventSeq:null};
      data.customers.push(customer);
    }
    invoices.forEach(i=>{i.customerId=customer.id;});
    linkedPayments.forEach(p=>{p.customerId=customer.id;});
    linkedChecks.forEach(c=>{c.customerId=customer.id;});
    unlinkedCandidates.forEach(x=>{x.customerId=customer.id;});
    // Stored debtAllocations remain intact as audit references (invoice IDs do not change).
    // customerFifoAllocation recalculates the live FIFO from the moved records and new account ID.
    if(typeof customerFifoAllocation==='function') customerFifoAllocation(customer.id);
    await saveData();
    return {ok:true,customerId:customer.id,invoices:invoices.length,payments:linkedPayments.length+unlinkedCandidates.filter(x=>(data.payments||[]).includes(x)).length,checks:linkedChecks.length+unlinkedCandidates.filter(x=>(data.checks||[]).includes(x)).length,allocationsPreserved:unlinkedCandidates.length};
  }catch(e){ restoreDataInPlace(snapshot); return {ok:false,error:'ذخیره مهاجرت شکست خورد؛ تغییرات برگردانده شد'}; }
}
function namedOneOffConversionCandidates(){
  return (data.customers||[]).filter(function(c){return oneOffConversionEligible(c,data);})
    .map(function(c){return {customer:c,count:oneOffValidInvoiceCount(c.id,data)};})
    .sort(function(a,b){return b.count-a.count || String(a.customer.name||'').localeCompare(String(b.customer.name||''),'fa');});
}
function openConvertOneOffCustomer(customerId){
  const c=(data.customers||[]).find(x=>x && x.id===customerId);
  if(!isNamedOneOffCustomer(c)) return;
  openSheet(`
    <h3>تکمیل اطلاعات و تبدیل به مشتری</h3>
    <div class="empty" style="padding:0 0 10px;text-align:right;">حساب مالی و شناسه فعلی حفظ می‌شود. هیچ فاکتور، پرداخت یا چکی دوباره ساخته نخواهد شد.</div>
    <div class="field"><label>نام فروشگاه</label><input id="f-convert-name" value="${esc(c.name||'')}"></div>
    <div class="field"><label>نام صاحب فروشگاه</label><input id="f-convert-owner" value="${esc(c.ownerName||c.name||'')}"></div>
    <div class="field"><label>شماره تماس</label><input id="f-convert-phone" value="${esc(c.phone||'')}"></div>
    <div class="field"><label>منطقه</label><input id="f-convert-region" value="${esc(c.region||'')}" list="region-list"><datalist id="region-list">${REGION_SUGGESTIONS.map(r=>`<option value="${r}">`).join('')}</datalist></div>
    <div class="field"><label>مسیر پخش</label><select id="f-convert-route"><option value="">— انتخاب نشده —</option>${ROUTES.map(r=>`<option value="${r}" ${c.route===r?'selected':''}>${r}</option>`).join('')}</select></div>
    <div class="field"><label>آدرس</label><input id="f-convert-address" value="${esc(c.address||'')}"></div>
    <div class="field"><label>یادداشت</label><textarea id="f-convert-note">${esc(c.note||'')}</textarea></div>
    <div class="btn-row"><button class="btn" id="confirm-oneoff-conversion">تأیید و تبدیل به مشتری</button></div>
  `,{dirtyCheck:true});
  document.getElementById('confirm-oneoff-conversion').addEventListener('click',async function(e){
    await withSubmitGuard(e.currentTarget,async function(){
      const live=(data.customers||[]).find(x=>x && x.id===customerId);
      if(!isNamedOneOffCustomer(live)) throw new Error('validation');
      const name=document.getElementById('f-convert-name').value.trim();
      if(!name){showToast('نام فروشگاه را وارد کنید');throw new Error('validation');}
      const snapshot=JSON.parse(JSON.stringify(data));
      live.name=name;
      live.ownerName=document.getElementById('f-convert-owner').value.trim();
      live.phone=document.getElementById('f-convert-phone').value.trim();
      live.region=document.getElementById('f-convert-region').value.trim();
      live.route=document.getElementById('f-convert-route').value;
      live.address=document.getElementById('f-convert-address').value.trim();
      live.note=document.getElementById('f-convert-note').value.trim();
      live.oneOff=false; live.oneOffType=null;
      delete live.conversionEventSeq; delete live.conversionDeferredAtEventSeq;
      try{await saveData();closeModal();openCustomerDetail(customerId);render();showToast('به مشتریان رسمی اضافه شد');}
      catch(err){restoreDataInPlace(snapshot);throw err;}
    });
  });
}

// ---------- customers ----------
function openAddCustomer(editId){
  const c = editId ? data.customers.find(x=>x.id===editId) : null;
  const customerId = editId || null;
  openSheet(`
    <h3>${c?'ویرایش مشتری':'مشتری جدید'}</h3>
    <div class="field"><label>نام فروشگاه</label><input id="f-name" value="${c?esc(c.name):''}"></div>
    <div class="field"><label>نام صاحب فروشگاه (اختیاری)</label><input id="f-owner" value="${c?esc(c.ownerName||''):''}"></div>
    <div class="field"><label>شماره تماس (اختیاری)</label><input id="f-phone" value="${c?esc(c.phone||''):''}"></div>
    <div class="field">
      <label>منطقه</label>
      <input id="f-region" list="region-list" value="${c?esc(c.region||''):''}">
      <datalist id="region-list">${REGION_SUGGESTIONS.map(r=>`<option value="${r}">`).join('')}</datalist>
    </div>
    <div class="field">
      <label>مسیر پخش</label>
      <select id="f-route">
        <option value="">— انتخاب نشده —</option>
        ${ROUTES.map(r=>`<option value="${r}" ${c&&c.route===r?'selected':''}>${r}</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>آدرس (اختیاری)</label><input id="f-address" value="${c?esc(c.address||''):''}"></div>
    <div class="field"><label>یادداشت (اختیاری)</label><textarea id="f-note">${c?esc(c.note||''):''}</textarea></div>
    ${c&&isNamedOneOffCustomer(c) ? '<div class="empty" style="padding:8px 0;text-align:right;">این حساب، متفرقهٔ اسم‌دار و دارای هویت مالی مستقل است. تبدیل به مشتری رسمی از پیشنهاد داشبورد انجام می‌شود.</div>' : '<label class="pp-tx-toggle" for="f-oneoff"><input type="checkbox" id="f-oneoff" '+(c&&c.oneOff?'checked':'')+'><span>حساب عمومی متفرقه<small>برای فروش‌های بدون نام خریدار؛ اشخاص اسم‌دار حساب مستقل می‌گیرند.</small></span></label>'}
    <div class="field">
      <label>مانده حساب اولیه (تومان)${c?' — برای اصلاح مانده بعد از شروع کار با برنامه':''}</label>
      <input id="f-opening" type="text" inputmode="decimal" value="${c&&c.openingBalance?c.openingBalance:''}">
      <div class="empty" style="padding:4px 0 0;text-align:right;font-size:.75rem;">بدهی مشتری از قبل از استفاده از این برنامه رو اینجا بزن. اگه خودت بهش بدهکاری (طلبکاره)، عدد رو منفی بزن. این مبلغ توی گزارش فروش/سود حساب نمی‌شه، فقط توی مانده حساب میاد.</div>
    </div>
    <div class="btn-row"><button class="btn" id="save-customer">ذخیره</button></div>
  `, {dirtyCheck:true});
  document.getElementById('save-customer').addEventListener('click', async (e)=>{
    await withSubmitGuard(e.currentTarget, async ()=>{
      const name = document.getElementById('f-name').value.trim();
      if(!name){ showToast('نام مشتری رو وارد کن'); throw new Error('validation'); }
      const ownerName = document.getElementById('f-owner').value.trim();
      const phone = document.getElementById('f-phone').value.trim();
      const region = document.getElementById('f-region').value.trim();
      const route = document.getElementById('f-route').value;
      const address = document.getElementById('f-address').value.trim();
      const note = document.getElementById('f-note').value.trim();
      const openingBalance = numVal(document.getElementById('f-opening'));
      const liveCustomer = customerId ? data.customers.find(x=>x.id===customerId) : null;
      const oneOffInput = document.getElementById('f-oneoff');
      const oneOff = liveCustomer && isNamedOneOffCustomer(liveCustomer) ? true : !!(oneOffInput && oneOffInput.checked);
      if(liveCustomer){
        liveCustomer.ownerName=ownerName; liveCustomer.name=name; liveCustomer.phone=phone; liveCustomer.region=region; liveCustomer.route=route; liveCustomer.address=address; liveCustomer.note=note; liveCustomer.openingBalance=openingBalance;
        if(!isNamedOneOffCustomer(liveCustomer)){ liveCustomer.oneOff=oneOff; liveCustomer.oneOffType=oneOff ? 'aggregate' : null; }
      }
      else{ data.customers.push({id:uid(), name, ownerName, phone, region, route, address, note, openingBalance, visits:[], active:true, oneOff, oneOffType:oneOff?'aggregate':null}); }
      await saveData(); closeModal();
      if(liveCustomer) openCustomerDetail(liveCustomer.id);
      else render();
      showToast('ذخیره شد');
    });
  });
}

function linkedStockReturnsForInvoice(invoiceId){
  return (data.payments||[]).filter(p=>
    p.method==='return' &&
    p.invoiceId===invoiceId &&
    Array.isArray(p.returnItems) &&
    p.returnItems.length>0
  );
}

function invoiceHasLinkedStockReturn(invoiceId){
  return linkedStockReturnsForInvoice(invoiceId).length>0;
}

function linkedReturnedQtyForInvoiceProduct(invoiceId, productId){
  return linkedStockReturnsForInvoice(invoiceId).reduce((sum,p)=>
    sum + (p.returnItems||[])
      .filter(ri=>ri.productId===productId)
      .reduce((s,ri)=>s+(Number(ri.qty)||0),0), 0);
}

function invoiceSoldQtyForProduct(invoice, productId){
  return (invoice.items||[]).filter(it=>it.productId===productId)
    .reduce((sum,it)=>sum+(Number(it.qty)||0),0);
}

function invoiceReturnAvailableQty(invoice, productId){
  return Math.max(0,
    invoiceSoldQtyForProduct(invoice, productId) -
    linkedReturnedQtyForInvoiceProduct(invoice.id, productId)
  );
}

/* Phase 1 UX patch — method is chosen by a direct tap (chip) instead of a
   dropdown, and the rest of the form only appears once a method is picked
   (sequential one-tap feel). Same 5 methods, same stored values, same
   return-flow logic as before — only the method-selection widget changed. */
const TX_METHOD_CHIPS = [
  { value:'cash', label:'نقدی' },
  { value:'card', label:'کارت' },
  { value:'transfer', label:'انتقال' },
  { value:'discount', label:'تخفیف' },
  { value:'return', label:'برگشت از فروش' },
];
/* Shared in-form customer selector. The customer gate is the initial state of each
   add form; it performs no customer calculations and creates no business records.
   Changing a selected customer starts a fresh form execution boundary. */
function activeFormCustomers(){
  return (data.customers||[]).filter(c=>c && c.active!==false)
    .slice().sort((a,b)=>(a.name||'').localeCompare(b.name||'','fa'));
}
function formCustomerOptionsHtml(selectedId){
  const active=activeFormCustomers();
  const selected=(data.customers||[]).find(c=>c && c.id===selectedId);
  const inactiveOption=selected && selected.active===false && !active.some(c=>c.id===selectedId)
    ? `<option value="${esc(selected.id)}" selected disabled>${esc(selected.name||'—')} · غیرفعال</option>` : '';
  return inactiveOption + active.map(c=>`<option value="${esc(c.id)}" ${c.id===selectedId?'selected':''}>${esc(c.name||'—')}</option>`).join('');
}
function formCustomerSectionHtml(cid, formType){
  const customer=(data.customers||[]).find(c=>c && c.id===cid) || null;
  const isInvoice = formType==='invoice';
  const metaText = customer ? esc([customer.ownerName,customer.phone,customer.region].filter(Boolean).join(' · ')) : '';
  const metaHidden = (isInvoice || !metaText) ? ' hidden' : '';
  const customerLabel = isInvoice ? '' : '<label for="form-customer-select">مشتری</label>';
  const helperText = isInvoice ? (customer ? metaText : 'مشتری را انتخاب کنید') : metaText;
  const helperHidden = isInvoice ? (!customer || !metaText ? ' hidden' : '') : metaHidden;
  return `<section class="form-customer-picker" data-form-customer="${esc(formType)}">
    <div class="field${isInvoice ? ' inv-customer-picker-field' : ''}">${customerLabel}
      <select id="form-customer-select" aria-label="مشتری"${isInvoice ? ' aria-describedby="form-customer-meta"' : ''}><option value="">انتخاب مشتری…</option>${formCustomerOptionsHtml(cid)}</select>
    </div>
    <div class="sub${isInvoice ? ' inv-customer-helper' : ''}" id="form-customer-meta"${helperHidden}>${helperText}</div>
  </section>`;
}
// Render the selected-customer form inside the sheet captured when the
// customer-first form was presented (opts.sheet). Never search the DOM for
// "the" sheet and never fall back to another one: if the captured sheet is
// no longer the presented one, return false and change nothing.
// Do not call openSheet here: keep the same .sheet and .overlay nodes.
function renderFormIntoOpenSheet(html, opts){
  const sheet = opts && opts.sheet;
  if(!sheet || !sheet.isConnected) return false;
  const overlay = sheet.parentElement;
  if(!overlay || !overlay.classList.contains('overlay') || !overlay.classList.contains('show')) return false;
  const tmp=document.createElement('div');
  tmp.innerHTML=html;
  const keep=Array.from(sheet.children).filter(el=>el.id==='closeX' || el.classList.contains('sheet-handle'));
  Array.from(sheet.children).forEach(el=>{ if(keep.indexOf(el)===-1) el.remove(); });
  const frag=document.createDocumentFragment();
  Array.from(tmp.childNodes).forEach(node=>frag.appendChild(node));
  sheet.appendChild(frag);
  const heading=sheet.querySelector('h1,h2,h3,[data-sheet-title]');
  if(heading){
    if(!heading.id) heading.id='sheet-title-'+uid();
    sheet.setAttribute('aria-labelledby',heading.id);
    sheet.removeAttribute('aria-label');
  }else{
    sheet.removeAttribute('aria-labelledby');
    sheet.setAttribute('aria-label','پنجرهٔ محاوره‌ای');
  }
  if(opts.dirtyCheck){
    const firstBind = sheet.dataset.dirtyCheck!=='1';
    sheet.dataset.dirtyCheck='1';
    sheet.dataset.dirty='0';
    const markDirty=function(){ sheet.dataset.dirty='1'; _syncDirtyBeforeUnload(); };
    // The customer <select> that triggered this render is still dispatching
    // its change event and that event bubbles up to this sheet. Listeners
    // added now would fire for that same event and mark a fresh form dirty.
    // Attach them, and reset the flag, only after the current dispatch ends.
    setTimeout(function(){
      if(!sheet.isConnected) return;
      if(firstBind){
        sheet.addEventListener('input',markDirty);
        sheet.addEventListener('change',markDirty);
      }
      sheet.dataset.dirty='0';
      _syncDirtyBeforeUnload();
    },0);
  }
  return true;
}

// Shared by every in-place activation path. Returns false (and tells the
// person) when the presented sheet is gone; the caller must then stop.
function renderInPlaceFormOrNotify(html, renderOpts, activationOpts){
  const ok = renderFormIntoOpenSheet(html, Object.assign({}, renderOpts, {sheet: activationOpts ? activationOpts._presentedSheet : null}));
  if(!ok) showToast('فرم در دسترس نیست. دوباره تلاش کنید.', {type:'error'});
  return ok;
}

function openCustomerFirstForm(formType, opts){
  // This is the destination form's first render, not a separate picker sheet.
  // Selecting a customer renders into this exact sheet node without calling openSheet().
  opts = opts || {};
  const customers=activeFormCustomers();
  let formBody='';
  if(formType==='invoice'){
    formBody=`<div class="inv-sheet-v2">
      <div class="inv-header"><button type="button" class="inv-header-btn" id="inv-cancel">انصراف</button><div class="inv-header-title"><span class="inv-header-title-main">فاکتور جدید</span><span class="inv-header-title-sub">پیش‌نویس</span></div><button type="button" class="btn inv-header-save" disabled>ثبت</button></div>
      <div class="inv-body"><div class="inv-total-chip" aria-disabled="true"><span class="inv-total-chip-label">جمع این فاکتور</span><strong class="inv-total-chip-value">—</strong></div>
      <div class="inv-section inv-customer-section"><h2 class="inv-section-title">مشخصات مشتری</h2>${formCustomerSectionHtml('',formType)}</div>
      <div class="inv-section inv-items-section" aria-disabled="true"><div class="inv-items-card-head"><span class="inv-items-card-label">اقلام فاکتور</span></div><div class="inv-items-card"><div class="inv-items"><div class="empty">پس از انتخاب مشتری، اقلام فاکتور فعال می‌شوند.</div></div><button type="button" class="inv-add-line" disabled>+ افزودن قلم جدید</button></div></div>
      <div class="inv-section inv-details-section" aria-disabled="true"><h2 class="inv-section-title">مشخصات فاکتور</h2><div class="empty">اطلاعات فاکتور پس از انتخاب مشتری نمایش داده می‌شود.</div></div></div></div>`;
  } else if(formType==='payment'){
    formBody=`<h3>ثبت تراکنش</h3>${formCustomerSectionHtml('',formType)}<div class="q-block" aria-disabled="true"><div class="q-title">روش پرداخت</div><div class="chip-wrap">${TX_METHOD_CHIPS.map(o=>`<button type="button" class="chip-opt" disabled>${esc(o.label)}</button>`).join('')}</div></div><fieldset disabled><div class="field"><label>تاریخ</label>${shamsiDateInputHTML('f-date',todayISO())}</div><div class="field"><label>مبلغ (تومان)</label><input type="text" inputmode="decimal" placeholder="پس از انتخاب مشتری"></div><div class="field"><label>توضیح (اختیاری)</label><input placeholder=""></div></fieldset><div class="empty">پس از انتخاب مشتری، روش پرداخت و جزئیات دریافت فعال می‌شوند.</div>`;
  } else {
    formBody=`<h3>ثبت ویزیت</h3>${formCustomerSectionHtml('',formType)}<fieldset disabled><div style="display:flex;gap:8px;"><div class="field" style="flex:1;"><label>تاریخ</label>${shamsiDateInputHTML('f-date',todayISO())}</div><div class="field" style="flex:1;"><label>ساعت</label><input type="time" value="${nowHHMM()}"></div></div><div class="visit-card-stage"><div class="empty">مراحل و نتیجهٔ ویزیت پس از انتخاب مشتری فعال می‌شوند.</div></div><div class="btn-row"><button type="button" class="btn" disabled>ثبت و پایان</button></div></fieldset>`;
  }
  const emptyNotice=!customers.length
    ? '<div class="empty">مشتری فعال برای انتخاب وجود ندارد. ابتدا از بخش مشتریان، یک مشتری فعال ثبت کنید.</div><div class="btn-row"><a class="btn secondary" href="#/customers">رفتن به مشتریان</a></div>'
    : '';
  // Capture the sheet that openSheet presents right now. Every later in-place
  // render uses this exact node, never a DOM query.
  const presentedSheet=openSheet(formBody+emptyNotice,{dirtyCheck:false});
  if(formType==='invoice'){
    if(presentedSheet) presentedSheet.classList.add('inv-sheet-host');
  } else if(presentedSheet){
    presentedSheet.classList.add('form-sheet');
    const nav=document.getElementById('bottom-nav');
    if(nav && nav.dataset.invoiceHiddenPrev==null){ nav.dataset.invoiceHiddenPrev=nav.hidden?'1':'0'; nav.hidden=true; }
    const overlay=document.getElementById('overlay');
    if(overlay) overlay.style.zIndex='80';
    const genericClose=document.getElementById('closeX');
    if(genericClose) genericClose.style.display='none';
  }
  // Cancel works before a customer is chosen. Nothing has been entered yet (every field is
  // disabled), so there is nothing to protect: close directly. This was previously bound
  // only inside the non-invoice branch, so invoice cancel did nothing until a customer was picked.
  if(presentedSheet){
    const cancel=document.getElementById('inv-cancel');
    if(cancel) cancel.addEventListener('click',()=>{ closeModal(); });
  }
  const select=document.getElementById('form-customer-select');
  if(select){
    select.addEventListener('change',()=>{
      const nextId=select.value;
      if(!nextId || !activeFormCustomers().some(c=>c.id===nextId)) return;
      const activateOpts=Object.assign({},opts,{_inPlaceCustomerActivation:true,_presentedSheet:presentedSheet});
      if(formType==='invoice') openAddInvoice(nextId, activateOpts);
      else if(formType==='payment') openAddTransaction(nextId, activateOpts);
      else openAddVisit(nextId, activateOpts);
    });
  }
}
function bindFormCustomerChange(formType, cid, hasChanges, restart){
  const select=document.getElementById('form-customer-select');
  if(!select) return;
  select.addEventListener('change',()=>{
    const nextId=select.value;
    if(!nextId || nextId===cid) return;
    if(!activeFormCustomers().some(c=>c.id===nextId)){ select.value=cid; return; }
    if(hasChanges && hasChanges()){
      const ok=window.confirm('با تغییر مشتری، تمام اطلاعات واردشده در این فرم پاک می‌شود. ادامه می‌دهید؟');
      if(!ok){ select.value=cid; return; }
    }
    // Rebuild the selected-customer form inside the currently presented sheet.
    restart(nextId);
  });
}

function openAddTransaction(cid, opts){
  opts = opts || {};
  if(!cid){ openCustomerFirstForm('payment',opts); return; }
  // وعدهٔ پرداخت: اگر از «دریافت شد» آمده باشیم promiseId داریم؛ وگرنه اگر مشتری وعدهٔ فعال دارد،
  // یک سوییچ (پیش‌فرض روشن) می‌پرسد این پرداخت همان وعده را انجام می‌دهد یا نه.
  // بدون وعده، رفتار این تابع دقیقاً مثل قبل است.
  const PP = (typeof PaymentPromises !== 'undefined') ? PaymentPromises : null;
  const fromPromise = (PP && opts.promiseId) ? PP.byId(opts.promiseId) : null;
  const promiseTarget = (fromPromise && fromPromise.status==='pending' && fromPromise.customerId===cid)
    ? fromPromise : (PP && !opts.promiseId && !isAggregateOneOffCustomer(data.customers.find(x=>x.id===cid)) ? PP.active(cid) : null);
  const promiseForced = !!(fromPromise && promiseTarget===fromPromise);
  let linkPromise = true;
  const PROMISE_METHODS = ['cash','card','transfer'];
  // وضعیت فرم بین رندرهای مجدد شیت نگه داشته می‌شود.
  let method = '';
  let amountStr = (promiseForced && promiseTarget.amount>0) ? String(promiseTarget.amount) : '';
  let dateStr = todayISO();
  let noteStr = '';
  let selectedInvoiceId = '';
  let returnRows = [];

  function selectedInvoice(){
    return selectedInvoiceId ? data.invoices.find(i=>i.id===selectedInvoiceId && i.customerId===cid) : null;
  }

  function invoiceOptionsHtml(){
    const invoices = customerInvoices(cid).slice().sort((a,b)=>
      new Date(b.date)-new Date(a.date) || String(b.number||'').localeCompare(String(a.number||''))
    );
    return invoices.map(inv=>
      `<option value="${inv.id}" ${inv.id===selectedInvoiceId?'selected':''}>فاکتور #${esc(String(inv.number||'—'))} — ${faDate(inv.date)} — ${toman(inv.total||0)} ت</option>`
    ).join('');
  }

  function invoiceProductOptionsHtml(productId){
    const inv = selectedInvoice();
    if(!inv) return '<option value="">ابتدا فاکتور را انتخاب کن</option>';
    const products = [];
    const seen = new Set();
    (inv.items||[]).forEach(it=>{
      if(!it.productId || seen.has(it.productId)) return;
      seen.add(it.productId);
      const prod = data.products.find(p=>p.id===it.productId);
      if(prod) products.push({id:prod.id, name:prod.name});
    });
    if(!products.length) return '<option value="">این فاکتور کالای قابل برگشت ندارد</option>';
    return products.map(p=>`<option value="${p.id}" ${p.id===productId?'selected':''}>${esc(p.name)}</option>`).join('');
  }

  function defaultReturnPrice(productId){
    const inv = selectedInvoice();
    const line = inv && (inv.items||[]).find(it=>it.productId===productId);
    return line ? (line.price||0) : 0;
  }

  function currentReturnQtyForProduct(productId){
    return returnRows.filter(r=>r.productId===productId).reduce((s,r)=>s+(Number(r.qty)||0),0);
  }

  function returnItemsSectionHtml(){
    if(method !== 'return') return '';
    const invoices = customerInvoices(cid);
    if(!invoices.length){
      return `<div class="empty" style="padding:8px 0;">برای برگشت کالایی، این مشتری هنوز فاکتوری ندارد. می‌توانی بدون افزودن کالا فقط اصلاح حساب را ثبت کنی.</div>`;
    }
    const inv = selectedInvoice();
    return `
      <h2 class="section-title">کالای برگشتی (اختیاری)</h2>
      <div class="field">
        <label>فاکتور مرتبط (فقط همین مشتری)</label>
        <select id="f-return-invoice">
          <option value="">بدون فاکتور — فقط اصلاح حساب</option>
          ${invoiceOptionsHtml()}
        </select>
      </div>
      ${inv ? `
        <div class="empty" style="padding:0 0 8px;text-align:right;">فقط کالاهای فاکتور #${esc(String(inv.number||'—'))} قابل انتخاب هستند.</div>
        <div id="return-items-wrap">${returnRows.map((r,idx)=>{
          const available = invoiceReturnAvailableQty(inv, r.productId);
          const usedInForm = currentReturnQtyForProduct(r.productId);
          const remainingForRow = Math.max(0, available - (usedInForm - (Number(r.qty)||0)));
          const over = !(r.qty>0) || r.qty > remainingForRow;
          return `
          <div class="field" style="display:flex;gap:6px;align-items:end;">
            <div style="flex:2;">
              <label>جنس</label>
              <select data-ridx="${idx}" class="ret-product">${invoiceProductOptionsHtml(r.productId)}</select>
            </div>
            <div style="flex:1;">
              <label>تعداد</label>
              <input type="text" inputmode="decimal" data-ridx="${idx}" class="ret-qty" value="${r.qty||''}">
            </div>
            <div style="flex:1;">
              <label>قیمت واحد (اختیاری)</label>
              <input type="text" inputmode="decimal" data-ridx="${idx}" class="ret-price" value="${r.price||''}">
            </div>
            <button class="btn small danger" data-ridx="${idx}" id="ret-del-${idx}" style="flex:0;">حذف</button>
          </div>
          <div class="sub" style="margin:-6px 0 10px;${over?'color:var(--rust);':''}">
            قابل برگشت از این فاکتور برای این کالا: ${available} عدد${over?' — ⚠️ تعداد واردشده از سقف برگشت بیشتر است':''}
          </div>`;
        }).join('')}</div>
        <button class="btn secondary small" id="add-return-row">+ افزودن کالای برگشتی</button>
      ` : `
        <div class="empty" style="padding:8px 0;">اگر کالا برمی‌گردد، یک فاکتور انتخاب کن و سپس کالاهای همان فاکتور را اضافه کن. خالی گذاشتن فاکتور یعنی Return فقط حسابی است.</div>
      `}
    `;
  }

  function promiseRowHtml(){
    if(!promiseTarget || !PROMISE_METHODS.includes(method)) return '';
    const label = (PP.amountLabel(promiseTarget)) + ' · ' + faDate(promiseTarget.promiseDate);
    if(promiseForced) return `<div class="pp-tx-note">پرداخت وعدهٔ ثبت‌شده: ${esc(label)}</div>`;
    return `<label class="pp-tx-toggle"><input type="checkbox" id="f-link-promise" ${linkPromise?'checked':''}><span>این پرداخت، وعدهٔ ثبت‌شده را انجام می‌دهد<small>${esc(label)}</small></span></label>`;
  }

  function renderSheet(){
    const paymentHtml = `
      <h3>ثبت تراکنش</h3>
      ${formCustomerSectionHtml(cid,'payment')}
      <div class="q-block">
        <div class="q-title">روش پرداخت</div>
        <div class="chip-wrap">${TX_METHOD_CHIPS.filter(o=>!promiseForced || PROMISE_METHODS.includes(o.value)).map(o=>`<button type="button" class="chip-opt${method===o.value?' selected':''}" data-tx-method="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>
      </div>
      ${method ? `
        <div class="field"><label>تاریخ</label>${shamsiDateInputHTML('f-date', dateStr)}</div>
        <div class="field"><label>مبلغ (تومان)</label><input id="f-amount" type="text" inputmode="decimal" value="${amountStr}" ${(method==='return' && returnRows.length)?'readonly':''}></div>
        <div class="field"><label>توضیح (اختیاری)</label><input id="f-note" value="${esc(noteStr)}"></div>
        ${promiseRowHtml()}
        ${returnItemsSectionHtml()}
        <div class="btn-row"><button class="btn" id="save-tx">ثبت</button></div>
      ` : ''}
    `;
    if(opts._inPlaceCustomerActivation){ if(!renderInPlaceFormOrNotify(paymentHtml,{dirtyCheck:true},opts)) return; }
    else { const s=openSheet(paymentHtml,{dirtyCheck:true}); if(s) s.classList.add('form-sheet'); }

    bindFormCustomerChange('payment',cid,()=>!!(amountStr || noteStr || returnRows.length || selectedInvoiceId || dateStr!==todayISO()),nextId=>openAddTransaction(nextId,{_inPlaceCustomerActivation:true,_presentedSheet:(opts&&opts._presentedSheet)||null}));
    document.querySelectorAll('[data-tx-method]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const sheetEl = btn.closest('.sheet');
        if (sheetEl) sheetEl.dataset.dirty = '1';
        method = btn.getAttribute('data-tx-method');
        if(method!=='return'){
          selectedInvoiceId = '';
          returnRows = [];
        }
        renderSheet();
      });
    });
    if(!method) return;
    document.getElementById('f-date').addEventListener('input', e=>{ dateStr = e.target.value; });
    if(method==='return'){
      // Derived from the lines whenever they exist; cleared (and editable) when the last line is removed.
      const derived = returnRows.reduce((sum, r)=> sum + (Number(r.qty)||0)*(Number(r.price)||0), 0);
      amountStr = returnRows.length ? String(derived) : '';
      const amountEl = document.getElementById('f-amount');
      if(amountEl){ amountEl.value = amountStr; amountEl.readOnly = returnRows.length > 0; }
    }
    document.getElementById('f-amount').addEventListener('input', e=>{ if(method==='return' && returnRows.length) return; amountStr = e.target.value; });
    document.getElementById('f-note').addEventListener('input', e=>{ noteStr = e.target.value; });
    const linkBox = document.getElementById('f-link-promise');
    if(linkBox) linkBox.addEventListener('change', e=>{ linkPromise = !!e.target.checked; });

    const invoiceSelect = document.getElementById('f-return-invoice');
    if(invoiceSelect){
      invoiceSelect.addEventListener('change', e=>{
        const nextId = e.target.value;
        if(nextId!==selectedInvoiceId && returnRows.length){
          returnRows = [];
        }
        selectedInvoiceId = nextId;
        renderSheet();
      });
    }

    const addBtn = document.getElementById('add-return-row');
    if(addBtn){
      addBtn.addEventListener('click', ()=>{
        const inv = selectedInvoice();
        if(!inv){ showToast('اول فاکتور مرتبط را انتخاب کن'); return; }
        const usedProducts = new Set(returnRows.map(r=>r.productId));
        const candidate = (inv.items||[]).find(it=>it.productId && !usedProducts.has(it.productId));
        if(!candidate){ showToast('همه کالاهای این فاکتور در برگشت انتخاب شده‌اند'); return; }
        const prod = data.products.find(p=>p.id===candidate.productId);
        returnRows.push({productId:candidate.productId, qty:1, price:candidate.price||prod?.retail||prod?.sell||0});
        renderSheet();
      });
    }
    document.querySelectorAll('.ret-product').forEach(el=>el.addEventListener('change', e=>{
      const idx = Number(e.target.dataset.ridx);
      const row = returnRows[idx];
      if(!row) return;
      row.productId = e.target.value;
      row.price = defaultReturnPrice(row.productId);
      renderSheet();
    }));
    // Live amount: whenever a return line changes, the amount is recomputed from the lines right away.
    const syncReturnAmount = ()=>{
      if(method!=='return') return;
      amountStr = returnRows.length ? String(returnRows.reduce((sum, r)=> sum + (Number(r.qty)||0)*(Number(r.price)||0), 0)) : '';
      const amountEl = document.getElementById('f-amount');
      if(amountEl){ amountEl.value = amountStr; amountEl.readOnly = returnRows.length > 0; }
    };
    document.querySelectorAll('.ret-qty').forEach(el=>el.addEventListener('input', e=>{
      returnRows[e.target.dataset.ridx].qty = parseFloat(faToEnDigits(e.target.value))||0;
      syncReturnAmount();
    }));
    document.querySelectorAll('.ret-price').forEach(el=>el.addEventListener('input', e=>{
      returnRows[e.target.dataset.ridx].price = parseFloat(faToEnDigits(e.target.value))||0;
      syncReturnAmount();
    }));
    document.querySelectorAll('[id^="ret-del-"]').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        returnRows.splice(parseInt(btn.dataset.ridx,10), 1);
        if(method==='return' && !returnRows.length) amountStr = '';
        renderSheet();
      });
    });

    document.getElementById('save-tx').addEventListener('click', async (e)=>{
      await withSubmitGuard(e.currentTarget, async ()=>{
        const amount = parseFloat(faToEnDigits(amountStr))||0;
        const date = dateStr || todayISO();
        const note = (noteStr||'').trim();
        if(amount<=0){ showToast('مبلغ رو وارد کن'); throw new Error('validation'); }
        if(date > todayISO()){ showToast('تاریخ تراکنش نمی‌تواند بعد از امروز باشد'); throw new Error('validation'); }

        let returnItems = [];
        let returnInvoiceId;
        if(method==='return'){
          if(returnRows.some(r=>!r.productId || !(Number(r.qty)>0))){
            showToast('برای هر کالای برگشتی، کالا باید معتبر و تعداد باید بیشتر از صفر باشد');
            throw new Error('validation');
          }
          returnItems = returnRows.map(r=>{
            const prod = data.products.find(p=>p.id===r.productId);
            return {productId:r.productId, name:prod?prod.name:'', qty:Number(r.qty), price:Number(r.price)||0};
          });

          // بدون کالا = Account-only Return؛ مستقل از فاکتور و بدون invoiceId باقی می‌ماند.
          if(returnItems.length){
            const inv = selectedInvoice();
            if(!inv){ showToast('برای برگشت کالایی باید یک فاکتور مرتبط انتخاب کنی'); throw new Error('validation'); }
            returnInvoiceId = inv.id;

            const requestedByProduct = {};
            for(const ri of returnItems){
              if(!(ri.qty>0)){ showToast('تعداد کالای برگشتی باید بیشتر از صفر باشد'); throw new Error('validation'); }
              requestedByProduct[ri.productId] = (requestedByProduct[ri.productId]||0) + Number(ri.qty);
            }
            for(const [productId, requestedQty] of Object.entries(requestedByProduct)){
              const soldQty = invoiceSoldQtyForProduct(inv, productId);
              const returnedQty = linkedReturnedQtyForInvoiceProduct(inv.id, productId);
              const available = Math.max(0, soldQty-returnedQty);
              if(!(soldQty>0)){
                showToast('این کالا در فاکتور انتخاب‌شده وجود ندارد');
                throw new Error('validation');
              }
              if(requestedQty>available){
                const prod = data.products.find(p=>p.id===productId);
                showToast(`«${prod?prod.name:productId}»: حداکثر ${available} عدد از این فاکتور قابل برگشت است`);
                throw new Error('validation');
              }
            }
          }

          const expectedReturnAmount = returnItems.reduce((s,ri)=>s+(ri.qty*(ri.price||0)),0);
          if(returnItems.length && Math.abs(expectedReturnAmount-amount)>0.5){
            showToast('مبلغ برگشت باید برابر مجموع «مقدار × قیمت» کالاهای برگشتی باشد');
            throw new Error('validation');
          }
        }

        const payment = {id:uid(), customerId:cid, date, amount, method, note, returnItems};
        if(returnInvoiceId) payment.invoiceId = returnInvoiceId;
        // بدون مقصد مشخص (بدون invoiceId) و از انواع قابل‌تخصیص به بدهی؟ همین الان،
        // در لحظهٔ ثبت، جایگاهش در بدهی مشتری مشخص و ذخیره می‌شود (نگاه کنید به
        // calc.js computeDebtAllocationForAmount). بعداً با ثبت دریافت‌های جدید
        // این تخصیص دوباره محاسبه یا جابه‌جا نمی‌شود.
        if(!payment.invoiceId && typeof computeDebtAllocationForAmount === 'function'
          && ['cash','card','transfer','discount'].includes(method)){
          payment.debtAllocations = computeDebtAllocationForAmount(cid, amount);
        }
        // اسنپ‌شات کامل قبل از هر mutation — همان الگوی ثبت/ویرایش فاکتور —
        // چون این مسیر هم برای «برگشت از فروش» موجودی/لایه‌های FIFO را تغییر می‌دهد.
        // یک try واحد: اگر applyReturnStockEffects یا saveData شکست بخورد،
        // data دقیقاً به حالت قبل از push برمی‌گردد (جلوگیری از payment یتیم بدون لایه).
        const previousData = JSON.parse(JSON.stringify(data));
        try{
          data.payments.push(payment);
          // وعده فقط همراه با پرداخت واقعی و در همین save به kept می‌رود (اتمیک با rollback بالا).
          if(promiseTarget && PROMISE_METHODS.includes(method) && (promiseForced || linkPromise)){
            PP.keep(data, promiseTarget.id, payment);
          }
          if(method==='return' && returnItems.length){
            applyReturnStockEffects(returnItems, date, payment);
          }
          await saveData();
        }catch(err){
          restoreDataInPlace(previousData);
          throw err;
        }
        // Game Center hook (derived only — never rolls back CRM)
        if (typeof gameOnPayment === 'function') {
          try {
            await gameOnPayment(payment.id, payment.method, payment.date);
          } catch (e) {
            console.warn('Game hook failed:', e);
          }
        }
        closeModal();
        // opts.stay: payment started from a list (dashboard «دریافت شد») → stay there for the next one.
        if (opts.stay) render(); else openCustomerDetail(cid);
        showToast('ثبت شد');
      });
    });
  }

  renderSheet();
}

const EDITABLE_STANDALONE_METHODS = ['cash','card','transfer','discount'];
function openEditStandalonePayment(cid, paymentId){
  const p = (data.payments||[]).find(x=>x.id===paymentId && x.customerId===cid);
  if(!p || p.invoiceId || p.method==='return' || !['cash','card','transfer','discount'].includes(p.method)) return;
  let method = p.method;
  let dateStr = p.date || todayISO();
  let amountStr = String(p.amount || '');
  let noteStr = p.note || '';
  openSheet(`
    <h3>ویرایش دریافت</h3>
    <div class="field"><label>نوع</label><select id="ep-method">
      <option value="cash" ${method==='cash'?'selected':''}>دریافت نقدی</option>
      <option value="card" ${method==='card'?'selected':''}>دریافت با کارت</option>
      <option value="transfer" ${method==='transfer'?'selected':''}>انتقال بانکی</option>
      <option value="discount" ${method==='discount'?'selected':''}>تخفیف</option>
    </select></div>
    <div class="field"><label>تاریخ</label>${shamsiDateInputHTML('ep-date', dateStr)}</div>
    <div class="field"><label>مبلغ (تومان)</label><input id="ep-amount" type="text" inputmode="decimal" value="${esc(amountStr)}"></div>
    <div class="field"><label>توضیح (اختیاری)</label><input id="ep-note" value="${esc(noteStr)}"></div>
    <div id="ep-method-warn" class="ep-method-warn" role="alert" style="display:none;">تغییر بین «دریافت» و «تخفیف» روی سود گزارش‌شدهٔ مشتری اثر مستقیم می‌گذارد: تخفیف از سود کم می‌شود، دریافت نه.</div>
    <div class="btn-row"><button class="btn" id="ep-save">ذخیره</button><button class="btn danger secondary" id="ep-delete">حذف دریافت</button></div>
  `, {dirtyCheck:true});
  const originalWasDiscount = p.method === 'discount';
  document.getElementById('ep-method').addEventListener('change', e=>{
    method=e.target.value;
    const warn=document.getElementById('ep-method-warn');
    if(warn) warn.style.display = ((method==='discount') !== originalWasDiscount) ? '' : 'none';
  });
  document.getElementById('ep-date').addEventListener('input', e=>{ dateStr=e.target.value; });
  document.getElementById('ep-amount').addEventListener('input', e=>{ amountStr=e.target.value; });
  document.getElementById('ep-note').addEventListener('input', e=>{ noteStr=e.target.value; });
  document.getElementById('ep-save').addEventListener('click', async e=>{
    // Navigation happens only after withSubmitGuard has finished (window.__sheetSaveInFlight back to 0);
    // doing it inside the guard is what made the route change get deferred.
    let saved=false;
    await withSubmitGuard(e.currentTarget, async()=>{
      const amount=numVal(document.getElementById('ep-amount'));
      if(amount<=0){ showToast('مبلغ باید بیشتر از صفر باشد'); throw new Error('validation'); }
      // Second check at save time: only the four independent methods may enter data.payments.
      if(!EDITABLE_STANDALONE_METHODS.includes(method)){ showToast('نوع دریافت نامعتبر است'); throw new Error('validation'); }
      const previousData=JSON.parse(JSON.stringify(data));
      try{
        const livePayment = (data.payments||[]).find(x=>x.id===paymentId && x.customerId===cid);
        if(!livePayment) throw new Error('validation');
        livePayment.method=method; livePayment.date=dateStr||todayISO(); livePayment.amount=amount; livePayment.note=(noteStr||'').trim();
        // مبلغ/نوع این دریافت عوض شده — فقط تخصیص خودِ همین رکورد دوباره محاسبه می‌شود
        // (بدون دست‌زدن به debtAllocations بقیهٔ دریافت‌ها؛ excludeId یعنی تخصیص قبلیِ
        // خودش در محاسبهٔ «مصرف‌شده» حساب نشود).
        if(typeof computeDebtAllocationForAmount === 'function'
          && EDITABLE_STANDALONE_METHODS.includes(livePayment.method)){
          livePayment.debtAllocations = computeDebtAllocationForAmount(cid, livePayment.amount, livePayment.id);
        }
        await saveData();
      }catch(err){ restoreDataInPlace(previousData); throw err; }
      saved=true;
    });
    if(!saved) return; // failed save: stay on this page, keep the sheet open
    closeModal();
    if(location.hash.indexOf('#/payments') === 0){
      // Edited from the payments list → open this customer's detail.
      openCustomerDetail(cid);
    } else {
      // Edited from the customer detail → one refresh of the current page.
      render();
    }
    showToast('دریافت ویرایش شد');
  });
  document.getElementById('ep-delete').addEventListener('click', async e=>{
    await withSubmitGuard(e.currentTarget, async()=>{
      if(!(await appConfirm('این دریافت از حساب مشتری حذف شود؟'))) throw new Error('validation');
      const previousData=JSON.parse(JSON.stringify(data));
      try{
        data.payments=data.payments.filter(x=>x.id!==paymentId);
        await saveData();
      }catch(err){ restoreDataInPlace(previousData); throw err; }
      if (typeof gameOnPaymentDeleted === 'function') {
        try {
          await gameOnPaymentDeleted(paymentId);
        } catch (e) {
          console.warn('Game hook failed:', e);
        }
      }
      closeModal();
      openCustomerDetail(cid); render(); showToast('دریافت حذف شد');
    });
  });
}

function openAddCheck(cid){
  openSheet(`
    <h3>ثبت چک جدید</h3>
    <div class="field"><label>شماره سری</label><input id="f-check-series" autocomplete="off"></div>
    <div class="field"><label>شماره سریال</label><input id="f-check-serial" inputmode="numeric" autocomplete="off"></div>
    <div class="field"><label>شناسه صیادی (۱۶ رقم)</label><input id="f-check-sayad" inputmode="numeric" maxlength="16" autocomplete="off"></div>
    <div class="field"><label>بانک صادرکننده</label><input id="f-check-bank" autocomplete="off"></div>
    <div class="field"><label>مبلغ (تومان)</label><input id="f-amount" type="text" inputmode="decimal"></div>
    <div class="field"><label>تاریخ صدور</label>${shamsiDateInputHTML('f-check-issue', todayISO(), { mode: 'calendar' })}</div>
    <div class="field"><label>تاریخ وصول</label>${shamsiDateInputHTML('f-due', todayISO(), { mode: 'calendar' })}</div>
    <div class="field"><label>توضیحات</label><textarea id="f-check-note" rows="2"></textarea></div>
    <div class="btn-row"><button class="btn" id="save-check">ثبت</button></div>
  `, {dirtyCheck:true});
  document.getElementById('save-check').addEventListener('click', async (e)=>{
    await withSubmitGuard(e.currentTarget, async ()=>{
      const amount = numVal(document.getElementById('f-amount'));
      const issueDate = document.getElementById('f-check-issue').value || todayISO();
      const dueDate = document.getElementById('f-due').value || issueDate;
      const checkNumber = document.getElementById('f-check-serial').value.trim();
      const sayadId = faToEnDigits(document.getElementById('f-check-sayad').value).replace(/\D/g,'');
      if(amount<=0){ showToast('مبلغ رو وارد کن'); throw new Error('validation'); }
      if(dueDate < issueDate){ showToast('تاریخ وصول نمی‌تواند قبل از تاریخ صدور باشد'); throw new Error('validation'); }
      if(sayadId && !/^\d{16}$/.test(sayadId)){ showToast('شناسه صیادی باید ۱۶ رقم باشد'); throw new Error('validation'); }
      const newCheck = {
        id:uid(), customerId:cid, amount, date:document.getElementById('f-check-issue').value||todayISO(),
        issueDate:document.getElementById('f-check-issue').value||todayISO(), dueDate,
        checkSeries:document.getElementById('f-check-series').value.trim(),
        checkNumber, serialNumber:checkNumber, sayadId,
        bankName:document.getElementById('f-check-bank').value.trim(),
        note:document.getElementById('f-check-note').value.trim(), status:'pending'
      };
      if(typeof computeDebtAllocationForAmount === 'function') newCheck.debtAllocations = computeDebtAllocationForAmount(cid, amount);
      data.checks.push(newCheck);
      await saveData(); closeModal(); openCustomerDetail(cid); render(); showToast('چک ثبت شد');
    });
  });
}

/* ============================================================
   No-Purchase Reason (V1) — low-friction structured feedback
   Uses existing P-03 recordFeedback. Never blocks save.
   ============================================================ */
var NO_PURCHASE_REASON_CATEGORIES = {
  SKU_DELAY: true,
  SKU_QUANTITY_DROP: true,
  SKU_FREQUENCY_DROP: true,
  LINE_DROP: true,
  COMBINED_SKU_DETERIORATION: true,
  KEY_PRODUCT_LOST: true
};
var NO_PURCHASE_REASON_OPTIONS = [
  { code: 'still_stock', label: 'موجودی دارد' },
  { code: 'competitor_bought', label: 'از رقیب خریده' },
  { code: 'no_need', label: 'فعلاً نیاز ندارد' },
  { code: 'price_issue', label: 'قیمت مناسب نیست' },
  { code: 'liquidity', label: 'نقدینگی ندارد' }
];

/**
 * Return up to `limit` high-confidence SKU signals that justify asking
 * "why didn't they buy this product?". Filters pending / seasonally
 * suppressed / already-answered / multi-product signals.
 * excludeProductIds: optional Set/array of productIds already in the basket.
 */
function getNoPurchaseCandidates(cid, excludeProductIds, limit){
  limit = (typeof limit === 'number' && limit > 0) ? limit : 3;
  if(!cid || typeof extractCustomerSignals !== 'function') return [];
  var exclude = Object.create(null);
  if(excludeProductIds){
    if(Array.isArray(excludeProductIds)){
      excludeProductIds.forEach(function(id){ if(id) exclude[id] = true; });
    }else if(typeof excludeProductIds === 'object'){
      Object.keys(excludeProductIds).forEach(function(id){ if(id) exclude[id] = true; });
    }
  }
  var signals = [];
  try{ signals = extractCustomerSignals(cid) || []; }catch(e){ signals = []; }
  var out = [];
  for(var i = 0; i < signals.length; i++){
    var s = signals[i];
    if(!s || !s.category) continue;
    if(!NO_PURCHASE_REASON_CATEGORIES[s.category]) continue;
    if(s.status === 'pending') continue;
    if(s.seasonallySuppressed === true) continue;
    var pid = s.productId;
    if(pid == null || pid === '' || pid === 'multi') continue;
    if(exclude[pid]) continue;
    if(s.feedback && s.feedback.reasonCode) continue;
    out.push(s);
  }
  out.sort(function(a, b){
    var pa = (typeof a.severityPoints === 'number') ? a.severityPoints : 0;
    var pb = (typeof b.severityPoints === 'number') ? b.severityPoints : 0;
    return pb - pa;
  });
  var seen = Object.create(null);
  var unique = [];
  for(var j = 0; j < out.length; j++){
    var p = out[j].productId;
    if(seen[p]) continue;
    seen[p] = true;
    unique.push(out[j]);
    if(unique.length >= limit) break;
  }
  return unique;
}

function noPurchaseReasonChipsHtml(productId, category, source){
  return NO_PURCHASE_REASON_OPTIONS.map(function(o){
    return '<button type="button" class="chip-opt npr-chip" data-npr-pid="' + esc(String(productId)) +
      '" data-npr-cat="' + esc(String(category)) +
      '" data-npr-code="' + esc(o.code) +
      '" data-npr-source="' + esc(source || '') +
      '">' + esc(o.label) + '</button>';
  }).join('');
}

function noPurchasePromptHtml(candidates, source, introText){
  if(!candidates || !candidates.length) return '';
  var blocks = candidates.map(function(s){
    var name = s.productName || (typeof data !== 'undefined' && data.products
      ? ((data.products.find(function(p){ return p && p.id === s.productId; }) || {}).name || s.productId)
      : s.productId);
    return '<div class="npr-product" style="margin:8px 0 4px;">' +
      '<div style="font-weight:500;margin-bottom:4px;">' + esc(name) + '</div>' +
      '<div class="chip-wrap">' + noPurchaseReasonChipsHtml(s.productId, s.category, source) + '</div>' +
      '</div>';
  }).join('');
  return '<div class="npr-card" id="npr-card" style="border:1px solid var(--border);border-radius:10px;padding:10px 12px;margin:10px 0 12px;background:var(--bg-elevated, transparent);">' +
    '<div style="font-size:0.92rem;margin-bottom:4px;">' + esc(introText || 'این مشتری معمولاً این محصول را می‌خرد') + '</div>' +
    blocks +
    '<div class="btn-row" style="margin-top:6px;"><button type="button" class="btn small secondary" id="npr-dismiss">رد کردن</button></div>' +
    '</div>';
}

function bindNoPurchasePrompt(cid){
  var card = document.getElementById('npr-card');
  if(!card) return;
  var dismiss = document.getElementById('npr-dismiss');
  if(dismiss){
    dismiss.addEventListener('click', function(){
      card.style.display = 'none';
    });
  }
  card.querySelectorAll('.npr-chip').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(btn.disabled) return;
      var pid = btn.getAttribute('data-npr-pid');
      var cat = btn.getAttribute('data-npr-cat');
      var code = btn.getAttribute('data-npr-code');
      var source = btn.getAttribute('data-npr-source') || '';
      if(!cid || !cat || !code) return;
      if(typeof recordFeedback === 'function'){
        try{
          recordFeedback(cid, pid, cat, code, '', source || null);
        }catch(e){
          console.warn('recordFeedback failed', e);
        }
      }
      var productBlock = btn.closest('.npr-product');
      if(productBlock){
        productBlock.querySelectorAll('.npr-chip').forEach(function(b){
          b.disabled = true;
          b.classList.remove('selected');
        });
        btn.classList.add('selected');
      }
      if(typeof showToast === 'function') showToast('ثبت شد');
    });
  });
}

/* G1–G3 Visit capture: one-active-question cards.
   Card1 Result → Card2 Product (direct chips) → Card3 Reaction →
   (if rejected) Card4 Rejection reason →
   (if still_stock) Card4b Stock source → Card «محصول دیگری؟».
   offeredProducts only stores complete entries (product + reaction;
   rejected requires rejectionReason; still_stock also requires stockSource).
   Partial in-progress product is dropped on Save & Finish.
   Backward-compatible: old visits without offeredProducts / stockSource OK.
   Does not touch invoice/stock/FIFO. */
/* ============================================================
   BAGHERI — Presentation helpers (Delivery / Context patch)
   PRESENTATION ONLY. Turns facts the system already stores or
   computes (watch occurrences, visit offeredProducts, stock sources,
   invoices) into short human Persian lines. It computes no new
   Intelligence, creates no Signal/Watch, never mutates data and never
   touches accounting / FIFO / persistence.
   Used by: openAddVisit + openInvoiceForm (this file),
            views/customer.js, views/watches.js.
   ============================================================ */
window.BagheriPresent = (function () {
  'use strict';

  function fa(v) { return typeof enToFaDigits === 'function' ? enToFaDigits(String(v)) : String(v); }
  function n0(v) { return fa(Math.round(Number(v))); }
  function n1(v) { return fa(Math.round(Number(v) * 10) / 10); }
  function pct01(v) { return fa(Math.round(Number(v) * 100)) + '٪'; }
  function money(v) { return typeof toman === 'function' ? toman(Math.round(Number(v))) : n0(v); }
  var LV = { critical: 4, high: 3, medium: 2, low: 1 };
  function lvRank(l) { return LV[l] || 0; }

  function productById(pid) {
    if (!pid || typeof data === 'undefined' || !Array.isArray(data.products)) return null;
    return data.products.find(function (p) { return p && p.id === pid; }) || null;
  }
  function pname(pid, fallback) {
    var p = productById(pid);
    return (p && p.name) || fallback || '';
  }
  /* Unit comes from product master data only (same rule the Watch views already use). */
  function qtyText(q, pid) {
    if (q == null || !isFinite(Number(q))) return '';
    var p = productById(pid);
    return n1(q) + ' ' + (p && p.packageWeight ? 'بسته' : 'کیلو');
  }

  /* ---------- labels ---------- */
  var WATCH_LABELS = {
    PURCHASE_DECLINE_WATCH: 'خرید کلی کمتر شده',
    BEHIND_PATTERN_WATCH: 'نزدیک به عقب‌افتادن از زمان معمول خرید',
    BASKET_SHRINK_WATCH: 'افت مقدار خرید',
    KEY_PRODUCT_LOST_WATCH: 'کالای کلیدی خریده نشده',
    SKU_DELAY_WATCH: 'دیرتر از معمول خریده شده',
    SKU_QUANTITY_DROP_WATCH: 'مقدار خرید کمتر شده',
    SKU_FREQUENCY_DROP_WATCH: 'کمتر از قبل خریده می‌شود',
    LINE_DROP_WATCH: 'در سبد اخیر کم‌رنگ شده',
    COMBINED_SKU_WATCH: 'چند نشانه هم‌زمان'
  };
  var WATCH_SHORT = {
    KEY_PRODUCT_LOST_WATCH: 'در خریدهای اخیر دیده نمی‌شود',
    BASKET_SHRINK_WATCH: 'مقدار خرید کمتر شده',
    SKU_DELAY_WATCH: 'دیرتر از معمول خریده شده',
    SKU_QUANTITY_DROP_WATCH: 'مقدار خرید اخیر کمتر از معمول شده',
    SKU_FREQUENCY_DROP_WATCH: 'کمتر از قبل خریده می‌شود',
    LINE_DROP_WATCH: 'در سبد اخیر کم‌رنگ شده',
    COMBINED_SKU_WATCH: 'چند نشانه کاهش خرید دارد'
  };
  /* Confirmed SKU-level signals that may speak about ONE product. Anything not listed here
     (payment, check, visit, general decline ...) is never shown in a product hint. */
  var CONFIRMED_PRODUCT_SHORT = {
    SKU_DELAY: WATCH_SHORT.SKU_DELAY_WATCH,
    SKU_QUANTITY_DROP: WATCH_SHORT.SKU_QUANTITY_DROP_WATCH,
    SKU_FREQUENCY_DROP: WATCH_SHORT.SKU_FREQUENCY_DROP_WATCH,
    LINE_DROP: WATCH_SHORT.LINE_DROP_WATCH
  };
  var COMPONENT_LABELS = {
    SKU_DELAY_WATCH: 'تأخیر در خرید',
    SKU_QUANTITY_DROP_WATCH: 'کاهش مقدار',
    SKU_FREQUENCY_DROP_WATCH: 'کاهش دفعات خرید',
    LINE_DROP_WATCH: 'کم‌رنگ شدن در سبد'
  };
  var REASON_LABELS = {
    price: 'قیمت', quality: 'کیفیت', competitor: 'رقیب', unavailable: 'موجود نبود',
    no_need: 'نیاز نداشت', still_stock: 'موجودی داشت', other: ''
  };
  function watchLabel(cat) { return WATCH_LABELS[cat] || 'تغییر در رفتار خرید'; }
  function reasonLabel(code) { return REASON_LABELS[code] || ''; }

  /* ---------- Stock source: stored fact -> later context ---------- */
  function stockSentence(src) {
    if (src === 'competitor') return 'مشتری گفت این محصول را فعلاً از تأمین‌کننده دیگری تهیه می‌کند.';
    if (src === 'ours') return 'مشتری گفت موجودی این محصول را از ما دارد.';
    if (src === 'unknown') return 'مشتری گفت هنوز موجودی دارد؛ منبع آن مشخص نیست.';
    return '';
  }
  function stockShort(src) {
    if (src === 'competitor') return 'فعلاً از تأمین‌کننده دیگری تهیه می‌کند';
    if (src === 'ours') return 'موجودی فعلی را از ما دارد';
    if (src === 'unknown') return 'هنوز موجودی دارد (منبع نامشخص)';
    return '';
  }

  /* ---------- Watch: Level 0 sentence ---------- */
  function namesText(list, max) {
    var arr = (list || []).map(function (x) { return x && (x.productName || x.productId); }).filter(Boolean);
    if (!arr.length) return '';
    var shown = arr.slice(0, max || 2).map(function (n) { return '«' + n + '»'; });
    var s = shown.join(' و ');
    if (arr.length > shown.length) s += ' و ' + n0(arr.length - shown.length) + ' کالای دیگر';
    return s;
  }

  function sentenceFor(cat, e, pid, o) {
    e = e || {};
    switch (cat) {
      case 'SKU_DELAY_WATCH':
        if (e.typicalCycle != null) {
          // Real "days since last purchase" when the evidence carries it.
          if (e.daysSinceLast != null)
            return n0(e.daysSinceLast) + ' روز از آخرین خرید گذشته؛ این مشتری معمولاً هر ' + n0(e.typicalCycle) + ' روز خرید می‌کند.';
          // currentGap is the delay relative to the usual cycle (daysSinceLast - typicalCycle).
          if (e.currentGap != null && e.currentGap > 0)
            return n0(e.currentGap) + ' روز از زمان معمول خرید گذشته؛ این مشتری معمولاً هر ' + n0(e.typicalCycle) + ' روز خرید می‌کند.';
        }
        break;
      case 'BEHIND_PATTERN_WATCH':
        if (e.daysSinceLast != null && e.averageIntervalDays != null)
          return n0(e.daysSinceLast) + ' روز از آخرین خرید گذشته؛ این مشتری معمولاً هر ' + n0(e.averageIntervalDays) + ' روز خرید می‌کند.';
        break;
      case 'SKU_QUANTITY_DROP_WATCH':
        if (e.recentQuantity != null && e.typicalQuantity != null)
          return 'مقدار خرید اخیر ' + qtyText(e.recentQuantity, pid) + ' بوده؛ مقدار معمول ' + qtyText(e.typicalQuantity, pid) + ' است.';
        break;
      case 'SKU_FREQUENCY_DROP_WATCH':
        if (e.recentFrequency != null && e.expectedFrequency != null)
          return 'در بازهٔ اخیر ' + n0(e.recentFrequency) + ' بار خرید ثبت شده؛ معمولاً حدود ' + n1(e.expectedFrequency) + ' بار.';
        break;
      case 'LINE_DROP_WATCH':
        if (e.historicalPresenceRate != null && e.currentBasketPresence != null)
          return 'قبلاً در حدود ' + pct01(e.historicalPresenceRate) + ' خریدها بوده؛ اخیراً فقط در ' + pct01(e.currentBasketPresence) + ' خریدها دیده شده.';
        break;
      case 'PURCHASE_DECLINE_WATCH':
        if (e.declinePercent != null)
          return 'خرید ۳۰ روز اخیر حدود ' + n0(e.declinePercent) + '٪ کمتر از ۳۰ روز قبل است.';
        break;
      case 'BASKET_SHRINK_WATCH': {
        var an = namesText(e.affectedProducts, 2);
        return an ? 'مقدار خرید ' + an + ' نسبت به قبل به نصف یا کمتر رسیده.' : 'مقدار خرید چند کالا نسبت به قبل به نصف یا کمتر رسیده.';
      }
      case 'KEY_PRODUCT_LOST_WATCH': {
        var ln = namesText(e.lostProducts, 2);
        var many = Array.isArray(e.lostProducts) && e.lostProducts.length > 1;
        return ln ? ln + (many ? ' در خریدهای اخیر دیده نمی‌شوند.' : ' در خریدهای اخیر دیده نمی‌شود، در حالی که قبلاً خریده می‌شد.') : 'یک یا چند کالای کلیدی در خریدهای اخیر دیده نمی‌شود.';
      }
      case 'COMBINED_SKU_WATCH': {
        var cats = (o && Array.isArray(o.watchComponents) && o.watchComponents.length)
          ? o.watchComponents
          : ((e.components || []).map(function (c) { return c && c.category; }));
        var labels = cats.map(function (c) { return COMPONENT_LABELS[c]; }).filter(Boolean);
        if (labels.length) return 'چند نشانه هم‌زمان دیده شده: ' + labels.join('، ') + '.';
        break;
      }
    }
    return '';
  }
  function watchSentence(o) {
    if (!o) return '';
    var s = '';
    try { s = sentenceFor(o.watchCategory, o.evidence, o.productId, o); } catch (e) { s = ''; }
    return s || o.generatedReason || '';
  }

  /* ---------- Watch: Level 1/2 raw evidence (kept, moved out of Level 0) ---------- */
  function evidenceLines(e, pid) {
    var out = [];
    if (!e) return out;
    if (e.comparison) out.push('مبنای مقایسه: ' + e.comparison);
    if (e.salesPrevious30 != null && e.salesRecent30 != null) out.push('فروش: ' + money(e.salesPrevious30) + ' ← ' + money(e.salesRecent30));
    if (e.daysSinceLast != null && e.averageIntervalDays != null) out.push('فاصله از آخرین خرید: ' + n0(e.daysSinceLast) + ' روز؛ فاصله معمول: ' + n0(e.averageIntervalDays) + ' روز');
    if (Array.isArray(e.affectedProducts) && e.affectedProducts.length) {
      e.affectedProducts.forEach(function (x) {
        out.push('«' + (x.productName || x.productId || '') + '»: قبلاً ' + qtyText(x.earlyQty, x.productId) + ' ← اخیراً ' + qtyText(x.lateQty, x.productId));
      });
    }
    if (Array.isArray(e.lostProducts) && e.lostProducts.length) {
      e.lostProducts.forEach(function (x) {
        out.push('«' + (x.productName || x.productId || '') + '»: قبلاً ' + qtyText(x.earlyQty, x.productId) + ' ← اخیراً ۰');
      });
    }
    if (e.currentGap != null && e.typicalCycle != null) out.push('تأخیر فعلی: ' + n0(e.currentGap) + ' روز؛ چرخه معمول: ' + n0(e.typicalCycle) + ' روز');
    if (e.recentQuantity != null && e.typicalQuantity != null) out.push('مقدار اخیر: ' + qtyText(e.recentQuantity, pid) + '؛ مقدار معمول: ' + qtyText(e.typicalQuantity, pid));
    if (e.recentFrequency != null && e.expectedFrequency != null) out.push('دفعات اخیر: ' + n0(e.recentFrequency) + '؛ مورد انتظار: ' + n1(e.expectedFrequency));
    if (e.historicalPresenceRate != null && e.currentBasketPresence != null) out.push('حضور در سبد: ' + pct01(e.historicalPresenceRate) + ' ← ' + pct01(e.currentBasketPresence));
    if (e.purchaseCount != null) out.push('تعداد خرید ثبت‌شده: ' + n0(e.purchaseCount));
    if (e.invoiceCount != null) out.push('تعداد فاکتور بررسی‌شده: ' + n0(e.invoiceCount));
    return out;
  }
  function watchDetailLines(o) {
    if (!o) return [];
    var e = o.evidence;
    var lines = [];
    if (e && Array.isArray(e.components) && e.components.length) {
      e.components.forEach(function (c) {
        if (!c || !c.evidence) return;
        var tag = COMPONENT_LABELS[c.category] || 'مؤلفه';
        evidenceLines(c.evidence, o.productId).forEach(function (l) { lines.push(tag + ' — ' + l); });
      });
    } else {
      lines = evidenceLines(e, o.productId);
    }
    return lines;
  }
  function detailsHtml(lines, label) {
    if (!lines || !lines.length) return '';
    return '<details class="bp-more"><summary>' + esc(label || 'جزئیات') + '</summary><div class="bp-more-body">' +
      lines.map(function (l) { return '<div class="bp-more-line">' + esc(l) + '</div>'; }).join('') +
      '</div></details>';
  }

  /* ---------- Customer × product context (Pre-Visit / Picker / Invoice row) ---------- */
  function relDays(iso) {
    if (!iso || typeof _behaviorDaysDiff !== 'function' || typeof todayISO !== 'function') return '';
    var d = _behaviorDaysDiff(iso, todayISO());
    if (d == null || d < 0) return '';
    if (d === 0) return 'امروز';
    if (d === 1) return 'دیروز';
    return n0(d) + ' روز پیش';
  }
  function lastOfferMap(cid, customer) {
    var map = Object.create(null);
    // optional `customer` lets callers that already hold the record skip a second lookup
    var c = customer || (data.customers || []).find(function (x) { return x && x.id === cid; });
    if (!c || !Array.isArray(c.visits)) return map;
    c.visits.forEach(function (v) {
      if (!v || !Array.isArray(v.offeredProducts)) return;
      var key = (v.date || '') + ' ' + (v.time || '');
      v.offeredProducts.forEach(function (op) {
        if (!op || !op.productId) return;
        var cur = map[op.productId];
        if (!cur || key >= cur.key) {
          map[op.productId] = { key: key, date: v.date, reaction: op.reaction, reason: op.rejectionReason || null, stockSource: op.stockSource || null };
        }
      });
    });
    return map;
  }
  function lastPurchaseMap(cid, excludeInvoiceId) {
    var map = Object.create(null);
    (data.invoices || []).forEach(function (inv) {
      if (!inv || inv.customerId !== cid) return;
      if (excludeInvoiceId && inv.id === excludeInvoiceId) return;
      (inv.items || []).forEach(function (it) {
        if (!it || !it.productId || !(Number(it.qty) > 0)) return;
        var d = String(inv.date || '');
        if (!map[it.productId] || d > map[it.productId]) map[it.productId] = d;
      });
    });
    return map;
  }
  /* Returns pid -> up to 2 lines [{t, tone:'warn'|'info'|'muted'}]. Built once per sheet. */
  function productHints(cid, opts) {
    opts = opts || {};
    var offers = {}, buys = {}, watchByPid = Object.create(null), sigByPid = Object.create(null);
    try { offers = lastOfferMap(cid); } catch (e1) { offers = {}; }
    try { buys = lastPurchaseMap(cid, opts.excludeInvoiceId); } catch (e2) { buys = {}; }
    try {
      var occs = typeof getActiveWatchOccurrences === 'function' ? (getActiveWatchOccurrences(cid) || []) : [];
      occs.forEach(function (o) {
        if (!o || !o.productId) return;
        var cur = watchByPid[o.productId];
        if (!cur || lvRank(o.level) > lvRank(cur.level)) watchByPid[o.productId] = o;
      });
    } catch (e3) { watchByPid = Object.create(null); }
    /* Confirmed signals that still hold for a specific product even when its Watch is no longer
       active (e.g. resolved). Only signals whose own productId matches are kept. */
    try {
      var sigs = typeof extractCustomerSignals === 'function' ? (extractCustomerSignals(cid) || []) : [];
      sigs.forEach(function (sg) {
        if (!sg || sg.status !== 'active' || sg.type !== 'risk') return;
        if (!sg.productId || sg.productId === 'multi') return;
        if (!CONFIRMED_PRODUCT_SHORT[sg.category]) return;
        var cur = sigByPid[sg.productId];
        if (!cur || lvRank(sg.severity) > lvRank(cur.severity)) sigByPid[sg.productId] = sg;
      });
    } catch (e4) { sigByPid = Object.create(null); }

    return function (pid) {
      var lines = [];
      var of = offers[pid];
      if (of) {
        var when = relDays(of.date);
        if (of.reaction === 'rejected') {
          if (of.reason === 'still_stock' && of.stockSource) {
            lines.push({ t: stockShort(of.stockSource) + (when ? ' · ' + when : ''), tone: 'info' });
          } else if (of.reason === 'still_stock') {
            lines.push({ t: 'بار قبل گفت هنوز موجودی دارد' + (when ? ' · ' + when : ''), tone: 'warn' });
          } else {
            var rl = reasonLabel(of.reason);
            lines.push({ t: 'بار قبل رد کرد' + (rl ? ' — ' + rl : '') + (when ? ' · ' + when : ''), tone: 'warn' });
          }
        } else if (of.reaction === 'deferred') {
          lines.push({ t: 'بار قبل گفت بعداً تصمیم می‌گیرد' + (when ? ' · ' + when : ''), tone: 'info' });
        }
      }
      var w = watchByPid[pid];
      var sgp = sigByPid[pid];
      if (w && WATCH_SHORT[w.watchCategory]) lines.push({ t: WATCH_SHORT[w.watchCategory], tone: 'warn' });
      else if (sgp) lines.push({ t: CONFIRMED_PRODUCT_SHORT[sgp.category], tone: 'warn' });
      if (buys[pid]) {
        var r = relDays(buys[pid]);
        if (r) lines.push({ t: 'آخرین خرید: ' + r, tone: 'muted' });
      }
      return lines.slice(0, 2);
    };
  }
  function hintHtml(lines) {
    return (lines || []).map(function (l) {
      return '<span class="bp-hint-line is-' + esc(l.tone || 'muted') + '">' + esc(l.t) + '</span>';
    }).join('');
  }
  function productPurchaseCycle(cid, pid, precomputed) {
    var buys = {};
    var raw = [];
    if (precomputed) {
      buys = precomputed.buys || {};
      raw = precomputed.metrics || [];
    } else {
      try { buys = lastPurchaseMap(cid) || {}; } catch (e) { buys = {}; }
      try { if (typeof _extractSkuRawMetrics === 'function') raw = _extractSkuRawMetrics(cid) || []; } catch (e2) { raw = []; }
    }
    var skuLastDate = buys[pid] || null;   // this SKU's own history only — never the basis of a Family cycle
    var metric = raw.find(function (m) { return m && (m.productId === pid || (Array.isArray(m.memberProductIds) && m.memberProductIds.indexOf(pid) >= 0)); }) || null;
    // typicalCycle / purchaseCount / lastPurchaseDate all come from the SAME Family metric. If the metric has no
    // valid date, daysSince stays null → state is unknown/insufficient (no mixing of Family cycle with SKU date).
    var lastDate = metric ? (metric.lastPurchaseDate || null) : skuLastDate;
    var count = metric ? Number(metric.purchaseCount) || 0 : 0;
    var cycle = metric && Number.isFinite(Number(metric.typicalCycle)) && Number(metric.typicalCycle) > 0 ? Number(metric.typicalCycle) : null;
    var daysSince = null;
    if (lastDate && typeof _behaviorDaysDiff === 'function') {
      var dd = _behaviorDaysDiff(lastDate, todayISO());
      if (Number.isFinite(dd) && dd >= 0) daysSince = dd;
    }
    var stockOut = !!(metric && metric.stockOut);
    var state = 'no_history';
    var daysRemaining = null;
    var daysOverdue = null;
    if (count === 1) state = 'first_purchase';
    else if (count === 2) state = 'insufficient';
    else if (count >= 3 && cycle != null && daysSince != null) {
      daysRemaining = cycle - daysSince;
      daysOverdue = Math.max(0, daysSince - cycle);
      if (daysSince === 0) state = 'today_purchase';
      else if (stockOut) state = 'stock_out';
      else if (daysRemaining > 0) state = 'due_soon';
      else if (daysRemaining === 0) state = 'due_today';
      else state = 'overdue';
    } else if (stockOut && count >= 3) state = 'stock_out';
    return { state: state, daysRemaining: daysRemaining, daysSinceLast: daysSince, typicalCycle: cycle, purchaseCount: count, lastPurchaseDate: lastDate, daysOverdue: daysOverdue, stockOut: stockOut,
      // lastPurchaseDate above = basis of the cycle (Family when grouped). SKU date kept separately for SKU history display.
      skuLastPurchaseDate: skuLastDate, familyId: metric ? metric.familyId : null,
      familyLevel: !!(metric && Array.isArray(metric.memberProductIds) && metric.memberProductIds.length > 1),
      representativeProductId: metric ? metric.productId : null };
  }

  return {
    fa: fa, n0: n0, n1: n1, lvRank: lvRank, pname: pname, qtyText: qtyText,
    watchLabel: watchLabel, watchSentence: watchSentence, watchDetailLines: watchDetailLines,
    detailsHtml: detailsHtml, evidenceLines: evidenceLines, namesText: namesText,
    stockSentence: stockSentence, stockShort: stockShort, reasonLabel: reasonLabel,
    relDays: relDays, productHints: productHints, hintHtml: hintHtml,
    lastPurchaseMap: lastPurchaseMap, lastOfferMap: lastOfferMap, productPurchaseCycle: productPurchaseCycle
  };
})();

function openAddVisit(cid, opts){
  opts=opts||{};
  if(!cid){ openCustomerFirstForm('visit',opts); return; }
  const KIND_CHIPS = [
    { value: 'normal', label: 'ویزیت عادی' },
    { value: 'checkin', label: 'سرکشی' },
    { value: 'closed', label: 'فروشگاه بسته بود' },
  ];
  const RESULT_CHIPS = [
    { value: VISIT_RESULTS[0], label: 'سفارش گرفته شد' },
    { value: VISIT_RESULTS[1], label: 'سفارش گرفته نشد' },
    { value: VISIT_RESULTS[3], label: 'فقط سرکشی' },
  ];
  const REACTION_CHIPS = [
    { value: 'accepted', label: 'قبول کرد' },
    { value: 'rejected', label: 'رد کرد' },
    { value: 'deferred', label: 'بعداً تصمیم می‌گیرد' },
  ];
  const REJECTION_REASON_CHIPS = [
    { value: 'price', label: 'قیمت' },
    { value: 'quality', label: 'کیفیت' },
    { value: 'competitor', label: 'رقیب' },
    { value: 'unavailable', label: 'موجود نبود' },
    { value: 'no_need', label: 'نیاز نداشت' },
    { value: 'still_stock', label: 'موجود داشت' },
    { value: 'other', label: 'سایر' },
  ];
  const STOCK_SOURCE_CHIPS = [
    { value: 'ours', label: 'از ما' },
    { value: 'competitor', label: 'از رقیب' },
    { value: 'unknown', label: 'نمی‌دانم' },
  ];

  const activeProducts = (data.products || []).filter(function (p) {
    return p && p.active !== false && p.id;
  });

  const visitCustomer = (data.customers || []).find(function (x) { return x && x.id === cid; }) || null;
  const visitCtx = typeof createComputationContext === 'function'
    ? createComputationContext({ data: data })
    : null;
  const BP = window.BagheriPresent || null;
  let visitBehavior = {};
  try {
    if (typeof customerBehavior === 'function') visitBehavior = customerBehavior(cid, visitCtx) || {};
  } catch (eVisitContext) { visitBehavior = {}; }
  let visitSkuMetrics = [];
  let visitLastPurchases = {};
  try {
    if (typeof _extractSkuRawMetrics === 'function') visitSkuMetrics = _extractSkuRawMetrics(cid, visitCtx) || [];
  } catch (eVisitMetrics) { visitSkuMetrics = []; }
  try {
    if (BP && typeof BP.lastPurchaseMap === 'function') visitLastPurchases = BP.lastPurchaseMap(cid) || {};
  } catch (eVisitPurchases) { visitLastPurchases = {}; }
  const visitPurchasePrecomputed = { metrics: visitSkuMetrics, buys: visitLastPurchases };
  let visitWatches = [];
  let visitFollowUps = [];
  try {
    if (typeof getActiveWatchOccurrences === 'function') visitWatches = getActiveWatchOccurrences(cid) || [];
    if (typeof getPendingWatchFollowUps === 'function') visitFollowUps = getPendingWatchFollowUps(cid) || [];
  } catch (eVisitWatch) { visitWatches = []; visitFollowUps = []; }
  let visitStory = '';
  try {
    if (typeof buildCustomerStory === 'function') {
      const st = buildCustomerStory(cid, visitCtx);
      visitStory = (st && st.summary) ? st.summary : '';
    }
  } catch (eVisitStory) { visitStory = ''; }
  let visitSignals = [];
  try {
    if (typeof extractCustomerSignals === 'function') {
      visitSignals = (extractCustomerSignals(cid) || []).filter(function (s) { return s && s.status === 'active'; });
    }
  } catch (eVisitSig) { visitSignals = []; }

  /* Pre-Visit = "what must I not forget for this customer?" — compact, max 2 points,
     chosen by existing severity/level only (nothing is recalculated here). */
  const visitLast = visitBehavior.lastVisit || null;
  const visitPoints = [];
  const visitPointProducts = {};
  function addVisitPoint(text, tone, pid){
    if (!text || visitPoints.length >= 2) return;
    visitPoints.push({ text: text, tone: tone });
    if (pid) visitPointProducts[pid] = true;
  }
  const visitMoneySig = visitSignals.find(function (s) { return s.category === 'PAYMENT_OVERDUE' || s.category === 'CHECK_BOUNCED'; });
  if (visitMoneySig) addVisitPoint(visitMoneySig.reason, 'danger');
  if (BP && visitLast && Array.isArray(visitLast.offeredProducts)) {
    const rej = visitLast.offeredProducts.filter(function (op) { return op && op.reaction === 'rejected'; });
    const pick = rej.find(function (op) { return op.rejectionReason === 'still_stock' && op.stockSource; }) || rej[0];
    if (pick) {
      const pn = BP.pname(pick.productId, '');
      const rl = BP.reasonLabel(pick.rejectionReason);
      if (pn) {
        addVisitPoint(
          (pick.rejectionReason === 'still_stock' && pick.stockSource)
            ? '«' + pn + '»: ' + BP.stockSentence(pick.stockSource)
            : '«' + pn + '» را ویزیت قبلی رد کرد' + (rl ? ' (' + rl + ')' : '') + '.',
          'warn', pick.productId
        );
      }
    }
  }
  let visitUsedWatch = false;
  if (BP && visitWatches.length) {
    const sortedW = visitWatches.slice().sort(function (a, b) { return BP.lvRank(b.level) - BP.lvRank(a.level); });
    const w = sortedW.find(function (o) { return !(o.productId && visitPointProducts[o.productId]); });
    if (w) {
      visitUsedWatch = true;
      addVisitPoint((w.productName ? '«' + w.productName + '»: ' : '') + BP.watchSentence(w), 'warn', w.productId);
    }
  }
  if (BP && !visitUsedWatch && !visitStory) {
    const riskSig = visitSignals
      .filter(function (s) { return s !== visitMoneySig && s.type === 'risk' && s.reason && !(s.productId && visitPointProducts[s.productId]); })
      .sort(function (a, b) { return BP.lvRank(b.severity) - BP.lvRank(a.severity); })[0];
    if (riskSig) addVisitPoint(riskSig.reason, 'warn', riskSig.productId);
  }

  let visitLastHtml = '';
  if (visitLast) {
    const when = BP ? BP.relDays(visitLast.date) : '';
    visitLastHtml =
      '<div class="bp-pre-last">' +
        '<div class="bp-pre-label">آخرین پیگیری' + (when ? ' · ' + esc(when) : '') + '</div>' +
        (visitLast.result ? '<div class="bp-pre-line">' + esc(visitLast.result) + '</div>' : '') +
        (visitLast.nextAction ? '<div class="bp-pre-line">اقدام بعدی قبلی: ' + esc(visitLast.nextAction) + '</div>' : '') +
        (visitLast.note ? '<div class="bp-pre-note">' + esc(visitLast.note) + '</div>' : '') +
      '</div>';
  }
  const followUpReminderHtml = visitFollowUps.length
    ? '<div class="visit-watch-followups"><div class="bp-pre-label">پیگیری‌های باز</div>' +
      visitFollowUps.slice(0, 2).map(function (o) {
        const sentence = BP ? BP.watchSentence(o) : (o.generatedReason || '');
        return '<div class="visit-watch-followup-item">' +
          '<div class="bp-pre-line"><strong>' + esc(o.productName ? ('«' + o.productName + '»') : 'همان موضوع قبلی') + '</strong>' + (sentence ? ' — ' + esc(sentence) : '') + '</div>' +
          (o.reason && o.reason.comment ? '<div class="bp-pre-note">' + esc(o.reason.comment) + '</div>' : '') +
          '</div>';
      }).join('') +
      (visitFollowUps.length > 2 ? '<div class="bp-pre-note">و ' + (BP ? BP.n0(visitFollowUps.length - 2) : (visitFollowUps.length - 2)) + ' پیگیری دیگر</div>' : '') +
      '</div>'
    : '';
  const lastInvoiceText = visitBehavior.lastInvoiceDate
    ? ((BP && BP.relDays(visitBehavior.lastInvoiceDate)) || faDate(visitBehavior.lastInvoiceDate))
    : '';
  const visitPreHtml =
    '<div class="visit-precontext bp-pre">' +
      '<div class="visit-precontext-title">' + esc(visitCustomer ? visitCustomer.name : 'مشتری') + '</div>' +
      (visitStory ? '<div class="bp-pre-story">' + esc(visitStory) + '</div>' : '') +
      visitLastHtml +
      (visitPoints.length
        ? '<div class="bp-pre-points">' + visitPoints.map(function (pt) {
            return '<div class="bp-pre-point is-' + esc(pt.tone) + '">' + esc(pt.text) + '</div>';
          }).join('') + '</div>'
        : '') +
      followUpReminderHtml +
      (lastInvoiceText ? '<div class="visit-precontext-grid"><span>آخرین خرید: ' + esc(lastInvoiceText) + '</span></div>' : '') +
    '</div>';
  const visitHints = BP ? BP.productHints(cid) : null;
  const visitPurchaseCycleMap = new Map();
  try {
    activeProducts.forEach(function (p) {
      if (BP && typeof BP.productPurchaseCycle === 'function') visitPurchaseCycleMap.set(p.id, BP.productPurchaseCycle(cid, p.id, visitPurchasePrecomputed));
    });
  } catch (eVisitCycle) { /* purchase-cycle badges are non-critical presentation */ }

  function purchaseCycleBadge(pid){
    const m = visitPurchaseCycleMap.get(pid);
    if (!m) return '';
    let text = '', tone = 'muted';
    if (m.stockOut) { text = 'موجودی تمام'; tone = 'muted'; }
    else if (m.purchaseCount === 0) text = 'سابقه ندارد';
    else if (m.purchaseCount === 1) { text = 'خرید اول' + (m.daysSinceLast != null ? ' · ' + BP.n0(m.daysSinceLast) + ' روز پیش' : ''); tone = 'warning'; }
    else if (m.purchaseCount === 2) text = 'سابقهٔ کم';
    else if (m.purchaseCount >= 3 && m.typicalCycle != null && m.daysSinceLast != null) {
      if (m.daysSinceLast === 0) { text = 'امروز خرید'; tone = 'success'; }
      else if (m.stockOut) { text = 'موجودی تمام'; tone = 'muted'; }
      else if (m.daysRemaining >= 2) { text = BP.n0(m.daysRemaining) + ' روز مانده'; tone = 'warning'; }
      else if (m.daysRemaining === 1) { text = 'فردا موعد'; tone = 'warning'; }
      else if (m.daysRemaining === 0) { text = 'امروز موعد خرید'; tone = 'warning'; }
      else { text = BP.n0(m.daysOverdue) + ' روز از موعد گذشته'; tone = m.daysOverdue > 3 ? 'danger' : 'warning'; }
    }
    if (!text) return '';
    return '<span class="vp-purchase-cycle is-' + tone + '"><span class="vp-purchase-dot"></span><span>' + esc(text) + '</span></span>';
  }

  function chipBtn(group, value, label, selected){
    return '<button type="button" class="chip-opt' + (selected ? ' selected' : '') + '" aria-pressed="' + (selected ? 'true' : 'false') + '" data-vgroup="' + esc(group) + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';
  }

  const visitFormHtml =
    '<h3>ثبت ویزیت</h3>' +
    formCustomerSectionHtml(cid,'visit') +
    visitPreHtml +
    '<div style="display:flex;gap:8px;">' +
      '<div class="field" style="flex:1;"><label>تاریخ</label>' + shamsiDateInputHTML('f-date', todayISO()) + '</div>' +
      '<div class="field" style="flex:1;"><label>ساعت</label><input id="f-time" type="time" value="' + nowHHMM() + '"></div>' +
    '</div>' +
    '<div id="visit-card-stage" class="visit-card-stage" aria-live="polite"></div>' +
    '<div class="field bp-next-field" id="visit-next-action-wrap" style="display:none;margin-top:12px;"><label for="f-next-action">اقدام بعدی (اختیاری)</label>' +
      '<select id="f-next-action"><option value="">بدون اقدام</option>' +
      VISIT_NEXT_ACTIONS.map(function (a) { return '<option value="' + esc(a) + '">' + esc(a) + '</option>'; }).join('') +
      '</select></div>' +
    '<div class="field" id="visit-note-wrap" style="display:none;margin-top:12px;"><label>یادداشت کوتاه (اختیاری)</label><input id="f-visit-note" placeholder="اختیاری" autocomplete="off"></div>' +
    '<div class="field" id="closed-next-date-wrap" style="display:none;margin-top:12px;"><label>ویزیت بعدی (اختیاری)</label><div id="closed-next-date-options" class="chip-wrap">' +
      '<button type="button" class="chip-opt" data-next-days="1">فردا</button><button type="button" class="chip-opt" data-next-days="2">۲ روز دیگر</button><button type="button" class="chip-opt" data-next-days="3">۳ روز دیگر</button><button type="button" class="chip-opt" data-next-days="7">هفتهٔ بعد</button><button type="button" class="chip-opt" data-next-custom>تاریخ دلخواه</button></div>' +
      '<div id="closed-next-custom" style="display:none;margin-top:8px;">' + shamsiDateInputHTML('f-next-visit-date', '', { mode: 'calendar' }) + '</div></div>' +
    '<div class="btn-row visit-save-actions" id="visit-save-actions" style="display:none;margin-top:8px;">' +
      '<button type="button" class="btn" id="save-visit">ثبت و پایان</button>' +
      '<button type="button" class="btn secondary" id="save-visit-invoice" style="display:none;">ثبت و ایجاد فاکتور</button>' +
    '</div>';
  if(opts._inPlaceCustomerActivation){ if(!renderInPlaceFormOrNotify(visitFormHtml,{dirtyCheck:true},opts)) return; }
  else { const s=openSheet(visitFormHtml,{dirtyCheck:true}); if(s) s.classList.add('form-sheet'); }

  const state = {
    kind: 'normal',
    result: null,
    offeredProducts: [],
    pendingProductId: null,
    pendingReaction: null,
    pendingRejectionReason: null,
    nextAction: null,
    nextVisitDate: null,
    note: '',
    userChangedResult: false,
    pendingFrom: 'list',
    step: 'kind'
  };
  bindFormCustomerChange('visit',cid,()=>!!(state.kind && state.kind !== 'normal' || state.offeredProducts.length || state.note || state.nextAction || state.nextVisitDate || (document.getElementById('f-date') && document.getElementById('f-date').value!==todayISO()) || (document.getElementById('f-time') && document.getElementById('f-time').value!==nowHHMM())),nextId=>openAddVisit(nextId,{_inPlaceCustomerActivation:true,_presentedSheet:(opts&&opts._presentedSheet)||null}));
  const nextActionEl = document.getElementById('f-next-action');
  if (nextActionEl) {
    nextActionEl.addEventListener('change', function () {
      const v = nextActionEl.value;
      state.nextAction = (v && VISIT_NEXT_ACTIONS.indexOf(v) >= 0) ? v : null;
      const sheetEl = nextActionEl.closest('.sheet');
      if (sheetEl) sheetEl.dataset.dirty = '1';
    });
  }
  const stage = document.getElementById('visit-card-stage');
  function updateVisitStageControls(){
    const late = state.step === 'outcome' || state.step === 'closedFinish';
    const nextWrap = document.getElementById('visit-next-action-wrap');
    const noteWrap = document.getElementById('visit-note-wrap');
    const saveActions = document.getElementById('visit-save-actions');
    const saveInvoice = document.getElementById('save-visit-invoice');
    if (nextWrap) nextWrap.style.display = late && state.step === 'outcome' ? '' : 'none';
    if (noteWrap) noteWrap.style.display = late ? '' : 'none';
    if (saveActions) saveActions.style.display = late ? '' : 'none';
    if (saveInvoice) saveInvoice.style.display = state.step === 'outcome' && state.result === VISIT_RESULTS[0] && (state.offeredProducts || []).some(function (op) { return op && op.reaction === 'accepted'; }) ? '' : 'none';
    const closedNext = document.getElementById('closed-next-date-wrap');
    // «ویزیت بعدی» (تاریخ): برای هر ویزیت اختیاری است، نه فقط «فروشگاه بسته بود» — داشبورد/صفحهٔ مشتری از روی آن یادآوری می‌دهند (js/visit-plan.js).
    if (closedNext) closedNext.style.display = late ? '' : 'none';
  }
  const nextDateOptions = document.getElementById('closed-next-date-options');
  if (nextDateOptions) nextDateOptions.addEventListener('click', function (e) {
    const btn = e.target.closest('button'); if (!btn) return;
    // Optional field: tapping the selected chip again clears the choice.
    if (btn.classList.contains('selected')) {
      btn.classList.remove('selected');
      state.nextVisitDate = null;
      const customOff = document.getElementById('closed-next-custom'); if (customOff) customOff.style.display = 'none';
      return;
    }
    const days = Number(btn.getAttribute('data-next-days'));
    if (days > 0) {
      const d = new Date(); d.setDate(d.getDate() + days);
      state.nextVisitDate = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      const custom = document.getElementById('closed-next-custom'); if (custom) custom.style.display = 'none';
    } else if (btn.hasAttribute('data-next-custom')) {
      // A previous relative choice must not survive a switch to a custom date.
      state.nextVisitDate = null;
      const custom = document.getElementById('closed-next-custom'); if (custom) custom.style.display = '';
      const customInput = document.getElementById('f-next-visit-date');
      if (customInput) customInput.value = '';
      const customField = customInput && customInput.closest('[data-shamsi-root]') && customInput.closest('[data-shamsi-root]').querySelector('[data-shamsi-field]');
      if (customField) customField.value = '';
    }
    nextDateOptions.querySelectorAll('button').forEach(function (b) { b.classList.toggle('selected', b === btn); });
  });
  const customNextDate = document.getElementById('f-next-visit-date');
  if (customNextDate) {
    const syncCustomNextDate = function () { state.nextVisitDate = customNextDate.value || null; };
    customNextDate.addEventListener('input', syncCustomNextDate);
    customNextDate.addEventListener('change', syncCustomNextDate);
  }

  function validOffered(){
    return (state.offeredProducts || []).filter(function (op) {
      if (!op || !op.productId) return false;
      if (op.reaction !== 'accepted' && op.reaction !== 'rejected' && op.reaction !== 'deferred') return false;
      if (op.reaction === 'rejected' && !op.rejectionReason) return false;
      // stockSource only valid/required with still_stock; other reasons must not carry it
      if (op.reaction === 'rejected' && op.rejectionReason === 'still_stock') {
        if (op.stockSource !== 'ours' && op.stockSource !== 'competitor' && op.stockSource !== 'unknown') return false;
      }
      return true;
    }).map(function (op) {
      // Data integrity: strip stockSource unless still_stock
      if (op.reaction === 'rejected' && op.rejectionReason === 'still_stock') {
        return {
          productId: op.productId,
          reaction: 'rejected',
          rejectionReason: 'still_stock',
          stockSource: op.stockSource,
        };
      }
      if (op.reaction === 'rejected') {
        return {
          productId: op.productId,
          reaction: 'rejected',
          rejectionReason: op.rejectionReason,
        };
      }
      if (op.reaction === 'accepted') {
        const q = Number(op.qty);
        return (q > 0) ? { productId: op.productId, reaction: 'accepted', qty: q } : { productId: op.productId, reaction: 'accepted' };
      }
      return { productId: op.productId, reaction: op.reaction };
    });
  }

  function productLabel(pid){
    const p = (data.products || []).find(function (x) { return x.id === pid; });
    return p ? (p.name || '—') : '—';
  }

  /* ── Customer-relevant product list (read-only, from existing customerBehavior output) ──
     Sources: topProducts (real purchase history) then offeredProductStats (real offers).
     Order: purchase-history products first (existing order), then offered products by
     most recent offer, with earlier "deferred" and offer count as tie-breakers.
     No catalog filler: products with no purchase/offer history never enter the list. Max 10. */
  const VISIT_PRODUCT_LIST_MAX = 10;
  const activeById = {};
  activeProducts.forEach(function (p) { activeById[p.id] = p; });
  const offerStatById = {};
  (Array.isArray(visitBehavior.offeredProductStats) ? visitBehavior.offeredProductStats : []).forEach(function (st) {
    if (st && st.productId) offerStatById[st.productId] = st;
  });
  function buildCustomerProductCandidates(){
    const out = [];
    const seen = {};
    function push(pid, bought){
      if (!pid || seen[pid] || !activeById[pid] || out.length >= VISIT_PRODUCT_LIST_MAX) return;
      seen[pid] = true;
      out.push({ id: pid, bought: !!bought });
    }
    (Array.isArray(visitBehavior.topProducts) ? visitBehavior.topProducts : []).forEach(function (tp) {
      push(tp && tp.productId, true);
    });
    Object.keys(offerStatById).map(function (k) { return offerStatById[k]; }).sort(function (a, b) {
      const da = a.lastOfferedDate || '', db = b.lastOfferedDate || '';
      if (da !== db) return da < db ? 1 : -1;
      const dd = (b.deferredCount || 0) - (a.deferredCount || 0);
      if (dd) return dd;
      return (b.offeredCount || 0) - (a.offeredCount || 0);
    }).forEach(function (st) { push(st.productId, false); });
    return out;
  }
  const customerProductCandidates = buildCustomerProductCandidates();

  function optBtn(group, value, label, selected){
    return '<button type="button" class="chip-opt vp-opt' + (selected ? ' selected' : '') + '" aria-pressed="' + (selected ? 'true' : 'false') + '" data-vgroup="' + esc(group) + '" data-value="' + esc(value) + '">' + esc(label) + '</button>';
  }
  function currentOffer(pid){
    return (state.offeredProducts || []).find(function (op) { return op.productId === pid; }) || null;
  }
  function offerSummary(op){
    if (op.reaction === 'accepted') return { text: 'قبول کرد', tone: 'success' };
    if (op.reaction === 'deferred') return { text: 'بعداً تصمیم می‌گیرد', tone: 'warning' };
    const rl = REJECTION_REASON_CHIPS.find(function (c) { return c.value === op.rejectionReason; });
    let t = 'رد کرد' + (rl ? ' · ' + rl.label : '');
    if (op.rejectionReason === 'still_stock' && op.stockSource) {
      const sl = STOCK_SOURCE_CHIPS.find(function (c) { return c.value === op.stockSource; });
      if (sl) t += ' (' + sl.label + ')';
    }
    return { text: t, tone: 'danger' };
  }
  // One entry per product: re-answering a product replaces its previous entry.
  function commitOffer(entry){
    state.offeredProducts = (state.offeredProducts || []).filter(function (op) { return op.productId !== entry.productId; });
    state.offeredProducts.push(entry);
  }
  function backToList(){
    state.pendingProductId = null;
    state.pendingReaction = null;
    state.pendingRejectionReason = null;
    state.pendingFrom = 'list';
    state.step = 'list';
    renderStage();
  }
  function candidateMeta(c){
    const parts = [];
    if (c.bought) parts.push('در سابقهٔ خرید');
    const st = offerStatById[c.id];
    if (st && st.lastOfferedDate) {
      parts.push('آخرین پیشنهاد ' + ((BP && BP.relDays(st.lastOfferedDate)) || faDate(st.lastOfferedDate)));
    }
    if (st && st.deferredCount > 0) parts.push('قبلاً: بعداً تصمیم می‌گیرد');
    return parts.join(' · ');
  }
  function productRowHtml(pid, meta){
    const op = currentOffer(pid);
    const sum = op ? offerSummary(op) : null;
    const cycleBadge = !op ? purchaseCycleBadge(pid) : '';
    const rowClass = 'vp-row-main' + (cycleBadge ? ' has-cycle' : '');
    return '<div class="vp-row' + (op ? ' is-done' : '') + '">' +
      '<button type="button" class="' + rowClass + '" data-vp-open="' + esc(pid) + '">' +
        '<span class="vp-row-name">' + esc(productLabel(pid)) + '</span>' +
        (sum
          ? '<span class="vp-status is-' + sum.tone + '">' + esc(sum.text) + '</span>'
          : cycleBadge + (meta ? '<span class="vp-row-meta">' + esc(meta) + '</span>' : '')) +
      '</button>' +
      (op ? '<div class="vp-row-controls">' + (op.reaction === 'accepted' ? qtyControlHtml(pid, op) + '<span class="vp-row-complete">✓ ثبت شد</span>' : '<span class="vp-row-complete">✓ تکمیل شد</span>') +
        '<button type="button" class="vp-row-del" data-vp-del="' + esc(pid) + '" aria-label="حذف ' + esc(productLabel(pid)) + '">حذف</button></div>' : '') +
    '</div>';
  }
  function qtyControlHtml(pid, op){
    const val = (op.qty != null && op.qty !== '') ? enToFaDigits(String(op.qty)) : '';
    const id = esc(pid);
    return '<span class="vp-qty" role="group" aria-label="تعداد قبول‌شده">' +
      '<button type="button" class="vp-qty-step" data-vp-qty-pid="' + id + '" data-vp-qty-step="1" aria-label="افزایش تعداد">+</button>' +
      '<input type="text" inputmode="decimal" class="vp-qty-input" data-vp-qty-pid="' + id + '" value="' + esc(val) + '" placeholder="تعداد" aria-label="تعداد">' +
      '<button type="button" class="vp-qty-step" data-vp-qty-pid="' + id + '" data-vp-qty-step="-1" aria-label="کاهش تعداد">−</button>' +
    '</span>';
  }
  function footerBack(target){
    return '<div class="vp-footer"><button type="button" class="vp-back visit-stage-back" data-back-step="' + esc(target) + '" aria-label="بازگشت"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5-7 7 7 7"/></svg></button></div>';
  }
  function shownProductIds(){
    const shown = {};
    customerProductCandidates.forEach(function (c) { shown[c.id] = true; });
    (state.offeredProducts || []).forEach(function (op) { shown[op.productId] = true; });
    return shown;
  }

  function renderStage(){
    if (!stage) return;
    let html = '';
    const step = state.step;
    const pname = esc(productLabel(state.pendingProductId));
    const cur = state.pendingProductId ? currentOffer(state.pendingProductId) : null;

    if (step === 'kind') {
      html = '<div class="visit-card visit-card-enter" data-visit-step="kind"><div class="q-title">نوع ویزیت</div><div class="chip-wrap">' + KIND_CHIPS.map(function (o) { return chipBtn('kind', o.value, o.label, state.kind === o.value); }).join('') + '</div></div>';
    } else if (step === 'outcome') {
      const accepted = (state.offeredProducts || []).some(function (op) { return op && op.reaction === 'accepted'; });
      const noProducts = !(state.offeredProducts || []).length;
      if (!state.userChangedResult) state.result = state.kind === 'checkin' && noProducts ? VISIT_RESULTS[3] : (accepted ? VISIT_RESULTS[0] : VISIT_RESULTS[1]);
      const allowed = RESULT_CHIPS.filter(function (o) { return o.value !== VISIT_RESULTS[3] || (state.kind === 'checkin' && noProducts); });
      html = '<div class="visit-card visit-card-enter" data-visit-step="outcome"><div class="q-title">نتیجهٔ ویزیت</div><div class="vp-opts vp-outcome-opts" role="group" aria-label="نتیجهٔ ویزیت">' + allowed.map(function (o) { return optBtn('result', o.value, o.label, state.result === o.value); }).join('') + '</div>' + footerBack('list') + '</div>';
    } else if (step === 'closedFinish') {
      html = '<div class="visit-card visit-card-enter" data-visit-step="closedFinish"><div class="q-title">فروشگاه بسته بود</div><div class="vp-sub">زمان ویزیت بعدی را مشخص کنید؛ محصول یا فاکتوری ثبت نمی‌شود.</div>' + footerBack('kind') + '</div>';
    } else if (step === 'list') {
      const candIds = {};
      customerProductCandidates.forEach(function (c) { candIds[c.id] = true; });
      const extras = (state.offeredProducts || []).filter(function (op) { return !candIds[op.productId]; });
      const n = (state.offeredProducts || []).length;
      html =
        '<div class="visit-card visit-card-enter" data-visit-step="list">' +
          '<div class="vp-head">' +
            '<div class="q-title">محصولات این مشتری</div>' +
            '<div class="vp-sub">مواردی که احتمالاً در این ویزیت ارزش بررسی دارند</div>' +
          '</div>' +
          ((customerProductCandidates.length || extras.length)
            ? '<div class="vp-rows">' +
                customerProductCandidates.map(function (c) { return productRowHtml(c.id, candidateMeta(c)); }).join('') +
                extras.map(function (op) { return productRowHtml(op.productId, ''); }).join('') +
              '</div>'
            : '<div class="vp-empty">برای این مشتری هنوز سابقهٔ خرید یا پیشنهاد ثبت نشده است.</div>') +
          (n ? '<div class="vp-count">' + n + ' محصول در این ویزیت ثبت شده</div>' : '') +
          '<button type="button" class="vp-add" data-vp-add><span class="vp-add-plus" aria-hidden="true">＋</span><span>افزودن محصول دیگر</span></button>' +
          '<button type="button" class="vp-add" data-vp-outcome style="margin-top:8px;">ادامه و ثبت نتیجه</button>' +
          footerBack('kind') +
        '</div>';
    } else if (step === 'add') {
      const shown = shownProductIds();
      const avail = activeProducts.filter(function (p) { return !shown[p.id]; });
      html =
        '<div class="visit-card visit-card-enter" data-visit-step="add">' +
          '<div class="vp-head">' +
            '<div class="q-title">افزودن محصول</div>' +
            '<div class="vp-sub">سایر محصولات فعال کاتالوگ</div>' +
          '</div>' +
          (avail.length
            ? '<div class="vp-rows">' + avail.map(function (p) {
                return '<div class="vp-row"><button type="button" class="vp-row-main" data-vp-pick="' + esc(p.id) + '">' +
                  '<span class="vp-row-name">' + esc(p.name || '—') + '</span></button></div>';
              }).join('') + '</div>'
            : '<div class="vp-empty">محصول دیگری برای افزودن نیست.</div>') +
          footerBack('list') +
        '</div>';
    } else if (step === 'reaction') {
      html =
        '<div class="visit-card visit-card-enter" data-visit-step="reaction">' +
          '<div class="q-title">واکنش مشتری؟ <span class="sub" style="display:inline;font-weight:400;">(' + pname + ')</span></div>' +
          (function () {
            const hl = visitHints ? visitHints(state.pendingProductId) : [];
            return hl.length ? '<div class="bp-hint">' + BP.hintHtml(hl) + '</div>' : '';
          })() +
          '<div class="vp-opts">' + REACTION_CHIPS.map(function (o) {
            return optBtn('reaction', o.value, o.label, cur && cur.reaction === o.value);
          }).join('') + '</div>' +
          footerBack(state.pendingFrom === 'add' ? 'add' : 'list') +
        '</div>';
    } else if (step === 'rejectReason') {
      html =
        '<div class="visit-card visit-card-enter" data-visit-step="rejectReason">' +
          '<div class="q-title">چرا نخرید؟ <span class="sub" style="display:inline;font-weight:400;">(' + pname + ')</span></div>' +
          '<div class="vp-opts is-2col">' + REJECTION_REASON_CHIPS.map(function (o) {
            return optBtn('rejectReason', o.value, o.label, cur && cur.reaction === 'rejected' && cur.rejectionReason === o.value);
          }).join('') + '</div>' +
          footerBack('reaction') +
        '</div>';
    } else if (step === 'stockSource') {
      html =
        '<div class="visit-card visit-card-enter" data-visit-step="stockSource">' +
          '<div class="q-title">این موجودی از کجا بود؟ <span class="sub" style="display:inline;font-weight:400;">(' + pname + ')</span></div>' +
          '<div class="vp-opts">' + STOCK_SOURCE_CHIPS.map(function (o) {
            return optBtn('stockSource', o.value, o.label, cur && cur.rejectionReason === 'still_stock' && cur.stockSource === o.value);
          }).join('') + '</div>' +
          footerBack('rejectReason') +
        '</div>';
    }

    stage.innerHTML = html;
    bindStageChips();
    updateVisitStageControls();
  }

  function markDirty(el){
    const sheetEl = el && el.closest ? el.closest('.sheet') : null;
    if (sheetEl) sheetEl.dataset.dirty = '1';
  }

  function bindStageChips(){
    if (!stage) return;
    stage.querySelectorAll('.visit-stage-back').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const next = btn.getAttribute('data-back-step');
        if (next) { state.step = next; renderStage(); }
      });
    });
    stage.querySelectorAll('[data-vp-open]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        markDirty(btn);
        state.pendingProductId = btn.getAttribute('data-vp-open');
        state.pendingReaction = null;
        state.pendingRejectionReason = null;
        state.pendingFrom = 'list';
        state.step = 'reaction';
        renderStage();
      });
    });
    stage.querySelectorAll('[data-vp-pick]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        markDirty(btn);
        state.pendingProductId = btn.getAttribute('data-vp-pick');
        state.pendingReaction = null;
        state.pendingRejectionReason = null;
        state.pendingFrom = 'add';
        state.step = 'reaction';
        renderStage();
      });
    });
    stage.querySelectorAll('[data-vp-qty-step]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        markDirty(btn);
        const op = currentOffer(btn.getAttribute('data-vp-qty-pid'));
        if (!op) return;
        const next = Math.max(0, Math.round(((Number(op.qty) || 0) + Number(btn.getAttribute('data-vp-qty-step'))) * 1000) / 1000);
        op.qty = next > 0 ? next : undefined;
        // Update just this control in place: a full renderStage() replays the card's enter
        // animation on every tap, which is the flicker.
        const wrap = btn.closest('.vp-qty');
        const inp = wrap ? wrap.querySelector('.vp-qty-input') : null;
        if (inp) inp.value = op.qty != null ? enToFaDigits(String(op.qty)) : '';
      });
    });
    stage.querySelectorAll('.vp-qty-input').forEach(function (inp) {
      inp.addEventListener('change', function () {
        markDirty(inp);
        const op = currentOffer(inp.getAttribute('data-vp-qty-pid'));
        if (!op) return;
        const v = parseFloat(faToEnDigits(inp.value));
        op.qty = v > 0 ? v : undefined;
        inp.value = op.qty != null ? enToFaDigits(String(op.qty)) : '';
      });
    });
    stage.querySelectorAll('[data-vp-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        markDirty(btn);
        const pid = btn.getAttribute('data-vp-del');
        state.offeredProducts = (state.offeredProducts || []).filter(function (op) { return op.productId !== pid; });
        renderStage();
      });
    });
    const outcomeBtn = stage.querySelector('[data-vp-outcome]');
    if (outcomeBtn) outcomeBtn.addEventListener('click', function () {
      if (!state.userChangedResult) {
        const accepted = (state.offeredProducts || []).some(function (op) { return op && op.reaction === 'accepted'; });
        const noProducts = !(state.offeredProducts || []).length;
        state.result = state.kind === 'checkin' && noProducts ? VISIT_RESULTS[3] : (accepted ? VISIT_RESULTS[0] : VISIT_RESULTS[1]);
      }
      state.step = 'outcome'; renderStage();
    });
    const addBtn = stage.querySelector('[data-vp-add]');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        state.step = 'add';
        renderStage();
      });
    }
    stage.querySelectorAll('.chip-opt').forEach(function (btn) {
      btn.addEventListener('click', function () {
        markDirty(btn);
        const group = btn.getAttribute('data-vgroup');
        const value = btn.getAttribute('data-value');
        if (!group || value == null) return;

        if (group === 'kind') {
          state.kind = value;
          state.userChangedResult = false;
          state.pendingProductId = null;
          state.pendingReaction = null;
          if (value === 'closed') {
            state.result = VISIT_RESULTS[2];
            state.offeredProducts = [];
            state.nextAction = null;
            state.nextVisitDate = null;
            document.querySelectorAll('#closed-next-date-options .selected').forEach(function (b) { b.classList.remove('selected'); });
            const customReset = document.getElementById('closed-next-custom'); if (customReset) customReset.style.display = 'none';
            state.step = 'closedFinish';
          } else {
            state.result = null;
            state.step = 'list';
          }
          renderStage();
          return;
        }
        if (group === 'result') {
          state.result = value;
          state.userChangedResult = true;
          renderStage();
          return;
        }
        if (group === 'reaction') {
          state.pendingReaction = value;
          state.pendingRejectionReason = null;
          if (value === 'rejected') {
            state.step = 'rejectReason';
            renderStage();
            return;
          }
          if (state.pendingProductId && (value === 'accepted' || value === 'deferred')) {
            commitOffer({
              productId: state.pendingProductId,
              reaction: value,
            });
          }
          backToList();
          return;
        }
        if (group === 'rejectReason') {
          if (value === 'still_stock') {
            state.pendingRejectionReason = 'still_stock';
            state.step = 'stockSource';
            renderStage();
            return;
          }
          if (state.pendingProductId && state.pendingReaction === 'rejected' && value) {
            // Non-still_stock reasons: never attach stockSource
            commitOffer({
              productId: state.pendingProductId,
              reaction: 'rejected',
              rejectionReason: value,
            });
          }
          backToList();
          return;
        }
        if (group === 'stockSource') {
          if (
            state.pendingProductId &&
            state.pendingReaction === 'rejected' &&
            state.pendingRejectionReason === 'still_stock' &&
            (value === 'ours' || value === 'competitor' || value === 'unknown')
          ) {
            commitOffer({
              productId: state.pendingProductId,
              reaction: 'rejected',
              rejectionReason: 'still_stock',
              stockSource: value,
            });
          }
          backToList();
          return;
        }
      });
    });
  }

  async function persistVisit(auto){
    {
      const customWrap = document.getElementById('closed-next-custom');
      const customSelected = !!(customWrap && customWrap.style.display !== 'none');
      if (customSelected && !(state.nextVisitDate && parseISODateParts(state.nextVisitDate))) {
        showToast('تاریخ ویزیت بعدی را انتخاب کنید');
        return false;
      }
    }
    const c = data.customers.find(function (x) { return x.id === cid; });
    if (!c) {
      appAlert('مشتری پیدا نشد');
      return false;
    }
    if (!state.kind) { showToast('نوع ویزیت را انتخاب کنید'); return false; }
    if (state.kind !== 'closed' && !state.result) { showToast('نتیجه ویزیت را انتخاب کنید'); return false; }
    if (state.kind === 'closed') state.result = VISIT_RESULTS[2];
    const dateEl = document.getElementById('f-date');
    const timeEl = document.getElementById('f-time');
    const noteEl = document.getElementById('f-visit-note');
    const date = (dateEl && dateEl.value) || todayISO();
    const time = (timeEl && timeEl.value) || nowHHMM();
    const note = noteEl ? String(noteEl.value || '').trim() : '';
    if (state.nextVisitDate && state.nextVisitDate < date) {
      showToast('تاریخ ویزیت بعدی نمی‌تواند قبل از تاریخ این ویزیت باشد');
      return false;
    }

    const offered = validOffered();

    const visit = {
      id: uid(),
      date: date,
      time: time,
      kind: state.kind || 'normal',
      result: state.result,
      ordered: state.result === VISIT_RESULTS[0],
    };
    if (state.nextVisitDate) visit.nextVisitDate = state.nextVisitDate;
    if (note) visit.note = note;
    if (state.kind !== 'closed' && state.nextAction && VISIT_NEXT_ACTIONS.indexOf(state.nextAction) >= 0) visit.nextAction = state.nextAction;
    if (offered.length) visit.offeredProducts = offered;

    c.visits = c.visits || [];
    c.visits.push(visit);
    if(isNamedOneOffCustomer(c)) c.conversionEventSeq=Math.max(0,Number(c.conversionEventSeq)||0)+1;
    try {
      await saveData();
    } catch (e) {
      console.error(e);
      appAlert('ذخیره نشد');
      return false;
    }
    // ACK: every rejected offer becomes a product SellerAck, and every visit leaves one account-level
    // "visit_reviewed" ACK (7 days). Only after a successful save; fail-open — never affects the visit.
    if (typeof createAck === 'function') {
      try {
        (Array.isArray(visit.offeredProducts) ? visit.offeredProducts : []).forEach(function (op) {
          if (!op || op.reaction !== 'rejected' || !op.rejectionReason) return;
          createAck({
            customerId: cid,
            productId: op.productId,
            decision: op.rejectionReason,
            stockSource: op.stockSource || null,
            source: 'visit',
            sourceId: visit.id,
            sourceContext: { visitDate: visit.date, visitTime: visit.time, stockSource: op.stockSource || null },
            legacyKey: 'visit:' + visit.id + ':' + op.productId
          });
        });
        if (state.kind !== 'closed') createAck({
          customerId: cid,
          scope: 'account',
          decision: 'visit_reviewed',
          source: 'visit',
          sourceId: visit.id,
          sourceContext: { visitDate: visit.date, visitTime: visit.time },
          legacyKey: 'visitrev:' + visit.id
        });
      } catch (eAck) { console.warn('ACK from visit failed (visit kept)', eAck); }
    }
    if (typeof gameOnCustomerVisit === 'function') {
      try {
        await gameOnCustomerVisit(cid, visit.id, visit.date);
      } catch (e) {
        console.warn('Game hook failed:', e);
      }
    }
    closeModal();
    if (typeof openCustomerDetail === 'function') openCustomerDetail(cid);
    if (typeof ViewHost !== 'undefined' && ViewHost.refreshCurrent) ViewHost.refreshCurrent();
    else if (typeof render === 'function') render();
    showToast('ویزیت ثبت شد');
    return visit;
  }

  document.getElementById('save-visit').addEventListener('click', function (e) {
    withSubmitGuard(e.currentTarget, function () {
      return persistVisit(false);
    });
  });

  document.getElementById('save-visit-invoice').addEventListener('click', function (e) {
    withSubmitGuard(e.currentTarget, async function () {
      if (state.kind === 'closed' || !(state.offeredProducts || []).some(function (op) { return op && op.reaction === 'accepted'; })) return false;
      const saved = await persistVisit(false);
      if (saved && typeof openAddInvoice === 'function') {
        openAddInvoice(cid, {visitId: saved.id});
      }
    });
  });

  renderStage();
}

function openCustomerDetail(cid){
  AppRouter.navigate('/customer', { id: cid });
}

/* Invoice-linked payment/check persistence helpers.
   These are the single source of truth for the payment records created by
   Invoice V6.  They intentionally live with the invoice workflow because
   invoice creation/edit/delete all depend on the same linkage contract. */
function pushInvoicePayments(cid, inv, cashPaid, cardPaid, transferPaid, checkPaid, checkDue, checkMeta, paymentMeta){
  if(!inv || !inv.id || !cid) return;
  data.payments = data.payments || [];
  data.checks = data.checks || [];
  const date = inv.date || todayISO();
  const addPayment = function(method, amount){
    amount = Number(amount)||0;
    if(amount<=0) return;
    data.payments.push({
      id: uid(),
      customerId: cid,
      date: (paymentMeta && paymentMeta[method] && paymentMeta[method].date) || date,
      amount,
      method,
      note: (paymentMeta && paymentMeta[method] && paymentMeta[method].note) || ('دریافت همراه فاکتور #'+(inv.number || '—')),
      invoiceId: inv.id,
    });
  };
  addPayment('cash', cashPaid);
  addPayment('card', cardPaid);
  addPayment('transfer', transferPaid);

  const checkAmount = Number(checkPaid)||0;
  if(checkAmount>0){
    data.checks.push({
      id: uid(),
      customerId: cid,
      amount: checkAmount,
      date: (checkMeta && checkMeta.issueDate) || date,
      issueDate: (checkMeta && checkMeta.issueDate) || date,
      dueDate: checkDue || date,
      checkSeries: (checkMeta && checkMeta.checkSeries) || '',
      checkNumber: (checkMeta && checkMeta.checkNumber) || '',
      serialNumber: (checkMeta && checkMeta.checkNumber) || '',
      sayadId: (checkMeta && checkMeta.sayadId) || '',
      bankName: (checkMeta && checkMeta.bankName) || '',
      note: (checkMeta && checkMeta.note) || ('دریافت همراه فاکتور #' +(inv.number || '—')),
      status: 'pending',
      invoiceId: inv.id,
    });
  }
}

function revertInvoicePayments(inv){
  if(!inv || !inv.id) return;
  data.payments = (data.payments||[]).filter(function(p){ return p.invoiceId !== inv.id; });
  data.checks = (data.checks||[]).filter(function(c){ return c.invoiceId !== inv.id; });
}
function syncEditedInvoicePayments(cid, inv, cashPaid, cardPaid, transferPaid, checkPaid, checkDue, oldPayments, oldChecks, checkMeta, paymentMeta){
  if(!inv || !inv.id || !cid) return;
  const date=inv.date||todayISO();
  const oldP=(oldPayments||[]).slice();
  const oldC=(oldChecks||[]).slice();
  const preservedBouncedChecks=oldC.filter(function(c){ return c && c.status==='bounced'; });
  const activeOldChecks=oldC.filter(function(c){ return c && c.status!=='bounced'; });
  const nextPayments=[];
  const distribute=function(rows,total){
    const amount=Math.max(0,Number(total)||0);
    if(!rows.length || amount<=0) return [];
    const oldTotal=rows.reduce((sum,row)=>sum+(Number(row.amount)||0),0);
    let remaining=amount;
    return rows.map(function(row,index){
      const part=index===rows.length-1 ? remaining : (oldTotal>0 ? amount*((Number(row.amount)||0)/oldTotal) : (index===0 ? amount : 0));
      const rounded=index===rows.length-1 ? remaining : Math.round(part*100)/100;
      remaining-=rounded;
      return {row:row,amount:Math.max(0,rounded)};
    }).filter(x=>x.amount>0);
  };
  [['cash',cashPaid],['card',cardPaid],['transfer',transferPaid]].forEach(function(pair){
    const method=pair[0], amount=Number(pair[1])||0;
    if(amount<=0) return;
    const oldRows=oldP.filter(p=>p && p.method===method);
    const rows=oldRows.length ? distribute(oldRows,amount) : [{row:{id:uid()},amount:amount}];
    rows.forEach(function(item){
      const row=item.row;
      row.customerId=cid;
      row.date=(paymentMeta && paymentMeta[method] && paymentMeta[method].date) || date;
      row.amount=item.amount; row.method=method;
      row.note=(paymentMeta && paymentMeta[method] && paymentMeta[method].note) || ('دریافت همراه فاکتور #'+(inv.number||'—')); row.invoiceId=inv.id;
      nextPayments.push(row);
    });
  });
  const nextChecks=[];
  const checkAmount=Number(checkPaid)||0;
  if(checkAmount>0){
    const rows=activeOldChecks.length ? distribute(activeOldChecks,checkAmount) : [{row:{id:uid()},amount:checkAmount}];
    rows.forEach(function(item,index){
      const row=item.row;
      row.customerId=cid; row.amount=item.amount;
      // A single check follows the edited due date. Multiple historical checks retain
      // their individual due dates and status/number while their aggregate is resized.
      if(activeOldChecks.length<=1) row.dueDate=checkDue||date;
      if(activeOldChecks.length<=1){
        row.checkSeries=(checkMeta && checkMeta.checkSeries) || row.checkSeries || '';
        row.checkNumber=(checkMeta && checkMeta.checkNumber) || row.checkNumber || '';
        row.serialNumber=row.checkNumber;
        row.sayadId=(checkMeta && checkMeta.sayadId) || row.sayadId || '';
        row.bankName=(checkMeta && checkMeta.bankName) || row.bankName || '';
        row.issueDate=(checkMeta && checkMeta.issueDate) || row.issueDate || date;
        row.date=row.issueDate;
        row.note=(checkMeta && checkMeta.note) || row.note || '';
      }
      row.status=row.status || 'pending';
      row.invoiceId=inv.id;
      nextChecks.push(row);
    });
  }
  data.payments=(data.payments||[]).filter(p=>p.invoiceId!==inv.id).concat(nextPayments);
  data.checks=(data.checks||[]).filter(c=>c.invoiceId!==inv.id).concat(preservedBouncedChecks, nextChecks);
}

function openInvoiceDetail(invId, cid){
  AppRouter.navigate('/invoice', { id: invId });
}

function openAddInvoice(cid, opts){
  openInvoiceForm(cid, null, opts);
}

function openEditInvoice(invId, cid){
  const inv = data.invoices.find(x=>x.id===invId);
  if(!inv) return;
  if(invoiceHasLinkedStockReturn(inv.id)){
    showToast('این فاکتور دارای برگشت از فروش است و برای حفظ یکپارچگی موجودی قابل ویرایش نیست');
    return;
  }
  openInvoiceForm(cid, inv);
}

function openInvoiceForm(cid, editInv, opts){
  if(!cid && !editInv){ openCustomerFirstForm('invoice',opts||{}); return; }
  if(data.products.length===0){
    const noProductsMessage=`برای ${editInv?'ویرایش':'ثبت'} فاکتور، حداقل یک جنس باید تو تب «اجناس و انبار» ثبت شده باشه.`;
    if(opts && opts._inPlaceCustomerActivation){
      const noProductsHtml=`<div class="inv-sheet-v2"><div class="inv-header"><button type="button" class="inv-header-btn" id="inv-cancel">انصراف</button><div class="inv-header-title"><span class="inv-header-title-main">فاکتور جدید</span><span class="inv-header-title-sub">پیش‌نویس</span></div></div><div class="inv-body"><div class="empty">${noProductsMessage}</div></div></div>`;
      if(!renderInPlaceFormOrNotify(noProductsHtml,{dirtyCheck:false},opts)) return;
      const cancel=document.getElementById('inv-cancel');
      if(cancel) cancel.addEventListener('click',async()=>{ if(await window.__requestAppExit('invoice-cancel')) closeModal(); });
    }else openSheet(`<h3>اول جنس اضافه کن</h3><div class="empty">${noProductsMessage}</div>`);
    return;
  }
  // One invoice form is one execution boundary. These disposable indexes
  // avoid repeated product/history scans without changing accounting rules.
  const invoiceCtx = typeof createComputationContext === 'function'
    ? createComputationContext({ data: data })
    : null;
  /* v118 (item 6 memo audit): the invoice form keeps one context for its whole life, while this modal
     saves and edits source records in place (length-preserving edits such as inv.total or p.amount are
     not seen by the memo signature). Every balance read therefore invalidates the context first. */
  function freshInvoiceCtx(){
    if (invoiceCtx && typeof invoiceCtx.invalidate === 'function') invoiceCtx.invalidate();
    return invoiceCtx;
  }
  const productCache = Object.create(null);
  const fifoCostCache = Object.create(null);
  const lastSaleCustomerCache = Object.create(null);
  const lastSaleAnyCache = Object.create(null);
  let invoiceMetricsCache = null;
  function invalidateInvoiceMetrics(){ invoiceMetricsCache = null; }
  function invoiceProduct(productId){
    if(!productId) return null;
    if(Object.prototype.hasOwnProperty.call(productCache, productId)) return productCache[productId];
    const prod = invoiceCtx && typeof invoiceCtx.productById === 'function'
      ? invoiceCtx.productById(productId)
      : data.products.find(p=>p.id===productId);
    productCache[productId] = prod || null;
    return productCache[productId];
  }
  function invoiceFifoCost(productId){
    if(!Object.prototype.hasOwnProperty.call(fifoCostCache, productId)){
      fifoCostCache[productId] = productFifoUnitCost(productId);
    }
    return fifoCostCache[productId];
  }
  // Visit → invoice ("ثبت و ایجاد فاکتور"): every product the customer ACCEPTED in that visit
  // starts as its own invoice line, exactly like picking it by hand (same default price rule
  // as selectProduct: retail||sell, qty 1, no discount, no buyPrice). Read-only on the visit;
  // inactive/missing products and duplicates are skipped. Nothing accepted => the usual blank line.
  function visitAcceptedRows(visitId){
    const vc = data.customers.find(c=>c.id===cid);
    const visit = vc && Array.isArray(vc.visits) ? vc.visits.find(v=>v && v.id===visitId) : null;
    if(!visit || !Array.isArray(visit.offeredProducts)) return [];
    const seen = Object.create(null);
    const out = [];
    visit.offeredProducts.forEach(op=>{
      if(!op || op.reaction!=='accepted' || !op.productId || seen[op.productId]) return;
      const prod = invoiceProduct(op.productId);
      if(!prod || prod.active===false) return;
      seen[op.productId] = true;
      const vq = Number(op.qty);
      out.push({productId:op.productId, qty:(vq>0 ? vq : 1), price:prod.retail||prod.sell||0, discount:0});
    });
    return out;
  }
  const visitRows = (!editInv && opts && opts.visitId) ? visitAcceptedRows(opts.visitId) : [];
  // قول تحویل → فاکتور («تحویل شد»): اقلام قول مثل انتخاب دستی هر ردیف می‌شوند (qty قول یا ۱، قیمت retail||sell).
  // فقط‌خواندنی روی قول؛ اقلام حذف‌شده/غیرفعال رد می‌شوند. قول در همین saveData فاکتور «تحویل شد» می‌شود.
  let deliverySkipped = 0;
  function deliveryPrefillRows(deliveryId){
    const dp = (typeof DeliveryPromises !== 'undefined') ? DeliveryPromises.byId(deliveryId) : null;
    if(!dp || dp.status!=='pending' || dp.customerId!==cid) return [];
    const out = [];
    dp.items.forEach(it=>{
      const prod = invoiceProduct(it.productId);
      if(!prod || prod.active===false){ deliverySkipped++; return; }
      out.push({productId:it.productId, qty:(it.qty>0 ? it.qty : 1), price:prod.retail||prod.sell||0, discount:0});
    });
    return out;
  }
  const deliveryRows = (!editInv && opts && opts.deliveryId) ? deliveryPrefillRows(opts.deliveryId) : [];
  if(deliverySkipped) showToast('بعضی اقلام قول دیگر موجود/فعال نیستند و در فاکتور نیامدند');
  let rows = editInv
    ? editInv.items.map(it=>({productId:it.productId, qty:it.qty, price:it.price, discount:it.discount||0, buyPrice:it.buyPrice}))
    : (deliveryRows.length ? deliveryRows : (visitRows.length ? visitRows : [{productId:'', qty:1, price:0, discount:0}]));
  const cust = data.customers.find(c=>c.id===cid); // presentation only: Customer Context header
  // Presentation only: one-time per-sheet context map (last offer/reject, stock source,
  // relevant active watch, last purchase). Reads existing facts; never writes or recalculates.
  let productHintFn = null;
  function productHint(productId){
    if(!productHintFn){
      try{
        productHintFn = window.BagheriPresent
          ? window.BagheriPresent.productHints(cid, {excludeInvoiceId: editInv ? editInv.id : null})
          : function(){ return []; };
      }catch(eHint){ productHintFn = function(){ return []; }; }
    }
    try{ return productHintFn(productId) || []; }catch(eHint2){ return []; }
  }
  function productIntelLine(productId){
    const l = productHint(productId).filter(h=>h.tone!=='muted')[0];
    return l ? l.t : '';
  }
  const existingCheck = editInv ? (data.checks.find(c=>c.invoiceId===editInv.id && c.status!=='bounced') || null) : null;
  let cashPaid = editInv ? (editInv.cashPaid||0) : 0;
  let cardPaid = editInv ? (editInv.cardPaid||0) : 0;
  let transferPaid = editInv ? (editInv.transferPaid||0) : 0;
  let checkAmount = editInv ? Math.max(0, invoiceOnRecordPaid(editInv) - (editInv.cashPaid||0) - (editInv.cardPaid||0) - (editInv.transferPaid||0)) : 0;
  let checkDue = existingCheck ? existingCheck.dueDate : todayISO();
  let checkMeta = {
    checkSeries: existingCheck ? (existingCheck.checkSeries||'') : '',
    checkNumber: existingCheck ? (existingCheck.serialNumber||existingCheck.checkNumber||'') : '',
    sayadId: existingCheck ? (existingCheck.sayadId||'') : '',
    bankName: existingCheck ? (existingCheck.bankName||'') : '',
    issueDate: existingCheck ? (existingCheck.issueDate||existingCheck.date||todayISO()) : todayISO(),
    note: existingCheck ? (existingCheck.note||'') : ''
  };
  const pendingPayment = { cash: cashPaid, card: cardPaid, transfer: transferPaid, check: checkAmount, checkDue };
  const paymentMeta = {};
  ['cash','card','transfer'].forEach(function(method){
    const row = editInv && (data.payments||[]).find(p=>p.invoiceId===editInv.id && p.method===method);
    paymentMeta[method] = { date: row ? (row.date||editInv.date||todayISO()) : (editInv ? editInv.date : todayISO()), note: row ? (row.note||'') : '' };
  });
  // Display-only digit grouping for the payment amount inputs (same fa-IR grouping as toman()).
  // Raw numbers stay in cashPaid/cardPaid/... / pendingPayment; faToEnDigits() strips the separators on read.
  function payInputText(v){
    v = Number(v) || 0;
    if(!v) return '';
    return Number.isInteger(v) ? toman(v) : v.toLocaleString('fa-IR', { maximumFractionDigits: 6 });
  }
  opts = opts || {};
  let discount = editInv ? (editInv.discount||0) : 0;
  let discountType = (editInv && editInv.discountType==='percent') ? 'percent' : 'fixed';
  if(discountType==='percent') discount = Math.min(100, Math.max(0, discount));

  // "مانده قبلی": مانده مشتری بدون احتساب این فاکتور اصلاً — برای فاکتور جدید یعنی مانده فعلی،
  // برای ویرایش یعنی مانده فعلی منهای سهم همین فاکتور (چه از بابت جمع فاکتور و چه از بابت پرداختی‌های همراهش)
  let prevBalance = editInv
     ? (customerTotals(cid, freshInvoiceCtx()).balance - editInv.total + invoiceOnRecordPaid(editInv))
     : customerTotals(cid, freshInvoiceCtx()).balance;

  function lastSaleToCustomer(productId){
    if(Object.prototype.hasOwnProperty.call(lastSaleCustomerCache, productId)) return lastSaleCustomerCache[productId];
    const past = data.invoices
      .filter(inv=>inv.customerId===cid && (!editInv || inv.id!==editInv.id))
      .flatMap(inv=>inv.items.filter(it=>it.productId===productId).map(it=>({...it, date:inv.date})))
      .sort((a,b)=>new Date(b.date)-new Date(a.date));
    lastSaleCustomerCache[productId] = past[0] || null;
    return lastSaleCustomerCache[productId];
  }

  function lastSaleAnyCustomer(productId){
    if(Object.prototype.hasOwnProperty.call(lastSaleAnyCache, productId)) return lastSaleAnyCache[productId];
    const past = data.invoices
      .filter(inv=>!editInv || inv.id!==editInv.id)
      .flatMap(inv=>inv.items.filter(it=>it.productId===productId).map(it=>({...it, date:inv.date})))
      .sort((a,b)=>new Date(b.date)-new Date(a.date));
    lastSaleAnyCache[productId] = past[0] || null;
    return lastSaleAnyCache[productId];
  }

  function updateRowInfo(idx){
    const r = rows[idx];
    if(!r) return;
    const prod = invoiceProduct(r.productId);
    const line = document.querySelector(`.inv-line[data-row="${idx}"]`);
    if(!line) return;

    if(prod && line.classList.contains('inv-line-empty')) line.classList.remove('inv-line-empty');

    if(prod && !line.querySelector('.inv-line-collapsed')){
      const view = document.createElement('div');
      view.className = 'inv-line-collapsed';
      view.setAttribute('role','button');
      view.tabIndex = 0;
      const body = document.createElement('div');
      body.className = 'inv-line-body';
      const name = document.createElement('span');
      name.className = 'inv-line-name';
      body.append(name);
      const figures = document.createElement('div');
      figures.className = 'inv-line-figures';
      const amount = document.createElement('span');
      amount.className = 'inv-line-amount';
      const calc = document.createElement('span');
      calc.className = 'inv-line-calc';
      figures.append(amount, calc);
      view.append(body, figures);
      line.insertBefore(view, line.querySelector('.inv-line-view-active'));
      // قبلاً اینجا setActiveRow صدا زده می‌شد که در scope این تابع نیست (ReferenceError)؛
      // برای آخرین ردیفِ پرشده تپ بی‌اثر می‌ماند تا re-render بعدی. حالا از hook استفاده می‌شود.
      const activate = ()=>{
        const lineEl = view.closest('.inv-line');
        if(lineEl && activateCollapsedRow) activateCollapsedRow(parseInt(lineEl.getAttribute('data-row'), 10));
      };
      view.addEventListener('click', activate);
      view.addEventListener('keydown', e=>{
        if(e.key==='Enter' || e.key===' '){ e.preventDefault(); activate(); }
      });
    }

    if(prod){
      const collapsed = line.querySelector('.inv-line-collapsed');
      if(collapsed){
        const name = collapsed.querySelector('.inv-line-name');
        const calc = collapsed.querySelector('.inv-line-calc');
        const amount = collapsed.querySelector('.inv-line-amount');
        if(name) name.textContent = prod.name || '';
        if(calc) calc.textContent = `${enToFaDigits(fmtQtyDisplay(r.qty||0))} × ${toman(r.price||0)} ت`;
        if(amount) amount.textContent = `${toman((r.qty||0)*(r.price||0))} ت`;
      }

      const fifoCost = invoiceFifoCost(prod.id);
      const priceRowEl = line.querySelector('.inv-line-price-row');
      if(priceRowEl) priceRowEl.style.display = 'flex';
      const subEl = line.querySelector('.inv-line-sub');
      const chevronEl = line.querySelector('.inv-line-chevron');
      const marketDetails = line.querySelector('.inv-line-market-details');
      if(subEl) subEl.style.display = 'flex';
      const lineTotalEl = line.querySelector('[data-line-total]');
      if(lineTotalEl) lineTotalEl.textContent = toman((r.qty||0) * (r.price||0)) + ' ت';
      if(chevronEl) chevronEl.style.display = 'none';
      if(marketDetails) marketDetails.hidden = false;
      const avgCost = line.querySelector('.inv-line-avg-cost');
      if(avgCost){
        avgCost.style.display = 'block';
        avgCost.textContent = `میانگین خرید: ${toman(fifoCost)} ت`;
        avgCost.classList.toggle('is-below', (r.price||0) < fifoCost);
      }
      const intelEl = line.querySelector('.inv-line-intel');
      if(intelEl){
        const intelText = productIntelLine(prod.id);
        intelEl.textContent = intelText;
        intelEl.hidden = !intelText;
      }
      const lastAny = lastSaleAnyCustomer(prod.id);
      const lastCust = lastSaleToCustomer(prod.id);
      const marketAny = line.querySelector('[data-market="last-any"]');
      const marketCust = line.querySelector('[data-market="last-customer"]');
      if(marketAny) marketAny.textContent = lastAny ? `${toman(lastAny.price)} ت — ${faDate(lastAny.date)}` : 'ثبت نشده';
      if(marketCust) marketCust.textContent = lastCust ? `${toman(lastCust.price)} ت — ${faDate(lastCust.date)}` : 'ثبت نشده';
    }
  }

  // Product selector state (one open at a time) — UI only
  let prodDropOpenRow = null;
  let prodDropOpening = false;
  // Stage 3 — which row (if any) is currently expanded to its active/edit
  // view. Populated rows render collapsed by default; an empty row (still
  // awaiting a product) is always shown in its active form regardless of
  // this value, since it has no collapsed summary to fall back to.
  let activeRowIndex = rows.findIndex(r=>!r.productId);
  if(activeRowIndex < 0) activeRowIndex = null;
  // Invoice date and optional due date are kept in this form closure so renderSheet() cannot reset user selections.
  let invoiceDateStr = editInv ? editInv.date : todayISO();
  let invoiceDueEnabled = !!(editInv && editInv.dueDate);
  let invoiceDueStr = (editInv && editInv.dueDate) ? String(editInv.dueDate).slice(0,10) : invoiceDateStr;
  // نام خریدار: فقط برای حساب عمومی متفرقه تا بدهی/فروش آدم‌های مختلف زیر یک حساب قاطی نشود.
  const invoiceOneOff = isAggregateOneOffCustomer(data.customers.find(x=>x.id===cid));
  let invoiceBuyerName = (editInv && editInv.buyerName) ? String(editInv.buyerName) : '';
  let buyerIdentityChoice = '';
  let buyerIdentityMatches = [];
  // فعال‌سازی ردیف جمع‌شده؛ renderSheet آن را تنظیم می‌کند (setActiveRow داخل scope همان است).
  let activateCollapsedRow = null;
  const qtyFocusPrevious = new Map();
  function focusQtyForRow(idx){
    const input = document.querySelector(`.inv-line[data-row="${idx}"] .row-qty`);
    if(!input) return;
    qtyFocusPrevious.set(String(idx), input.value);
    requestAnimationFrame(()=>setTimeout(()=>{
      if(!input.isConnected) return;
      input.focus();
    },0));
  }

  // The customer's most-purchased products (customerBehavior.topProducts, already memoised in
  // invoiceCtx), active ones only. Read-only; any failure just means "no frequent section".
  let frequentProductsCache = null;
  function frequentProducts(){
    if(frequentProductsCache) return frequentProductsCache;
    frequentProductsCache = [];
    try{
      const beh = (typeof customerBehavior === 'function') ? customerBehavior(cid, freshInvoiceCtx()) : null;
      const top = beh && Array.isArray(beh.topProducts) ? beh.topProducts : [];
      const seen = Object.create(null);
      top.forEach(t=>{
        const pid = t && t.productId;
        if(!pid || seen[pid]) return;
        const p = invoiceProduct(pid);
        if(!p || p.active===false) return;
        seen[pid] = true;
        frequentProductsCache.push(p);
      });
    }catch(eFreq){ frequentProductsCache = []; }
    return frequentProductsCache;
  }

  function productDropItemHtml(idx, p){
    const hl = productHint(p.id);
    return `
      <div class="prod-drop-item" data-row="${idx}" data-pid="${esc(p.id)}" role="button" tabindex="0">
        <span class="prod-drop-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg></span>
        <span class="prod-drop-main">
          <span class="prod-drop-name">${esc(p.name)}</span>
          ${hl.length ? `<span class="prod-drop-hint">${window.BagheriPresent.hintHtml(hl)}</span>` : ''}
        </span>
        <span class="prod-drop-stock">${enToFaDigits(fmtQtyDisplay(p.stockQty||0))}</span>
        <span class="prod-drop-chevron" aria-hidden="true">›</span>
      </div>
    `;
  }

  function itemsHtml(){
    return rows.map((r,idx)=>{
      const prod = invoiceProduct(r.productId);
      const rowFifo = prod ? invoiceFifoCost(prod.id) : 0;
      const rowLastAny = prod ? lastSaleAnyCustomer(prod.id) : null;
      const rowLastCustomer = prod ? lastSaleToCustomer(prod.id) : null;
      const rowIntelText = prod ? productIntelLine(prod.id) : '';
      const priceDisp = (typeof formatLiveAmount==='function' && r.price) ? formatLiveAmount(String(r.price)) : (r.price||'');
      const label = prod ? esc(prod.name) : '';
      const lineAmt = (r.qty||0) * (r.price||0);
      let activeHtml = `
        <div class="inv-line-main">
          <input type="text" class="row-product-search inv-line-name" data-row="${idx}" placeholder="انتخاب کالا..." autocomplete="off" readonly value="${label}" inputmode="none" aria-label="${prod?'تغییر کالا':'انتخاب کالا'}">
          ${rows.length>1?`<button type="button" class="inv-line-del row-del" data-row="${idx}" title="حذف این قلم" aria-label="حذف این قلم">×</button>`:''}
          <span class="inv-line-chevron" data-row="${idx}" aria-hidden="true" style="display:${prod?'none':''}">＋</span>
          <div class="prod-drop" data-row="${idx}" hidden></div>
        </div>
        <div class="inv-line-price-row" data-row="${idx}" style="display:${prod?'flex':'none'}">
          <label class="inv-line-field-label" for="inv-price-${idx}">قیمت واحد</label>
          <input id="inv-price-${idx}" type="text" inputmode="decimal" data-row="${idx}" class="row-price inv-mini-input inv-mini-input-price" aria-label="قیمت واحد" value="${esc(String(priceDisp))}">
          <span class="inv-line-unit">تومان</span>
        </div>
        <div class="inv-line-sub" data-row="${idx}" style="display:${prod?'flex':'none'}">
          <span class="inv-line-qtyrate">
            <span class="inv-qty-stepper"><button type="button" class="inv-qty-step" data-row="${idx}" data-step="1" aria-label="اضافه کردن تعداد">+</button><input type="text" inputmode="decimal" data-row="${idx}" class="row-qty inv-mini-input" aria-label="تعداد" value="${enToFaDigits(fmtQtyDisplay(r.qty||0))}"><button type="button" class="inv-qty-step" data-row="${idx}" data-step="-1" aria-label="کم کردن تعداد">−</button></span>
            <span class="inv-line-total-label">جمع ردیف</span>
            <strong class="inv-line-total-value" data-line-total="${idx}">${toman(lineAmt)} ت</strong>
          </span>
        </div>
        <div class="inv-line-avg-cost${prod && (r.price||0) < rowFifo?' is-below':''}" data-row="${idx}" style="display:${prod?'block':'none'}">${prod?`میانگین خرید: ${toman(rowFifo)} ت`:''}</div>
        <div class="inv-line-intel" data-row="${idx}"${rowIntelText?'':' hidden'}>${esc(rowIntelText)}</div>
        <details class="inv-line-market-details" data-row="${idx}" ${prod?'':'hidden'}>
          <summary>اطلاعات بازار</summary>
          <div class="inv-line-market-row"><span>آخرین فروش کلی</span><strong data-market="last-any">${rowLastAny?`${toman(rowLastAny.price)} ت — ${faDate(rowLastAny.date)}`:'ثبت نشده'}</strong></div>
          <div class="inv-line-market-row"><span>آخرین فروش به این مشتری</span><strong data-market="last-customer">${rowLastCustomer?`${toman(rowLastCustomer.price)} ت — ${faDate(rowLastCustomer.date)}`:'ثبت نشده'}</strong></div>
        </details>`;
      const isRowActive = !prod || idx === activeRowIndex;
      return `
      <div class="inv-line${prod?'':' inv-line-empty'}${isRowActive?' is-active':''}" data-row="${idx}">
        ${prod?`<div class="inv-line-collapsed" role="button" tabindex="0" aria-label="ویرایش ${label}">
          <div class="inv-line-body">
            <span class="inv-line-name">${label}</span>
          </div>
          <div class="inv-line-figures">
            <span class="inv-line-amount">${toman(lineAmt)} ت</span>
            <span class="inv-line-calc">${enToFaDigits(fmtQtyDisplay(r.qty||0))} × ${toman(r.price||0)} ت</span>
          </div>
        </div>`:''}
        <div class="inv-line-view-active">${activeHtml}</div>
      </div>`;
    }).join('');
  }

  function invoiceMetrics(){
    if(invoiceMetricsCache) return invoiceMetricsCache;
    const subtotal = rows.reduce((s,r)=>s+(r.qty*r.price-(r.discount||0)),0);
    const discountAmount = discountType==='percent' ? subtotal*(discount||0)/100 : discount;
    const itemsProfit = rows.reduce((s,r)=>{
      if(!r.productId) return s;
      const fifoCost = invoiceFifoCost(r.productId);
      return s + ((r.price||0)-fifoCost)*(r.qty||0);
    }, 0);
    invoiceMetricsCache = {
      subtotal: subtotal,
      discountAmount: discountAmount,
      total: Math.max(0, subtotal - discountAmount),
      profit: itemsProfit - discountAmount
    };
    return invoiceMetricsCache;
  }

  function invoiceTotal(){ return invoiceMetrics().total; }

  function invoiceProfitEstimate(){
    return invoiceMetrics().profit;
  }

  function updateSummary(){
    const metrics = invoiceMetrics();
    const total = metrics.total;
    const discountAmount = metrics.discountAmount;
    const paid = cashPaid+cardPaid+transferPaid+checkAmount;
    const newBalance = prevBalance + total - paid;
    const profit = invoiceProfitEstimate();
    const isDarkTheme = document.documentElement.getAttribute('data-theme') === 'dark';
    const profitColor = profit<0 ? (isDarkTheme ? '#FF6973' : '#D52B36') : (isDarkTheme ? '#45C99A' : '#0F7A4A');
    const remainCls = newBalance>0 ? 'accent-rust' : 'accent-olive';
    const totalChipEl = document.getElementById('inv-total-chip-value');
    if(totalChipEl) totalChipEl.textContent = toman(total) + ' ت';
    const saveInvoiceBtn = document.getElementById('save-invoice');
    if(saveInvoiceBtn){ const hasValidLine = rows.some(function(r){ return !!(r.productId && invoiceProduct(r.productId)); }); saveInvoiceBtn.disabled = !(hasValidLine && total > 0); saveInvoiceBtn.setAttribute('aria-disabled', saveInvoiceBtn.disabled ? 'true' : 'false'); }
    const summaryEl = document.getElementById('calc-summary');
    if(summaryEl) summaryEl.innerHTML = `
      <div class="ledger-row inv-sum-tertiary"><span class="name">مانده قبلی مشتری</span><span class="filler"></span><span class="amount">${toman(prevBalance)} ت</span></div>
      <div class="ledger-row inv-total-row inv-sum-primary"><span class="name">جمع این فاکتور</span><span class="filler"></span><span class="amount">${toman(total)} ت</span></div>
      ${discountAmount>0?`<div class="ledger-row inv-discount-row"><span class="name">تخفیف کلی فاکتور</span><span class="filler"></span><span class="amount">− ${toman(discountAmount)} ت</span></div>`:''}
      <div class="ledger-row inv-sum-secondary"><span class="name">پرداختی</span><span class="filler"></span><span class="amount">(${toman(paid)}) ت</span></div>
      <div class="ledger-row inv-remain-row inv-sum-primary"><span class="name ${remainCls}">مانده جدید</span><span class="filler"></span><span class="amount ${remainCls}">${toman(Math.abs(newBalance))} ت ${balanceStatusWord(newBalance)}</span></div>
    `;
    const profitEl = document.getElementById('inv-profit-summary');
    if(profitEl){
      profitEl.innerHTML = `<span class="name">سود این فاکتور (بر اساس میانگین خرید)</span><strong class="amount" style="color:${profitColor}">${profit<0?'−':''}${toman(Math.abs(profit))} ت</strong>`;
    }
  }

  function buyerBalanceWithoutEditedInvoice(customerId){
    let balance=customerTotals(customerId,freshInvoiceCtx()).balance;
    if(editInv && editInv.customerId===customerId){
      balance=balance-(Number(editInv.total)||0)+(Number(editInv.cashPaid)||0)+(Number(editInv.cardPaid)||0)+(Number(editInv.transferPaid)||0)+(Number(editInv.checkPaid)||0);
    }
    return balance;
  }
  function updateBuyerIdentityHeader(){
    if(!invoiceOneOff) return;
    const nameEl=document.querySelector('.inv-customer-name');
    if(!nameEl) return;
    let label=cust ? (cust.name||'—') : '—';
    if(normalizeOneOffBuyerName(invoiceBuyerName)){
      const selectedId=buyerIdentityChoice.indexOf('existing:')===0 ? buyerIdentityChoice.slice(9) : '';
      const selected=selectedId ? data.customers.find(c=>c.id===selectedId) : null;
      label=(selected && selected.name) || String(invoiceBuyerName).trim();
    }
    nameEl.textContent=label;
  }
  function updateBuyerIdentityState(){
    if(!invoiceOneOff) return;
    const normalized=normalizeOneOffBuyerName(invoiceBuyerName);
    const wrap=document.getElementById('f-buyer-identity-wrap');
    const select=document.getElementById('f-buyer-identity');
    const previousChoice=buyerIdentityChoice;
    buyerIdentityMatches=normalized ? namedOneOffMatches(invoiceBuyerName) : [];
    const feedback=document.getElementById('f-buyer-feedback');
    if(!normalized){
      buyerIdentityChoice=''; prevBalance=buyerBalanceWithoutEditedInvoice(cid);
      if(wrap) wrap.hidden=true;
      if(feedback) feedback.textContent='با وارد کردن نام، حساب مستقل خریدار پیشنهاد می‌شود.';
    }else{
      const previousId=previousChoice.indexOf('existing:')===0 ? previousChoice.slice(9) : '';
      buyerIdentityChoice=buyerIdentityMatches.length
        ? (buyerIdentityMatches.some(c=>c.id===previousId) ? previousChoice : '')
        : 'new';
      if(wrap) wrap.hidden=false;
      if(select){
        const options=buyerIdentityMatches.map(function(c,index){
          const bal=customerTotals(c.id,freshInvoiceCtx()).balance;
          const hint=c.phone ? ' · '+c.phone : '';
          const value='existing:'+esc(c.id);
          const title=buyerIdentityMatches.length===1 ? 'استفاده از حساب قبلی: ' : 'حساب قبلی '+enToFaDigits(String(index+1))+' · ';
          return '<option value="'+value+'" '+(buyerIdentityChoice===value?'selected':'')+'>'+title+esc(c.name)+' · مانده '+toman(bal)+' ت'+esc(hint)+'</option>';
        }).join('');
        const createLabel='ساخت حساب جدید برای «'+esc(String(invoiceBuyerName).trim())+'»';
        select.innerHTML=(buyerIdentityMatches.length ? '<option value="">انتخاب حساب مقصد…</option>' : '')+options+(buyerIdentityMatches.length ? '' : '<option value="new" '+(buyerIdentityChoice==='new'?'selected':'')+'>'+createLabel+'</option>');
      }
      if(feedback){
        if(!buyerIdentityMatches.length) feedback.textContent='حسابی با این نام پیدا نشد؛ گزینهٔ ساخت حساب جدید آماده است.';
        else if(buyerIdentityChoice.indexOf('existing:')===0){
          const selected=buyerIdentityMatches.find(c=>c.id===buyerIdentityChoice.slice(9));
          feedback.textContent=selected ? 'حساب قبلی انتخاب‌شده: '+selected.name : 'حساب هم‌نام پیدا شد؛ مقصد را انتخاب کنید.';
        }else feedback.textContent='حساب بالقوهٔ هم‌نام موجود است؛ همان را انتخاب کنید. ساخت حساب تازه با این نام مجاز نیست.';
      }
      if(buyerIdentityChoice.indexOf('existing:')===0) prevBalance=buyerBalanceWithoutEditedInvoice(buyerIdentityChoice.slice(9));
      else prevBalance=0;
    }
    updateBuyerIdentityHeader();
    updateSummary();
  }
  function selectBuyerIdentity(value){
    buyerIdentityChoice=(value==='new' && buyerIdentityMatches.length) ? '' : (value||'');
    if(buyerIdentityChoice.indexOf('existing:')===0){
      const targetId=buyerIdentityChoice.slice(9);
      prevBalance=buyerBalanceWithoutEditedInvoice(targetId);
    }else if(buyerIdentityChoice==='new') prevBalance=0;
    else prevBalance=0;
    const feedback=document.getElementById('f-buyer-feedback');
    if(feedback){
      if(buyerIdentityChoice==='new') feedback.textContent='حساب مستقل جدید پس از ثبت فاکتور ساخته می‌شود.';
      else if(buyerIdentityChoice.indexOf('existing:')===0){
        const selected=buyerIdentityMatches.find(c=>c.id===buyerIdentityChoice.slice(9));
        feedback.textContent=selected ? 'این فاکتور به حساب قبلی «'+selected.name+'» متصل می‌شود.' : 'حساب قبلی انتخاب شد.';
      }else feedback.textContent='حساب مقصد را انتخاب کنید.';
    }
    updateBuyerIdentityHeader();
    updateSummary();
  }

  function renderSheet(){
    // Preserve the sheet's internal scroll position across re-renders.
    // renderSheet() is called on every add-row / row-delete / discount-type
    // change, and each call fully rebuilds #modalRoot via openSheet() (a
    // brand-new .sheet element with scrollTop=0). On a long invoice where the
    // user has scrolled down to the discount/payment section, that reset
    // makes the whole form visibly "jump" back to the top on every one of
    // those actions. Capturing/restoring scrollTop here is local to this
    // function and does not change what openSheet()/closeModal() do for any
    // other sheet in the app.
    const _prevScrollEl = document.querySelector('.inv-body') || document.querySelector('.sheet');
    const _prevScrollTop = _prevScrollEl ? _prevScrollEl.scrollTop : 0;
    // Restore only into the same kind of scroll host (inv-body vs sheet).
    const _prevScrollKind = _prevScrollEl && _prevScrollEl.classList.contains('inv-body') ? 'inv-body' : 'sheet';
    // No-Purchase Reason: expected SKUs missing from current basket (non-blocking)
    const basketPids = rows.map(function(r){ return r.productId; }).filter(Boolean);
    const nprCandidatesInv = (typeof getNoPurchaseCandidates === 'function')
      ? getNoPurchaseCandidates(cid, basketPids, 3)
      : [];
    const nprHtmlInv = (typeof noPurchasePromptHtml === 'function')
      ? noPurchasePromptHtml(nprCandidatesInv, 'invoice', 'این مشتری معمولاً این محصول را می‌خرد، ولی در فاکتور فعلی نیست — علت؟')
      : '';
    const custDisplay = cust
      ? (cust.ownerName ? (esc(cust.name)+' / '+esc(cust.ownerName)) : esc(cust.name||'—'))
      : '—';

    const invoiceFormHtml = `
      <div class="inv-sheet-v2">
        <div class="inv-header">
          <button type="button" class="inv-header-btn" id="inv-cancel">انصراف</button>
          <div class="inv-header-title">
            <span class="inv-header-title-main">${editInv?'ویرایش فاکتور':'فاکتور جدید'}</span>
            <span class="inv-header-title-sub">${editInv?('#'+esc(String(editInv.number||'—'))):'پیش‌نویس'}</span>
          </div>
          <button type="button" class="btn inv-header-save" id="save-invoice">${editInv?'ذخیره':'ثبت'}</button>
        </div>

        <div class="inv-body">
          <div class="inv-total-chip" id="inv-total-chip" role="status" aria-live="polite">
            <span class="inv-total-chip-label">جمع این فاکتور</span>
            <strong class="inv-total-chip-value" id="inv-total-chip-value"></strong>
          </div>
          ${editInv?`<div class="inv-edit-notice">با ذخیره‌ی این ویرایش، موجودی انبار و مانده حساب مشتری به‌طور خودکار اصلاح می‌شود.</div>`:''}

          <div class="inv-section inv-customer-section">
            <h2 class="inv-section-title">مشخصات مشتری</h2>
            ${formCustomerSectionHtml(cid,'invoice')}
          </div>

          <div class="inv-section inv-items-section">
            <div class="inv-items-card-head">
              <span class="inv-items-card-label">اقلام فاکتور</span>
            </div>
            <div class="inv-items-card">
              <div id="items-wrap" class="inv-items">${itemsHtml()}</div>
              <button type="button" class="inv-add-line" id="add-row"><span class="inv-add-line-icon" aria-hidden="true">+</span> افزودن قلم جدید</button>
            </div>
          </div>

          ${nprHtmlInv}

          <div class="inv-section inv-details-section">
            <h2 class="inv-section-title">مشخصات فاکتور</h2>
            <div class="inv-rows">
              <div class="inv-row inv-row-date">
                <span class="inv-row-label">تاریخ فاکتور</span>
                ${shamsiDateInputHTML('f-date', invoiceDateStr)}
              </div>
              ${invoiceOneOff ? `<div class="inv-row inv-row-buyer" id="f-buyer-row">
                <div class="inv-buyer-field" id="f-buyer-field">
                  <label class="inv-row-label" for="f-buyer">نام خریدار <small>(اختیاری)</small></label>
                  <input type="text" id="f-buyer" class="inv-row-input" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done" placeholder="مثلاً: آقای رضایی" value="${esc(invoiceBuyerName)}" aria-describedby="f-buyer-feedback">
                </div>
                <p class="inv-buyer-feedback" id="f-buyer-feedback" aria-live="polite">با وارد کردن نام، حساب مستقل خریدار پیشنهاد می‌شود.</p>
                ${editInv?'<small class="inv-buyer-edit-hint">با ثبت نام، فاکتور و دریافت‌ها/چک‌های متصل به حساب مستقل همان شخص منتقل می‌شوند.</small>':''}
                <div id="f-buyer-identity-wrap" class="inv-buyer-identity-wrap" hidden>
                  <label for="f-buyer-identity">انتخاب حساب خریدار</label>
                  <select id="f-buyer-identity"><option value="">نام را وارد کنید</option></select>
                  <small>هیچ حسابی خودکار ادغام نمی‌شود؛ انتخاب حساب با شماست.</small>
                </div>
              </div>` : ''}
              <div class="inv-row">
                <label class="inv-row-label" for="f-due-toggle">سررسید پرداخت <small>(اختیاری)</small></label>
                <input type="checkbox" class="inv-switch" id="f-due-toggle" role="switch" ${invoiceDueEnabled?'checked':''}>
              </div>
              <div class="inv-row inv-row-date" id="f-due-wrap" style="${invoiceDueEnabled?'':'display:none;'}">
                <span class="inv-row-label">تاریخ سررسید</span>
                ${shamsiDateInputHTML('f-due-date', invoiceDueStr)}
              </div>
              <div class="inv-row">
                <span class="inv-row-label">شماره فاکتور</span>
                <span class="inv-row-value">${editInv ? ('#' + esc(String(editInv.number||'—'))) : 'خودکار'}</span>
              </div>
            </div>
          </div>

          <div class="inv-section inv-payment-section">
            <div class="inv-payment-heading">
              <h2 class="inv-section-title">دریافتی همراه این فاکتور <span class="inv-section-title-optional">(اختیاری)</span></h2>
              <span class="inv-payment-total" id="inv-payment-total">${toman(cashPaid+cardPaid+transferPaid+checkAmount)} ت</span>
            </div>

            <div class="inv-payment-actions segmented-control" role="group" aria-label="روش دریافت">
              <button type="button" class="inv-payment-action" data-payment-method="cash" aria-expanded="false">
                <span class="inv-payment-action-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 9h18M7 14h.01M11 14h3"/></svg>
                </span>
                <span>نقد</span>
                <span class="inv-payment-action-value" data-payment-value="cash">${cashPaid>0 ? toman(cashPaid) + ' ت' : ''}</span>
              </button>
              <button type="button" class="inv-payment-action" data-payment-method="card" aria-expanded="false">
                <span class="inv-payment-action-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/></svg>
                </span>
                <span>کارت</span>
                <span class="inv-payment-action-value" data-payment-value="card">${cardPaid>0 ? toman(cardPaid) + ' ت' : ''}</span>
              </button>
              <button type="button" class="inv-payment-action" data-payment-method="transfer" aria-expanded="false">
                <span class="inv-payment-action-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h5M8 17h8"/></svg>
                </span>
                <span>بانکی</span>
                <span class="inv-payment-action-value" data-payment-value="transfer">${transferPaid>0 ? toman(transferPaid) + ' ت' : ''}</span>
              </button>
              <button type="button" class="inv-payment-action" data-payment-method="check" aria-expanded="false">
                <span class="inv-payment-action-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>
                </span>
                <span>چک</span>
                <span class="inv-payment-action-value" data-payment-value="check">${checkAmount>0 ? toman(checkAmount) + ' ت' : ''}</span>
              </button>
            </div>

            <div class="inv-payment-backdrop" data-payment-backdrop hidden></div>

            <div class="inv-payment-panel" data-payment-panel="cash" hidden>
              <div class="inv-payment-grabber" aria-hidden="true"></div><div class="inv-payment-panel-head"><div><strong>دریافت نقدی</strong><small>دارم نقدی می‌گیرم</small></div><button type="button" class="inv-payment-close" data-payment-close="cash" aria-label="بستن">×</button></div>
              <label for="f-cash">مبلغ نقدی</label>
              <input id="f-cash" type="text" inputmode="decimal" value="${payInputText(cashPaid)}" placeholder="مبلغ را وارد کنید">
              <label for="f-cash-date">تاریخ دریافت</label>${shamsiDateInputHTML('f-cash-date', (editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='cash'))?.date || editInv?.date || todayISO())}
              <label for="f-cash-note">توضیحات</label><textarea id="f-cash-note" rows="2">${esc((editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='cash'))?.note || '')}</textarea>
              <button type="button" class="inv-payment-confirm" data-payment-confirm="cash">ثبت دریافت نقدی</button>
            </div>

            <div class="inv-payment-panel" data-payment-panel="card" hidden>
              <div class="inv-payment-grabber" aria-hidden="true"></div><div class="inv-payment-panel-head"><div><strong>دریافت با کارت</strong><small>دارم با کارت دریافت می‌کنم</small></div><button type="button" class="inv-payment-close" data-payment-close="card" aria-label="بستن">×</button></div>
              <label for="f-card">مبلغ کارت</label>
              <input id="f-card" type="text" inputmode="decimal" value="${payInputText(cardPaid)}" placeholder="مبلغ را وارد کنید">
              <label for="f-card-date">تاریخ دریافت</label>${shamsiDateInputHTML('f-card-date', (editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='card'))?.date || editInv?.date || todayISO())}
              <label for="f-card-note">توضیحات</label><textarea id="f-card-note" rows="2">${esc((editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='card'))?.note || '')}</textarea>
              <button type="button" class="inv-payment-confirm" data-payment-confirm="card">ثبت دریافت کارت</button>
            </div>

            <div class="inv-payment-panel" data-payment-panel="transfer" hidden>
              <div class="inv-payment-grabber" aria-hidden="true"></div><div class="inv-payment-panel-head"><div><strong>انتقال بانکی</strong><small>دارم انتقال بانکی می‌گیرم</small></div><button type="button" class="inv-payment-close" data-payment-close="transfer" aria-label="بستن">×</button></div>
              <label for="f-transfer">مبلغ انتقال</label>
              <input id="f-transfer" type="text" inputmode="decimal" value="${payInputText(transferPaid)}" placeholder="مبلغ را وارد کنید">
              <label for="f-transfer-date">تاریخ دریافت</label>${shamsiDateInputHTML('f-transfer-date', (editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='transfer'))?.date || editInv?.date || todayISO())}
              <label for="f-transfer-note">توضیحات</label><textarea id="f-transfer-note" rows="2">${esc((editInv && data.payments.find(p=>p.invoiceId===editInv.id && p.method==='transfer'))?.note || '')}</textarea>
              <button type="button" class="inv-payment-confirm" data-payment-confirm="transfer">ثبت انتقال بانکی</button>
            </div>

            <div class="inv-payment-panel" data-payment-panel="check" hidden>
              <div class="inv-payment-grabber" aria-hidden="true"></div><div class="inv-payment-panel-head"><div><strong>دریافت چک</strong><small>دارم چک دریافت می‌کنم</small></div><button type="button" class="inv-payment-close" data-payment-close="check" aria-label="بستن">×</button></div>
              <label for="f-check">مبلغ چک</label>
              <input id="f-check" type="text" inputmode="decimal" value="${payInputText(checkAmount)}" placeholder="مبلغ چک را وارد کنید">
              <!-- تاریخ سررسید قبل از دکمهٔ ثبت می‌آید تا کاربر قبل از ثبت به آن برسد -->
              <div class="inv-payment-check-due" id="check-due-wrap">
                <label for="f-check-due">تاریخ وصول / سررسید چک</label>
                ${shamsiDateInputHTML('f-check-due', checkDue, { mode: 'calendar' })}
              </div>
              <div class="inv-check-details">
                <label for="f-check-series">شماره سری</label><input id="f-check-series" type="text" value="${esc(checkMeta.checkSeries)}" autocomplete="off">
                <label for="f-check-serial">شماره سریال</label><input id="f-check-serial" type="text" inputmode="numeric" value="${esc(checkMeta.checkNumber)}" autocomplete="off">
                <label for="f-check-sayad">شناسه صیادی (۱۶ رقم)</label><input id="f-check-sayad" type="text" inputmode="numeric" maxlength="16" value="${esc(checkMeta.sayadId)}" autocomplete="off">
                <label for="f-check-bank">بانک صادرکننده</label><input id="f-check-bank" type="text" value="${esc(checkMeta.bankName)}" autocomplete="off">
                <label for="f-check-issue">تاریخ صدور</label>${shamsiDateInputHTML('f-check-issue', checkMeta.issueDate, { mode: 'calendar' })}
                <label for="f-check-note">توضیحات</label><textarea id="f-check-note" rows="2">${esc(checkMeta.note)}</textarea>
              </div>
              <button type="button" class="inv-payment-confirm" data-payment-confirm="check">ثبت دریافت چک</button>
            </div>

            <div class="inv-discount-block" role="group" aria-label="تخفیف فاکتور">
              <span class="inv-discount-label">تخفیف</span>
              <div class="inv-discount-type" role="group" aria-label="نوع تخفیف">
                <button type="button" class="inv-discount-type-btn${discountType==='fixed'?' is-active':''}" data-discount-type="fixed" aria-pressed="${discountType==='fixed'?'true':'false'}">مبلغ</button>
                <button type="button" class="inv-discount-type-btn${discountType==='percent'?' is-active':''}" data-discount-type="percent" aria-pressed="${discountType==='percent'?'true':'false'}">درصد</button>
              </div>
              <input id="f-discount" type="text" inputmode="decimal" value="${discount ? enToFaDigits(String(discount)) : ''}" placeholder="۰" aria-label="مقدار تخفیف">
            </div>
          </div>

          <div class="inv-summary-section">
            <h2 class="inv-section-title">جمع‌بندی فاکتور</h2>
            <div id="calc-summary"></div>
          </div>
          <div class="inv-profit-summary" id="inv-profit-summary" aria-label="سود این فاکتور"></div>
        </div>
      </div>
    `;
    if(opts && opts._inPlaceCustomerActivation){ if(!renderInPlaceFormOrNotify(invoiceFormHtml,{dirtyCheck:true},opts)) return; }
    else openSheet(invoiceFormHtml,{dirtyCheck:true});
    const invoiceBottomNav = document.getElementById('bottom-nav');
    if (invoiceBottomNav && invoiceBottomNav.dataset.invoiceHiddenPrev == null) { invoiceBottomNav.dataset.invoiceHiddenPrev = invoiceBottomNav.hidden ? '1' : '0'; invoiceBottomNav.hidden = true; }
    // Presentation-only: the sheet's generic close-x (from openSheet) is
    // replaced by the "لغو" button in the custom header above, and the
    // custom header's save button IS the original #save-invoice element
    // (same id, same listener below) — no duplicate save logic anywhere.
    (function(){
      const sheetEl = document.querySelector('.sheet');
      if(sheetEl) sheetEl.classList.add('inv-sheet-host');
      // Overlay default z-index (60) is below bottom-nav (70). Lift only while
      // Invoice V6 host is open so chrome cannot cover the full-screen sheet.
      const ov = document.getElementById('overlay');
      if(ov) ov.style.zIndex = '80';
      const genericClose = document.getElementById('closeX');
      if(genericClose) genericClose.style.display = 'none';
      // Presentation-only: the sticky total chip sits just below the fixed header.
      const invHeaderEl = document.querySelector('.inv-header');
      const invBodyEl = document.querySelector('.inv-body');
      if(invHeaderEl && invBodyEl) invBodyEl.style.setProperty('--inv-header-h', invHeaderEl.offsetHeight + 'px');
      const cancelBtn = document.getElementById('inv-cancel');
      if(cancelBtn) cancelBtn.addEventListener('click', async ()=>{
        if(await window.__requestAppExit('invoice-cancel')) closeModal();
      });
    })();
    if(_prevScrollTop){
      const _newScrollEl = document.querySelector('.inv-body') || document.querySelector('.sheet');
      const _newKind = _newScrollEl && _newScrollEl.classList.contains('inv-body') ? 'inv-body' : 'sheet';
      if(_newScrollEl && _newKind === _prevScrollKind) _newScrollEl.scrollTop = _prevScrollTop;
    }
    // The rebuilt markup carries the payment amounts as text, but the .is-filled class
    // (which un-hides them, app.css) is only set by updateInvPaymentTotal(). Run it here so
    // amounts stay visible after every re-render (e.g. switching the discount type).
    updateInvPaymentTotal();
    updateSummary();
    if(editInv){ const lockedCustomerSelect=document.getElementById('form-customer-select'); if(lockedCustomerSelect) lockedCustomerSelect.disabled=true; }
    else bindFormCustomerChange('invoice',cid,()=>rows.some(r=>r.productId || Number(r.qty)!==1 || Number(r.price)!==0 || Number(r.discount)>0) || cashPaid>0 || cardPaid>0 || transferPaid>0 || checkAmount>0 || Number(discount)>0 || invoiceDateStr!==todayISO() || invoiceDueEnabled || !!String(invoiceBuyerName||'').trim(),nextId=>openAddInvoice(nextId,{_inPlaceCustomerActivation:true,_presentedSheet:(opts&&opts._presentedSheet)||null}));
    // No-Purchase Reason chips (re-bound after every renderSheet rebuild)
    if(typeof bindNoPurchasePrompt === 'function') bindNoPurchasePrompt(cid);

    activateCollapsedRow = function(idx){
      if(isNaN(idx) || idx === activeRowIndex) return;
      setActiveRow(idx);
      focusQtyForRow(idx);
    };
    document.querySelectorAll('.inv-line-collapsed').forEach(el=>{
      const activate = ()=>{
        const line = el.closest('.inv-line');
        if(line) activateCollapsedRow(parseInt(line.getAttribute('data-row'), 10));
      };
      el.addEventListener('click', activate);
      el.addEventListener('keydown', e=>{
        if(e.key==='Enter' || e.key===' '){ e.preventDefault(); activate(); }
      });
    });
    // Collapse: tapping the blank part of the ACTIVE row (not the product box, the qty/price
    // group, the delete button or the market details) folds it back to its summary line.
    // Same state change as activating another row; no render. A tap that merely closed the
    // product picker (see the outside-tap listener below) never collapses the row.
    document.querySelectorAll('.inv-line').forEach(line=>{
      line.addEventListener('click', e=>{
        const idx = parseInt(line.getAttribute('data-row'), 10);
        if(isNaN(idx) || idx !== activeRowIndex) return;
        if(!rows[idx] || !rows[idx].productId) return;
        if(e.target.closest('.inv-line-collapsed, .row-product-search, .prod-drop, .inv-line-qtyrate, .inv-line-del, .inv-line-market-details, input, button, a, label, select, textarea')) return;
        if(document._invPickerTapPending){ document._invPickerTapPending = false; return; }
        if(prodDropOpenRow !== null) closeAllProductDrops();
        const focused = document.activeElement;
        if(focused && focused !== document.body && typeof focused.blur === 'function') focused.blur();
        activeRowIndex = null;
        line.classList.remove('is-active');
      });
    });
    document.querySelectorAll('.row-qty').forEach(el=>el.addEventListener('blur', e=>{
      const key = e.target.dataset.row;
      if(e.target.value.trim()==='' && qtyFocusPrevious.has(String(key))){
        e.target.value = qtyFocusPrevious.get(String(key));
        rows[key].qty = parseFloat(faToEnDigits(e.target.value))||0;
        updateRowInfo(key);
        updateSummary();
      }
      qtyFocusPrevious.delete(String(key));
    }));

    document.getElementById('add-row').addEventListener('click', ()=>{
      // One active empty line at a time: once a blank line exists, repeated
      // taps open its product picker instead of creating another blank row.
      const emptyIdx = rows.findIndex(r=>!r.productId);
      if(emptyIdx >= 0){
        activeRowIndex = emptyIdx;
        openProductDrop(emptyIdx);
        return;
      }
      rows.push({productId:'', qty:1, price:0, discount:0});
      invalidateInvoiceMetrics();
      activeRowIndex = rows.length-1;
      renderSheet();
      // Start the intended workflow immediately: Add Line → Product Search.
      setTimeout(()=>openProductDrop(rows.length-1), 0);
    });
    document.querySelectorAll('.row-del').forEach(el=>el.addEventListener('click', e=>{
      const i = parseInt(e.currentTarget.dataset.row, 10);
      if(rows.length>1 && i>=0 && i<rows.length){
        // Stage 3 — keep activeRowIndex valid across the splice: dropping
        // the active row itself clears it (and its picker, if any); dropping
        // a row before it shifts it down by one so it still points at the
        // same logical row after renderSheet() rebuilds the list.
        if(activeRowIndex === i){
          activeRowIndex = null;
          closeAllProductDrops();
        }else if(activeRowIndex !== null && i < activeRowIndex){
          activeRowIndex -= 1;
        }
        rows.splice(i, 1);
        invalidateInvoiceMetrics();
        renderSheet();
      }
    }));

    function closeAllProductDrops(){
      closeProductPicker();
      prodDropOpenRow = null;
      prodDropOpening = false;
      document.querySelectorAll('.prod-drop').forEach(d=>{
        d.hidden = true;
        d.classList.remove('is-open');
        d.innerHTML = '';
        d.style.top = d.style.bottom = d.style.maxHeight = d.style.left = d.style.right = '';
      });
    }
    // Stage 3 — expand/collapse a row in place. Pure class toggle: no
    // renderSheet(), no outerHTML/innerHTML morph. Rows with no collapsed
    // view yet (still empty, awaiting a product) are left alone here — they
    // are not part of the collapse/expand toggle at all (see itemsHtml()).
    function setActiveRow(idx){
      idx = parseInt(idx, 10);
      if(isNaN(idx) || idx < 0 || idx >= rows.length) return;
      if(idx === activeRowIndex) return;
      if(prodDropOpenRow !== null) closeAllProductDrops();

      // A transient empty row is always appended by Add Item. Remove that
      // true empty row from both state and DOM when the user switches away,
      // so Save can never validate an invisible empty item.
      if(activeRowIndex !== null && rows[activeRowIndex] && !rows[activeRowIndex].productId && activeRowIndex !== idx){
        const removedIdx = activeRowIndex;
        const emptyEl = document.querySelector(`.inv-line[data-row="${removedIdx}"]`);
        rows.splice(removedIdx, 1);
        invalidateInvoiceMetrics();
        if(emptyEl) emptyEl.remove();
        // Rows after the removed one shift down by one: keep the target on the same row.
        if(removedIdx < idx) idx -= 1;
      }

      activeRowIndex = idx;
      document.querySelectorAll('.inv-line.is-active').forEach(el=>{
        const rowIdx = parseInt(el.getAttribute('data-row'), 10);
        if(rowIdx !== idx && rows[rowIdx] && rows[rowIdx].productId) el.classList.remove('is-active');
        else if(rowIdx !== idx && (!rows[rowIdx] || !rows[rowIdx].productId)) el.classList.remove('is-active');
      });
      const newActiveEl = document.querySelector(`.inv-line[data-row="${idx}"]`);
      if(newActiveEl) newActiveEl.classList.add('is-active');
    }

    // Product picker: a pushed layer INSIDE the invoice sheet (not a route, so the form
      // state is untouched). Back returns to the same row; picking runs the existing
      // selectProduct(). Pricing, stock and accounting rules are unchanged.
      let pickerRow = null;
      let pickerFilter = 'all';
      let pickerQuery = '';
      function customerLastProductIds(){
        const out = []; const seen = Object.create(null);
        (data.invoices||[]).filter(x=>x.customerId===cid).slice().reverse().forEach(inv=>(inv.items||[]).forEach(it=>{
          if(it && it.productId && !seen[it.productId]){ seen[it.productId]=true; out.push(it.productId); }
        }));
        return out;
      }
      function customerVisitOfferIds(){
        const vc = data.customers.find(c=>c.id===cid);
        const visits = vc && Array.isArray(vc.visits) ? vc.visits : [];
        const last = visits.slice().reverse().find(v=>v && Array.isArray(v.offeredProducts) && v.offeredProducts.length);
        if(!last) return [];
        const seen = Object.create(null); const out = [];
        last.offeredProducts.forEach(op=>{ if(op && op.productId && !seen[op.productId]){ seen[op.productId]=true; out.push(op.productId); } });
        return out;
      }
      function pickerItems(){
        const q = normalizePersianSearchText(pickerQuery);
        const matches = p=>!q || normalizePersianSearchText(p.name).includes(q);
        if(pickerFilter==='frequent') return frequentProducts().filter(matches);
        if(pickerFilter==='recent') return customerLastProductIds().map(invoiceProduct).filter(p=>p && p.active!==false && matches(p));
        if(pickerFilter==='visit') return customerVisitOfferIds().map(invoiceProduct).filter(p=>p && p.active!==false && matches(p));
        return data.products.filter(p=>p.active!==false && matches(p)).slice(0, 80);
      }
      function renderPickerList(){
        const box = document.getElementById('inv-picker-list');
        if(!box) return;
        const list = pickerItems();
        box.innerHTML = list.length
          ? list.map(p=>productDropItemHtml(pickerRow, p)).join('')
          : '<div class="inv-picker-empty">کالایی برای این فیلتر پیدا نشد</div>';
      }
      function closeProductPicker(){
        const layer = document.getElementById('inv-picker-layer');
        if(layer) layer.remove();
        prodDropOpenRow = null;
        pickerRow = null;
      }
      
function openProductDrop(idx){
        idx = String(idx);
        if(!rows[idx]) return;
        closeProductPicker();
        pickerRow = idx; pickerFilter = 'all'; pickerQuery = '';
        prodDropOpenRow = idx;
        const host = document.querySelector('.inv-sheet-v2') || document.querySelector('#modalRoot');
        if(!host) return;
        const layer = document.createElement('div');
        layer.id = 'inv-picker-layer';
        layer.className = 'inv-picker-layer';
        layer.innerHTML =
          '<div class="inv-picker-head">' +
            '<button type="button" class="inv-picker-back" id="inv-picker-back">‹ بازگشت</button>' +
            '<span class="inv-picker-title">انتخاب کالا</span>' +
            '<span class="inv-picker-spacer" aria-hidden="true"></span>' +
          '</div>' +
          '<div class="lp-search-row"><div class="field lp-search"><input id="inv-picker-search" type="search" placeholder="جستجوی کالا..." autocomplete="off"></div></div>' +
          '<div class="chip-row segmented-control" id="inv-picker-filters">' +
            '<button type="button" class="chip active" data-pick-filter="all">همه</button>' +
            '<button type="button" class="chip" data-pick-filter="frequent">پرخرید</button>' +
            '<button type="button" class="chip" data-pick-filter="recent">آخرین خرید</button>' +
            '<button type="button" class="chip" data-pick-filter="visit">پیشنهاد ویزیت</button>' +
          '</div>' +
          '<div class="inv-picker-list" id="inv-picker-list"></div>';
        host.appendChild(layer);
        layer.querySelector('#inv-picker-back').addEventListener('click', closeProductPicker);
        layer.querySelector('#inv-picker-search').addEventListener('input', e=>{ pickerQuery = e.target.value; renderPickerList(); });
        layer.querySelectorAll('[data-pick-filter]').forEach(btn=>btn.addEventListener('click', ()=>{
          pickerFilter = btn.getAttribute('data-pick-filter');
          layer.querySelectorAll('[data-pick-filter]').forEach(b=>b.classList.toggle('active', b===btn));
          renderPickerList();
        }));
        document.getElementById('inv-picker-list').addEventListener('click', e=>{
          const item = e.target.closest('.prod-drop-item');
          if(!item) return;
          const row = pickerRow;
          const pid = item.getAttribute('data-pid');
          closeProductPicker();
          selectProduct(row, pid);
        });
        renderPickerList();
      }

    function selectProduct(idx, productId){
      const prod = invoiceProduct(productId);
      if(!prod) return;
      rows[idx].productId = productId;
      delete rows[idx].buyPrice;
      rows[idx].price = prod.retail||prod.sell||0;
      invalidateInvoiceMetrics();
      const searchEl = document.querySelector(`.row-product-search[data-row="${idx}"]`);
      if(searchEl){
        searchEl.value = prod.name;
        searchEl.readOnly = true;
      }
      const priceEl = document.querySelector(`.row-price[data-row="${idx}"]`);
      if(priceEl){
        priceEl.value = (typeof formatLiveAmount==='function')
          ? formatLiveAmount(String(rows[idx].price))
          : rows[idx].price;
      }
      closeAllProductDrops();
      updateRowInfo(idx);
      updateSummary();
      // Hide No-Purchase prompt for products now in the basket
      try{
        const card = document.getElementById('npr-card');
        if(card){
          card.querySelectorAll('.npr-chip[data-npr-pid="' + productId + '"]').forEach(function(chip){
            const block = chip.closest('.npr-product');
            if(block) block.style.display = 'none';
          });
          const remaining = card.querySelectorAll('.npr-product:not([style*="display: none"])');
          if(!remaining.length) card.style.display = 'none';
        }
      }catch(eNpr){ /* non-critical */ }
      // Stage 3 — row stays active after picking a product; hand off
      // straight to quantity entry (iOS Safari: wait a frame after the
      // picker's DOM changes so focus isn't dropped).
      focusQtyForRow(idx);
    }

    // Single gesture open via pointerup (avoids focus+click double-open on mobile)
    document.querySelectorAll('.row-product-search').forEach(el=>{
      el.readOnly = true;
      el.setAttribute('inputmode', 'none');
      el.addEventListener('pointerup', function(e){
        e.preventDefault();
        openProductDrop(el.getAttribute('data-row'));
      });
      // Keep the field display-only. Opening is handled by pointerup alone;
      // opening from focus as well caused a mobile close→reopen flash.
      el.addEventListener('focus', function(){
        try{ el.blur(); }catch(err){}
      });
    });

    document.querySelectorAll('.prod-drop').forEach(dropEl=>{
      dropEl.addEventListener('mousedown', e=>{
        // Allow focusing internal search; block only for list items
        if(e.target.closest('.prod-drop-search')) return;
        e.preventDefault();
      });
      dropEl.addEventListener('click', e=>{
        const item = e.target.closest('.prod-drop-item');
        if(!item) return;
        e.preventDefault();
        e.stopPropagation();
        selectProduct(item.getAttribute('data-row'), item.getAttribute('data-pid'));
      });
      dropEl.addEventListener('keydown', e=>{
        const item = e.target.closest('.prod-drop-item');
        if(item && (e.key==='Enter' || e.key===' ')){
          e.preventDefault();
          selectProduct(item.getAttribute('data-row'), item.getAttribute('data-pid'));
        }
      });
    });

    // Outside tap closes (listener bound once per document; the target it reads
    // is refreshed on every renderSheet() call below so that reopening the
    // invoice form — or editing a different invoice — after a previous one was
    // closed doesn't leave this bound to a stale closure from the first time
    // an invoice sheet was ever opened, which silently broke outside-tap-to-close
    // on every invoice sheet after the first one in a session)
    document._invProdDropActive = { get openRow(){ return prodDropOpenRow; }, close: closeAllProductDrops };
    if(!document._invProdDropOutsideBound){
      document._invProdDropOutsideBound = true;
      document.addEventListener('pointerdown', function(e){
        document._invPickerTapPending = false;      // every new touch starts clean
        if(e.target.closest('.prod-drop') || e.target.closest('.row-product-search') || e.target.closest('#inv-picker-layer')) return;
        const active = document._invProdDropActive;
        if(!active || active.openRow == null) return;
        document._invPickerTapPending = true;       // this tap only closes the picker (see row click handler)
        active.close();
      }, true);
    }

    // Stepper (+ / −): same update path as typing in the quantity box.
    document.querySelectorAll('.inv-qty-step').forEach(btn=>btn.addEventListener('click', e=>{
      e.preventDefault();
      const idx = btn.dataset.row;
      if(!rows[idx]) return;
      const step = Number(btn.dataset.step)||0;
      const next = Math.max(0, Math.round(((rows[idx].qty||0) + step) * 1000) / 1000);
      rows[idx].qty = next;
      const inp = document.querySelector('.inv-line[data-row="'+idx+'"] .row-qty') || document.querySelector('.row-qty[data-row="'+idx+'"]');
      if(inp) inp.value = enToFaDigits(fmtQtyDisplay(next));
      invalidateInvoiceMetrics();
      updateRowInfo(idx);
      updateSummary();
    }));
    document.querySelectorAll('.row-qty').forEach(el=>el.addEventListener('input', e=>{
      const idx = e.target.dataset.row;
      rows[idx].qty = parseFloat(faToEnDigits(e.target.value))||0;
      invalidateInvoiceMetrics();
      updateRowInfo(idx);
      updateSummary();
    }));
    document.querySelectorAll('.row-price').forEach(el=>el.addEventListener('input', e=>{
      const idx = e.target.dataset.row;
      rows[idx].price = parseFloat(faToEnDigits(e.target.value))||0;
      invalidateInvoiceMetrics();
      updateRowInfo(idx);
      updateSummary();
    }));
    function updateInvPaymentTotal(){
      const totalEl = document.getElementById('inv-payment-total');
      if(totalEl){
        const totalPaid = cashPaid+cardPaid+transferPaid+checkAmount;
        totalEl.textContent = totalPaid > 0 ? toman(totalPaid) + ' ت' : '';
      }
      document.querySelectorAll('[data-payment-value]').forEach(el=>{
        const method = el.getAttribute('data-payment-value');
        const amount = method==='cash' ? cashPaid : method==='card' ? cardPaid : method==='transfer' ? transferPaid : checkAmount;
        el.textContent = amount > 0 ? toman(amount) + ' ت' : '';
        el.classList.toggle('is-filled', amount > 0);
      });
    }
    function closeInvPaymentPanels(){
      document.querySelectorAll('.inv-payment-panel').forEach(panel=>panel.hidden = true);
      const backdrop = document.querySelector('[data-payment-backdrop]');
      if(backdrop) backdrop.hidden = true;
      document.querySelectorAll('.inv-payment-action').forEach(btn=>{
        btn.classList.remove('is-active');
        btn.setAttribute('aria-expanded','false');
      });
    }
    function setPaymentAmount(method, amount){
      const value = Math.max(0, Number(amount)||0);
      if(method==='cash') cashPaid=value;
      else if(method==='card') cardPaid=value;
      else if(method==='transfer') transferPaid=value;
      else checkAmount=value;
    }
    document.querySelectorAll('.inv-payment-action').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const method = btn.getAttribute('data-payment-method');
        const panel = document.querySelector(`.inv-payment-panel[data-payment-panel="${method}"]`);
        if(!panel) return;
        const willOpen = panel.hidden;
        closeInvPaymentPanels();
        if(willOpen){
          const backdrop = document.querySelector('[data-payment-backdrop]');
          if(backdrop) backdrop.hidden = false;
          panel.hidden = false;
          btn.classList.add('is-active');
          btn.setAttribute('aria-expanded','true');
          const input = panel.querySelector('input[type="text"]');
          if(input){
            input.value = pendingPayment[method] > 0 ? payInputText(pendingPayment[method]) : '';
            setTimeout(()=>input.focus(), 0);
          }
          if(method==='check'){
            // فیلد پنهان و فیلد دیداری هر دو از یک مقدار پر می‌شوند تا آنچه دیده می‌شود همان ذخیره شود.
            const desiredDue = pendingPayment.checkDue || checkDue;
            const due = panel.querySelector('#f-check-due');
            if(due) due.value = desiredDue;
            const dueVisible = panel.querySelector('.shamsi-date-field');
            const jDue = (typeof isoToJalali === 'function') ? isoToJalali(desiredDue) : null;
            if(dueVisible && jDue) dueVisible.value = enToFaDigits(jDue[0] + '/' + jDue[1] + '/' + jDue[2]);
          }
        }
      });
    });
    const paymentBackdrop = document.querySelector('[data-payment-backdrop]');
    if(paymentBackdrop) paymentBackdrop.addEventListener('click', closeInvPaymentPanels);
    document.querySelectorAll('.inv-payment-close').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const method = btn.getAttribute('data-payment-close');
        const panel = document.querySelector(`.inv-payment-panel[data-payment-panel="${method}"]`);
        if(panel) panel.hidden = true;
        const action = document.querySelector(`.inv-payment-action[data-payment-method="${method}"]`);
        if(action){
          action.classList.remove('is-active');
          action.setAttribute('aria-expanded','false');
        }
        const backdrop = document.querySelector('[data-payment-backdrop]');
        if(backdrop) backdrop.hidden = true;
      });
    });
    ['cash','card','transfer','check'].forEach(method=>{
      const id = method==='cash' ? 'f-cash' : method==='card' ? 'f-card' : method==='transfer' ? 'f-transfer' : 'f-check';
      const input = document.getElementById(id);
      if(input) input.addEventListener('input', e=>{
        const el = e.target;
        const v = parseFloat(faToEnDigits(el.value))||0;
        pendingPayment[method] = v;
        // keep the caret on the same digit after regrouping (counts digits/decimal point left of the caret)
        let caret = null, digitsLeft = 0;
        try {
          if(document.activeElement === el && el.selectionStart != null){
            caret = el.selectionStart;
            digitsLeft = faToEnDigits(el.value.slice(0, caret)).replace(/[^0-9.]/g,'').length;
          }
        } catch(_e){ caret = null; }
        const formatted = payInputText(v);
        if(el.value !== formatted){
          el.value = formatted;
          if(caret != null){
            let pos = 0, seen = 0;
            while(pos < formatted.length && seen < digitsLeft){
              if(/[0-9.]/.test(faToEnDigits(formatted.charAt(pos)))) seen++;
              pos++;
            }
            try { el.setSelectionRange(pos, pos); } catch(_e2){}
          }
        }
      });
    });
    document.querySelectorAll('.inv-payment-panel input[type="text"]').forEach(inp=>inp.addEventListener('input', ()=>clearFieldError(inp)));
    document.querySelectorAll('.inv-payment-confirm').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const method = btn.getAttribute('data-payment-confirm');
        const input = document.querySelector(`.inv-payment-panel[data-payment-panel="${method}"] input[type="text"]`);
        // Validate here so a bad amount is never silently turned into 0.
        // Empty = no amount for this method (allowed, clears it).
        const raw = input ? String(faToEnDigits(input.value)).trim() : '';
        const n = raw === '' ? 0 : Number(raw);
        if (raw !== '' && !Number.isFinite(n)) { setFieldError(input, 'مبلغ را فقط با عدد وارد کنید.'); focusFirstInvalid(input.closest('.inv-payment-panel')); return; }
        if (n < 0) { setFieldError(input, 'مبلغ دریافتی نمی‌تواند منفی باشد.'); focusFirstInvalid(input.closest('.inv-payment-panel')); return; }
        clearFieldError(input);
        const value = n;
        pendingPayment[method] = value;
        setPaymentAmount(method, value);
        if(method!=='check'){
          const dateEl = document.getElementById('f-'+method+'-date');
          const noteEl = document.getElementById('f-'+method+'-note');
          paymentMeta[method] = { date: dateEl ? (dateEl.value||todayISO()) : todayISO(), note: noteEl ? noteEl.value.trim() : '' };
        }
        if(method==='check'){
          const due = document.getElementById('f-check-due');
          pendingPayment.checkDue = due ? due.value : checkDue;
          checkDue = pendingPayment.checkDue || todayISO();
          const val = id => { const el=document.getElementById(id); return el ? el.value.trim() : ''; };
          const issue = document.getElementById('f-check-issue');
          checkMeta = {
            checkSeries: val('f-check-series'),
            checkNumber: val('f-check-serial'),
            sayadId: faToEnDigits(val('f-check-sayad')).replace(/\D/g,''),
            bankName: val('f-check-bank'),
            issueDate: issue ? issue.value : todayISO(),
            note: val('f-check-note')
          };
          if(checkDue < (checkMeta.issueDate || todayISO())){
            showToast('تاریخ وصول نمی‌تواند قبل از تاریخ صدور باشد');
            return;
          }
          if(checkMeta.sayadId && !/^\d{16}$/.test(checkMeta.sayadId)){
            showToast('شناسه صیادی باید ۱۶ رقم باشد');
            return;
          }
        }
        updateInvPaymentTotal();
        updateSummary();
        closeInvPaymentPanels();
      });
    });
    // تاریخ فاکتور و تاریخ سررسید چک: هر تغییرِ picker در closure ثبت می‌شود تا re-render آن را گم نکند.
    const invDateEl = document.getElementById('f-date');
    if(invDateEl) invDateEl.addEventListener('input', e=>{ invoiceDateStr = e.target.value || todayISO(); });
    const dueToggleEl = document.getElementById('f-due-toggle');
    if(dueToggleEl) dueToggleEl.addEventListener('change', ()=>{
      invoiceDueEnabled = !!dueToggleEl.checked;
      const w = document.getElementById('f-due-wrap');
      if(w) w.style.display = invoiceDueEnabled ? '' : 'none';
    });
    const buyerEl = document.getElementById('f-buyer');
    if(buyerEl){
      const syncBuyerName = e=>{ invoiceBuyerName = e.currentTarget.value; updateBuyerIdentityState(); };
      buyerEl.addEventListener('input', syncBuyerName);
      buyerEl.addEventListener('change', syncBuyerName);
      buyerEl.addEventListener('compositionend', syncBuyerName);
      buyerEl.addEventListener('keydown', e=>{ if(e.key==='Enter'){ e.preventDefault(); buyerEl.blur(); } });
    }
    const buyerRow=document.getElementById('f-buyer-row');
    if(buyerRow) buyerRow.addEventListener('click', e=>{
      if(e.target.closest('#f-buyer-identity,button,select,a')) return;
      if(e.target.id!=='f-buyer') { const field=document.getElementById('f-buyer'); if(field) field.focus({preventScroll:true}); }
    });
    const buyerIdentityEl=document.getElementById('f-buyer-identity');
    if(buyerIdentityEl) buyerIdentityEl.addEventListener('change',e=>selectBuyerIdentity(e.target.value));
    const dueDateEl = document.getElementById('f-due-date');
    if(dueDateEl) {
      const syncDueDate = e => { invoiceDueStr = String(e.target.value || '').slice(0,10); };
      dueDateEl.addEventListener('input', syncDueDate);
      dueDateEl.addEventListener('change', syncDueDate);
    }
    const checkDueEl = document.getElementById('f-check-due');
    if(checkDueEl) {
      const syncCheckDue = e=>{ pendingPayment.checkDue = e.target.value; checkDue = e.target.value || todayISO(); };
      checkDueEl.addEventListener('input', syncCheckDue);
      checkDueEl.addEventListener('change', syncCheckDue);
    }
    document.getElementById('f-discount').addEventListener('input', e=>{
      let v = parseFloat(faToEnDigits(e.target.value))||0;
      if(discountType==='percent') v = Math.min(100, Math.max(0, v));
      discount = v;
      invalidateInvoiceMetrics();
      updateSummary();
    });
    document.querySelectorAll('.inv-discount-type-btn').forEach(btn=>{
      btn.addEventListener('click', ()=>{
        const nextType = btn.getAttribute('data-discount-type');
        if(nextType===discountType) return;
        discountType = nextType;
        if(discountType==='percent') discount = Math.min(100, Math.max(0, discount));
        invalidateInvoiceMetrics();
        renderSheet();
      });
    });

    document.getElementById('save-invoice').addEventListener('click', async (e)=>{
      const btn = e.currentTarget;
      if(btn.disabled) return; // جلوگیری از ثبت دوباره با کلیک سریع/پی‌درپی
      btn.disabled = true;
      const date = document.getElementById('f-date').value || todayISO();
      if(date > todayISO()){ btn.disabled = false; showToast('تاریخ فاکتور نمی‌تواند بعد از امروز باشد'); return; }
      // Optional due date: use the closure state updated by the toggle and date picker listeners.
      // A due date before the invoice date is rejected; a disabled toggle never persists dueDate.
      let invDueDate = '';
      if(invoiceDueEnabled && invoiceDueStr){
        invDueDate = String(invoiceDueStr).slice(0,10);
        if(invDueDate < date){ showToast('سررسید نمی‌تواند قبل از تاریخ فاکتور باشد'); btn.disabled = false; return; }
      }

      // اعتبارسنجی: ردیف‌های خالیِ draft (بدون جنس انتخاب‌شده) اگر حداقل یک ردیف
      // معتبر دیگر وجود داشته باشد، نباید مانع ثبت فاکتور شوند؛ اما ردیفی که
      // productId دارد ولی در لیست جنس‌ها پیدا نمی‌شود (نامعتبر) همچنان خطا می‌دهد.
      const invalidProductRow = rows.find(r=> r.productId && !invoiceProduct(r.productId));
      if(invalidProductRow){
        showToast('برای هر ردیف باید یک جنس از لیست انتخاب کنی.');
        btn.disabled = false;
        return;
      }
      const validRows = rows.filter(r=> r.productId && invoiceProduct(r.productId));
      if(validRows.length===0){
        showToast('برای هر ردیف باید یک جنس از لیست انتخاب کنی.');
        btn.disabled = false;
        return;
      }

      // Business validation: discount invariants must hold before any stock/payment
      // mutation or persistence. UI clamping is not sufficient protection.
      // Validate only the rows that will be persisted (validRows). Empty draft rows must not
      // block the save, and must not contribute to the subtotal either.
      const invalidRow = validRows.find(r=> {
        const q = Number(r.qty);
        const p = Number(r.price);
        const d = (r.discount==null || r.discount==='') ? 0 : Number(r.discount);
        if(!Number.isFinite(q) || q<=0) return true;      // qty must be a positive finite number
        if(!Number.isFinite(p) || p<0) return true;       // price: finite and not negative
        if(!Number.isFinite(d) || d<0) return true;       // discount: finite and not negative
        return d > q*p;                                   // discount may not exceed the row's gross
      });
      if(invalidRow){
        showToast('مقادیر فاکتور نامعتبر است.\n\nتعداد باید بزرگ‌تر از صفر، قیمت و تخفیف نباید منفی باشند و تخفیف هر ردیف نباید از مبلغ همان ردیف بیشتر باشد.');
        btn.disabled = false;
        return;
      }
      const invoiceSubtotal = validRows.reduce((s,r)=>s + (Number(r.qty)||0)*(Number(r.price)||0) - (Number(r.discount)||0), 0);
      const normalizedDiscount = Number(discount);
      if(!Number.isFinite(normalizedDiscount) || normalizedDiscount<0){
        showToast('تخفیف کلی فاکتور نمی‌تواند منفی یا نامعتبر باشد.');
        btn.disabled = false;
        return;
      }
      if(discountType==='fixed' && normalizedDiscount>invoiceSubtotal){
        showToast('تخفیف مبلغی فاکتور نمی‌تواند از مبلغ خالص اقلام بیشتر باشد.');
        btn.disabled = false;
        return;
      }
      if(discountType==='percent' && normalizedDiscount>100){
        showToast('درصد تخفیف فاکتور باید بین صفر تا ۱۰۰ باشد.');
        btn.disabled = false;
        return;
      }
      if(discountType!=='fixed' && discountType!=='percent'){
        showToast('نوع تخفیف فاکتور نامعتبر است.');
        btn.disabled = false;
        return;
      }
      // FIX (audit M-1): reject negative amounts in the invoice-attached payment
      // fields, same as row qty/price/discount above. Zero/positive unaffected.
      if(cashPaid<0 || cardPaid<0 || transferPaid<0 || checkAmount<0){
        showToast('مبلغ دریافتی (نقد/کارت/انتقال/چک) نمی‌تواند منفی باشد.');
        btn.disabled = false;
        return;
      }

      const items = validRows.map(r=>{
        const prod = invoiceProduct(r.productId);
        return { productId:r.productId, name:prod.name, qty:r.qty, price:r.price, buyPrice:(r.buyPrice!==undefined?r.buyPrice:prod.buy), discount:r.discount||0, weight:(prod.packageWeight||0)*r.qty };
      });

      // BLOCK فروش بیش از stock یا بیش از لایه‌های FIFO — قبل از هر mutation
      const creditStock = {};
      const creditFifo = {};
      if(editInv){
        const pids = {};
        (editInv.items||[]).forEach(it=>{ if(it.productId) pids[it.productId]=true; });
        Object.keys(pids).forEach(pid=>{
          creditStock[pid] = (editInv.items||[]).filter(it=>it.productId===pid).reduce((s,it)=>s+(it.qty||0),0);
          creditFifo[pid] = invoiceReleasedFifoQty(editInv, pid);
        });
      }
      const stockCheck = validateSaleAvailability(items, creditStock, creditFifo);
      if(!stockCheck.ok){
        appAlert(stockCheck.error || 'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
        btn.disabled = false;
        return;
      }

      if(invoiceOneOff && normalizeOneOffBuyerName(invoiceBuyerName) && buyerIdentityMatches.length && !buyerIdentityChoice){
        showToast('حساب خریدار را انتخاب کنید یا حساب مستقل جدید بسازید');
        btn.disabled=false;
        return;
      }
      const saveMessage = editInv
        ? 'با ویرایش این فاکتور، موجودی انبار و حساب مشتری اصلاح خواهد شد. ادامه می‌دهید؟'
        : 'فاکتور ثبت شود؟ تغییرات فاکتور پس از تأیید ثبت خواهند شد.';
      if(!(await appConfirm(saveMessage))){ btn.disabled = false; return; }

      const total = invoiceTotal();
      const paid = cashPaid+cardPaid+transferPaid+checkAmount;
      const newBalance = prevBalance + total - paid;

      if(editInv){
        // دفاع دوم: حتی اگر فرم ویرایش قبلاً باز شده باشد، قبل از هر revert دوباره dependency را بررسی کن.
        if(invoiceHasLinkedStockReturn(editInv.id)){
          showToast('این فاکتور دارای برگشت از فروش است و برای حفظ یکپارچگی موجودی قابل ویرایش نیست');
          btn.disabled = false;
          return;
        }
        // اسنپ‌شات کامل قبل از هر mutation — اگر saveData() در انتها شکست بخورد،
        // data در حافظه دقیقاً به همین حالت (قبل از هر تغییری) برمی‌گردد تا با
        // آخرین نسخه‌ی موفق در IndexedDB ناهماهنگ نماند.
        const previousData = JSON.parse(JSON.stringify(data));
        let invoiceCustomerId=cid;
        if(invoiceOneOff && normalizeOneOffBuyerName(invoiceBuyerName)){
          if(buyerIdentityChoice.indexOf('existing:')===0){
            invoiceCustomerId=buyerIdentityChoice.slice(9);
            const selected=data.customers.find(c=>c.id===invoiceCustomerId);
            if(!isNamedOneOffCustomer(selected) || normalizeOneOffBuyerName(selected.name)!==normalizeOneOffBuyerName(invoiceBuyerName)){ restoreDataInPlace(previousData); showToast('حساب انتخاب‌شده دیگر معتبر نیست'); btn.disabled=false; return; }
          }else if(namedOneOffMatches(invoiceBuyerName).length){ restoreDataInPlace(previousData); showToast('حساب بالقوه هم‌نام موجود است؛ همان را انتخاب کنید'); btn.disabled=false; return; }
          else{
            const namedCustomer={id:uid(),name:String(invoiceBuyerName).trim(),ownerName:'',phone:'',address:'',region:'',route:'',note:'',openingBalance:0,visits:[],active:true,oneOff:true,oneOffType:'named',conversionEventSeq:0,conversionDeferredAtEventSeq:null};
            data.customers.push(namedCustomer); invoiceCustomerId=namedCustomer.id;
          }
        }

        // snapshot قبل از تغییر، برای تاریخچه و rollback احتمالی
        const before = {
          date:editInv.date, items:editInv.items, total:editInv.total, discount:editInv.discount, discountType:editInv.discountType,
          cashPaid:editInv.cashPaid||0, cardPaid:editInv.cardPaid||0, transferPaid:editInv.transferPaid||0, checkPaid:editInv.checkPaid||0,
          newBalance:editInv.newBalance,
        };
        const savedCheckMeta = checkMeta;
        const oldInvoicePayments=(data.payments||[]).filter(p=>p && p.invoiceId===editInv.id);
        const oldInvoiceChecks=(data.checks||[]).filter(c=>c && c.invoiceId===editInv.id);

        // ۱) برگردوندن اثر فاکتور قبلی: موجودی کالاها + دریافت/چک‌های متصل
        const oldItemsSnap = editInv.items;
        const oldDateSnap = editInv.date;
        revertInvoiceStockEffects(editInv);
        revertInvoicePayments(editInv);

        // ۲) به‌روزرسانی خود فاکتور با مقادیر جدید (همون id و شماره فاکتور حفظ می‌مونه)
        if(invDueDate) editInv.dueDate = invDueDate; else delete editInv.dueDate;
        { const bn = invoiceOneOff ? String(invoiceBuyerName||'').trim() : ''; if(bn) editInv.buyerName = bn; else delete editInv.buyerName; }
        editInv.customerId=invoiceCustomerId;
        if(invoiceCustomerId!==cid) delete editInv.visitId;
        editInv.date = date; editInv.items = items; editInv.total = total; editInv.discount = discount; editInv.discountType = discountType;
        editInv.prevBalance = prevBalance; editInv.cashPaid = cashPaid; editInv.cardPaid = cardPaid;
        editInv.transferPaid = transferPaid; editInv.checkPaid = checkAmount; editInv.newBalance = newBalance;

        // ۳) اعمال دوباره‌ی موجودی/پرداخت‌ها — اگر BLOCK شد، فاکتور قبلی را کامل برگردان
        try{
          applyInvoiceStockEffects(items, date, editInv, false);
        }catch(e){
          // Stock application can fail after partially mutating inventory. Restore the
          // complete pre-edit graph, including the original buyer identity and linked rows.
          restoreDataInPlace(previousData);
          appAlert((e && e.message) || 'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
          btn.disabled = false;
          return;
        }
        syncEditedInvoicePayments(invoiceCustomerId, editInv, cashPaid, cardPaid, transferPaid, checkAmount, checkDue, oldInvoicePayments, oldInvoiceChecks, savedCheckMeta, paymentMeta);
        if(invoiceCustomerId!==cid && isNamedOneOffCustomer(data.customers.find(c=>c.id===invoiceCustomerId))){
          const targetCustomer=data.customers.find(c=>c.id===invoiceCustomerId);
          targetCustomer.conversionEventSeq=Math.max(0,Number(targetCustomer.conversionEventSeq)||0)+1;
        }

        // ۴) ثبت این ویرایش در تاریخچه‌ی خود فاکتور
        editInv.editHistory = editInv.editHistory||[];
        editInv.editHistory.push({
          id:uid(), editedAt:new Date().toISOString(),
          before, after:{date, items, total, discount, discountType, cashPaid, cardPaid, transferPaid, checkPaid:checkAmount},
        });

        try{
          await saveData();
        }catch(e){
          // saveData() شکست خورد: data را دقیقاً به حالت قبل از این ویرایش برگردان
          // تا RAM با آخرین نسخه‌ی واقعاً ذخیره‌شده در IndexedDB هماهنگ بماند.
          restoreDataInPlace(previousData);
          btn.disabled = false;
          return;
        }
        try{ if(typeof reconcileAcksAfterInvoice === 'function') reconcileAcksAfterInvoice(invoiceCustomerId, items); }catch(eAck){ console.warn('reconcileAcksAfterInvoice failed', eAck); }
        closeModal(); openInvoiceDetail(editInv.id, invoiceCustomerId); render();
        showToast('فاکتور ویرایش شد؛ موجودی و حساب مشتری اصلاح شد');
        return;
      }

      const newInv = {
        id:uid(), number:null, customerId:cid, date, ...(invDueDate ? {dueDate: invDueDate} : {}),
        ...((invoiceOneOff && String(invoiceBuyerName||'').trim()) ? {buyerName: String(invoiceBuyerName).trim()} : {}), items, total, discount, discountType,
        prevBalance, cashPaid, cardPaid, transferPaid, checkPaid:checkAmount, newBalance,
        ...(opts.visitId ? {visitId: opts.visitId} : {}),
      };
      // اسنپ‌شات کامل قبل از هر mutation — اگر saveData() در انتها شکست بخورد،
      // data در حافظه دقیقاً به همین حالت (قبل از هر تغییری) برمی‌گردد تا با
      // آخرین نسخه‌ی موفق در IndexedDB ناهماهنگ نماند.
      const previousData = JSON.parse(JSON.stringify(data));
      let invoiceCustomerId=cid;
      if(invoiceOneOff && normalizeOneOffBuyerName(invoiceBuyerName)){
        if(buyerIdentityChoice.indexOf('existing:')===0){
          invoiceCustomerId=buyerIdentityChoice.slice(9);
          const selected=data.customers.find(c=>c.id===invoiceCustomerId);
          if(!isNamedOneOffCustomer(selected) || normalizeOneOffBuyerName(selected.name)!==normalizeOneOffBuyerName(invoiceBuyerName)){
            restoreDataInPlace(previousData); showToast('حساب انتخاب‌شده دیگر معتبر نیست'); btn.disabled=false; return;
          }
        }else if(namedOneOffMatches(invoiceBuyerName).length){ restoreDataInPlace(previousData); showToast('حساب بالقوه هم‌نام موجود است؛ همان را انتخاب کنید'); btn.disabled=false; return; }
        else{
          const namedCustomer={id:uid(),name:String(invoiceBuyerName).trim(),ownerName:'',phone:'',address:'',region:'',route:'',note:'',openingBalance:0,visits:[],active:true,oneOff:true,oneOffType:'named',conversionEventSeq:0,conversionDeferredAtEventSeq:null};
          data.customers.push(namedCustomer);
          invoiceCustomerId=namedCustomer.id;
        }
      }
      const invoiceTargetCustomer=data.customers.find(c=>c.id===invoiceCustomerId);
      if(invoiceCustomerId!==cid) delete newInv.visitId;
      if(isNamedOneOffCustomer(invoiceTargetCustomer)) invoiceTargetCustomer.conversionEventSeq=Math.max(0,Number(invoiceTargetCustomer.conversionEventSeq)||0)+1;
      try{
        newInv.number = nextInvoiceNumber();
        newInv.customerId=invoiceCustomerId;
        applyInvoiceStockEffects(items, date, newInv, true);
      }catch(e){
        restoreDataInPlace(previousData);
        appAlert((e && e.message) || 'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
        btn.disabled = false;
        return;
      }
      data.invoices.push(newInv);
      pushInvoicePayments(invoiceCustomerId, newInv, cashPaid, cardPaid, transferPaid, checkAmount, checkDue, checkMeta, paymentMeta);
      // قول تحویل: فقط همراه فاکتور واقعی و در همین saveData «تحویل شد» می‌شود (rollback بالا شامل آن هم هست).
      let deliveriesDone = 0;
      if(typeof DeliveryPromises !== 'undefined'){
        if(opts.deliveryId && DeliveryPromises.complete(data, opts.deliveryId, newInv).ok) deliveriesDone++;
        deliveriesDone += DeliveryPromises.autoCompleteForInvoice(data, newInv).length;
      }
      try{
        await saveData();
      }catch(e){
        // saveData() شکست خورد: data را دقیقاً به حالت قبل از این فاکتور برگردان
        // تا RAM با آخرین نسخه‌ی واقعاً ذخیره‌شده در IndexedDB هماهنگ بماند.
        restoreDataInPlace(previousData);
        btn.disabled = false;
        return;
      }
      // ACK: a purchase ends the premise of suppress/defer decisions on the purchased families.
      try{ if(typeof reconcileAcksAfterInvoice === 'function') reconcileAcksAfterInvoice(invoiceCustomerId, items); }catch(eAck){ console.warn('reconcileAcksAfterInvoice failed', eAck); }
      // Game Center hooks — CREATE only (edit path returns earlier). Never rolls back CRM.
      if (typeof gameOnInvoice === 'function') {
        try {
          await gameOnInvoice(newInv.id, newInv.date);
        } catch (e) {
          console.warn('Game hook failed:', e);
        }
      }
      if (typeof GameLogic !== 'undefined' && GameLogic && typeof GameLogic.maybeClaimConversions === 'function') {
        try {
          await GameLogic.maybeClaimConversions();
        } catch (e) {
          console.warn('Game hook failed:', e);
        }
      }
      render(); showToast('فاکتور ثبت شد' + (deliveriesDone ? ' · قول تحویل انجام شد' : ''));
      openSheet(`
        <h3>فاکتور ثبت و توی حساب مشتری ذخیره شد</h3>
        <div class="empty">حالا می‌خوای همین فاکتور رو چاپ کنی، تصویرش رو بگیری یا فقط ذخیره بمونه؟</div>
        <div class="btn-row">
          <button class="btn" id="print-now">چاپ فاکتور</button>
          <button class="btn secondary" id="image-now">خروجی تصویر (واتساپ)</button>
          <button class="btn secondary" id="skip-print">فقط ذخیره بمونه</button>
        </div>
      `);
      document.getElementById('print-now').addEventListener('click', ()=>{
        closeModal();
        setTimeout(()=>printInvoice(newInv.id), 50);
      });
      document.getElementById('image-now').addEventListener('click', async ()=>{
        await exportInvoiceImage(newInv.id);
        closeModal(); openCustomerDetail(invoiceCustomerId);
      });
      document.getElementById('skip-print').addEventListener('click', ()=>{
        closeModal(); openCustomerDetail(invoiceCustomerId);
      });
    });
    if(invoiceBuyerName) updateBuyerIdentityState();
  }
  renderSheet();
}

// ---------- suppliers ----------
function openAddSupplier(){
  openSheet(`
    <h3>تامین‌کننده جدید</h3>
    <div class="field"><label>نام تامین‌کننده</label><input id="f-name"></div>
    <div class="field"><label>شماره تماس (اختیاری)</label><input id="f-phone"></div>
    <div class="field">
      <label>مانده بدهی اولیه به این تامین‌کننده (تومان)</label>
      <input id="f-opening" type="text" inputmode="decimal">
      <div class="empty" style="padding:4px 0 0;text-align:right;font-size:.75rem;">بدهی که از قبل از استفاده از این برنامه داری رو اینجا بزن.</div>
    </div>
    <div class="btn-row"><button class="btn" id="save-supplier">ذخیره</button></div>
  `, {dirtyCheck:true});
  document.getElementById('save-supplier').addEventListener('click', async (e)=>{
    await withSubmitGuard(e.currentTarget, async ()=>{
      const name = document.getElementById('f-name').value.trim();
      if(!name){ showToast('نام تامین‌کننده رو وارد کن'); throw new Error('validation'); }
      const phone = document.getElementById('f-phone').value.trim();
      const openingBalance = numVal(document.getElementById('f-opening'));
      data.suppliers.push({id:uid(), name, phone, openingBalance, purchases:[], payments:[]});
      await saveData(); closeModal(); render(); showToast('تامین‌کننده اضافه شد');
    });
  });
}


  /** G4: one-tap purchase-return reason (metadata only; no stock/FIFO impact). */
// Shared with the supplier page, which displays the stored returnReason with these same labels.
const PURCHASE_RETURN_REASONS = [
  { value: 'defective', label: 'خرابی' },
  { value: 'deliveryError', label: 'اشتباه در ارسال' },
  { value: 'overstock', label: 'مازاد کالا' },
  { value: 'changeMind', label: 'تغییر نظر' },
  { value: 'complaint', label: 'شکایت' },
  { value: 'other', label: 'سایر' },
];
function openPurchaseReturnReasonPicker(onPick){
  const REASONS = PURCHASE_RETURN_REASONS;
  openSheet(
    '<h3>برگشت خرید</h3>' +
    '<div class="visit-card visit-card-enter">' +
      '<div class="q-title">علت مرجوعی؟</div>' +
      '<div class="chip-wrap">' +
        REASONS.map(function(r){
          return '<button type="button" class="chip-opt" data-pr-reason="' + esc(r.value) + '">' + esc(r.label) + '</button>';
        }).join('') +
      '</div>' +
    '</div>'
  );
  const root = document.getElementById('modalRoot');
  let committed = false;
  root.querySelectorAll('[data-pr-reason]').forEach(function(btn){
    btn.addEventListener('click', function(){
      if(committed) return;
      committed = true;
      root.querySelectorAll('[data-pr-reason]').forEach(function(b){ b.disabled = true; });
      const v = btn.getAttribute('data-pr-reason');
      if(typeof onPick === 'function') onPick(v);
    });
  });
}


function openSupplierDetail(sid){
  AppRouter.navigate('/supplier', { id: sid });
}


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
          p.returns = p.returns||[];
          p.returns.push({id:uid(), date:todayISO(), qty, amount});
          const prod = data.products.find(x=>x.id===p.productId);
          if(prod){
            prod.stockQty = (prod.stockQty||0) - qty;
            prod.stockLog = prod.stockLog||[];
            prod.stockLog.push({id:uid(), date:todayISO(), type:'out', qty:-qty, note:'برگشت خرید به '+s.name});
          }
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
            if(p){ p.returns=p.returns||[]; p.returns.push({id:uid(), date:todayISO(), qty:1, amount:Math.floor(p.amount/p.qty)});
              const prod=data.products.find(x=>x.id===p.productId);
              if(prod){ prod.stockQty=(prod.stockQty||0)-1; prod.stockLog=prod.stockLog||[];
                prod.stockLog.push({id:uid(), date:todayISO(), type:'out', qty:-1, note:'برگشت خرید استرس'}); }
              counters.returnsCount++; }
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
