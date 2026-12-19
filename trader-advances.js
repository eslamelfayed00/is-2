(() => {
"use strict";
const API=()=>window.ISMotorsTraderAdvances;
const money=v=>Number(v||0).toLocaleString("en-EG",{maximumFractionDigits:2})+" ج.م";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const methods={cash:"نقدي",bank_transfer:"تحويل بنكي",instapay:"إنستا باي",check:"شيك",other:"أخرى"};
let rows=[],mode="disbursement",loading=false;
function dueFor(name){
 const lent=rows.filter(x=>x.movement_type==="disbursement"&&x.trader_name===name).reduce((s,x)=>s+Number(x.amount),0);
 const paid=rows.filter(x=>x.movement_type==="collection").reduce((s,x)=>s+(x.allocations||[]).filter(a=>{const d=rows.find(z=>z.id===a.advance_id);return d&&d.trader_name===name;}).reduce((n,a)=>n+Number(a.amount||0),0),0);
 return Math.max(0,lent-paid);
}
function openTraders(){return [...new Set(rows.filter(x=>x.movement_type==="disbursement").map(x=>x.trader_name))].filter(n=>dueFor(n)>.009).sort((a,b)=>a.localeCompare(b,"ar"));}
function installNav(){
 const nav=document.getElementById("mainNav");if(!nav||nav.querySelector('[data-view="traderAdvances"]'))return;
 const commission=nav.querySelector('[data-view="financeCommissions"]');if(!commission)return;
 const group=document.createElement("div");group.className="nav-group";
 group.innerHTML='<span class="nav-group-title">سلف التجار وعمولات التمويل</span><button class="nav-btn" type="button" data-view="traderAdvances"><span class="nav-symbol" aria-hidden="true">＋</span><span>سلف التجار المستحقة</span></button>';
 const old=commission.closest(".nav-group");
 if(old){commission.querySelector("span:last-child").textContent="عمولات التمويل";group.appendChild(commission);old.parentNode.insertBefore(group,old.nextSibling);if(!old.querySelector(".nav-btn"))old.remove();}else nav.appendChild(group);
}
function styles(){
 if(document.getElementById("traderAdvanceStyles"))return;
 const style=document.createElement("style");style.id="traderAdvanceStyles";
 style.textContent='.tadv-notice{background:#eef7ff;border:1px solid #cfe5f7;color:#285678;border-radius:12px;padding:13px 16px;margin:0 0 16px;font-size:13px}.tadv-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin-bottom:16px}.tadv-stat,.tadv-panel{background:var(--card-bg,#fff);border:1px solid var(--border-color,#e4eaf1);border-radius:15px;padding:17px;margin-bottom:16px}.tadv-stat span{display:block;color:var(--muted,#718096);font-size:13px}.tadv-stat strong{display:block;margin-top:7px;font-size:23px;color:var(--text,#18324b)}.tadv-tabs{display:flex;gap:9px;flex-wrap:wrap;margin:14px 0}.tadv-form{display:grid;gap:13px;margin-top:12px}.tadv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.tadv-form label{display:grid;gap:6px;font-size:13px;color:var(--muted,#64748b)}.tadv-form input,.tadv-form select{width:100%;min-height:42px;border:1px solid var(--border-color,#d9e2ec);border-radius:9px;padding:9px 11px;background:#fff;color:#20354a;font:inherit}.tadv-table-wrap{overflow:auto}.tadv-table{width:100%;border-collapse:collapse;min-width:650px}.tadv-table th,.tadv-table td{padding:11px 9px;border-bottom:1px solid var(--border-color,#e8edf3);text-align:right;font-size:13px}.tadv-table th{background:#f6f9fc;color:#63758a;font-weight:700}.tadv-empty{text-align:center;color:#7b8998;padding:20px}.tadv-edit{padding:5px 10px!important;font-size:12px!important}@media(max-width:700px){.tadv-stats,.tadv-grid{grid-template-columns:1fr}.tadv-panel{padding:13px}}';
 document.head.appendChild(style);
}
function render(){
 const host=document.getElementById("mainContent");if(!host)return;
 const traders=openTraders();
 const lent=rows.filter(x=>x.movement_type==="disbursement").reduce((s,x)=>s+Number(x.amount),0);
 const collected=rows.filter(x=>x.movement_type==="collection").reduce((s,x)=>s+Number(x.amount),0);
 const due=traders.reduce((s,n)=>s+dueFor(n),0);
 let form="";
 if(mode==="disbursement"){
  form='<form id="traderAdvanceForm" class="tadv-form"><div class="tadv-grid"><label>اسم التاجر<input name="trader_name" maxlength="120" required placeholder="اكتب اسم التاجر"></label><label>مبلغ السلفة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label><label>تاريخ الصرف<input name="movement_date" type="date" required value="'+today()+'"></label><label>طريقة الصرف<select name="payment_method"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="instapay">إنستا باي</option><option value="check">شيك</option><option value="other">أخرى</option></select></label></div><label>بيان / ملاحظات<input name="note" maxlength="500" placeholder="اختياري"></label><button class="btn btn-primary" type="submit">حفظ صرف السلفة</button></form>';
 }else{
  const opts=traders.map(n=>'<option value="'+esc(n)+'">'+esc(n)+' — '+money(dueFor(n))+'</option>').join("");
  form=traders.length?'<form id="traderAdvanceForm" class="tadv-form"><div class="tadv-grid"><label>اختيار التاجر صاحب المديونية<select name="trader_name" required><option value="">اختر التاجر</option>'+opts+'</select></label><label>مبلغ التحصيل بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label><label>تاريخ التحصيل<input name="movement_date" type="date" required value="'+today()+'"></label><label>طريقة التحصيل<select name="payment_method"><option value="cash">نقدي</option><option value="bank_transfer">تحويل بنكي</option><option value="instapay">إنستا باي</option><option value="check">شيك</option><option value="other">أخرى</option></select></label></div><label>بيان / ملاحظات<input name="note" maxlength="500" placeholder="اختياري"></label><button class="btn btn-primary" type="submit">حفظ تحصيل السلفة</button></form>':'<p class="muted">لا توجد مديونيات مفتوحة للتحصيل حاليًا.</p>';
 }
 const balances=traders.length?traders.map(n=>{
  const lentN=rows.filter(x=>x.movement_type==="disbursement"&&x.trader_name===n).reduce((s,x)=>s+Number(x.amount),0);
  return '<tr><td>'+esc(n)+'</td><td>'+money(lentN)+'</td><td>'+money(lentN-dueFor(n))+'</td><td><strong>'+money(dueFor(n))+'</strong></td></tr>';
 }).join(""):'<tr><td colspan="4" class="tadv-empty">لا توجد مديونيات مفتوحة.</td></tr>';
 const ledger=rows.length?[...rows].sort((a,b)=>(b.movement_date||"").localeCompare(a.movement_date||"")||(b.created_at||"").localeCompare(a.created_at||"")).map(x=>'<tr><td>'+esc(x.movement_date)+'</td><td>'+esc(x.trader_name)+'</td><td>'+(x.movement_type==="disbursement"?"صرف سلفة":"تحصيل سلفة")+'</td><td>'+money(x.amount)+'</td><td>'+esc(methods[x.payment_method]||x.payment_method)+'</td><td>'+esc(x.note||"—")+'</td><td><button class="btn btn-outline tadv-edit" type="button" data-tadv-edit="'+esc(x.id)+'">تعديل</button></td></tr>').join(""):'<tr><td colspan="7" class="tadv-empty">لا توجد حركات مسجلة حتى الآن.</td></tr>';
 host.innerHTML='<div class="tadv-notice">دفتر مستقل للسلف: الحركات محفوظة في قاعدة البيانات وتظهر بعد إعادة تحميل الموقع. لا يتم تسجيلها في دفتر الخزينة ولا تؤثر على السيولة أو أرباح المعرض.</div><section class="tadv-stats"><article class="tadv-stat"><span>إجمالي السلف المصروفة</span><strong>'+money(lent)+'</strong></article><article class="tadv-stat"><span>إجمالي التحصيلات</span><strong>'+money(collected)+'</strong></article><article class="tadv-stat"><span>إجمالي المديونية المفتوحة</span><strong>'+money(due)+'</strong></article></section><section class="panel tadv-panel"><div class="section-heading"><div><p class="eyebrow">إدارة مستقلة</p><h2>سلف التجار المستحقة</h2><p class="muted">الصرف والتحصيل عمليتان منفصلتان، وكل حركة لها سجل مستقل.</p></div></div><div class="tadv-tabs"><button type="button" class="btn '+(mode==="disbursement"?"btn-primary":"btn-outline")+'" data-tadv-mode="disbursement">＋ صرف سلفة</button><button type="button" class="btn '+(mode==="collection"?"btn-primary":"btn-outline")+'" data-tadv-mode="collection">↙ تحصيل سلفة</button></div>'+form+'</section><section class="panel tadv-panel"><div class="section-heading"><h2>التجار أصحاب المديونيات المفتوحة</h2></div><div class="tadv-table-wrap"><table class="tadv-table"><thead><tr><th>التاجر</th><th>إجمالي السلف</th><th>المسدد</th><th>المتبقي</th></tr></thead><tbody>'+balances+'</tbody></table></div></section><section class="panel tadv-panel"><div class="section-heading"><h2>كشف حركة السلف</h2><button type="button" class="btn btn-outline btn-small" id="tadvRefresh">تحديث</button></div><div class="tadv-table-wrap"><table class="tadv-table"><thead><tr><th>التاريخ</th><th>التاجر</th><th>نوع الحركة</th><th>المبلغ</th><th>الطريقة</th><th>البيان</th><th>إجراء</th></tr></thead><tbody>'+ledger+'</tbody></table></div><p class="muted">عند سداد المديونية بالكامل يختفي التاجر من قائمة المستحقات المفتوحة، وتظل كل الحركات محفوظة في الكشف.</p></section>'+(loading?'<p class="muted">جارٍ تحميل الحركات المحفوظة...</p>':"");
}
async function refresh(){
 if(!API()||!API().isAdmin())throw new Error("هذه الشاشة متاحة للإدارة فقط.");
 loading=true;render();try{rows=await API().load();}finally{loading=false;render();}
}
function promptEdit(row){
 const ask=(label,value)=>{const x=prompt(label,value??"");return x===null?null:x.trim();};
 const trader=ask("اسم التاجر",row.trader_name);if(trader===null||!trader)return null;
 const amountText=ask("المبلغ بالجنيه",String(row.amount));if(amountText===null)return null;
 const amount=Number(amountText);if(!Number.isFinite(amount)||amount<=0)throw new Error("أدخل مبلغًا صحيحًا أكبر من صفر.");
 const date=ask("التاريخ (YYYY-MM-DD)",row.movement_date);if(date===null)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("أدخل التاريخ بصيغة YYYY-MM-DD.");
 const method=ask("طريقة الحركة: cash / bank_transfer / instapay / check / other",row.payment_method);if(method===null)return null;
 if(!Object.prototype.hasOwnProperty.call(methods,method))throw new Error("طريقة الحركة غير صحيحة.");
 const note=ask("البيان / الملاحظات",row.note||"");if(note===null)return null;
 return {id:row.id,movement_type:row.movement_type,trader_name:trader,amount,movement_date:date,payment_method:method,note};
}
document.addEventListener("click",async event=>{
 const nav=event.target.closest('[data-view="traderAdvances"]');
 if(nav){
  event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
  if(!API()||!API().isAdmin()){alert("هذه الشاشة متاحة للإدارة فقط.");return;}
  document.querySelectorAll(".nav-btn").forEach(x=>x.classList.toggle("active",x===nav));
  const title=document.getElementById("pageTitle");if(title)title.textContent="سلف التجار المستحقة";
  const host=document.getElementById("mainContent");host.innerHTML='<p class="muted">جارٍ تحميل دفتر السلف...</p>';
  try{await refresh();}catch(e){host.innerHTML='<div class="panel">'+esc(e.message||"تعذر تحميل دفتر السلف.")+'</div>';}return;
 }
 if(event.target.closest("#tadvRefresh")){try{await refresh();}catch(e){alert(e.message);}return;}
 const tab=event.target.closest("[data-tadv-mode]");if(tab){mode=tab.dataset.tadvMode;render();return;}
 const edit=event.target.closest("[data-tadv-edit]");
 if(edit){
  const row=rows.find(x=>x.id===edit.dataset.tadvEdit);if(!row)return;
  try{const payload=promptEdit(row);if(!payload)return;await API().save(payload);rows=await API().load();render();alert("تم حفظ التعديل في قاعدة البيانات.");}
  catch(e){alert(e.message||"تعذر حفظ التعديل.");}return;
 }
},true);
document.addEventListener("submit",async event=>{
 if(event.target.id!=="traderAdvanceForm")return;
 event.preventDefault();const form=event.target,data=new FormData(form);
 const payload={movement_type:mode,trader_name:String(data.get("trader_name")||"").trim(),amount:Number(data.get("amount")),movement_date:String(data.get("movement_date")||""),payment_method:String(data.get("payment_method")||"cash"),note:String(data.get("note")||"").trim()};
 if(!payload.trader_name||payload.trader_name.length<2||!Number.isFinite(payload.amount)||payload.amount<=0||!payload.movement_date){alert("راجع اسم التاجر والمبلغ والتاريخ.");return;}
 const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
 try{await API().save(payload);rows=await API().load();render();alert(mode==="disbursement"?"تم حفظ صرف السلفة بنجاح.":"تم حفظ التحصيل بنجاح.");}
 catch(e){alert(e.message||"تعذر حفظ الحركة.");if(button)button.disabled=false;}
});
document.addEventListener("DOMContentLoaded",()=>{installNav();styles();});
if(document.readyState!=="loading"){installNav();styles();}
})();