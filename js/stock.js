/* stock.js — inventory apply/revert effects (invoice, purchase, return)
   FIFO layers: minimal surgery on Phase 0 extract.
*/

// ---------- FIFO layer helpers ----------
function ensureInventoryLayers(){
  if(!data.inventoryLayers) data.inventoryLayers = [];
  return data.inventoryLayers;
}

// Suppress floating point residue, without rounding meaningful fractional stock.
function stockDelta(a,b){
  const n=a+b;
  if(!Number.isFinite(n))throw Error('موجودی نامعتبر');
  return Math.abs(n)<=8*Number.EPSILON*(Math.abs(a)+Math.abs(b))?0:n;
}
function openLayersForProduct(productId,asOf){
  return ensureInventoryLayers()
    .filter(l => l.productId===productId && (!asOf||!l.date||l.date<=asOf) && l.status==='open' && (l.qtyRemaining||0)>0)
    .slice()
    .sort((a,b)=>{
      const da = a.date||'';
      const db = b.date||'';
      if(da!==db) return da.localeCompare(db);
      return String(a.id||'').localeCompare(String(b.id||''));
    });
}

function layerById(layerId){
  return ensureInventoryLayers().find(l=>l.id===layerId) || null;
}

function layersForPurchase(purchaseId, productId, itemId){
  const all = ensureInventoryLayers().filter(l=>{
    if(l.purchaseId!==purchaseId) return false;
    if(productId && l.productId!==productId) return false;
    return true;
  });
  if(itemId===undefined || itemId===null || itemId==='') return all;
  const hasItemScoped = all.some(l=>l.itemId != null && l.itemId !== '');
  return all.filter(l=>l.itemId === itemId || (!hasItemScoped && (l.itemId == null || l.itemId === '')));
}

/** Create one inventory layer (purchase or manual/orphan). */
function createInventoryLayer({purchaseId, productId, itemId, qty, unitCost, source, date, note}){
  if(!(qty>0) || !productId) return null;
  const layer = {
    id: uid(),
    purchaseId: purchaseId || null,
    productId,
    itemId: itemId || null,
    qtyOriginal: qty,
    qtyRemaining: qty,
    unitCost: Number(unitCost)||0,
    status: 'open',
    source: source || 'purchase',
    date: date || todayISO(),
    note: note || '',
  };
  ensureInventoryLayers().push(layer);
  return layer;
}

/**
 * Consume qty from open FIFO layers for productId.
 * Returns { ok, allocations:[{layerId,qty,unitCost,cost}], shortfall }
 */
function consumeLayersFIFO(productId, qty, asOf){
  const allocations = [];
  let need = Number(qty)||0;
  if(need<=0) return { ok:true, allocations, shortfall:0 };
  const layers = openLayersForProduct(productId,asOf);
  for(const layer of layers){
    if(need<=0) break;
    const take = Math.min(layer.qtyRemaining, need);
    if(take<=0) continue;
    layer.qtyRemaining = stockDelta(layer.qtyRemaining||0, -take);
    if(layer.qtyRemaining<=0){
      layer.qtyRemaining = 0;
      layer.status = 'depleted';
    }
    allocations.push({
      layerId: layer.id,
      qty: take,
      unitCost: layer.unitCost||0,
      cost: take * (layer.unitCost||0),
    });
    need -= take;
  }
  if(need <= 1e-9) need = 0;
  return { ok: need<=0, allocations, shortfall: Math.max(0, need) };
}

/**
 * Restore previously consumed allocations (sale revert / invoice edit).
 * Voided layers are NOT reactivated — orphan restore layer instead.
 */
function restoreLayerAllocations(allocations){
  if(!Array.isArray(allocations)) return;
  allocations.forEach(a=>{
    if(!(a.qty>0)) return;
    const layer = a.layerId ? layerById(a.layerId) : null;
    if(layer && layer.status!=='voided'){
      layer.qtyRemaining = stockDelta(layer.qtyRemaining||0, +a.qty);
      if(layer.status==='depleted' && layer.qtyRemaining>0) layer.status = 'open';
    } else {
      const pid = (layer && layer.productId) || a.productId || null;
      if(!pid) return;
      createInventoryLayer({
        purchaseId: null,
        productId: pid,
        qty: a.qty,
        unitCost: a.unitCost||0,
        source: 'sale-revert',
        date: todayISO(),
        note: 'بازیابی پس از برگشت فروش (لایه void/حذف\u200cشده)',
      });
    }
  });
}

