/* db.js — IndexedDB, normalizeData, loadData, saveData
   Freeze blocker fix: recover any interrupted cross-subsystem restore before load.
*/
// ---------- IndexedDB layer ----------
// Chosen over localStorage because: async (never blocks the UI thread on an
// iPhone), much higher storage quota, and it survives Safari's storage
// eviction rules better for a long-lived, years-of-invoices dataset.
function openDB(){
  return new Promise((resolve, reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e)=>{
      const db = e.target.result;
      if(!db.objectStoreNames.contains(STORE)){
        db.createObjectStore(STORE, {keyPath:'key'});
      }
    };
    let blocked=false;
    req.onblocked=()=>{blocked=true;reject(Error('نسخه دیگر برنامه را ببندید و دوباره تلاش کنید'));};
    req.onsuccess = () => {
      const conn=req.result;
      if(blocked){conn.close();return;}
      conn.onversionchange=()=>{conn.close();if(dbInstance===conn)dbInstance=null};
      conn.onclose=()=>{if(dbInstance===conn)dbInstance=null};
      resolve(conn);
    };
    req.onerror = (e)=> reject(e.target.error);
  });
}
async function getDB(){
  if(!dbInstance) dbInstance = await openDB();
  return dbInstance;
}

// ---------- QA data isolation (crash-safe) ----------
// When active, dbGet/dbPut/dbDelete never touch Production IndexedDB.
// All writes live in an in-memory Map only. Crash / kill / tab close
// during QA therefore cannot leave QA data in Production baqeriDB.
// Production behavior is unchanged when isolation is inactive.
//
// Event-loop parity: real IndexedDB put/delete complete on a macrotask
// (IDB oncomplete), which lets the browser paint and handle input between
// Stress saveData calls. A bare Map.set resolves only as a microtask and
// starves the UI during Stress-scale work (event-loop starvation / freeze).
// Isolation writes therefore yield one macrotask after mutating the Map so
// Stress keeps the same responsiveness profile as v40 + IDB.
var _qaIsoActive = false;
var _qaIsoStore = null; // Map: key -> {key, value} (same shape as IDB records)

/** Macrotask yield (MessageChannel) — mirrors IDB oncomplete scheduling. */
function _qaIsoYieldMacrotask(){
  return new Promise(function(resolve){
    var ch = new MessageChannel();
    ch.port1.onmessage = function(){ resolve(); };
    ch.port2.postMessage(0);
  });
}

/**
 * Enable QA isolation. Optional seedEntries: { [key]: value } preloaded into
 * the memory store (e.g. RECORD_KEY → JSON.stringify(data)) so loadData()
 * round-trips inside QA without reading Production.
 */
function enableQaDbIsolation(seedEntries){
  _qaIsoActive = true;
  _qaIsoStore = new Map();
  if(seedEntries && typeof seedEntries === 'object'){
    Object.keys(seedEntries).forEach(function(k){
      _qaIsoStore.set(k, { key: k, value: seedEntries[k] });
    });
  }
}
function disableQaDbIsolation(){
  _qaIsoActive = false;
  _qaIsoStore = null;
}
function isQaDbIsolationActive(){
  return !!_qaIsoActive;
}

