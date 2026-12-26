/* backup.js — export/import JSON, auto-backup, undo restore, excel export
   Freeze blocker fix: application-level restore journal + deep validation.
*/
// ---------- backup / restore ----------
async function downloadFile(filename, blobParts, mime){
  const blob = (blobParts instanceof Blob) ? blobParts : new Blob([blobParts], {type:mime});
  // iOS Safari often just previews a blob link instead of saving it — the
  // share sheet's "Save to Files" is the reliable path on iPhone.
  try{
    if(navigator.canShare){
      const file = new File([blob], filename, {type:mime});
      if(navigator.canShare({files:[file]})){
        await navigator.share({files:[file], title:filename});
        return;
      }
    }
  }catch(e){
    if(e?.name==='AbortError')return false;
    // user cancelled the share sheet, or share isn't available — fall back below
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(url), 4000);
}

/** کلید اسنپ‌شات Prospect قبل از Restore (داخل همان baqeriDB، جدا از CRM) */
const PRERESTORE_PROSPECT_KEY = 'preRestoreProspect';
/** کلید اسنپ‌شات Intelligence قبل از Restore (داخل همان baqeriDB، جدا از CRM) */
const PRERESTORE_INTELLIGENCE_KEY = 'preRestoreIntelligence';
/** کلید اسنپ‌شات هدف فروش ماهانه قبل از Restore */
const PRERESTORE_TARGET_KEY = 'preRestoreSalesTarget';
/** کلید اسنپ‌شات Watch Lifecycle قبل از Restore */
const PRERESTORE_WATCH_KEY = 'preRestoreWatchLifecycle';
/** کلید اسنپ‌شات Game Center قبل از Restore */
const PRERESTORE_GAME_KEY = 'preRestoreGameState';

/**
 * دسترسی مستقیم به ProspectScoutDB (بدون وابستگی به لود بودن prospect-db.js)
 * تا Backup از صفحه تنظیمات هم کار کند.
 */
function openProspectScoutDbForBackup(){
  return new Promise((resolve, reject)=>{
    try{
      const req = indexedDB.open('ProspectScoutDB', 1);
      req.onupgradeneeded = (e)=>{
        const db = e.target.result;
        if(!db.objectStoreNames.contains('shops')) db.createObjectStore('shops',{keyPath:'id'});
        if(!db.objectStoreNames.contains('routes')) db.createObjectStore('routes',{keyPath:'id'});
        if(!db.objectStoreNames.contains('meta')) db.createObjectStore('meta',{keyPath:'key'});
      };
      req.onsuccess = (e)=> resolve(e.target.result);
      req.onerror = (e)=> reject(e.target.error);
    }catch(e){ reject(e); }
  });
}
function prospectBackupGetAll(db, storeName){
  return new Promise((resolve, reject)=>{
    const r = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
    r.onsuccess = ()=> resolve(r.result||[]);
    r.onerror = ()=> reject(r.error);
  });
}
function prospectBackupGet(db, storeName, key){
  return new Promise((resolve, reject)=>{
    const r = db.transaction(storeName, 'readonly').objectStore(storeName).get(key);
    r.onsuccess = ()=> resolve(r.result||null);
    r.onerror = ()=> reject(r.error);
  });
}
function prospectBackupPut(db, storeName, value){
  return new Promise((resolve, reject)=>{
    const r = db.transaction(storeName, 'readwrite').objectStore(storeName).put(value);
    r.onsuccess = ()=> resolve(value);
    r.onerror = ()=> reject(r.error);
  });
}
function prospectBackupDelete(db, storeName, key){
  return new Promise((resolve, reject)=>{
    const r = db.transaction(storeName, 'readwrite').objectStore(storeName).delete(key);
    r.onsuccess = ()=> resolve(true);
    r.onerror = ()=> reject(r.error);
  });
}

/** خواندن بسته‌ی Prospect برای Backup — در صورت نبود DB یا خطا null */
async function exportProspectScoutBundle(){
  try{
    const db = await openProspectScoutDbForBackup();
    const shops = await prospectBackupGetAll(db, 'shops');
    const routes = await prospectBackupGetAll(db, 'routes');
    const dtRec = await prospectBackupGet(db, 'meta', 'dailyTarget');
    try{ db.close(); }catch(e){}
    return {
      version: 1,
      shops: shops || [],
      routes: routes || [],
      dailyTarget: (dtRec && dtRec.value) ? dtRec.value : null,
    };
  }catch(e){
    console.error('exportProspectScoutBundle failed', e);
    return null;
  }
}

/**
 * FIX 1 (audit P1): تمام delete/put مربوط به restore ProspectScout را در یک
 * IndexedDB readwrite transaction واحد (روی هر سه store: shops/routes/meta)
 * انجام می‌دهد. shops/routes با clear()+put() جایگزین کامل می‌شوند (همان اثر
 * نهایی delete-all-then-put-all قبلی، اما atomic)؛ meta فقط با یک put هدفمند
 * روی کلید dailyTarget دست می‌خورد و سایر کلیدهای meta دست‌نخورده می‌مانند —
 * دقیقاً همان رفتار قبلی. اگر هر request داخل این تراکنش خطا بدهد، خود
 * IndexedDB کل تراکنش را abort می‌کند و هیچ تغییری commit نمی‌شود، پس داده‌ی
 * قبلی Prospect دست‌نخورده باقی می‌ماند (all-or-nothing).
 */
function runProspectRestoreTx(db, bundle){
  return new Promise((resolve, reject)=>{
    let settled = false;
    const finish = (ok, err)=>{
      if(settled) return;
      settled = true;
      if(ok) resolve(true); else reject(err || new Error('prospect restore transaction failed'));
    };
    try{
      const tx = db.transaction(['shops','routes','meta'], 'readwrite');
      tx.oncomplete = ()=> finish(true);
      tx.onerror = (e)=> finish(false, (e && e.target && e.target.error) || tx.error);
      tx.onabort = ()=> finish(false, tx.error);

      const shopsStore = tx.objectStore('shops');
      const routesStore = tx.objectStore('routes');
      const metaStore = tx.objectStore('meta');

      shopsStore.clear();
      (bundle.shops||[]).forEach(s=> shopsStore.put(s));

      routesStore.clear();
      (bundle.routes||[]).forEach(r=> routesStore.put(r));

      if(bundle.dailyTarget != null){
        metaStore.put({key:'dailyTarget', value: bundle.dailyTarget});
      }else metaStore.delete('dailyTarget');
      // یک request ناموفق در این تراکنش (preventDefault نشده) به‌صورت خودکار
      // کل تراکنش را abort می‌کند؛ finish از طریق onerror/onabort صدا زده می‌شود.
    }catch(e){
      finish(false, e);
    }
  });
}

/** جایگزینی کامل داده‌ی Prospect از bundle بکاپ — فقط وقتی bundle معتبر است */
async function restoreProspectScoutBundle(bundle){
  if(!bundle || typeof bundle !== 'object') return false;
  if(!Array.isArray(bundle.shops) && !Array.isArray(bundle.routes) && bundle.dailyTarget == null) return false;
  let db = null;
  try{
    db = await openProspectScoutDbForBackup();
    await runProspectRestoreTx(db, bundle);
    return true;
  }catch(e){
    console.error('restoreProspectScoutBundle failed', e);
    return false;
  }finally{
    if(db){ try{ db.close(); }catch(e){} }
  }
}


/* ============================================================
   Intelligence backup / restore (bagheri_intelligence_db)
   Additive only. Does not touch CRM or ProspectScout.
   Runtime DBs stay separate; one user-facing backup file.
   ============================================================ */
const INTELLIGENCE_DB_NAME = 'bagheri_intelligence_db';
const INTELLIGENCE_DB_VERSION = 4;
const INTELLIGENCE_STORES = ['occurrences', 'seller_feedback', 'baseline_cache', 'seller_acks'];
const INTELLIGENCE_LS_KEYS = {
  occurrences: 'bagheri_intelligence_occurrences',
  seller_feedback: 'bagheri_intelligence_seller_feedback',
  baseline_cache: 'bagheri_intelligence_baseline_cache',
  seller_acks: 'bagheri_seller_acks_v1'
};

function openIntelligenceDbForBackup(){
  return new Promise((resolve, reject)=>{
    try{
      const req = indexedDB.open(INTELLIGENCE_DB_NAME, INTELLIGENCE_DB_VERSION);
      req.onupgradeneeded = (e)=>{
        const db = e.target.result;
        if(!db.objectStoreNames.contains('occurrences')){
          db.createObjectStore('occurrences', { keyPath: 'key' });
        }
        if(!db.objectStoreNames.contains('seller_feedback')){
          db.createObjectStore('seller_feedback', { keyPath: 'id' });
        }
        if(!db.objectStoreNames.contains('baseline_cache')){
          db.createObjectStore('baseline_cache', { keyPath: 'key' });
        }
        if(!db.objectStoreNames.contains('seller_acks')){
          const ackSt = db.createObjectStore('seller_acks', { keyPath: 'id' });
          try{ ackSt.createIndex('by_customer_status', ['customerId','status'], { unique:false }); ackSt.createIndex('by_expiry','expiresAt',{ unique:false }); }catch(e){}
        }
      };
      req.onsuccess = (e)=> resolve(e.target.result);
      req.onerror = (e)=> reject(e.target.error);
    }catch(e){ reject(e); }
  });
}

function intelligenceBackupGetAll(db, storeName){
  return new Promise((resolve, reject)=>{
    try{
      if(!db.objectStoreNames.contains(storeName)){
        resolve([]);
        return;
      }
      const r = db.transaction(storeName, 'readonly').objectStore(storeName).getAll();
      r.onsuccess = ()=> resolve(r.result || []);
      r.onerror = ()=> reject(r.error);
    }catch(e){ reject(e); }
  });
}

