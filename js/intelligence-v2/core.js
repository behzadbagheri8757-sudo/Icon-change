/* BAGHERI Intelligence V2 — isolated shadow core
 * No writes to CRM, legacy stores, Watch lifecycle, or financial data.
 * Vanilla JS / deterministic transformations only.
 */
(function (global) {
  'use strict';

  var FINANCIAL_IMMEDIATE = Object.freeze({ CHECK_BOUNCED: true, PAYMENT_OVERDUE: true });
  var SALES_CATEGORIES = Object.freeze({
    PURCHASE_DECLINE_SEVERE: true, PURCHASE_DECLINE_MILD: true,
    BEHIND_PATTERN: true, CONSECUTIVE_NO_ORDER: true,
    BASKET_SHRINK: true, KEY_PRODUCT_LOST: true,
    SKU_DELAY: true, SKU_FREQUENCY_DROP: true,
    SKU_QUANTITY_DROP: true, COMBINED_SKU_DETERIORATION: true,
    PURCHASE_DECLINE_WATCH: true, BEHIND_PATTERN_WATCH: true, MULTI_SKU_DECLINE: true, LINE_DROP: true, LINE_DROP_WATCH: true,
    BASKET_SHRINK_WATCH: true, KEY_PRODUCT_LOST_WATCH: true,
    SKU_FREQUENCY_DROP_WATCH: true, COMBINED_SKU_WATCH: true,
    LINE_DROP_WATCH: true, SKU_DELAY_WATCH: true,
    SKU_QUANTITY_DROP_WATCH: true
  });
  var ISSUE_FAMILY = Object.freeze({
    SKU_DELAY: 'SKU_DETERIORATION', SKU_FREQUENCY_DROP: 'SKU_DETERIORATION',
    SKU_QUANTITY_DROP: 'SKU_DETERIORATION', COMBINED_SKU_DETERIORATION: 'SKU_DETERIORATION',
    SKU_DELAY_WATCH: 'SKU_DETERIORATION', SKU_FREQUENCY_DROP_WATCH: 'SKU_DETERIORATION',
    SKU_QUANTITY_DROP_WATCH: 'SKU_DETERIORATION', COMBINED_SKU_WATCH: 'SKU_DETERIORATION',
    PURCHASE_DECLINE_SEVERE: 'PURCHASE_DECLINE', PURCHASE_DECLINE_MILD: 'PURCHASE_DECLINE', PURCHASE_DECLINE_WATCH: 'PURCHASE_DECLINE',
    BEHIND_PATTERN_WATCH: 'BEHIND_PATTERN', BASKET_SHRINK_WATCH: 'BASKET_SHRINK', KEY_PRODUCT_LOST_WATCH: 'KEY_PRODUCT_LOST',
    LINE_DROP_WATCH: 'LINE_DROP'
  });
  var SUPPRESS_DECISIONS = Object.freeze({ still_stock: true, no_need: true, not_wanted: true, dismiss: true, unavailable: true });
  var DECISION_DAYS = Object.freeze({ still_stock: 7, no_need: 14, not_wanted: 14, follow_up_later: 5, price: 5, competitor: 7, quality: 7, other: 7, dismiss: 7, unavailable: 7, visit_reviewed: 7 });

  function clone(value) {
    if (value == null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(clone);
    var out = {};
    Object.keys(value).forEach(function (k) { out[k] = clone(value[k]); });
    return out;
  }
  function num(v) { var n = Number(v); return Number.isFinite(n) ? n : 0; }
  function dateMs(v) { var n = Date.parse(v); return Number.isFinite(n) ? n : null; }
  function categoryOf(row) { return String(row && (row.category || row.code || row.type) || 'UNKNOWN').toUpperCase(); }
  function customerOf(row) { return String(row && (row.customerId || row.cid) || ''); }
  function productKey(row) {
    var e = row && row.evidence || {};
    var group = row && (row.analysisGroupId || row.productGroupId || row.familyId) || e.analysisGroupId || e.productGroupId || e.familyId;
    if (group != null && group !== '') return 'family:' + String(group);
    var pid = row && (row.productId || row.skuId) || e.productId || e.skuId;
    return pid != null && pid !== '' ? 'product:' + String(pid) : 'account';
  }
  function stableKey(row) {
    var category = categoryOf(row);
    return [customerOf(row), ISSUE_FAMILY[category] || category, productKey(row)].join('|');
  }
  function isFinancial(row) {
    var c = categoryOf(row);
    return !!FINANCIAL_IMMEDIATE[c] || row && (row.type === 'financial' || row.source === 'data.checks');
  }
  function validHistory(ctx) {
    var rows = ctx && Array.isArray(ctx.invoices) ? ctx.invoices : [];
    return rows.filter(function (x) { return x && (x.customerId == null || String(x.customerId) === String(ctx.customerId)); }).length;
  }

  function median(values) {
    if (!values.length) return null;
    var a = values.slice().sort(function (x,y) { return x-y; }), m = Math.floor(a.length/2);
    return a.length % 2 ? a[m] : (a[m-1]+a[m])/2;
  }
  function dayMs(v) { var d = Date.parse(String(v || '').slice(0,10) + 'T00:00:00Z'); return Number.isFinite(d) ? d : null; }
  function familyIds(ctx, row, pid) {
    var products = ctx.products || [], p = products.find(function(x){return x && x.id===pid;});
    var gid = row.analysisGroupId || (p && p.analysisGroupId) || row.familyId || null;
    if (gid) {
      var members = products.filter(function(x){return x && x.id && x.analysisGroupId===gid;}).map(function(x){return x.id;});
      if (members.length) return { id:String(gid), ids:members };
    }
    return { id:pid ? String(pid) : 'account', ids:pid ? [pid] : [] };
  }
  function purchaseInfo(ctx, row, pid) {
    var fam = familyIds(ctx,row,pid), invoices = ctx.invoices || [], ps=[];
    invoices.forEach(function(inv){
      var items=(inv.items||[]).filter(function(it){return it && fam.ids.indexOf(it.productId)>=0 && Number(it.qty)>0;});
      if (!items.length) return;
      ps.push({date:inv.date,qty:items.reduce(function(a,it){return a+num(it.qty);},0),value:items.reduce(function(a,it){return a+num(it.qty)*num(it.price);},0)});
    });
    ps.sort(function(a,b){return String(a.date).localeCompare(String(b.date));});
    var today=dayMs(ctx.today), last=ps.length?dayMs(ps[ps.length-1].date):null;
    var since=last==null||today==null?null:(today-last)/86400000;
    var q=ps.map(function(x){return x.qty;}).sort(function(a,b){return a-b;}), medQty=q.length?q[Math.floor(q.length/2)]:0;
    var typical=ps.filter(function(x){return !(medQty>0 && x.qty>2.5*medQty);});
    var gaps=[]; for(var i=1;i<typical.length;i++){var a=dayMs(typical[i].date),b=dayMs(typical[i-1].date);if(a!=null&&b!=null)gaps.push((a-b)/86400000);}
    var realGaps=[]; for(var j=1;j<ps.length;j++){var x=dayMs(ps[j].date),y=dayMs(ps[j-1].date);if(x!=null&&y!=null)realGaps.push((x-y)/86400000);}
    var mean=gaps.length?gaps.reduce(function(a,b){return a+b;},0)/gaps.length:0;
    var sd=gaps.length?Math.sqrt(gaps.reduce(function(a,b){return a+Math.pow(b-mean,2);},0)/gaps.length):0;
    return {family:fam,ps:ps,count:ps.length,median:median(gaps),sinceLast:since,lastGap:realGaps.length?realGaps[realGaps.length-1]:null,medQty:medQty,gaps:gaps,cv:mean?sd/mean:99};
  }
  function familyShare(ctx, ids) {
    var now=dayMs(ctx.today), fam=0,all=0;
    (ctx.invoices||[]).forEach(function(inv){var dt=dayMs(inv.date),age=now==null||dt==null?Infinity:(now-dt)/86400000;if(age<0||age>180)return;
      (inv.items||[]).forEach(function(it){if(!it||!(Number(it.qty)>0))return;var v=num(it.qty)*num(it.price);all+=v;if(ids.indexOf(it.productId)>=0)fam+=v;});
    }); return all>0?fam/all:0;
  }
  // Classify account-level basket shrink without changing its canonical key/category.
  // Classification is emitted only when the two equal 60-day windows contain usable evidence.
  function basketShrinkClassification(ctx) {
    var now=dayMs(ctx.today), products=ctx.products||[], catalog=Object.create(null), prev=Object.create(null), cur=Object.create(null), pv=0,cv=0;
    products.forEach(function(p){if(!p||!p.id)return;catalog[p.id]=p.analysisGroupId?'family:'+p.analysisGroupId:'product:'+p.id;});
    (ctx.invoices||[]).forEach(function(inv){var dt=dayMs(inv.date);if(now==null||dt==null)return;var age=(now-dt)/86400000;if(age<0||age>=120)return;
      (inv.items||[]).forEach(function(it){if(!it||!(Number(it.qty)>0))return;var key=catalog[it.productId]||'product:'+it.productId,v=num(it.qty)*num(it.price);if(age<60){cur[key]=(cur[key]||0)+v;cv+=v;}else{prev[key]=(prev[key]||0)+v;pv+=v;}});
    });
    var pkeys=Object.keys(prev),ckeys=Object.keys(cur);if(!pkeys.length||!ckeys.length||!(pv>0))return {type:'UNCLASSIFIED_INSUFFICIENT_EVIDENCE',confidence:'low',windowDays:60,previousFamilyCount:pkeys.length,currentFamilyCount:ckeys.length,previousValue:pv,currentValue:cv};
    var lost=pkeys.filter(function(k){return !Object.prototype.hasOwnProperty.call(cur,k);}),added=ckeys.filter(function(k){return !Object.prototype.hasOwnProperty.call(prev,k);});
    var valueRatio=cv/pv, countDelta=ckeys.length-pkeys.length, type='UNCLASSIFIED_MIXED_PATTERN';
    if(countDelta<0 && valueRatio<=1.05) type='DIVERSITY_DECLINE';
    else if(lost.length&&added.length&&Math.abs(countDelta)<=1&&valueRatio>=0.70&&valueRatio<=1.30) type='FAMILY_REPLACEMENT';
    else if(valueRatio>1.05&&countDelta>=0) type='CROSS_FAMILY_GROWTH';
    return {type:type,confidence:type==='UNCLASSIFIED_MIXED_PATTERN'?'low':'medium',windowDays:60,previousFamilyCount:pkeys.length,currentFamilyCount:ckeys.length,lostFamilies:lost,addedFamilies:added,previousValue:pv,currentValue:cv,valueChangeRatio:+(valueRatio-1).toFixed(3)};
  }
  function realChange(pi, ctx, kind) {
    var W=Math.min(60,Math.max(14,Math.round(2*(pi.median||0)))); if(!W)return {ok:false,W:0};
    var low=(pi.median||0)>=21,absMin=kind==='qty'?2*(pi.medQty||1):(low?1:2),today=dayMs(ctx.today);
    function measure(k){var cur=[],prev=[];pi.ps.forEach(function(p){var t=dayMs(p.date);if(t==null||today==null)return;var age=(today-t)/86400000;if(age>=k*W&&age<(k+1)*W)cur.push(p);else if(age>=(k+1)*W&&age<(k+2)*W)prev.push(p);});
      var v=function(a){return kind==='qty'?a.reduce(function(s,p){return s+p.qty;},0):a.length;},c=v(cur),pv=v(prev),dec=pv-c;return {c:c,pv:pv,dec:dec,rel:pv>0?dec/pv:0};}
    var w0=measure(0),w1=measure(1),pass=function(w){return w.dec>=absMin&&w.rel>=0.30;};
    return {ok:pass(w0),confirmed:pass(w0)&&pass(w1),W:W,w0:w0,w1:w1};
  }
  function valueDrop(pi,ctx){var W=Math.min(60,Math.max(14,Math.round(pi.median||0)));if(!W)return false;var now=dayMs(ctx.today),cur=[],prev=[];
    pi.ps.forEach(function(p){var t=dayMs(p.date);if(t==null||now==null)return;var age=(now-t)/86400000;if(age<W&&age>=0)cur.push(p);else if(age<2*W&&age>=W)prev.push(p);});
    if(!cur.length||!prev.length)return false;var vc=cur.reduce(function(a,p){return a+p.value;},0),vp=prev.reduce(function(a,p){return a+p.value;},0);return vp>0&&cur.length>=prev.length&&(1-vc/vp)>=0.30;
  }
  var PRODUCT_PRIORITY={KEY_PRODUCT_LOST:0,KEY_PRODUCT_LOST_WATCH:0,COMBINED_SKU_DETERIORATION:1,COMBINED_SKU_WATCH:1,SKU_DELAY:2,SKU_DELAY_WATCH:2,SKU_FREQUENCY_DROP:3,SKU_FREQUENCY_DROP_WATCH:3,SKU_QUANTITY_DROP:4,SKU_QUANTITY_DROP_WATCH:4,LINE_DROP:5,LINE_DROP_WATCH:5,MULTI_SKU_DECLINE:6};
  var PRODUCT_CATS={KEY_PRODUCT_LOST:1,KEY_PRODUCT_LOST_WATCH:1,COMBINED_SKU_DETERIORATION:1,COMBINED_SKU_WATCH:1,SKU_DELAY:1,SKU_DELAY_WATCH:1,SKU_FREQUENCY_DROP:1,SKU_FREQUENCY_DROP_WATCH:1,SKU_QUANTITY_DROP:1,SKU_QUANTITY_DROP_WATCH:1,LINE_DROP:1,LINE_DROP_WATCH:1,MULTI_SKU_DECLINE:1};
  var STOP_CATS={KEY_PRODUCT_LOST:1,KEY_PRODUCT_LOST_WATCH:1,LINE_DROP:1,LINE_DROP_WATCH:1};
  var CHANGE_CATS={SKU_FREQUENCY_DROP:1,SKU_FREQUENCY_DROP_WATCH:1,SKU_QUANTITY_DROP:1,SKU_QUANTITY_DROP_WATCH:1,COMBINED_SKU_DETERIORATION:1,COMBINED_SKU_WATCH:1,MULTI_SKU_DECLINE:1};
  var LINE_CATS={LINE_DROP:1,LINE_DROP_WATCH:1};
  var VOLUME_CATS={PURCHASE_DECLINE_SEVERE:1,PURCHASE_DECLINE_MILD:1,BASKET_SHRINK:1,BASKET_SHRINK_WATCH:1,BEHIND_PATTERN:1,BEHIND_PATTERN_WATCH:1};
  var VISIT_CATS={VISIT_CONVERSION_LOW:1,CONSECUTIVE_NO_ORDER:1};
  var POLICY_EXCEPTIONS=[{customer:'خشکبار یوکا',product:'چیتی خمین',reviewAt:'2027-01-06'},{customer:'چلک مارکت',product:'عدس روس',reviewAt:'2027-01-06'}];
  function policyTargets(row,ctx){
    var out=[],ev=row.evidence||{};
    function add(pid){if(pid==null||pid===''||pid==='multi'||out.some(function(x){return x.productId===pid;}))return;out.push({productId:pid});}
    add(row.productId);
    ['affectedProducts','hardLost','products','items'].forEach(function(k){if(Array.isArray(ev[k]))ev[k].forEach(function(x){add(x&& (x.productId||x.id));});});
    if(categoryOf(row)!=='KEY_PRODUCT_LOST' && Array.isArray(ev.retainedLost))ev.retainedLost.forEach(function(x){add(x&& (x.productId||x.id));});
    if(!out.length&&row.reason){var products=(ctx.products||[]).slice().sort(function(a,b){return String(b.name||'').length-String(a.name||'').length;});products.forEach(function(p){if(p&&p.name&&String(row.reason).indexOf(p.name)>=0)add(p.id);});}
    return out;
  }
  function policyManaged(row){return row && (row.legacyKind==='watch' || (row.type==='risk' && row.status==='active'));}
  function applyEmbeddedPolicy(rows,ctx){
    var rejected=[],work=rows.slice(),today=ctx.today||new Date(ctx.nowMs||Date.now()).toISOString().slice(0,10),customerName=ctx.customerName||'';
    if(customerName==='متفرقه')return {rows:work.filter(function(r){return !policyManaged(r)||isFinancial(r);}),rejected:work.filter(policyManaged).map(function(r){return {row:r,reason:'non_customer_placeholder'};})};
    var invoiceCount=validHistory(ctx),pause=false,returned=false,volumeSeen=false,pauseEmitted=false,out=[];
    // Customer-level pause / returned-from-pause gate (R1/C4b predecessor behavior).
    var inv=(ctx.invoices||[]).slice().sort(function(a,b){return String(a.date).localeCompare(String(b.date));});
    if(inv.length>=3){var dts=inv.map(function(i){return i.date;}),g=[];for(var z=1;z<dts.length;z++){var x=dayMs(dts[z]),y=dayMs(dts[z-1]);if(x!=null&&y!=null)g.push((x-y)/86400000);}var lastGap=g.length?g[g.length-1]:null,age=dayMs(today)-dayMs(dts[dts.length-1]);var recent=dts.filter(function(d){return (dayMs(today)-dayMs(d))/86400000<=180;});var rg=[];for(var q=1;q<recent.length;q++)rg.push((dayMs(recent[q])-dayMs(recent[q-1]))/86400000);var m=rg.length?rg.reduce(function(a,b){return a+b;},0)/rg.length:0,sd=rg.length?Math.sqrt(rg.reduce(function(a,b){return a+Math.pow(b-m,2);},0)/rg.length):0,cv=m?sd/m:99;
      if(age/86400000>21&&recent.length>=4&&cv<=0.5)pause=true;
      var before=dts.slice(0,-1).filter(function(d){return (dayMs(today)-dayMs(d))/86400000<=180;}),bg=[];for(var bi=1;bi<before.length;bi++)bg.push((dayMs(before[bi])-dayMs(before[bi-1]))/86400000);var bm=bg.length?bg.reduce(function(a,b){return a+b;},0)/bg.length:0,bsd=bg.length?Math.sqrt(bg.reduce(function(a,b){return a+Math.pow(b-bm,2);},0)/bg.length):0,bcv=bm?bsd/bm:99;
      if(lastGap>=21&&age/86400000<=7&&before.length>=4&&bcv<=0.5)returned=true;
    }
    work.forEach(function(row){
      if(!policyManaged(row)||isFinancial(row)){out.push(row);return;}
      var cat=categoryOf(row);
      if(invoiceCount<4){rejected.push({row:row,reason:'insufficient_sales_history'});return;}
      if(PRODUCT_CATS[cat]){
        var targets=policyTargets(row,ctx); if(!targets.length){rejected.push({row:row,reason:'product_identity_unresolved'});return;}
        var keptTargets=[],advisory=null;
        targets.forEach(function(t){var pi=purchaseInfo(ctx,row,t.productId),exception=POLICY_EXCEPTIONS.some(function(e){return e.customer===customerName&&(ctx.products||[]).some(function(p){return p.id===t.productId&&p.name===e.product;});});
          if(!pi.count){return;}
          if(STOP_CATS[cat]){var ok3=pi.count>=3,ok2=pi.count===2&&pi.lastGap!=null&&pi.lastGap>=14&&pi.sinceLast>1.5*pi.lastGap;if(!ok3&&!ok2)return;if(!ok3)advisory=advisory||'LOW_FREQ_CHECK';}
          else if(pi.count<3)return;
          if(pi.sinceLast!=null&&pi.sinceLast<=7)return;
          if(!exception&&familyShare(ctx,pi.family.ids)<0.03)return;
          if(LINE_CATS[cat]&&(pi.median==null||!(pi.sinceLast>1.5*pi.median)))return;
          if(CHANGE_CATS[cat]){
            if(exception){advisory=advisory||'EXCEPTION_CHECK';}
            else {var f=realChange(pi,ctx,'freq'),q=realChange(pi,ctx,'qty'),isQty=/QUANTITY/.test(cat),isFreq=/FREQUENCY/.test(cat),coreOk=cat.indexOf('COMBINED')===0||cat==='MULTI_SKU_DECLINE'?(f.ok||q.ok):(isQty?q.ok:isFreq?f.ok:false);
              if(!coreOk){var stop=pi.cv<=0.5&&pi.gaps.length>=3&&pi.sinceLast>1.5*pi.median;if(stop)advisory=advisory||'STOP_CHECK';else if(valueDrop(pi,ctx))advisory=advisory||'VALUE_CHECK';else return;}
            }
          }
          // Early-cycle product alerts remain visible but are downgraded to observation.
          // A separate decline signal is retained as an annotation, never as an automatic promotion.
          if(pi.median>0 && pi.sinceLast!=null && pi.sinceLast/pi.median<1) {
            var freqEvidence=realChange(pi,ctx,'freq'),qtyEvidence=realChange(pi,ctx,'qty'),valueEvidence=valueDrop(pi,ctx);
            row._v2TemporalReview = row._v2TemporalReview || [];
            row._v2TemporalReview.push({productId:t.productId,daysSinceLast:+pi.sinceLast.toFixed(1),medianCycleDays:+pi.median.toFixed(1),cycleRatio:+(pi.sinceLast/pi.median).toFixed(3),classification:(freqEvidence.ok||qtyEvidence.ok||valueEvidence)?'OBSERVATION_WITH_DECLINE':'OBSERVATION',declineEvidence:{frequency:!!freqEvidence.ok,quantity:!!qtyEvidence.ok,value:!!valueEvidence}});
          }
          keptTargets.push(t);
        });
        if(!keptTargets.length){rejected.push({row:row,reason:'product_policy_gates'});return;}
        var ranked=keptTargets;
        var copy=clone(row);copy.policyProducts=ranked.map(function(t){return t.productId;});if(advisory)copy.policyAdvisory=advisory;
        if(copy._v2TemporalReview&&copy._v2TemporalReview.length){
          var allEarly=copy._v2TemporalReview.length===ranked.length&&copy._v2TemporalReview.every(function(x){return x.classification==='OBSERVATION'||x.classification==='OBSERVATION_WITH_DECLINE';});
          if(allEarly){copy.policyAdvisory=copy._v2TemporalReview.some(function(x){return x.classification==='OBSERVATION_WITH_DECLINE';})?'EARLY_TIMING_OBSERVATION_WITH_DECLINE':'EARLY_TIMING_OBSERVATION';copy.sellerActionLevel='observation';copy.severity='low';}
        }
        delete copy._v2TemporalReview; out.push(copy);return;
      }
      if(VOLUME_CATS[cat]||VISIT_CATS[cat]){
        if(pause||returned){if(!pauseEmitted){pauseEmitted=true;var cp=clone(row);cp.policyAdvisory='PAUSE_CHECK';if(cat==='BASKET_SHRINK'||cat==='BASKET_SHRINK_WATCH')cp.basketShrinkAnalysis=basketShrinkClassification(ctx);out.push(cp);}else rejected.push({row:row,reason:'pause_consolidated'});return;}
        if(VOLUME_CATS[cat]){if(volumeSeen){rejected.push({row:row,reason:'account_volume_consolidated'});return;}volumeSeen=true;}
        if(cat==='BASKET_SHRINK'||cat==='BASKET_SHRINK_WATCH') { var basketCopy=clone(row);basketCopy.basketShrinkAnalysis=basketShrinkClassification(ctx);out.push(basketCopy);return; }
      }
      out.push(row);
    });
    // Product priority must not depend on detector enumeration order. Keep the strongest
    // issue for each analysis family and preserve the unaffected products of multi-product rows.
    var nonProducts=out.filter(function(row){return !PRODUCT_CATS[categoryOf(row)]||!row.policyProducts;});
    var productRows=out.filter(function(row){return PRODUCT_CATS[categoryOf(row)]&&row.policyProducts;});
    productRows.sort(function(a,b){return PRODUCT_PRIORITY[categoryOf(a)]-PRODUCT_PRIORITY[categoryOf(b)];});
    var owners=Object.create(null),keptProducts=[];
    productRows.forEach(function(row){
      var kept=[],pruned=[];
      row.policyProducts.forEach(function(pid){var k=familyIds(ctx,row,pid).id;if(owners[k])pruned.push(pid);else{owners[k]=true;kept.push(pid);}});
      if(kept.length){var copy=clone(row);copy.policyProducts=kept;if(pruned.length)copy.policyPrunedProducts=pruned;keptProducts.push(copy);}
      else rejected.push({row:row,reason:'duplicate_product_issue'});
    });
    return {rows:nonProducts.concat(keptProducts),rejected:rejected};
  }

  // Embedded decision policy: no dependency on legacy alert_policy.js.
  // Financial alerts bypass every sales-history, dedupe and suppression rule.
  function policy(candidates, ctx, sellerDecisions) {
    var out = [], seen = Object.create(null), decisions = sellerDecisions || [];
    var historyCount = validHistory(ctx);
    var embedded = applyEmbeddedPolicy(candidates.filter(function(x){return x && x.status !== 'dismissed' && x.status !== 'inactive' && x.status !== 'pending';}).map(clone), ctx);
    embedded.rows.forEach(function (source) {
      if (!source || source.status === 'dismissed' || source.status === 'inactive' || source.status === 'pending') return;
      var row = clone(source), cat = categoryOf(row), financial = isFinancial(row);
      if (!financial && policyManaged(row) && SALES_CATEGORIES[cat] && historyCount < 4) return;
      var key = stableKey(row);
      if (!financial && seen[key]) return;
      if (!financial) {
        var matching = decisions.filter(function (d) {
          return d && String(d.customerId || '') === customerOf(row) &&
            (!d.productKey || d.productKey === productKey(row)) &&
            (!d.expiresAt || (dateMs(d.expiresAt) || 0) > (ctx.nowMs || Date.now()));
        }).sort(function (a, b) { return (dateMs(b.createdAt) || 0) - (dateMs(a.createdAt) || 0); });
        var decision = matching[0];
        if (decision && SUPPRESS_DECISIONS[decision.decision]) return;
        if (decision && decision.decision === 'follow_up_later') {
          row.sellerFollowUpAt = decision.followUpAt || decision.expiresAt || null;
          row.decisionEffect = 'deferred';
        } else if (decision && decision.decision === 'competitor') {
          row.decisionEffect = 'competitor_recovery';
        } else if (decision && decision.decision === 'price') {
          row.decisionEffect = 'price_followup';
        }
      }
      seen[key] = true;
      row.decisionKey = key;
      row.protectedFinancial = financial;
      out.push(row);
    });
    return out;
  }

  function score(row) {
    if (isFinancial(row)) return 100;
    var severity = String(row.severity || '').toLowerCase();
    var base = severity === 'critical' ? 85 : severity === 'high' ? 65 : severity === 'medium' ? 40 : 20;
    var confidence = Math.max(0, Math.min(1, num(row.confidence || row.evidenceConfidence || 0.5)));
    var impact = Math.max(0, Math.min(20, num(row.estimatedImpact || row.valueImpact || 0)));
    return Math.max(0, Math.min(99, Math.round(base * confidence + impact)));
  }
  function rank(rows) {
    return rows.map(function (row) {
      var r = clone(row); r.score = score(r);
      r.priority = r.protectedFinancial ? 'critical' : r.score >= 70 ? 'high' : r.score >= 40 ? 'medium' : 'low';
      return r;
    }).sort(function (a, b) { return b.score - a.score || String(a.decisionKey).localeCompare(String(b.decisionKey)); });
  }

  function evaluate(input) {
    input = input || {};
    var cid = String(input.customerId || '');
    if (!cid) return { customerId: '', decisions: [], rejected: [], meta: { error: 'customerId_required' } };
    var ctx = Object.assign({}, input.context || {}, { customerId: cid });
    if (!Number.isFinite(ctx.nowMs)) ctx.nowMs = Date.now();
    var raw = (Array.isArray(input.candidates) ? input.candidates : []).map(clone);
    var approved = policy(raw, ctx, input.sellerDecisions || []);
    var ranked = rank(approved);
    var approvedKeys = Object.create(null);
    ranked.forEach(function (r) { approvedKeys[stableKey(r)] = true; });
    var rejected = raw.filter(function (r) { return !approvedKeys[stableKey(r)] && !isFinancial(r); }).map(function (r) {
      return { category: categoryOf(r), key: stableKey(r), reason: validHistory(ctx) < 4 && SALES_CATEGORIES[categoryOf(r)] ? 'insufficient_sales_history' : 'policy_or_duplicate' };
    });
    return { customerId: cid, decisions: ranked, rejected: rejected, meta: { engine: 'bagheri-intelligence-v2-shadow', candidateCount: raw.length, approvedCount: ranked.length, historyInvoiceCount: validHistory(ctx), financialProtected: ranked.filter(function (r) { return r.protectedFinancial; }).length } };
  }


  global.BagheriIntelligenceV2 = Object.freeze({
    version: '2.1.0-shadow', evaluate: evaluate,
    stableKey: stableKey, productKey: productKey, isFinancial: isFinancial, issueFamily: function (c) { return ISSUE_FAMILY[String(c || '').toUpperCase()] || String(c || '').toUpperCase(); },
    _policy: policy, _clone: clone
  });
})(typeof window !== 'undefined' ? window : this);
