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
      <section class="content-card section-gap"><div class="section-heading"><div><p class="eyebrow">صرف مبلغ جديد</p><h2>صرف سلفة لتاجر</h2></div></div>
      <form id="advanceLendForm" class="form-stack">
        <div class="form-grid two">
          <label>اسم التاجر<input name="trader" required maxlength="120" placeholder="اكتب اسم التاجر"></label>
          <label>قيمة السلفة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label>
          <label>تاريخ الصرف<input name="date" type="date" required value="${today()}"></label>
          <label>طريقة الصرف<select name="method"><option>نقدي</option><option>تحويل بنكي</option><option>إنستا باي</option><option>شيك</option><option>أخرى</option></select></label>
        </div>
        <label>بيان / ملاحظات<input name="note" maxlength="300" placeholder="اختياري"></label>
        <div class="form-actions"><button class="btn btn-primary" type="submit">تسجيل السلفة</button></div>
      </form></section>` : `
      <section class="content-card section-gap"><div class="section-heading"><div><p class="eyebrow">تسجيل استرداد مبلغ</p><h2>تحصيل سلفة من تاجر</h2></div></div>
      ${traders.length ? `
      <form id="advanceCollectForm" class="form-stack">
        <div class="form-grid two">
          <label>اختيار التاجر<select name="trader" id="advanceTraderSelect" required><option value="">اختر التاجر</option>${traders.map(n=>`<option value="${esc(n)}" ${selectedTrader===n?"selected":""}>${esc(n)} — مديونية ${money(totals(n).due)}</option>`).join("")}</select></label>
          <label>المديونية الحالية<input id="advanceCurrentDue" readonly value="${selectedTrader && traders.includes(selectedTrader)?money(totals(selectedTrader).due):"اختر التاجر أولاً"}"></label>
          <label>مبلغ التحصيل بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label>
          <label>تاريخ التحصيل<input name="date" type="date" required value="${today()}"></label>
          <label>طريقة التحصيل<select name="method"><option>نقدي</option><option>تحويل بنكي</option><option>إنستا باي</option><option>شيك</option><option>أخرى</option></select></label>
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">تسجيل التحصيل</button></div>
      </form>` : '<p class="muted">لا توجد سلف مستحقة للتحصيل حاليًا.</p>'}</section>`;
    const list = traders.length ? traders.map(n=>{const t=totals(n);return `<tr><td>${esc(n)}</td><td>${money(t.lent)}</td><td>${money(t.paid)}</td><td><strong>${money(t.due)}</strong></td></tr>`}).join("") : '<tr><td colspan="4" class="empty-state">لا توجد مديونيات مفتوحة.</td></tr>';
    const ledger = history.length ? [...history].reverse().map(x=>`<tr><td>${esc(x.date)}</td><td>${esc(x.trader)}</td><td>${x.kind==="lend"?"صرف سلفة":"تحصيل سلفة"}</td><td>${money(x.amount)}</td><td>${esc(x.method)}</td><td>${esc(x.note||"—")}</td></tr>`).join("") : '<tr><td colspan="6" class="empty-state">لا توجد حركات مسجلة في هذه المعاينة.</td></tr>';
    mainContent.innerHTML = `
      <div class="notice notice-warning" role="note">نسخة تجريبية فقط: البيانات مؤقتة داخل الصفحة، ولا يتم حفظها في قاعدة البيانات أو التأثير على الخزنة أو أي أرصدة فعلية.</div>
      <section class="stats-grid section-gap">
        <article class="stat-card"><span>إجمالي السلف المصروفة</span><strong>${money(totalLent)}</strong></article>
        <article class="stat-card"><span>إجمالي ما تم تحصيله</span><strong>${money(totalPaid)}</strong></article>
        <article class="stat-card"><span>إجمالي المديونية المفتوحة</span><strong>${money(totalDue)}</strong></article>
      </section>
      <section class="content-card section-gap"><div class="section-heading"><div><p class="eyebrow">إدارة مستقلة</p><h2>سلف التجار المستحقة</h2><p class="muted">اختر نوع العملية؛ الصرف والتحصيل منفصلان تمامًا.</p></div></div>
      <div class="tabs-row"><button type="button" class="btn ${mode==="lend"?"btn-primary":"btn-outline"}" data-advance-mode="lend">＋ صرف سلفة</button><button type="button" class="btn ${mode==="collect"?"btn-primary":"btn-outline"}" data-advance-mode="collect">↙ تحصيل سلفة</button></div></section>
      ${lendForm}
      <section class="content-card section-gap"><div class="section-heading"><div><p class="eyebrow">الأرصدة المفتوحة</p><h2>التجار أصحاب المديونيات</h2></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>اسم التاجر</th><th>إجمالي السلف</th><th>المسدد</th><th>المديونية الحالية</th></tr></thead><tbody>${list}</tbody></table></div></section>
      <section class="content-card section-gap"><div class="section-heading"><div><p class="eyebrow">سجل كامل</p><h2>كشف حركة السلف</h2></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>التاجر</th><th>نوع الحركة</th><th>المبلغ</th><th>الطريقة</th><th>البيان</th></tr></thead><tbody>${ledger}</tbody></table></div><p class="muted">عند سداد التاجر بالكامل يختفي من قائمة المديونيات المفتوحة، وتظل حركاته محفوظة هنا للمراجعة.</p></section>`;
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
  function installNav() {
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
      history.push({trader,amount,kind:"lend",date:f.get("date"),method:f.get("method"),note:f.get("note")});
      render();
    }
    if(event.target.id==="advanceCollectForm"){
      event.preventDefault(); const f=new FormData(event.target); const trader=String(f.get("trader")||""), amount=Number(f.get("amount")), due=totals(trader).due;
      if(!trader||!Number.isFinite(amount)||amount<=0||amount>due){alert("تأكد من اختيار التاجر وأن مبلغ التحصيل لا يتجاوز المديونية الحالية.");return;}
      let left=amount;
      advances.filter(x=>x.trader===trader && x.amount>x.paid).forEach(x=>{if(left<=0)return;const part=Math.min(left,x.amount-x.paid);x.paid+=part;left-=part;});
      history.push({trader,amount,kind:"collect",date:f.get("date"),method:f.get("method"),note:"تحصيل سلفة"});
      selectedTrader=trader; render();
    }
  });
  document.addEventListener("DOMContentLoaded", installNav);
  if(document.readyState!=="loading") installNav();
})();