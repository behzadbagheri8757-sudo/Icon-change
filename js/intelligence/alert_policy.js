/* alert_policy.js — v1.2 alert policy (browser). Post-filter over risk Signals and Watch observations.
   Loaded before risk.js. Exposes window.BagheriAlertPolicy.apply(cid, signals, watches, env) -> {keepSignal:Set,keepWatch:Set}.
   Changelog: see CHANGELOG below. Documented exceptions: EXCEPTIONS below. */
(function (global) {
'use strict';
// alert_policy_v1.2 — post-filter over engine alerts. No engine changes. NOT connected to the app.
// Changes vs v1.1 (see CHANGELOG):
//  C1 family-aware purchase counts (analysisGroupId, user-defined substitutes only)
//  C2 1.5x-cycle gate: LINE_DROP / LINE_DROP_WATCH only
//  C3 warm-up rule removed
//  C4 real change for frequency / quantity / combined / MULTI: absolute AND relative (>=30%) decline in the current
//     window (W = 2x median cycle, 14..60 d). Second window = "confirmed" flag only (preferred, not required).
//  C4b STOP-CHECK (advisory): >=3 intervals (>=4 purchases), stable cycle (CV<=0.5), overdue >1.5x median gap.
//  C5 product-stop (KEY_PRODUCT_LOST, LINE_DROP): >=3 purchases; 2 purchases only as advisory LOW_FREQ_CHECK
//     (gap >=14 d and overdue vs that gap).
//  C6 SKU_DELAY relabelled DELAY_CHECK ("تأخیر خرید — بررسی کنید").
//  C7 MULTI_SKU_DECLINE mentions must pass C4 (or C8/C4b advisory).
//  C8 VALUE_CHECK (advisory): purchase count stable but value (qty x price) down >=30% vs previous window.
//  V1 REMOVED: count-based volume rule (tested: 6 correct volume alerts lost, 4 wrong added). Volume alerts pass through unchanged.
//  Unchanged: one alert per product (strongest wins), recent (<=7 d) suppression, "متفرقه" excluded, <4 invoices => none.
const CHANGELOG = [
  'C1 شمارش خرید خانواده‌آگاه (analysisGroupId)',
  'C2 گیت ۱٫۵ برابر چرخه فقط برای LINE_DROP / LINE_DROP_WATCH',
  'C3 حذف قانون گرم‌شدن ۹۰ روزه',
  'C4 تغییر واقعی: کاهش مطلق + نسبی ≥۳۰٪ در بازه‌ی اخیر (بازه‌ی دوم فقط تأیید)',
  'C4b توقف منظم فقط «بررسی»: ≥۳ فاصله (≥۴ خرید)، چرخه‌ی پایدار (CV≤۰٫۵)، عقب‌افتادن >۱٫۵ برابر',
  'C5 کالای کلیدی: ≥۳ خرید؛ ۲ خرید فقط «کالای کم‌تکرار — بررسی» با فاصله‌ی ≥۱۴ روز و عقب‌افتادن',
  'C6 تأخیر خرید (SKU_DELAY) → «تأخیر خرید — بررسی کنید»',
  'C7 MULTI_SKU_DECLINE فقط با تغییر واقعی (C4) یا بررسی (C4b/C8) باقی می‌ماند',
  'C8 «کاهش ارزش — بررسی کنید»: تعداد ثابت، ارزش خرید ≥۳۰٪ کمتر از یک چرخه‌ی قبل',
  'V1 حذف‌شد: قانون حجم بر اساس شمارش فاکتور (آزمایش‌شده، ۶ درست حذف و ۴ خطا اضافه کرد). هر قانون حجم آینده باید بر ارزش خرید باشد',
];
const PRIORITY = [
  ['KEY_PRODUCT_LOST','KEY_PRODUCT_LOST_WATCH'],
  ['COMBINED_SKU_DETERIORATION','COMBINED_SKU_WATCH'],
  ['SKU_DELAY','SKU_DELAY_WATCH'],
  ['SKU_FREQUENCY_DROP','SKU_FREQUENCY_DROP_WATCH'],
  ['SKU_QUANTITY_DROP','SKU_QUANTITY_DROP_WATCH'],
  ['LINE_DROP','LINE_DROP_WATCH'],
  ['MULTI_SKU_DECLINE'],
];
const PRODUCT_CATS = new Set(PRIORITY.flat());
const STOP_CATS = new Set(['KEY_PRODUCT_LOST','KEY_PRODUCT_LOST_WATCH','LINE_DROP','LINE_DROP_WATCH']);
const LINE_CATS = new Set(['LINE_DROP','LINE_DROP_WATCH']);
const CHANGE_CATS = new Set(['SKU_FREQUENCY_DROP','SKU_FREQUENCY_DROP_WATCH','SKU_QUANTITY_DROP','SKU_QUANTITY_DROP_WATCH','COMBINED_SKU_DETERIORATION','COMBINED_SKU_WATCH','MULTI_SKU_DECLINE']);
const DELAY_CATS = new Set(['SKU_DELAY','SKU_DELAY_WATCH']);
const VISIT_CATS = new Set(['VISIT_CONVERSION_LOW','CONSECUTIVE_NO_ORDER']);
const VOLUME_CATS = new Set(['PURCHASE_DECLINE_SEVERE','PURCHASE_DECLINE_MILD','BASKET_SHRINK','BASKET_SHRINK_WATCH','BEHIND_PATTERN','BEHIND_PATTERN_WATCH']);
const prio = c => { const i = PRIORITY.findIndex(g => g.includes(c)); return i < 0 ? 99 : i; };
const DAY = 864e5;
const DEFAULTS = {
  bulkOn: true, bulkMult: 2.5,
  pauseOn: true, regMinInv: 4, regWindow: 180, regCv: 0.5, pauseGapMin: 21, pauseReturnDays: 7,
  shareMin: 0.03, shareWindow: 180,
};
function cvOf(arr) { const m = arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : 0; if (!m) return 99; const sd = Math.sqrt(arr.reduce((a,b)=>a+(b-m)**2,0)/arr.length); return sd/m; }
function customerState(ctx, C) {
  const now = d2(ctx.today);
  const inv = ctx.invoices.slice().sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const dts = inv.map(i=>i.date);
  const st = { paused: false, returned: false, regular: false, cv: null, lastGap: null, sinceLastInv: null };
  if (!C.pauseOn || dts.length < 3) return st;
  const lastDate = dts[dts.length-1];
  st.lastGap = (d2(lastDate) - d2(dts[dts.length-2])) / DAY;
  st.sinceLastInv = (now - d2(lastDate)) / DAY;
  const gapsOf = arr => { const g = []; for (let i = 1; i < arr.length; i++) g.push((d2(arr[i]) - d2(arr[i-1])) / DAY); return g; };
  const inWin = arr => arr.filter(d => (now - d2(d)) / DAY <= C.regWindow);
  const regAll = inWin(dts); const cvAll = cvOf(gapsOf(regAll));
  if (st.sinceLastInv > C.pauseGapMin && regAll.length >= C.regMinInv && cvAll <= C.regCv) { st.paused = true; st.regular = true; st.cv = cvAll; }
  const before = inWin(dts.slice(0, -1)); const cvB = cvOf(gapsOf(before));
  if (st.lastGap >= C.pauseGapMin && st.sinceLastInv <= C.pauseReturnDays && before.length >= C.regMinInv && cvB <= C.regCv) { st.returned = true; st.regular = true; st.cv = cvB; }
  return st;
}
function shareOf(ctx, famIds, C) {
  const now = d2(ctx.today), W = C.shareWindow * DAY;
  let fam = 0, all = 0;
  for (const i of ctx.invoices) {
    const age = now - d2(i.date); if (age < 0 || age > W) continue;
    for (const it of (i.items || [])) { if (!(it.qty > 0)) continue; const v = it.qty * (it.price || 0); all += v; if (famIds.has(it.productId)) fam += v; }
  }
  return all > 0 ? fam / all : 0;
}
// Documented exceptions (name-based overrides, NOT general rules). Each: customer, product, reason, createdAt, reviewAt.
// Effect: the product's change alert is kept as "استثنای مستند — بررسی" instead of being removed by the CV / real-change gate.
const EXCEPTIONS = [
  { customer: 'خشکبار یوکا', product: 'چیتی خمین', reason: 'توقف/کاهش منظم چیتی خمین؛ فاصله‌ی خرید ناپایدار (CV بالا) باعث حذف شده؛ برچسب کاربر: درست', createdAt: '2026-12-06', reviewAt: '2027-01-06' },
  { customer: 'چلک مارکت', product: 'عدس روس', reason: 'کاهش/توقف عدس روس؛ فاصله‌ی خرید ناپایدار (CV بالا) باعث حذف شده؛ برچسب کاربر: درست', createdAt: '2026-12-06', reviewAt: '2027-01-06' },
];
const exceptionFor = (customer, product) => EXCEPTIONS.find(e => e.customer === customer && e.product === product);
const d2 = s => new Date(s).getTime();

function family(ctx, productId) {
  const p = ctx.products.find(x => x.id === productId);
  const g = p && p.analysisGroupId;
  return new Set(g ? ctx.products.filter(x => x.analysisGroupId === g).map(x => x.id) : [productId]);
}
function info(ctx, productId) {
  const fam = family(ctx, productId);
  const ps = ctx.invoices
    .map(i => { const its = (i.items||[]).filter(it => fam.has(it.productId) && it.qty > 0);
      return its.length ? { date: i.date, qty: its.reduce((s,it)=>s+it.qty,0), value: its.reduce((s,it)=>s+it.qty*(it.price||0),0) } : null; })
    .filter(Boolean);
  const C0 = Object.assign({}, DEFAULTS, ctx.cfg || {});
  const cyc = !C0.bulkOn ? ps : (() => { const qq = ps.map(p=>p.qty).sort((a,b)=>a-b); const mq = qq.length ? qq[Math.floor(qq.length/2)] : 0;
    return ps.filter(p => !(mq > 0 && p.qty > C0.bulkMult * mq)); })();
  const cycDates = cyc.map(p => p.date);
  const dates = ps.map(p => p.date);
  const gaps = []; for (let i = 1; i < cycDates.length; i++) gaps.push((d2(cycDates[i]) - d2(cycDates[i-1])) / DAY);
  const sorted = [...gaps].sort((a,b)=>a-b);
  const median = sorted.length ? (sorted.length % 2 ? sorted[(sorted.length-1)/2] : (sorted[sorted.length/2-1]+sorted[sorted.length/2])/2) : null;
  const last = dates[dates.length-1] || null;
  const sinceLast = last ? (d2(ctx.today) - d2(last)) / DAY : null;
  const q = ps.map(p=>p.qty).sort((a,b)=>a-b);
  const medQty = q.length ? q[Math.floor(q.length/2)] : 0;
  const mean = gaps.length ? gaps.reduce((a,b)=>a+b,0)/gaps.length : 0;
  const sd = gaps.length ? Math.sqrt(gaps.reduce((a,b)=>a+(b-mean)**2,0)/gaps.length) : 0;
  const realGaps = []; for (let i = 1; i < dates.length; i++) realGaps.push((d2(dates[i]) - d2(dates[i-1])) / DAY);
  return { fam, ps, count: ps.length, median, sinceLast, lastGap: realGaps.length ? realGaps[realGaps.length-1] : null, medQty,
           gaps, cv: mean ? sd/mean : 99 };
}
function realChange(pi, ctx, kind) {
  const W = Math.min(60, Math.max(14, Math.round(2 * (pi.median || 0))));
  if (!W) return { ok: false, W: 0 };
  const lowFreq = (pi.median || 0) >= 21;
  const absMin = kind === 'qty' ? 2 * (pi.medQty || 1) : (lowFreq ? 1 : 2);
  const inWin = (lo, hi) => pi.ps.filter(p => { const t = d2(p.date); return t > d2(ctx.today) - hi*DAY && t <= d2(ctx.today) - lo*DAY; });
  const measure = k => { const cur = inWin(k*W, (k+1)*W), prev = inWin((k+1)*W, (k+2)*W);
    const v = arr => kind === 'qty' ? arr.reduce((s,p)=>s+p.qty,0) : arr.length;
    const dec = v(prev) - v(cur); return { c: v(cur), pv: v(prev), dec, rel: v(prev) > 0 ? dec / v(prev) : 0 }; };
  const pass = w => w.dec >= absMin && w.rel >= 0.30;
  const w0 = measure(0), w1 = measure(1);
  return { ok: pass(w0), confirmed: pass(w0) && pass(w1), W, absMin, w0, w1 };
}
function valueDrop(pi, ctx) {
  const W = Math.min(60, Math.max(14, Math.round(pi.median || 0)));   // one cycle for value (C8)
  if (!W) return false;
  const inWin = (lo, hi) => pi.ps.filter(p => { const t = d2(p.date); return t > d2(ctx.today) - hi*DAY && t <= d2(ctx.today) - lo*DAY; });
  const cur = inWin(0, W), prv = inWin(W, 2*W);
  if (!cur.length || !prv.length) return false;
  const vc = cur.reduce((s,p)=>s+p.value,0), vp = prv.reduce((s,p)=>s+p.value,0);
  return vp > 0 && cur.length >= prv.length && (1 - vc/vp) >= 0.30;
}
function applyPolicy(alerts, ctx, cfg = {}) {
  const log = [];
  const C = Object.assign({}, DEFAULTS, cfg); ctx.cfg = C;
  const st = customerState(ctx, C);
  if (ctx.customerName === 'متفرقه') return { kept: [], log: ['R0 non-customer'], survivors: new Set() };
  if (ctx.invoices.length < 4) return { kept: [], log: ['R1 history<4'], survivors: new Set() };
  const names = ctx.products.map(p => p.name).sort((a,b)=>b.length-a.length);
  const cache = {};
  const I = name => { if (!cache[name]) cache[name] = info(ctx, ctx.products.find(x=>x.name===name).id); return cache[name]; };
  const work = alerts.map(a => ({ ...a, _src: a, mentions: new Set(names.filter(n => a.reason.includes(n))), advisory: null, gates: [] }));

  for (const a of work) {
    for (const m of [...a.mentions]) {
      const pi = I(m); const gates = [];
      if (pi.count === 0) { a.mentions.delete(m); continue; }
      if (STOP_CATS.has(a.category)) {                                                    // C5
        const ok3 = pi.count >= 3;
        const ok2 = pi.count === 2 && pi.lastGap != null && pi.lastGap >= 14 && pi.sinceLast > 1.5 * pi.lastGap;
        if (!ok3 && !ok2) { a.mentions.delete(m); log.push(`C5 ${m} purchases=${pi.count} gap=${pi.lastGap?Math.round(pi.lastGap):'-'}d (${a.category})`); continue; }
        if (!ok3) a.advisory = 'LOW_FREQ_CHECK';
        gates.push(ok3 ? `purchases=${pi.count}` : `2 purchases, gap ${Math.round(pi.lastGap)}d, overdue → بررسی`);
      } else if (pi.count < 3) { a.mentions.delete(m); log.push(`R3 ${m} family purchases=${pi.count}`); continue; }

      if (pi.sinceLast != null && pi.sinceLast <= 7) { a.mentions.delete(m); log.push(`R4 ${m} recent ${Math.round(pi.sinceLast)}d`); continue; }
      if (C.shareMin > 0 && !exceptionFor(ctx.customerName, m)) {
        const sh = shareOf(ctx, pi.fam, C);
        if (sh < C.shareMin) { a.mentions.delete(m); log.push(`S1 ${m} share ${(sh*100).toFixed(1)}% < ${(C.shareMin*100).toFixed(0)}%`); continue; }
        gates.push(`share ${(sh*100).toFixed(1)}%`);
      }

      if (LINE_CATS.has(a.category)) {                                                    // C2
        if (pi.median == null || !(pi.sinceLast > 1.5 * pi.median)) { a.mentions.delete(m); log.push(`C2 ${m} line-drop not overdue`); continue; }
        gates.push(`overdue ${Math.round(pi.sinceLast)}d>1.5×${Math.round(pi.median)}d`);
      }
      const exc = exceptionFor(ctx.customerName, m);
      if (exc && CHANGE_CATS.has(a.category)) {                                           // documented exception
        a.advisory = a.advisory || 'EXCEPTION_CHECK';
        gates.push(`استثنای مستند (ایجاد ${exc.createdAt}، بازبینی ${exc.reviewAt})`);
      } else if (CHANGE_CATS.has(a.category)) {                                           // C4 / C4b / C8
        const isQty = /QUANTITY/.test(a.category), isFreq = /FREQUENCY/.test(a.category);
        const f = realChange(pi, ctx, 'freq'), q = realChange(pi, ctx, 'qty');
        const coreOk = a.category.startsWith('COMBINED') || a.category === 'MULTI_SKU_DECLINE' ? (f.ok || q.ok) : (isQty ? q.ok : isFreq ? f.ok : false);
        if (coreOk) {
          gates.push(`real-change current window${(f.confirmed||q.confirmed)?' (+confirmed 2nd window)':''} W=${f.W||q.W}d`);
        } else {
          const stop = pi.cv <= (cfg.cvMax || 0.5) && pi.gaps.length >= 3 && pi.sinceLast > 1.5 * pi.median;   // C4b
          if (stop) { a.advisory = a.advisory || 'STOP_CHECK'; gates.push(`STOP-CHECK: ${pi.gaps.length} gaps, CV ${pi.cv.toFixed(2)}, overdue ${Math.round(pi.sinceLast)}d>1.5×${Math.round(pi.median)}d`); }
          else if (valueDrop(pi, ctx)) { a.advisory = a.advisory || 'VALUE_CHECK'; gates.push('VALUE-CHECK: count stable, value −30%+'); }
          else { a.mentions.delete(m); log.push(`C4 ${m} no real change (${a.category})`); continue; }
        }
      }
      a.gates.push(`${m}: ${gates.join(', ')}`);
    }
  }
  const owner = {};
  const ordered = [...work].sort((x,y)=>prio(x.category)-prio(y.category));
  for (const a of ordered) {
    if (!PRODUCT_CATS.has(a.category)) continue;
    for (const m of [...a.mentions]) {
      if (owner[m]) { a.mentions.delete(m); log.push(`R6 dup ${m} (${a.category} vs ${owner[m]})`); }
      else owner[m] = a.category;
    }
  }
  const kept = []; let volume = false; let pauseShown = false;
  for (const a of ordered) {
    if (PRODUCT_CATS.has(a.category)) {
      if (!a.mentions.size) continue;
      let cat = DELAY_CATS.has(a.category) ? 'DELAY_CHECK' : (a.advisory || a.category);
      if (a.category === 'MULTI_SKU_DECLINE' && a.advisory) cat = a.advisory;
      kept.push({ category: cat, products: [...a.mentions], reason: a.reason, gates: a.gates, _src: a._src });
    } else if (VOLUME_CATS.has(a.category) || VISIT_CATS.has(a.category)) {
      if (st.paused || st.returned) {
        if (!pauseShown) { pauseShown = true; kept.push({ category: 'PAUSE_CHECK', products: [], reason: a.reason, gates: [st.paused ? 'paused' : 'returned from pause'], _src: a._src }); }
        log.push(`P1 ${a.category} replaced by PAUSE_CHECK`); continue;
      }
      if (VISIT_CATS.has(a.category)) { kept.push({ category: a.category, products: [], reason: a.reason, gates: [], _src: a._src }); continue; }
      if (volume) { log.push(`R7 extra volume ${a.category}`); continue; }
      volume = true; kept.push({ category: 'ACCOUNT_VOLUME', products: [], reason: a.reason, gates: ['account-level volume (no relative rule in v1.2)'], _src: a._src });
    } else kept.push({ category: a.category, products: [], reason: a.reason, gates: [], _src: a._src });
  }
  const survivors = new Set();
  for (const a of work) {
    if (PRODUCT_CATS.has(a.category)) { if (a.mentions.size) survivors.add(a._src); }
  }
  // volume & other account-level alerts: survive when they produced an entry in `kept`
  for (const k of kept) if (k._src) survivors.add(k._src);
  return { kept, log, CHANGELOG, EXCEPTIONS, survivors };
}


  // Remove the product names the policy pruned out of a reason text (keeps the sentence structure).
  function rewriteReason(reason, removed) {
    let out = reason;
    for (const n of removed) {
      out = out.split('، ' + n).join('').split(n + '، ').join('').split(n).join('');
    }
    return out;
  }
  function apply(cid, signals, watches, env) {
    const isRiskCand = s => s && s.type === 'risk' && s.status === 'active';
    const sigCands = (signals || []).filter(isRiskCand);
    const watchCands = watches || [];
    const all = [...sigCands.map(s => ({ category: s.category, reason: s.reason || '', _kind: 'signal', _obj: s })),
                 ...watchCands.map(w => ({ category: w.category, reason: w.reason || '', _kind: 'watch', _obj: w }))];
    const ctx = { products: env.products || [], invoices: env.invoices || [], today: env.today, customerName: env.customerName, cfg: env.cfg || {} };
    const r = applyPolicy(all, ctx, env.cfg || {});
    // Map each approved object -> the object the app should show (same object if nothing was pruned,
    // else a copy whose reason names only the products that survived the policy).
    const keepSignal = new Map(), keepWatch = new Map();
    const names = (ctx.products || []).map(p => p.name);
    for (const k of r.kept) {
      const item = k._src; if (!item) continue;
      const orig = item._obj;
      const mapTo = item._kind === 'signal' ? keepSignal : keepWatch;
      if (mapTo.has(orig)) continue;
      const origNames = names.filter(n => (orig.reason || '').includes(n));
      const survivingNames = (k.products || []);
      let repl = orig;
      const ADV = { PAUSE_CHECK: 'مکث یا برگشت از مکث — بررسی کنید', DELAY_CHECK: 'تأخیر خرید — بررسی کنید', LOW_FREQ_CHECK: 'کالای کم‌تکرار — بررسی کنید', VALUE_CHECK: 'کاهش ارزش خرید — بررسی کنید', STOP_CHECK: 'توقف احتمالی — بررسی کنید', EXCEPTION_CHECK: 'استثنای مستند — بررسی کنید' };
      const advText = ADV[k.category];
      if (origNames.length && survivingNames.length && survivingNames.length < origNames.length) {
        const removed = origNames.filter(n => !survivingNames.includes(n));
        repl = Object.assign({}, orig, { reason: rewriteReason(orig.reason, removed), _policyPruned: removed });
      }
      if (advText) repl = Object.assign({}, repl, { reason: (repl.reason || '') + ' — ' + advText, _policyAdvisory: k.category });
      mapTo.set(orig, repl);
    }
    return { keepSignal, keepWatch, log: r.log };
  }
  global.BagheriAlertPolicy = { apply, EXCEPTIONS, CHANGELOG, _customerState: customerState, _DEFAULTS: DEFAULTS };
})(typeof window !== 'undefined' ? window : globalThis);