/** Resolve unitCost for a purchase line (multi or single). */
function purchaseLineUnitCost(purchase, line){
  if(line && line.unitCost>0) return line.unitCost;
  if(purchase.productId && purchase.qty>0 && purchase.amount>0){
    return purchase.amount / purchase.qty;
  }
  if(line && line.lineAmount>0 && line.qty>0) return line.lineAmount / line.qty;
  return 0;
}

function applyPurchaseStockEffects(purchase, supplierName){
  const lines = purchaseLines(purchase);
  const date = purchase.date || todayISO();
  lines.forEach(it=>{
    if(!it.productId || !(it.qty>0)) return;
    const prod = data.products.find(x=>x.id===it.productId);
    if(prod){
      prod.stockQty = stockDelta(prod.stockQty||0, +it.qty);
      prod.stockLog = prod.stockLog||[];
      prod.stockLog.push({id:uid(), date, type:'in', qty:it.qty, note:'خرید از '+(supplierName||''), purchaseId:purchase.id});
    }
    const unitCost = purchaseLineUnitCost(purchase, it);
    createInventoryLayer({
      purchaseId: purchase.id,
      productId: it.productId,
      itemId: it.id || null,
      qty: it.qty,
      unitCost,
      source: 'purchase',
      date,
      note: 'خرید از '+(supplierName||''),
    });
  });
}

function revertPurchaseStockEffects(purchase){
  const lines = purchaseLines(purchase);
  lines.forEach(it=>{
    if(!it.productId || !(it.qty>0)) return;
    const prod = data.products.find(x=>x.id===it.productId);
    if(prod){
      prod.stockQty = stockDelta(prod.stockQty||0, -it.qty);
      prod.stockLog = (prod.stockLog||[]).filter(l=>{
        if(l.purchaseId) return l.purchaseId !== purchase.id;
        return !(l.type==='in' && l.qty===it.qty && l.note && String(l.note).indexOf('خرید از')===0);
      });
    }
  });
  data.inventoryLayers = ensureInventoryLayers().filter(l=> l.purchaseId!==purchase.id);
}

/**
 * Purchase return: decrease stock + matching purchase layer(s).
 * returnLines: [{productId, qty, itemId?}]
 * BLOCKS with no mutation if any line exceeds layer remaining.
 */
function applyPurchaseReturnStockEffects(purchase, returnLines, supplierName, date){
  const d = date || todayISO();
  const planned = [],reserved=new Map(), reservedByProduct=new Map();
  // Phase 1 — validate ALL lines against accounting + FIFO + stock BEFORE any mutation
  for(const rl of (returnLines||[])){
    if(!(rl.qty>0) || !rl.productId) continue;
    const need = Number(rl.qty)||0;

    // 1) Purchase accounting remaining (same purchase/line)
    let acctRem;
    if(typeof purchaseLineActualReturnableQty === 'function' && rl.itemId){
      // full three-cap helper already includes acct; we still compute pieces for clear errors
    }
    if(rl.itemId && Array.isArray(purchase.items)){
      const it = purchase.items.find(x=>x.id===rl.itemId);
      const purchased = it ? (Number(it.qty)||0) : 0;
      let returned = 0;
      (purchase.returns||[]).forEach(r=>{
        if(Array.isArray(r.items)){
          r.items.forEach(x=>{
            if(x.itemId===rl.itemId || (!x.itemId && x.productId===rl.productId)) returned += Number(x.qty)||0;
          });
        }
      });
      acctRem = Math.max(0, purchased - returned);
    } else {
      const purchased = Number(purchase.qty)||0;
      const returned = (purchase.returns||[]).reduce((a,r)=>a+(Number(r.qty)||0),0);
      acctRem = Math.max(0, purchased - returned);
    }
    if(typeof purchaseReturnRemainingQty === 'function' && !rl.itemId && purchase.productId){
      acctRem = purchaseReturnRemainingQty(purchase);
    }

    // 2) Open FIFO layers for THIS purchase/line
    const layers = layersForPurchase(purchase.id, rl.productId, rl.itemId)
      .filter(l=>l.status==='open' && (l.qtyRemaining||0)>0)
      .sort((a,b)=>(a.date||'').localeCompare(b.date||''));
    const fifoRem = layers.reduce((s,l)=>s+(l.qtyRemaining||0)-(reserved.get(l)||0),0);

    // 3) Current product stock
    const prod = data.products.find(x=>x.id===rl.productId);
    const stockRem = prod ? Math.max(0, Number(prod.stockQty)||0) : 0;

    const reservedQty=reservedByProduct.get(rl.productId)||0;
    const allowedQty = Math.max(0, Math.min(acctRem, fifoRem, stockRem-reservedQty));
    reservedByProduct.set(rl.productId,reservedQty+need);
    if(need > allowedQty + 1e-9){
      return {
        ok:false,
        error: 'مقدار برگشتی از موجودی قابل‌برگشت بیشتر است (حداکثر '+allowedQty+
          ' — حسابداری: '+acctRem+'، FIFO: '+fifoRem+'، انبار: '+stockRem+')'
      };
    }

    // Plan FIFO takes (same allocation as before; no mutation yet)
    let needPlan = need;
    const takes = [];
    for(const layer of layers){
      if(needPlan<=0) break;
      const used=reserved.get(layer)||0;
      const take = Math.min(layer.qtyRemaining-used, needPlan);
      if(take<=0)continue;
      reserved.set(layer,used+take);
      takes.push({ layer, take });
      needPlan -= take;
    }
    planned.push({ rl, takes });
  }
  // Phase 2 — mutate only after all lines validated
  planned.forEach(({rl, takes})=>{
    takes.forEach(({layer, take})=>{
      layer.qtyRemaining = stockDelta(layer.qtyRemaining||0, -take);
      if(layer.qtyRemaining<=0){ layer.qtyRemaining=0; layer.status='depleted'; }
    });
    const prod = data.products.find(x=>x.id===rl.productId);
    if(prod){
      prod.stockQty = stockDelta(prod.stockQty||0, -rl.qty);
      prod.stockLog = prod.stockLog||[];
      prod.stockLog.push({id:uid(), date:d, type:'out', qty:-rl.qty, note:'برگشت خرید به '+(supplierName||''), purchaseId:purchase.id});
    }
  });
  return { ok:true };
}