async function exportIntelligenceBundle(){
  let db = null;
  try{
    db = await openIntelligenceDbForBackup();
    let occurrences = await intelligenceBackupGetAll(db, 'occurrences');
    let seller_feedback = await intelligenceBackupGetAll(db, 'seller_feedback');
    let baseline_cache = await intelligenceBackupGetAll(db, 'baseline_cache');
    let seller_acks = await intelligenceBackupGetAll(db, 'seller_acks');
    // localStorage is the synchronous mirror used by the Intelligence modules
    // for immediate state. Prefer it when present so a backup taken immediately
    // after a write cannot capture a stale async IDB mirror.
    try{
      const occRaw=localStorage.getItem(INTELLIGENCE_LS_KEYS.occurrences);
      if(occRaw){ const map=JSON.parse(occRaw); if(map && typeof map==='object' && !Array.isArray(map)) occurrences=Object.keys(map).map(k=>({key:k,dates:Array.isArray(map[k])?map[k]:[]})); }
      const fbRaw=localStorage.getItem(INTELLIGENCE_LS_KEYS.seller_feedback);
      if(fbRaw){ const arr=JSON.parse(fbRaw); if(Array.isArray(arr)) seller_feedback=arr; }
      const ackRaw=localStorage.getItem(INTELLIGENCE_LS_KEYS.seller_acks);
      if(ackRaw){ const arr=JSON.parse(ackRaw); if(Array.isArray(arr)) seller_acks=arr; }
      const baseRaw=localStorage.getItem(INTELLIGENCE_LS_KEYS.baseline_cache);
      if(baseRaw){ const map=JSON.parse(baseRaw); if(map && typeof map==='object' && !Array.isArray(map)) baseline_cache=Object.keys(map).map(k=>map[k]).filter(Boolean); }
    }catch(lsErr){throw Error('خواندن سابقه تحلیل ممکن نشد')}
    return { dbVersion: INTELLIGENCE_DB_VERSION, occurrences: occurrences || [], seller_feedback: seller_feedback || [], baseline_cache: baseline_cache || [], seller_acks: seller_acks || [] };
  }catch(e){
    console.error('exportIntelligenceBundle failed', e);
    return null;
  }finally{
    if(db){ try{ db.close(); }catch(e){} }
  }
}

function runIntelligenceRestoreTx(db, bundle){
  return new Promise((resolve, reject)=>{
    let settled = false;
    const finish = (ok, err)=>{
      if(settled) return;
      settled = true;
      if(ok) resolve(true); else reject(err || new Error('intelligence restore transaction failed'));
    };
    try{
      const storeNames = INTELLIGENCE_STORES.filter(function(name){
        return db.objectStoreNames.contains(name);
      });
      if(!storeNames.length){
        finish(false, new Error('no intelligence stores present'));
        return;
      }
      const tx = db.transaction(storeNames, 'readwrite');
      tx.oncomplete = ()=> finish(true);
      tx.onerror = (e)=> finish(false, (e && e.target && e.target.error) || tx.error);
      tx.onabort = ()=> finish(false, tx.error);

      storeNames.forEach(function(name){
        const store = tx.objectStore(name);
        store.clear();
        const rows = (bundle && Array.isArray(bundle[name])) ? bundle[name] : [];
        rows.forEach(function(row){
          if(row != null) store.put(row);
        });
      });
    }catch(e){
      finish(false, e);
    }
  });
}

/* v117: the Intelligence modules keep their own in-memory state; after a Restore it must become exactly the restored
   snapshot (epoch-guarded inside each module, so a late hydration can never bring the old rows back). */
function _replaceIntelligenceModuleState(bundle){
  try{
    if(typeof replaceAllOccurrences==='function') replaceAllOccurrences(Array.isArray(bundle.occurrences) ? bundle.occurrences : []);
    if(typeof replaceAllFeedback==='function') replaceAllFeedback(Array.isArray(bundle.seller_feedback) ? bundle.seller_feedback : []);
    if(typeof replaceAllBaselines==='function') replaceAllBaselines(Array.isArray(bundle.baseline_cache) ? bundle.baseline_cache : []);
  }catch(e){ console.warn('intelligence module state refresh failed', e); }
}

async function restoreIntelligenceBundle(bundle){
  if(!bundle || typeof bundle !== 'object') return false;
  if(!Array.isArray(bundle.occurrences) && !Array.isArray(bundle.seller_feedback) && !Array.isArray(bundle.baseline_cache)){
    return false;
  }
  let db = null;
  try{
    db = await openIntelligenceDbForBackup();
    await runIntelligenceRestoreTx(db, {
      occurrences: Array.isArray(bundle.occurrences) ? bundle.occurrences : [],
      seller_feedback: Array.isArray(bundle.seller_feedback) ? bundle.seller_feedback : [],
      baseline_cache: Array.isArray(bundle.baseline_cache) ? bundle.baseline_cache : [],
      seller_acks: Array.isArray(bundle.seller_acks) ? bundle.seller_acks : []
    });

    try{
      if(typeof localStorage !== 'undefined' && localStorage){
        const occMap = Object.create(null);
        (bundle.occurrences || []).forEach(function(row){
          if(row && row.key != null && Array.isArray(row.dates)){
            occMap[row.key] = row.dates.slice();
          }
        });
        localStorage.setItem(INTELLIGENCE_LS_KEYS.occurrences, JSON.stringify(occMap));

        localStorage.setItem(
          INTELLIGENCE_LS_KEYS.seller_feedback,
          JSON.stringify(Array.isArray(bundle.seller_feedback) ? bundle.seller_feedback : [])
        );

        const baseMap = Object.create(null);
        (bundle.baseline_cache || []).forEach(function(row){
          if(row && row.key != null) baseMap[row.key] = row;
        });
        localStorage.setItem(INTELLIGENCE_LS_KEYS.baseline_cache, JSON.stringify(baseMap));
        localStorage.setItem(INTELLIGENCE_LS_KEYS.seller_acks, JSON.stringify(Array.isArray(bundle.seller_acks) ? bundle.seller_acks : []));
        if(typeof replaceAllAcks==='function') replaceAllAcks(Array.isArray(bundle.seller_acks) ? bundle.seller_acks : []);
        _replaceIntelligenceModuleState(bundle);
      }
    }catch(lsErr){
      console.warn('intelligence localStorage mirror refresh failed', lsErr);
    }
    return true;
  }catch(e){
    console.error('restoreIntelligenceBundle failed', e);
    return false;
  }finally{
    if(db){ try{ db.close(); }catch(e){} }
  }
}


/* ============================================================
   Watch Lifecycle backup / restore (bagheri_watch_db) — additive
   ============================================================ */
async function exportWatchLifecycleBundleForBackup(){
  try{
    if(typeof exportWatchLifecycleBundle === 'function'){
      return await exportWatchLifecycleBundle();
    }
  }catch(e){
    console.error('exportWatchLifecycleBundleForBackup failed', e);
  }
  return null;
}

async function restoreWatchLifecycleBundleForBackup(bundle){
  try{
    if(!bundle) return true;
    if(typeof restoreWatchLifecycleBundle === 'function'){
      return await restoreWatchLifecycleBundle(bundle);
    }
  }catch(e){
    console.error('restoreWatchLifecycleBundleForBackup failed', e);
    return false;
  }
  return true;
}

function _validateWatchLifecycleBundle(bundle){
  if(!_isPlainObject(bundle)) return false;
  if(bundle.version != null && ![1,2].includes(Number(bundle.version))) return false;
  if(!Array.isArray(bundle.occurrences)) return false;
  for(const row of bundle.occurrences){
    if(!_isPlainObject(row) || row.id == null || row.customerId == null || !row.watchCategory) return false;
    if(row.status != null && !['active','resolved','dismissed'].includes(String(row.status))) return false;
  }
  return true;
}

async function exportGameStateForBackup(){
  try{
    if(typeof gameLoadMeta !== 'function' || typeof gameLoadLedger !== 'function') return null;
    const gameMeta = await gameLoadMeta();
    const gameLedger = await gameLoadLedger();
    return { gameMeta: _deepClone(gameMeta), gameLedger: _deepClone(gameLedger) };
  }catch(e){
    console.error('exportGameStateForBackup failed', e);
    return null;
  }
}

async function restoreGameStateForBackup(game){
  if(!game || !_validateGameState(game.gameMeta, game.gameLedger)) throw new Error('Game Center state invalid');
  const metaKey = (typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.storage && GAME_CONFIG.storage.metaKey) || 'gameMeta';
  const ledgerKey = (typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.storage && GAME_CONFIG.storage.ledgerKey) || 'gameLedger';
  await atomicBatch([[metaKey,_deepClone(game.gameMeta)],[ledgerKey,_deepClone(game.gameLedger)]]);
  const actual = await exportGameStateForBackup();
  if(!actual || _stableJson(actual)!==_stableJson(game)) throw new Error('Game Center restore verification failed');
  return true;
}

function _validateGameState(meta, ledger){
  if(!_isPlainObject(meta) || !Array.isArray(ledger)) return false;
  if(meta.schemaVersion != null && (!Number.isInteger(Number(meta.schemaVersion)) || Number(meta.schemaVersion)<1)) return false;
  if(meta.currentStreak != null && !_isFiniteNonNegative(meta.currentStreak)) return false;
  if(meta.bestStreak != null && !_isFiniteNonNegative(meta.bestStreak)) return false;
  if(meta.monthlyTargetClaimedFor != null && typeof meta.monthlyTargetClaimedFor !== 'string') return false;
  if(meta.dailyQuestTargets != null && !_isPlainObject(meta.dailyQuestTargets)) return false;
  const ids=new Set();
  for(const e of ledger){
    if(!_isPlainObject(e) || e.id==null || String(e.id)==='' || e.key==null || String(e.key)==='') return false;
    const id=String(e.id); if(ids.has(id)) return false; ids.add(id);
    if(e.xp != null && !Number.isFinite(Number(e.xp))) return false;
    if(e.reversed != null && typeof e.reversed !== 'boolean') return false;
    if(e.date != null && typeof e.date !== 'string') return false;
  }
  return true;
}

