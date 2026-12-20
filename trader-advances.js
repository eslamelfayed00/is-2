(() => {
"use strict";
const API=()=>window.ISMotorsTraderAdvances;
const money=v=>Number(v||0).toLocaleString("en-EG",{maximumFractionDigits:2})+" ج.م";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>{const d=new Date();return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");};
const methods={cash:"نقدي",bank_transfer:"تحويل بنكي",instapay:"إنستا باي",check:"شيك",other:"أخرى"};
const methodOptions=()=>Object.entries(methods).map(([v,l])=>'<option value="'+v+'">'+l+'</option>').join("");
let rows=[],mode="disbursement",loading=false;
const disbursements=()=>rows.filter(x=>x.movement_type==="disbursement");
const collections=()=>rows.filter(x=>x.movement_type==="collection");
const commissionCollections=()=>rows.filter(x=>x.movement_type==="commission_collection");
function principalPaid(id){return collections().reduce((s,x)=>s+(x.allocations||[]).filter(a=>String(a.advance_id)===String(id)).reduce((n,a)=>n+Number(a.amount||0),0),0);}
function commissionPaid(id){return commissionCollections().filter(x=>String(x.related_advance_id)===String(id)).reduce((s,x)=>s+Number(x.amount||0),0);}
function principalDue(x){return Math.max(0,Number(x.amount||0)-principalPaid(x.id));}
function commissionDue(x){return Math.max(0,Number(x.commission_amount||0)-commissionPaid(x.id));}
function dueFor(name){return disbursements().filter(x=>x.trader_name===name).reduce((s,x)=>s+principalDue(x),0);}
function loanCarId(name){return "loan-car:"+String(name||"").trim().toLocaleLowerCase("ar").replace(/\\s+/g," ");}
function cars(){return [...new Map(disbursements().filter(x=>x.car_name).map(x=>[String(x.car_id||loanCarId(x.car_name)),{id:String(x.car_id||loanCarId(x.car_name)),name:String(x.car_name)}])).values()];}
function traders(){return [...new Set(disbursements().map(x=>String(x.trader_name||"").trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ar"));}
function carLoans(){
 const map=new Map();
 disbursements().forEach(x=>{
  const key=String(x.car_id||"__legacy__")+"::"+String(x.trader_name||"");
  if(!map.has(key))map.set(key,{key,car_id:x.car_id||null,car_name:x.car_name||"سلف سابقة غير مرتبطة بعربية",trader_name:x.trader_name,advances:[],total:0,paid:0,due:0});
  const group=map.get(key);group.advances.push(x);group.total+=Number(x.amount||0);group.paid+=principalPaid(x.id);group.due+=principalDue(x);
 });
 return [...map.values()].sort((a,b)=>(a.car_name||"").localeCompare(b.car_name||"","ar"));
}
function openTraders(){return [...new Set(disbursements().map(x=>x.trader_name))].filter(n=>dueFor(n)>.009).sort((a,b)=>a.localeCompare(b,"ar"));}
function openCommissionAdvances(){return disbursements().filter(x=>commissionDue(x)>.009).sort((a,b)=>(a.movement_date||"").localeCompare(b.movement_date||""));}
function installNav(){
 const nav=document.getElementById("mainNav");if(!nav||nav.querySelector('[data-view="traderAdvances"]'))return;
 const commission=nav.querySelector('[data-view="financeCommissions"]');if(!commission)return;
 const group=document.createElement("div");group.className="nav-group";
 group.innerHTML='<span class="nav-group-title">سلف التجار وعمولات التمويل</span><button class="nav-btn" type="button" data-view="traderAdvances"><span class="nav-symbol" aria-hidden="true">＋</span><span>سلف التجار المستحقة</span></button>';
 const old=commission.closest(".nav-group");
 if(old){const label=commission.querySelector("span:last-child");if(label)label.textContent="عمولات التمويل";group.appendChild(commission);old.parentNode.insertBefore(group,old.nextSibling);if(!old.querySelector(".nav-btn"))old.remove();}else nav.appendChild(group);
}
function styles(){
 if(document.getElementById("traderAdvanceStyles"))return;
 const style=document.createElement("style");style.id="traderAdvanceStyles";
 style.textContent='.tadv-notice{background:#eef7ff;border:1px solid #cfe5f7;color:#285678;border-radius:12px;padding:13px 16px;margin:0 0 16px;font-size:13px;line-height:1.8}.tadv-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:16px}.tadv-stat,.tadv-panel{background:var(--card-bg,#fff);border:1px solid var(--border-color,#e4eaf1);border-radius:15px;padding:17px;margin-bottom:16px}.tadv-stat span{display:block;color:var(--muted,#718096);font-size:13px}.tadv-stat strong{display:block;margin-top:7px;font-size:21px;color:var(--text,#18324b)}.tadv-tabs{display:flex;gap:9px;flex-wrap:wrap;margin:14px 0}.tadv-form{display:grid;gap:13px;margin-top:12px}.tadv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.tadv-form label{display:grid;gap:6px;font-size:13px;color:var(--muted,#64748b)}.tadv-form input,.tadv-form select{width:100%;min-height:42px;border:1px solid var(--border-color,#d9e2ec);border-radius:9px;padding:9px 11px;background:#fff;color:#20354a;font:inherit}.tadv-table-wrap{overflow:auto}.tadv-table{width:100%;border-collapse:collapse;min-width:690px}.tadv-table th,.tadv-table td{padding:11px 9px;border-bottom:1px solid var(--border-color,#e8edf3);text-align:right;font-size:13px}.tadv-table th{background:#f6f9fc;color:#63758a;font-weight:700}.tadv-empty{text-align:center;color:#7b8998;padding:20px}.tadv-edit,.tadv-delete{padding:5px 10px!important;font-size:12px!important}.tadv-delete{color:#b42318!important;border-color:#f2b8b5!important}.tadv-actions{display:flex;gap:6px;align-items:center}.tadv-subtitle{font-size:13px;color:var(--muted,#718096);margin:4px 0 12px}@media(max-width:850px){.tadv-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.tadv-stats,.tadv-grid{grid-template-columns:1fr}.tadv-panel{padding:13px}}';
 document.head.appendChild(style);
}
function formMarkup(){
 if(mode==="disbursement"){
  const carOpts=cars().map(c=>{const loan=carLoans().find(x=>String(x.car_id||"")===String(c.id));const extra=loan?" — إجمالي السلفة: "+money(loan.total)+"، متبقي "+money(loan.due):"";return '<option value="'+esc(c.name)+'">'+esc(c.name)+extra+'</option>';}).join("");
  return '<form id="traderAdvanceForm" class="tadv-form"><div class="tadv-grid"><label>اسم التاجر<input name="trader_name" list="traderAdvanceTraders" maxlength="120" required placeholder="اختر تاجرًا سابقًا أو اكتب اسم تاجر جديد"><datalist id="traderAdvanceTraders">'+traders().map(n=>'<option value="'+esc(n)+'">').join("")+'</datalist></label><label>العربية المرتبطة بالسلفة<input name="car_name" list="traderAdvanceCars" maxlength="160" required placeholder="اختر عربية سابقة أو اكتب اسم عربية جديدة"><datalist id="traderAdvanceCars">'+carOpts+'</datalist></label><label>أصل الدفعة الجديدة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label><label>عمولة الدفعة بالجنيه<input name="commission_amount" type="number" min="0" step="0.01" value="0" placeholder="0.00" dir="ltr"></label><label>تاريخ الصرف<input name="movement_date" type="date" required value="'+today()+'"></label><label>طريقة الصرف<select name="payment_method">'+methodOptions()+'</select></label></div><label>بيان / ملاحظات<input name="note" maxlength="500" placeholder="اختياري"></label><p class="tadv-subtitle">لو العربية عليها سلفة سابقة، الدفعة الجديدة تضاف إلى إجمالي سلفة نفس العربية. كل دفعة تظل محفوظة بتاريخها، والتحصيل يكون على إجمالي مديونية العربية.</p><button class="btn btn-primary" type="submit">إضافة دفعة للسلفة</button></form>';
 }
 if(mode==="collection"){
  const loans=carLoans().filter(x=>x.due>.009),opts=loans.map(x=>'<option value="'+esc(x.key)+'">'+esc(x.trader_name)+' — '+esc(x.car_name)+' — متبقي '+money(x.due)+'</option>').join("");
  return loans.length?'<form id="traderAdvanceForm" class="tadv-form"><div class="tadv-grid"><label>اختيار سلفة العربية<select name="loan_key" required><option value="">اختر التاجر والعربية</option>'+opts+'</select></label><label>مبلغ تحصيل أصل السلفة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label><label>تاريخ التحصيل<input name="movement_date" type="date" required value="'+today()+'"></label><label>طريقة التحصيل<select name="payment_method">'+methodOptions()+'</select></label></div><label>بيان / ملاحظات<input name="note" maxlength="500" placeholder="اختياري"></label><button class="btn btn-primary" type="submit">حفظ تحصيل أصل السلفة</button></form>':'<p class="muted">لا توجد مديونيات سلف مفتوحة للتحصيل حاليًا.</p>';
 }
 const advances=openCommissionAdvances(),opts=advances.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.trader_name)+' — '+esc(x.movement_date)+' — عمولة متبقية '+money(commissionDue(x))+'</option>').join("");
 return advances.length?'<form id="traderAdvanceForm" class="tadv-form"><div class="tadv-grid"><label>السلفة المطلوب تحصيل عمولتها<select name="related_advance_id" required><option value="">اختر السلفة</option>'+opts+'</select></label><label>مبلغ تحصيل العمولة بالجنيه<input name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" dir="ltr"></label><label>تاريخ التحصيل<input name="movement_date" type="date" required value="'+today()+'"></label><label>طريقة التحصيل<select name="payment_method">'+methodOptions()+'</select></label></div><label>بيان / ملاحظات<input name="note" maxlength="500" placeholder="اختياري"></label><p class="tadv-subtitle">تحصيل العمولة منفصل تمامًا عن تحصيل أصل السلفة، ويُسجل كربح مستقل من السلف فقط.</p><button class="btn btn-primary" type="submit">حفظ تحصيل عمولة السلفة</button></form>':'<p class="muted">لا توجد عمولات سلف متبقية للتحصيل حاليًا.</p>';
}
function render(){
 const host=document.getElementById("mainContent");if(!host)return;
 const lent=disbursements().reduce((s,x)=>s+Number(x.amount||0),0);
 const principalCollected=collections().reduce((s,x)=>s+Number(x.amount||0),0);
 const principalOutstanding=disbursements().reduce((s,x)=>s+principalDue(x),0);
 const commissionsCollected=commissionCollections().reduce((s,x)=>s+Number(x.amount||0),0);
 const commissionsOutstanding=disbursements().reduce((s,x)=>s+commissionDue(x),0);
 const loans=carLoans().filter(x=>x.due>.009);
 const balances=loans.length?loans.map(x=>'<tr><td>'+esc(x.trader_name)+'</td><td>'+esc(x.car_name)+'</td><td>'+money(x.total)+'</td><td>'+money(x.paid)+'</td><td><strong>'+money(x.due)+'</strong></td></tr>').join(""):'<tr><td colspan="5" class="tadv-empty">لا توجد مديونيات أصل سلفة مفتوحة.</td></tr>';
 const commissionRows=openCommissionAdvances().length?openCommissionAdvances().map(x=>'<tr><td>'+esc(x.trader_name)+'</td><td>'+esc(x.movement_date)+'</td><td>'+money(x.commission_amount)+'</td><td>'+money(commissionPaid(x.id))+'</td><td><strong>'+money(commissionDue(x))+'</strong></td></tr>').join(""):'<tr><td colspan="5" class="tadv-empty">لا توجد عمولات سلف مستحقة.</td></tr>';
 const ledger=rows.length?[...rows].sort((a,b)=>(b.movement_date||"").localeCompare(a.movement_date||"")||(b.created_at||"").localeCompare(a.created_at||"")).map(x=>{
  const label=x.movement_type==="disbursement"?"صرف سلفة":x.movement_type==="collection"?"تحصيل أصل السلفة":"تحصيل عمولة سلفة";
  const detail=x.movement_type==="disbursement"?"دفعة على السلفة — عمولة محددة: "+money(x.commission_amount):x.movement_type==="commission_collection"?"مرتبطة بسلفة: "+esc(x.related_advance_id||""):"تحصيل من سلفة العربية";
  return '<tr><td>'+esc(x.movement_date)+'</td><td>'+esc(x.trader_name)+'</td><td>'+esc(x.car_name||"غير مرتبطة بعربية")+'</td><td>'+label+'</td><td>'+money(x.amount)+'</td><td>'+detail+'</td><td>'+esc(methods[x.payment_method]||x.payment_method)+'</td><td>'+esc(x.note||"—")+'</td><td><div class="tadv-actions"><button class="btn btn-outline tadv-edit" type="button" data-tadv-edit="'+esc(x.id)+'">تعديل</button> <button class="btn btn-outline tadv-delete" type="button" data-tadv-delete="'+esc(x.id)+'">حذف</button></div></td></tr>';
 }).join(""):'<tr><td colspan="9" class="tadv-empty">لا توجد حركات مسجلة حتى الآن.</td></tr>';
 host.innerHTML='<div class="tadv-notice">دفتر مستقل للسلف. صرف أصل السلفة يخصم من الخزنة والسيولة المتاحة حسب طريقة الصرف، وتحصيل الأصل يعيدهما. عمولة السلفة لا تدخل الخزنة أو الأرباح المحققة إلا عند تحصيلها في عملية مستقلة. الشيكات لا تدخل السيولة المتاحة حتى تحصيلها. لا يتم تعديل حركات أو معادلات المعرض الأخرى.</div><section class="tadv-stats"><article class="tadv-stat"><span>إجمالي أصل السلف المصروفة</span><strong>'+money(lent)+'</strong></article><article class="tadv-stat"><span>إجمالي أصل السلف المحصل</span><strong>'+money(principalCollected)+'</strong></article><article class="tadv-stat"><span>المتبقي من أصل السلف</span><strong>'+money(principalOutstanding)+'</strong></article><article class="tadv-stat"><span>عمولات السلف المحصلة</span><strong>'+money(commissionsCollected)+'</strong></article></section><section class="panel tadv-panel"><div class="section-heading"><div><p class="eyebrow">إدارة مستقلة</p><h2>سلف التجار المستحقة</h2><p class="muted">أصل السلفة والعمولة لكل منهما حساب وحركة منفصلة.</p></div></div><div class="tadv-tabs"><button type="button" class="btn '+(mode==="disbursement"?"btn-primary":"btn-outline")+'" data-tadv-mode="disbursement">＋ صرف سلفة</button><button type="button" class="btn '+(mode==="collection"?"btn-primary":"btn-outline")+'" data-tadv-mode="collection">↙ تحصيل أصل السلفة</button><button type="button" class="btn '+(mode==="commission_collection"?"btn-primary":"btn-outline")+'" data-tadv-mode="commission_collection">تحصيل عمولة سلفة</button></div>'+formMarkup()+'</section><section class="panel tadv-panel"><div class="section-heading"><h2>التجار أصحاب المديونيات المفتوحة</h2></div><div class="tadv-table-wrap"><table class="tadv-table"><thead><tr><th>التاجر</th><th>العربية</th><th>إجمالي الدفعات</th><th>المسدد</th><th>المتبقي</th></tr></thead><tbody>'+balances+'</tbody></table></div></section><section class="panel tadv-panel"><div class="section-heading"><h2>العمولات المستحقة من السلف</h2></div><div class="tadv-table-wrap"><table class="tadv-table"><thead><tr><th>التاجر</th><th>تاريخ السلفة</th><th>العمولة المحددة</th><th>العمولة المحصلة</th><th>المتبقي من العمولة</th></tr></thead><tbody>'+commissionRows+'</tbody></table></div><p class="tadv-subtitle">إجمالي العمولات المتبقية: '+money(commissionsOutstanding)+'</p></section><section class="panel tadv-panel"><div class="section-heading"><h2>كشف حركة السلف والعمولات</h2><button type="button" class="btn btn-outline btn-small" id="tadvRefresh">تحديث</button></div><div class="tadv-table-wrap"><table class="tadv-table"><thead><tr><th>التاريخ</th><th>التاجر</th><th>العربية</th><th>نوع الحركة</th><th>المبلغ</th><th>التفاصيل</th><th>الطريقة</th><th>البيان</th><th>إجراء</th></tr></thead><tbody>'+ledger+'</tbody></table></div><p class="muted">كل عربية لها سلفة مجمعة مستقلة؛ الدفعات الإضافية والتحصيلات تظهر في كشف العربية نفسها، ولا تختلط بسلف عربيات أخرى. وتظل العمولة مستقلة حتى تحصيلها.</p></section>'+(loading?'<p class="muted">جارٍ تحميل الحركات المحفوظة...</p>':"");
}
async function refresh(){
 if(!API()||!API().isAdmin())throw new Error("هذه الشاشة متاحة للإدارة فقط.");
 loading=true;render();try{rows=await API().load();}finally{loading=false;render();}
}
function promptEdit(row){
 const ask=(label,value)=>{const x=prompt(label,value??"");return x===null?null:x.trim();};
 if(row.movement_type==="commission_collection"){
  const amountText=ask("مبلغ تحصيل العمولة بالجنيه",String(row.amount));if(amountText===null)return null;
  const amount=Number(amountText);if(!Number.isFinite(amount)||amount<=0)throw new Error("أدخل مبلغًا صحيحًا أكبر من صفر.");
  const date=ask("التاريخ (YYYY-MM-DD)",row.movement_date);if(date===null)return null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("أدخل التاريخ بصيغة YYYY-MM-DD.");
  const method=ask("طريقة الحركة: cash / bank_transfer / instapay / check / other",row.payment_method);if(method===null)return null;
  if(!Object.prototype.hasOwnProperty.call(methods,method))throw new Error("طريقة الحركة غير صحيحة.");
  const note=ask("البيان / الملاحظات",row.note||"");if(note===null)return null;
  return {id:row.id,movement_type:row.movement_type,trader_name:row.trader_name,amount,movement_date:date,payment_method:method,note,related_advance_id:row.related_advance_id,car_id:row.car_id||null,car_name:row.car_name||"سلف سابقة غير مرتبطة بعربية"};
 }
 const trader=ask("اسم التاجر",row.trader_name);if(trader===null||!trader)return null;
 const amountText=ask("المبلغ بالجنيه",String(row.amount));if(amountText===null)return null;
 const amount=Number(amountText);if(!Number.isFinite(amount)||amount<=0)throw new Error("أدخل مبلغًا صحيحًا أكبر من صفر.");
 const date=ask("التاريخ (YYYY-MM-DD)",row.movement_date);if(date===null)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("أدخل التاريخ بصيغة YYYY-MM-DD.");
 const method=ask("طريقة الحركة: cash / bank_transfer / instapay / check / other",row.payment_method);if(method===null)return null;
 if(!Object.prototype.hasOwnProperty.call(methods,method))throw new Error("طريقة الحركة غير صحيحة.");
 const note=ask("البيان / الملاحظات",row.note||"");if(note===null)return null;
 let commission_amount=0;
 if(row.movement_type==="disbursement"){
  const commissionText=ask("عمولة السلفة بالجنيه",String(row.commission_amount||0));if(commissionText===null)return null;
  commission_amount=Number(commissionText);if(!Number.isFinite(commission_amount)||commission_amount<0)throw new Error("أدخل عمولة صحيحة (صفر أو أكثر).");
 }
 return {id:row.id,movement_type:row.movement_type,trader_name:trader,amount,movement_date:date,payment_method:method,note,commission_amount,car_id:row.car_id||null,car_name:row.car_name||"سلف سابقة غير مرتبطة بعربية"};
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
 const del=event.target.closest("[data-tadv-delete]");
 if(del){
  const row=rows.find(x=>x.id===del.dataset.tadvDelete);if(!row)return;
  const label=row.movement_type==="disbursement"?"صرف سلفة":row.movement_type==="collection"?"تحصيل أصل السلفة":"تحصيل عمولة سلفة";
  const warning=row.movement_type==="disbursement"?"\\nإذا كان على السلفة تحصيل أصل أو عمولة فلن يسمح النظام بحذفها.": "";
  if(!confirm("هل أنت متأكد من حذف حركة "+label+" للتاجر "+row.trader_name+" بمبلغ "+money(row.amount)+"؟"+warning+"\\nسيتم عكس قيد الخزنة المرتبط تلقائيًا إن وجد."))return;
  try{await API().remove(row.id);rows=await API().load();render();alert("تم حذف الحركة بنجاح.");}
  catch(e){alert(e.message||"تعذر حذف الحركة.");}return;
 }
 const edit=event.target.closest("[data-tadv-edit]");
 if(edit){
  const row=rows.find(x=>x.id===edit.dataset.tadvEdit);if(!row)return;
  try{const payload=promptEdit(row);if(!payload)return;await API().save(payload);rows=await API().load();render();alert("تم حفظ التعديل في قاعدة البيانات.");}
  catch(e){alert(e.message||"تعذر حفظ التعديل.");}return;
 }
},true);
document.addEventListener("submit",async event=>{
 if(event.target.id!=="traderAdvanceForm")return;
 event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();const form=event.target,data=new FormData(form);
 const payload={movement_type:mode,trader_name:"",amount:Number(data.get("amount")),movement_date:String(data.get("movement_date")||""),payment_method:String(data.get("payment_method")||"cash"),note:String(data.get("note")||"").trim(),commission_amount:0,related_advance_id:null};
 if(mode==="disbursement"){
  payload.trader_name=String(data.get("trader_name")||"").trim();
  payload.commission_amount=Number(data.get("commission_amount")||0);
  payload.car_name=String(data.get("car_name")||"").trim().replace(/\\s+/g," ");
  payload.car_id=payload.car_name?loanCarId(payload.car_name):"";
 }else if(mode==="collection"){
  const loan=carLoans().find(x=>x.key===String(data.get("loan_key")||""));
  payload.trader_name=loan?loan.trader_name:"";
  payload.car_id=loan?loan.car_id:null;
  payload.car_name=loan?loan.car_name:"";
 }else{
  payload.movement_type="commission_collection";
  payload.related_advance_id=String(data.get("related_advance_id")||"");
  const advance=disbursements().find(x=>String(x.id)===payload.related_advance_id);
  payload.trader_name=advance?advance.trader_name:"";
  payload.car_id=advance?advance.car_id||null:null;
  payload.car_name=advance?advance.car_name||"سلف سابقة غير مرتبطة بعربية":"";
 }
 if(!payload.trader_name||payload.trader_name.length<2||!Number.isFinite(payload.amount)||payload.amount<=0||!payload.movement_date||!Number.isFinite(payload.commission_amount)||payload.commission_amount<0||(mode==="commission_collection"&&!payload.related_advance_id)||((mode==="disbursement"||mode==="collection")&&!payload.car_name)||(mode==="disbursement"&&!payload.car_id)){alert("راجع اسم التاجر والعربية والمبلغ والتاريخ والعمولة.");return;}
 const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
 try{await API().save(payload);rows=await API().load();render();alert(mode==="disbursement"?"تم حفظ صرف السلفة بنجاح.":mode==="collection"?"تم حفظ تحصيل أصل السلفة بنجاح.":"تم حفظ تحصيل عمولة السلفة بنجاح.");}
 catch(e){alert(e.message||"تعذر حفظ الحركة.");if(button)button.disabled=false;}
},true);
document.addEventListener("DOMContentLoaded",()=>{installNav();styles();});
if(document.readyState!=="loading"){installNav();styles();}
})();