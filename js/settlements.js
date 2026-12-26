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
  if(preservedBouncedChecks.some(c=>c.customerId!==cid))throw Error('انتقال فاکتور دارای چک برگشتی مجاز نیست');
  const nextPayments=[];
  const distribute=function(rows,total){
    const amount=Math.max(0,Number(total)||0);
    if(!rows.length || amount<=0) return [];
    const oldTotal=rows.reduce((sum,row)=>sum+(Number(row.amount)||0),0);
    let remaining=amount;
    return rows.map(function(row,index){
      const part=index===rows.length-1 ? remaining : (oldTotal>0 ? amount*((Number(row.amount)||0)/oldTotal) : (index===0 ? amount : 0));
      const rounded=amount===oldTotal ? Number(row.amount) : index===rows.length-1 ? remaining : Math.min(remaining,Math.round(part*100)/100);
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
      if(oldRows.length<=1)row.date=(paymentMeta && paymentMeta[method] && paymentMeta[method].date) || date;
      row.amount=item.amount; row.method=method;
      if(oldRows.length<=1)row.note=(paymentMeta && paymentMeta[method] && paymentMeta[method].note) || ('دریافت همراه فاکتور #'+(inv.number||'—')); row.invoiceId=inv.id;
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