async function dbGet(key){
  if(_qaIsoActive && _qaIsoStore){
    return _qaIsoStore.has(key) ? _qaIsoStore.get(key) : undefined;
  }
  const db = await getDB();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(STORE,'readonly');
    const req = tx.objectStore(STORE).get(key);
    tx.onabort=()=>reject(tx.error || Error('read aborted'));
    req.onsuccess = ()=>resolve(req.result);
    req.onerror = (e)=>reject(e.target.error);
  });
}
async function dbPut(key, value){
  if(_qaIsoActive && _qaIsoStore){
    // Auto-backup rows under isolation: keep list/metadata working but do not
    // retain a second full JSON snapshot of Stress-scale data on the JS heap
    // (Production IDB would hold that payload off-heap after put). RECORD_KEY
    // and small keys stay full-fidelity for save/load round-trips.
    var storeVal = value;
    if(typeof key === 'string' && typeof AUTO_BACKUP_PREFIX === 'string'
      && key.indexOf(AUTO_BACKUP_PREFIX) === 0
      && typeof value === 'string' && value.length > 512){
      storeVal = '{"_qaIsoStub":1,"len":'+value.length+'}';
    }
    _qaIsoStore.set(key, { key: key, value: storeVal });
    await _qaIsoYieldMacrotask();
    return;
  }
  const db = await getDB();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(STORE,'readwrite');
    tx.objectStore(STORE).put({key, value});
    tx.onabort = ()=>reject(tx.error || Error('write aborted'));
    tx.oncomplete = ()=>resolve();
    tx.onerror = (e)=>reject(e.target.error);
  });
}
async function dbDelete(key){
  if(_qaIsoActive && _qaIsoStore){
    _qaIsoStore.delete(key);
    await _qaIsoYieldMacrotask();
    return;
  }
  const db = await getDB();
  return new Promise((resolve,reject)=>{
    const tx = db.transaction(STORE,'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.onabort = ()=>reject(tx.error || Error('write aborted'));
    tx.oncomplete = ()=>resolve();
    tx.onerror = (e)=>reject(e.target.error);
  });
}

// normalize / migrate any older data shape into the current schema so old
// backups (or the previous version of this app) keep working

// ---------- FIFO migration (idempotent, no historical COGS rewrite) ----------
function migrateBuildInventoryLayers(d){
  const layers = [];
  const existingKeys = new Set();
  function key(purchaseId, productId, itemId){
    return String(purchaseId)+'|'+String(productId)+'|'+String(itemId||'');
  }
  (d.suppliers||[]).forEach(s=>{
    (s.purchases||[]).forEach(purchase=>{
      // multi-item
      if(Array.isArray(purchase.items) && purchase.items.length){
        purchase.items.forEach(it=>{
          if(!it.productId || !(it.qty>0)) return;
          const unitCost = (it.unitCost>0) ? it.unitCost : ((it.lineAmount>0 && it.qty>0) ? it.lineAmount/it.qty : 0);
          // subtract returns for this item if present
          let returned = 0;
          (purchase.returns||[]).forEach(r=>{
            if(Array.isArray(r.items)){
              r.items.filter(x=>x.itemId!=null?x.itemId===it.id:x.productId===it.productId).forEach(x=>{ returned += Number(x.qty)||0; });
            }
          });
          const qtyOrig = Number(it.qty)||0;
          const qtyRem = Math.max(0, qtyOrig - returned);
          const k = key(purchase.id, it.productId, it.id);
          if(existingKeys.has(k)) return;
          existingKeys.add(k);
          layers.push({
            id: (typeof uid==='function'?uid():('L'+Math.random().toString(36).slice(2))),
            purchaseId: purchase.id,
            productId: it.productId,
            itemId: it.id||null,
            qtyOriginal: qtyOrig,
            qtyRemaining: qtyRem,
            unitCost: unitCost,
            status: qtyRem>0 ? 'open' : 'depleted',
            source: 'purchase',
            date: purchase.date||'',
            note: 'migration',
          });
        });
      } else if(purchase.productId && purchase.qty>0){
        const qtyOrig = Number(purchase.qty)||0;
        let unitCost = 0;
        if(qtyOrig>0 && purchase.amount>0) unitCost = purchase.amount / qtyOrig;
        let returned = (purchase.returns||[]).reduce((a,r)=>a+(Number(r.qty)||0),0);
        const qtyRem = Math.max(0, qtyOrig - returned);
        const k = key(purchase.id, purchase.productId, '');
        if(existingKeys.has(k)) return;
        existingKeys.add(k);
        layers.push({
          id: (typeof uid==='function'?uid():('L'+Math.random().toString(36).slice(2))),
          purchaseId: purchase.id,
          productId: purchase.productId,
          itemId: null,
          qtyOriginal: qtyOrig,
          qtyRemaining: qtyRem,
          unitCost: unitCost,
          status: qtyRem>0 ? 'open' : 'depleted',
          source: 'purchase',
          date: purchase.date||'',
          note: 'migration',
        });
      }
    });
  });

  // Drain excess remaining vs current stockQty (deterministic FIFO) — no fake cost layers
  (d.products||[]).forEach(prod=>{
    const stock = Number(prod.stockQty)||0;
    const prodLayers = layers.filter(l=>l.productId===prod.id && l.status==='open').sort((a,b)=>(a.date||'').localeCompare(b.date||'')||String(a.id).localeCompare(String(b.id)));
    let sumRem = prodLayers.reduce((s,l)=>s+(l.qtyRemaining||0),0);
    let excess = sumRem - stock;
    if(excess>1e-9){
      for(const layer of prodLayers){
        if(excess<=0) break;
        const take = Math.min(layer.qtyRemaining||0, excess);
        layer.qtyRemaining = (layer.qtyRemaining||0) - take;
        excess -= take;
        if(layer.qtyRemaining<=0){ layer.qtyRemaining=0; layer.status='depleted'; }
      }
    }
    // if stock > sumRem: do NOT invent cost; leave discrepancy (documented risk)
  });
  return layers;
}

// An unmatched legacy quantity remains visible for reconciliation. Never create
// a financial layer from a current price or reprice an existing historical layer.
function migrationNotes(d){
  const open=new Map();
  for(const l of d.inventoryLayers||[])if(l.status==='open')open.set(l.productId,(open.get(l.productId)||0)+Number(l.qtyRemaining));
  const unknown=d.products.filter(p=>p.stockQty==null||Math.abs(p.stockQty-(open.get(p.id)||0))>1e-8);
  const costs=d.invoices.filter(i=>i.items.some(t=>t.buyPrice==null));
  return {unknown,costs};
}
function migrateUnlinkedReceiptAllocations(d){
  if(typeof buildDebtAllocationForAmount !== 'function') return; // calc.js هنوز لود نشده (دفاعی)
  const eligiblePaymentMethods = {cash:true, card:true, transfer:true, discount:true};
  const pendingByCustomer = Object.create(null);
  (d.payments||[]).forEach(function(p){
    if(p.invoiceId) return;
    if(!eligiblePaymentMethods[p.method]) return;
    if(Array.isArray(p.debtAllocations)) return;
    (pendingByCustomer[p.customerId] = pendingByCustomer[p.customerId] || []).push(p);
  });
  (d.checks||[]).forEach(function(c){
    if(c.status==='bounced') return;
    if(c.invoiceId) return;
    if(Array.isArray(c.debtAllocations)) return;
    (pendingByCustomer[c.customerId] = pendingByCustomer[c.customerId] || []).push(c);
  });
  Object.keys(pendingByCustomer).forEach(function(cid){
    // ترتیب تاریخ (و id به‌عنوان تای‌برک) بهترین تقریب موجود از ترتیب واقعی ثبت است؛
    // چون این فقط یک migration یک‌باره برای دادهٔ قدیمی است، مجموع تخصیص هر فاکتور با
    // رفتار قبلی (که کل pool را بدون توجه به ترتیب مصرف می‌کرد) یکسان درمی‌آید.
    const recs = pendingByCustomer[cid].slice().sort(function(a,b){
      return String(a.date||'').localeCompare(String(b.date||''))
        || String(a.id||'').localeCompare(String(b.id||''));
    });
    recs.forEach(function(rec){
      rec.debtAllocations = buildDebtAllocationForAmount(d, cid, rec.amount);
    });
  });
}

function normalizeData(parsed){
  const d = emptyData();
  if(!parsed || typeof parsed !== 'object') return d;
  // نسخه‌ی ورودی را فقط برای لاگ/عیب‌یابی نگه می‌داریم؛ نبودش یعنی بکاپ قدیمی (نسخه ۱)
  if((parsed.invoices||[]).some(i=>!crmNumeric(i.total))||[...(parsed.payments||[]),...(parsed.checks||[])].some(r=>!crmNumeric(r.amount)))throw Error('مبلغ سند مالی مشخص نیست');
  const inputSchemaVersion = Number(parsed.schemaVersion ?? 1);
  if(!Number.isInteger(inputSchemaVersion)||inputSchemaVersion<1||inputSchemaVersion>CURRENT_SCHEMA_VERSION)throw Error('نسخه داده پشتیبانی نمی‌شود');
  // Backups can originate from JSON editors, older app builds, or external
  // tooling where numeric fields are represented as strings. Normalize every
  // financial/inventory quantity at the data boundary so downstream arithmetic
  // can never accidentally fall into JS string concatenation.
  const num = (v, fallback=0) => {
    if(v === null || v === undefined || v === '') return fallback;
    const n = Number(v);
    if(!Number.isFinite(n))throw Error('مقدار عددی نامعتبر');
    return n;
  };
  const optNum = (v) => (v === null || v === undefined || v === '' ? v : num(v));
  // Preserve legacy numbering without ever rewinding below an existing numeric invoice number.
  const parsedInvoiceSeq = num(parsed.invoiceSeq, 1000);
  const maxExistingInvoiceNumber = (Array.isArray(parsed.invoices) ? parsed.invoices : [])
    .reduce((m, inv) => {
      const n = Number(inv && inv.number);
      return Number.isFinite(n) ? Math.max(m, n) : m;
    }, 1000);
  d.invoiceSeq = Math.max(parsedInvoiceSeq, maxExistingInvoiceNumber);
  d.products = (parsed.products||[]).map(p=>({...p,
    id: p.id||uid(),
    name: p.name||'',
    category: p.category||'',
    packageWeight: num(p.packageWeight),
    buy: optNum(p.buy)??null,
    wholesale: num((p.wholesale!==undefined && p.wholesale!==null && p.wholesale!=='' ? p.wholesale : p.sell)),
    retail: num((p.retail!==undefined && p.retail!==null && p.retail!=='' ? p.retail : p.sell)),
    sell: num(p.sell !== undefined && p.sell !== '' ? p.sell : p.retail),
    stockQty: optNum(p.stockQty)??null,
    minStock: num(p.minStock),
    priceHistory: p.priceHistory||[],
    stockLog: p.stockLog||[],
    active: p.active!==false,
    analysisGroupId: p.analysisGroupId || null,
  }));
  d.customers = (parsed.customers||[]).map(c=>({...c,
    id: c.id||uid(),
    name: c.name||'',
    ownerName: c.ownerName||'',
    phone: c.phone||'',
    address: c.address||'',
    region: c.region||'',
    route: c.route||'',
    locationId: c.locationId!==undefined ? c.locationId : null,
    note: c.note||'',
    openingBalance: optNum(c.openingBalance),
    visits: c.visits||[],
    active: c.active!==false,
    // One-off identity: aggregate «متفرقه» or a named, independent person.
    oneOff: typeof c.oneOff==='boolean' ? c.oneOff : /^\s*متفرقه\s*$/.test(String(c.name||'')),
    oneOffType: (typeof c.oneOff==='boolean' ? c.oneOff : /^\s*متفرقه\s*$/.test(String(c.name||'')))
      ? (c.oneOffType === 'named' || c.oneOffType === 'aggregate' ? c.oneOffType : (/^\s*متفرقه\s*$/.test(String(c.name||'')) ? 'aggregate' : 'named'))
      : null,
    conversionEventSeq: Math.max(0, Math.floor(Number(c.conversionEventSeq) || 0)),
    conversionDeferredAtEventSeq: c.conversionDeferredAtEventSeq == null ? null : Math.max(0, Math.floor(Number(c.conversionDeferredAtEventSeq) || 0)),
    prospectShopId: c.prospectShopId != null ? c.prospectShopId : null,
  }));
  d.invoices = (parsed.invoices||[]).map(i=>({...i,
    id:i.id||uid(), number:optNum(i.number), customerId:i.customerId, date:i.date,
    visitId: i.visitId || null,
    // نام خریدار (فقط برای حساب عمومی متفرقه؛ اختیاری)
    ...((typeof i.buyerName==='string' && i.buyerName.trim()) ? {buyerName:i.buyerName.trim()} : {}),
    // Optional payment due date (YYYY-MM-DD). Absent => follow-up counts from the invoice date.
    ...((typeof i.dueDate==='string' && /^\d{4}-\d{2}-\d{2}$/.test(i.dueDate)) ? {dueDate:i.dueDate} : {}),
    items:(i.items||[]).map(it=>({...it,
      productId:it.productId, name:it.name, qty:num(it.qty), price:num(it.price),
      buyPrice:optNum(it.buyPrice)??null, discount:num(it.discount), weight:num(it.weight),
    })),
    total:num(i.total), discount:num(i.discount), discountType:i.discountType,
    prevBalance:optNum(i.prevBalance), cashPaid:optNum(i.cashPaid), checkPaid:optNum(i.checkPaid),
    cardPaid:optNum(i.cardPaid), transferPaid:optNum(i.transferPaid), newBalance:optNum(i.newBalance),
    editHistory:i.editHistory||[],
  }));
  d.payments = (parsed.payments||[]).map(p=>({...p,
    id:p.id||uid(), customerId:p.customerId, date:p.date, amount:num(p.amount),
    method:p.method||'cash', invoiceId:p.invoiceId, note:p.note||'',
    returnItems: Array.isArray(p.returnItems) ? p.returnItems.map(ri=>({...ri,
      productId: ri.productId, name: ri.name||'', qty:num(ri.qty), price:num(ri.price),
    })) : [],
    // تخصیص ثبت‌شدهٔ این دریافت به بدهی‌های مشتری (در لحظهٔ ثبت محاسبه می‌شود —
    // ببینید calc.js buildDebtAllocationForAmount). نبودش یعنی رکورد قدیمی است و
    // migrateUnlinkedReceiptAllocations زیر یک‌بار برایش پر می‌کند.
    debtAllocations: Array.isArray(p.debtAllocations) ? p.debtAllocations.map(a=>({...a,
      type: a.type, invoiceId: a.invoiceId, amount: num(a.amount),
    })) : undefined,
  }));
  d.checks = (parsed.checks||[]).map(c=>({...c,
    id:c.id||uid(), customerId:c.customerId, amount:num(c.amount), date:c.date||c.issueDate||'',
    issueDate:c.issueDate||c.date||'', dueDate:c.dueDate,
    checkSeries:c.checkSeries||'', checkNumber:c.checkNumber||'', serialNumber:c.serialNumber||c.checkNumber||'',
    sayadId:c.sayadId||'', bankName:c.bankName||'', note:c.note||'',
    status:c.status||'pending', invoiceId:c.invoiceId,
    debtAllocations: Array.isArray(c.debtAllocations) ? c.debtAllocations.map(a=>({...a,
      type: a.type, invoiceId: a.invoiceId, amount: num(a.amount),
    })) : undefined,
  }));
  d.paymentPromises = (Array.isArray(parsed.paymentPromises) ? parsed.paymentPromises : [])
    .filter(p=>p && p.customerId && /^\d{4}-\d{2}-\d{2}$/.test(String(p.promiseDate||'')))
    .map(p=>({...p,
      id: p.id||uid(),
      customerId: p.customerId,
      date: (typeof p.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) ? p.date : String(p.promiseDate),
      promiseDate: String(p.promiseDate),
      amount: Math.max(0, num(p.amount)),
      note: p.note||'',
      status: ['pending','kept','broken','superseded'].includes(p.status) ? p.status : 'pending',
      keptAmount: p.keptAmount != null ? num(p.keptAmount) : null,
      keptAt: p.keptAt || null,
      createdAt: p.createdAt || new Date().toISOString(),
    }));
  d.deliveryPromises = (Array.isArray(parsed.deliveryPromises) ? parsed.deliveryPromises : [])
    .filter(p=>p && p.customerId && /^\d{4}-\d{2}-\d{2}$/.test(String(p.deliveryDate||'')))
    .map(p=>({...p,
      id: p.id||uid(),
      customerId: p.customerId,
      date: (typeof p.date==='string' && /^\d{4}-\d{2}-\d{2}$/.test(p.date)) ? p.date : String(p.deliveryDate),
      deliveryDate: String(p.deliveryDate),
      items: (Array.isArray(p.items) ? p.items : []).filter(it=>it && it.productId).map(it=>({...it,
        productId: it.productId, name: String(it.name||''), qty: Math.max(0, num(it.qty)),
      })),
      note: p.note||'',
      status: ['pending','done','cancelled'].includes(p.status) ? p.status : 'pending',
      doneAt: p.doneAt || null,
      invoiceId: p.invoiceId || null,
      createdAt: p.createdAt || new Date().toISOString(),
    }));
  d.suppliers = (parsed.suppliers||[]).map(s=>({...s,
    id:s.id||uid(), name:s.name||'', phone:s.phone||'',
    openingBalance: optNum(s.openingBalance),
    active: s.active!==false,
    purchases:(s.purchases||[]).map(p=>({...p,
      id:p.id||uid(), date:p.date, amount:num(p.amount), desc:p.desc||'', productId:p.productId||'', qty:num(p.qty),
      items: Array.isArray(p.items) ? p.items.map(it=>({...it,id:it.id||uid(), productId:it.productId||'', name:it.name||'', qty:num(it.qty), unitCost:num(it.unitCost), lineAmount:num(it.lineAmount)})) : undefined,
      returns:(p.returns||[]).map(r=>{
        const out = {...r,
          id:r.id||uid(), date:r.date||p.date, qty:num(r.qty), amount:num(r.amount),
          items: Array.isArray(r.items) ? r.items.map(x=>({...x,itemId:x.itemId, productId:x.productId||'', qty:num(x.qty), amount:num(x.amount)})) : undefined,
        };
        if(r.returnReason) out.returnReason = r.returnReason;
        return out;
      }),
    })),
    payments:Array.isArray(s.payments) ? s.payments.map(p=>({...p, amount:num(p.amount), faceAmount:optNum(p.faceAmount),
    })) : [],
  }));
  d.regions = (parsed.regions||[]).map(r=>({...r, id: r.id||uid(), name: r.name||'' }));
  d.routes = (parsed.routes||[]).map(r=>({...r, id: r.id||uid(), regionId: r.regionId||null, name: r.name||'' }));
  d.neighborhoods = (parsed.neighborhoods||[]).map(n=>({...n, id: n.id||uid(), routeId: n.routeId||null, name: n.name||'' }));
  d.analysisGroups = (parsed.analysisGroups || []).map(g => ({...g,
    id: g.id || uid(),
    name: g.name || '',
    status: g.status || 'active'
  }));
  if(Array.isArray(parsed.inventoryLayers) && (parsed.inventoryLayers.length || parsed.fifoReviewed===true)){
    d.inventoryLayers = parsed.inventoryLayers.map(l=>({...l,
      id: l.id||uid(), purchaseId: l.purchaseId||null, productId: l.productId, itemId: l.itemId||null,
      qtyOriginal:num(l.qtyOriginal), qtyRemaining:num(l.qtyRemaining), unitCost:num(l.unitCost),
      status:l.status||'open', source:l.source||'purchase', date:l.date||'', note:l.note||'',
    }));
  } else {
    d.inventoryLayers = migrateBuildInventoryLayers(d);
  }

  d.invoices = d.invoices.map((inv, idx)=>{
    const src = (parsed.invoices||[])[idx];
    if(!src) return inv;
    inv.items = (inv.items||[]).map((it, j)=>{
      const sit = (src.items||[])[j];
      if(sit && Array.isArray(sit.costAllocations)){
        it.costAllocations = sit.costAllocations.map(a=>({...a,
          layerId: a.layerId||null, qty:num(a.qty), unitCost:num(a.unitCost), cost:num(a.cost), emergency:!!a.emergency,
        }));
      }
      if(sit && sit.cogs!=null) it.cogs = num(sit.cogs);
      if(it.buyPrice==null&&it.qty>0){
        if(it.cogs!=null)it.buyPrice=it.cogs/it.qty;
        else if(it.costAllocations?.length&&it.costAllocations.every(a=>a.cost!=null))it.buyPrice=it.costAllocations.reduce((s,a)=>s+a.cost,0)/it.qty;
      }
      return it;
    });
    return inv;
  });
  d.fifoReviewed=true;
  migrateUnlinkedReceiptAllocations(d);
  const envelope=new Set(['gameMeta','gameLedger','settings','prospectScout','intelligence','intelligenceState','watchLifecycle','backupFormatVersion','autoBackup','exportedAt','audit','__proto__','constructor','prototype']);
  for(const k of Object.keys(parsed))if(!(k in d)&&!envelope.has(k))d[k]=parsed[k];
  d.schemaVersion = CURRENT_SCHEMA_VERSION;
  if(inputSchemaVersion !== CURRENT_SCHEMA_VERSION){
    console.log('normalizeData: migrated data from schemaVersion', inputSchemaVersion, 'to', CURRENT_SCHEMA_VERSION);
  }
  return d;
}
async function loadData(){
  try{
    if(typeof _recoverPendingRestoreJournal!=='function') throw Error('Recovery module unavailable');
    await _recoverPendingRestoreJournal();
    const record = await dbGet(RECORD_KEY);
    if(record && record.value){
      const original=JSON.parse(record.value,rejectUnsafeKeys);
      if(!original || !Array.isArray(original.customers)||!Array.isArray(original.invoices))throw Error('ساختار داده قابل خواندن نیست');
      if(!_qaIsoActive && !await dbGet('archive_before_v190')){
        await dbPut('archive_before_v190',record.value);
        if((await dbGet('archive_before_v190'))?.value!==record.value)throw Error('آرشیو مبنا تأیید نشد');
      }
      data=normalizeData(original);
      markDatabasePresent();
      _lastPersistedData = JSON.stringify(data);
    } else {
      if(record || (!_qaIsoActive && (wasDatabasePresent() || await dbGet('archive_before_v190') || await dbGet(AUTO_BACKUP_LIST_KEY) || await dbGet(PRERESTORE_KEY)))) throw Error('رکورد اصلی پیدا نشد. برای جلوگیری از جایگزینی، ذخیره متوقف شد.');
      // Empty DB is a valid initial state. Keep an explicit last-known-good
      // snapshot so a first save failure can roll RAM back deterministically.
      _lastPersistedData = JSON.stringify(data);
      if(window.storage){
        // fallback: recover from an older window.storage-based save, if this
        // file was ever previously run inside a Claude artifact sandbox
        try{
          const legacy = await window.storage.get('baqeri-erp-data', false);
          if(legacy && legacy.value){
            data = normalizeData(JSON.parse(legacy.value));
            await saveData();
          }
        }catch(e){ /* no legacy data — fine */ }
      }
    }
  }catch(e){
    console.error('loadData failed', e);
    // Rethrow so bootSpaShell / bootPage can stop and show Load Error + Retry
    // instead of mounting CRM on leftover emptyData(). Empty DB (no record) is still success.
    throw e;
  }
}

function reconcileRestoreGraph(target, source){
  if(source === null || source === undefined || typeof source !== 'object') return source;
  if(Array.isArray(source)){
    if(!Array.isArray(target)) return JSON.parse(JSON.stringify(source));
    const hasIds = source.every(function(item){ return item && typeof item === 'object' && !Array.isArray(item) && item.id != null; });
    if(hasIds){
      const existingById = new Map();
      target.forEach(function(item){ if(item && typeof item === 'object' && item.id != null) existingById.set(String(item.id), item); });
      const next = source.map(function(src){
        const live = existingById.get(String(src.id));
        return live ? reconcileRestoreGraph(live, src) : JSON.parse(JSON.stringify(src));
      });
      target.splice(0, target.length);
      next.forEach(function(item){ target.push(item); });
      return target;
    }
    target.splice(0, target.length);
    source.forEach(function(src, index){
      target.push(reconcileRestoreGraph(target[index], src));
    });
    return target;
  }
  if(!target || typeof target !== 'object' || Array.isArray(target)) return JSON.parse(JSON.stringify(source));
  Object.keys(target).forEach(function(k){ if(!Object.prototype.hasOwnProperty.call(source, k)) delete target[k]; });
  Object.keys(source).forEach(function(k){
    const src = source[k];
    const cur = target[k];
    if(src && typeof src === 'object'){
      if(Array.isArray(src)){
        if(!Array.isArray(cur)) target[k] = JSON.parse(JSON.stringify(src));
        else reconcileRestoreGraph(cur, src);
      }else{
        if(!cur || typeof cur !== 'object' || Array.isArray(cur)) target[k] = JSON.parse(JSON.stringify(src));
        else reconcileRestoreGraph(cur, src);
      }
    }else target[k] = src;
  });
  return target;
}

function restoreDataInPlace(snapshot){
  if(!snapshot || typeof snapshot !== 'object') return;
  // Preserve the live graph, including ID-bearing nested objects/arrays.
  // Form/event-handler closures therefore continue to reference live records
  // after a failed save instead of mutating an orphaned pre-rollback object.
  reconcileRestoreGraph(data, snapshot);
}

// A snapshot is captured synchronously, before the next UI event can mutate the graph.
let _lastPersistedData=JSON.stringify(data), _writeTail=Promise.resolve(), _writeEpoch=0;
let _maintenance=false, _pendingWrites=0;
function markDatabasePresent(){try{if(!_qaIsoActive)localStorage.setItem('baqeri_main_seen','1')}catch{}}
function wasDatabasePresent(){try{return localStorage.getItem('baqeri_main_seen')==='1'}catch{return false}}
async function atomicBatch(entries,remove=[]){
  if(_qaIsoActive){
    for(const [k,v] of entries)await dbPut(k,v);
    for(const k of remove)await dbDelete(k);
    return;
  }
  const db=await getDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'), store=tx.objectStore(STORE);
    tx.onabort=tx.onerror=()=>reject(tx.error||Error('transaction aborted'));
    tx.oncomplete=()=>resolve();
    try{
      entries.forEach(([key,value])=>store.put({key,value}));
      remove.forEach(key=>store.delete(key));
    }catch(e){tx.abort();reject(e)}
  });
}
async function exclusiveMaintenance(operation){
  if(_maintenance || _pendingWrites || window.__bagheriRestoreRecoveryBlocked)throw Error('ذخیره یا بازیابی دیگری در جریان است. دوباره تلاش کنید.');
  _maintenance=true;
  const root=typeof document==='undefined'?[]:[...document.body.children].filter(e=>e.id!=='pin-lock-overlay'&&!e.inert);
  root.forEach(e=>e.inert=true);
  try{await _autoBackupChain;return await operation()}
  finally{_maintenance=false;root.forEach(e=>e.inert=false)}
}
function saveData(){
  if(typeof window!=='undefined'&&window.__bagheriRestoreRecoveryBlocked)return Promise.reject(Error('بازیابی ناتمام است'));
  if(_maintenance)return Promise.reject(Error('بازیابی در حال اجراست'));
  const epoch=_writeEpoch;
  let snapshot;
  try{data.schemaVersion=CURRENT_SCHEMA_VERSION;snapshot=JSON.stringify(data)}
  catch(e){restoreDataInPlace(JSON.parse(_lastPersistedData));return Promise.reject(e)}
  _pendingWrites++;
  const job=_writeTail.then(async()=>{
    if(epoch!==_writeEpoch)throw Error('ذخیره قبلی شکست خورد. تغییر را تکرار کنید.');
    try{
      await dbPut(RECORD_KEY,snapshot);
      _lastPersistedData=snapshot;
      markDatabasePresent();
    }catch(e){
      _writeEpoch++;
      restoreDataInPlace(JSON.parse(_lastPersistedData));
      appAlert('ذخیره انجام نشد. فضای آزاد را بررسی کنید.');
      throw e;
    }
  }).finally(()=>{
    _pendingWrites--;
    if(!_pendingWrites&&epoch===_writeEpoch&&!_qaIsoActive)autoBackupTick().catch(e=>{
      console.error(e);
      showToast('نسخه خودکار ذخیره نشد. بخش پشتیبان‌گیری را بررسی کنید.');
      try{localStorage.setItem('baqeri_auto_error',String(e.message))}catch{}
    });
  });
  _writeTail=job.catch(()=>{});
  return job;
}

function nextInvoiceNumber(){
  const seq = Number(data.invoiceSeq);
  data.invoiceSeq = (Number.isFinite(seq) ? seq : 1000) + 1;
  return data.invoiceSeq;
}