/**
 * adjustPurchaseLayerQty — API for purchase qty edit.
 * BLOCK if newQty < consumedQty; no mutation before BLOCK.
 */
function adjustPurchaseLayerQty(purchaseId, productId, newQty, itemId){
  const layers = layersForPurchase(purchaseId, productId, itemId);
  if(!layers.length){
    return { ok:false, error:'لایه خرید پیدا نشد' };
  }
  const layer = layers[0];
  const snapshot = { qtyOriginal: layer.qtyOriginal, qtyRemaining: layer.qtyRemaining, status: layer.status };
  const consumed = (layer.qtyOriginal||0) - (layer.qtyRemaining||0);
  const nq = Number(newQty);
  if(!(nq>=0) || isNaN(nq)) return { ok:false, error:'مقدار نامعتبر' };
  if(nq < consumed){
    return { ok:false, error:'نمی\u200cتوان مقدار را کمتر از مصرف\u200cشده ('+consumed+') قرار داد', consumed, noMutation:true };
  }
  const delta = nq - (layer.qtyOriginal||0);
  layer.qtyOriginal = nq;
  layer.qtyRemaining = stockDelta(layer.qtyRemaining||0, +delta);
  if(layer.qtyRemaining>0 && layer.status==='depleted') layer.status = 'open';
  if(layer.qtyRemaining<=0){ layer.qtyRemaining=0; layer.status = layer.status==='voided' ? 'voided' : 'depleted'; }
  const prod = data.products.find(x=>x.id===productId);
  if(prod && delta!==0){
    prod.stockQty = stockDelta(prod.stockQty||0, +delta);
    prod.stockLog = prod.stockLog||[];
    prod.stockLog.push({id:uid(), date:todayISO(), type: delta>=0?'in':'out', qty:delta, note:'ویرایش مقدار خرید', purchaseId});
  }
  for(const s of (data.suppliers||[])){
    const p = (s.purchases||[]).find(x=>x.id===purchaseId);
    if(!p) continue;
    if(p.productId===productId){
      p.qty = nq;
    }
    if(Array.isArray(p.items) && itemId){
      const it = p.items.find(x=>x.id===itemId);
      if(it){ it.qty = nq; it.lineAmount = nq * (it.unitCost||0); }
    }
  }
  return { ok:true, layer, delta };
}

/** HARD DELETE when nothing consumed. */
function hardDeletePurchaseLayers(purchaseId){
  const layers = ensureInventoryLayers().filter(l=>l.purchaseId===purchaseId);
  for(const layer of layers){
    const consumed = (layer.qtyOriginal||0) - (layer.qtyRemaining||0);
    if(consumed>0) return { ok:false, error:'خرید مصرف شده و قابل حذف نیست', consumed };
  }
  layers.forEach(layer=>{
    const rem = layer.qtyRemaining||0;
    const prod = data.products.find(x=>x.id===layer.productId);
    if(prod && rem>0){
      prod.stockQty = stockDelta(prod.stockQty||0, -rem);
      prod.stockLog = prod.stockLog||[];
      prod.stockLog.push({id:uid(), date:todayISO(), type:'out', qty:-rem, note:'حذف خرید', purchaseId});
    }
  });
  data.inventoryLayers = ensureInventoryLayers().filter(l=>l.purchaseId!==purchaseId);
  return { ok:true };
}