async function fullBackupPayload(auto=false){
  if(_maintenance)throw Error('عملیات بازیابی در جریان است');
  const raw=_lastPersistedData;
  if(_pendingWrites||raw!==JSON.stringify(data))throw Error('تغییرات ذخیره نشده است. دوباره تلاش کنید.');
  const payload=JSON.parse(raw);
  if(!_qaIsoActive){
    const disk=await dbGet(RECORD_KEY);
    if(disk?.value&&disk.value!==raw){
      const old=JSON.parse(disk.value);
      assertLedgerSame({suppliers:[],payments:[],checks:[],products:[],...old},payload);
    }
    else if(!disk?.value&&(wasDatabasePresent()||payload.invoices.length||payload.customers.length))throw Error('رکورد اصلی تأیید نشد');
  }
  payload.backupFormatVersion=4;
  payload.settings={monthlySalesTarget:getMonthlySalesTarget()};
  payload.exportedAt=new Date().toISOString();
  if(auto)payload.autoBackup=true;
  const [prospect,intelligence,watch,game]=await Promise.all([
    exportProspectScoutBundle(),exportIntelligenceBundle(),exportWatchLifecycleBundleForBackup(),exportGameStateForBackup()
  ]);
  if(!prospect||!intelligence||!watch||!game||_pendingWrites||raw!==_lastPersistedData)
    throw Error('پشتیبان کامل نشد. وضعیت زیرسیستم‌ها یا ذخیره هم‌زمان را بررسی کنید.');
  Object.assign(payload,{prospectScout:prospect,intelligence,watchLifecycle:watch,...game});
  payload.audit=backupInventory(payload);
  if(!validateBackupShape(payload))throw Error(validateBackupShape.lastError||'پشتیبان قابل بازیابی نیست');
  return payload;
}
function backupInventory(d){
  const counts={};
  for(const k of Object.keys(emptyData()))if(Array.isArray(d[k]))counts[k]=d[k].length;
  return {counts,sales:d.invoices.reduce((s,i)=>s+Number(i.total),0),
    paid:d.payments.reduce((s,p)=>s+Number(p.amount),0),checks:d.checks.reduce((s,c)=>s+Number(c.amount),0)};
}
async function exportBackupJSON(){
  const payload=await fullBackupPayload();
  const ok=await downloadFile('baqeri-backup-'+todayISO()+'.json',JSON.stringify(payload,null,2),'application/json');
  if(ok===false)return;
  try{localStorage.setItem('baqeri_export_attempt',payload.exportedAt)}catch{}
  showToast('فایل ارسال شد. ذخیره در Files را بررسی کنید.');
}

function _isPlainObject(v){ return !!v && typeof v === 'object' && !Array.isArray(v); }

/**
 * Compatibility normalization for older backup envelopes.
 * Mutates parsed in place so validate + restore see the current contract.
 * Does not invent CRM financial data.
 */
function _normalizeBackupEnvelope(parsed){
  if(!_isPlainObject(parsed)) return parsed;
  // Older exports stored Intelligence under intelligenceState
  if(parsed.intelligence == null && _isPlainObject(parsed.intelligenceState)){
    parsed.intelligence = parsed.intelligenceState;
  }
  // Older Intelligence envelopes used `version`; current export uses `dbVersion`.
  // Align shape so post-commit verification (exportIntelligenceBundle) does not
  // false-negative on otherwise valid restores.
  if(_isPlainObject(parsed.intelligence)){
    var intel = parsed.intelligence;
    if(intel.dbVersion == null && intel.version != null){
      intel.dbVersion = Number(intel.version);
    }
    if(Object.prototype.hasOwnProperty.call(intel, 'version')){
      delete intel.version;
    }
    // Pre-ACK backups (dbVersion 3, no seller_acks): align to the v4 export shape WITHOUT erasing
    // the ACKs that exist now (owner rule: a v3 restore never wipes seller_acks). The current ACK
    // rows are carried into the restored state; legacy rows from the backup are then merged in by
    // the idempotent migrateLegacyAcknowledgments() after the verified commit.
    if(intel.seller_acks == null){
      try{ intel.seller_acks = (typeof exportAcks==='function') ? JSON.parse(JSON.stringify(exportAcks())) : []; }
      catch(_e){ intel.seller_acks = []; }
    }
    if(intel.dbVersion == null || Number(intel.dbVersion) === 3) intel.dbVersion = 4;
  }
  return parsed;
}

/** Inventory layer sources produced by stock.js + db.js (including migration). */
const _LAYER_SOURCES = new Set([
  'purchase','manual','manual-in','manual-adjust','sale-return','sale-revert',
  'legacy-opening','migration-gap'
]);

