(() => {
  "use strict";
  const money = n => Number(n || 0).toLocaleString("en-EG") + " ج.م";
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const today = () => new Date().toISOString().slice(0,10);
  let advances = [];
  let history = [];
  let mode = "lend";
  let selectedTrader = "";
  let mainContent, pageTitle;

  function totals(name) {
    const rows = advances.filter(x => x.trader === name);
    return { lent: rows.reduce((a,x)=>a+x.amount,0), paid: rows.reduce((a,x)=>a+x.paid,0), due: rows.reduce((a,x)=>a+x.amount-x.paid,0) };
  }
  function openTraders() {
    return [...new Set(advances.map(x=>x.trader))].filter(n=>totals(n).due>0).sort((a,b)=>a.localeCompare(b,"ar"));
  }
  function render() {
    if (!mainContent) return;
    const traders = openTraders();
    const allNames = [...new Set(advances.map(x=>x.trader))].sort((a,b)=>a.localeCompare(b,"ar"));
    const totalDue = traders.reduce((a,n)=>a+totals(n).due,0);
    const totalLent = advances.reduce((a,x)=>a+x.amount,0);
    const totalPaid = advances.reduce((a,x)=>a+x.paid,0);
    const lendForm = mode === "lend" ? `
      <section class="advp-card"><div class="advp-head"><div><p class="eyebrow">صرف مبلغ جديد</p><h2>صرف سلفة لتاجر</h2></div></div>
      <form id="advanceLendForm" class="advp-form">
        <div class="advp-grid">
          <label>اسم التاجر<input name="trader" required maxlength="120" placeholder="اكتب اسم التاجر"></label>
          <label>قيمة السلفة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label>
          <label>تاريخ الصرف<input name="date" type="date" required value="${today()}"></label>
          <label>طريقة الصرف<select name="method"><option>نقدي</option><option>تحويل بنكي</option><option>إنستا باي</option><option>شيك</option><option>أخرى</option></select></label>
        </div>
        <label>بيان / ملاحظات<input name="note" maxlength="300" placeholder="اختياري"></label>
        <div class="advp-actions"><button class="btn btn-primary" type="submit">تسجيل السلفة</button></div>
      </form></section>` : `
      <section class="advp-card"><div class="advp-head"><div><p class="eyebrow">تسجيل استرداد مبلغ</p><h2>تحصيل سلفة من تاجر</h2></div></div>
      ${traders.length ? `
      <form id="advanceCollectForm" class="advp-form">
        <div class="advp-grid">
          <label>اختيار التاجر<select name="trader" id="advanceTraderSelect" required><option value="">اختر التاجر</option>${traders.map(n=>`<option value="${esc(n)}" ${selectedTrader===n?"selected":""}>${esc(n)} — مديونية ${money(totals(n).due)}</option>`).join("")}</select></label>
          <label>المديونية الحالية<input id="advanceCurrentDue" readonly value="${selectedTrader && traders.includes(selectedTrader)?money(totals(selectedTrader).due):"اختر التاجر أولاً"}"></label>
          <label>مبلغ التحصيل بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label>
          <label>تاريخ التحصيل<input name="date" type="date" required value="${today()}"></label>
          <label>طريقة التحصيل<select name="method"><option>نقدي</option><option>تحويل بنكي</option><option>إنستا باي</option><option>شيك</option><option>أخرى</option></select></label>
        </div>
        <div class="advp-actions"><button class="btn btn-primary" type="submit">تسجيل التحصيل</button></div>
      </form>` : '<p class="muted">لا توجد سلف مستحقة للتحصيل حاليًا.</p>'}</section>`;
    const list = traders.length ? traders.map(n=>{const t=totals(n);return `<tr><td>${esc(n)}</td><td>${money(t.lent)}</td><td>${money(t.paid)}</td><td><strong>${money(t.due)}</strong></td></tr>`}).join("") : '<tr><td colspan="4" class="advp-empty">لا توجد مديونيات مفتوحة.</td></tr>';
    const ledger = history.length ? [...history].reverse().map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.trader)}</td><td>${x.kind==="lend"?"صرف سلفة":"تحصيل سلفة"}</td><td>${money(x.amount)}</td><td>${esc(x.method)}</td><td>${esc(x.note||"—")}</td><td><button type="button" class="btn btn-outline advp-edit" data-advance-edit="${esc(x.id)}">تعديل</button></td></tr>`).join("") : '<tr><td colspan="7" class="advp-empty">لا توجد حركات مسجلة في هذه المعاينة.</td></tr>';
    mainContent.innerHTML = `
      <div class="advp-notice" role="note">نسخة تجريبية فقط: البيانات مؤقتة داخل الصفحة، ولا يتم حفظها في قاعدة البيانات أو التأثير على الخزنة أو أي أرصدة فعلية.</div>
      <section class="advp-stats">
        <article class="advp-stat"><span>إجمالي السلف المصروفة</span><strong>${money(totalLent)}</strong></article>
        <article class="advp-stat"><span>إجمالي ما تم تحصيله</span><strong>${money(totalPaid)}</strong></article>
        <article class="advp-stat"><span>إجمالي المديونية المفتوحة</span><strong>${money(totalDue)}</strong></article>
      </section>
      <section class="advp-card"><div class="advp-head"><div><p class="eyebrow">إدارة مستقلة</p><h2>سلف التجار المستحقة</h2><p class="muted">اختر نوع العملية؛ الصرف والتحصيل منفصلان تمامًا.</p></div></div>
      <div class="advp-tabs"><button type="button" class="btn ${mode==="lend"?"btn-primary":"btn-outline"}" data-advance-mode="lend">＋ صرف سلفة</button><button type="button" class="btn ${mode==="collect"?"btn-primary":"btn-outline"}" data-advance-mode="collect">↙ تحصيل سلفة</button></div></section>
      ${lendForm}
      <section class="advp-card"><div class="advp-head"><div><p class="eyebrow">الأرصدة المفتوحة</p><h2>التجار أصحاب المديونيات</h2></div></div><div class="advp-table-wrap"><table class="advp-table"><thead><tr><th>اسم التاجر</th><th>إجمالي السلف</th><th>المسدد</th><th>المديونية الحالية</th></tr></thead><tbody>${list}</tbody></table></div></section>
      <section class="advp-card"><div class="advp-head"><div><p class="eyebrow">سجل كامل</p><h2>كشف حركة السلف</h2></div></div><div class="advp-table-wrap"><table class="advp-table"><thead><tr><th>التاريخ</th><th>التاجر</th><th>نوع الحركة</th><th>المبلغ</th><th>الطريقة</th><th>البيان</th><th>إجراء</th></tr></thead><tbody>${ledger}</tbody></table></div><p class="muted">عند سداد التاجر بالكامل يختفي من قائمة المديونيات المفتوحة، وتظل حركاته محفوظة هنا للمراجعة.</p></section>`;
    const select = document.getElementById("advanceTraderSelect");
    if (select) select.addEventListener("change", () => { selectedTrader=select.value; const due=document.getElementById("advanceCurrentDue"); if(due) due.value=selectedTrader?money(totals(selectedTrader).due):"اختر التاجر أولاً"; });
  }
  function show() {
    mainContent = document.getElementById("mainContent");
    pageTitle = document.getElementById("pageTitle");
    if (pageTitle) pageTitle.textContent = "سلف التجار المستحقة";
    const search=document.getElementById("globalSearch"); if(search) search.value="";
    render();
  }
  function addStyles() {
    if(document.getElementById("advancePreviewStyles")) return;
    const style=document.createElement("style"); style.id="advancePreviewStyles";
    style.textContent=`
      .advp-notice{background:#fff8e8;border:1px solid #f1d9a8;color:#74531b;border-radius:14px;padding:13px 16px;margin:0 0 18px;font-size:13px}
      .advp-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:0 0 18px}
      .advp-stat,.advp-card{background:var(--card-bg,#fff);border:1px solid var(--border-color,#e4eaf1);border-radius:16px;padding:18px;box-shadow:0 5px 18px rgba(26,55,84,.045)}
      .advp-stat span{display:block;color:var(--muted,#718096);font-size:13px}.advp-stat strong{display:block;margin-top:8px;font-size:23px;color:var(--text,#18324b)}
      .advp-card{margin-bottom:18px}.advp-card h2{margin:0 0 8px;font-size:18px}.advp-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:15px}
      .advp-tabs{display:flex;gap:10px;flex-wrap:wrap}.advp-form{display:grid;gap:14px}.advp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px}
      .advp-form label{display:grid;gap:6px;font-size:13px;color:var(--muted,#64748b)}.advp-form input,.advp-form select{width:100%;min-height:43px;border:1px solid var(--border-color,#d9e2ec);border-radius:10px;padding:9px 12px;background:#fff;color:#20354a;font:inherit}
      .advp-table-wrap{overflow:auto} .advp-table{width:100%;border-collapse:collapse;min-width:570px}.advp-table th,.advp-table td{padding:12px 10px;border-bottom:1px solid var(--border-color,#e8edf3);text-align:right;font-size:13px}.advp-table th{background:#f6f9fc;color:#63758a;font-weight:700}.advp-empty{text-align:center;color:#7b8998;padding:20px}
      .advp-edit{padding:5px 10px!important;font-size:12px!important}.advp-actions{display:flex;justify-content:flex-start;margin-top:3px}
      @media(max-width:700px){.advp-stats{grid-template-columns:1fr}.advp-grid{grid-template-columns:1fr}.advp-card{padding:14px}}
    `;
    document.head.appendChild(style);
  }
  function installNav() {
    addStyles();
    const nav=document.getElementById("mainNav");
    if(!nav || nav.querySelector('[data-view="advancePreview"]')) return;
    const old=nav.querySelector('[data-view="financeCommissions"]');
    const group=document.createElement("div"); group.className="nav-group";
    group.innerHTML='<span class="nav-group-title">سلف التجار وعمولات التمويل</span><button class="nav-btn" type="button" data-view="advancePreview"><span class="nav-symbol" aria-hidden="true">＋</span><span>سلف التجار المستحقة</span></button>';
    if(old){ old.querySelector("span:last-child").textContent="عمولات التمويل"; group.appendChild(old); }
    const cash=nav.querySelector('[data-view="cashbook"]')?.closest(".nav-group");
    if(cash && cash.nextSibling) nav.insertBefore(group,cash.nextSibling); else nav.appendChild(group);
  }
  document.addEventListener("click", event => {
    const btn=event.target.closest('[data-view="advancePreview"]');
    if(!btn) return;
    event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation();
    document.querySelectorAll(".nav-btn").forEach(x=>x.classList.toggle("active",x===btn));
    show();
  }, true);
  document.addEventListener("click", event => {
    const tab=event.target.closest("[data-advance-mode]");
    if(tab){mode=tab.dataset.advanceMode;selectedTrader="";render();return;}
  });
  document.addEventListener("submit", event => {
    if(event.target.id==="advanceLendForm"){
      event.preventDefault(); const f=new FormData(event.target); const trader=String(f.get("trader")||"").trim(), amount=Number(f.get("amount"));
      if(!trader||!Number.isFinite(amount)||amount<=0)return;
      advances.push({id:crypto.randomUUID(),trader,amount,paid:0,date:f.get("date"),method:f.get("method"),note:f.get("note")});
      history.push({id:crypto.randomUUID(),advanceId:advances[advances.length-1].id,trader,amount,kind:"lend",date:f.get("date"),method:f.get("method"),note:f.get("note")});
      render();
    }
    if(event.target.id==="advanceCollectForm"){
      event.preventDefault(); const f=new FormData(event.target); const trader=String(f.get("trader")||""), amount=Number(f.get("amount")), due=totals(trader).due;
      if(!trader||!Number.isFinite(amount)||amount<=0||amount>due){alert("تأكد من اختيار التاجر وأن مبلغ التحصيل لا يتجاوز المديونية الحالية.");return;}
      let left=amount; const allocations=[];
      advances.filter(x=>x.trader===trader && x.amount>x.paid).forEach(x=>{if(left<=0)return;const part=Math.min(left,x.amount-x.paid);x.paid+=part;left-=part;allocations.push({advanceId:x.id,amount:part});});
      history.push({id:crypto.randomUUID(),trader,amount,kind:"collect",allocations,date:f.get("date"),method:f.get("method"),note:"تحصيل سلفة"});
      selectedTrader=trader; render();
    }
  });

  document.addEventListener("click", event => {
    const btn=event.target.closest("[data-advance-edit]");
    if(!btn) return;
    const row=history.find(x=>x.id===btn.dataset.advanceEdit);
    if(!row) return;
    const ask=(label,value)=>{const v=prompt(label,value??"");return v===null?null:v.trim();};
    const trader=ask("اسم التاجر",row.trader); if(trader===null||!trader)return;
    const amountText=ask("المبلغ بالجنيه",String(row.amount)); if(amountText===null)return;
    const amount=Number(amountText); if(!Number.isFinite(amount)||amount<=0){alert("أدخل مبلغًا صحيحًا أكبر من صفر.");return;}
    const date=ask("التاريخ (YYYY-MM-DD)",row.date); if(date===null||!date)return;
    const method=ask("طريقة الحركة",row.method); if(method===null||!method)return;
    const note=ask("البيان / الملاحظات",row.note||""); if(note===null)return;
    if(row.kind==="lend"){
      const advance=advances.find(x=>x.id===row.advanceId);
      if(!advance){alert("تعذر العثور على السلفة المرتبطة بهذه الحركة.");return;}
      if(amount<advance.paid){alert("لا يمكن تخفيض السلفة عن المبلغ الذي تم تحصيله منها بالفعل.");return;}
      if(trader!==advance.trader && advance.paid>0){alert("لا يمكن تغيير اسم التاجر لهذه السلفة بعد تسجيل تحصيلات عليها؛ حتى لا ينفصل سجل التحصيل عن صاحبه.");return;}
      const oldTrader=advance.trader;
      advance.trader=trader; advance.amount=amount; advance.date=date; advance.method=method; advance.note=note;
      if(oldTrader!==trader) history.filter(h=>h.kind==="collect"&&(h.allocations||[]).some(a=>a.advanceId===advance.id)).forEach(h=>h.trader=trader);
      row.trader=trader; row.amount=amount; row.date=date; row.method=method; row.note=note;
    } else {
      const oldAllocations=row.allocations||[];
      oldAllocations.forEach(a=>{const x=advances.find(v=>v.id===a.advanceId);if(x)x.paid=Math.max(0,x.paid-a.amount);});
      const due=totals(trader).due;
      if(amount>due){oldAllocations.forEach(a=>{const x=advances.find(v=>v.id===a.advanceId);if(x)x.paid+=a.amount;});alert("مبلغ التحصيل أكبر من المديونية المتاحة لهذا التاجر.");return;}
      let left=amount; const allocations=[];
      advances.filter(x=>x.trader===trader&&x.amount>x.paid).forEach(x=>{if(left<=0)return;const part=Math.min(left,x.amount-x.paid);if(part>0){x.paid+=part;left-=part;allocations.push({advanceId:x.id,amount:part});}});
      if(left>0.000001){allocations.forEach(a=>{const x=advances.find(v=>v.id===a.advanceId);if(x)x.paid-=a.amount;});oldAllocations.forEach(a=>{const x=advances.find(v=>v.id===a.advanceId);if(x)x.paid+=a.amount;});alert("تعذر إعادة توزيع التحصيل بأمان؛ لم يتم حفظ التعديل.");return;}
      row.trader=trader; row.amount=amount; row.allocations=allocations; row.date=date; row.method=method; row.note=note;
    }
    selectedTrader=trader; render();
  });
  document.addEventListener("DOMContentLoaded", installNav);
  if(document.readyState!=="loading") installNav();
})();