// ---------- برگشت فروش = ورود کالا + sale-return layer(s) از costAllocations فاکتور اصلی ----------
/**
 * Slice currentReturnQty from original FIFO costAllocations after skipping previousReturnedQty.
 * Pure helper — no mutation. Allocations are consumed in stored order (FIFO at sale time).
 * Returns { ok, slices:[{qty, unitCost}], shortfall }
 */
function sliceReturnAllocations(allocations, previousReturnedQty, currentReturnQty){
  const slices = [];
  let skip = Math.max(0, Number(previousReturnedQty)||0);
  let need = Math.max(0, Number(currentReturnQty)||0);
  if(!(need>0)) return { ok:true, slices, shortfall:0 };
  const list = Array.isArray(allocations) ? allocations : [];
  for(let i=0; i<list.length; i++){
    const a = list[i];
    let avail = Number(a.qty)||0;
    if(!(avail>0)) continue;
    if(skip>0){
      const sk = Math.min(avail, skip);
      skip -= sk;
      avail -= sk;
    }
    if(need>0 && avail>0){
      const take = Math.min(avail, need);
      const uc = Number(a.unitCost)||0;
      // merge consecutive identical unitCost
      const last = slices.length ? slices[slices.length-1] : null;
      if(last && last.unitCost===uc){
        last.qty += take;
      } else {
        slices.push({ qty: take, unitCost: uc });
      }
      need -= take;
    }
    if(need<=0) break;
  }
  // floating-point tolerance for fractional qty (e.g. 1 + 3.9 vs 4.9)
  return { ok: need<=1e-9, slices, shortfall: Math.max(0, need) };
}

/**
 * Previous returned qty for (invoiceId, productId), excluding the current payment
 * (caller already pushed payment into data.payments before invoking this).
 */
function previousReturnedQtyForInvoiceProduct(invoiceId, productId, excludePaymentId){
  let sum = 0;
  (data.payments||[]).forEach(p=>{
    if(p.method!=='return') return;
    if(p.invoiceId!==invoiceId) return;
    if(excludePaymentId && p.id===excludePaymentId) return;
    (p.returnItems||[]).forEach(ri=>{
      if(ri.productId===productId) sum += Number(ri.qty)||0;
    });
  });
  return sum;
}