function _isFiniteNonNegative(v){ return crmNumeric(v) && Number(v) >= 0; }
function _isIsoDateOnly(v){
  if(typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().slice(0,10) === v;
}
function _isIsoTimestamp(v){
  if(typeof v !== 'string' || !v) return false;
  const d = new Date(v);
  return !isNaN(d.getTime()) && /T/.test(v);
}
function _uniqueIds(arr){
  const seen = new Set();
  for(const row of arr){
    if(!_isPlainObject(row) || row.id == null || String(row.id)==='') return false;
    const id=String(row.id); if(!['number','string'].includes(typeof row.id)||/[<>"'`]/.test(id)||['__proto__','constructor','prototype'].includes(id))return false;
    if(seen.has(id)) return false; seen.add(id);
  }
  return true;
}
function _validateProspectBundle(bundle, customerIds, locationIds, currentSchema){
  if(!_isPlainObject(bundle)) return false;
  if(bundle.version != null && Number(bundle.version) !== 1) return false;
  if(!Array.isArray(bundle.shops) || !Array.isArray(bundle.routes)) return false;
  if(bundle.dailyTarget != null && !_isPlainObject(bundle.dailyTarget)) return false;
  if(!_uniqueIds(bundle.shops) || !_uniqueIds(bundle.routes)) return false;
  const routeIds = new Set(bundle.routes.map(r=>String(r.id)));
  for(const r of bundle.routes){
    if(typeof r.name !== 'string') return false;
    if(r.createdAt != null && !_isIsoTimestamp(r.createdAt)) return false;
    if(!Array.isArray(r.neighborhoods)) return false;
    const nids=new Set();
    for(const n of r.neighborhoods){
      if(!_isPlainObject(n) || n.id==null || String(n.id)==='' || typeof n.name!=='string') return false;
      const id=String(n.id); if(nids.has(id)) return false; nids.add(id);
    }
  }
  for(const sh of bundle.shops){
    // locationId is optional (legacy ProspectScout shops omit it; normalizeProspectShop defaults null)
    // Prospect fields are versioned independently from CRM.
    if(typeof sh.name !== 'string') return false;
    // Orphan routeId/neighborhoodId allowed when routes[] is empty or missing that id
    // (legacy exports kept shop FKs after routes were cleared). Enforce only when present.
    if(sh.routeId != null && routeIds.size && !routeIds.has(String(sh.routeId))) return false;
    if(sh.neighborhoodId != null){
      const r=sh.routeId!=null ? bundle.routes.find(x=>String(x.id)===String(sh.routeId)) : null;
      if(r && !r.neighborhoods.some(n=>String(n.id)===String(sh.neighborhoodId))) return false;
    }
    if(sh.locationId != null && !locationIds.has(String(sh.locationId))) return false;
    if(sh.linkedCustomerId != null && !customerIds.has(String(sh.linkedCustomerId))) return false;
    if(sh.status != null && sh.status !== 'active' && sh.status !== 'converted') return false;
    if(sh.createdAt != null && !_isIsoTimestamp(sh.createdAt)) return false;
    if(sh.updatedAt != null && !_isIsoTimestamp(sh.updatedAt)) return false;
    if(sh.latestScore != null && (!Number.isFinite(Number(sh.latestScore)) || Number(sh.latestScore)<0 || Number(sh.latestScore)>100)) return false;
    if(sh.latestRank != null && !['A+','A','B','C','D'].includes(String(sh.latestRank))) return false;
    if(sh.visits===undefined)sh.visits=[];
    if(!Array.isArray(sh.visits)) return false;
    const vids=new Set();
    for(const v of sh.visits){
      if(!_isPlainObject(v) || v.id==null || String(v.id)==='') return false;
      const vid=String(v.id); if(vids.has(vid)) return false; vids.add(vid);
      if(v.date!=null && !_isIsoTimestamp(v.date)) return false;
      if(v.answers!=null && !_isPlainObject(v.answers)) return false;
      if(v.score!=null && (!Number.isFinite(Number(v.score)) || Number(v.score)<0 || Number(v.score)>100)) return false;
      if(v.rank!=null && !['A+','A','B','C','D'].includes(String(v.rank))) return false;
      if(v.scoringVersion!=null && (!Number.isInteger(Number(v.scoringVersion)) || Number(v.scoringVersion)<1)) return false;
      if(v.tags!=null && !Array.isArray(v.tags)) return false;
    }
  }
  if(bundle.dailyTarget != null){
    const dt=bundle.dailyTarget;
    if(typeof dt.date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(dt.date)) return false;
    if(!_isFiniteNonNegative(dt.target) || !_isFiniteNonNegative(dt.count)) return false;
    if(!_isPlainObject(dt.hit) || !_isPlainObject(dt.lastMsg)) return false;
  }
  return true;
}

const _INTEL_CONFIRMED_CATEGORIES = new Set([
  'PURCHASE_DECLINE_SEVERE','PURCHASE_DECLINE_MILD','PURCHASE_GROWTH','BEHIND_PATTERN',
  'CONSECUTIVE_NO_ORDER','BASKET_SHRINK','KEY_PRODUCT_LOST','LONG_NO_VISIT','VISIT_OVERDUE',
  'VISIT_CONVERSION_LOW','CHECK_BOUNCED','PAYMENT_OVERDUE','SKU_DELAY','SKU_QUANTITY_DROP',
  'SKU_FREQUENCY_DROP','LINE_DROP','COMBINED_SKU_DETERIORATION','MULTI_SKU_DECLINE'
]);
const _INTEL_FEEDBACK_REASONS = new Set(['competitor_bought','still_stock','no_need','price_issue','liquidity']);
const _INTEL_FEEDBACK_SOURCES = new Set(['visit','invoice']);
const _INTEL_BASELINE_REASONS = new Set(['establish','shift']);
function _validateIntelligenceBundle(bundle, customerIds, productIds, products, analysisGroups){
  if(!_isPlainObject(bundle)) return false;
  // Family identity (runtime: familyId = product.analysisGroupId || product.id) is derived
  // from the backup's own products/analysisGroups — never hard-coded.
  const groupIds=new Set((Array.isArray(analysisGroups)?analysisGroups:[]).map(g=>String(g&&g.id)));
  const familyOf=new Map();
  (Array.isArray(products)?products:[]).forEach(p=>{ if(p&&p.id!=null) familyOf.set(String(p.id),(p.analysisGroupId!=null&&p.analysisGroupId!=='')?String(p.analysisGroupId):String(p.id)); });
  if(bundle.dbVersion != null && Number(bundle.dbVersion) !== 3 && Number(bundle.dbVersion) !== 4) return false;
  for(const k of ['occurrences','seller_feedback','baseline_cache']) if(!Array.isArray(bundle[k])) return false;
  const occKeys=new Set();
  for(const row of bundle.occurrences){
    if(!_isPlainObject(row) || typeof row.key!=='string' || !row.key) return false;
    if(occKeys.has(row.key)) return false; occKeys.add(row.key);
    if(!Array.isArray(row.dates)) return false;
    const parts=row.key.split('|'); if(parts.length<2 || !parts[0] || !parts[1]) return false;
    if(!customerIds.has(String(parts[0]))) return false;
    if(!_INTEL_CONFIRMED_CATEGORIES.has(parts[1])) return false;
    const pid=parts.slice(2).join('|');
    if(pid && pid!=='multi' && !productIds.has(String(pid)) && !groupIds.has(String(pid))) return false;
    const dates=new Set();
    for(const d of row.dates){ if(!_isIsoDateOnly(d) || dates.has(d)) return false; dates.add(d); }
  }
  const fbIds=new Set();
  for(const f of bundle.seller_feedback){
    if(!_isPlainObject(f) || typeof f.id!=='string' || !f.id) return false;
    if(fbIds.has(f.id)) return false; fbIds.add(f.id);
    if(!customerIds.has(String(f.customerId))) return false;
    if(f.productId != null && f.productId !== '' && !productIds.has(String(f.productId))) return false;
    if(typeof f.signalCategory!=='string' || !_INTEL_CONFIRMED_CATEGORIES.has(f.signalCategory)) return false;
    if(f.reasonCode != null && !_INTEL_FEEDBACK_REASONS.has(String(f.reasonCode))) return false;
    if(f.comment != null && typeof f.comment!=='string') return false;
    if(!_isIsoTimestamp(f.createdAt)) return false;
    if(f.source != null && !_INTEL_FEEDBACK_SOURCES.has(String(f.source))) return false;
  }
  // seller_acks (v4): optional for older backups; structural validation only
  // (orphan references are harmless — an ACK only ever matches live signals).
  if(bundle.seller_acks != null){
    if(!Array.isArray(bundle.seller_acks)) return false;
    const ackIds=new Set();
    const ackDecisions=new Set(['still_stock','no_need','not_wanted','follow_up_later','price','competitor','quality','other','dismiss','unavailable','visit_reviewed']);
    const ackStatuses=new Set(['active','expired','reversed','superseded']);
    for(const a of bundle.seller_acks){
      if(!_isPlainObject(a) || typeof a.id!=='string' || !a.id) return false;
      if(ackIds.has(a.id)) return false; ackIds.add(a.id);
      if(typeof a.customerId!=='string' || !a.customerId) return false;
      if(!ackDecisions.has(String(a.decision)) || !ackStatuses.has(String(a.status))) return false;
      if(a.scope!=='product' && a.scope!=='account') return false;
    }
  }
  const baseKeys=new Set();
  for(const b of bundle.baseline_cache){
    if(!_isPlainObject(b) || typeof b.key!=='string' || !b.key) return false;
    if(baseKeys.has(b.key)) return false; baseKeys.add(b.key);
    if(!customerIds.has(String(b.customerId)) || b.productId == null || !productIds.has(String(b.productId))) return false;
    if(b.typicalCycle != null && !_isFiniteNonNegative(b.typicalCycle)) return false;
    if(b.typicalQuantity != null && !_isFiniteNonNegative(b.typicalQuantity)) return false;
    if(!Number.isInteger(Number(b.purchaseCount)) || Number(b.purchaseCount)<0) return false;
    if(!_isIsoTimestamp(b.updatedAt)) return false;
    if(b.reason != null && !_INTEL_BASELINE_REASONS.has(String(b.reason))) return false;
    const bPid=String(b.productId), bFam=familyOf.get(bPid)||bPid, bPrefix=String(b.customerId)+'|';
    // Runtime key = customerId|familyId; legacy customerId|productId (pre-Family records the runtime leaves untouched) stays valid.
    if(b.key !== bPrefix+bFam && b.key !== bPrefix+bPid) return false;
  }
  return true;
}

/**
 * Content validation for data.suppliers[] (purchases / payments / returns).
 * Mirrors the existing invoice-item numeric + productId-FK checks: only
 * finite/non-negative amounts and productId references that resolve within
 * the same backup's products[] are required — both are true for every
 * schema version this app has ever written (products are never hard-deleted,
 * only soft-deleted via active:false), so this cannot reject a legitimate
 * legacy backup. date/method/desc fields are left unvalidated, same as the
 * top-level invoices/payments already do, for the same backward-compat
 * reason. Missing purchases/payments arrays are fine (older suppliers may
 * have neither).
 */
function _validateSupplierBundle(suppliers, productIds){
  for(const s of suppliers){
    if(!_isPlainObject(s)) return false;
    if(s.openingBalance != null && !Number.isFinite(Number(s.openingBalance))) return false;
    if(s.purchases != null){
      if(!Array.isArray(s.purchases) || !_uniqueIds(s.purchases)) return false;
      for(const p of s.purchases){
        if(!_isPlainObject(p) || !_isFiniteNonNegative(p.amount)) return false;
        if(p.productId != null && p.productId !== '' && !productIds.has(String(p.productId))) return false;
        if(p.qty != null && !_isFiniteNonNegative(p.qty)) return false;
        if(p.items != null){
          if(!Array.isArray(p.items)) return false;
          for(const it of p.items){
            if(!_isPlainObject(it) || it.productId==null || !productIds.has(String(it.productId))) return false;
            if(!_isFiniteNonNegative(it.qty) || !_isFiniteNonNegative(it.unitCost)) return false;
            if(it.lineAmount != null && !_isFiniteNonNegative(it.lineAmount)) return false;
          }
        }
        if(p.returns != null){
          if(!Array.isArray(p.returns)) return false;
          for(const r of p.returns){
            if(!_isPlainObject(r)) return false;
            if(r.amount != null && !_isFiniteNonNegative(r.amount)) return false;
            if(r.qty != null && !_isFiniteNonNegative(r.qty)) return false;
          }
        }
      }
    }
    if(s.payments != null){
      if(!Array.isArray(s.payments)) return false;
      // supplier.payments[].id is OPTIONAL, not an invariant: js/models.js
      // documents the legacy {date, amount} shape (no id) as valid, no
      // runtime code (supplier.js delete/edit, calc.js totals) looks payments
      // up by id — all lookups are index/reference based — and normalizeData()
      // (js/db.js) never backfills an id for this array. Requiring id here
      // rejected self-produced backups containing legacy records (backup
      // self-compatibility bug). Still enforce uniqueness among ids that ARE
      // present, to catch actual corruption/duplication.
      const seenPayIds = new Set();
      for(const p of s.payments){
        if(!_isPlainObject(p) || !_isFiniteNonNegative(p.amount)) return false;
        if(p.faceAmount != null && !_isFiniteNonNegative(p.faceAmount)) return false;
        if(p.id != null && String(p.id) !== ''){
          const key = String(p.id);
          if(seenPayIds.has(key)) return false;
          seenPayIds.add(key);
        }
      }
    }
  }
  return true;
}

function validateBackupShape(parsed){
  validateBackupShape.lastError='';
  if(!_isPlainObject(parsed)) return false;
  _normalizeBackupEnvelope(parsed);
  const fmt=Number(parsed.backupFormatVersion??1);
  if(!Number.isInteger(fmt)||fmt<1||fmt>4){validateBackupShape.lastError='نسخه فایل پشتیبانی نمی‌شود';return false}
  if(fmt===4){
    for(const k of ['prospectScout','intelligence','watchLifecycle','gameMeta','gameLedger','audit','settings','schemaVersion',...Object.keys(emptyData())])
      if(parsed[k]==null){validateBackupShape.lastError='بخش لازم موجود نیست '+k;return false}
  }else{
    for(const k of ['suppliers','checks','payments','regions','routes','neighborhoods','inventoryLayers'])
      if(!Object.hasOwn(parsed,k))parsed[k]=[];
  }
  const arrays = ['products','customers','invoices','payments','checks','suppliers'];
  if(!arrays.every(k => Array.isArray(parsed[k]))) return false;
  const schema = Number(parsed.schemaVersion ?? 1);
  if(!Number.isInteger(schema) || schema<1 || schema>3) return false;
  // schemaVersion 3 = CRM shape (inventoryLayers + location arrays).
  // Envelope extras (settings / prospectScout / intelligence) are optional on
  // older schema-3 files; validate when present.
  if(schema >= 3){
    if(!Array.isArray(parsed.inventoryLayers) || !Array.isArray(parsed.regions) || !Array.isArray(parsed.routes) || !Array.isArray(parsed.neighborhoods)) return false;
  }
  if(parsed.settings != null){
    if(!_isPlainObject(parsed.settings)) return false;
    if(parsed.settings.monthlySalesTarget != null && !_isFiniteNonNegative(parsed.settings.monthlySalesTarget)) return false;
  }
  // Product Analysis Group — presence-triggered: absent on older backups (valid,
  // normalizeData() defaults to []); when present, validated but never version-gated.
  if(parsed.analysisGroups != null){
    if(!Array.isArray(parsed.analysisGroups)) return false;
    if(!_uniqueIds(parsed.analysisGroups)) return false;
    for(const g of parsed.analysisGroups){
      if(!_isPlainObject(g) || typeof g.name !== 'string') return false;
      if(g.status != null && !['active','archived'].includes(String(g.status))) return false;
    }
  }
  if(!_uniqueIds(parsed.products) || !_uniqueIds(parsed.customers) || !_uniqueIds(parsed.invoices) || !_uniqueIds(parsed.payments) || !_uniqueIds(parsed.checks) || !_uniqueIds(parsed.suppliers)) return false;
  const productIds=new Set(parsed.products.map(x=>String(x.id)));
  const customerIds=new Set(parsed.customers.map(x=>String(x.id)));
  const invoiceIds=new Set(parsed.invoices.map(x=>String(x.id)));
  for(const customer of parsed.customers){
    if(customer.oneOffType != null && (!customer.oneOff || !['aggregate','named'].includes(String(customer.oneOffType)))) return false;
    if(customer.conversionEventSeq != null && (!Number.isInteger(Number(customer.conversionEventSeq)) || Number(customer.conversionEventSeq)<0)) return false;
    if(customer.conversionDeferredAtEventSeq != null && (!Number.isInteger(Number(customer.conversionDeferredAtEventSeq)) || Number(customer.conversionDeferredAtEventSeq)<0)) return false;
  }
  // Supplier purchases/payments/returns previously had no content validation
  // beyond top-level id uniqueness — a corrupt amount or dangling productId
  // would silently pass through to normalizeData(), which coerces bad
  // numbers to 0 instead of rejecting the backup (see js/db.js normalizeData).
  if(!_validateSupplierBundle(parsed.suppliers, productIds)) return false;
  const invoiceIndex=new Map(parsed.invoices.map(i=>[String(i.id),i]));
  const invoiceNumbers=new Set();
  for(const inv of parsed.invoices){
    if(!customerIds.has(String(inv.customerId)) || !Array.isArray(inv.items)) return false;
    const invoiceNumericFields=['number','total','discount','prevBalance','cashPaid','checkPaid','cardPaid','transferPaid','newBalance'];
    for(const k of invoiceNumericFields){ if(inv[k] != null && !Number.isFinite(Number(inv[k]))) return false; }
    if(inv.number != null && String(inv.number).trim()!==''){
      const n=Number(inv.number);
      const key=Number.isFinite(n) ? String(n) : String(inv.number).trim();
      if(invoiceNumbers.has(key)){ validateBackupShape.lastError='شماره فاکتور تکراری است: '+key; return false; }
      invoiceNumbers.add(key);
    }
    if(inv.discount != null){
      const discount=Number(inv.discount);
      if(!Number.isFinite(discount) || discount<0) return false;
      if(inv.discountType==='percent' && discount>100) return false;
    }
    for(const it of inv.items){
      if(!_isPlainObject(it) || it.productId==null || !productIds.has(String(it.productId))) return false;
      for(const k of ['qty','price','buyPrice','discount','weight']){ if(it[k] != null && !Number.isFinite(Number(it[k]))) return false; }
      if(it.costAllocations != null){
        if(!Array.isArray(it.costAllocations)) return false;
        for(const a of it.costAllocations){
          if(!_isPlainObject(a)) return false;
          for(const k of ['qty','unitCost','cost']){ if(a[k] != null && !Number.isFinite(Number(a[k]))) return false; }
        }
      }
      if(it.cogs != null && !Number.isFinite(Number(it.cogs))) return false;
      const gross=Number(it.qty)*Number(it.price);
      const lineDiscount=Number(it.discount||0);
      if(!Number.isFinite(gross) || gross<0 || !Number.isFinite(lineDiscount) || lineDiscount<0 || lineDiscount>gross) return false;
    }
    const subtotal=inv.items.reduce((sum,it)=>sum + Number(it.qty)*Number(it.price) - Number(it.discount||0),0);
    if(inv.discountType!=='percent' && Number(inv.discount||0)>subtotal) return false;
  }
  for(const pay of parsed.payments){
    if(!customerIds.has(String(pay.customerId)) || (pay.invoiceId!=null && !invoiceIds.has(String(pay.invoiceId))) || !_isFiniteNonNegative(pay.amount)) return false;
    if(pay.invoiceId!=null){
      const linked=invoiceIndex.get(String(pay.invoiceId));
      if(!linked || String(linked.customerId)!==String(pay.customerId)){ validateBackupShape.lastError='پرداخت به فاکتور مشتری دیگری متصل شده است.'; return false; }
    }
  }
  for(const chk of parsed.checks){
    if(!customerIds.has(String(chk.customerId)) || (chk.invoiceId!=null && !invoiceIds.has(String(chk.invoiceId))) || !_isFiniteNonNegative(chk.amount)) return false;
    if(chk.invoiceId!=null){
      const linked=invoiceIndex.get(String(chk.invoiceId));
      if(!linked || String(linked.customerId)!==String(chk.customerId)){ validateBackupShape.lastError='چک به فاکتور مشتری دیگری متصل شده است.'; return false; }
    }
  }
  // Payment promises — presence-triggered: absent on older backups (valid; normalizeData() defaults to []).
  if(parsed.paymentPromises != null){
    if(!Array.isArray(parsed.paymentPromises) || !_uniqueIds(parsed.paymentPromises)) return false;
    for(const pp of parsed.paymentPromises){
      if(!customerIds.has(String(pp.customerId))) return false;
      if(!_isIsoDateOnly(pp.date) || !_isIsoDateOnly(pp.promiseDate)) return false;
      if(typeof pp.amount !== 'number' || !Number.isFinite(pp.amount) || pp.amount < 0) return false;
      if(!['pending','kept','broken','superseded'].includes(pp.status)) return false;
      if(pp.keptAmount != null && (typeof pp.keptAmount !== 'number' || !Number.isFinite(pp.keptAmount) || pp.keptAmount < 0)) return false;
      if(pp.keptAt != null && !_isIsoTimestamp(pp.keptAt)) return false;
    }
  }
  // Delivery promises — presence-triggered like paymentPromises. productId/invoiceId are NOT FKs here on purpose:
  // items carry a name snapshot, and a later-deleted product/invoice must not make a backup unrestorable.
  if(parsed.deliveryPromises != null){
    if(!Array.isArray(parsed.deliveryPromises) || !_uniqueIds(parsed.deliveryPromises)) return false;
    for(const dp of parsed.deliveryPromises){
      if(!customerIds.has(String(dp.customerId))) return false;
      if(!_isIsoDateOnly(dp.date) || !_isIsoDateOnly(dp.deliveryDate)) return false;
      if(!['pending','done','cancelled'].includes(dp.status)) return false;
      if(!Array.isArray(dp.items)) return false;
      for(const it of dp.items){
        if(!it || typeof it !== 'object' || !it.productId) return false;
        if(typeof it.qty !== 'number' || !Number.isFinite(it.qty) || it.qty < 0) return false;
      }
      if(dp.invoiceId != null && typeof dp.invoiceId !== 'string') return false; // metadata only (an invoice may be deleted later)
      if(dp.doneAt != null && !_isIsoTimestamp(dp.doneAt)) return false;
    }
  }
  if(schema>=3){
    const layerIds=new Set();
    for(const l of parsed.inventoryLayers){
      if(!_isPlainObject(l) || l.id==null || layerIds.has(String(l.id)) || !productIds.has(String(l.productId))) return false;
      layerIds.add(String(l.id));
      const src = l.source != null ? String(l.source) : 'purchase';
      if(!_LAYER_SOURCES.has(src)) return false;
      // purchase layers must reference a purchase; orphan layers (sale-return,
      // legacy-opening, manual-*, etc.) legitimately have purchaseId null
      if(src === 'purchase' && (l.purchaseId==null || String(l.purchaseId)==='')) return false;
      if(!_isFiniteNonNegative(l.qtyOriginal) || !_isFiniteNonNegative(l.qtyRemaining) || Number(l.qtyRemaining)>Number(l.qtyOriginal) || !_isFiniteNonNegative(l.unitCost)) return false;
      if(l.status!=null && !['open','depleted','voided'].includes(String(l.status))) return false;
      if(l.date!=null && l.date!=='' && !_isIsoDateOnly(String(l.date).slice(0,10))) return false;
    }
    if(!_uniqueIds(parsed.regions) || !_uniqueIds(parsed.routes) || !_uniqueIds(parsed.neighborhoods)) return false;
    const regionIds=new Set(parsed.regions.map(x=>String(x.id))), routeIds=new Set(parsed.routes.map(x=>String(x.id))), neighIds=new Set(parsed.neighborhoods.map(x=>String(x.id)));
    for(const r of parsed.routes){ if(r.regionId==null || !regionIds.has(String(r.regionId))) return false; }
    for(const n of parsed.neighborhoods){ if(n.routeId==null || !routeIds.has(String(n.routeId))) return false; }
    for(const c of parsed.customers){ if(c.locationId!=null && !neighIds.has(String(c.locationId)) && !routeIds.has(String(c.locationId))) return false; }
    if(parsed.prospectScout != null && !_validateProspectBundle(parsed.prospectScout, customerIds, new Set([...neighIds,...routeIds]), schema)) return false;
    // Reject invalid supplied bundles; omitted historical modules remain optional.
    if(parsed.intelligence != null && !_validateIntelligenceBundle(parsed.intelligence, customerIds, productIds, parsed.products, parsed.analysisGroups)){
      try{ console.warn('backup intelligence bundle invalid — rejected'); }catch(_e){}
      validateBackupShape.lastError='اطلاعات تحلیل ناسازگار است. هیچ بخشی حذف نشد.';return false;
    }
  } else {
    if(parsed.prospectScout!=null && !_validateProspectBundle(parsed.prospectScout, customerIds, new Set(), schema)) return false;
    if(parsed.intelligence!=null && !_validateIntelligenceBundle(parsed.intelligence, customerIds, productIds, parsed.products, parsed.analysisGroups)){
      try{ console.warn('backup intelligence bundle invalid — rejected'); }catch(_e){}
      validateBackupShape.lastError='اطلاعات تحلیل ناسازگار است. هیچ بخشی حذف نشد.';return false;
    }
  }
  // Optional Game Center state: when present it is validated and restored;
  // older backups without these fields remain compatible and preserve current game state.
  if(parsed.gameMeta != null || parsed.gameLedger != null){
    if(!_validateGameState(parsed.gameMeta, parsed.gameLedger)) return false;
  }
  // Never drop a supplied Watch bundle.
  if(parsed.watchLifecycle != null && !_validateWatchLifecycleBundle(parsed.watchLifecycle)){
    try{ console.warn('backup watchLifecycle invalid — rejected'); }catch(_e){}
    validateBackupShape.lastError='سوابق پیگیری نامعتبر است';return false;
  }
  if(fmt===4&&_stableJson(parsed.audit)!==_stableJson(backupInventory(parsed))){validateBackupShape.lastError='مغایرت تعداد رکورد یا جمع‌ها';return false}
  const review=inspectLedger(parsed);
  validateBackupShape.warnings=review.warn;
  validateBackupShape.lastError=review.issues.slice(0,8).join('، ');
  return !review.issues.length;
}

const RESTORE_JOURNAL_KEY = 'restoreJournal_v2';
const RESTORE_JOURNAL_FAILED_KEY = 'restoreJournal_failed';

function _deepClone(v){ return JSON.parse(JSON.stringify(v)); }
function _stableValue(v){
  if(Array.isArray(v)) return v.map(_stableValue);
  if(v && typeof v==='object'){
    const o={}; Object.keys(v).sort().forEach(k=>{ o[k]=_stableValue(v[k]); }); return o;
  }
  return v;
}
function _stableJson(v){ return JSON.stringify(_stableValue(v)); }

async function _readTargetState(){
  let localRaw=null, dbRaw=null;
  localRaw=localStorage.getItem(SALES_TARGET_KEY);
  const r=await dbGet(SALES_TARGET_DB_KEY);dbRaw=r?.value??null;
  return { value:getMonthlySalesTarget(), localRaw, dbRaw };
}
async function _restoreTargetState(s){
  if(!s || typeof s!=='object') throw new Error('invalid target snapshot');
  _monthlySalesTargetCache = Math.max(0, Number(s.value)||0);
  if(typeof localStorage!=='undefined' && localStorage){
    if(s.localRaw == null) localStorage.removeItem(SALES_TARGET_KEY); else localStorage.setItem(SALES_TARGET_KEY, String(s.localRaw));
  }
  if(s.dbRaw == null) await dbDelete(SALES_TARGET_DB_KEY);
  else await dbPut(SALES_TARGET_DB_KEY, s.dbRaw);
}
async function _writeTargetValue(value){
  const n=Math.max(0,Number(value)||0);
  _monthlySalesTargetCache=n;
  try{ localStorage.setItem(SALES_TARGET_KEY,String(n)); }catch(e){ throw new Error('sales target localStorage write failed'); }
  await dbPut(SALES_TARGET_DB_KEY,n);
}
async function restoreProspectScoutBundleStrict(bundle){
  if(!_validateProspectBundle(bundle, new Set((data.customers||[]).map(x=>String(x.id))), new Set([...(data.neighborhoods||[]).map(x=>String(x.id)), ...(data.routes||[]).map(x=>String(x.id))]), Number(data.schemaVersion||3))) throw new Error('Prospect bundle validation failed');
  const db=await openProspectScoutDbForBackup();
  try{ await runProspectRestoreTx(db,bundle); } finally { try{db.close();}catch(e){} }
  return true;
}
async function restoreIntelligenceBundleStrict(bundle){
  if(!_validateIntelligenceBundle(bundle,new Set((data.customers||[]).map(x=>String(x.id))),new Set((data.products||[]).map(x=>String(x.id))),data.products,data.analysisGroups)) throw new Error('Intelligence bundle validation failed');
  const db=await openIntelligenceDbForBackup();
  try{
    await runIntelligenceRestoreTx(db,bundle);
  }finally{ try{db.close();}catch(e){} }
  // localStorage mirrors are part of Intelligence state; failures are fatal.
  const occMap=Object.create(null); (bundle.occurrences||[]).forEach(r=>{occMap[r.key]=r.dates.slice();});
  const baseMap=Object.create(null); (bundle.baseline_cache||[]).forEach(r=>{baseMap[r.key]=r;});
  localStorage.setItem(INTELLIGENCE_LS_KEYS.occurrences,JSON.stringify(occMap));
  localStorage.setItem(INTELLIGENCE_LS_KEYS.seller_feedback,JSON.stringify(bundle.seller_feedback||[]));
  localStorage.setItem(INTELLIGENCE_LS_KEYS.baseline_cache,JSON.stringify(baseMap));
  localStorage.setItem(INTELLIGENCE_LS_KEYS.seller_acks,JSON.stringify(bundle.seller_acks||[]));
  if(typeof replaceAllAcks==='function') replaceAllAcks(bundle.seller_acks||[]);
  _replaceIntelligenceModuleState(bundle);
  return true;
}

async function _snapshotRestoreState(){
  const prospect=await exportProspectScoutBundle();
  const intelligence=await exportIntelligenceBundle();
  const game=await exportGameStateForBackup();
  const watchLifecycle=await exportWatchLifecycleBundleForBackup();
  if(!prospect || !intelligence || !game || !watchLifecycle) throw new Error('complete subsystem snapshot unavailable');
  return {
    data:_deepClone(data),
    prospect:_deepClone(prospect),
    intelligence:_deepClone(intelligence),
    target:await _readTargetState(),
    game:_deepClone(game),
    watchLifecycle:_deepClone(watchLifecycle)
  };
}
async function _applyCrmSnapshot(snapshotData){
  // Local snapshots are exact, versioned images. Never re-migrate them during rollback.
  if(!snapshotData||!Array.isArray(snapshotData.invoices)||!Array.isArray(snapshotData.customers)||Number(snapshotData.schemaVersion||1)>CURRENT_SCHEMA_VERSION)throw Error('unsupported snapshot');
  const next=_deepClone(snapshotData);
  await dbPut(RECORD_KEY, JSON.stringify(next));
  data=next;
  if(typeof _lastPersistedData!=='undefined') _lastPersistedData=JSON.stringify(next);
}
async function _restoreSnapshot(snapshot){
  await _applyCrmSnapshot(snapshot.data);
  if(!await restoreProspectScoutBundleStrict(snapshot.prospect)) throw new Error('Prospect restore failed');
  if(!await restoreIntelligenceBundleStrict(snapshot.intelligence)) throw new Error('Intelligence restore failed');
  await _restoreTargetState(snapshot.target);
  await restoreGameStateForBackup(snapshot.game);
  if(snapshot.watchLifecycle){
    if(!await restoreWatchLifecycleBundleForBackup(snapshot.watchLifecycle)) throw new Error('Watch Lifecycle restore failed');
  }
}
async function _readCurrentSemanticState(){
  const game=await exportGameStateForBackup();
  if(!game) throw new Error('Game Center state unavailable');
  const watchLifecycle=await exportWatchLifecycleBundleForBackup();
  if(!watchLifecycle) throw new Error('Watch Lifecycle state unavailable');
  const persisted=await dbGet(RECORD_KEY);
  if(!persisted?.value)throw Error('رکورد اصلی خوانده نشد');
  const disk=JSON.parse(persisted.value);
  if(!_semanticStateEqual(data,disk))throw Error('مغایرت حافظه و پایگاه داده');
  return {data:disk, prospect:await exportProspectScoutBundle(), intelligence:await exportIntelligenceBundle(), target:await _readTargetState(), game:_deepClone(game), watchLifecycle:_deepClone(watchLifecycle)};
}
function _semanticStateEqual(a,b){ return _stableJson(a)===_stableJson(b); }

async function _recoverPendingRestoreJournal(){
  const rec=await dbGet(RESTORE_JOURNAL_KEY);
  if(!rec) return {ok:true, recovered:false};
  let journal;
  try{ journal=JSON.parse(rec.value); }catch(e){
    throw Error('دفتر بازیابی قابل خواندن نیست. نسخه اصلی حفظ شد.');
  }
  if(!journal || ![2,3].includes(journal.version)||!journal.snapshot?.data||
    !Array.isArray(journal.snapshot.data.invoices)||!journal.snapshot.game||!journal.snapshot.prospect||!journal.snapshot.intelligence||!journal.snapshot.target)
    throw Error('دفتر بازیابی ناسازگار است. عملیات متوقف شد.');
  try{
    if(!journal.snapshot.watchLifecycle){
      const wSnap=await dbGet(PRERESTORE_WATCH_KEY);
      if(wSnap && wSnap.value){
        journal.snapshot.watchLifecycle=JSON.parse(wSnap.value);
      } else {
        // Pre-v3 interrupted journals had no Watch snapshot; fail closed rather
        // than certify a mixed state as recovered.
        throw new Error('legacy restore journal has no Watch recovery snapshot');
      }
    }
    await _restoreSnapshot(journal.snapshot);
    const actual=await _readCurrentSemanticState();
    if(!_semanticStateEqual(actual,journal.snapshot)) throw new Error('journal recovery verification failed');
    await dbDelete(RESTORE_JOURNAL_KEY);
    window.__bagheriRestoreRecoveryBlocked=false;return {ok:true,recovered:true};
  }catch(e){
    // FAIL CLOSED (audit P1): a failed recovery leaves the stores in a mixed state, so the
    // CRM must not start on it. The active journal is KEPT so the next boot / Retry
    // (loadData() calls this again first) re-attempts recovery. A diagnostic copy is
    // archived under restoreJournal_failed, but that copy never clears the block.
    console.error('Pending restore recovery failed; blocking CRM start until recovery succeeds',e);
    try{
      await dbPut(RESTORE_JOURNAL_FAILED_KEY, JSON.stringify({
        failedAt:new Date().toISOString(),
        error:String(e && e.message || e),
        journal:journal
      }));
    }catch(moveErr){
      console.error('Failed to archive restore journal diagnostics',moveErr);
    }
    throw new Error('Restore recovery did not complete; startup blocked. Retry to recover. ('+String(e && e.message || e)+')');
  }
}

async function _restoreParsedBackup(parsed){
  if(await dbGet(RESTORE_JOURNAL_KEY))throw Error('بازیابی قبلی ناتمام است.');
  const previous=await _snapshotRestoreState();
  const targetValue = parsed.settings && Object.prototype.hasOwnProperty.call(parsed.settings,'monthlySalesTarget')
    ? Math.max(0,Number(parsed.settings.monthlySalesTarget)||0) : previous.target.value;
  const journal={version:3,status:'committing',createdAt:new Date().toISOString(),snapshot:previous,target:{value:targetValue}};
  await dbPut(RESTORE_JOURNAL_KEY, JSON.stringify(journal));
  try{
    // Preserve the user-visible Undo Restore snapshot only after the durable
    // journal exists, and before the first destructive commit.
    await atomicBatch([
      [PRERESTORE_KEY,previous.data],[PRERESTORE_PROSPECT_KEY,previous.prospect],
      [PRERESTORE_INTELLIGENCE_KEY,previous.intelligence],[PRERESTORE_TARGET_KEY,previous.target],
      [PRERESTORE_GAME_KEY,previous.game],[PRERESTORE_WATCH_KEY,previous.watchLifecycle]
    ].map(([k,v])=>[k,JSON.stringify(v)]));
    const nextData=normalizeData(_deepClone(parsed));
    assertLedgerSame(parsed,nextData);
    await dbPut(RECORD_KEY, JSON.stringify(nextData));
    data=nextData;
    if(typeof _lastPersistedData!=='undefined') _lastPersistedData=JSON.stringify(nextData);
    if(parsed.prospectScout){ if(!await restoreProspectScoutBundleStrict(parsed.prospectScout)) throw new Error('Prospect restore failed'); }
    // Omitted legacy bundles stay unchanged.
    if(parsed.intelligence){ if(!await restoreIntelligenceBundleStrict(parsed.intelligence)) throw new Error('Intelligence restore failed'); }
    await _writeTargetValue(targetValue);
    if(parsed.gameMeta != null || parsed.gameLedger != null){
      if(!_validateGameState(parsed.gameMeta, parsed.gameLedger)) throw new Error('Game Center backup validation failed');
      await restoreGameStateForBackup({gameMeta:_deepClone(parsed.gameMeta), gameLedger:_deepClone(parsed.gameLedger)});
    }
    const expectedGame = (parsed.gameMeta != null || parsed.gameLedger != null)
      ? {gameMeta:_deepClone(parsed.gameMeta), gameLedger:_deepClone(parsed.gameLedger)}
      : previous.game;
    if(parsed.watchLifecycle){ if(!await restoreWatchLifecycleBundleForBackup(_deepClone(parsed.watchLifecycle))) throw new Error('Watch Lifecycle restore failed'); }
    if(parsed.watchLifecycle && Number(parsed.watchLifecycle.version||1)===1){
      const updated=await exportWatchLifecycleBundleForBackup();
      if(!updated||updated.occurrences.length!==parsed.watchLifecycle.occurrences.length)throw Error('Watch migration mismatch');
      const map=new Map(updated.occurrences.map(r=>[r.id,r]));
      for(const row of parsed.watchLifecycle.occurrences)for(const k of Object.keys(row)){
        if(!_semanticStateEqual(map.get(row.id)?.[k],row[k]))throw Error('Watch migration field mismatch');
      }
      parsed.watchLifecycle=updated;
    }
    const expected={data:_deepClone(nextData),prospect:parsed.prospectScout ? _deepClone(parsed.prospectScout) : previous.prospect,intelligence:parsed.intelligence ? _deepClone(parsed.intelligence) : previous.intelligence,target:{value:targetValue,localRaw:String(targetValue),dbRaw:targetValue},game:expectedGame,watchLifecycle:parsed.watchLifecycle ? _deepClone(parsed.watchLifecycle) : previous.watchLifecycle};
    const actual=await _readCurrentSemanticState();
    assertLedgerSame(parsed,actual.data);
    if(!_semanticStateEqual(actual,expected)) throw new Error('post-commit verification failed');
    await dbDelete(RESTORE_JOURNAL_KEY);
    // ACK: a backup without ACKs (pre-ACK) is migrated from its legacy feedback/watch/visit
    // records AFTER the verified commit. Idempotent (legacyKey), additive, never throws.
    try{
      if(typeof migrateLegacyAcknowledgments==='function'){
        migrateLegacyAcknowledgments({force:true});   // idempotent (legacyKey); existing ACKs untouched
      }
    }catch(ackErr){ console.warn('post-restore ACK migration failed', ackErr); }
    return true;
  }catch(e){
    console.error('restore commit failed; attempting journaled rollback',e);
    try{
      await _restoreSnapshot(previous);
      const actual=await _readCurrentSemanticState();
      if(!_semanticStateEqual(actual,previous)) throw new Error('rollback verification failed');
      await dbDelete(RESTORE_JOURNAL_KEY);
      return false;
    }catch(re){
      console.error('CRITICAL: restore rollback incomplete; journal retained',re);
      try{ window.__bagheriRestoreRecoveryBlocked = true; }catch(_e){}
      try{
        if(typeof document !== 'undefined' && document.body){
          document.body.innerHTML = '<div style="padding:28px 18px;text-align:center;direction:rtl;font-family:inherit;"><h2>بازیابی کامل نشد</h2><p style="line-height:1.8">برای جلوگیری از کار روی داده‌ی ناهماهنگ، برنامه متوقف شد. برنامه را دوباره باز کنید تا بازیابی ایمن خودکار انجام شود.</p></div>';
        }
      }catch(_e){}
      throw new Error('بازیابی انجام نشد و بازگردانی کامل نشد؛ برنامه متوقف شد تا بازیابی ایمن انجام شود.');
    }
  }
}

// Returns {ok, message}. Callers show the outcome in a dialog that stays on screen until
// the user dismisses it (a toast disappears too quickly and the page reloads right after).
async function importBackupJSON(file){
  try{
    const {d:parsed,summary}=await readBackupFile(file);
    if(!(await appConfirm(summary+'\nاطلاعات فعلی جایگزین شود؟','بازیابی','لغو',{danger:true})))return {ok:false,message:'بازیابی لغو شد.'};
    _normalizeBackupEnvelope(parsed);
    if(!validateBackupShape(parsed)) return {ok:false, message: validateBackupShape.lastError || 'این فایل، فایل بکاپ معتبر یا کامل نیست.'};
    const ok=await exclusiveMaintenance(()=>_restoreParsedBackup(parsed));
    try{render()}catch(e){console.error('refresh after restore',e)}
    if(ok) return {ok:true, message:'اطلاعات با موفقیت بازیابی شد. برنامه دوباره بارگذاری می‌شود.'};
    return {ok:false, message:'بازیابی انجام نشد؛ اطلاعات قبلی حفظ شد.'};
  }catch(e){
    console.error('importBackupJSON failed',e);
    return {ok:false, message: (e && e.message) ? 'بازیابی انجام نشد: '+e.message : 'بازیابی انجام نشد.'};
  }
}

// Shows a restore outcome that stays until dismissed. Resolves true only on success.
async function reportRestoreOutcome(res){
  const msg=(res && res.message) || 'نتیجه‌ی بازیابی نامشخص است. وضعیت را بررسی کنید.';
  await appConfirm(msg,'باشه','بستن',{danger:false});
  return !!(res && res.ok);
}

async function undoLastRestore(){
  try{return await exclusiveMaintenance(undoExclusive)}catch(e){return {ok:false,message:e.message}}
}
async function undoExclusive(){
  try{
    const snap=await dbGet(PRERESTORE_KEY), pSnap=await dbGet(PRERESTORE_PROSPECT_KEY), iSnap=await dbGet(PRERESTORE_INTELLIGENCE_KEY), tSnap=await dbGet(PRERESTORE_TARGET_KEY), gSnap=await dbGet(PRERESTORE_GAME_KEY);
    if(!snap || !snap.value || !pSnap || !pSnap.value || !iSnap || !iSnap.value || !tSnap || !tSnap.value || !gSnap || !gSnap.value){ return {ok:false, message:'نسخه‌ی کامل قبل از بازیابی موجود نیست.'}; }
    const storedTarget=JSON.parse(tSnap.value);
    const storedGame=JSON.parse(gSnap.value);
    if(!_validateGameState(storedGame && storedGame.gameMeta, storedGame && storedGame.gameLedger)) throw new Error('Game Center pre-restore snapshot invalid');
    const wSnap=await dbGet(PRERESTORE_WATCH_KEY);
    if(!wSnap || !wSnap.value) throw new Error('Watch Lifecycle pre-restore snapshot missing');
    const previous={data:JSON.parse(snap.value),prospect:JSON.parse(pSnap.value),intelligence:JSON.parse(iSnap.value),target:(storedTarget && typeof storedTarget==='object' && !Array.isArray(storedTarget)) ? storedTarget : {value:Math.max(0,Number(storedTarget)||0),localRaw:String(Math.max(0,Number(storedTarget)||0)),dbRaw:Math.max(0,Number(storedTarget)||0)},game:storedGame,watchLifecycle:JSON.parse(wSnap.value)};
    if(await dbGet(RESTORE_JOURNAL_KEY))throw Error('بازیابی ناتمام است');
    const current=await _snapshotRestoreState();
    const journal={version:2,status:'undoing',createdAt:new Date().toISOString(),snapshot:current};
    await dbPut(RESTORE_JOURNAL_KEY,JSON.stringify(journal));
    try{
      await _restoreSnapshot(previous);
      const actual=await _readCurrentSemanticState();
      if(!_semanticStateEqual(actual,previous)) throw new Error('undo verification failed');
      await atomicBatch([],[RESTORE_JOURNAL_KEY,PRERESTORE_KEY,PRERESTORE_PROSPECT_KEY,PRERESTORE_INTELLIGENCE_KEY,PRERESTORE_TARGET_KEY,PRERESTORE_GAME_KEY,PRERESTORE_WATCH_KEY]);
      try{render()}catch(e){console.error(e)} return {ok:true, message:'به حالت قبل از بازیابی برگشت. برنامه دوباره بارگذاری می‌شود.'};
    }catch(e){
      try{ await _restoreSnapshot(current); const actual=await _readCurrentSemanticState(); if(!_semanticStateEqual(actual,current)) throw new Error('undo rollback verification failed'); await dbDelete(RESTORE_JOURNAL_KEY); }catch(re){ window.__bagheriRestoreRecoveryBlocked=true;console.error('CRITICAL undo rollback incomplete',re); throw new Error('بازگردانی Undo کامل نشد؛ برنامه را دوباره باز کنید.'); }
      throw e;
    }
  }catch(e){ console.error('undoLastRestore failed',e); return {ok:false, message:'بازگرداندن انجام نشد: '+(e.message||'خطای نامشخص')}; }
}

function backupPayloadFromAutoOrFile(parsed){
  return parsed && typeof parsed === 'object' ? parsed : null;
}

// ---------- بکاپ خودکار ساده (fire-and-forget، هیچ‌وقت نباید جلوی ذخیره‌ی اصلی را بگیرد) ----------
async function getAutoBackupList(){
  const rec = await dbGet(AUTO_BACKUP_LIST_KEY);
  return (rec && rec.value) ? JSON.parse(rec.value) : [];
}

// FIX (Auto Backup Race): autoBackupTick() is fire-and-forget from every
// saveData() call (see js/db.js), with no lock. Two overlapping calls near
// the AUTO_BACKUP_INTERVAL_MS boundary would both read the same
// AUTO_BACKUP_LIST_KEY list, both push their own {key, ts} onto their own
// local copy, and whichever dbPut(AUTO_BACKUP_LIST_KEY, ...) lands last wins
// — silently dropping the other call's metadata entry (its backup blob is
// still written to IDB, just never tracked/shown or subject to retention).
// Serializing invocations through a chained promise makes the read-modify
// -write of the list atomic per tick; retention/restore behavior is
// unchanged, this only prevents two ticks from running their list
// read-modify-write concurrently.
let _autoBackupChain = Promise.resolve();
function autoBackupTick(){
  const run = _autoBackupChain.then(_autoBackupTickImpl, _autoBackupTickImpl);
  _autoBackupChain = run.then(()=>{}, ()=>{});
  return run;
}

async function _autoBackupTickImpl(){
  const list = await getAutoBackupList();
  const last = list.length ? list[list.length-1].ts : 0;
  if(Date.now() - last < AUTO_BACKUP_INTERVAL_MS) return;
  const ts = Date.now();
  const key = AUTO_BACKUP_PREFIX + ts;
  const payload=await fullBackupPayload(true);
  list.push({key,ts});
  const old=list.splice(0,Math.max(0,list.length-AUTO_BACKUP_MAX));
  if(old.some(row=>!/^autoBackup_\d+$/.test(row.key)))throw Error('فهرست نسخه‌ها نامعتبر است');
  await atomicBatch([[key,JSON.stringify(payload)],[AUTO_BACKUP_LIST_KEY,JSON.stringify(list)]],old.map(row=>row.key));
  try{localStorage.removeItem('baqeri_auto_error')}catch{}
}

async function restoreFromAutoBackup(key){
  if(!/^autoBackup_\d+$/.test(key))return {ok:false,message:'شناسه نسخه نامعتبر است'};
  try{
    const snap = await dbGet(key);
    if(!snap || !snap.value) return {ok:false, message:'این نسخه‌ی بکاپ پیدا نشد.'};
    const parsed = JSON.parse(snap.value);
    const blob = new Blob([JSON.stringify(parsed)], {type:'application/json'});
    return await importBackupJSON({ text: async()=>await blob.text() });
  }catch(e){
    console.error(e);
    return {ok:false, message:'بازیابی از بکاپ خودکار ممکن نشد.'};
  }
}

async function exportExcel(){
  if(typeof XLSX === 'undefined'){
    if(!window.__baqeriXlsxPromise){
      window.__baqeriXlsxPromise = new Promise(function(resolve){
        var s = document.createElement('script');
        s.src = './vendor/xlsx.full.min.js';
        s.async = false;
        s.onload = function(){ resolve(typeof XLSX !== 'undefined'); };
        s.onerror = function(){ resolve(false); };
        document.head.appendChild(s);
      });
    }
    if(!await window.__baqeriXlsxPromise){
      window.__baqeriXlsxPromise=null;
      appAlert('کتابخانه اکسل لود نشد؛ برای این خروجی به اینترنت نیاز است');
      return;
    }
  }
  const wb = XLSX.utils.book_new();

  const custRows = data.customers.map(c=>{
    const t = customerTotals(c.id);
    return {
      'نام فروشگاه': c.name, 'صاحب فروشگاه': c.ownerName||'', 'شماره تماس': c.phone||'',
      'منطقه': c.region||'', 'مسیر': c.route||'',
      'جمع فاکتورها': t.invTotal, 'مانده حساب': t.balance,
    };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(custRows.length?custRows:[{'نام فروشگاه':''}]), 'مشتریان');

  const invRows = [];
  data.invoices.forEach(i=>{
    const cust = data.customers.find(c=>c.id===i.customerId);
    i.items.forEach(it=>{
      invRows.push({
        'شماره فاکتور': i.number||'', 'تاریخ': i.date, 'مشتری': cust?cust.name:'',
        'کالا': it.name, 'تعداد': it.qty, 'قیمت واحد': it.price, 'جمع': it.qty*it.price - (it.discount||0),
      });
    });
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows.length?invRows:[{'شماره فاکتور':''}]), 'فاکتورها');

  const prodRows = data.products.map(p=>({
    'نام کالا': p.name, 'دسته‌بندی': p.category||'', 'قیمت خرید (FIFO)': Math.round(productFifoUnitCost(p.id)),
    'قیمت خرید (مبنای پیش‌فرض)': p.buy,
    'قیمت عمده': p.wholesale, 'قیمت مصرف‌کننده': p.retail, 'موجودی': p.stockQty,
    'ارزش ریالی موجودی (FIFO)': Math.round(productInventoryValue(p.id)),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(prodRows.length?prodRows:[{'نام کالا':''}]), 'کالاها');

  const supRows = data.suppliers.map(s=>{
    const t = supplierTotals(s.id);
    return { 'تامین‌کننده': s.name, 'جمع خرید': t.purchaseTotal, 'جمع پرداخت': t.payTotal, 'بدهی': t.balance };
  });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(supRows.length?supRows:[{'تامین‌کننده':''}]), 'تامین‌کننده‌ها');

  const wbArray = XLSX.write(wb, {bookType:'xlsx', type:'array'});
  const blob = new Blob([wbArray], {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  return downloadFile(`baqeri-report-${todayISO()}.xlsx`, blob).then(ok=>{
    if(ok!==false)showToast('فایل اکسل آماده شد');
  });
}


// Emergency file intentionally has no CRM import envelope. Never restore it as a normal backup.
async function exportRescueArchive(){
  try{
    if(!await appConfirm('آرشیو خام حاوی داده شخصی و بدون رمز است. فقط در محل امن نگه دارید.','دریافت','لغو'))return;
    const records={};
    for(const k of [RECORD_KEY,'archive_before_v190',PRERESTORE_KEY,RESTORE_JOURNAL_KEY,AUTO_BACKUP_LIST_KEY]){
      const r=await dbGet(k);if(r)records[k]=r.value;
    }
    const list=JSON.parse(records[AUTO_BACKUP_LIST_KEY]||'[]');
    for(const r of list)if(/^autoBackup_\d+$/.test(r.key))records[r.key]=(await dbGet(r.key))?.value;
    if(!Object.keys(records).length)throw Error('هیچ رکوردی پیدا نشد');
    await downloadFile('bagheri-rescue-'+todayISO()+'.json',JSON.stringify({rescueOnly:true,records}),'application/json');
  }catch(e){appAlert(e.message)}
}
