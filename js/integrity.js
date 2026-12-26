/* Financial boundaries. Never adjust a posted amount to reconcile an import. */
const crmNumeric = v => (typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v));
const crmEqual = (a,b) => Math.abs(a-b)<=Math.max(1e-8,8*Number.EPSILON*Math.max(Math.abs(a),Math.abs(b)));
function inspectLedger(d){
  const issues=[],warn=[], sales=new Map(), returned=new Map(), paid=new Map(), purchases=new Map();
  const fail=(kind,id)=>issues.push(kind+' ['+String(id??'؟')+']');
  const positive=v=>crmNumeric(v)&&Number(v)>=0;
  const pair=(a,b)=>JSON.stringify([a,b]);
  const checkDate=(v,id)=>{if(v!=null&&v!==''&&!_isIsoDateOnly(v))fail('تاریخ نامعتبر',id)};
  const layers=new Map((d.inventoryLayers||[]).map(l=>[l.id,l]));
  for(const c of [...d.customers,...d.suppliers]){
    if(c.openingBalance!=null&&!crmNumeric(c.openingBalance))fail('مانده اولیه',c.id);
  }
  for(const p of d.products){
    for(const k of ['stockQty','buy','sell','retail','wholesale','packageWeight','minStock'])
      if(p[k]!=null&&p[k]!==''&&!crmNumeric(p[k]))fail('مقدار کالا '+k,p.id);
  }
  for(const s of d.suppliers)for(const p of s.purchases||[]){
    purchases.set(p.id,p);
    if(!positive(p.amount))fail('مبلغ خرید',p.id);
  }
  for(const l of layers.values()){
    if((l.source||'purchase')!=='purchase')continue;
    const p=purchases.get(l.purchaseId);
    if(!p||!(p.productId===l.productId||(p.items||[]).some(it=>it.productId===l.productId&&(!l.itemId||l.itemId===it.id))))fail('ارتباط لایه با خرید',l.id);
  }
  for(const inv of d.invoices){
    const id=inv.id;
    checkDate(inv.date,id);checkDate(inv.dueDate,id);
    if(!inv.items?.length||!positive(inv.total))fail('مبلغ یا اقلام فاکتور',id);
    for(const k of ['cashPaid','transferPaid','cardPaid','checkPaid','discount'])if(inv[k]!=null&&!positive(inv[k]))fail('مبلغ '+k,id);
    let sum=0;
    for(const t of inv.items||[]){
      if(!positive(t.qty)||+t.qty===0||!positive(t.price))fail('مقدار یا قیمت فروش',id);
      if(t.buyPrice!=null&&!positive(t.buyPrice))fail('بهای خرید',id);
      const key=pair(id,t.productId);
      sales.set(key,(sales.get(key)||0)+Number(t.qty));
      sum+=Number(t.qty)*Number(t.price)-Number(t.discount||0);
      if(t.costAllocations?.length){
        let qty=0,cost=0;
        for(const a of t.costAllocations){
          if(!positive(a.qty)||!positive(a.unitCost)||!positive(a.cost)||!crmEqual(+a.cost,a.qty*a.unitCost))fail('تخصیص هزینه',id);
          const layer=layers.get(a.layerId);
          if(layer&&layer.productId!==t.productId)fail('کالای لایه هزینه',id);
          if(a.layerId&&!layer)warn.push('لایه تاریخی در دسترس نیست '+id);
          qty+=Number(a.qty);cost+=Number(a.cost);
        }
        if(!crmEqual(qty,+t.qty)||(t.cogs!=null&&!crmEqual(cost,+t.cogs)))fail('جمع بهای تمام‌شده',id);
      }
      if(t.buyPrice==null&&t.cogs==null&&!t.costAllocations?.length)warn.push('بهای تاریخی نامعلوم '+id);
    }
    const off=Number(inv.discount||0);
    if(!crmEqual(+inv.total,sum-(inv.discountType==='percent'?sum*off/100:off)))fail('مغایرت جمع فاکتور',id);
  }
  for(const ch of d.checks){
    if(!['pending','cleared','bounced'].includes(ch.status))fail('وضعیت چک نامشخص',ch.id);
    checkDate(ch.dueDate,ch.id);checkDate(ch.issueDate,ch.id);
  }
  function link(row,method){
    if(!positive(row.amount))fail('مبلغ دریافت',row.id);
    checkDate(row.date,row.id);
    if(row.invoiceId==null)return;
    const key=pair(row.invoiceId,method);
    paid.set(key,(paid.get(key)||0)+Number(row.amount));
  }
  for(const ch of d.checks)link(ch,ch.status==='bounced'?'bounced':'check');
  for(const p of d.payments){
    link(p,p.method);
    for(const ri of p.returnItems||[]){
      if(!positive(ri.qty)||+ri.qty===0||ri.unitCost!=null&&!positive(ri.unitCost))fail('مقدار برگشتی',p.id);
      if(p.invoiceId==null)continue;
      const key=pair(p.invoiceId,ri.productId);
      const n=(returned.get(key)||0)+Number(ri.qty);returned.set(key,n);
      if(!sales.has(key)||n>sales.get(key)+1e-9)fail('برگشت بیش از فروش',p.id);
    }
  }
  for(const inv of d.invoices)for(const method of ['cash','card','transfer','check']){
    const v=inv[method+'Paid'],total=paid.get(pair(inv.id,method));
    const bounced=method==='check'?paid.get(pair(inv.id,'bounced'))||0:0;
    if(v==null)continue;
    if(total==null&&!bounced){if(+v>0)warn.push('سند دریافت مستقل موجود نیست '+inv.id);continue}
    if(!crmEqual(+v,total||0)&&!crmEqual(+v,(total||0)+bounced))fail('مغایرت پرداخت '+method,inv.id);
  }
  return {issues,warn};
}
function ledgerProof(d){
  const rows=(arr,key)=>arr.map(r=>[r.id,r.customerId??null,Number(r[key])]);
  return {sales:rows(d.invoices,'total'),receipts:rows(d.payments,'amount'),
    checks:d.checks.map(r=>[r.id,r.customerId,r.status,+r.amount]),
    customers:d.customers.map(c=>[c.id,c.openingBalance==null?null:+c.openingBalance]),
    stock:d.products.map(p=>[p.id,p.stockQty==null?null:+p.stockQty]),
    suppliers:d.suppliers.map(s=>[s.id,rows(s.purchases||[],'amount'),rows(s.payments||[],'amount'),
      (s.purchases||[]).map(p=>rows(p.returns||[],'amount'))])};
}
function assertLedgerSame(before,after){
  if(JSON.stringify(ledgerProof(before))!==JSON.stringify(ledgerProof(after)))throw Error('مغایرت رکورد مالی پس از تبدیل. بازیابی متوقف شد.');
}
function rejectUnsafeKeys(k,v){
  if(['__proto__','prototype','constructor'].includes(k))throw Error('کلید نامعتبر در فایل');
  return v;
}