function applyReturnStockEffects(returnItems, date, payment){
  // Phase 1 — pure planning / validation (no mutation). Fail closed before any stock change.
  const plans = [],reserved=new Map();
  (returnItems||[]).forEach(ri=>{
    if(!(ri.qty>0) || !ri.productId) return;
    const prod = data.products.find(p=>p.id===ri.productId);
    const qty = Number(ri.qty)||0;

    if(!prod||prod.stockQty==null||!Number.isFinite(qty))throw Error('موجودی یا مقدار برگشت مشخص نیست.');
    // Explicit cost must never bypass the sold-quantity check.
    if(!payment?.invoiceId&&ri.unitCost!=null&&crmNumeric(ri.unitCost)&&Number(ri.unitCost)>=0){
      plans.push({ productId: ri.productId, qty, slices: [{ qty, unitCost: Number(ri.unitCost) }] });
      return;
    }

    if(payment && payment.invoiceId){
      const inv = (data.invoices||[]).find(i=>i.id===payment.invoiceId);
      if(!inv){
        const err = new Error('فاکتور مرتبط با برگشت پیدا نشد. برگشت ثبت نشد تا هزینه اشتباه ساخته نشود.');
        err.code = 'RETURN_INVOICE_MISSING';
        throw err;
      }
      const items = (inv.items||[]).filter(it=>it.productId===ri.productId);
      if(!items.length){
        const name = prod ? (prod.name||ri.productId) : ri.productId;
        const err = new Error('کالای «'+name+'» در فاکتور انتخاب‌شده وجود ندارد. برگشت ثبت نشد.');
        err.code = 'RETURN_ITEM_MISSING';
        throw err;
      }
      const soldQty = items.reduce((s,it)=>s+(Number(it.qty)||0), 0);
      if(inv.customerId!==payment.customerId)throw Error('مشتری سند برگشت با فاکتور یکسان نیست.');
      const planned=reserved.get(ri.productId)||0;
      const prevRet = previousReturnedQtyForInvoiceProduct(inv.id, ri.productId, payment.id)+planned;
      reserved.set(ri.productId,planned+qty);
      const remaining = soldQty - prevRet;
      if(qty > remaining + 1e-9){
        const name = prod ? (prod.name||ri.productId) : ri.productId;
        const err = new Error('«'+name+'»: تعداد برگشتی بیشتر از مقدار قابل برگشت این فاکتور است (باقی‌مانده: '+remaining+').');
        err.code = 'RETURN_QTY_EXCEEDED';
        throw err;
      }

      if(ri.unitCost!=null){
        if(!crmNumeric(ri.unitCost)||Number(ri.unitCost)<0)throw Error('بهای برگشت نامعتبر است');
        plans.push({productId:ri.productId,qty,slices:[{qty,unitCost:Number(ri.unitCost)}]});return;
      }
      // Prefer costAllocations (actual FIFO snapshot). Concatenate in item order.
      const allocs = [];
      items.forEach(it=>{
        if(Array.isArray(it.costAllocations) && it.costAllocations.length){
          it.costAllocations.forEach(a=>{
            if((Number(a.qty)||0)>0) allocs.push(a);
          });
        }
      });

      if(allocs.length){
        const sliced = sliceReturnAllocations(allocs, prevRet, qty);
        if(!sliced.ok || !sliced.slices.length){
          const err = new Error('امکان تخصیص هزینه FIFO برای برگشت وجود ندارد.');
          err.code = 'RETURN_ALLOC_SHORTFALL';
          throw err;
        }
        plans.push({ productId: ri.productId, qty, slices: sliced.slices });
      } else {
        if(items.some(it=>!crmNumeric(it.buyPrice)))throw Error('بهای تاریخی این برگشت مشخص نیست.');
        const prior=sliceReturnAllocations(items.map(it=>({qty:it.qty,unitCost:Number(it.buyPrice)})),prevRet,qty);
        if(!prior.ok)throw Error('تخصیص بهای برگشت نامعتبر است.');
        plans.push({productId:ri.productId,qty,slices:prior.slices});
      }
    } else {
      // No invoiceId (account-only / defensive). Never guess from "last sale".
      if(!crmNumeric(prod.buy))throw Error('بهای کالا نامشخص است');
      const unitCost=Number(prod.buy);
      plans.push({ productId: ri.productId, qty, slices: [{ qty, unitCost }] });
    }
  });

  // Phase 2 — mutate only after all items validated
  plans.forEach(plan=>{
    const prod = data.products.find(p=>p.id===plan.productId);
    if(prod){
      prod.stockQty = stockDelta(prod.stockQty||0, +plan.qty);
      prod.stockLog = prod.stockLog||[];
      prod.stockLog.push({id:uid(), date, type:'return', qty:plan.qty, note:'برگشت از فروش', paymentId:payment && payment.id});
    }
    plan.slices.forEach(sl=>{
      if(!(sl.qty>0)) return;
      createInventoryLayer({
        purchaseId: null,
        productId: plan.productId,
        qty: sl.qty,
        unitCost: sl.unitCost,
        source: 'sale-return',
        date,
        note: 'برگشت از فروش',
      });
    });
  });
}

/** مجموع qtyRemaining لایه‌های open قابل مصرف برای یک کالا */
function fifoAvailableQty(productId,asOf){
  return ensureInventoryLayers().filter(l=>l.productId===productId&&l.status==="open"&&l.qtyRemaining>0&&(!asOf||!l.date||l.date<=asOf)).reduce((s,l)=>s+(l.qtyRemaining||0),0);
}

/**
 * اعتبارسنجی فروش قبل از هر mutation.
 * creditStock/creditFifo: مقدارهایی که با revert فاکتور در حال ویرایش آزاد می‌شوند.
 * Returns { ok, error, code:'STOCK'|'FIFO_DESYNC'|'NEGATIVE_STOCK' }
 */
function validateSaleAvailability(items, creditStockByProduct, creditFifoByProduct,asOf){
  creditStockByProduct = creditStockByProduct || {};
  creditFifoByProduct = creditFifoByProduct || {};
  const needed = Object.create(null);
  (items||[]).forEach(it=>{
    if(!it.productId) return;
    needed[it.productId] = (needed[it.productId]||0) + (Number(it.qty)||0);
  });
  for(const pid of Object.keys(needed)){
    const need = needed[pid];
    if(!(need>0)) continue;
    const prod = data.products.find(p=>p.id===pid);
    const name = prod ? (prod.name||pid) : pid;
    const stock = (prod ? (prod.stockQty||0) : 0) + (creditStockByProduct[pid]||0);
    const fifo = fifoAvailableQty(pid,asOf) + (creditFifoByProduct[pid]||0);
    if(!prod||prod.stockQty==null||prod.stockQty-fifoAvailableQty(pid)>1e-8){
      return {ok:false,code:'UNKNOWN_COST',error:'مقدار یا هزینه موجودی قدیمی این کالا نیاز به تطبیق دارد. سند تغییری نکرد.'};
    }
    if(stock < 0){
      return { ok:false, code:'NEGATIVE_STOCK', error:'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.\n\n«'+name+'»: موجودی کالا منفی است.' };
    }
    if(need > stock + 1e-9){
      // UI FIX: this message is shown via showToast() (a single-line/short
      // fixed-position pill, not a modal) in at least three places (new
      // invoice, edit invoice, applyInvoiceStockEffects throw). The previous
      // 4-line message overflowed/clipped inside the toast on mobile
      // (iPhone). Shortened to one line; product name and the actual
      // shortage (کمبود) are kept, no calculation changed.
      const shortfall = need - stock;
      return { ok:false, code:'STOCK', error:'موجودی «'+name+'» کافی نیست — کسری '+shortfall+' (موجودی: '+stock+')' };
    }
    if(need > fifo + 1e-9){
      return { ok:false, code:'FIFO_DESYNC', error:'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.\n\n«'+name+'»: موجودی FIFO با موجودی کالا ناسازگار است.\nموجودی کالا: '+stock+'\nموجودی لایه‌های قابل مصرف: '+fifo+'\nدرخواستی: '+need };
    }
  }
  return { ok:true };
}

/** qty آزادشونده از allocationهای یک فاکتور برای یک کالا (ویرایش فاکتور) */
function invoiceReleasedFifoQty(inv, productId){
  let q = 0;
  (inv && inv.items || []).forEach(it=>{
    if(it.productId!==productId) return;
    if(Array.isArray(it.costAllocations) && it.costAllocations.length){
      it.costAllocations.forEach(a=>{
        if(a.emergency) return; // emergency دیگر ساخته نمی‌شود؛ اگر داده قدیمی بود در اعتبارسنجی نمی‌شماریم
        q += Number(a.qty)||0;
      });
    } else {
      // فاکتور قدیمی بدون allocation: بعد از revert orphan ساخته می‌شود؛ برای pre-check از qty ردیف استفاده کن
      q += Number(it.qty)||0;
    }
  });
  return q;
}