// Password is only used in memory. The JSON file holds authenticated ciphertext.
function backupBase64(bytes){
  let s='';
  for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(s);
}
function backupBytes(s){return Uint8Array.from(atob(s),x=>x.charCodeAt(0))}
async function fileKey(secret,salt){
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function sealBackup(payload,secret){
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
  const result=await crypto.subtle.encrypt({name:'AES-GCM',iv},await fileKey(secret,salt),new TextEncoder().encode(JSON.stringify(payload)));
  return {bagheriEncrypted:1,salt:backupBase64(salt),iv:backupBase64(iv),body:backupBase64(new Uint8Array(result))};
}
async function unsealBackup(box,secret){
  if(box.bagheriEncrypted!==1)throw Error('نسخه رمزگذاری نامعتبر است');
  try{
    const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:backupBytes(box.iv)},await fileKey(secret,backupBytes(box.salt)),backupBytes(box.body));
    return JSON.parse(new TextDecoder().decode(clear),rejectUnsafeKeys);
  }catch{throw Error('رمز فایل درست نیست یا فایل آسیب دیده است.')}
}
async function exportSealedBackup(){
  const pass=await askText('یک رمز مستقل حداقل ۱۲ کاراکتری وارد کنید. بدون آن بازیابی ممکن نیست.',{secret:true});
  if(pass==null)return;
  if(pass.length<12)throw Error('رمز باید حداقل ۱۲ کاراکتر باشد.');
  const repeat=await askText('رمز فایل را تکرار کنید',{secret:true});
  if(pass!==repeat)throw Error('رمزها یکسان نیستند.');
  const payload=await fullBackupPayload();
  const box=await sealBackup(payload,pass);
  if(await downloadFile('baqeri-locked-'+todayISO()+'.json',JSON.stringify(box),'application/json')!==false){
    localStorage.setItem('baqeri_export_attempt',payload.exportedAt);
    showToast('فایل رمزدار ارسال شد. ذخیره در Files را بررسی کنید.');
  }
}
async function readBackupFile(file){
  let d=JSON.parse(await file.text(),rejectUnsafeKeys);
  if(d?.bagheriEncrypted){
    const secret=await askText('رمز فایل پشتیبان را وارد کنید',{secret:true});
    if(!secret)throw Error('بازیابی لغو شد');
    d=await unsealBackup(d,secret);
  }
  if(!validateBackupShape(d))throw Error(validateBackupShape.lastError||'ساختار، تاریخ یا ارتباط رکوردها نامعتبر است.');
  const next=normalizeData(_deepClone(d));
  assertLedgerSame(d,next);
  const a=backupInventory(d),notes=migrationNotes(next);
  const missing=['prospectScout','intelligence','watchLifecycle','gameLedger'].filter(k=>d[k]==null);
  const lines=[
    'نسخه داده '+(d.schemaVersion||1)+' · '+d.customers.length+' مشتری · '+d.invoices.length+' فاکتور',
    'جمع فروش '+toman(a.sales)+' · دریافت‌ها '+toman(a.paid)+' · چک‌ها '+toman(a.checks)+' تومان',
    'موجودی نیازمند تطبیق '+notes.unknown.length+' کالا · بهای نامعلوم '+notes.costs.length+' فاکتور',
    missing.length?'بخش‌های غایب حفظ می‌شوند ('+missing.join('، ')+')':'',
    ...(validateBackupShape.warnings||[]).slice(0,3)
  ];
  return {d,summary:lines.filter(Boolean).join('\n')};
}