function applyInvoiceStockEffects(items, date, inv, isNewInvoice){
  // BLOCK کامل قبل از هر mutation — بدون emergency allocation
  const check = validateSaleAvailability(items,null,null,date);
  if(!check.ok){
    const err = new Error(check.error || 'موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
    err.code = check.code || 'STOCK';
    throw err;
  }

  items.forEach(it=>{
    const prod = data.products.find(p=>p.id===it.productId);
    if(!prod) return;
    const need = it.qty||0;
    if(!(need>0)) return;
    const { allocations, shortfall } = consumeLayersFIFO(it.productId, need,date);
    // دفاع نهایی: اگر با وجود pre-check shortfall آمد، وضعیت را به هم نزن — این حالت نباید رخ دهد
    if(shortfall>0){
      // بازگردانی همان consume جزئی این ردیف
      restoreLayerAllocations(allocations.map(a=>({...a, productId: it.productId})));
      const err = new Error('موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
      err.code = 'FIFO_DESYNC';
      throw err;
    }
    if(allocations.some(a=>!a.layerId)){
      restoreLayerAllocations(allocations.map(a=>({...a, productId: it.productId})));
      const err = new Error('موجودی کافی نیست یا موجودی FIFO با موجودی کالا ناسازگار است.');
      err.code = 'FIFO_DESYNC';
      throw err;
    }
    const cogs = allocations.reduce((s,a)=>s+(a.cost||0),0);
    it.costAllocations = allocations;
    it.cogs = cogs;
    if(need>0) it.buyPrice = cogs / need;

    prod.stockQty = stockDelta(prod.stockQty||0, -need);
    prod.stockLog = prod.stockLog||[];
    prod.stockLog.push({id:uid(), date, type:'sale', qty:-need, note:'فروش (فاکتور #'+inv.number+')', invoiceId:inv.id});
  });
}

function revertInvoiceStockEffects(inv){
  if(inv.items.some(it=>it.qty>0&&!it.costAllocations?.length&&it.buyPrice==null))
    throw Error('بهای تاریخی نامشخص است. ویرایش یا حذف موجودی متوقف شد.');
  (inv.items||[]).forEach(it=>{
    const prod = data.products.find(p=>p.id===it.productId);
    if(prod){
      prod.stockQty = stockDelta(prod.stockQty||0, +it.qty);
      prod.stockLog = (prod.stockLog||[]).filter(l=>{
        if(l.invoiceId) return l.invoiceId !== inv.id;
        return !(l.type==='sale' && l.qty===-it.qty && l.note && l.note.includes('فاکتور #'+inv.number+')'));
      });
    }
    if(it.costAllocations && it.costAllocations.length){
      const allocs = it.costAllocations.filter(a=>a.layerId && !a.emergency).map(a=>({
        ...a,
        productId: it.productId,
      }));
      restoreLayerAllocations(allocs);
      // emergency قدیمی (اگر در داده باشد): orphan صریح بدون احیای خرید
      it.costAllocations.filter(a=>a.emergency && a.qty>0).forEach(a=>{
        createInventoryLayer({
          purchaseId: null,
          productId: it.productId,
          qty: a.qty,
          unitCost: a.unitCost||0,
          source: 'sale-revert',
          date: todayISO(),
          note: 'بازیابی داده قدیمی emergency',
        });
      });
    } else if(it.qty>0 && it.productId){
      createInventoryLayer({
        purchaseId: null,
        productId: it.productId,
        qty: it.qty,
        unitCost: it.buyPrice||0,
        source: 'sale-revert',
        date: todayISO(),
        note: 'بازیابی فاکتور قدیمی',
      });
    }
  });
}

function manualStockIn(productId, qty, note){
  const prod = data.products.find(p=>p.id===productId);
  if(!prod || !(qty>0)) return { ok:false, error:'نامعتبر' };
  prod.stockQty = stockDelta(prod.stockQty||0, +qty);
  prod.stockLog = prod.stockLog||[];
  prod.stockLog.push({id:uid(), date:todayISO(), type:'in', qty, note: note||'ورود کالا'});
  createInventoryLayer({
    purchaseId: null,
    productId,
    qty,
    unitCost: prod.buy||0,
    source: 'manual-in',
    date: todayISO(),
    note: note||'ورود کالا',
  });
  return { ok:true };
}

function manualStockOut(productId, qty, note){
  const prod = data.products.find(p=>p.id===productId);
  if(!prod || !(qty>0)) return { ok:false, error:'نامعتبر' };
  const stock = Number(prod.stockQty)||0;
  const available = fifoAvailableQty(productId);
  // Atomic: no layer/stock/log mutation unless the full request is feasible
  if(qty > stock + 1e-9){
    return {
      ok:false,
      code:'STOCK',
      error:'موجودی کالا کافی نیست. درخواست: '+qty+' — موجودی: '+stock,
      requested: qty,
      available: stock,
    };
  }
  if(qty > available + 1e-9){
    return {
      ok:false,
      code:'FIFO_SHORTFALL',
      error:'موجودی FIFO کافی نیست. درخواست: '+qty+' — قابل خروج: '+available,
      requested: qty,
      available,
    };
  }
  const { allocations, shortfall } = consumeLayersFIFO(productId, qty);
  // Defensive: should not happen after pre-check; roll back partial consume
  if(shortfall > 0){
    restoreLayerAllocations(allocations.map(a=>({...a, productId})));
    return {
      ok:false,
      code:'FIFO_SHORTFALL',
      error:'موجودی FIFO کافی نیست. درخواست: '+qty+' — قابل خروج: '+(qty-shortfall),
      requested: qty,
      available: qty-shortfall,
    };
  }
  prod.stockQty = stockDelta(stock,-qty);
  prod.stockLog = prod.stockLog||[];
  prod.stockLog.push({id:uid(), date:todayISO(), type:'out', qty:-qty, note: note||'خروج/اصلاح دستی'});
  return { ok:true, allocations, shortfall:0 };
}

function manualStockAdjustAbsolute(productId, targetQty, note){
  const prod = data.products.find(p=>p.id===productId);
  if(!prod) return { ok:false, error:'کالا پیدا نشد' };
  const current = prod.stockQty||0;
  const target = Number(targetQty)||0;
  const delta = target - current;
  if(delta===0) return { ok:true, delta:0 };
  if(delta>0){
    prod.stockQty = target;
    prod.stockLog = prod.stockLog||[];
    prod.stockLog.push({id:uid(), date:todayISO(), type:'adjust', qty:delta, note: note||'ویرایش دستی موجودی'});
    createInventoryLayer({
      purchaseId: null,
      productId,
      qty: delta,
      unitCost: prod.buy||0,
      source: 'manual-adjust',
      date: todayISO(),
      note: note||'ویرایش دستی موجودی',
    });
  } else {
    const need = -delta;
    const available = fifoAvailableQty(productId);
    // Atomic: block entire adjust-down if FIFO cannot cover the full reduction
    if(need > available + 1e-9){
      return {
        ok:false,
        code:'FIFO_SHORTFALL',
        error:'امکان کاهش موجودی نیست؛ موجودی FIFO کافی نیست. درخواست کاهش: '+need+' — قابل خروج: '+available,
        requested: need,
        available,
        delta:0,
      };
    }
    if(need > current + 1e-9){
      return {
        ok:false,
        code:'STOCK',
        error:'امکان کاهش موجودی نیست؛ موجودی کالا کافی نیست. درخواست کاهش: '+need+' — موجودی: '+current,
        requested: need,
        available: current,
        delta:0,
      };
    }
    const { allocations, shortfall } = consumeLayersFIFO(productId, need);
    if(shortfall > 0){
      restoreLayerAllocations(allocations.map(a=>({...a, productId})));
      return {
        ok:false,
        code:'FIFO_SHORTFALL',
        error:'امکان کاهش موجودی نیست؛ موجودی FIFO کافی نیست.',
        requested: need,
        available: need-shortfall,
        delta:0,
      };
    }
    prod.stockQty = target;
    prod.stockLog = prod.stockLog||[];
    prod.stockLog.push({id:uid(), date:todayISO(), type:'adjust', qty:delta, note: note||'ویرایش دستی موجودی'});
  }
  return { ok:true, delta };
}


/**
 * G4 UI: actual returnable qty for a purchase line under existing FIFO rules.
 * Canonical source = open inventory layers for this purchase (same as
 * applyPurchaseReturnStockEffects). Also capped by product.stockQty and
 * accounting remaining (purchase qty − prior returns) so UI never promises
 * more than stock validation will allow.
 * Does NOT change FIFO/accounting behavior — display/validation helper only.
 */
function purchaseLineActualReturnableQty(purchase, itemId){
  if(!purchase) return 0;
  let productId = null;
  let acctRem = 0;
  if(itemId && Array.isArray(purchase.items)){
    const it = purchase.items.find(function(x){ return x.id===itemId; });
    if(!it || !it.productId) return 0;
    productId = it.productId;
    const purchased = Number(it.qty)||0;
    let returned = 0;
    (purchase.returns||[]).forEach(function(r){
      if(Array.isArray(r.items)){
        r.items.forEach(function(x){
          if(x.itemId===itemId || (!x.itemId && x.productId===productId)){
            returned += Number(x.qty)||0;
          }
        });
      }
    });
    acctRem = Math.max(0, purchased - returned);
  } else if(purchase.productId){
    productId = purchase.productId;
    const purchased = Number(purchase.qty)||0;
    const returned = (purchase.returns||[]).reduce(function(a,r){ return a+(Number(r.qty)||0); },0);
    acctRem = Math.max(0, purchased - returned);
  } else {
    return 0;
  }
  if(!(acctRem>0) || !productId) return 0;

  let fifoRem = acctRem;
  if(typeof layersForPurchase === 'function'){
    const layers = layersForPurchase(purchase.id, productId, itemId || null)
      .filter(function(l){ return l.status==='open' && (l.qtyRemaining||0)>0; });
    fifoRem = layers.reduce(function(s,l){ return s+(Number(l.qtyRemaining)||0); }, 0);
  }

  let stockRem = fifoRem;
  const prod = (typeof data !== 'undefined' && data.products)
    ? data.products.find(function(p){ return p.id===productId; })
    : null;
  if(prod){
    stockRem = Math.max(0, Number(prod.stockQty)||0);
  }

  return Math.max(0, Math.min(acctRem, fifoRem, stockRem));
}

/** Single-product purchase: actual returnable qty (FIFO + stock + accounting). */
function purchaseActualReturnableQty(purchase){
  if(!purchase) return 0;
  if(purchase.productId){
    return purchaseLineActualReturnableQty(purchase, null);
  }
  // multi: sum of lines
  if(Array.isArray(purchase.items)){
    return purchase.items.reduce(function(s,it){
      return s + purchaseLineActualReturnableQty(purchase, it.id);
    }, 0);
  }
  return 0;
}

