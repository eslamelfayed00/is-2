/* ISLAM RAAFAT AL-FAYED MOTORS Accounting & Administration Portal
   Uses the public Supabase publishable key only. Row-level security remains the authority.
*/
(function () {
  "use strict";
  const CONFIG = {
    url: "https://xnogogvdxforrpdijuuu.supabase.co",
    publishableKey: "sb_publishable_Hgm9b9fTqPS9RWm7QGdeJA_dx4FBZ0m"
  };
  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    const bootScreen = document.getElementById("bootScreen");
    const loginScreen = document.getElementById("loginScreen");
    const loginError = document.getElementById("loginError");
    if (bootScreen) bootScreen.hidden = true;
    if (loginScreen) loginScreen.hidden = false;
    if (loginError) loginError.textContent = "تعذر تحميل مكتبة الاتصال. حدّث الصفحة أو جرّب بعد قليل؛ لم يتم تغيير أي بيانات.";
    return;
  }
  const nativeAuthStorage = window.ISMotorsAuthStorage;
  const authStorage = nativeAuthStorage ? {
    getItem: async (key) => {
      try {
        const secureValue = nativeAuthStorage.getItem(key);
        if (secureValue !== null && secureValue !== undefined) return secureValue;
      } catch (_) {}
      try {
        const legacyValue = window.localStorage.getItem(key);
        if (legacyValue !== null) {
          try {
            if (nativeAuthStorage.setItem(key, legacyValue)) window.localStorage.removeItem(key);
          } catch (_) {}
        }
        return legacyValue;
      } catch (_) { return null; }
    },
    setItem: async (key, value) => {
      try {
        if (nativeAuthStorage.setItem(key, value)) {
          try { window.localStorage.removeItem(key); } catch (_) {}
          return;
        }
      } catch (_) {}
      window.localStorage.setItem(key, value);
    },
    removeItem: async (key) => {
      try { nativeAuthStorage.removeItem(key); } catch (_) {}
      try { window.localStorage.removeItem(key); } catch (_) {}
    }
  } : window.localStorage;
  // Track outstanding Supabase writes so a timeout never abandons an in-flight
  // database/storage/function request while the UI is being signed out.
  const pendingApiRequests = new Set();
  const nativeFetch = window.fetch.bind(window);
  window.fetch = function(input, init) {
    const requestUrl = typeof input === "string" ? input : (input && input.url) || "";
    const requestMethod = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    const isSupabaseWrite = String(requestUrl).startsWith(CONFIG.url) &&
      /\/(rest\/v1|storage\/v1\/object|functions\/v1)\//.test(String(requestUrl)) &&
      ["POST","PUT","PATCH","DELETE"].includes(requestMethod);
    const request = nativeFetch(input, init);
    if (isSupabaseWrite) {
      pendingApiRequests.add(request);
      request.then(() => pendingApiRequests.delete(request), () => pendingApiRequests.delete(request));
    }
    return request;
  };
  async function waitForPendingApiRequests() {
    let warned = false, quietSince = 0;
    const warningAt = Date.now() + 15000;
    while (true) {
      if (pendingApiRequests.size || saving) {
        quietSince = 0;
      } else if (!quietSince) {
        quietSince = Date.now();
      } else if (Date.now() - quietSince >= 500) {
        return;
      }
      if (!warned && Date.now() >= warningAt) {
        warned = true;
        try {
          const message = document.querySelector("#bootScreen .muted");
          if (message) message.textContent = "جارٍ إكمال عملية الحفظ الجارية بأمان قبل إنهاء الجلسة...";
        } catch (_) {}
      }
      const pending = Array.from(pendingApiRequests);
      if (pending.length) {
        await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, 200))]);
      } else {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }
  }
  const db = window.supabase.createClient(CONFIG.url, CONFIG.publishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: authStorage }
  });

  // Isolated trader advances: the RPC writes a dedicated cashbook source and never edits showroom records.
  window.ISMotorsTraderAdvances = {
    isAdmin: () => role === "admin",
    cars: () => (state.cars || []).filter(car => car && car.id).map(car => ({id:String(car.id), name:String(car.model || car.name || "سيارة")})),
    load: async () => {
      if (role !== "admin" || !session || !session.user) throw new Error("هذه الشاشة متاحة للإدارة فقط.");
      const result = await db.from("trader_advance_movements").select("*")
        .eq("user_id", session.user.id)
        .order("movement_date", {ascending:false}).order("created_at", {ascending:false});
      if (result.error) throw result.error;
      return result.data || [];
    },
    save: async (row) => {
      if (role !== "admin" || !session || !session.user) throw new Error("لا توجد صلاحية للحفظ.");
      const result = await db.rpc("save_trader_advance_movement_for_car", {
        p_id: row.id || null,
        p_movement_type: row.movement_type,
        p_trader_name: row.trader_name,
        p_amount: Number(row.amount),
        p_movement_date: row.movement_date,
        p_payment_method: row.payment_method,
        p_note: row.note || "",
        p_commission_amount: Number(row.commission_amount || 0),
        p_related_advance_id: row.related_advance_id || null,
        p_car_id: row.car_id || null,
        p_car_name: row.car_name || null
      });
      if (result.error) throw result.error;
      return result.data;
    },
    remove: async (id) => {
      if (role !== "admin" || !session || !session.user) throw new Error("لا توجد صلاحية للحذف.");
      const result = await db.rpc("delete_trader_advance_movement", { p_id: id });
      if (result.error) throw result.error;
      return true;
    }
  };
  const $ = (id) => document.getElementById(id);
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const today = () => {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  };
  const pickDateFromCalendar = (title, initialDate) => new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "editor-dialog";
    dialog.style.maxWidth = "420px";
    dialog.innerHTML = '<form method="dialog" class="form-stack" style="padding:20px;text-align:right"><h3>' + esc(title) + '</h3><label>اختر التاريخ من التقويم<input name="selectedDate" type="date" required style="width:100%;margin-top:8px"></label><div class="form-actions"><button type="button" class="btn btn-outline" data-calendar-cancel>إلغاء</button><button type="submit" class="btn btn-primary">تأكيد التاريخ</button></div></form>';
    const input = dialog.querySelector('input[type="date"]');
    input.value = /^\d{4}-\d{2}-\d{2}$/.test(String(initialDate || "")) ? initialDate : today();
    document.body.appendChild(dialog);
    const finish = value => { dialog.close(); dialog.remove(); resolve(value); };
    dialog.querySelector("[data-calendar-cancel]").addEventListener("click", () => finish(null));
    dialog.addEventListener("close", () => { if (dialog.isConnected) { dialog.remove(); resolve(null); } }, { once: true });
    dialog.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      if (!input.value) return;
      finish(input.value);
    });
    dialog.showModal();
  });
  const num = (value) => {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return 0;
    const normalized = raw
      .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
      .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
      .replace(/\u066B/g, ".")
      .replace(/[\u066C,\s\u00A0]/g, "");
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  };
  const money = (value) => num(value).toLocaleString("en-US", {minimumFractionDigits: 2, maximumFractionDigits: 2}) + (uiLanguage==="en" ? " EGP" : " ج.م");
  const esc = (value) => String(value == null ? "" : value).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const dateText = (value) => value ? esc(value) : "—";
  const makeId = () => "row_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8);

  let uiLanguage="ar";
  try{const saved=window.localStorage.getItem("is-motors-language");if(saved==="en"||saved==="ar")uiLanguage=saved;}catch(_){}
  const LANGUAGE_PAIRS=[["نظام الإدارة والحسابات","Management & Accounts System"],["نظام الإدارة المالية","Financial Management System"],["إدارة المعرض والحسابات","Showroom & Accounts Management"],["اتصال مشفّر بقاعدة البيانات السحابية","Encrypted cloud database connection"],["جاري الاتصال بالنظام وقاعدة البيانات...","Connecting to the system and database..."],["جارٍ التحقق من صلاحية الحساب...","Checking account permissions..."],["اختر القسم الذي تريد إدارته","Choose the section you want to manage"],["القائمة الرئيسية","Main Menu"],["نظرة عامة","Overview"],["إدارة المعرض","Showroom"],["الحسابات والشركاء","Accounts & Partners"],["التشغيل والرقابة","Operations & Control"],["لوحة الإدارة","Administration"],["التقارير والنظام","Reports & System"],["لوحة التحكم","Dashboard"],["ابحث في النظام بالكامل...","Search the entire system..."],["تصدير CSV","Export CSV"],["الرئيسية","Home"],["السيارات","Vehicles"],["المصروفات","Expenses"],["مصروفات التشغيل","Operating Expenses"],["المبالغ المتبقية","Outstanding Balances"],["الذمم والأقساط","Debts & Installments"],["رأس المال والخزينة","Capital & Treasury"],["حركة الشركاء","Partner Movements"],["دفتر الحركة والخزينة","Cashbook & Treasury"],["مخزون السيارات والأرباح","Vehicle Inventory & Profits"],["حسابات العملاء","Customer Accounts"],["التنبيهات والاستحقاقات","Alerts & Due Dates"],["النسخ الاحتياطي","Backups"],["اقتراحات الإدارة","Management Suggestions"],["الموظفون والصلاحيات","Staff & Permissions"],["سجل المراجعة","Audit Log"],["التقفيل الشهري","Monthly Closing"],["التقفيل السنوي","Annual Closing"],["طلبات الموظفين","Employee Requests"],["الإعدادات والروابط","Settings & Links"],["بوابة الموظف","Employee Portal"],["موظف","Employee"],["مدير النظام","System Administrator"],["البريد الإلكتروني","Email Address"],["كلمة المرور","Password"],["تسجيل الدخول","Sign In"],["جارٍ تسجيل الدخول...","Signing in..."],["سجّل الدخول للوصول إلى لوحة المعرض حسب صلاحية حسابك.","Sign in to access the showroom dashboard according to your account permissions."],["خروج","Sign Out"],["متصل","Connected"],["لا يوجد اتصال","Offline"],["تم الحفظ","Saved"],["حفظ التعديلات","Saving Changes"],["تحميل البيانات","Loading Data"],["تحميل الدفاتر المالية","Loading Financial Records"],["تم تحميل الدفاتر","Financial Records Loaded"],["حالة الاتصال","Connection Status"],["المستخدم الحالي","Current User"],["الصلاحية","Permission"],["قاعدة البيانات","Database"],["Supabase متصل","Supabase Connected"],["موجود ومحفوظ","Available and Saved"],["نسخة احتياطية للبيانات","Data Backup"],["تنزيل نسخة احتياطية","Download Backup"],["الموقع الرئيسي","Main Website"],["الكود البرمجي على GitHub","Source Code on GitHub"],["النشر والاستضافة على Vercel","Deployment & Hosting on Vercel"],["قاعدة البيانات والصلاحيات","Database & Permissions"],["الإشعارات","Notifications"],["إغلاق","Close"],["تفعيل إشعارات الهاتف","Enable Phone Notifications"],["تصل حتى عند إغلاق الموقع بعد السماح بها","Delivered after permission, even when the site is closed"],["تمييز كمقروء","Mark as Read"],["تمت المراجعة","Reviewed"],["مقروء","Read"],["غير مقروء","Unread"],["لا توجد إشعارات حتى الآن.","There are no notifications yet."],["فتح مركز الإشعارات","Open Notification Center"],["إضافة سجل","Add Record"],["تعديل البيانات","Edit Data"],["حفظ البيانات","Save Data"],["إلغاء","Cancel"],["السيارة","Vehicle"],["المصروف","Expense"],["بيان السيارة / الموديل","Vehicle / Model"],["تاريخ الحركة","Transaction Date"],["رقم الشاسيه","Chassis Number"],["سعر الشراء","Purchase Price"],["اسم الشريك المساهم (اختياري)","Contributing Partner (Optional)"],["مبلغ مساهمة الشريك","Partner Contribution"],["نسبة ربح الشريك المتفق عليها % (اختياري)","Agreed Partner Profit Share % (Optional)"],["طريقة إيداع الشراكة","Partner Deposit Method"],["عمولة سيارة","Car Commission"],["اسم السمسار","Broker Name"],["رقم تليفون السمسار","Broker Phone"],["إجمالي سعر البيع","Total Sale Price"],["تاريخ البيع","Sale Date"],["المبلغ المدفوع عند البيع (الدفعة الأولى)","Amount Paid at Sale (Initial Payment)"],["طريقة تحصيل الدفعة الأولى","Initial Payment Method"],["إجمالي المدفوع المتوقع:","Expected Total Paid:"],["المتبقي من سعر البيع:","Remaining Sale Balance:"],["أدخل سعر البيع والدفعة الأولى، وسيظهر المتبقي تلقائيًا عند تحديد حالة البيع.","Enter the sale price and initial payment; the remaining balance appears automatically when the sale status is selected."],["حالة السيارة","Vehicle Status"],["موعد القسط القادم (اختياري)","Next Installment Date (Optional)"],["اسم العميل","Customer Name"],["رقم الهاتف","Phone Number"],["ملاحظات","Notes"],["التاريخ","Date"],["بند المصروف","Expense Category"],["البيان","Description"],["المبلغ","Amount"],["طريقة الدفع","Payment Method"],["المستلم / المورد","Recipient / Supplier"],["السيارة المرتبطة بالصيانة","Vehicle Linked to Maintenance"],["المبلغ المضاف إلى تجهيز السيارة","Amount Added to Vehicle Preparation"],["اختر السيارة","Select Vehicle"],["— اختر السيارة —","— Select Vehicle —"],["لا توجد سيارات متاحة؛ سجّل سيارة بحالة قيد البيع أولاً.","No vehicles are available. Add a vehicle with For Sale status first."],["اختر سيارة متاحة من المخزون لربط مصروف الصيانة بها.","Select an available inventory vehicle to link this maintenance expense."],["يجب أن يكون مبلغ الصيانة أكبر من صفر.","Maintenance amount must be greater than zero."],["اختر السيارة المرتبطة بالصيانة.","Select the vehicle linked to this maintenance expense."],["سيارة بدون اسم","Unnamed Vehicle"],["بدون عميل","No Customer"],["غير محدد","Not Specified"],["غير مصنف","Uncategorized"],["إيجار","Rent"],["رواتب وأجور","Salaries & Wages"],["كهرباء ومرافق","Utilities"],["مستلزمات","Supplies"],["صيانة","Maintenance"],["تسويق وإعلانات","Marketing & Advertising"],["انتقالات","Transportation"],["رسوم حكومية","Government Fees"],["أخرى","Other"],["نقداً","Cash"],["تحويل بنكي","Bank Transfer"],["شيك","Cheque"],["بطاقة","Card"],["نقداً بالخزينة","Cash in Treasury"],["شيك بنكي","Bank Cheque"],["إيداع بنكي مباشر","Direct Bank Deposit"],["رصيد افتتاحي","Opening Balance"],["قيد البيع","For Sale"],["كاش","Cash Sale"],["متبقي","Balance Due"],["تقسيط","Installments"],["مباع","Sold"],["منتظم","On Track"],["متأخر","Overdue"],["قيد المتابعة","Follow-up"],["تم السداد","Paid"],["تكلفة الشراء والتجهيز","Purchase & Preparation Cost"],["تكلفة التجهيز","Preparation Cost"],["سعر البيع","Sale Price"],["المدفوع","Paid"],["المتبقي","Remaining"],["المبلغ المدفوع","Amount Paid"],["إدارة بيانات الشراء والبيع والتحصيل والمبالغ المتبقية.","Manage vehicle purchases, sales, collections, and outstanding balances."],["تسجيل ومراجعة كل المصروفات الفعلية للمعرض.","Record and review all actual showroom expenses."],["الشريك / المودع","Partner / Depositor"],["طبيعة المبلغ","Balance Type"],["اسم العميل / الجهة","Customer / Entity Name"],["إجمالي المبلغ","Total Amount"],["المبلغ المسدد","Amount Settled"],["تاريخ الاستحقاق","Due Date"],["نوع الحركة","Transaction Type"],["المودع (داخل)","Deposited (In)"],["المسحوب (خارج)","Withdrawn (Out)"],["طريقة المعاملة","Payment Method"],["رقم الإيصال","Receipt Number"],["نوع الربح / الخسارة","Profit / Loss Type"],["قيمة الربح / الخسارة","Profit / Loss Amount"],["تحصيل من عميل","Customer Collection"],["سداد ثمن شراء سيارة","Vehicle Purchase Payment"],["سداد تجهيز سيارة","Vehicle Preparation Payment"],["حركة واردة أخرى","Other Inflow"],["حركة منصرفة أخرى","Other Outflow"],["إيداع رأس مال","Capital Deposit"],["زيادة رأس مال","Capital Increase"],["مسحوبات أرباح شركاء","Partner Profit Withdrawals"],["مسحوبات شخصية شركاء","Partner Personal Withdrawals"],["تمويل إضافي / جاري شريك","Additional Partner Funding"],["استرداد مسحوبات","Withdrawal Reversal"],["لنا (مستحق للمعرض)","Receivable (Due to Showroom)"],["علينا (مستحق على المعرض)","Payable (Due from Showroom)"],["نقداً من الخزينة","Cash from Treasury"],["تم حفظ التعديلات في قاعدة البيانات.","Changes saved to the database."],["تم تسجيل الحركة المالية في الدفتر.","Financial transaction recorded in the ledger."],["تم اعتماد الطلب وإضافته للمصروفات.","Request approved and added to expenses."],["تم إرسال الطلب بنجاح إلى الإدارة.","Request successfully sent to management."],["مجمل الربح","Gross Profit"],["صافي الربح","Net Profit"],["صافي النتيجة","Net Result"],["مصروفات الفترة","Period Expenses"],["مصروفات التشغيل","Operating Expenses"],["تكلفة السيارات المباعة","Cost of Sold Vehicles"],["إيرادات البيع","Sales Revenue"],["إيرادات بيع السيارات","Vehicle Sales Revenue"],["النسخ المحفوظة","Saved Backups"],["النسخ اليومية","Daily Backups"],["النسخ اليدوية","Manual Backups"],["إنشاء نسخة الآن","Create Backup Now"],["تنزيل JSON","Download JSON"],["لا توجد بيانات مسجلة حتى الآن.","No records have been added yet."],["لا توجد بيانات مسجلة.","No records have been added."],["لا توجد مصروفات مسجلة في الفترة المحددة.","No expenses recorded in the selected period."],["لا توجد سيارات مسجلة بعد.","No vehicles have been recorded yet."],["لم تُسجّل مساهمات شركاء بعد.","No partner contributions have been recorded yet."],["مراجعة وتقفيل الشهر","Review & Close Month"],["اعتماد التقفيل السنوي","Approve Annual Closing"],["إعادة فتح الشهر بسبب موثّق","Reopen Month with Documented Reason"],["إعادة فتح السنة بسبب موثّق","Reopen Year with Documented Reason"],["طباعة / حفظ PDF","Print / Save PDF"],["طباعة الكشف","Print Report"],["عرض كل الاقتراحات","View All Suggestions"],["المساعد الذكي للإدارة","Management AI Assistant"],["جارٍ التحليل...","Analyzing..."],["إرسال","Send"],["خاص بالمدير","Admin Only"],["تنبيهات الإدارة","Management Alerts"],["مؤشر صحة الإدارة والرقابة المالية","Management Health & Financial Control"],["تحليل مصروفات التشغيل حسب البند","Operating Expense Analysis by Category"],["طلبات الموظفين المعلقة","Pending Employee Requests"],["مطابقة الخزينة","Cash Reconciliation"],["مساهمة شريك في شراء سيارة","Partner Contribution to Vehicle Purchase"],["هل تريد حذف هذا السجل؟ لا يمكن التراجع بعد الحفظ.","Delete this record? This cannot be undone after saving."],["العربية","Arabic"]];
  LANGUAGE_PAIRS.push(["نسخ مجدولة تلقائيًا كل يوم","Automatically scheduled every day"]);
  LANGUAGE_PAIRS.push(["وارد عمولة وساطة بيع سيارة","Vehicle Brokerage Commission Received"],["منصرف عمولة وساطة بيع سيارة","Vehicle Brokerage Commission Paid"],["اسم العميل / التاجر / الوسيط","Customer / Dealer / Broker Name"],["صافي عمولات الوساطة","Net Brokerage Commissions"],["صافي أرباح المعرض","Showroom Net Profit"],["إجمالي النتيجة مع عمولات الوساطة","Total Result Including Brokerage Commissions"]);
  LANGUAGE_PAIRS.push(["سلة المحذوفات","Recycle Bin"],["استعادة السجل","Restore record"],["لا توجد سجلات محذوفة قابلة للاستعادة.","No deleted records are available to restore."],["العناصر المحذوفة محفوظة هنا ويمكن استعادتها دون إعادة إدخالها.","Deleted items are kept here and can be restored without re-entering them."],["محذوف","Deleted"],["هل تريد نقل هذا السجل إلى سلة المحذوفات؟ يمكنك استعادته لاحقًا.","Move this record to the recycle bin? You can restore it later."]);
  LANGUAGE_PAIRS.push(...[[["رأس المال ","Capital "],["أرباح مستحقة ","Earned profit "],["مسحوبات ","Withdrawals "],["الرصيد المتاح = رأس المال + أرباح السيارات المباعة والمربحة حسب النسبة المتفق عليها − المسحوبات.","Available balance = capital + returns from sold, profitable cars at the agreed rate − withdrawals."],["يُحتسب عائد الشريك على رأس ماله بالنسبة المتفق عليها بعد بيع السيارة وتحقيق ربح، وبحد أقصى لا يتجاوز ربح السيارة الفعلي.","Partner return is calculated on contributed capital at the agreed rate after a profitable sale, capped at the vehicle’s actual profit."],["عائد على رأس المال حسب النسبة المتفق عليها","Return on capital at the agreed rate"],"التقارير والتقفيل","Reports & Closing"],["إجمالي أسعار السيارات","Total Vehicle Prices"],["إجمالي التحصيل","Total Collections"],["الذمم المستحقة لنا","Receivables Due to Us"],["إجمالي المتبقي","Total Outstanding"],["الذمة / القسط","Debt / Installment"],["الشريك","Partner"],["الذمة","Debt"],["السيارة المرتبطة (عند الحاجة)","Linked Vehicle (If Needed)"],["اسم العميل / المورد","Customer / Supplier Name"],["رقم الإيصال / المرجع","Receipt / Reference Number"],["حركة مالية جديدة","New Financial Transaction"],["سحب من رصيد شريك","Partner Balance Withdrawal"],["تاريخ السحب","Withdrawal Date"],["مبلغ السحب","Withdrawal Amount"],["طريقة الصرف","Disbursement Method"],["بيان السحب","Withdrawal Description"],["ربح من شخص","Profit from Person"],["خسارة لشخص","Loss for Person"],["أرباح من أشخاص","Profits from Individuals"],["خسائر لأشخاص","Losses for Individuals"],["لنا","Receivable"],["علينا","Payable"],["سيارات","Vehicles"],["مصروفات","Expenses"],["ذمم","Debts"],["رأس المال","Capital"],["غير متاح","Not Available"],["غير مسجل","Not Recorded"],["عام","General"],["بدون اسم","No Name"],["وارد","Inflow"],["منصرف","Outflow"],["مسدد","Paid"],["استحقاق","Due"],["تعديل","Edit"],["حذف","Delete"],["تقفيل","Closing"],["إعادة فتح","Reopen"],["نسخة تلقائية يومية","Automatic Daily Backup"],["لا توجد سيارات مسجلة.","No vehicles have been registered."],["مجموع أسعار السيارات التي سُجلت بحالة بيع داخل الفترة.","Total sale prices of vehicles marked as sold during the period."],["الشراء والتجهيز للسيارات المباعة في الفترة.","Purchase and preparation cost of vehicles sold during the period."],["المخزون غير المباع","Unsold Inventory"],["قيمة الشراء والتجهيز للسيارات التي لم تُسجل كمباعة.","Purchase and preparation value of vehicles not marked as sold."],["مجمل ربح أو خسارة السيارات","Gross Vehicle Profit or Loss"],["الإيرادات ناقص تكلفة السيارات المباعة.","Revenue minus the cost of vehicles sold."],["مجموع المصروفات المسجلة في الفترة.","Total expenses recorded during the period."],["الأرباح الإضافية المسجلة في حركة رأس المال.","Additional profits recorded in capital movements."],["الخسائر الإضافية المسجلة في حركة رأس المال.","Additional losses recorded in capital movements."],["تحصيلات العملاء المؤرخة في الفترة","Customer collections dated within the period"],["مجموع قيود التحصيل الفعلية المؤرخة داخل الفترة، بعد تسويات العكس.","Total actual collection entries dated within the period, after reversals."],["مدفوعات شراء السيارات في الفترة","Vehicle purchase payments during the period"],["المدفوعات المسجلة في دفتر الحركة لشراء السيارات.","Payments recorded in the cashbook for vehicle purchases."],["مدفوعات تجهيز السيارات في الفترة","Vehicle preparation payments during the period"],["المدفوعات المسجلة في دفتر الحركة لتجهيز السيارات.","Payments recorded in the cashbook for vehicle preparation."],["صافي الحركة النقدية في الفترة","Net cash movement during the period"],["عميل غير محدد","Unspecified Customer"],["صافي نتيجة النشاط","Net Operating Result"],["قبل المصروفات التشغيلية","Before Operating Expenses"],["للفترة المقارنة","For Comparison Period"],["من أول الشهر","Since Start of Month"],["السنة ","Year "],["اختر الشهر","Select Month"],["اختر السنة","Select Year"],["البيانات المحفوظة في قاعدة البيانات","Data Saved in Database"],["لا توجد تنبيهات إدارية حالية","There are no current management alerts"],["مؤشر صحة الإدارة","Management Health Score"],["المصروفات غير المعتادة","Unusual Expenses"],["الطلبات المعلقة","Pending Requests"],["إجمالي الإيداعات","Total Deposits"],["إجمالي المسحوبات","Total Withdrawals"],["صافي الحركة بعد الأرباح والخسائر","Net Movement After Profits and Losses"],["السيارات المباعة","Sold Vehicles"],["عدد السيارات المسجلة","Number of Registered Vehicles"],["عدد السيارات المباعة","Number of Sold Vehicles"],["إجمالي المبالغ المتبقية للسيارات","Total Outstanding Vehicle Balances"],["حالة التقفيل المالي","Financial Closing Status"],["الشهر مقفل حسب السجل المحفوظ","Month Closed According to Saved Record"],["الشهر مفتوح حسب السجل المحفوظ","Month Open According to Saved Record"],["السنة مقفلة حسب السجل المحفوظ","Year Closed According to Saved Record"],["السنة غير مقفلة حسب السجل المحفوظ","Year Open According to Saved Record"],["اختر سنة أو شهرًا محددًا لعرض مقارنة تلقائية مع الفترة السابقة.","Choose a specific year or month to compare automatically with the previous period."],["تفصيل مصروفات الفترة حسب البند","Period Expenses by Category"],["مصروفات الفترة المختارة مرتبة من الأعلى إلى الأقل.","Selected period expenses ordered from highest to lowest."],["مقارنة الأداء بالفترة السابقة","Performance Comparison with Previous Period"],["مقارنة الأداء","Performance Comparison"],["ملخص حركة الفترة","Period Movement Summary"],["مسحوبات رأس المال","Capital Withdrawals"],["مبلغ الشراكة","Partner Contribution"],["قيمة الحركة","Movement Amount"],["تاريخ الإنشاء","Creation Date"],["موظفون نشطون","Active Employees"],["حسابات موقوفة","Suspended Accounts"],["كل الحسابات","All Accounts"],["إيقاف الوصول","Suspend Access"],["تفعيل الوصول","Enable Access"],["آخر طلب","Last Request"],["طلبات معتمدة","Approved Requests"],["طلبات معلقة","Pending Requests"],["إجمالي طلبات المصروفات","Total Expense Requests"],["طباعة الملخص","Print Summary"],["تغير صافي النتيجة","Change in Net Result"],["المبيعات السابقة","Previous Sales"],["المصروفات السابقة","Previous Expenses"],["صافي النتيجة السابقة","Previous Net Result"],["الشهر المفتوح للمراجعة","Month Open for Review"],["الفترة مفتوحة للمراجعة","Period Open for Review"],["تم التقفيل في","Closed on"],["وقت التقفيل","Closing Time"],["نفّذ التقفيل","Closed By"],["لا توجد سجلات مسجلة.","No records have been recorded."],["خطأ غير معروف","Unknown error"],["خطأ غير محدد","Unspecified error"],["صيانة مرتبطة","Linked Maintenance"],["أضيف إلى تكلفة تجهيز السيارة","Added to Vehicle Preparation Cost"],["لا يمكن حذف سيارة مرتبطة بمصاريف صيانة مسجلة. احذف أو انقل مصروفات الصيانة المرتبطة أولاً.","A vehicle with recorded maintenance expenses cannot be deleted. Remove or reassign its linked maintenance expenses first."]]);
  LANGUAGE_PAIRS.push(...[["المتبقي المستحق","Outstanding Balance"],["مجمل ربح السيارات","Vehicle Gross Profit"],["إيرادات السنة","Annual Revenue"],["إجمالي المبيعات","Total Sales"],["يحتاج متابعة","Needs Attention"],["مصروفات ناقصة التاريخ أو التصنيف","Expenses Missing Date or Category"],["دفعات سحب الشركاء","Partner Withdrawal Payments"],["سحب من رأس المال","Capital Withdrawal"],["جهة غير محددة","Unspecified Entity"],["شريك غير محدد","Unspecified Partner"],["حركة مالية","Financial Transaction"],["صافي نتيجة الفترة","Period Net Result"],["وحفظ اللقطة المالية.","and save the financial snapshot."],["يجب كتابة سبب واضح لإعادة الفتح (4 أحرف على الأقل).","Enter a clear reason to reopen (at least 4 characters)."],["إجمالي التحصيل","Total Collections"],["قيد عكسي","Reversal Entry"],["نسخة تلقائية يومية ","Automatic Daily Backup "],["البيان والملاحظات","Description and Notes"],["انتهت جلسة الدخول. سجّل الدخول مرة أخرى.","Your session has expired. Please sign in again."],["تعذر إكمال عملية الإشعارات.","Unable to complete the notifications operation."],["المتصفح الحالي لا يدعم إشعارات الويب. افتح الموقع من Chrome على Android.","This browser does not support web notifications. Open the site in Chrome on Android."],["لم يتم السماح بالإشعارات من إعدادات المتصفح.","Notifications were not allowed in browser settings."],["تعذر تحميل مفتاح إشعارات الموقع.","Could not load the website notification key."],["تم تفعيل إشعارات الهاتف","Phone notifications enabled"],["هذا إشعار تجريبي للتأكد من وصول التنبيهات إلى هاتفك.","This is a test notification to confirm alerts reach your phone."],["تم تفعيل إشعارات الهاتف وإرسال إشعار تجريبي.","Phone notifications enabled and a test alert sent."],["تعذر تفعيل إشعارات الهاتف: ","Could not enable phone notifications: "],["تعذر تحديث الإشعار: ","Could not update notification: "],["خطأ أثناء تنفيذ عملية","An error occurred while performing an operation"],["جاري الاتصال...","Connecting..."],["هذا الحساب غير مضاف إلى صلاحيات النظام. تواصل مع مدير المعرض.","This account is not authorized for the system. Contact the showroom administrator."],["تعذر التحقق من صلاحية الحساب.","Could not verify account permissions."],["تعذر فتح النظام","Could not open the system"],["تعذر إنشاء سجل الحساب في قاعدة البيانات. لم يتم فتح بيانات غير محفوظة.","Could not create the account record in the database. Unsaved data was not opened."],["لا توجد صلاحية للحفظ.","You do not have permission to save."],["لم تؤكد قاعدة البيانات حفظ التعديلات؛ لم يتم اعتماد العملية.","The database did not confirm the changes were saved; the operation was not accepted."],["تم حفظ بيانات النظام، لكن تعذر تحديث دفتر الحركة تلقائيًا. راجع حالة الاتصال.","System data was saved, but the cashbook could not be updated automatically. Check the connection."],["تعذر الحفظ","Save Failed"],["لم يتم الحفظ: ","Not saved: "],["عكس حركة ","Reverse Transaction "],["تسوية محاسبية","Accounting Adjustment"],["صيانة ","Maintenance "],["تحصيل نقدي كامل حسب حالة السيارة كاش","Full cash collection based on the vehicle's Cash Sale status"],["تعديل أو حذف السجل المرتبط في النظام","Edit or delete the linked record in the system"],["حذف سجل ","Delete Record "],["تعديل سجل ","Edit Record "],["إضافة سجل ","Add Record "],["تم تحميل البيانات، لكن بعض الحركات القديمة تحتاج مزامنة. راجع دفتر الحركة.","Data loaded, but some older transactions need synchronization. Review the cashbook."],["إنشاء نسخة احتياطية تلقائية يومية","Create an automatic daily backup"],["سجل مالي بلا تاريخ؛ حدّد تاريخه قبل التقفيل حتى لا يُستبعد من الفترة.","A financial record has no date. Set its date before closing so it is not excluded from the period."],["طلب مصروف موظف معلق داخل الفترة؛ اعتمده أو ارفضه قبل التقفيل.","An employee expense request is pending in this period. Approve or reject it before closing."],["بدون سبب — عملية تقفيل","No reason — closing operation"],["الوارد النقدي ناقص المنصرف النقدي خلال الفترة.","Cash inflows minus cash outflows during the period."],["صافي الحركة البنكية في الفترة","Net Bank Movement During the Period"],["التحويلات البنكية الواردة ناقص التحويلات البنكية المنصرفة.","Incoming bank transfers minus outgoing bank transfers."],["إجمالي صافي حركة الدفتر","Total Net Ledger Movement"],["كل الوارد ناقص كل المنصرف من دفتر الحركة.","All inflows minus all outflows in the cashbook."],["مجمل الربح ناقص المصروفات، مضافًا إليه الأرباح ومطروحًا منه الخسائر.","Gross profit minus expenses, plus profits and minus losses."],["لا يمكن تقفيل الشهر الحالي أو شهر مستقبلي قبل انتهاء الفترة.","The current or a future month cannot be closed before the period ends."],["السنة مقفلة بالفعل؛ أعد فتح السنة أولاً قبل إجراء أي تغيير على شهرها.","The year is already closed. Reopen the year before making changes to one of its months."],["هذا الشهر مقفل بالفعل.","This month is already closed."],["سيتم حفظ لقطة نهائية لشهر ","A final snapshot will be saved for month "],["ومنـع إضافة أو تعديل أو حذف قيود هذا الشهر. هل تريد إتمام التقفيل؟","and adding, editing, or deleting entries for this month will be blocked. Complete the closing?"],["تعذر حفظ التقفيل في قاعدة البيانات.","Could not save the closing to the database."],["تقفيل ","Closing "],["تم تقفيل ","Closed "],["أعد فتح التقفيل السنوي أولاً.","Reopen the annual closing first."],["اكتب سبب إعادة فتح ","Enter the reason for reopening "],["سيتم إعادة فتح الشهر والسماح بتعديل سجلاته. هل أنت متأكد؟","The month will be reopened and its records can be edited. Are you sure?"],["تعذر حفظ إعادة الفتح.","Could not save the reopening."],["إعادة فتح ","Reopened "],["تمت إعادة فتح الشهر وتسجيل السبب في سجل المراجعة.","The month was reopened and the reason was recorded in the audit log."],["لا يمكن تقفيل السنة الحالية قبل انتهائها.","The current year cannot be closed before it ends."],["هذه السنة مقفلة بالفعل.","This year is already closed."],["يجب تقفيل الأشهر ذات الحركات أولاً: ","Close the months containing transactions first: "],["سيتم حفظ التقفيل السنوي لعام ","The annual closing for "],["وقفل كل سجلات السنة. هل تريد الاستمرار؟","and locking all records for the year. Continue?"],["تعذر حفظ التقفيل السنوي.","Could not save the annual closing."],["تقفيل السنة ","Annual Closing "],["تم تقفيل سنة ","Closed Year "],["اكتب سبب إعادة فتح سنة ","Enter the reason to reopen year "],["سيتم إعادة فتح السنة. الأشهر المقفلة ستظل مقفلة حتى تعيد فتح كل شهر على حدة. هل أنت متأكد؟","The year will be reopened. Closed months remain closed until each is reopened individually. Are you sure?"],["تعذر حفظ إعادة فتح السنة.","Could not save the annual reopening."],["إعادة فتح السنة ","Reopened Year "],["تمت إعادة فتح السنة. افتح الأشهر المطلوبة منفردة عند الحاجة.","The year was reopened. Reopen individual months separately when needed."],["مراجعة نتائج الشهر وحفظ لقطة مالية ثابتة قبل منع تعديل سجلاته.","Review the month's results and save a fixed financial snapshot before preventing edits to its records."],["بعد تكلفة السيارات المباعة","After Cost of Sold Vehicles"],["بعد الأرباح والخسائر الإضافية","After Additional Profits and Losses"],["سيارات وذمم الفترة","Vehicles and Debts for the Period"],["لقطة ثابتة","Fixed Snapshot"],["تقفيل قديم بلا لقطة","Older Closing Without Snapshot"],["معاينة قبل التقفيل","Preview Before Closing"],["الأشهر التي تحتوي على حركات ولم تُقفل: ","Months with transactions that are not closed: "],["يجب انتهاء السنة أولاً قبل اعتماد التقفيل السنوي.","The year must end before the annual closing can be approved."],["مقفل","Closed"],["مفتوح","Open"],["لا توجد حركات مالية مؤرخة في هذه السنة.","There are no dated financial transactions in this year."],["تجميع نتائج السنة من الأشهر المقفلة، ومراجعة صافي الربح والذمم ورأس المال.","Combine the year's results from closed months and review net profit, receivables, and capital."],["السنة مفتوحة للمراجعة","Year Open for Review"],["المبيعات ناقص التكلفة","Sales Minus Cost"],["مصروفات السنة","Annual Expenses"],["كل مصروفات التشغيل","All Operating Expenses"],["صافي نتيجة السنة","Annual Net Result"],["النتيجة بعد الربح والخسارة الإضافية","Result After Additional Profit and Loss"],["إجمالي المستحقات","Total Receivables"],["مبالغ باقية وذمم","Outstanding Amounts and Debts"],["تحصيل سيارة","Vehicle Collection"],["سداد شراء سيارة","Vehicle Purchase Payment"],["مصروف تشغيل","Operating Expense"],["سحب رأس مال","Capital Withdrawal"],["حركة أخرى","Other Transaction"],["الحركة المالية غير موجودة.","Financial transaction not found."],["إيصال استلام نقدية","Cash Receipt"],["إيصال صرف نقدية","Cash Disbursement Receipt"],["دفتر موحد للمقبوضات والمدفوعات مع الاحتفاظ بالأثر التاريخي.","Unified receipts and payments ledger with historical audit trail."],["الوارد خلال الشهر","Monthly Inflows"],["المنصرف خلال الشهر","Monthly Outflows"],["صافي الحركة","Net Movement"],["الوارد ناقص المنصرف","Inflows Minus Outflows"],["عدد الحركات","Number of Transactions"],["حركة خلال الشهر","Transactions During the Month"],["تمت المطابقة","Reconciled"],["بانتظار المطابقة","Awaiting Reconciliation"],["المبلغ الموجود فعلياً","Actual Amount Counted"],["تفاصيل فرق الخزينة أو الجرد","Treasury or Count Difference Details"],["لا توجد حركات مالية بعد.","No financial transactions yet."],["الفترة الحالية مقفلة ولا يمكن تسجيل مطابقة فيها.","The current period is closed and cannot be reconciled."],["أدخل النقدية الفعلية بعد الجرد.","Enter the actual cash amount after counting."],["القيم النقدية لا يمكن أن تكون سالبة.","Cash values cannot be negative."],["تعذر حفظ المطابقة: ","Could not save reconciliation: "],["مطابقة الخزينة ليوم ","Treasury Reconciliation for "],["تمت مطابقة الخزينة دون فرق.","Treasury reconciliation completed with no difference."],["تم حفظ المطابقة ويوجد فرق ","Reconciliation saved. Difference: "],["اختلاف في مطابقة الخزينة","Treasury Reconciliation Difference"],["تم تسجيل فرق ","Difference recorded: "],["بدون شاسيه","No Chassis Number"],["خسارة","Loss"],["حسب النسبة المتفق عليها","According to the Agreed Percentage"],["مخزون السيارات وربحية كل سيارة","Vehicle Inventory and Profitability"],["حالة السيارات المتاحة ومدة بقائها وربحية السيارات المباعة وتوزيع حصة الشريك.","Available vehicle status and age, sold vehicle profitability, and partner share distribution."],["سيارات في المخزون","Vehicles in Inventory"],["لم تسجل كمباعة","Not Marked as Sold"],["تكلفة المخزون","Inventory Cost"],["شراء وتجهيز","Purchase and Preparation"],["لا توجد سيارات في المخزون.","There are no vehicles in inventory."],["لا توجد سيارات مباعة.","There are no sold vehicles."],["تحصيل","Collection"],["كشف حساب العميل: ","Customer Account Statement: "],["مبيعات العميل والتحصيلات والذمم المرتبطة به.","Customer sales, collections, and related debts."],["قيمة السيارات المباعة","Value of Sold Vehicles"],["من دفتر التحصيلات","From the Collections Ledger"],["رصيد السيارات","Vehicle Balance"],["مستحق من العميل","Due from Customer"],["لا توجد سيارات مرتبطة بهذا العميل.","No vehicles are linked to this customer."],["عليه رصيد","Outstanding Balance"],["كشف مجمّع لكل عميل من مبيعات السيارات ودفعات التحصيل والذمم.","Consolidated statement per customer for vehicle sales, collections, and debts."],["عدد العملاء","Number of Customers"],["لديهم سيارات مسجلة","With Registered Vehicles"],["قيمة المبيعات","Sales Value"],["دفعات مسجلة","Recorded Payments"],["سيارات وذمم مستحقة","Vehicles and Debts Due"],["لا توجد أسماء عملاء مرتبطة بالسيارات.","No customer names are linked to vehicles."],["ذمة / قسط","Debt / Installment"],["قسط سيارة","Vehicle Installment"],["مستحق اليوم","Due Today"],["خلال ","Within "],["لا توجد استحقاقات في هذه المجموعة.","There are no due items in this group."],["الأقساط المتأخرة والقريبة، والأرصدة التي لا تحتوي على تاريخ استحقاق.","Overdue and upcoming installments, and balances without a due date."],["أقساط متأخرة","Overdue Installments"],["تجاوزت موعدها","Past Due"],["مستحقة خلال 7 أيام","Due Within 7 Days"],["تحتاج متابعة","Need Follow-up"],["مواعيد لاحقة","Later Due Dates"],["بعد أكثر من أسبوع","More Than a Week Away"],["أرصدة بلا موعد","Balances Without a Due Date"],["تحتاج جدولة","Need Scheduling"],["لا توجد أرصدة سيارات دون استحقاق.","No vehicle balances without due dates."],["إضافة","Add"],["استعادة","Restore"],["نسخ احتياطي","Backup"],["نظام","System"],["سجل المراجعة والتعديلات","Audit and Change Log"],["أثر زمني للإضافات والتعديلات والحذف والتقفيل والتسويات.","Timeline of additions, changes, deletions, closings, and adjustments."],["لا توجد أحداث مراجعة مسجلة بعد.","No audit events have been recorded yet."],["نسخة قبل الاستعادة ","Backup Before Restore "],["نسخة يدوية ","Manual Backup "],["تلقائية","Automatic"],["يدوية","Manual"],["قبل التطوير","Before Development"],["قبل الاستعادة","Before Restore"],["نسخة احتياطية","Backup"],["النسخ الاحتياطي والاستعادة","Backup and Restore"],["نسخ يومية تلقائية ونسخ يدوية محفوظة في قاعدة البيانات، مع نسخة قابلة للتنزيل.","Automatic daily and manual backups stored in the database, with a downloadable copy."],["في التخزين السحابي","In Cloud Storage"]]);

  LANGUAGE_PAIRS.push(...[["سيارة","Vehicle"],["سيارات","Vehicles"],["مصروف","Expense"],["مصروفات التشغيل","Operating Expenses"],["يناير","January"],["فبراير","February"],["مارس","March"],["أبريل","April"],["مايو","May"],["يونيو","June"],["يوليو","July"],["أغسطس","August"],["سبتمبر","September"],["أكتوبر","October"],["نوفمبر","November"],["ديسمبر","December"],["حركة رأس المال","Capital Movement"],["الحالة","Status"],["التقديرية حسب التمويل","Estimated by Funding Share"],["سيارات مباعة","Sold Vehicles"],["بحالة بيع مسجلة","Marked as Sold"],["إجمالي المبيعات","Total Sales"],["الذمم المستحقة لنا","Receivables Due to Us"],["المتبقي المستحق","Outstanding Balance"],["مجمل ربح السيارات","Vehicle Gross Profit"],["مقارنة بالشهر السابق (","Compared with Previous Month ("],["مقارنة بالسنة السابقة (","Compared with Previous Year ("],["الحالي ناقص السابق","Current Minus Previous"],["اعرض شهراً محدداً لمعرفة حالة التقفيل.","Select a specific month to see its closing status."],["تقرير مشتريات ومبيعات ومصروفات ونتيجة الفترة من السجلات الحالية.","Purchase, sales, expense, and period-result report based on current records."],["السيارات المسجلة كمباعة بالفترة","Vehicles Marked as Sold in the Period"],["شراء وتجهيز السيارات المباعة","Purchase and Preparation of Sold Vehicles"],["مجمل ربح / خسارة السيارات","Vehicle Gross Profit / Loss"],["مجمل نتيجة السيارات ناقص المصروفات","Vehicle Gross Result Less Expenses"],["المبالغ المستحقة للمعرض أو المستحقة عليه.","Amounts due to or payable by the showroom."],["رأس المال وحركة الخزينة","Capital and Treasury Movements"],["الإيداعات والمسحوبات وحركة الشركاء.","Deposits, withdrawals, and partner movements."],["مجموع أسعار بيع السيارات المباعة","Total Sale Prices of Sold Vehicles"],["يتم احتساب السيارة عندما تكون حالتها كاش أو متبقي أو تقسيط أو مباع. لا تدخل السيارات التي ما زالت قيد البيع.","A vehicle is counted when its status is Cash Sale, Balance Due, Installments, or Sold. Vehicles still For Sale are excluded."],["سعر الشراء + مصاريف التجهيز للسيارات المباعة","Purchase Price + Preparation Costs for Sold Vehicles"],["تُحسب التكلفة على السيارات التي دخلت في المبيعات، بينما السيارات غير المباعة تظهر كقيمة مخزون منفصلة.","Cost is calculated for vehicles included in sales; unsold vehicles are shown separately as inventory."],["إيرادات البيع − تكلفة السيارات المباعة","Sales Revenue − Cost of Sold Vehicles"],["الرقم لا يخصم الإيجار والرواتب وبقية مصروفات التشغيل بعد.","Rent, salaries, and other operating expenses have not yet been deducted from this figure."],["مجموع مبالغ المصروفات المسجلة","Total Recorded Expense Amounts"],["يشمل البنود المسجلة في صفحة المصروفات فقط.","Includes items recorded on the Expenses page only."],["مجمل ربح السيارات − المصروفات + أرباح الأشخاص − خسائر الأشخاص","Vehicle Gross Profit − Expenses + Individual Profits − Individual Losses"],["هذه نتيجة تشغيلية مبسطة وفق الحقول الموجودة حاليًا، وليست قائمة تدفقات نقدية أو ميزانية عمومية.","This is a simplified operating result based on the current fields, not a cash-flow statement or balance sheet."],["نظرة واضحة على نشاط المعرض، مع شرح تفصيلي لكل نتيجة.","A clear view of showroom activity with a detailed explanation of each result."],["بعد مصروفات التشغيل والربح والخسارة","After Operating Expenses, Profits, and Losses"],["مجموع بنود المصروفات","Total Expense Categories"],["سيارات وذمم مستحقة للمعرض","Vehicle and Debt Receivables"],["لا توجد مصروفات مسجلة.","No expenses have been recorded."],["لا توجد سجلات مطابقة. استخدم زر إضافة لإنشاء سجل جديد.","No matching records. Use the Add button to create a new record."],["بدون اسم عميل","No Customer Name"],["ذمة مالية","Financial Debt"],["كل مبلغ لم يتم تحصيله بالكامل، مع اسم العميل أو السيارة.","Every amount not fully collected, with its customer or vehicle."],["للسجلات الظاهرة","For Displayed Records"],["متبقي السيارات","Vehicle Balances Remaining"],["أقساط ومبالغ بيع السيارات","Vehicle Installments and Sale Balances"],["من العملاء والجهات","From Customers and Entities"],["مستحق سيارة","Vehicle Receivable"],["ذمة مستحقة","Outstanding Debt"],["لا توجد مبالغ متبقية حالياً.","There are no outstanding balances currently."],["طلبات مصروفات المستلزمات المرسلة من حسابات الموظفين.","Supplies expense requests submitted from employee accounts."],["تحتاج مراجعة","Needs Review"],["إجمالي الطلبات","Total Requests"],["كل الطلبات الواردة","All Incoming Requests"],["طلب من حساب موظف","Request from Employee Account"],["تم التسجيل","Recorded"],["بانتظار الاعتماد","Awaiting Approval"],["تمت إضافته إلى المصروفات","Added to Expenses"],["لا توجد طلبات مصروفات.","There are no expense requests."],["موقوف","Suspended"],["موظف نشط","Active Employee"],["غير مضاف","Not Added"],["صلاحية محمية","Protected Permission"],["حساب بدون بريد","Account Without Email"],["متابعة حسابات الدخول ونشاط طلبات المصروفات. يمكن تفعيل أو إيقاف حساب الموظف؛ لا يمكن ترقية حساب إلى مدير من هذه الشاشة.","Monitor login accounts and expense-request activity. Employee access can be enabled or suspended; administrator privileges cannot be granted from this screen."],["حسابات مسجلة","Registered Accounts"],["صلاحية موظف","Employee Access"],["لا يمكنها دخول النظام","Cannot Access the System"],["مساهمة / إيداع","Contribution / Deposit"],["أرباح","Profits"],["خسائر","Losses"],["حركة شريك","Partner Movement"],["شراكة سيارة","Vehicle Partnership"],["رأس مال","Capital"],["لا توجد حركات شركاء مسجلة.","No partner movements have been recorded."],["متابعة مساهمات كل شريك وأرصدته ودفعات السحب المسجلة.","Track each partner's contributions, balances, and recorded withdrawals."],["إجمالي المساهمات","Total Contributions"],["إيداعات ومساهمات","Deposits and Contributions"],["مبالغ صُرفت للشركاء","Amounts Paid to Partners"],["الأرباح المسجلة","Recorded Profits"],["أرباح مرتبطة بالحركات","Profits Linked to Movements"],["الخسائر المسجلة","Recorded Losses"],["خسائر مرتبطة بالحركات","Losses Linked to Movements"],["كل الشهور","All Months"],["المبيعات السابقة","Previous Sales"],["المصروفات السابقة","Previous Expenses"],["صافي النتيجة السابقة","Previous Net Result"],["حركة مرحّلة من سجلات سابقة.","Movement migrated from previous records."],["تم إصدار هذا الإيصال من دفتر الحركة المالي.","This receipt was issued from the financial transaction ledger."],["مخزون السيارات وربحية كل سيارة","Vehicle Inventory and Profitability"],["حالة السيارات المتاحة ومدة بقائها وربحية السيارات المباعة وتوزيع حصة الشريك.","Available vehicle status and age, sold vehicle profitability, and partner-share distribution."],["سيارات في المخزون","Vehicles in Inventory"],["لم تسجل كمباعة","Not Marked as Sold"],["تكلفة المخزون","Inventory Cost"],["شراء وتجهيز","Purchase and Preparation"],["لا توجد سيارات في المخزون.","There are no vehicles in inventory."],["لا توجد سيارات مباعة.","There are no sold vehicles."],["كشف حساب العميل: ","Customer Account Statement: "],["مبيعات العميل والتحصيلات والذمم المرتبطة به.","Customer sales, collections, and related debts."],["قيمة السيارات المباعة","Value of Sold Vehicles"],["من دفتر التحصيلات","From the Collections Ledger"],["رصيد السيارات","Vehicle Balance"],["مستحق من العميل","Due from Customer"],["لا توجد سيارات مرتبطة بهذا العميل.","No vehicles are linked to this customer."],["عليه رصيد","Outstanding Balance"],["كشف مجمّع لكل عميل من مبيعات السيارات ودفعات التحصيل والذمم.","Consolidated statement per customer for vehicle sales, collection payments, and debts."],["عدد العملاء","Number of Customers"],["لديهم سيارات مسجلة","With Registered Vehicles"],["قيمة المبيعات","Sales Value"],["دفعات مسجلة","Recorded Payments"],["سيارات وذمم مستحقة","Vehicles and Debts Due"],["لا توجد أسماء عملاء مرتبطة بالسيارات.","No customer names are linked to vehicles."],["ذمة / قسط","Debt / Installment"],["قسط سيارة","Vehicle Installment"],["مستحق اليوم","Due Today"],["لا توجد استحقاقات في هذه المجموعة.","There are no due items in this group."],["الأقساط المتأخرة والقريبة، والأرصدة التي لا تحتوي على تاريخ استحقاق.","Overdue and upcoming installments, and balances without a due date."],["أقساط متأخرة","Overdue Installments"],["تجاوزت موعدها","Past Due"],["مستحقة خلال 7 أيام","Due Within 7 Days"],["مواعيد لاحقة","Upcoming Dates"],["بعد أكثر من أسبوع","More Than One Week Away"],["أرصدة بلا موعد","Balances Without a Due Date"],["تحتاج جدولة","Need Scheduling"],["لا توجد أرصدة سيارات دون استحقاق.","There are no vehicle balances without due dates."],["سجل المراجعة والتعديلات","Audit and Change Log"],["أثر زمني للإضافات والتعديلات والحذف والتقفيل والتسويات.","Timeline of additions, changes, deletions, closings, and adjustments."],["لا توجد أحداث مراجعة مسجلة بعد.","No audit events have been recorded yet."],["نسخة قبل الاستعادة ","Backup Before Restore "],["نسخة يدوية ","Manual Backup "],["تلقائية","Automatic"],["يدوية","Manual"],["قبل التطوير","Before Development"],["قبل الاستعادة","Before Restore"],["النسخ الاحتياطي والاستعادة","Backup and Restore"],["نسخ يومية تلقائية ونسخ يدوية محفوظة في قاعدة البيانات، مع نسخة قابلة للتنزيل.","Automatic daily and manual backups stored in the database, with a downloadable copy."],["في التخزين السحابي","In Cloud Storage"],["تُنشأ عند أول دخول يومي","Created on the First Daily Login"],["بقرار المدير","At the Administrator's Discretion"],["لا توجد نسخ احتياطية بعد.","There are no backups yet."],["صيغة النسخة غير صالحة أو لا تحتوي على بيانات التطبيق الأساسية.","The backup format is invalid or does not contain the application's required data."],["لا توجد بيانات مسجلة حتى الآن.","No records have been added yet."],["لا توجد بيانات مسجلة.","No data has been recorded."],["أولوية عاجلة","Urgent Priority"],["مستقر","Stable"],["اقتراح إداري","Management Recommendation"],["ممتاز","Excellent"],["يتطلب تدخلًا","Requires Action"],["مطابقات الخزينة غير المكتملة","Incomplete Treasury Reconciliations"],["يوم نقدي سابق دون مطابقة","Previous Cash Day Without Reconciliation"],["فروق المطابقة المسجلة","Recorded Reconciliation Differences"],["مطابقة بها فرق يحتاج مراجعة","Reconciliation with Difference to Review"],["طلب بانتظار قرار الإدارة","Request Awaiting Management Decision"],["طلبات متأخرة عن يومين","Requests Pending for More Than Two Days"],["طلب يحتاج حسمًا أو متابعة","Request Requires a Decision or Follow-up"],["سجل يحتاج استكمال البيانات","Record Needs Additional Details"],["مساعد ISLAM RAAFAT AL-FAYED MOTORS","ISLAM RAAFAT AL-FAYED MOTORS Assistant"],["اكتب سؤالك عن الأداء المالي أو اطلب اقتراحًا إداريًا...","Ask about financial performance or request a management suggestion..."],["الرسالة طويلة جدًا.","The message is too long."],["تعذر الاتصال بالمساعد الذكي.","Unable to connect to the AI assistant."],["لم يصل رد من المساعد.","No response was received from the assistant."],["تعذر إتمام الطلب: ","Could not complete the request: "],["مركز متابعة إداري يجمع الرقابة المالية ومؤشرات الأداء وسجل المراجعة.","Management center combining financial controls, performance indicators, and the audit log."],["صحة الإدارة","Management Health"],["توصيات عاجلة","Urgent Recommendations"],["تحتاج مراجعة فورية","Require Immediate Review"],["بنود للمتابعة","Items to Follow Up"],["تحتاج إجراء إداري","Require Administrative Action"],["أحداث سجل المراجعة","Audit Log Events"],["آخر الأحداث المحمّلة","Latest Loaded Events"],["محسوب من السجلات الحالية","Calculated from Current Records"],["سيارة بدون اسم","Vehicle Without a Name"],["مصروفات التشغيل","Operating Expenses"],["لا توجد إشعارات حتى الآن.","There are no notifications yet."]]);
  LANGUAGE_PAIRS.push(...[["أنت","You"],["إيصال استلام نقدية","Cash Receipt"],["إيصال صرف نقدية","Cash Disbursement Receipt"],["رقم الإيصال: ","Receipt Number: "],["التاريخ: ","Date: "],["طريقة الدفع: ","Payment Method: "],["اسم الطرف","Party Name"],["نوع الحركة","Transaction Type"],["السيارة المرتبطة","Linked Vehicle"],["المرجع","Reference"],["البيان","Description"],["المستلم / المسلم","Received By / Handed Over"],["الاسم والتوقيع","Name and Signature"],["اعتماد الإدارة","Management Approval"],["التوقيع والختم","Signature and Stamp"],["ISLAM RAAFAT AL-FAYED MOTORS · إيصال صادر من النظام الإلكتروني","ISLAM RAAFAT AL-FAYED MOTORS · Receipt Issued by the Electronic System"],["تسجيل مصروف مستلزمات","Submit Supplies Expense"],["هذا الحساب مخصص لإرسال طلبات المصروفات العادية فقط. لا يتيح مشاهدة بيانات أو حسابات المعرض.","This account is only for submitting regular expense requests. It cannot view showroom data or accounts."],["بيان المصروف","Expense Description"],["المبلغ بالجنيه","Amount in EGP"],["التاريخ","Date"],["إرسال الطلب للإدارة","Submit Request to Management"],["يرجى إدخال بيان صحيح ومبلغ أكبر من صفر.","Enter a valid description and an amount greater than zero."],["تعذر تسجيل الدخول. راجع البريد وكلمة المرور.","Unable to sign in. Check your email and password."],["تم الوصول إلى حد الطلبات المؤقت. حاول بعد دقيقة.","The temporary request limit has been reached. Try again in one minute."],["اكتب سؤالاً لا يتجاوز 3000 حرف.","Enter a question of no more than 3,000 characters."],["المساعد جاهز، لكن يلزم إضافة GEMINI_API_KEY في متغيرات Vercel السرية.","The assistant is ready, but GEMINI_API_KEY must be added to Vercel's secret environment variables."],["المساعد الذكي متاح لمدير النظام فقط.","The AI assistant is available to the system administrator only."],["وصلت خدمة Gemini إلى حد الاستخدام أو الرصيد المتاح. تحقق من الحصة والفوترة في Google AI Studio.","Gemini has reached its usage limit or available credit. Check quota and billing in Google AI Studio."],["مفتاح Gemini غير صالح أو لا يملك صلاحية استخدام Gemini API. تحقق من المفتاح وتفعيل Gemini API وقيود المفتاح.","The Gemini key is invalid or lacks permission to use the Gemini API. Check the key, API activation, and key restrictions."],["نموذج Gemini المحدد غير متاح لهذا المفتاح أو لهذا الإصدار من API.","The selected Gemini model is unavailable for this key or API version."],["رفضت Gemini صيغة الطلب. راجع إعدادات النموذج أو محتوى الطلب.","Gemini rejected the request format. Review model settings or request content."],["خدمة Gemini تواجه مشكلة مؤقتة. حاول مرة أخرى لاحقًا.","Gemini is experiencing a temporary issue. Try again later."],["لم تُرجع خدمة الذكاء الاصطناعي إجابة نصية.","The AI service did not return a text response."],["حدث خطأ داخلي أثناء معالجة طلب المساعد.","An internal error occurred while processing the assistant request."],["وصل طلب المصروف إلى الإدارة.","Your expense request has been sent to management."],["تعذر إرسال الطلب: ","Unable to submit the request: "],["تحقق من الاتصال.","Check your connection."],["هذا الحساب مخصص لإرسال طلبات المصروفات العادية فقط.","This account is limited to submitting regular expense requests."],["اتصال مشفّر بقاعدة البيانات السحابية","Encrypted connection to the cloud database"],["سجّل الدخول للوصول إلى لوحة المعرض حسب صلاحية حسابك.","Sign in to access the showroom dashboard according to your account permissions."]]);
  function translateText(value){
    let output=String(value==null?"":value);
    const map=uiLanguage==="en"?LANGUAGE_PAIRS:LANGUAGE_PAIRS.map(pair=>[pair[1],pair[0]]);
    map.slice().sort((a,b)=>b[0].length-a[0].length).forEach(pair=>{
      if(!pair[0]||pair[0]===pair[1])return;
      const singleWord=!pair[0].includes(" ")&&pair[0].length<=8;
      if(singleWord){if(output.trim()===pair[0])output=output.replace(pair[0],pair[1]);}
      else output=output.split(pair[0]).join(pair[1]);
    });
    return output;
  }
  function translateDOM(root){
    const target=root||document,walker=document.createTreeWalker(target,NodeFilter.SHOW_TEXT),nodes=[];let node;
    while((node=walker.nextNode())){if(node.parentElement&&node.parentElement.closest("script,style,[data-no-translate]"))continue;nodes.push(node);}
    nodes.forEach(textNode=>{textNode.nodeValue=translateText(textNode.nodeValue);});
    const elements=target.nodeType===1?[target].concat(Array.from(target.querySelectorAll("*"))):Array.from(target.querySelectorAll("*"));
    elements.forEach(element=>{if(element.matches(".language-select,[data-no-translate]"))return;["placeholder","title","aria-label","aria-description"].forEach(attr=>{if(element.hasAttribute(attr))element.setAttribute(attr,translateText(element.getAttribute(attr)));});});
  }
  function setLanguage(language){
    uiLanguage=language==="en"?"en":"ar";
    try{window.localStorage.setItem("is-motors-language",uiLanguage);}catch(_){}
    document.documentElement.lang=uiLanguage;document.documentElement.dir=uiLanguage==="en"?"ltr":"rtl";
    document.querySelectorAll(".language-select").forEach(select=>{select.value=uiLanguage;});
    if(role==="admin")render();else translateDOM(document);
  }
  document.documentElement.lang=uiLanguage;document.documentElement.dir=uiLanguage==="en"?"ltr":"rtl";translateDOM(document);
  document.querySelectorAll(".language-select").forEach(select=>{select.value=uiLanguage;});

  const emptyState = () => ({
    cars: [], rentalCars: [], rentalContracts: [], rentalExpenses: [], rentalProfitSettlements: [], expenses: [], debts: [], capital: [], partnerMovements: [], financeCommissions: [], financeCommissionProviders: [], trafficInvoices: [],
    closings: {annual:{}, halves:{}, months:{}, snapshots:[]},
    documents: [], actualCash: null, periodFilter: {type:"ALL", year:new Date().getFullYear(), month:new Date().getMonth()+1},
    appSettings: {name:"ISLAM RAAFAT AL-FAYED MOTORS"}
  });
  const titles = {
    overview:"الرئيسية", cars:"السيارات", rentals:"تأجير السيارات", rentalOwners:"مستحقات ملاك سيارات التأجير", expenses:"المصروفات", trafficInvoices:"الفواتير المرورية",
    receivables:"المبالغ المتبقية", debts:"الذمم والأقساط", debtSettlements:"تحصيل وسداد الذمم",
    capital:"رأس المال والخزينة", partners:"حركة الشركاء",
    cashbook:"دفتر الحركة والخزينة", inventory:"مخزون السيارات والأرباح",
    customers:"حسابات العملاء", financeCommissions:"عمولات التمويل", reminders:"التنبيهات والاستحقاقات",
    audit:"سجل المراجعة", trash:"سلة المحذوفات", backups:"النسخ الاحتياطي", management:"اقتراحات الإدارة", staff:"الموظفون والصلاحيات", attendance:"الحضور والانصراف", employeeCustomers:"ملفات العملاء", hr:"إدارة الموارد البشرية",
    reports:"التقارير والتقفيل", monthlyClosing:"التقفيل الشهري",
    yearlyClosing:"التقفيل السنوي", requests:"طلبات الموظفين", settings:"الإعدادات والروابط"
  };

  const schemas = {
    carPurchase: {
      title:"شراء سيارة",
      fields:[
        {key:"model",label:"بيان السيارة / الموديل",required:true},
        {key:"date",label:"تاريخ الشراء",type:"date",required:true},
        {key:"chassis",label:"رقم الشاسيه"},
        {key:"purchasePrice",label:"سعر الشراء",type:"number",required:true},
        {key:"purchaseInitialPayment",label:"الدفعة عند كتابة العقد",type:"number"},
        {key:"purchasePaymentMethod",label:"طريقة دفع الدفعة",type:"select",options:["نقداً","تحويل بنكي","شيك","بطاقة","أخرى"]},
        {key:"partnerAllocations",label:"الشركاء المساهمون",type:"partners",full:true},
        {key:"partnerPaymentMethod",label:"طريقة إيداع الشراكة",type:"select",options:["نقداً بالخزينة","تحويل بنكي","شيك بنكي","إيداع بنكي مباشر"]},
        {key:"prepCost",label:"عمولة سيارة",type:"number"},
        {key:"brokerName",label:"اسم السمسار"},
        {key:"brokerPhone",label:"رقم تليفون السمسار",type:"tel"},
        {key:"sellerName",label:"اسم البائع"},
        {key:"sellerPhone",label:"رقم تليفون البائع",type:"tel"},
        {key:"sellerNationalId",label:"رقم بطاقة البائع",type:"text"},
        {key:"sellerAddress",label:"عنوان البائع",type:"textarea",full:true},
        {key:"notes",label:"ملاحظات",type:"textarea",full:true}
      ]
    },
    carSale: {
      title:"بيع سيارة",
      fields:[
        {key:"carId",label:"السيارة المراد بيعها",type:"select",options:[],required:true},
        {key:"saleDate",label:"تاريخ البيع",type:"date",required:true},
        {key:"salePrice",label:"إجمالي سعر البيع",type:"number",required:true},
        {key:"saleInitialPayment",label:"المبلغ المدفوع عند البيع (الدفعة الأولى)",type:"number"},
        {key:"salePaymentMethod",label:"طريقة تحصيل الدفعة الأولى",type:"select",options:["نقداً","تحويل بنكي","شيك","بطاقة","أخرى"]},
        {key:"status",label:"حالة البيع",type:"select",options:["متبقي","تقسيط",{value:"خالص الثمن",label:"البيع بالكاش"},"مباع"]},
        {key:"installmentDurationMonths",label:"مدة التقسيط (بالشهور)",type:"select",options:[{value:"1",label:"1 شهر"},{value:"2",label:"2 شهران"},{value:"3",label:"3 شهرًا"},{value:"4",label:"4 شهرًا"},{value:"5",label:"5 شهرًا"},{value:"6",label:"6 شهرًا"},{value:"7",label:"7 شهرًا"},{value:"8",label:"8 شهرًا"},{value:"9",label:"9 شهرًا"},{value:"10",label:"10 شهرًا"},{value:"11",label:"11 شهرًا"},{value:"12",label:"12 شهرًا"},{value:"13",label:"13 شهرًا"},{value:"14",label:"14 شهرًا"},{value:"15",label:"15 شهرًا"},{value:"16",label:"16 شهرًا"},{value:"17",label:"17 شهرًا"},{value:"18",label:"18 شهرًا"},{value:"19",label:"19 شهرًا"},{value:"20",label:"20 شهرًا"},{value:"21",label:"21 شهرًا"},{value:"22",label:"22 شهرًا"},{value:"23",label:"23 شهرًا"},{value:"24",label:"24 شهرًا"},{value:"25",label:"25 شهرًا"},{value:"26",label:"26 شهرًا"},{value:"27",label:"27 شهرًا"},{value:"28",label:"28 شهرًا"},{value:"29",label:"29 شهرًا"},{value:"30",label:"30 شهرًا"},{value:"31",label:"31 شهرًا"},{value:"32",label:"32 شهرًا"},{value:"33",label:"33 شهرًا"},{value:"34",label:"34 شهرًا"},{value:"35",label:"35 شهرًا"},{value:"36",label:"36 شهرًا"}],showWhen:{field:"status",values:["متبقي","تقسيط"]}},
        {key:"installmentFrequency",label:"دورية الدفعات",type:"select",options:[{value:"شهري",label:"شهريًا"},{value:"ربع سنوي",label:"ربع سنوي"},{value:"نصف سنوي",label:"نصف سنوي"}],showWhen:{field:"status",values:["متبقي","تقسيط"]}},
        {key:"installments",label:"جدول الدفعات",type:"installments",full:true,showWhen:{field:"status",values:["متبقي","تقسيط"]}},
        {key:"nextDueDate",label:"موعد القسط القادم (اختياري)",type:"date"},
        {key:"customer",label:"اسم العميل"},
        {key:"phone",label:"رقم الهاتف",type:"tel"},
        {key:"notes",label:"ملاحظات البيع",type:"textarea",full:true}
      ]
    },
    cars: {
      title:"السيارة",
      fields:[
        {key:"model",label:"بيان السيارة / الموديل",required:true},
        {key:"date",label:"تاريخ الحركة",type:"date"},
        {key:"chassis",label:"رقم الشاسيه"},
        {key:"purchasePrice",label:"سعر الشراء",type:"number"},
        {key:"partnerAllocations",label:"الشركاء المساهمون",type:"partners",full:true},
        {key:"partnerPaymentMethod",label:"طريقة إيداع الشراكة",type:"select",options:["نقداً بالخزينة","تحويل بنكي","شيك بنكي","إيداع بنكي مباشر"]},
        {key:"prepCost",label:"عمولة سيارة",type:"number"},
        {key:"brokerName",label:"اسم السمسار"},
        {key:"brokerPhone",label:"رقم تليفون السمسار",type:"tel"},
        {key:"sellerName",label:"اسم البائع"},
        {key:"sellerPhone",label:"رقم تليفون البائع",type:"tel"},
        {key:"sellerNationalId",label:"رقم بطاقة البائع",type:"text"},
        {key:"sellerAddress",label:"عنوان البائع",type:"textarea",full:true},
        {key:"salePrice",label:"إجمالي سعر البيع",type:"number"},
        {key:"saleDate",label:"تاريخ البيع",type:"date"},
        {key:"saleInitialPayment",label:"المبلغ المدفوع عند البيع (الدفعة الأولى)",type:"number"},
        {key:"salePaymentMethod",label:"طريقة تحصيل الدفعة الأولى",type:"select",options:["نقداً","تحويل بنكي","شيك","بطاقة","أخرى"]},
        {key:"status",label:"حالة السيارة",type:"select",options:["قيد البيع",{value:"خالص الثمن",label:"البيع بالكاش"},"متبقي","تقسيط","مباع"]},
        {key:"nextDueDate",label:"موعد القسط القادم (اختياري)",type:"date"},
        {key:"customer",label:"اسم العميل"},
        {key:"phone",label:"رقم الهاتف",type:"tel"},
        {key:"notes",label:"ملاحظات",type:"textarea",full:true}
      ]
    },
    expenses: {
      title:"المصروف",
      fields:[
        {key:"date",label:"التاريخ",type:"date"},
        {key:"category",label:"بند المصروف",type:"select",options:["إيجار","رواتب وأجور","كهرباء ومرافق","مستلزمات","صيانة","تسويق وإعلانات","انتقالات","رسوم حكومية","أخرى"]},
        {key:"carId",label:"السيارة المرتبطة بالصيانة",type:"select",options:[],showWhen:{field:"category",value:"صيانة"}},
        {key:"description",label:"البيان",required:true},
        {key:"amount",label:"المبلغ",type:"number",required:true},
        {key:"paymentMethod",label:"طريقة الدفع",type:"select",options:["نقداً","تحويل بنكي","شيك","بطاقة","أخرى"]},
        {key:"recipient",label:"المستلم / المورد"},
        {key:"notes",label:"ملاحظات",type:"textarea",full:true}
      ]
    },
    debts: {
      title:"الذمة / القسط",
      fields:[
        {key:"partyName",label:"اسم العميل / الجهة",required:true},
        {key:"nature",label:"طبيعة المبلغ",type:"select",options:["لنا (مستحق للمعرض)","علينا (مستحق على المعرض)"]},
        {key:"description",label:"البيان"},
        {key:"totalAmount",label:"إجمالي المبلغ",type:"number",required:true},
        {key:"paidAmount",label:"المبلغ المسدد",type:"number"},
        {key:"dueDate",label:"تاريخ الاستحقاق",type:"date"},
        {key:"status",label:"الحالة",type:"select",options:["منتظم","متأخر","قيد المتابعة","تم السداد"]},
        {key:"phone",label:"رقم الهاتف",type:"tel"},
        {key:"notes",label:"ملاحظات",type:"textarea",full:true}
      ]
    },
    capital: {
      title:"حركة رأس المال",
      fields:[
        {key:"date",label:"التاريخ",type:"date"},
        {key:"partner",label:"الشريك / المودع",required:true},
        {key:"movementType",label:"نوع الحركة",type:"select",options:["إيداع رأس مال","زيادة رأس مال","مسحوبات أرباح شركاء","مسحوبات شخصية شركاء","تمويل إضافي / جاري شريك","استرداد مسحوبات"]},
        {key:"deposited",label:"المودع (داخل)",type:"number"},
        {key:"withdrawn",label:"المسحوب (خارج)",type:"number"},
        {key:"method",label:"طريقة المعاملة",type:"select",options:["نقداً بالخزينة","تحويل بنكي","شيك بنكي","إيداع بنكي مباشر","رصيد افتتاحي"]},
        {key:"receiptNo",label:"رقم الإيصال"},
        {key:"profitLossType",label:"نوع الربح / الخسارة",type:"select",options:["","ربح من شخص","خسارة لشخص"]},
        {key:"profitLossAmount",label:"قيمة الربح / الخسارة",type:"number"},
        {key:"description",label:"البيان",type:"textarea",full:true}
      ]
    },
    financialTransactions: {
      title:"حركة مالية جديدة",
      fields:[
        {key:"date",label:"تاريخ الحركة",type:"date",required:true},
        {key:"category",label:"نوع الحركة",type:"select",options:["تحصيل من عميل","سداد ثمن شراء سيارة","سداد تجهيز سيارة","وارد عمولة وساطة بيع سيارة","منصرف عمولة وساطة بيع سيارة","حركة واردة أخرى","حركة منصرفة أخرى"],required:true},
        {key:"payment_method",label:"طريقة الدفع",type:"select",options:["نقداً","تحويل بنكي","شيك","بطاقة","أخرى"],required:true},
        {key:"amount",label:"المبلغ",type:"number",required:true},
        {key:"car_id",label:"السيارة المرتبطة (عند الحاجة)",type:"select",options:[],showWhen:{field:"category",values:["تحصيل من عميل","سداد ثمن شراء سيارة","سداد تجهيز سيارة","وارد عمولة وساطة بيع سيارة","منصرف عمولة وساطة بيع سيارة"]}},
        {key:"car_external_name",label:"اسم السيارة من خارج المعرض",showWhen:{field:"car_id",value:"__other__"}},
        {key:"person_name",label:"اسم الشخص / الشركة / الجهة"},
        {key:"reference",label:"رقم الإيصال / المرجع"},
        {key:"description",label:"البيان والملاحظات",type:"textarea",full:true}
      ]
    },
    partnerPayouts: {
      title:"سحب من رصيد شريك",
      fields:[
        {key:"date",label:"تاريخ السحب",type:"date"},
        {key:"partner",label:"الشريك",type:"select",options:[],required:true},
        {key:"amount",label:"مبلغ السحب",type:"number",required:true},
        {key:"method",label:"طريقة الصرف",type:"select",options:["نقداً من الخزينة","تحويل بنكي","شيك بنكي","أخرى"]},
        {key:"description",label:"بيان السحب",type:"textarea",full:true}
      ]
    }
  };
  let session = null;
  let role = null;
  let isCashbookOwner = false;
  let state = emptyState();
  let recordId = null;
  let requests = [];
  let expenseWorkspace = {expenses:[],cars:[],custody_balance:0,custody_movements:[]};
  let expenseCustodyReimbursements = [];
  let adminCustodyWorkspace = {custody_balance:0,custody_movements:[],custody_holder:"AN"};
  let employeeAdvances = [];
  let expenseCustodyCounts = [];
  let expenseCustodyCountFrequency = "daily";
  let expenseCustodyCloseMonth = "";
  let expenseCustodyMonthlyClosing = null;
  let expenseCustodyPreviousMonthlyClosing = null;
  let adminCustodyMonthlyClosures = [];
  let expenseReviewerTab = "expenses";
  let expenseLedgerMonth = "";
  let expenseLedgerDay = "";
  let expenseFilters={from:"",to:"",category:"",employee:""};
  let expenseReportMode="daily";
  let expenseReportValue="";
  let expenseCustodyAlertLimit=5000;
  let expenseCars = [];
  let staffRows = [];
  let employeeAttendanceRows = [];
  let employeeCustomerRows = [];
  let hrProfiles = [];
  let hrLeaveRequests = [];
  let hrAttendanceRows = [];
  let hrSalarySettings = [];
  let hrPayrollClosures = [];
  let hrDocuments=[],hrPayrollEntries=[],hrTasks=[],hrReviews=[],hrAuditRows=[],hrAdvanceRequests=[];
  let employeePortalHr={profile:null,salary:null,entries:[],tasks:[],reviews:[],advanceRequests:[]};
  let hrSelectedMonth = "";
  let aiConversation = [];
  let financialTransactions = [];
  let traderAdvanceSearchRows = [];
  let cashReconciliations = [];
  let auditEntries = [];
  let backupEntries = [];

  let notificationRows = [];
  let notificationChannel = null;
  let coreRealtimeChannel = null;
  let coreRealtimeRefreshTimer = null;
  let hrRealtimeChannel = null;
  let employeeRealtimeChannel = null;
  let hrRealtimeRefreshTimer = null;
  let employeeRealtimeRefreshTimer = null;
  let notificationPanelOpen = false;
  let trafficInvoiceOpenId = "";
  let trafficInvoiceArchiveYear = "";
  let trafficInvoiceArchiveMonth = "";
  let trafficInvoiceArchiveDay = "";
  let lastSystemErrorReport = 0;
  const PUSH_API = "/api/push";

  try{const v=localStorage.getItem("isMotorsExpenseCustodyAlertLimit");if(v!==null&&Number.isFinite(Number(v))&&Number(v)>=0)expenseCustodyAlertLimit=Number(v);}catch(_){}
  function b64UrlToBytes(value) {
    const padding = "=".repeat((4 - value.length % 4) % 4);
    const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, ch => ch.charCodeAt(0));
  }
  async function pushApi(action, payload) {
    const auth = await db.auth.getSession();
    const accessToken = auth.data && auth.data.session && auth.data.session.access_token;
    if (!accessToken) throw new Error("انتهت جلسة الدخول. سجّل الدخول مرة أخرى.");
    const response = await fetch(PUSH_API, {
      method: "POST",
      headers: {"Content-Type":"application/json","Authorization":"Bearer "+accessToken},
      body: JSON.stringify(Object.assign({action}, payload || {}))
    });
    const result = await response.json().catch(()=>({}));
    if (!response.ok) throw new Error(result.error || "تعذر إكمال عملية الإشعارات.");
    return result;
  }
  async function loadNotificationRows() {
    const result = await db.from("app_notifications").select("id,kind,title,body,dedupe_key,read_at,created_at")
      .eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(40);
    if (result.error) throw result.error;
    notificationRows = result.data || [];
    renderNotificationPanel();
  }
  function renderNotificationPanel() {
    const panel=$("notificationsPanel");
    const count=$("notificationsCount");
    if(!panel||!count)return;
    const unread=notificationRows.filter(row=>!row.read_at).length;
    count.textContent=unread>99?"99+":String(unread);
    count.hidden=unread===0;
    const cards=notificationRows.length?notificationRows.map(row=>
      '<article class="notification-item '+(row.read_at?"is-read":"is-unread")+'"><div class="notification-item-head"><strong>'+esc(row.title)+'</strong><span>'+dateText(String(row.created_at||"").slice(0,16).replace("T"," "))+'</span></div><p>'+esc(row.body)+'</p>'+(row.read_at?"":'<button class="btn btn-ghost btn-small" data-notification-read="'+esc(row.id)+'">تمييز كمقروء</button>')+'</article>'
    ).join(""):'<p class="muted notification-empty">لا توجد إشعارات حتى الآن.</p>';
    const notificationActions=(role==="admin"||role==="employee_manager")
      ? '<button class="btn btn-primary btn-small" data-notification-enable>تفعيل إشعارات الهاتف</button><span class="muted">اسمح بالإشعارات على الهاتف لإيصال التنبيهات</span>'
      : '<span class="muted">مركز الإشعارات</span>';
    panel.innerHTML='<div class="notification-panel-head"><strong>'+(role==="employee_manager"?"مركز إشعارات مدير الموظفين":"الإشعارات")+'</strong><button class="btn btn-ghost btn-small" data-notification-close>إغلاق</button></div><div class="notification-panel-actions">'+notificationActions+'</div><div class="notification-list">'+cards+'</div>';
    panel.hidden=!notificationPanelOpen;
    translateDOM(panel);
  }
  function renderRealtimeSafe(){
    const active=document.activeElement;
    if(active&&["INPUT","TEXTAREA","SELECT"].includes(active.tagName))return;
    render();
  }
  function initCoreRealtime(){
    if(role!=="admin"||!session||coreRealtimeChannel)return;
    const owner=session.user.id;
    const refresh=()=>{
      clearTimeout(coreRealtimeRefreshTimer);
      coreRealtimeRefreshTimer=setTimeout(async()=>{
        try{
          const [record,transactions,reconciliations,audits,backups,submissions]=await Promise.all([
            db.from("app_records").select("id,payload,updated_at").eq("user_id",owner).eq("record_type","settings").eq("record_key","main").maybeSingle(),
            db.from("financial_transactions").select("*").eq("user_id",owner).order("transaction_date",{ascending:false}).order("created_at",{ascending:false}).limit(3000),
            db.from("cash_reconciliations").select("*").eq("user_id",owner).order("reconciliation_date",{ascending:false}).limit(180),
            db.from("audit_logs").select("id,created_at,event_type,entity_type,entity_id,description,before_data,after_data").eq("user_id",owner).order("created_at",{ascending:false}).limit(500),
            db.from("app_backups").select("id,created_at,backup_type,label").eq("user_id",owner).order("created_at",{ascending:false}).limit(60),
            db.from("expense_submissions").select("*").order("created_at",{ascending:false})
          ]);
          for(const result of [record,transactions,reconciliations,audits,backups,submissions])if(result.error)throw result.error;
          if(record.data){
            const localDirty=JSON.stringify(state)!==JSON.stringify(persistedState);
            if(!saving&&!localDirty){state=normaliseState(record.data.payload);persistedState=clone(state);}
            else if(localDirty){setSync("تحديث من جهاز آخر","busy");}
          }
          financialTransactions=transactions.data||[];
          cashReconciliations=reconciliations.data||[];
          auditEntries=audits.data||[];
          backupEntries=backups.data||[];
          requests=submissions.data||[];
          if(!saving)setSync("متصل","");
          renderRealtimeSafe();
        }catch(error){console.warn("cross-device realtime refresh failed",error.message);setSync("تعذر تحديث البيانات","offline");}
      },400);
    };
    let channel=db.channel("is-motors-core-sync-"+owner);
    [["app_records","user_id"],["financial_transactions","user_id"],["cash_reconciliations","user_id"],["audit_logs","user_id"],["app_backups","user_id"]].forEach(([table,column])=>{
      channel=channel.on("postgres_changes",{event:"*",schema:"public",table,filter:column+"=eq."+owner},refresh);
    });
    channel=channel.on("postgres_changes",{event:"*",schema:"public",table:"expense_submissions"},refresh);
    coreRealtimeChannel=channel.subscribe();
  }
  function deliverPhoneNotification(row) {
    if(!row||!session)return;
    if(window.ISMotorsNative&&typeof window.ISMotorsNative.notify==="function"){
      try{window.ISMotorsNative.showNotification(String(row.title||"تنبيه ISLAM RAAFAT AL-FAYED MOTORS"),String(row.body||""),String(row.id||""));}catch(error){console.warn("native notification unavailable",error);}
    }
    pushApi("deliver",{notificationId:row.id}).catch(error=>console.warn("web push delivery unavailable",error.message));
  }
  async function initAdminNotifications() {
    if(role!=="admin"||!session)return;
    try { await loadNotificationRows(); } catch(error) { console.warn("notifications unavailable",error.message); }
    if(notificationChannel) return;
    notificationChannel=db.channel("is-motors-admin-notifications")
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"app_notifications",filter:"user_id=eq."+session.user.id},payload=>{
        if(!payload.new)return;
        notificationRows.unshift(payload.new);
        notificationRows=notificationRows.slice(0,40);
        renderNotificationPanel();
        deliverPhoneNotification(payload.new);
        if(currentView==="management")render();
        // Do not turn incoming notifications into error toasts: toast() reports errors
        // back to this same notification channel, which would create a recursive loop.
      }).subscribe();
    renderNotificationPanel();
  }
  async function initHrManagerNotifications() {
    if(role!=="employee_manager"||!session)return;
    try {
      const refreshed=await db.rpc("hr_manager_refresh_notifications");
      if(refreshed.error)throw refreshed.error;
      await loadNotificationRows();
    } catch(error) {
      console.warn("HR notifications unavailable",error.message);
    }
    if(notificationChannel)return;
    notificationChannel=db.channel("is-motors-hr-notifications-"+session.user.id)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"app_notifications",filter:"user_id=eq."+session.user.id},payload=>{
        if(!payload.new)return;
        notificationRows.unshift(payload.new);
        notificationRows=notificationRows.slice(0,40);
        renderNotificationPanel();
        deliverPhoneNotification(payload.new);
      }).subscribe();
    renderNotificationPanel();
    initHrManagerRealtime();
  }
  function initHrManagerRealtime(){
    if(role!=="employee_manager"||!session||hrRealtimeChannel)return;
    const refresh=()=>{
      clearTimeout(hrRealtimeRefreshTimer);
      hrRealtimeRefreshTimer=setTimeout(async()=>{
        try{await Promise.all([loadHrData(),loadRequests()]);renderRealtimeSafe();}catch(error){console.warn("HR realtime refresh failed",error.message);}
      },350);
    };
    const tables=["hr_employee_profiles","hr_leave_requests","employee_attendance","hr_salary_settings","hr_payroll_closures","hr_employee_documents","hr_payroll_entries","hr_tasks","hr_performance_reviews","hr_advance_requests","expense_submissions"];
    let channel=db.channel("is-motors-hr-data-"+session.user.id);
    tables.forEach(table=>{channel=channel.on("postgres_changes",{event:"*",schema:"public",table},refresh);});
    hrRealtimeChannel=channel.subscribe();
  }
  async function initEmployeeNotifications(){
    if(role!=="user"||!session)return;
    try{await loadNotificationRows();}catch(error){console.warn("employee notifications unavailable",error.message);}
    if(notificationChannel)return;
    notificationChannel=db.channel("is-motors-employee-notifications-"+session.user.id)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"app_notifications",filter:"user_id=eq."+session.user.id},payload=>{
        if(!payload.new)return;
        notificationRows.unshift(payload.new);notificationRows=notificationRows.slice(0,40);
        deliverPhoneNotification(payload.new);
      }).subscribe();
  }
  function initEmployeeRealtime(){
    if(role!=="user"||!session||employeeRealtimeChannel)return;
    const refresh=()=>{
      clearTimeout(employeeRealtimeRefreshTimer);
      employeeRealtimeRefreshTimer=setTimeout(async()=>{
        try{await Promise.all([loadEmployeeAttendance(),loadEmployeePortalHrData()]);renderEmployeePortal();}catch(error){console.warn("Employee realtime refresh failed",error.message);}
      },350);
    };
    const id=session.user.id;
    let channel=db.channel("is-motors-employee-data-"+id);
    [["hr_employee_profiles","user_id"],["hr_leave_requests","user_id"],["employee_attendance","user_id"],["hr_salary_settings","user_id"],["hr_payroll_entries","user_id"],["hr_performance_reviews","user_id"],["hr_advance_requests","user_id"],["hr_tasks","assigned_to"]].forEach(([table,column])=>{
      channel=channel.on("postgres_changes",{event:"*",schema:"public",table,filter:column+"=eq."+id},refresh);
    });
    employeeRealtimeChannel=channel.subscribe();
  }
  async function enablePhonePush() {
    if(window.ISMotorsNative&&typeof window.ISMotorsNative.requestNotificationPermission==="function"){
      window.ISMotorsNative.requestNotificationPermission();
      toast("تم طلب إذن إشعارات تطبيق ISLAM RAAFAT AL-FAYED MOTORS. اسمح بها من نافذة Android.","success");
      return;
    }
    if(!("serviceWorker" in navigator)||!("PushManager" in window)||!("Notification" in window)){
      toast("المتصفح الحالي لا يدعم إشعارات الويب. افتح الموقع من Chrome على Android.","error");return;
    }
    try {
      const permission=await Notification.requestPermission();
      if(permission!=="granted"){toast("لم يتم السماح بالإشعارات من إعدادات المتصفح.","error");return;}
      const keyResponse=await fetch(PUSH_API);
      const keyData=await keyResponse.json();
      if(!keyResponse.ok||!keyData.publicKey)throw new Error("تعذر تحميل مفتاح إشعارات الموقع.");
      const registration=await navigator.serviceWorker.register("/push-sw.js",{scope:"/"});
      let subscription=await registration.pushManager.getSubscription();
      if(!subscription) subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64UrlToBytes(keyData.publicKey)});
      await pushApi("subscribe",{subscription:subscription.toJSON(),userAgent:navigator.userAgent.slice(0,240)});
      await pushApi("test",{});
      toast("تم تفعيل إشعارات الهاتف وإرسال إشعار تجريبي.","success");
      renderNotificationPanel();
    } catch(error) {
      toast("تعذر تفعيل إشعارات الهاتف: "+(error.message||"خطأ غير معروف"),"error");
    }
  }
  async function reportSystemIssue(kind,title,body,dedupeKey) {
    if(role!=="admin"||!session)return;
    try { await pushApi("notify",{kind,title,body:String(body||"").slice(0,700),dedupeKey:dedupeKey||""}); }
    catch(error) { console.warn("system notification delivery failed",error.message); }
  }
  async function markNotificationRead(id) {
    const result=await db.from("app_notifications").update({read_at:new Date().toISOString()})
      .eq("id",id).eq("user_id",session.user.id);
    if(result.error){toast("تعذر تحديث الإشعار: "+result.error.message,"error");return;}
    await loadNotificationRows();
    if(currentView==="management")render();
  }

  let financialLedgerLoaded = false;
  let persistedState = null;
  let selectedCustomer = "";
  let currentView = "overview";
  let debtSectionTab = "installments";
  let debtSettlementTab = "receivable";
  let debtSettlementOpenId = "";
  let debtSettlementSaving = false;
  let editingCollection = null;
  let editingId = null;
  let saving = false;
  let reportYear = "ALL";
  let reportMonth = "ALL";
  const currentLocal = new Date();
  let cashbookYear = String(currentLocal.getFullYear());
  let cashbookMonth = String(currentLocal.getMonth()+1).padStart(2,"0");
  let cashbookDay = "";
  let closeYear = String(currentLocal.getMonth() === 0 ? currentLocal.getFullYear()-1 : currentLocal.getFullYear());
  let closeMonth = currentLocal.getMonth() === 0 ? 12 : currentLocal.getMonth();
  let closeAnnualYear = String(currentLocal.getFullYear()-1);
  let toastTimer = null;

  function toast(message, type) {
    const box = $("toast");
    box.textContent = translateText(message);
    box.className = "toast show " + (type || "");
    if(type==="error" && role==="admin" && session && typeof reportSystemIssue==="function") {
      const safeMessage=String(message||"خطأ غير محدد").replace(/https?:\/\/\S+/g,"[رابط مخفي]").slice(0,350);
      reportSystemIssue("error","خطأ أثناء تنفيذ عملية",safeMessage,"handled-error:"+safeMessage);
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.className = "toast"; }, 3600);
  }
  function setSync(text, mode) {
    const el = $("syncBadge");
    if (!el) return;
    el.textContent = "● " + text;
    el.className = "sync-badge " + (mode || "");
  }
  function showLogin() {
    $("bootScreen").hidden = true;
    $("loginScreen").hidden = false;
    $("appShell").hidden = true;
    $("employeeShell").hidden = true;
  }
  const SESSION_IDLE_LIMIT_MS=180000, SESSION_WARNING_MS=30000, SESSION_MAX_AGE_MS=28800000;
  const SESSION_KEYS={user:"is-motors-session-user",started:"is-motors-session-started",activity:"is-motors-session-activity",logout:"is-motors-session-logout"};
  let sessionGuardActive=false,sessionGuardUserId="",sessionStartedAt=0,sessionLastActivityAt=0,sessionGuardTimer=null,sessionChannel=null,sessionWarningDialog=null,sessionActivityListenersReady=false,sessionActivityBroadcastAt=0,sessionLogoutInProgress=false,lastPointerPosition=null,sessionServerHeartbeatAt=0,sessionHeartbeatInFlight=false;
  function sessionRead(key){try{return localStorage.getItem(key);}catch(_){return null;}}
  function sessionWrite(key,value){try{localStorage.setItem(key,value);}catch(_){}}
  function clearSessionGuard(clearShared){
    sessionGuardActive=false;sessionGuardUserId="";clearInterval(sessionGuardTimer);sessionGuardTimer=null;
    if(sessionWarningDialog&&sessionWarningDialog.open)sessionWarningDialog.close();
    if(sessionChannel){try{sessionChannel.close();}catch(_){}sessionChannel=null;}
    if(clearShared)Object.entries(SESSION_KEYS).forEach(([name,key])=>{if(name==="logout")return;try{localStorage.removeItem(key);}catch(_){}});
  }
  function ensureSessionWarning(){
    if(sessionWarningDialog)return sessionWarningDialog;
    const dialog=document.createElement("dialog");dialog.id="sessionTimeoutWarning";dialog.dir="rtl";
    dialog.style.cssText="width:min(440px,calc(100% - 32px));border:1px solid #dbe4ef;border-radius:18px;padding:24px;background:#fff;color:#172338;box-shadow:0 24px 80px rgba(12,28,50,.28);font-family:Cairo,system-ui,sans-serif";
    dialog.innerHTML='<h2 style="font-size:20px;margin:0 0 10px">تنبيه انتهاء الجلسة</h2><p id="sessionTimeoutMessage" style="line-height:1.8;margin:0 0 18px;color:#526176">سيتم تسجيل خروجك تلقائيًا خلال 30 ثانية بسبب عدم النشاط. احفظ أي بيانات غير محفوظة.</p><div style="display:flex;gap:10px;flex-wrap:wrap"><button id="sessionContinueBtn" type="button" style="border:0;border-radius:10px;padding:11px 18px;background:#1769aa;color:#fff;font:inherit;font-weight:700">استمرار العمل</button><button id="sessionLogoutNowBtn" type="button" style="border:1px solid #d5deea;border-radius:10px;padding:11px 18px;background:#f7f9fc;color:#334155;font:inherit">تسجيل الخروج الآن</button></div>';
    dialog.addEventListener("cancel",event=>event.preventDefault());document.body.appendChild(dialog);
    dialog.querySelector("#sessionContinueBtn").addEventListener("click",recordSessionActivity);
    dialog.querySelector("#sessionLogoutNowBtn").addEventListener("click",()=>logout({scope:"local"}));
    sessionWarningDialog=dialog;return dialog;
  }
  function showSessionWarning(message){const d=ensureSessionWarning();d.querySelector("#sessionTimeoutMessage").textContent=message;if(!d.open)d.showModal();}
  function hideSessionWarning(){if(sessionWarningDialog&&sessionWarningDialog.open)sessionWarningDialog.close();}
  function broadcastSessionMessage(message){if(sessionChannel){try{sessionChannel.postMessage(message);}catch(_){}}}
  function receiveSessionActivity(at,userId){if(!sessionGuardActive||userId!==sessionGuardUserId||!Number.isFinite(at))return;if(at>sessionLastActivityAt)sessionLastActivityAt=at;if(Date.now()-sessionStartedAt<SESSION_MAX_AGE_MS)hideSessionWarning();}
  async function touchServerSession(){
    if(!sessionGuardActive||!session||!session.user||sessionHeartbeatInFlight)return;
    const now=Date.now();
    if(now-sessionServerHeartbeatAt<30000)return;
    sessionHeartbeatInFlight=true;
    try{
      const result=await db.rpc("touch_current_session");
      if(result.error){
        const message=String(result.error.message||"");
        if(message.includes("SESSION_EXPIRED")||result.data===false)logout({scope:"local"});
        else sessionServerHeartbeatAt=Date.now()-25000;
        return;
      }
      if(result.data!==true){logout({scope:"local"});return;}
      sessionServerHeartbeatAt=Date.now();
    }catch(_){sessionServerHeartbeatAt=Date.now()-25000;}
    finally{sessionHeartbeatInFlight=false;}
  }
  function recordSessionActivity(){
    if(!sessionGuardActive||!sessionGuardUserId)return;
    const now=Date.now();sessionLastActivityAt=now;hideSessionWarning();
    touchServerSession();
    if(now-sessionActivityBroadcastAt<1500)return;sessionActivityBroadcastAt=now;
    sessionWrite(SESSION_KEYS.activity,JSON.stringify({userId:sessionGuardUserId,at:now}));
    broadcastSessionMessage({type:"activity",userId:sessionGuardUserId,at:now});
  }
  function sessionGuardTick(){
    if(!sessionGuardActive||!session)return;
    const now=Date.now(),maxAge=now-sessionStartedAt,idleAge=now-sessionLastActivityAt;
    if(maxAge>=SESSION_MAX_AGE_MS||idleAge>=SESSION_IDLE_LIMIT_MS){logout({scope:"local"});return;}
    if(idleAge>=SESSION_IDLE_LIMIT_MS-SESSION_WARNING_MS){
      const seconds=Math.max(1,Math.ceil((SESSION_IDLE_LIMIT_MS-idleAge)/1000));
      showSessionWarning("سيتم تسجيل خروجك تلقائيًا خلال "+seconds+" ثانية بسبب عدم النشاط. احفظ أي بيانات غير محفوظة.");
    }else if(SESSION_MAX_AGE_MS-maxAge<=SESSION_WARNING_MS){
      showSessionWarning("وصلت إلى الحد الأقصى لمدة الجلسة. سيتم تسجيل خروجك خلال 30 ثانية، ويلزم تسجيل الدخول من جديد.");
    }else hideSessionWarning();
  }
  function startSessionGuard(authSession){
    const userId=authSession&&authSession.user&&authSession.user.id;if(!userId)return;
    if(sessionGuardActive&&sessionGuardUserId===userId)return;clearSessionGuard(false);
    sessionGuardActive=true;sessionGuardUserId=userId;sessionServerHeartbeatAt=Date.now();
    const savedUser=sessionRead(SESSION_KEYS.user),savedStart=Number(sessionRead(SESSION_KEYS.started));
    let savedActivity=null;try{const raw=sessionRead(SESSION_KEYS.activity);savedActivity=raw?JSON.parse(raw):null;}catch(_){}
    sessionStartedAt=savedUser===userId&&savedStart>0?savedStart:Date.now();
    sessionLastActivityAt=savedActivity&&savedActivity.userId===userId&&Number.isFinite(savedActivity.at)?savedActivity.at:Date.now();
    if(sessionLastActivityAt>Date.now())sessionLastActivityAt=Date.now();
    sessionWrite(SESSION_KEYS.user,userId);sessionWrite(SESSION_KEYS.started,String(sessionStartedAt));
    if(!savedActivity||savedActivity.userId!==userId){sessionLastActivityAt=Date.now();sessionWrite(SESSION_KEYS.activity,JSON.stringify({userId,at:sessionLastActivityAt}));}
    if(typeof BroadcastChannel!=="undefined"){
      try{sessionChannel=new BroadcastChannel("is-motors-session-guard");sessionChannel.onmessage=event=>{
        const data=event&&event.data;if(!data||data.userId!==sessionGuardUserId)return;
        if(data.type==="activity")receiveSessionActivity(Number(data.at),data.userId);
        if(data.type==="logout")logout({scope:"local",broadcast:false});
      };}catch(_){sessionChannel=null;}
    }
    if(!sessionActivityListenersReady){
      sessionActivityListenersReady=true;
      document.addEventListener("pointerdown",recordSessionActivity,true);
      document.addEventListener("keydown",recordSessionActivity,true);
      document.addEventListener("touchstart",recordSessionActivity,{capture:true,passive:true});
      document.addEventListener("wheel",recordSessionActivity,{capture:true,passive:true});
      document.addEventListener("click",recordSessionActivity,true);
      document.addEventListener("scroll",recordSessionActivity,true);
      document.addEventListener("pointermove",event=>{
        const point={x:event.clientX,y:event.clientY},previous=lastPointerPosition;lastPointerPosition=point;
        if(previous&&Math.abs(point.x-previous.x)+Math.abs(point.y-previous.y)<8)return;recordSessionActivity();
      },{capture:true,passive:true});
      window.addEventListener("storage",event=>{
        if(event.key===SESSION_KEYS.activity&&event.newValue){try{const data=JSON.parse(event.newValue);receiveSessionActivity(Number(data.at),data.userId);}catch(_){}}
        if(event.key===SESSION_KEYS.logout&&event.newValue){try{const data=JSON.parse(event.newValue);if(sessionGuardActive&&data.userId===sessionGuardUserId)logout({scope:"local",broadcast:false});}catch(_){}}
      });
      document.addEventListener("visibilitychange",()=>{if(!document.hidden)sessionGuardTick();});
      window.addEventListener("pageshow",sessionGuardTick);
    }
    clearInterval(sessionGuardTimer);sessionGuardTimer=setInterval(sessionGuardTick,1000);sessionGuardTick();
  }
  function showLoading(message) {
    $("bootScreen").hidden = false;
    $("bootScreen").querySelector(".muted").textContent = message || "جاري الاتصال...";
    $("loginScreen").hidden = true;
    $("appShell").hidden = true;
    $("employeeShell").hidden = true;
  }
  function normaliseState(payload) {
    const base = emptyState();
    const source = payload && typeof payload === "object" ? payload : {};
    const incoming = source.state && typeof source.state === "object" ? Object.assign({}, source.state, source) : source;
    Object.keys(base).forEach((key) => {
      if (incoming[key] !== undefined && incoming[key] !== null) base[key] = incoming[key];
    });
    ["cars","rentalCars","rentalContracts","rentalExpenses","rentalProfitSettlements","expenses","debts","capital","partnerMovements","documents","financeCommissions","financeCommissionProviders","trafficInvoices"].forEach((key) => {
      if (!Array.isArray(base[key])) base[key] = [];
    });
    if (!base.closings || typeof base.closings !== "object") base.closings = {};
    base.closings = Object.assign({annual:{},halves:{},months:{},snapshots:[],audit:[]},base.closings);
    if (!base.closings.months || typeof base.closings.months !== "object") base.closings.months = {};
    if (!base.closings.annual || typeof base.closings.annual !== "object") base.closings.annual = {};
    if (!Array.isArray(base.closings.snapshots)) base.closings.snapshots = [];
    if (!Array.isArray(base.closings.audit)) base.closings.audit = [];
    if (!base.appSettings || typeof base.appSettings !== "object") base.appSettings = {name:"ISLAM RAAFAT AL-FAYED MOTORS"};
    return base;
  }


  function showAdminTotpPanel(mode, details) {
    $("bootScreen").hidden = true;
    $("loginScreen").hidden = false;
    $("appShell").hidden = true;
    $("employeeShell").hidden = true;
    const loginCard = $("loginScreen").querySelector(".auth-card");
    if (loginCard) loginCard.hidden = true;
    let panel = $("adminMfaPanel");
    if (!panel) {
      panel = document.createElement("section");
      panel.id = "adminMfaPanel";
      panel.className = "auth-card";
      panel.style.cssText = "width:min(100% - 32px,480px);margin:24px auto;background:#fff;border:1px solid #dce5f2;border-radius:22px;padding:26px;box-shadow:0 18px 55px rgba(25,55,95,.12);text-align:center";
      $("loginScreen").appendChild(panel);
    }
    const setup = mode === "enroll";
    panel.innerHTML = '<div class="brand-mark large">IRF</div><p class="eyebrow">ISLAM RAAFAT AL-FAYED MOTORS</p><h1 style="font-size:22px;margin:12px 0"> '+(setup?'تفعيل التحقق بخطوتين':'تأكيد هوية مدير النظام')+'</h1><p class="muted" style="line-height:1.8">'+(setup?'افتح Google Authenticator واضغط (+) ثم «مسح رمز QR» لإضافة حساب المعرض.':'افتح Google Authenticator واكتب رمز التحقق الحالي المكوّن من 6 أرقام.')+'</p>' +
      (setup?'<img id="adminMfaQr" alt="رمز QR لربط Google Authenticator" style="width:220px;height:220px;max-width:100%;margin:14px auto;display:block;background:#fff;padding:8px;border:1px solid #e5eaf1;border-radius:12px">':'')+
      '<form id="adminMfaVerifyForm" class="form-stack" style="text-align:right"><label>رمز التحقق من التطبيق<input id="adminMfaCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required placeholder="000000" dir="ltr" style="text-align:center;letter-spacing:8px;font-size:24px"></label><button id="adminMfaVerifyBtn" class="btn btn-primary btn-wide" type="submit">'+(setup?'تأكيد الربط وفتح لوحة الإدارة':'تحقق وافتح لوحة الإدارة')+'</button><p id="adminMfaError" class="form-error" role="alert"></p></form><button id="adminMfaLogoutBtn" class="btn btn-ghost btn-small" type="button" style="margin-top:12px">إلغاء وتسجيل الخروج</button>';
    if (setup && details && details.qrCode) $("adminMfaQr").src = details.qrCode;
    $("adminMfaVerifyForm").onsubmit = async (event) => {
      event.preventDefault();
      const button=$("adminMfaVerifyBtn"), error=$("adminMfaError"), code=$("adminMfaCode").value.replace(/\D/g,"");
      error.textContent="";
      if(!/^\d{6}$/.test(code)){error.textContent="اكتب الرمز المكوّن من 6 أرقام.";return;}
      button.disabled=true;button.textContent="جارٍ التحقق...";
      try {
        const challenge=await db.auth.mfa.challenge({factorId:details.factorId});
        if(challenge.error) throw challenge.error;
        const verified=await db.auth.mfa.verify({factorId:details.factorId,challengeId:challenge.data.id,code});
        if(verified.error) throw verified.error;
        const refreshed=await db.auth.refreshSession();
        if(refreshed.error) throw refreshed.error;
        const assurance=await db.auth.mfa.getAuthenticatorAssuranceLevel();
        if(assurance.error) throw assurance.error;
        if(assurance.data.currentLevel!=="aal2") throw new Error("لم يكتمل التحقق بخطوتين. حاول مرة أخرى.");
        const activeSession=refreshed.data.session;
        session=activeSession;
        role=null;
        panel.remove();
        if(loginCard) loginCard.hidden=false;
        await boot(activeSession);
      } catch(error) {
        $("adminMfaError").textContent=error.message||"تعذر التحقق من الرمز. تأكد من الوقت وحاول مرة أخرى.";
        $("adminMfaCode").value="";
        $("adminMfaCode").focus();
      } finally {
        if($("adminMfaVerifyBtn")){ $("adminMfaVerifyBtn").disabled=false; $("adminMfaVerifyBtn").textContent=setup?"تأكيد الربط وفتح لوحة الإدارة":"تحقق وافتح لوحة الإدارة"; }
      }
    };
    $("adminMfaLogoutBtn").onclick=async()=>{await db.auth.signOut();session=null;role=null;panel.remove();if(loginCard)loginCard.hidden=false;showLogin();};
    setTimeout(()=>{const input=$("adminMfaCode");if(input)input.focus();},50);
  }

  async function enforceAdminTotp(authSession) {
    const assurance=await db.auth.mfa.getAuthenticatorAssuranceLevel();
    if(assurance.error) throw assurance.error;
    if(assurance.data.currentLevel==="aal2") return true;
    const listed=await db.auth.mfa.listFactors();
    if(listed.error) throw listed.error;
    const verified=(listed.data.totp||[]).find(f=>f.status==="verified");
    if(verified) {
      showAdminTotpPanel("challenge",{factorId:verified.id});
      return false;
    }
    const pending=(listed.data.totp||[]).filter(f=>f.status!=="verified");
    for(const factor of pending) {
      const removed=await db.auth.mfa.unenroll({factorId:factor.id});
      if(removed.error) throw removed.error;
    }
    const enrolled=await db.auth.mfa.enroll({factorType:"totp",friendlyName:"Google Authenticator - IS Motors Admin"});
    if(enrolled.error) throw enrolled.error;
    if(!enrolled.data || !enrolled.data.id || !enrolled.data.totp || !enrolled.data.totp.qr_code) throw new Error("تعذر إنشاء رمز الربط. حاول إعادة تحميل الصفحة.");
    showAdminTotpPanel("enroll",{factorId:enrolled.data.id,qrCode:enrolled.data.totp.qr_code});
    return false;
  }

  async function boot(authSession) {
    if (!authSession || !authSession.user) return showLogin();
    if (saving || (session && session.user && session.user.id === authSession.user.id && role)) return;
    showLoading("جارٍ التحقق من صلاحية الحساب...");
    session = authSession;
    try {
      const registration = await db.rpc("register_current_session");
      if (registration.error || registration.data !== true) {
        const sessionError = new Error("انتهت صلاحية جلسة الدخول أو تعذر تأكيدها. سجّل الدخول مرة أخرى.");
        sessionError.sessionRegistrationFailed = true;
        throw sessionError;
      }
      startSessionGuard(authSession);
      const roleResult = await db.rpc("get_my_is_motors_role");
      if (roleResult.error) throw roleResult.error;
      role = roleResult.data;
      if (role === "admin") {
        const mfaReady = await enforceAdminTotp(authSession);
        if (!mfaReady) return;
        const refreshedAuth = await db.auth.getSession();
        if (refreshedAuth.data && refreshedAuth.data.session) { authSession = refreshedAuth.data.session; session = authSession; }
      }
      isCashbookOwner = false;
      if (role === "admin") {
        try {
          const ownerResult = await db.rpc("get_my_is_motors_owner");
          if (!ownerResult.error) isCashbookOwner = ownerResult.data === true;
        } catch (_) { isCashbookOwner = false; }
        configureNavigationForRole("admin");
        await loadAdminState();
        await loadTraderAdvanceSearchRows();
        await loadFinancialOperations();
        await loadRequests();
        await loadAdminCustodyWorkspace();
        await loadAdminCustodyMonthlyClosures();
        try { await loadStaff(); } catch (staffError) { staffRows=[]; console.warn("staff dashboard unavailable",staffError.message); }
        $("bootScreen").hidden = true;
        $("employeeShell").hidden = true;
        $("appShell").hidden = false;
        $("roleBadge").textContent = "مدير النظام";
        $("userLine").textContent = session.user.email || "";
        currentView = "overview";
        render();
        await initAdminNotifications();
        initCoreRealtime();
      } else if (role === "expense_reviewer" && String(session.user.email||"").toLowerCase() === "an01028111@gmail.com") {
        configureNavigationForRole("expense_reviewer");
        await Promise.all([loadRequests(),loadExpenseWorkspace(),loadEmployeeAdvances(),loadExpenseCustodyCounts(),loadExpenseMonthlyCustodyClosing()]);
        $("bootScreen").hidden = true;
        $("employeeShell").hidden = true;
        $("appShell").hidden = false;
        $("roleBadge").textContent = "عبده · مسؤول المصروفات والعهدة";
        $("userLine").textContent = "عبده";
        currentView = "requests";
        render();
        await initExpenseReviewerRealtime();
      } else if (role === "employee_manager") {
        configureNavigationForRole("employee_manager");
        await loadRequests();
        await loadStaff();
        await loadHrData();
        if (isDesignatedEmployeeAccount()) { await loadEmployeeAttendance(); await loadEmployeeCustomers(); }
        $("bootScreen").hidden = true;
        $("employeeShell").hidden = true;
        $("appShell").hidden = false;
        $("roleBadge").textContent = "مدير الموظفين";
        $("userLine").textContent = session.user.email || "";
        currentView = "staff";
        render();
        await initHrManagerNotifications();
      } else if (role === "user" && String(session.user.email||"").toLowerCase() === "aw01028111@gmail.com") {
        const awBadge=$("employeeShell").querySelector(".user-badge");
        if(awBadge)awBadge.textContent="سلمى";
        expenseCars = await loadExpenseCars();
        $("bootScreen").hidden = true;
        $("appShell").hidden = true;
        $("employeeShell").hidden = false;
        $("employeeAttendanceGate").hidden = true;
        $("employeeWorkArea").hidden = false;
        $("requestDate").value = today();
        $("employeeWorkArea").querySelectorAll("section").forEach(section => {
          if (!section.querySelector("#expenseRequestForm")) section.hidden = true;
        });
        renderExpenseCarOptions();
      } else if (role === "user") {
        await loadEmployeeAttendance();
        await loadEmployeePortalHrData();
        $("bootScreen").hidden = true;
        $("appShell").hidden = true;
        $("employeeShell").hidden = false;
        $("requestDate").value = today();
        $("advanceRequestForm").elements.period_month.value = cairoMonthKey();
        renderEmployeePortal();
        initEmployeeRealtime();
        await initEmployeeNotifications();
      } else {
        throw new Error("هذا الحساب غير مضاف إلى صلاحيات النظام. تواصل مع مدير المعرض.");
      }
    } catch (error) {
      role = null;
      if (error && error.sessionRegistrationFailed) {
        clearSessionGuard(true);
        session = null;
        try { await db.auth.signOut({scope:"local"}); } catch (_) {}
      }
      showLogin();
      $("loginError").textContent = error.message || "تعذر التحقق من صلاحية الحساب.";
      toast(error.message || "تعذر فتح النظام", "error");
    }
  }

  async function loadAdminState() {
    setSync("تحميل البيانات", "busy");
    const result = await db.from("app_records")
      .select("id,payload,updated_at")
      .eq("user_id", session.user.id)
      .eq("record_type", "settings")
      .eq("record_key", "main")
      .maybeSingle();
    if (result.error) throw result.error;
    if (result.data) {
      recordId = result.data.id;
      state = normaliseState(result.data.payload);
      persistedState = clone(state);
    } else {
      recordId = null;
      state = emptyState();
      persistedState = clone(state);
      const created = await saveState(true);
      if (!created) throw new Error("تعذر إنشاء سجل الحساب في قاعدة البيانات. لم يتم فتح بيانات غير محفوظة.");
    }
    setSync("متصل", "");
  }

  async function saveState(silent) {
    if (role !== "admin" || !session || !session.user) throw new Error("لا توجد صلاحية للحفظ.");
    if (saving) return false;
    saving = true;
    setSync("حفظ التعديلات", "busy");
    try {
      const payload = clone(state);
      if (recordId) {
        const result = await db.from("app_records")
          .update({payload:payload, updated_at:new Date().toISOString()})
          .eq("id", recordId)
          .select("id")
          .maybeSingle();
        if (result.error) throw result.error;
        if (!result.data || !result.data.id) throw new Error("لم تؤكد قاعدة البيانات حفظ التعديلات؛ لم يتم اعتماد العملية.");
      } else {
        const result = await db.from("app_records")
          .insert({user_id:session.user.id,record_type:"settings",record_key:"main",payload:payload})
          .select("id").single();
        if (result.error) throw result.error;
        recordId = result.data.id;
      }
      setSync("تم الحفظ", "");
      if (!silent) toast("تم حفظ التعديلات في قاعدة البيانات.", "success");
      if(persistedState) await writeStateAudit(persistedState,payload);
      persistedState=clone(payload);
      if(financialLedgerLoaded){
        try{await syncCashbookWithAppState(payload);}
        catch(ledgerError){console.warn("cashbook sync pending",ledgerError.message);toast("تم حفظ بيانات النظام، لكن تعذر تحديث دفتر الحركة تلقائيًا. راجع حالة الاتصال.", "error");}
      }
      return true;
    } catch (error) {
      setSync("تعذر الحفظ", "offline");
      if (!silent) toast("لم يتم الحفظ: " + (error.message || "خطأ غير معروف"), "error");
      return false;
    } finally {
      saving = false;
    }
  }

  function dbPaymentMethod(value) {
    const method=String(value||"").trim();
    if (["نقداً","نقداً بالخزينة","نقداً من الخزينة"].includes(method)) return "cash";
    if (["تحويل بنكي","إيداع بنكي مباشر"].includes(method)) return "bank_transfer";
    if (["شيك","شيك بنكي"].includes(method)) return "check";
    if (method==="بطاقة") return "card";
    if (["cash","bank_transfer","check","card","other"].includes(method)) return method;
    return "other";
  }

  function sameSourceMovement(existing,desired) {
    return existing.transaction_date===desired.transaction_date &&
      existing.direction===desired.direction &&
      existing.category===desired.category &&
      existing.payment_method===desired.payment_method &&
      Math.abs(amount(existing.amount)-amount(desired.amount))<0.0001 && String(existing.car_id||"")===String(desired.car_id||"");
  }

  async function insertFinancialTransaction(payload) {
    if(isPeriodLocked(payload&&payload.transaction_date))throw new Error("تاريخ الحركة داخل فترة مقفلة؛ أعد فتح الفترة بسبب موثّق أولاً.");
    const row=Object.assign({
      user_id:session.user.id,created_by:session.user.id,source_key:"manual:"+makeId()
    },payload);
    const result=await db.from("financial_transactions").insert(row).select("*").single();
    if(result.error) {
      if(result.error.code==="23505" && row.source_key) {
        const byKey=await db.from("financial_transactions").select("*")
          .eq("user_id",row.user_id).eq("source_key",row.source_key).maybeSingle();
        if(!byKey.error && byKey.data) {
          const existingReversal=await db.from("financial_transactions").select("id")
            .eq("user_id",row.user_id).eq("reversal_of",byKey.data.id).maybeSingle();
          if(existingReversal.error) throw existingReversal.error;
          if(!existingReversal.data) {
            if(!financialTransactions.some(t=>String(t.id)===String(byKey.data.id))) financialTransactions.unshift(byKey.data);
            return byKey.data;
          }
          // The original key belongs to a transaction that has already been reversed.
          // Reuse an active replacement if one exists; otherwise create a new immutable entry.
          if(row.source_type && row.source_id) {
            const related=await db.from("financial_transactions").select("id,source_key")
              .eq("user_id",row.user_id).eq("source_type",row.source_type).eq("source_id",row.source_id);
            if(related.error) throw related.error;
            const candidates=(related.data||[]).filter(t=>
              String(t.source_key||"")===String(row.source_key) ||
              String(t.source_key||"").startsWith(String(row.source_key)+":replacement:")
            );
            const candidateIds=candidates.map(t=>String(t.id));
            if(candidateIds.length) {
              const reversals=await db.from("financial_transactions").select("reversal_of")
                .eq("user_id",row.user_id).in("reversal_of",candidateIds);
              if(reversals.error) throw reversals.error;
              const reversedIds=new Set((reversals.data||[]).map(t=>String(t.reversal_of)));
              const activeReplacement=candidates.find(t=>!reversedIds.has(String(t.id)));
              if(activeReplacement) {
                const full=await db.from("financial_transactions").select("*")
                  .eq("user_id",row.user_id).eq("id",activeReplacement.id).single();
                if(full.error) throw full.error;
                if(!financialTransactions.some(t=>String(t.id)===String(full.data.id))) financialTransactions.unshift(full.data);
                return full.data;
              }
            }
          }
          row.source_key=String(row.source_key)+":replacement:"+makeId();
          const restored=await db.from("financial_transactions").insert(row).select("*").single();
          if(restored.error) throw restored.error;
          if(!financialTransactions.some(t=>String(t.id)===String(restored.data.id))) financialTransactions.unshift(restored.data);
          return restored.data;
        }
        if(row.reversal_of) {
          const byOriginal=await db.from("financial_transactions").select("*")
            .eq("user_id",row.user_id).eq("reversal_of",row.reversal_of).maybeSingle();
          if(!byOriginal.error && byOriginal.data) {
            if(!financialTransactions.some(t=>String(t.id)===String(byOriginal.data.id))) financialTransactions.unshift(byOriginal.data);
            return byOriginal.data;
          }
        }
      }
      throw result.error;
    }
    if(!financialTransactions.some(t=>String(t.id)===String(result.data.id))) financialTransactions.unshift(result.data);
    return result.data;
  }

  async function reverseFinancialTransaction(original,reason) {
    if (!original || original.category==="reversal") return null;
    if (financialTransactions.some(t=>String(t.reversal_of||"")===String(original.id))) return null;
    return insertFinancialTransaction({
      transaction_date:today(),direction:original.direction==="inflow"?"outflow":"inflow",
      category:"reversal",payment_method:original.payment_method||"other",amount:amount(original.amount),
      car_id:original.car_id||null,person_name:original.person_name||"",
      description:"عكس حركة "+(original.description||original.category)+" — "+String(reason||"تسوية محاسبية"),
      reference:original.reference||null,source_type:original.source_type||"manual",
      source_id:original.source_id||original.id,source_key:"reversal:"+String(original.id),
      reversal_of:original.id,is_legacy:false
    });
  }

  function desiredAppCashMovements(sourceState, options) {
    const output=[];
    (sourceState.expenses||[]).forEach(item=>{
      // AN expenses and approved employee requests are paid from the expense custody.
      // Their cash impact was already recorded when the custody was funded; do not
      // create a second showroom-cash outflow for the same expense.
      if (!item || item.createdBy==="AN" || item.requestId || /^(an_expense_|request_)/.test(String(item.id||"")) || !item.id || amount(item.amount)<=0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.date||""))) return;
      const vehiclePrep=isVehiclePrepExpense(item);
      const linkedCar=vehiclePrep?(sourceState.cars||[]).find(car=>String(car.id)===String(item.carId)):null;
      output.push({
        user_id:session.user.id,transaction_date:item.date,direction:"outflow",category:vehiclePrep?"car_prep":"expense",
        payment_method:dbPaymentMethod(item.paymentMethod),amount:amount(item.amount),car_id:linkedCar?String(linkedCar.id):null,
        person_name:item.recipient||"",description:vehiclePrep?("صيانة "+String(linkedCar.model||"سيارة")+" — "+String(item.description||"")):(item.description||item.category||"مصروف"),
        reference:item.receiptNo||"",source_type:"expense",source_id:String(item.id),is_legacy:false
      });
    });
    (sourceState.cars||[]).filter(car=>amount(car.purchaseInitialPayment)>0 && car.id && /^\d{4}-\d{2}-\d{2}$/.test(String(car.date||""))).forEach(car=>{
      output.push({user_id:session.user.id,transaction_date:car.date,direction:"outflow",category:"car_purchase",payment_method:dbPaymentMethod(car.purchasePaymentMethod||"نقداً"),amount:amount(car.purchaseInitialPayment),car_id:String(car.id),person_name:car.sellerName||"بائع السيارة",description:"الدفعة عند كتابة عقد شراء السيارة "+String(car.model||""),reference:"",source_type:"car_purchase_payment",source_id:String(car.id),is_legacy:false});
    });
    (sourceState.cars||[]).filter(car=>isSoldCar(car) && amount(car.salePrice)>0 && car.id).forEach(car=>{
      const reversed=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
      const previousAuto=financialTransactions.find(tx=>String(tx.car_id||"")===String(car.id)&&tx.source_type==="car_cash"&&tx.category==="car_collection"&&!reversed.has(String(tx.id)));
      if(previousAuto){
        output.push({
          user_id:session.user.id,transaction_date:previousAuto.transaction_date,direction:previousAuto.direction,
          category:previousAuto.category,payment_method:previousAuto.payment_method,amount:amount(previousAuto.amount),
          car_id:String(car.id),person_name:car.customer||"",description:previousAuto.description,
          source_type:"car_cash",source_id:String(car.id),is_legacy:false
        });
        return;
      }
      const hasLegacyCashEntry=financialTransactions.some(tx=>String(tx.car_id||"")===String(car.id)&&tx.source_type==="car_cash"&&tx.category==="car_collection"&&!reversed.has(String(tx.id)));
      const firstPayment=amount(car.saleInitialPayment);
      const paymentDate=String(car.saleDate||car.date||"");
      if(!hasLegacyCashEntry && firstPayment>0 && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)){
        output.push({
          user_id:session.user.id,transaction_date:paymentDate,direction:"inflow",category:"car_collection",
          payment_method:dbPaymentMethod(car.salePaymentMethod),amount:firstPayment,
          car_id:String(car.id),person_name:car.customer||"",
          description:"الدفعة الأولى من بيع السيارة "+String(car.model||""),
          source_type:"car_sale_payment",source_id:String(car.id),is_legacy:false
        });
      }
    });
    (sourceState.capital||[]).forEach(item=>{
      if (!item || !item.id || !/^\d{4}-\d{2}-\d{2}$/.test(String(item.date||""))) return;
      if (amount(item.deposited)>0) output.push({
        user_id:session.user.id,transaction_date:item.date,direction:"inflow",category:"capital_deposit",
        payment_method:dbPaymentMethod(item.method),amount:amount(item.deposited),
        person_name:item.partner||"",description:item.description||item.movementType||"إيداع رأس مال",
        reference:item.receiptNo||"",source_type:"capital",source_id:String(item.id),is_legacy:false
      });
      if (amount(item.withdrawn)>0) output.push({
        user_id:session.user.id,transaction_date:item.date,direction:"outflow",category:"capital_withdrawal",
        payment_method:dbPaymentMethod(item.method),amount:amount(item.withdrawn),
        person_name:item.partner||"",description:item.description||item.movementType||"سحب من رأس المال",
        reference:item.receiptNo||"",source_type:"capital",source_id:String(item.id),is_legacy:false
      });
    });
    return output;
  }

  let cashbookSyncQueue = Promise.resolve();

  async function syncCashbookWithAppState(sourceState) {
    if(!financialLedgerLoaded || !session || role!=="admin") return;
    const runSync = async () => {
    const desired=desiredAppCashMovements(sourceState);
    const reversed=new Set(financialTransactions.filter(t=>t.reversal_of).map(t=>String(t.reversal_of)));
    const active=financialTransactions.filter(t=>
      ["expense","capital","car_cash","car_sale_payment","car_purchase_payment"].includes(t.source_type) && t.category!=="reversal" && !reversed.has(String(t.id))
    );
    const desiredGroups=new Map();
    desired.forEach(item=>{
      const key=item.source_type+":"+item.source_id;
      if(!desiredGroups.has(key)) desiredGroups.set(key,[]);
      desiredGroups.get(key).push(item);
    });
    for(const current of active){
      const key=current.source_type+":"+current.source_id;
      const candidates=desiredGroups.get(key)||[];
      const matchedIndex=candidates.findIndex(item=>sameSourceMovement(current,item));
      if(matchedIndex>=0) candidates.splice(matchedIndex,1);
      else if(current.is_legacy && !desiredGroups.has(key)) continue;
      else await reverseFinancialTransaction(current,"تعديل أو حذف السجل المرتبط في النظام");
    }
    for(const group of desiredGroups.values()){
      for(const item of group){
        const stableKey = [
          "state",item.source_type,item.source_id,item.direction,item.category,
          item.transaction_date,amount(item.amount),item.payment_method||"other",String(item.car_id||"")
        ].join(":");
        await insertFinancialTransaction(Object.assign({},item,{source_key:stableKey}));
      }
    }
    };
    const pending = cashbookSyncQueue.then(runSync,runSync);
    cashbookSyncQueue = pending.catch(error => {
      console.warn("cashbook serialized sync failed",error.message);
    });
    return pending;
  }

  async function writeAuditEvent(event) {
    try{
      const result=await db.from("audit_logs").insert(Object.assign({
        user_id:session.user.id,created_by:session.user.id
      },event)).select("id,created_at,event_type,entity_type,entity_id,description").single();
      if(result.error) throw result.error;
      auditEntries.unshift(result.data);
      auditEntries=auditEntries.slice(0,500);
      return true;
    }catch(error){
      console.warn("audit log write failed",error.message);
      return false;
    }
  }

  async function writeStateAudit(beforeState,afterState) {
    if(!beforeState || !afterState) return;
    const collections=["cars","rentalCars","rentalContracts","rentalExpenses","rentalProfitSettlements","expenses","debts","capital","partnerMovements","documents","trafficInvoices"];
    const rows=[];
    collections.forEach(collection=>{
      const before=new Map((beforeState[collection]||[]).map(item=>[String(item.id),item]));
      const after=new Map((afterState[collection]||[]).map(item=>[String(item.id),item]));
      before.forEach((oldItem,id)=>{
        if(!after.has(id)) rows.push({user_id:session.user.id,created_by:session.user.id,event_type:"delete",entity_type:collection,entity_id:id,description:"حذف سجل "+collection,before_data:oldItem});
        else if(JSON.stringify(oldItem)!==JSON.stringify(after.get(id))) rows.push({user_id:session.user.id,created_by:session.user.id,event_type:"update",entity_type:collection,entity_id:id,description:"تعديل سجل "+collection,before_data:oldItem,after_data:after.get(id)});
      });
      after.forEach((newItem,id)=>{
        if(!before.has(id)) rows.push({user_id:session.user.id,created_by:session.user.id,event_type:"create",entity_type:collection,entity_id:id,description:"إضافة سجل "+collection,after_data:newItem});
      });
    });
    if(!rows.length) return;
    try{
      const result=await db.from("audit_logs").insert(rows).select("id,created_at,event_type,entity_type,entity_id,description");
      if(result.error) throw result.error;
      auditEntries=(result.data||[]).concat(auditEntries).slice(0,500);
    }catch(error){console.warn("state audit failed",error.message);}
  }

  async function loadFinancialOperations() {
    const owner=session.user.id;
    setSync("تحميل الدفاتر المالية","busy");
    const results=await Promise.all([
      db.from("financial_transactions").select("*").eq("user_id",owner).order("transaction_date",{ascending:false}).order("created_at",{ascending:false}).limit(3000),
      db.from("cash_reconciliations").select("*").eq("user_id",owner).order("reconciliation_date",{ascending:false}).limit(180),
      db.from("audit_logs").select("id,created_at,event_type,entity_type,entity_id,description,before_data,after_data").eq("user_id",owner).order("created_at",{ascending:false}).limit(500),
      db.from("app_backups").select("id,created_at,backup_type,label").eq("user_id",owner).order("created_at",{ascending:false}).limit(60)
    ]);
    for(const result of results) if(result.error) throw result.error;
    financialTransactions=results[0].data||[];
    cashReconciliations=results[1].data||[];
    auditEntries=results[2].data||[];
    backupEntries=results[3].data||[];
    financialLedgerLoaded=true;
    try { await syncCashbookWithAppState(state); }
    catch(syncError) {
      console.warn("cashbook initial synchronization pending",syncError.message);
      toast("تم تحميل البيانات، لكن بعض الحركات القديمة تحتاج مزامنة. راجع دفتر الحركة.", "error");
    }
    setSync("تم تحميل الدفاتر","");

    try{
      const localDate=today();
      const daily=backupEntries.find(item=>item.backup_type==="daily" && new Date(item.created_at).toISOString().slice(0,10)===new Date().toISOString().slice(0,10));
      if(!daily){
        const payload={state:clone(state),financialTransactions:clone(financialTransactions),cashReconciliations:clone(cashReconciliations)};
        const backup=await db.from("app_backups").insert({
          user_id:owner,created_by:owner,backup_type:"daily",
          label:"نسخة تلقائية يومية "+localDate,payload
        }).select("id,created_at,backup_type,label").single();
        if(backup.error) throw backup.error;
        backupEntries.unshift(backup.data);
        await writeAuditEvent({event_type:"backup",entity_type:"app_backups",entity_id:backup.data.id,description:"إنشاء نسخة احتياطية تلقائية يومية"});
      }
    }catch(error){console.warn("daily backup failed",error.message);}
  }

  function cashTotalsForDate(dateValue) {
    const rows=financialTransactions.filter(item=>item.transaction_date===dateValue);
    const totals={cashIn:0,cashOut:0,bankIn:0,bankOut:0,otherIn:0,otherOut:0};
    rows.forEach(item=>{
      const key=item.payment_method==="cash"?"cash":(item.payment_method==="bank_transfer"?"bank":"other");
      const target=key+(item.direction==="inflow"?"In":"Out");
      totals[target]+=amount(item.amount);
    });
    return totals;
  }

  function currentCarPaymentRows(carId) {
    const reversed=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    return financialTransactions.filter(tx=>
      String(tx.car_id||"")===String(carId) &&
      (tx.category==="car_collection" || (tx.category==="reversal" && (tx.source_type==="car" || tx.source_type==="car_collection"))) &&
      !reversed.has(String(tx.id))
    ).sort((a,b)=>String(a.transaction_date||"").localeCompare(String(b.transaction_date||"")));
  }

  function carAcquisitionPaid(carId) {
    const reversed=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    return financialTransactions.filter(tx=>
      String(tx.car_id||"")===String(carId) &&
      ["car_purchase","car_prep"].includes(tx.category) &&
      !reversed.has(String(tx.id))
    ).reduce((sum,tx)=>sum+(tx.direction==="outflow"?amount(tx.amount):-amount(tx.amount)),0);
  }

  function customerGroups() {
    const map=new Map();
    const getGroup=name=>{
      const key=String(name||"").trim();
      if(!key)return null;
      if(!map.has(key))map.set(key,{name:key,cars:[],debts:[],sales:0,paid:0,remaining:0,debtReceivable:0,debtPayable:0});
      return map.get(key);
    };
    (state.cars||[]).filter(car=>car.customer).forEach(car=>{
      const group=getGroup(car.customer);
      group.cars.push(car);
      if(isSoldCar(car)){
        group.sales+=amount(car.salePrice);
        group.paid+=carPaid(car);
        group.remaining+=carRemaining(car);
      }
    });
    (state.debts||[]).forEach(debt=>{
      const group=getGroup(debt.partyName);
      if(!group)return;
      group.debts.push(debt);
      if(String(debt.nature||"").includes("لنا"))group.debtReceivable+=debtRemaining(debt);
      if(String(debt.nature||"").includes("علينا"))group.debtPayable+=debtRemaining(debt);
    });
    return Array.from(map.values()).sort((a,b)=>(b.remaining+b.debtReceivable)-(a.remaining+a.debtReceivable));
  }

  function carPartnerAllocations(car) {
    if(Array.isArray(car&&car.partnerAllocations)&&car.partnerAllocations.length)return car.partnerAllocations.map(x=>({partner:String(x.partner||"").trim(),contribution:amount(x.contribution),sharePercent:amount(x.sharePercent)})).filter(x=>x.partner&&x.contribution>0&&x.sharePercent>=0);
    const partner=String(car&&car.partnerName||"").trim(),contribution=amount(car&&car.partnerContribution),sharePercent=amount(car&&car.partnerSharePercent);
    return partner&&contribution>0?[{partner,contribution,sharePercent:Math.max(0,sharePercent)}]:[];
  }
  function carProfitDetails(car) {
    const cost=amount(car.purchasePrice)+amount(car.prepCost),profit=amount(car.salePrice)-cost,allocations=carPartnerAllocations(car);
    // With one outside partner, the agreed percentage is their share of the
    // realized vehicle profit; the showroom automatically receives the remainder.
    // Keep the existing capital-return calculation for multiple partners.
    const singlePartner=allocations.length===1;
    const expected=allocations.map(x=>Object.assign({},x,{expectedProfit:singlePartner?Math.max(0,profit)*x.sharePercent/100:x.contribution*x.sharePercent/100}));
    const total=expected.reduce((s,x)=>s+x.expectedProfit,0),factor=isSoldCar(car)&&profit>0?Math.min(1,profit/Math.max(total,0.000001)):0;
    const partnerProfits=expected.map(x=>Object.assign({},x,{profit:x.expectedProfit*factor})),partnerProfit=partnerProfits.reduce((s,x)=>s+x.profit,0);
    return {cost,profit,sharePercent:singlePartner?allocations[0].sharePercent:0,partnerProfit,partnerProfits,showroomProfit:isSoldCar(car)?profit-partnerProfit:0,showPartner:allocations.length>0,allocations,inferred:false};
  }
  function showroomVehicleProfit(cars) {
    return (cars||[]).filter(isSoldCar).reduce((sum,car)=>sum+carProfitDetails(car).showroomProfit,0);
  }
  function showroomCapitalSummary() {
    const opening=amount(state.appSettings&&state.appSettings.showroomCapitalOpening);let committed=0,earned=0,profit=0;
    (state.cars||[]).forEach(car=>{const d=carProfitDetails(car),partnerCapital=d.allocations.reduce((s,x)=>s+x.contribution,0),funded=Math.max(0,amount(car.purchasePrice)-partnerCapital);if(isSoldCar(car)){earned+=funded;profit+=d.showroomProfit;}else committed+=funded;});
    const addedCapital=(state.capital||[]).filter(entry=>entry.movementType==="زيادة رأس مال"&&!isLinkedCapitalEntry(entry))
      .reduce((sum,entry)=>sum+Math.max(0,amount(entry.deposited))-Math.max(0,amount(entry.withdrawn)),0);
    // Recovered sale principal is informational only: it must not increase showroom available capital again.
    // Purchase funding remains deducted; only the showroom's realized profit increases the balance.
    return {opening,addedCapital,committed,earned,profit,balance:opening+addedCapital-committed+profit};
  }

  function renderCapitalProfitLossStatement() {
    const entries=(state.capital||[]).filter(entry=>!isLinkedCapitalEntry(entry)&&entry.profitLossType&&amount(entry.profitLossAmount)>0);
    const grouped=new Map();
    entries.forEach(entry=>{
      const name=String(entry.partner||"غير محدد").trim()||"غير محدد";
      if(!grouped.has(name))grouped.set(name,{partner:name,profit:0,loss:0});
      const row=grouped.get(name);
      if(entry.profitLossType==="ربح من شخص")row.profit+=amount(entry.profitLossAmount);
      if(entry.profitLossType==="خسارة لشخص")row.loss+=amount(entry.profitLossAmount);
    });
    const rows=Array.from(grouped.values()).sort((a,b)=>a.partner.localeCompare(b.partner,"ar"));
    const totalProfit=rows.reduce((sum,row)=>sum+row.profit,0),totalLoss=rows.reduce((sum,row)=>sum+row.loss,0);
    return '<section class="panel section-gap"><div class="partner-balance-head"><div><h3>بيان الأرباح والخسائر حسب المودع</h3><p class="panel-note">بيان مستقل عن الإيداعات وزيادات رأس المال، وكل ربح أو خسارة مرتبط باسم المودع المسجل.</p></div></div>'+
      '<div class="kpi-grid">'+kpi("إجمالي الأرباح",money(totalProfit),"أرباح مسجلة بأسماء المودعين","green")+kpi("إجمالي الخسائر",money(totalLoss),"خسائر مسجلة بأسماء المودعين","gold")+kpi("صافي الأرباح والخسائر",money(totalProfit-totalLoss),"الأرباح ناقص الخسائر",totalProfit>=totalLoss?"green":"gold")+'</div>'+
      (rows.length?'<div class="summary-list">'+rows.map(row=>'<div class="summary-line"><span><strong>'+esc(row.partner)+'</strong><br>أرباح: '+money(row.profit)+' · خسائر: '+money(row.loss)+'</span><strong class="'+(row.profit>=row.loss?'positive':'negative')+'">'+money(row.profit-row.loss)+'</strong></div>').join("")+'</div>':empty("لا توجد أرباح أو خسائر مسجلة بأسماء المودعين حتى الآن."))+'</section>';
  }

  function purchasePayablesSummary() {
    const cars=Array.isArray(state.cars)?state.cars:[];
    const rows=(Array.isArray(state.debts)?state.debts:[])
      .filter(debt=>debt&&debt.sourceCarId&&String(debt.nature||"").includes("علينا"))
      .map(debt=>{
        const car=cars.find(item=>String(item.id||"")===String(debt.sourceCarId));
        return {
          id:debt.id,
          carName:car?(car.model||car.name||"سيارة مرتبطة"):"سيارة غير موجودة بالمخزون",
          partyName:String(debt.partyName||"غير محدد"),
          description:String(debt.description||"التزام شراء سيارة"),
          remaining:debtRemaining(debt)
        };
      })
      .filter(row=>row.remaining>0.005)
      .sort((a,b)=>b.remaining-a.remaining);
    return {rows,total:rows.reduce((sum,row)=>sum+row.remaining,0)};
  }

  function purchasingFundsSummary() {
    const transactions=Array.isArray(financialTransactions)?financialTransactions:[];
    const cash=currentCashBalance();
    const bankTransfers=transactions.filter(tx=>tx.payment_method==="bank_transfer").reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    const checks=transactions.filter(tx=>tx.payment_method==="check").reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    // Count unlinked showroom capital increases as purchasing liquidity only when
    // the corresponding cash/bank movement is not already present in the ledger.
    // Uncollected checks and opening-balance entries are deliberately excluded.
    const capitalIncreaseEntries=(state.capital||[]).filter(entry=>
      entry.movementType==="زيادة رأس مال"&&!isLinkedCapitalEntry(entry)
    );
    const hasMatchingLedgerMovement=(entry,direction,method,amountValue)=>{
      const date=String(entry.date||"");
      return transactions.some(tx=>String(tx.transaction_date||tx.date||"")===date&&
        tx.payment_method===method&&tx.direction===direction&&
        Math.abs(amount(tx.amount)-amountValue)<0.005);
    };
    const capitalIncreaseLiquidity=capitalIncreaseEntries.reduce((sum,entry)=>{
      const method=entry.method;
      const ledgerMethod=method==="نقداً بالخزينة"?"cash":
        (method==="تحويل بنكي"||method==="إيداع بنكي مباشر"?"bank_transfer":"");
      if(!ledgerMethod)return sum;
      let net=0;
      const deposited=Math.max(0,amount(entry.deposited));
      const withdrawn=Math.max(0,amount(entry.withdrawn));
      if(deposited>0){
        const includedByCashReconciliation=ledgerMethod==="cash"&&cash.hasReconciliation&&
          String(entry.date||"")<=String(cash.latestDate||"");
        if(!includedByCashReconciliation&&!hasMatchingLedgerMovement(entry,"inflow",ledgerMethod,deposited))net+=deposited;
      }
      if(withdrawn>0&&!hasMatchingLedgerMovement(entry,"outflow",ledgerMethod,withdrawn))net-=withdrawn;
      return sum+net;
    },0);
    const committedByPartner=new Map();
    const addCommitment=(partner,value)=>{const key=String(partner||"").trim();if(key)committedByPartner.set(key,(committedByPartner.get(key)||0)+amount(value));};
    const inventoryIds=new Set((state.cars||[]).filter(car=>!isSoldCar(car)).map(car=>String(car.id)));
    const movements=Array.isArray(state.partnerMovements)?state.partnerMovements:[];
    const linkedCapitalIds=new Set(movements.map(m=>String(m.sourceCapitalId||"")).filter(Boolean));
    movements.forEach(m=>{if(m.type==="contribution"&&inventoryIds.has(String(m.sourceCarId||"")))addCommitment(m.partner,m.amount);});
    (state.capital||[]).forEach(entry=>{
      if(entry.sourceCarId&&inventoryIds.has(String(entry.sourceCarId))&&!linkedCapitalIds.has(String(entry.id||""))&&
        !movements.some(m=>m.type==="contribution"&&String(m.sourceCarId||"")===String(entry.sourceCarId)&&String(m.partner||"").trim()===String(entry.partner||"").trim())){
        addCommitment(entry.partner,entry.deposited);
      }
    });
    const partnerRows=partnerBalances();
    const partnerAvailable=partnerRows.reduce((sum,item)=>sum+Math.max(0,item.balance-(committedByPartner.get(item.partner)||0)),0);
    // Capital increases already reflected in cash/bank must not be counted again
    // through showroom capital. Include both deposits and withdrawals in this offset.
    const capitalIncreaseLedgerNet=capitalIncreaseEntries.reduce((sum,entry)=>{
      const method=entry.method;
      const ledgerMethod=method==="نقداً بالخزينة"||method==="نقداً من الخزينة"?"cash":
        (method==="تحويل بنكي"||method==="إيداع بنكي مباشر"?"bank_transfer":"");
      if(!ledgerMethod)return sum;
      const date=String(entry.date||"");
      const includedByCashReconciliation=ledgerMethod==="cash"&&cash.hasReconciliation&&date<=String(cash.latestDate||"");
      const deposited=Math.max(0,amount(entry.deposited));
      const withdrawn=Math.max(0,amount(entry.withdrawn));
      if(deposited>0&&(includedByCashReconciliation||hasMatchingLedgerMovement(entry,"inflow",ledgerMethod,deposited)))sum+=deposited;
      if(withdrawn>0&&(includedByCashReconciliation||hasMatchingLedgerMovement(entry,"outflow",ledgerMethod,withdrawn)))sum-=withdrawn;
      return sum;
    },0);
    // A purchase already paid from cash/bank has reduced the ledger balance.
    // Add that paid showroom-funded portion back against the inventory commitment,
    // so the same purchase is not deducted a second time.
    const recordedInventoryPurchases=(state.cars||[]).filter(car=>!isSoldCar(car)).reduce((sum,car)=>{
      const allocations=carProfitDetails(car).allocations;
      const partnerCapital=allocations.reduce((value,item)=>value+amount(item.contribution),0);
      const showroomFunded=Math.max(0,amount(car.purchasePrice)-partnerCapital);
      const paid=transactions.filter(tx=>String(tx.car_id||"")===String(car.id)&&
        ["cash","bank_transfer"].includes(tx.payment_method)&&
        ((tx.category==="car_purchase"&&tx.direction==="outflow")||
         (tx.category==="reversal"&&tx.source_type==="car_purchase"&&tx.direction==="inflow"))
      ).reduce((value,tx)=>value+(tx.category==="car_purchase"?amount(tx.amount):-amount(tx.amount)),0);
      return sum+Math.min(showroomFunded,Math.max(0,paid));
    },0);
    // Sale collections first restore the car's acquisition cost; only the
    // amount collected above that cost is new purchasing liquidity (profit).
    // Reversed sale collections are netted out, and partner funds are not double-counted.
    const soldCarCapitalReturned=(state.cars||[]).filter(isSoldCar).reduce((sum,car)=>{
      const collected=transactions.filter(tx=>String(tx.car_id||"")===String(car.id)&&
        ["cash","bank_transfer"].includes(tx.payment_method)&&
        ((tx.category==="car_collection"&&tx.direction==="inflow")||
         (tx.category==="reversal"&&["car_cash","car_sale_payment","car_collection"].includes(tx.source_type)&&tx.direction==="outflow"))
      ).reduce((value,tx)=>value+(tx.category==="car_collection"?amount(tx.amount):-amount(tx.amount)),0);
      return sum+Math.min(Math.max(0,amount(car.purchasePrice)+amount(car.prepCost)),Math.max(0,collected));
    },0);
    // Partner contributions allocated to unsold inventory are restricted funds,
    // not showroom purchasing liquidity. Only subtract the portion still present
    // in cash/bank; amounts already paid toward that vehicle have left the ledger.
    const partnerCommitted=Array.from(committedByPartner.values()).reduce((sum,value)=>sum+amount(value),0);
    const partnerPaidFromLedger=(state.cars||[]).filter(car=>!isSoldCar(car)).reduce((sum,car)=>{
      const allocations=carProfitDetails(car).allocations;
      const partnerCapital=allocations.reduce((value,item)=>value+amount(item.contribution),0);
      const showroomFunded=Math.max(0,amount(car.purchasePrice)-partnerCapital);
      const paid=transactions.filter(tx=>String(tx.car_id||"")===String(car.id)&&
        ["cash","bank_transfer"].includes(tx.payment_method)&&
        ((tx.category==="car_purchase"&&tx.direction==="outflow")||
         (tx.category==="reversal"&&tx.source_type==="car_purchase"&&tx.direction==="inflow"))
      ).reduce((value,tx)=>value+(tx.category==="car_purchase"?amount(tx.amount):-amount(tx.amount)),0);
      return sum+Math.min(partnerCapital,Math.max(0,Math.max(0,paid)-showroomFunded));
    },0);
    const partnerFundsStillLiquid=Math.max(0,partnerCommitted-partnerPaidFromLedger);
    // Purchasing liquidity is the opening showroom cash/capital plus the net
    // cash and bank movements recorded since that opening point. Those movements
    // already include car purchases and sale collections, so do not deduct
    // inventory commitments or sale principal a second time here.
    // Add only capital increases missing from the ledger, then exclude partner
    // contributions still physically held for unsold inventory.
    // currentCashBalance already includes opening capital until a physical
    // cash reconciliation supersedes it. Ledger movements already include
    // purchases, collections, and expenses, so do not adjust them twice.
    const purchasePayables=purchasePayablesSummary();
    // Traffic-invoice cash movements are already included in the cash/bank ledger.
    // Replace their net cash impact with realized profit only: customer receipts
    // recover invoice cost first, while supplier cost payments remain real outflows.
    const trafficInvoiceCashNet=transactions.filter(tx=>
      ["traffic_invoice_collection","traffic_invoice_cost"].includes(String(tx.source_type||""))&&
      ["cash","bank_transfer"].includes(String(tx.payment_method||""))
    ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    const trafficRealizedProfit=(state.trafficInvoices||[]).reduce((sum,invoice)=>
      sum+trafficInvoiceRealizedProfit(invoice),0);
    const trafficLiquidityAdjustment=trafficRealizedProfit-trafficInvoiceCashNet;
    // Keep unpaid vehicle-purchase obligations as a separate dashboard figure.
    // They do not reduce the cash/bank balance or the purchasing-liquidity figure here.
    const availableForPurchase=cash.balance+bankTransfers+capitalIncreaseLiquidity-
      partnerFundsStillLiquid+trafficLiquidityAdjustment;
    return {cash:cash.balance,bankTransfers,checks,capitalIncreaseLiquidity,partnerAvailable,
      recordedLiquidity:cash.balance+bankTransfers+capitalIncreaseLiquidity,
      availableForPurchase,trafficRealizedProfit,trafficLiquidityAdjustment,purchasePayables,soldCarCapitalReturned,capitalIncreaseLedgerNet,recordedInventoryPurchases,
      partnerCommitted,partnerPaidFromLedger,partnerFundsStillLiquid,
      openingCarPurchasesNotInLedger:cash.openingCarPurchasesNotInLedger,
      hasCashReconciliation:cash.hasReconciliation,cashReconciliationDate:cash.latestDate};
  }

  function currentCashBalance() {
    const reconciliations=(cashReconciliations||[]).filter(item=>/^\d{4}-\d{2}-\d{2}$/.test(String(item.reconciliation_date||""))).slice().sort((a,b)=>String(b.reconciliation_date).localeCompare(String(a.reconciliation_date)));
    const latest=reconciliations[0]||null;
    const allTransactions=Array.isArray(financialTransactions)?financialTransactions:[];
    const movements=allTransactions.filter(tx=>tx.payment_method==="cash"&&(!latest||String(tx.transaction_date||"")>String(latest.reconciliation_date||"")));
    const movementNet=movements.reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    // Legacy cars can predate the financial ledger. Their paid acquisition
    // amounts must be deducted from opening capital exactly once, but only
    // before the first physical cash reconciliation.
    const openingCarPurchasesNotInLedger=latest?0:(state.cars||[]).reduce((sum,car)=>{
      const hasInitialPayment=car.purchaseInitialPayment!==undefined&&car.purchaseInitialPayment!==null&&car.purchaseInitialPayment!=="";
      const expectedPaid=Math.max(0,Math.min(amount(car.purchasePrice),hasInitialPayment?amount(car.purchaseInitialPayment):amount(car.purchasePrice)));
      const ledgerPaid=allTransactions.filter(tx=>String(tx.car_id||"")===String(car.id||"")&&
        ((tx.category==="car_purchase"&&tx.direction==="outflow")||
         (tx.category==="reversal"&&tx.source_type==="car_purchase"&&tx.direction==="inflow")))
        .reduce((value,tx)=>value+(tx.category==="car_purchase"?amount(tx.amount):-amount(tx.amount)),0);
      return sum+Math.max(0,expectedPaid-Math.max(0,ledgerPaid));
    },0);
    // Before the first reconciliation, start from opening capital after
    // deducting legacy paid purchases missing from the ledger. Thereafter,
    // counted_cash is the authoritative baseline.
    const openingCash=amount(state.appSettings&&state.appSettings.showroomCapitalOpening);
    const balance=latest?amount(latest.counted_cash)+movementNet:
      openingCash-openingCarPurchasesNotInLedger+movementNet;
    return {balance,openingCash:latest?0:openingCash,openingCarPurchasesNotInLedger,
      latestDate:latest?latest.reconciliation_date:"",hasReconciliation:Boolean(latest)};
  }

  function configureNavigationForRole(activeRole) {
    const allowedViews = activeRole === "admin" ? null :
      (activeRole === "employee_manager" ? ["staff","requests","hr","attendance","employeeCustomers"] :
      (activeRole === "expense_reviewer" ? ["requests"] : []));
    document.querySelectorAll(".nav-btn[data-view]").forEach(button => {
      button.hidden = Array.isArray(allowedViews) && !allowedViews.includes(button.dataset.view);
    });
    document.querySelectorAll(".nav-group").forEach(group => {
      group.hidden = !group.querySelector(".nav-btn[data-view]:not([hidden])");
    });
  }

  async function loadStaff() {
    const result=await db.rpc("admin_list_is_motors_users");
    if(result.error)throw result.error;
    staffRows=result.data||[];
  }

  async function loadRequests() {
    const result = await db.from("expense_submissions").select("*").order("created_at", {ascending:false});
    if (result.error) throw result.error;
    requests = result.data || [];
  }
  async function loadExpenseWorkspace() {
    const results=await Promise.all([
      db.rpc("expense_reviewer_get_workspace"),
      db.rpc("expense_reviewer_get_reimbursements")
    ]);
    for(const result of results)if(result.error)throw result.error;
    expenseWorkspace=results[0].data||{expenses:[],cars:[],custody_balance:0,custody_movements:[]};
    expenseCustodyReimbursements=Array.isArray(results[1].data)?results[1].data:[];
  }
  async function loadAdminCustodyWorkspace() {
    const result=await db.rpc("admin_get_expense_custody_workspace");
    if(result.error)throw result.error;
    adminCustodyWorkspace=result.data||{custody_balance:0,custody_movements:[],custody_holder:"AN"};
  }
  async function loadEmployeeAdvances() {
    const result=await db.rpc("expense_reviewer_list_employee_advances");
    if(result.error)throw result.error;
    employeeAdvances=Array.isArray(result.data)?result.data:[];
  }
  async function loadExpenseCustodyCounts() {
    const result=await db.rpc("expense_reviewer_get_custody_counts");
    if(result.error)throw result.error;
    expenseCustodyCounts=Array.isArray(result.data)?result.data:[];
  }
  function previousCairoMonthKey(key) {
    const parts=String(key||cairoMonthKey()).split("-");
    const date=new Date(Number(parts[0]),Number(parts[1])-2,1);
    return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0");
  }
  async function loadExpenseMonthlyCustodyClosing() {
    if(!expenseCustodyCloseMonth)expenseCustodyCloseMonth=previousCairoMonthKey(cairoMonthKey());
    const currentDate=expenseCustodyCloseMonth+"-01";
    const previousDate=previousCairoMonthKey(expenseCustodyCloseMonth)+"-01";
    const results=await Promise.all([
      db.rpc("expense_reviewer_get_monthly_custody_closing",{p_month:currentDate}),
      db.rpc("expense_reviewer_get_monthly_custody_closing",{p_month:previousDate})
    ]);
    for(const result of results)if(result.error)throw result.error;
    expenseCustodyMonthlyClosing=results[0].data||null;
    expenseCustodyPreviousMonthlyClosing=results[1].data||null;
  }
  async function loadAdminCustodyMonthlyClosures() {
    const result=await db.rpc("admin_list_expense_custody_monthly_closures");
    if(result.error)throw result.error;
    adminCustodyMonthlyClosures=Array.isArray(result.data)?result.data:[];
  }
  function expenseReviewerCarName(carId) {
    const car=(expenseWorkspace.cars||[]).find(x=>String(x.id)===String(carId||""));
    return car?[car.model||car.name,car.year,car.plateNumber||car.plate].filter(Boolean).join(" · "):"";
  }
  async function initExpenseReviewerRealtime() {
    if(role!=="expense_reviewer"||!session||coreRealtimeChannel)return;
    let timer=null;
    const refresh=()=>{
      clearTimeout(timer);
      timer=setTimeout(async()=>{
        try{await Promise.all([loadRequests(),loadExpenseWorkspace(),loadEmployeeAdvances(),loadExpenseCustodyCounts(),loadExpenseMonthlyCustodyClosing()]);renderRealtimeSafe();}
        catch(error){console.warn("expense reviewer realtime refresh failed",error.message);}
      },250);
    };
    let channel=db.channel("is-motors-expense-reviewer-"+session.user.id)
      .on("postgres_changes",{event:"*",schema:"public",table:"expense_submissions"},refresh)
      .on("postgres_changes",{event:"INSERT",schema:"public",table:"expense_submissions"},payload=>{
        const row=payload&&payload.new?payload.new:{};
        if(window.ISMotorsNative&&typeof window.ISMotorsNative.showNotification==="function"){
          const details=[String(row.description||"طلب مصروف جديد"),money(row.amount)];
          window.ISMotorsNative.showNotification("طلب مصروف جديد من سلمى",details.join(" · "),"expense-submission:"+String(row.id||"new"));
        }
      })
      .on("postgres_changes",{event:"*",schema:"public",table:"expense_custody_movements"},refresh)
      .on("postgres_changes",{event:"*",schema:"public",table:"employee_advances"},refresh)
      .on("postgres_changes",{event:"*",schema:"public",table:"employee_advance_repayments"},refresh)
      .on("postgres_changes",{event:"*",schema:"public",table:"app_records"},refresh);
    coreRealtimeChannel=channel.subscribe();
  }

  function amount(value) { return num(value); }
  function isVehiclePrepExpense(item){return Boolean(item&&item.category==="صيانة"&&item.carId&&amount(item.carPrepApplied)>0&&(state.cars||[]).some(car=>String(car.id)===String(item.carId)));}
  function operatingExpenseTotal(items){return (items||[]).reduce((sum,item)=>sum+(isVehiclePrepExpense(item)?0:amount(item.amount)),0);}
  function applyMaintenanceExpenseCost(previousExpense,nextExpense){
    if(previousExpense&&isVehiclePrepExpense(previousExpense)){const oldCar=(state.cars||[]).find(car=>String(car.id)===String(previousExpense.carId));if(oldCar)oldCar.prepCost=Math.max(0,amount(oldCar.prepCost)-amount(previousExpense.carPrepApplied));}
    if(nextExpense&&nextExpense.category==="صيانة"){
      const car=(state.cars||[]).find(item=>String(item.id)===String(nextExpense.carId||""));
      const samePreviouslyLinked=previousExpense&&String(previousExpense.carId||"")===String(nextExpense.carId||"");
      if(!car||(!samePreviouslyLinked&&isSoldCar(car)))throw new Error("اختر سيارة متاحة من المخزون لربط مصروف الصيانة بها.");
      if(amount(nextExpense.amount)<=0)throw new Error("يجب أن يكون مبلغ الصيانة أكبر من صفر.");
      nextExpense.carPrepApplied=amount(nextExpense.amount);car.prepCost=amount(car.prepCost)+nextExpense.carPrepApplied;
    }else if(nextExpense){nextExpense.carPrepApplied=0;nextExpense.carId="";}
  }
  function carPaid(car) {
    if (financialLedgerLoaded && car && car.id) {
      return Math.max(0,financialTransactions.filter(tx=>
        String(tx.car_id||"")===String(car.id) &&
        (tx.category==="car_collection" || (tx.category==="reversal" && ["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type)))
      ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0));
    }
    if (car.paidAmount === undefined || car.paidAmount === null || car.paidAmount === "") {
      return ["كاش","خالص الثمن"].includes(car.status) ? amount(car.salePrice) : 0;
    }
    return amount(car.paidAmount);
  }
  function carRemaining(car) { return isSoldCar(car) ? Math.max(0, amount(car.salePrice) - carPaid(car)) : 0; }
  function carPurchasePaidAmount(carId,initialPayment=0) {
    const rows=Array.isArray(financialTransactions)?financialTransactions:[];
    const reversed=new Set(rows.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    const ledgerPaid=rows.filter(tx=>String(tx.car_id||"")===String(carId)&&tx.category==="car_purchase"&&!tx.reversal_of&&!reversed.has(String(tx.id)))
      .reduce((sum,tx)=>sum+(tx.direction==="outflow"?amount(tx.amount):-amount(tx.amount)),0);
    return Math.max(0,Math.max(amount(initialPayment),ledgerPaid));
  }
  function debtRemaining(debt) {
    if(debt&&debt.sourceCarId){
      const car=(state.cars||[]).find(item=>String(item.id||"")===String(debt.sourceCarId));
      const paid=carPurchasePaidAmount(debt.sourceCarId,car&&car.purchaseInitialPayment);
      return Math.max(0,amount(debt.totalAmount)-paid);
    }
    return Math.max(0, amount(debt.totalAmount) - amount(debt.paidAmount));
  }
  function isSoldCar(car) {
    const soldStatuses = ["كاش","خالص الثمن","متبقي","تقسيط","مباع"];
    return soldStatuses.includes(String(car && car.status || "").trim()) ||
      (!String(car && car.status || "").trim() && amount(car && car.salePrice) > 0);
  }

  function commissionNetForTransactions(transactions) {
    return (transactions||[]).filter(tx=>
      tx.category==="commission_income" || tx.category==="commission_expense" ||
      (tx.category==="reversal" && tx.source_type==="broker_commission")
    ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
  }
  function traderAdvanceCommissionIncomeForTransactions(transactions) {
    return (transactions||[]).filter(tx=>tx.source_type==="trader_advance_commission")
      .reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
  }
  function activeTransactionTotal(transactions,sourceType,direction) {
    const rows=transactions||[];
    const reversed=new Set(rows.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    return rows.filter(tx=>tx.source_type===sourceType&&!tx.reversal_of&&!reversed.has(String(tx.id))&&(!direction||tx.direction===direction))
      .reduce((sum,tx)=>sum+amount(tx.amount),0);
  }

function fcPaid(x){return (x.payments||[]).reduce((s,p)=>s+amount(p.amount),0);}function fcLeft(x){return Math.max(0,amount(x.commissionAmount)-fcPaid(x));}function fcIncome(a,b){return (state.financeCommissions||[]).filter(x=>x.status!=="cancelled"&&x.disbursedDate>=a&&x.disbursedDate<=b).reduce((s,x)=>s+amount(x.commissionAmount),0);}function fcDue(d,cycle,n){const x=new Date(d+"T12:00:00");if(cycle==="days")x.setDate(x.getDate()+n);else x.setMonth(x.getMonth()+2,0);return x.toISOString().slice(0,10);}function renderFinanceCommissions(){const a=state.financeCommissions||[],e=a.filter(x=>x.status!=="cancelled").reduce((s,x)=>s+amount(x.commissionAmount),0),p=a.reduce((s,x)=>s+fcPaid(x),0),l=a.reduce((s,x)=>s+fcLeft(x),0),g=new Map();a.forEach(x=>{const key=x.provider+" — "+x.disbursedDate.slice(0,7),v=g.get(key)||{e:0,p:0,l:0};v.e+=amount(x.commissionAmount);v.p+=fcPaid(x);v.l+=fcLeft(x);g.set(key,v);});const summary=Array.from(g.entries()).map(([k,v])=>'<div class="summary-line"><span>'+esc(k)+'</span><strong>مستحق '+money(v.e)+' · محصل '+money(v.p)+' · متبقي '+money(v.l)+'</strong></div>').join("");const cards=a.map(x=>{const payments=(x.payments||[]).map(p=>'<div class="summary-line"><span>'+dateText(p.date)+' · '+esc(({cash:"نقدي",bank_transfer:"تحويل بنكي",check:"شيك",card:"بطاقة",other:"أخرى"})[p.method]||p.method||"غير محدد")+'</span><strong>'+money(p.amount)+'<small class="muted"> · مصاريف '+money(p.transferFee||0)+' · صافي الخزينة '+money(p.netAmount===undefined?p.amount:p.netAmount)+'</small></strong></div>').join("");return '<article class="data-card"><div class="data-card-head"><strong>'+esc(x.provider)+' · '+esc(x.customer||"بدون عميل")+'</strong>'+badge(fcLeft(x)?"مستحق":"تم التحصيل",fcLeft(x)?"gold":"ok")+'</div><p>السيارة: '+esc(x.vehicle||"غير مرتبطة")+' · مبلغ التمويل '+money(x.financingAmount)+'</p><div class="data-card-grid"><div class="data-cell"><span>صرف التمويل</span><strong>'+dateText(x.disbursedDate)+'</strong></div><div class="data-cell"><span>العمولة المستحقة</span><strong>'+money(x.commissionAmount)+'</strong></div><div class="data-cell"><span>إجمالي المحصل</span><strong>'+money(fcPaid(x))+'</strong></div><div class="data-cell"><span>المتبقي</span><strong>'+money(fcLeft(x))+'</strong></div><div class="data-cell"><span>موعد التسوية</span><strong>'+dateText(x.dueDate)+'</strong></div></div>'+(payments?'<details class="section-gap"><summary>سجل الدفعات ('+(x.payments||[]).length+')</summary><div class="summary-list">'+payments+'</div></details>':'<p class="muted">لم يتم تسجيل تحصيلات بعد.</p>')+'<div class="card-actions"><button class="btn btn-outline btn-small" data-action="fc-edit" data-id="'+esc(x.id)+'">تعديل العملية</button>'+(fcLeft(x)?'<button class="btn btn-primary btn-small" data-action="fc-collect" data-id="'+esc(x.id)+'">تسجيل دفعة تحصيل</button>':"")+'<button class="btn btn-danger btn-small" data-action="fc-delete" data-id="'+esc(x.id)+'">حذف العملية</button></div></article>';}).join("");const dialog='<dialog id="fcDialog" class="editor-dialog"><form id="fcForm"><input type="hidden" name="editId"><div class="dialog-head"><div><h2 id="fcDialogTitle">تسجيل عمولة تمويل جديدة</h2><p class="muted">املأ البيانات، وقيمة العمولة هتتحسب تلقائيًا قبل الحفظ</p></div><button type="button" class="icon-btn" data-action="fc-close">×</button></div><div class="form-grid"><label>البنك / شركة التمويل<input name="provider" required list="fcProviders" placeholder="مثال: بنك مصر"></label><datalist id="fcProviders">'+(state.financeCommissionProviders||[]).map(x=>'<option value="'+esc(x.provider)+'"></option>').join("")+'</datalist><label>اسم العميل<input name="customer" placeholder="اختياري"></label><label>مصدر السيارة<select name="source"><option value="external">سيارة من خارج المعرض</option><option value="showroom">سيارة من المعرض</option><option value="none">بدون ربط بسيارة</option></select></label><label data-fc-field="external">اسم السيارة الخارجية<input name="vehicle" placeholder="اكتب نوع / موديل السيارة"></label><label data-fc-field="showroom" hidden>اختيار سيارة المعرض<select name="carId"><option value="">اختر السيارة</option>'+(state.cars||[]).map(c=>'<option value="'+esc(c.id)+'">'+esc(c.model||c.name||"سيارة")+'</option>').join("")+'</select></label><label>مبلغ التمويل بالجنيه<input name="financingAmount" type="number" min="0.01" step="0.01" required placeholder="400000"></label><label>طريقة حساب العمولة<select name="commissionMode"><option value="rate">نسبة مئوية %</option><option value="fixed">مبلغ ثابت</option></select></label><label data-fc-field="rate">نسبة العمولة %<input name="commissionRate" type="number" min="0.01" max="100" step="0.01" value="3" placeholder="مثال: 3"></label><label data-fc-field="fixed" hidden>قيمة العمولة بالجنيه<input name="commissionManual" type="number" min="0.01" step="0.01" placeholder="اكتب مبلغ العمولة"></label><div class="panel full" style="background:#f8fafc;color:#202b3b;border:1px solid #dfe5ed"><div class="summary-line"><span>قيمة العمولة المحسوبة</span><strong id="fcPreview" style="font-size:22px;color:#16845a">0.00 ج.م</strong></div><p class="muted" id="fcFormula" style="margin:8px 0 0">أدخل مبلغ التمويل والنسبة لعرض الحساب</p></div><label>تاريخ صرف التمويل<input name="disbursedDate" type="date" value="'+today()+'" required></label><label>نظام التسوية<select name="cycle"><option value="next">الشهر التالي — آخر الشهر</option><option value="days">بعد عدد أيام</option></select></label><label data-fc-field="days" hidden>عدد الأيام<input name="days" type="number" min="1" max="180" value="30"></label><label>موعد التسوية المتوقع<input name="dueDate" type="date" required></label><label class="full">ملاحظات<textarea name="notes" rows="2" placeholder="أي تفاصيل إضافية (اختياري)"></textarea></label></div><p class="form-error" id="fcError" role="alert"></p><div class="dialog-actions"><button class="btn btn-primary" type="submit">حفظ عملية التمويل</button><button class="btn btn-outline" type="button" data-action="fc-close">إلغاء</button></div></form></dialog>';const collectDialog='<dialog id="fcCollectDialog" class="editor-dialog"><form id="fcCollectForm"><div class="dialog-head"><div><h2>تسجيل دفعة تحصيل</h2><p class="muted" id="fcCollectInfo">سجّل المبلغ المستلم وبيانات الدفعة</p></div><button type="button" class="icon-btn" data-action="fc-collect-close">×</button></div><input type="hidden" name="commissionId"><div class="form-grid"><label>المبلغ المتبقي<input id="fcCollectRemaining" type="text" readonly></label><label>إجمالي العمولة التي سوّاها البنك قبل الخصم (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>مصاريف التحويل المخصومة (ج.م)<input name="transferFee" type="number" min="0" step="0.01" value="0"></label><label class="full muted">سيُخصم مبلغ مصاريف التحويل من العمولة، ويُسجل كمصروف مستقل، ويدخل صافي المبلغ فقط إلى الخزينة.</label><label>تاريخ التحصيل<input name="date" type="date" value="'+today()+'" required></label><label>طريقة التحصيل<select name="method"><option value="cash">نقدًا بالخزينة</option><option value="bank_transfer" selected>تحويل بنكي</option><option value="check">شيك</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label><label>رقم الإيصال / المرجع<input name="reference" maxlength="100" placeholder="اختياري"></label><label class="full">ملاحظات<textarea name="notes" rows="2" placeholder="تفاصيل الدفعة (اختياري)"></textarea></label></div><p class="form-error" id="fcCollectError" role="alert"></p><div class="dialog-actions"><button class="btn btn-primary" type="submit">تأكيد تسجيل التحصيل</button><button class="btn btn-outline" type="button" data-action="fc-collect-close">إلغاء</button></div></form></dialog>';return heading("عمولات التمويل البنكي وشركات التمويل","تُسجل بعد صرف التمويل، سواء السيارة من المعرض أو من خارجه أو بدون ربط بسيارة.",'<button class="btn btn-primary btn-small" data-action="fc-add">+ عملية تمويل</button>')+'<div class="kpi-grid">'+kpi("المستحق",money(e),"عمولات تمويل","green")+kpi("المحصل",money(p),"دخل الخزينة","blue")+kpi("المتبقي",money(l),"على البنوك والشركات","gold")+'</div><section class="panel section-gap"><h3>كشف حسب البنك / الشركة والشهر</h3><div class="summary-list">'+(summary||"لا توجد بيانات")+'</div></section><div class="data-list">'+(cards||empty("لا توجد عمليات تمويل مسجلة."))+'</div>'+dialog+collectDialog;}
async function deleteFcCommission(id){
  const x=(state.financeCommissions||[]).find(v=>String(v.id)===String(id));
  if(!x)throw new Error("عملية عمولة التمويل غير موجودة.");
  const payments=Array.isArray(x.payments)?x.payments:[];
  const fees=(state.expenses||[]).filter(item=>String(item.financeCommissionId||"")===String(x.id));
  const related=financialTransactions.filter(tx=>tx.source_type==="finance_commission"&&String(tx.source_id||"")===String(x.id)&&tx.category==="finance_commission_collection");
  const activeRelated=related.filter(tx=>!financialTransactions.some(other=>String(other.reversal_of||"")===String(tx.id)));
  if(isPeriodLocked(today()))throw new Error("لا يمكن حذف العملية الآن لأن تاريخ اليوم داخل فترة مالية مقفلة. أعد فتح الفترة أولاً.");
  const old=clone(state);
  const reversed=[];
  try{
    for(const tx of activeRelated){
      const reversal=await reverseFinancialTransaction(tx,"حذف عملية عمولة التمويل "+String(x.provider||""));
      if(reversal)reversed.push({original:tx,reversal});
    }
    state.financeCommissions=(state.financeCommissions||[]).filter(item=>String(item.id)!==String(x.id));
    const feeIds=new Set(fees.map(item=>String(item.id)));
    state.expenses=(state.expenses||[]).filter(item=>!feeIds.has(String(item.id))&&String(item.financeCommissionId||"")!==String(x.id));
    if(!await saveState(true))throw new Error("تعذر حفظ حذف العملية؛ لم يتم اعتماد الحذف.");
    await writeAuditEvent({event_type:"delete",entity_type:"finance_commissions",entity_id:String(x.id),description:"حذف عملية عمولة تمويل "+String(x.provider||"")+" — العمولة "+money(x.commissionAmount)+" — عدد التحصيلات "+payments.length,before_data:x});
    render();
    toast("تم حذف عملية عمولة التمويل. تم عكس تحصيلاتها من الخزينة وإزالة مصاريف التحويل المرتبطة بها.", "success");
  }catch(error){
    state=old;
    if(reversed.length){
      for(const item of reversed){
        try{
          await insertFinancialTransaction({
            transaction_date:today(),direction:"inflow",category:"finance_commission_collection",
            payment_method:item.original.payment_method||"other",amount:amount(item.original.amount),
            car_id:item.original.car_id||null,person_name:item.original.person_name||x.provider||"",
            description:"تسوية استعادة تحصيل عمولة تمويل بعد تعذر حذف العملية — "+String(x.provider||""),
            reference:x.id,source_type:"finance_commission_restore",source_id:x.id,is_legacy:false
          });
        }catch(restoreError){console.error("finance commission restore failed",restoreError);}
      }
    }
    throw error;
  }
}
function openFcForm(id){const d=$("fcDialog"),f=$("fcForm");if(!d||!f)return;f.reset();f.elements.disbursedDate.value=today();f.elements.commissionMode.value="rate";f.elements.commissionRate.value="3";f.elements.source.value="external";f.elements.cycle.value="next";f.elements.days.value="30";f.elements.dueDate.value=fcDue(today(),"next",0);f.elements.dueDate.dataset.touched="";if(id){const x=(state.financeCommissions||[]).find(v=>String(v.id)===String(id));if(!x)throw Error("عملية التمويل غير موجودة.");f.elements.editId.value=x.id;f.elements.provider.value=x.provider||"";f.elements.customer.value=x.customer||"";f.elements.source.value=x.source||"external";f.elements.vehicle.value=x.source==="external"?(x.vehicle||""):"";f.elements.carId.value=x.carId||"";f.elements.financingAmount.value=x.financingAmount||"";f.elements.commissionMode.value=x.commissionMode||"fixed";f.elements.commissionRate.value=x.commissionRate||"";f.elements.commissionManual.value=x.commissionMode==="fixed"?x.commissionAmount:"";f.elements.disbursedDate.value=x.disbursedDate||today();f.elements.cycle.value=x.settlementCycle||"next";f.elements.days.value=x.settlementDays||30;f.elements.dueDate.value=x.dueDate||fcDue(f.elements.disbursedDate.value,f.elements.cycle.value,num(f.elements.days.value));f.elements.dueDate.dataset.touched="1";f.elements.notes.value=x.notes||"";}$("fcDialogTitle").textContent=id?"تعديل عملية عمولة التمويل":"تسجيل عمولة تمويل جديدة";f.querySelector('button[type="submit"]').textContent=id?"حفظ التعديلات":"حفظ عملية التمويل";updateFcForm();$("fcError").textContent="";d.showModal();}
function updateFcForm(){const f=$("fcForm");if(!f)return;const e=f.elements,source=e.source.value,mode=e.commissionMode.value,cycle=e.cycle.value;f.querySelectorAll("[data-fc-field]").forEach(x=>{const k=x.dataset.fcField;x.hidden=!((k==="external"&&source==="external")||(k==="showroom"&&source==="showroom")||(k==="rate"&&mode==="rate")||(k==="fixed"&&mode==="fixed")||(k==="days"&&cycle==="days"));});const financing=num(e.financingAmount.value),commission=mode==="rate"?financing*num(e.commissionRate.value)/100:num(e.commissionManual.value);$("fcPreview").textContent=money(commission);$("fcFormula").textContent=mode==="rate"?(money(financing)+" × "+(num(e.commissionRate.value)||0)+"% = "+money(commission)):"قيمة العمولة المدخلة يدويًا: "+money(commission);if(e.disbursedDate.value&&!e.dueDate.dataset.touched)e.dueDate.value=fcDue(e.disbursedDate.value,cycle,num(e.days.value));}
async function saveFcForm(form){const e=form.elements,provider=e.provider.value.trim(),source=e.source.value,mode=e.commissionMode.value,financingAmount=num(e.financingAmount.value),rate=num(e.commissionRate.value),manual=num(e.commissionManual.value),commissionAmount=mode==="rate"?financingAmount*rate/100:manual,date=e.disbursedDate.value,cycle=e.cycle.value,days=num(e.days.value);let vehicle=e.vehicle.value.trim(),carId=e.carId.value||"";if(!provider)throw Error("اكتب اسم البنك أو شركة التمويل.");if(financingAmount<=0)throw Error("اكتب مبلغ تمويل صحيح.");if(mode==="rate"&&(rate<=0||rate>100))throw Error("النسبة لازم تكون أكبر من صفر وحتى 100%.");if(mode==="fixed"&&manual<=0)throw Error("اكتب مبلغ العمولة.");if(source==="external"&&!vehicle)throw Error("اكتب اسم السيارة الخارجية.");if(source==="showroom"){const car=(state.cars||[]).find(c=>String(c.id)===String(carId));if(!car)throw Error("اختار سيارة من المعرض.");vehicle=car.model||car.name||"سيارة المعرض";}if(!/^\d{4}-\d{2}-\d{2}$/.test(date||""))throw Error("حدد تاريخ صرف التمويل.");if(isPeriodLocked(date))throw Error("تاريخ صرف التمويل داخل فترة مقفلة؛ أعد فتحها بسبب موثّق أولاً.");if(cycle==="days"&&(!days||days>180))throw Error("عدد الأيام يجب أن يكون بين 1 و180.");const dueDate=e.dueDate.value||fcDue(date,cycle,days);if(!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)||dueDate<date)throw Error("راجع تاريخ التسوية المتوقع.");const editId=e.editId.value;if(editId){const x=(state.financeCommissions||[]).find(v=>String(v.id)===String(editId));if(!x)throw Error("عملية التمويل غير موجودة.");if(isPeriodLocked(x.disbursedDate))throw Error("عملية التمويل تخص فترة مقفلة؛ أعد فتح الفترة قبل تعديلها.");const paid=fcPaid(x);if(commissionAmount+0.0001<paid)throw Error("لا يمكن جعل العمولة أقل من إجمالي ما تم تحصيله بالفعل ("+money(paid)+").");const old=clone(state);Object.assign(x,{provider,customer:e.customer.value.trim(),source,vehicle,carId:source==="showroom"?carId:"",financingAmount,commissionMode:mode,commissionRate:mode==="rate"?rate:0,commissionAmount,disbursedDate:date,earnedMonth:date.slice(0,7),settlementCycle:cycle,settlementDays:days,dueDate,notes:e.notes.value.trim()});state.financeCommissionProviders=Array.isArray(state.financeCommissionProviders)?state.financeCommissionProviders:[];const pi=state.financeCommissionProviders.findIndex(v=>String(v.provider||"").toLowerCase()===provider.toLowerCase()),setting={provider,cycle,days};if(pi>=0)state.financeCommissionProviders[pi]=setting;else state.financeCommissionProviders.push(setting);if(!await saveState(false)){state=old;throw Error("تعذر حفظ تعديلات عملية التمويل.");}$("fcDialog").close();render();toast("تم تحديث عملية عمولة التمويل مع الحفاظ على سجل التحصيلات.","success");return;}const old=clone(state);state.financeCommissionProviders=Array.isArray(state.financeCommissionProviders)?state.financeCommissionProviders:[];const pi=state.financeCommissionProviders.findIndex(v=>String(v.provider||"").toLowerCase()===provider.toLowerCase()),setting={provider,cycle,days};if(pi>=0)state.financeCommissionProviders[pi]=setting;else state.financeCommissionProviders.push(setting);state.financeCommissions=Array.isArray(state.financeCommissions)?state.financeCommissions:[];state.financeCommissions.unshift({id:makeId(),provider,customer:e.customer.value.trim(),source,vehicle,carId:source==="showroom"?carId:"",financingAmount,commissionMode:mode,commissionRate:mode==="rate"?rate:0,commissionAmount,disbursedDate:date,earnedMonth:date.slice(0,7),settlementCycle:cycle,settlementDays:days,dueDate,payments:[],notes:e.notes.value.trim(),status:"active"});if(!await saveState(false)){state=old;throw Error("تعذر حفظ عملية التمويل.");}$("fcDialog").close();render();toast("تم حفظ عمولة التمويل وقيمتها "+money(commission),"success");}
function fcAdd(){openFcForm();}function openFcCollect(id){const x=(state.financeCommissions||[]).find(v=>String(v.id)===String(id));if(!x)throw Error("عملية التمويل غير موجودة.");const d=$("fcCollectDialog"),f=$("fcCollectForm");if(!d||!f)throw Error("تعذر فتح نموذج التحصيل.");f.reset();f.elements.commissionId.value=x.id;f.elements.date.value=today();f.elements.amount.max=fcLeft(x).toFixed(2);$("fcCollectRemaining").value=money(fcLeft(x));$("fcCollectInfo").textContent=x.provider+" · "+(x.customer||"بدون عميل")+" · العمولة "+money(x.commissionAmount);$("fcCollectError").textContent="";d.showModal();}async function fcCollect(form){const e=form.elements,x=(state.financeCommissions||[]).find(v=>String(v.id)===String(e.commissionId.value));if(!x)throw Error("عملية التمويل غير موجودة.");const v=num(e.amount.value),fee=num(e.transferFee.value),net=v-fee,date=e.date.value,method=e.method.value;if(v<=0||v>fcLeft(x)+.0001)throw Error("إجمالي العمولة المسوّاة لازم يكون أكبر من صفر ولا يتجاوز المتبقي "+money(fcLeft(x))+".");if(fee<0||fee>=v)throw Error("مصاريف التحويل يجب أن تكون صفرًا أو أقل من إجمالي العمولة المسوّاة.");if(net<=0)throw Error("صافي المبلغ الداخل للخزينة يجب أن يكون أكبر من صفر.");if(isPeriodLocked(date))throw Error("تاريخ التحصيل داخل فترة مقفلة؛ أعد فتح الفترة بسبب موثّق أولاً.");const dateMatch=/^(\d{4})-(\d{2})-(\d{2})$/.exec(date||"");if(!dateMatch||(()=>{const y=Number(dateMatch[1]),m=Number(dateMatch[2]),d=Number(dateMatch[3]),v=new Date(Date.UTC(y,m-1,d));return v.getUTCFullYear()!==y||v.getUTCMonth()!==m-1||v.getUTCDate()!==d;})())throw Error("حدد تاريخ التحصيل بشكل صحيح.");if(!["cash","bank_transfer","check","card","other"].includes(method))throw Error("اختر طريقة تحصيل صحيحة.");const old=clone(state);x.payments=Array.isArray(x.payments)?x.payments:[];const payment={id:makeId(),date,amount:v,transferFee:fee,netAmount:net,method,reference:e.reference.value.trim(),notes:e.notes.value.trim()};x.payments.push(payment);let tx;try{tx=await insertFinancialTransaction({transaction_date:date,direction:"inflow",category:"finance_commission_collection",payment_method:method,amount:net,car_id:x.carId||null,person_name:x.provider,description:"صافي تحصيل عمولة تمويل — "+x.provider+" (إجمالي "+money(v)+", مصاريف تحويل "+money(fee)+")"+(payment.reference?" — إيصال "+payment.reference:"")+(payment.notes?" — "+payment.notes:""),reference:x.id,source_type:"finance_commission",source_id:x.id,is_legacy:false});if(fee>0){state.expenses=Array.isArray(state.expenses)?state.expenses:[];state.expenses.unshift({id:"fc_fee_"+payment.id,date,category:"مصاريف تحويل عمولة تمويل",description:"مصاريف تحويل عمولة تمويل — "+x.provider,amount:fee,paymentMethod:method,recipient:x.provider,receiptNo:payment.reference,notes:payment.notes,financeCommissionId:x.id,financeCommissionPaymentId:payment.id});}if(!await saveState(true))throw Error("تعذر حفظ التحصيل.");$("fcCollectDialog").close();render();toast("تم تسجيل العمولة المسوّاة؛ صافي المبلغ دخل الخزينة ومصاريف التحويل أضيفت للمصروفات.","success");}catch(err){state=old;if(tx)try{await reverseFinancialTransaction(tx,"إلغاء تحصيل غير مكتمل");}catch(_){}throw err;}}
  function metrics() {
    const cars = state.cars || [];
    const sold = cars.filter(isSoldCar);
    const inventory = cars.filter(c => !isSoldCar(c));
    const sales = sold.reduce((sum,c) => sum + amount(c.salePrice), 0);
    const salesCollected = sold.reduce((sum,c) => sum + carPaid(c), 0);
    const soldCost = sold.reduce((sum,c) => sum + amount(c.purchasePrice) + amount(c.prepCost), 0);
    const purchase = cars.reduce((sum,c) => sum + amount(c.purchasePrice) + amount(c.prepCost), 0);
    const profit = sales - soldCost;
    const showroomVehicleNetProfit = showroomVehicleProfit(sold);
    const partnerProfitShare = profit-showroomVehicleNetProfit;
    const carRemainingTotal = cars.reduce((sum,c) => sum + carRemaining(c), 0);
    const receivableDebts = (state.debts || []).filter(d => String(d.nature || "").includes("لنا")).reduce((sum,d)=>sum+debtRemaining(d),0);
    const payableDebts = (state.debts || []).filter(d => String(d.nature || "").includes("علينا")).reduce((sum,d)=>sum+debtRemaining(d),0);
    const expenses = operatingExpenseTotal(state.expenses || []);
    const capitalIn = (state.capital || []).reduce((sum,c)=>sum+amount(c.deposited),0);
    const capitalOut = (state.capital || []).reduce((sum,c)=>sum+amount(c.withdrawn),0);
    const profitFromPeople = (state.capital || []).filter(c=>c.profitLossType==="ربح من شخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0);
    const lossToPeople = (state.capital || []).filter(c=>c.profitLossType==="خسارة لشخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0);
    const profitLossNet = profitFromPeople - lossToPeople;
    const commissionNet = commissionNetForTransactions(financialTransactions);
    const traderAdvanceCommissionIncome=traderAdvanceCommissionIncomeForTransactions(financialTransactions);
    const rentalIncomeCollected=activeTransactionTotal(financialTransactions,"rental_income","inflow");
    const rentalOwnerPayoutTotal=activeTransactionTotal(financialTransactions,"rental_owner_payout","outflow");
    const capitalNet = capitalIn-capitalOut+profitLossNet;
    const financeCommissionIncomeTotal=(state.financeCommissions||[]).filter(x=>x.status!=="cancelled").reduce((s,x)=>s+amount(x.commissionAmount),0);
    const trafficInvoiceRows=state.trafficInvoices||[];
    const trafficRevenue=trafficInvoiceRows.reduce((sum,x)=>sum+amount(x.customerAmount),0);
    const trafficCost=trafficInvoiceRows.reduce((sum,x)=>sum+amount(x.actualCost),0);
    const trafficNetProfit=trafficRevenue-trafficCost;
    const trafficCollected=trafficInvoiceRows.reduce((sum,x)=>sum+(x.collections||[]).reduce((v,p)=>v+amount(p.amount),0),0);
    const trafficCollectedProfit=trafficInvoiceRows.reduce((sum,x)=>sum+trafficInvoiceRealizedProfit(x),0);
    const trafficCostPaid=trafficInvoiceRows.reduce((sum,x)=>sum+(x.costPayments||[]).reduce((v,p)=>v+amount(p.amount),0),0);
    const trafficReceivables=trafficInvoiceRows.reduce((sum,x)=>sum+Math.max(0,amount(x.customerAmount)-(x.collections||[]).reduce((v,p)=>v+amount(p.amount),0)),0);
    const trafficCostPayables=trafficInvoiceRows.reduce((sum,x)=>sum+Math.max(0,amount(x.actualCost)-(x.costPayments||[]).reduce((v,p)=>v+amount(p.amount),0)),0);
    const rentalOwnerCommissionTotal=rentalOwnerBalances().reduce((sum,row)=>sum+row.commission,0);
    const rentalProfitSettlementsTotal=(state.rentalProfitSettlements||[]).reduce((sum,row)=>sum+amount(row.amount),0);
    const rentalProfitTotal=rentalOwnerCommissionTotal+rentalProfitSettlementsTotal;
    const netProfit = showroomVehicleNetProfit-expenses+profitLossNet+financeCommissionIncomeTotal+trafficCollectedProfit+rentalProfitTotal+traderAdvanceCommissionIncome;
    const totalResultIncludingBrokerage = netProfit+commissionNet;
    return {
      cars:cars.length, inventory:inventory.length, sold:sold.length,
      sales, salesCollected, soldCost, purchase, profit, grossProfit:profit, showroomVehicleNetProfit, partnerProfitShare, netProfit, totalResultIncludingBrokerage,
      carRemainingTotal, receivableDebts, payableDebts, expenses, capitalIn, capitalOut,
      profitFromPeople, lossToPeople, profitLossNet, commissionNet, financeCommissionIncomeTotal, rentalOwnerCommissionTotal, rentalProfitSettlementsTotal, rentalProfitTotal, rentalIncomeCollected, rentalOwnerPayoutTotal, traderAdvanceCommissionIncome, capitalNet,
      trafficRevenue,trafficCost,trafficNetProfit,trafficCollected,trafficCollectedProfit,trafficCostPaid,trafficReceivables,trafficCostPayables,
      totalReceivables:carRemainingTotal+receivableDebts
    };
  }

  function worsenedPartnerBalance(previousState) {
    const nextState = state;
    const after = partnerBalances();
    state = previousState;
    const before = partnerBalances();
    state = nextState;
    const beforeByName = new Map(before.map(item => [item.partner, item.balance]));
    return after.find(item => item.balance < -0.0001 &&
      item.balance < (beforeByName.has(item.partner) ? beforeByName.get(item.partner) : 0) - 0.0001) || null;
  }

  function isLinkedCapitalEntry(entry) {
    if (!entry) return false;
    if (entry.linkedMovementId || entry.sourceCarId) return true;
    const id = String(entry.id || "");
    return Boolean(id && (state.partnerMovements || []).some(m => String(m.sourceCapitalId || "") === id));
  }

  function partnerBalances() {
    const balances = new Map();
    const movements = Array.isArray(state.partnerMovements) ? state.partnerMovements : [];
    const get = (name) => {
      const key = String(name || "").trim();
      if (!key) return null;
      if (!balances.has(key)) balances.set(key, {partner:key, contributed:0, profit:0, withdrawn:0});
      return balances.get(key);
    };
    movements.forEach((movement) => {
      if (movement.type !== "contribution" && movement.type !== "payout") return;
      const item = get(movement.partner);
      if (!item) return;
      if (movement.type === "contribution") item.contributed += amount(movement.amount);
      if (movement.type === "payout") item.withdrawn += amount(movement.amount);
    });
    const movementCapitalIds = new Set(movements.map(movement => movement.sourceCapitalId == null ? "" : String(movement.sourceCapitalId)).filter(Boolean));
    (state.capital || []).forEach((entry) => {
      if (!entry.partner) return;
      const linkedMovementExists = entry.linkedMovementId && movements.some(movement => String(movement.id) === String(entry.linkedMovementId));
      const linkedByCapitalId = entry.id && movementCapitalIds.has(String(entry.id));
      const linkedByCar = entry.sourceCarId && movements.some(movement =>
        movement.type === "contribution" && String(movement.sourceCarId || "") === String(entry.sourceCarId) &&
        String(movement.partner || "").trim() === String(entry.partner || "").trim()
      );
      if (linkedMovementExists || linkedByCapitalId || linkedByCar) return;
      const item = get(entry.partner);
      if (!item) return;
      item.contributed += Math.max(0, amount(entry.deposited));
      item.withdrawn += Math.max(0, amount(entry.withdrawn));
    });
    // Earned car profits are derived from sold, profitable vehicles; they are not
    // persisted as movements, so re-rendering or reloading cannot accrue them twice.
    (state.cars || []).forEach(car => carProfitDetails(car).partnerProfits.forEach(share=>{const item=get(share.partner);if(item)item.profit+=share.profit;}));
    return Array.from(balances.values()).map(item => Object.assign({},item,{balance:item.contributed+item.profit-item.withdrawn})).sort((a,b)=>a.partner.localeCompare(b.partner,"ar"));
  }


  function renderPartnerBalances() {
    const active=partnerBalances(),canWithdraw=active.some(x=>x.balance>0),showroom=showroomCapitalSummary();
    const action='<button class="btn btn-primary btn-small" data-action="add-partner-payout"'+(canWithdraw?'':' disabled')+'>+ سحب من رصيد شريك</button>';
    const showroomCard='<section class="panel section-gap"><div class="partner-balance-head"><div><h3>رأس مال المعرض</h3><p class="panel-note">يُخصم تمويل المعرض المستخدم في السيارات غير المباعة، ويُسترد تلقائيًا عند البيع مع إضافة ربح المعرض. السيارة بلا شركاء: كامل الربح للمعرض.</p></div><button class="btn btn-outline btn-small" data-action="set-showroom-capital">تحديد رأس المال الافتتاحي</button></div><div class="kpi-grid">'+kpi("رأس المال الافتتاحي",money(showroom.opening),"المبلغ المحدد للمعرض","blue")+kpi("زيادات رأس المال",money(showroom.addedCapital),"إيداعات غير مرتبطة بسيارة","blue")+kpi("المستخدم في المخزون",money(showroom.committed),"تكلفة غير المباع الممولة من المعرض","gold")+kpi("المسترد من المبيعات",money(showroom.earned),"تكلفة التمويل المستردة","green")+kpi("أرباح المعرض",money(showroom.profit),"حصته من الربح المحقق","green")+'</div><div class="summary-line"><strong>الرصيد المتاح للمعرض</strong><strong class="'+(showroom.balance>=0?'positive':'negative')+'">'+money(showroom.balance)+'</strong></div></section>';
    return showroomCard+'<section class="panel section-gap"><div class="partner-balance-head"><div><h3>أرصدة الشركاء المتاحة</h3><p class="panel-note">الرصيد = رأس المال + الأرباح المستحقة حسب نسبة عائد كل شريك − المسحوبات. لا تُحتسب الأرباح قبل البيع، ولا تتجاوز ربح السيارة الفعلي.</p></div><div class="page-actions">'+action+'</div></div>'+(active.length?'<div class="summary-list">'+active.map(item=>'<div class="summary-line"><span>'+esc(item.partner)+' · رأس المال '+money(item.contributed)+' · أرباح مستحقة '+money(item.profit)+' · مسحوبات '+money(item.withdrawn)+'</span><strong class="'+(item.balance>0?'positive':(item.balance<0?'negative':''))+'">'+money(item.balance)+'</strong></div>').join('')+'</div>':empty("لم تُسجّل مساهمات شركاء بعد. أضف الشركاء ومساهماتهم في بيانات السيارة."))+'</section>';
  }

  function badge(text, cls) { return '<span class="badge ' + (cls || "") + '">' + esc(text) + '</span>'; }
  function heading(title, subtitle, action) {
    const actions=String(action||"");
    const printButton=actions.includes('data-action="print"')?"":'<button class="btn btn-outline btn-small" data-action="print" type="button">طباعة / حفظ PDF</button>';
    return '<div class="page-heading"><div><h2>' + esc(title) + '</h2><p>' + esc(subtitle || "") + '</p></div><div class="page-actions">' + actions + printButton + '</div></div>';
  }
  function kpi(label,value,hint,cls) {
    const previewLabels=new Set(["إيرادات المبيعات","المبالغ المتبقية","متبقي السيارات","الذمم المستحقة لنا"]);
    const preview=previewLabels.has(String(label||""));
    return '<div class="kpi"' + (preview?' data-preview-kind="kpi" data-preview-label="' + esc(label) + '" tabindex="0"':'') + '><div class="label">' + esc(label) + '</div><div class="value">' + esc(value) + '</div><div class="hint">' + esc(hint || "") + '</div></div>';
  }
  function empty(label) { return '<div class="empty-state">' + esc(label) + '</div>'; }
  function carPurchaseRemaining(car) {
    const price=Math.max(0,amount(car&&car.purchasePrice));
    const linked=(state.debts||[]).filter(debt=>debt&&String(debt.sourceCarId||"")===String(car&&car.id||"")&&String(debt.nature||"").includes("علينا"));
    if(linked.length) return Math.min(price,linked.reduce((sum,debt)=>sum+debtRemaining(debt),0));
    const hasInitial=car&&car.purchaseInitialPayment!==undefined&&car.purchaseInitialPayment!==null&&car.purchaseInitialPayment!=="";
    const paidRows=financialTransactions.filter(tx=>String(tx.car_id||"")===String(car&&car.id||"")&&tx.category==="car_purchase");
    if(paidRows.length){
      const reversed=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
      const paid=paidRows.filter(tx=>!reversed.has(String(tx.id))).reduce((sum,tx)=>sum+(tx.direction==="outflow"?amount(tx.amount):-amount(tx.amount)),0);
      return Math.max(0,price-Math.max(0,paid));
    }
    return Math.max(0,price-(hasInitial?Math.min(price,amount(car.purchaseInitialPayment)):price));
  }

  function carCard(c) {
    const remaining = carRemaining(c);
    const cost = amount(c.purchasePrice) + amount(c.prepCost);
    const allocations=carPartnerAllocations(c);
    const shareInfo=allocations.length?allocations.map(x=>'<div class="data-cell"><span>الشريك · '+esc(x.partner)+'</span><strong class="positive">'+money(x.contribution)+' · عائد '+esc(x.sharePercent)+'%</strong></div>').join(''):'<div class="data-cell"><span>التمويل</span><strong>رأس مال المعرض</strong></div>';
    const sold=isSoldCar(c);
    const purchaseRemaining=sold?0:carPurchaseRemaining(c);
    const purchasePaid=Math.max(0,amount(c.purchasePrice)-purchaseRemaining);
    const editAction=sold?"edit-car-sale":"edit-car-purchase";
    return '<article class="data-card" data-preview-kind="car" data-preview-id="' + esc(c.id) + '" tabindex="0"><div class="data-card-head"><div><div class="data-card-title">' + esc(c.model || "سيارة بدون اسم") + '</div><div class="data-card-sub">شراء: ' + dateText(c.date) + (sold?' · بيع: '+dateText(c.saleDate):' · متاحة للبيع') + '</div></div>' + badge(sold?(c.status||"مباعة"):"متاحة للبيع",sold?"ok":"gold") + '</div><div class="data-card-grid"><div class="data-cell"><span>سعر الشراء</span><strong>' + money(c.purchasePrice) + '</strong></div><div class="data-cell"><span>عمولة سيارة</span><strong>' + money(c.prepCost) + '</strong></div>'+(sold?'<div class="data-cell"><span>سعر البيع</span><strong>'+money(c.salePrice)+'</strong></div><div class="data-cell"><span>العميل</span><strong>'+esc(c.customer||"—")+'</strong></div><div class="data-cell"><span>المدفوع</span><strong class="positive">'+money(carPaid(c))+'</strong></div><div class="data-cell"><span>المتبقي</span><strong class="'+(remaining>0?"negative":"positive")+'">'+money(remaining)+'</strong></div>':'<div class="data-cell"><span>المدفوع للبائع</span><strong class="positive">'+money(purchasePaid)+'</strong></div><div class="data-cell"><span>المتبقي عليك</span><strong class="'+(purchaseRemaining>0?"negative":"positive")+'">'+money(purchaseRemaining)+'</strong></div>')+(c.brokerName?'<div class="data-cell"><span>اسم السمسار</span><strong>'+esc(c.brokerName)+'</strong></div>':'')+(c.brokerPhone?'<div class="data-cell"><span>رقم تليفون السمسار</span><strong>'+esc(c.brokerPhone)+'</strong></div>':'')+(c.sellerName?'<div class="data-cell"><span>اسم البائع</span><strong>'+esc(c.sellerName)+'</strong></div>':'')+(c.sellerPhone?'<div class="data-cell"><span>رقم تليفون البائع</span><strong>'+esc(c.sellerPhone)+'</strong></div>':'')+(c.sellerAddress?'<div class="data-cell"><span>عنوان البائع</span><strong>'+esc(c.sellerAddress)+'</strong></div>':'')+shareInfo+'</div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="'+editAction+'" data-id="' + esc(c.id) + '">'+(sold?"تعديل بيانات البيع":"تعديل بيانات الشراء")+'</button><button class="btn btn-danger btn-small" data-action="delete" data-collection="cars" data-id="' + esc(c.id) + '">حذف</button></div></article>';
  }
  function expenseCard(e) {
    const car=(state.cars||[]).find(item=>String(item.id)===String(e.carId||""));
    const linkedPrep=isVehiclePrepExpense(e);
    return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">' + esc(e.description || e.category || "مصروف") + '</div><div class="data-card-sub">' + esc(e.category || "عام") + ' · ' + dateText(e.date) + '</div></div>' + badge(e.paymentMethod || "غير محدد","gold") + '</div><div class="data-card-grid"><div class="data-cell"><span>المبلغ</span><strong class="negative">' + money(e.amount) + '</strong></div><div class="data-cell"><span>المستلم / المورد</span><strong>' + esc(e.recipient || "—") + '</strong></div><div class="data-cell"><span>طريقة الدفع</span><strong>' + esc(e.paymentMethod || "—") + '</strong></div>' + (car?'<div class="data-cell"><span>السيارة المرتبطة</span><strong>'+esc(car.model||"—")+'</strong></div>':'') + (linkedPrep?'<div class="data-cell"><span>أضيف إلى تكلفة تجهيز السيارة</span><strong class="positive">'+money(e.carPrepApplied)+'</strong></div>':'') + '<div class="data-cell"><span>ملاحظات</span><strong>' + esc(e.notes || "—") + '</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit" data-collection="expenses" data-id="' + esc(e.id) + '">تعديل</button><button class="btn btn-danger btn-small" data-action="delete" data-collection="expenses" data-id="' + esc(e.id) + '">حذف</button></div></article>';
  }
  function debtCard(d) {
    const rem = debtRemaining(d);
    return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">' + esc(d.partyName || "جهة غير محددة") + '</div><div class="data-card-sub">' + esc(d.description || "") + ' · استحقاق ' + dateText(d.dueDate) + '</div></div>' + badge(d.status || "قيد المتابعة", d.status==="متأخر"?"warn":(rem===0?"ok":"gold")) + '</div><div class="data-card-grid"><div class="data-cell"><span>الإجمالي</span><strong>' + money(d.totalAmount) + '</strong></div><div class="data-cell"><span>المسدد</span><strong class="positive">' + money(d.paidAmount) + '</strong></div><div class="data-cell"><span>المتبقي</span><strong class="' + (rem>0?"negative":"positive") + '">' + money(rem) + '</strong></div><div class="data-cell"><span>الطبيعة</span><strong>' + esc(d.nature || "—") + '</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit" data-collection="debts" data-id="' + esc(d.id) + '">تعديل</button><button class="btn btn-danger btn-small" data-action="delete" data-collection="debts" data-id="' + esc(d.id) + '">حذف</button></div></article>';
  }
  function capitalCard(c) {
    const profitLoss = amount(c.profitLossAmount);
    const profitLossNet = c.profitLossType === "ربح من شخص" ? profitLoss : (c.profitLossType === "خسارة لشخص" ? -profitLoss : 0);
    const net = amount(c.deposited)-amount(c.withdrawn)+profitLossNet;
    const linked = isLinkedCapitalEntry(c);
    const profitLossInfo = c.profitLossType && profitLoss > 0
      ? '<div class="data-cell"><span>' + esc(c.profitLossType) + '</span><strong class="' + (profitLossNet >= 0 ? 'positive' : 'negative') + '">' + money(profitLoss) + '</strong></div>'
      : '';
    const actions = linked
      ? '<div class="card-actions"><span class="panel-note">قيد مرتبط بحركة سيارة أو شريك؛ يتم تعديله من السجل الأصلي للحفاظ على تطابق الدفاتر.</span></div>'
      : '<div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit" data-collection="capital" data-id="' + esc(c.id) + '">تعديل</button><button class="btn btn-danger btn-small" data-action="delete" data-collection="capital" data-id="' + esc(c.id) + '">حذف</button></div>';
    return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">' + esc(c.partner || "شريك غير محدد") + '</div><div class="data-card-sub">' + esc(c.movementType || "حركة مالية") + ' · ' + dateText(c.date) + '</div></div>' + badge(c.method || "غير محدد","gold") + '</div><div class="data-card-grid"><div class="data-cell"><span>داخل</span><strong class="positive">' + money(c.deposited) + '</strong></div><div class="data-cell"><span>خارج</span><strong class="negative">' + money(c.withdrawn) + '</strong></div>' + profitLossInfo + '<div class="data-cell"><span>صافي الحركة</span><strong class="' + (net >= 0 ? 'positive' : 'negative') + '">' + money(net) + '</strong></div><div class="data-cell"><span>رقم الإيصال</span><strong>' + esc(c.receiptNo || "—") + '</strong></div></div>' + actions + '</article>';
  }


  function listMarkup(items, renderer, noText) {
    return items.length ? '<div class="data-list">' + items.map(renderer).join("") + '</div>' : empty(noText || "لا توجد بيانات مسجلة حتى الآن.");
  }

  function formulaDetail(title, formula, explanation) {
    return '<details class="formula-detail"><summary>كيف حُسب ' + esc(title) + '؟</summary><div><strong>' + esc(formula) + '</strong><p>' + esc(explanation) + '</p></div></details>';
  }

  function recordDate(record) {
    if (!record) return "";
    return String(record.date || record.expense_date || record.dueDate || "").slice(0,10);
  }

  function monthKey(dateValue) {
    const date = String(dateValue || "");
    return /^\d{4}-\d{2}/.test(date) ? date.slice(0,7) : "";
  }

  function isPeriodLocked(dateValue) {
    const date = recordDate({date:dateValue});
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const year = date.slice(0,4);
    const month = date.slice(0,7);
    return Boolean(
      (state.closings && state.closings.annual && state.closings.annual[year]) ||
      (state.closings && state.closings.months && state.closings.months[month])
    );
  }

  function periodRecords(startDate,endDate) {
    const inside = (record) => {
      const date = recordDate(record);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= startDate && date <= endDate;
    };
    return {
      cars:(state.cars || []).filter(inside),
      salesCars:(state.cars || []).filter(car=>{
        if(!isSoldCar(car))return false;
        const date=String(car.saleDate||car.date||"").slice(0,10);
        return /^\d{4}-\d{2}-\d{2}$/.test(date)&&date>=startDate&&date<=endDate;
      }),
      expenses:(state.expenses || []).filter(inside),
      debts:(state.debts || []).filter(inside),
      capital:(state.capital || []).filter(inside),
      partnerMovements:(state.partnerMovements || []).filter(inside),
      trafficInvoices:(state.trafficInvoices || []).filter(inside)
    };
  }

  function undatedFinancialRecords() {
    const groups = [
      ["cars","سيارات",state.cars || []],
      ["trafficInvoices","فواتير مرورية",state.trafficInvoices || []],
      ["expenses","مصروفات",state.expenses || []],
      ["debts","ذمم",state.debts || []],
      ["capital","رأس المال",state.capital || []],
      ["partnerMovements","حركة الشركاء",state.partnerMovements || []]
    ];
    return groups.flatMap(group=>group[2].filter(item=>!/^\d{4}-\d{2}-\d{2}$/.test(recordDate(item))).map(item=>({collection:group[0],label:group[1],item})));
  }

  function renderUndatedFinancialRecords() {
    const rows=undatedFinancialRecords();
    if(!rows.length)return "";
    const detail=(collection,item)=>{
      if(collection==="cars")return [item.model,item.chassis?"شاسيه "+item.chassis:"",item.customer?"العميل "+item.customer:"",amount(item.purchasePrice)>0?"شراء "+money(item.purchasePrice):""].filter(Boolean).join(" · ");
      if(collection==="trafficInvoices")return [item.invoiceNumber?"فاتورة "+item.invoiceNumber:"",item.customer,item.description,money(item.customerAmount)].filter(Boolean).join(" · ");
      if(collection==="expenses")return [item.category,item.description,item.recipient,money(item.amount)].filter(Boolean).join(" · ");
      if(collection==="debts")return [item.partyName,item.description,item.nature,money(item.totalAmount)].filter(Boolean).join(" · ");
      if(collection==="capital")return [item.partner,item.movementType,item.description,amount(item.deposited)>0?"وارد "+money(item.deposited):"",amount(item.withdrawn)>0?"منصرف "+money(item.withdrawn):"",amount(item.profitLossAmount)>0?"ربح/خسارة "+money(item.profitLossAmount):""].filter(Boolean).join(" · ");
      return [item.partner,item.note,item.type,money(item.amount)].filter(Boolean).join(" · ");
    };
    return '<section class="panel section-gap"><div class="section-title-row"><div><h3>السجلات التي تحتاج تحديد تاريخ</h3><p class="panel-note">كل سجل ظاهر هنا هو سبب مباشر في منع التقفيل. أدخل التاريخ الصحيح من المستند الأصلي؛ لن يضع النظام تاريخًا تلقائيًا.</p></div>'+badge(rows.length+" سجل","warn")+'</div><div class="summary-list">'+rows.map(row=>'<div class="summary-line"><span><strong>'+esc(row.label)+'</strong><small class="sub-line">'+esc(detail(row.collection,row.item)||"سجل بلا تفاصيل إضافية")+'</small><small class="sub-line">رقم السجل: '+esc(row.item.id||"غير متاح")+'</small></span><button class="btn btn-outline btn-small" data-action="fix-undated-date" data-collection="'+esc(row.collection)+'" data-id="'+esc(row.item.id||"")+'">تحديد التاريخ</button></div>').join("")+'</div></section>';
  }

  function pendingRequestsForPeriod(startDate,endDate) {
    return (requests || []).filter(request =>
      request.status === "pending" &&
      String(request.expense_date || "") >= startDate &&
      String(request.expense_date || "") <= endDate
    );
  }

  function buildPeriodSnapshot(startDate,endDate,label) {
    const rows = periodRecords(startDate,endDate);
    const sold = rows.salesCars;
    const inventory = (state.cars||[]).filter(car=>{
      const acquired=recordDate(car);
      const soldDate=String(car.saleDate||car.date||"").slice(0,10);
      return acquired && acquired<=endDate && (!isSoldCar(car)||soldDate>endDate);
    });
    const sales = sold.reduce((sum,car)=>sum+amount(car.salePrice),0);
    const soldCost = sold.reduce((sum,car)=>sum+amount(car.purchasePrice)+amount(car.prepCost),0);
    const allPurchaseCost = rows.cars.reduce((sum,car)=>sum+amount(car.purchasePrice)+amount(car.prepCost),0);
    const inventoryCost = inventory.reduce((sum,car)=>sum+amount(car.purchasePrice)+amount(car.prepCost),0);
    const operatingExpenses = operatingExpenseTotal(rows.expenses);
    const profitFromPeople = rows.capital.filter(entry=>entry.profitLossType==="ربح من شخص").reduce((sum,entry)=>sum+amount(entry.profitLossAmount),0);
    const lossToPeople = rows.capital.filter(entry=>entry.profitLossType==="خسارة لشخص").reduce((sum,entry)=>sum+amount(entry.profitLossAmount),0);
    const grossProfit = sales-soldCost;
    const showroomVehicleNetProfit = showroomVehicleProfit(sold);
    const partnerProfitShare = grossProfit-showroomVehicleNetProfit;
    const periodCommissionTransactions=(financialTransactions||[]).filter(tx=>tx.transaction_date>=startDate&&tx.transaction_date<=endDate);
    const commissionNet=commissionNetForTransactions(periodCommissionTransactions);
    const financeCommissionIncome=fcIncome(startDate,endDate);
    const traderAdvanceCommissionIncome=traderAdvanceCommissionIncomeForTransactions(periodCommissionTransactions);
    const trafficInvoices=rows.trafficInvoices||[];
    const trafficRevenue=trafficInvoices.reduce((sum,item)=>sum+amount(item.customerAmount),0);
    const trafficCost=trafficInvoices.reduce((sum,item)=>sum+amount(item.actualCost),0);
    const trafficNetProfit=trafficRevenue-trafficCost;
    const trafficCollected=trafficInvoices.reduce((sum,item)=>sum+(item.collections||[]).filter(p=>p.date>=startDate&&p.date<=endDate).reduce((v,p)=>v+amount(p.amount),0),0);
    const trafficCostPaid=trafficInvoices.reduce((sum,item)=>sum+(item.costPayments||[]).filter(p=>p.date>=startDate&&p.date<=endDate).reduce((v,p)=>v+amount(p.amount),0),0);
    const trafficReceivables=trafficInvoices.reduce((sum,item)=>sum+Math.max(0,amount(item.customerAmount)-(item.collections||[]).reduce((v,p)=>v+amount(p.amount),0)),0);
    const trafficCostPayables=trafficInvoices.reduce((sum,item)=>sum+Math.max(0,amount(item.actualCost)-(item.costPayments||[]).reduce((v,p)=>v+amount(p.amount),0)),0);
    const trafficCollectedProfit=trafficInvoiceRealizedProfitForPeriod(startDate,endDate);
    const netResult = showroomVehicleNetProfit-operatingExpenses+profitFromPeople-lossToPeople+financeCommissionIncome+trafficCollectedProfit+traderAdvanceCommissionIncome;
    const totalResultIncludingBrokerage = netResult+commissionNet;
    const carReceivables = sold.reduce((sum,car)=>sum+carRemaining(car),0);
    const receivableDebts = rows.debts.filter(debt=>String(debt.nature||"").includes("لنا")).reduce((sum,debt)=>sum+debtRemaining(debt),0);
    const payableDebts = rows.debts.filter(debt=>String(debt.nature||"").includes("علينا")).reduce((sum,debt)=>sum+debtRemaining(debt),0);
    const capitalIn = rows.capital.reduce((sum,entry)=>sum+amount(entry.deposited),0);
    const capitalOut = rows.capital.reduce((sum,entry)=>sum+amount(entry.withdrawn),0);
    const carPaidToDate = sold.reduce((sum,car)=>sum+carPaid(car),0);
    const periodTransactions=periodCommissionTransactions;
    const flowSum=(list,direction)=>list.filter(tx=>tx.direction===direction).reduce((sum,tx)=>sum+amount(tx.amount),0);
    const cashIn=flowSum(periodTransactions.filter(tx=>tx.payment_method==="cash"),"inflow");
    const cashOut=flowSum(periodTransactions.filter(tx=>tx.payment_method==="cash"),"outflow");
    const bankIn=flowSum(periodTransactions.filter(tx=>tx.payment_method==="bank_transfer"),"inflow");
    const bankOut=flowSum(periodTransactions.filter(tx=>tx.payment_method==="bank_transfer"),"outflow");
    const allIn=flowSum(periodTransactions,"inflow");
    const allOut=flowSum(periodTransactions,"outflow");
    const collectionMovements=periodTransactions.filter(tx=>
      tx.category==="car_collection" || (tx.category==="reversal"&&["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type))
    );
    const purchaseMovements=periodTransactions.filter(tx=>
      tx.category==="car_purchase" || (tx.category==="reversal"&&tx.source_type==="car_purchase")
    );
    const prepMovements=periodTransactions.filter(tx=>
      tx.category==="car_prep" || (tx.category==="reversal"&&tx.source_type==="car_prep")
    );
    const netOf=(list)=>list.reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    const netPayments=(list)=>list.reduce((sum,tx)=>sum+(tx.direction==="outflow"?amount(tx.amount):-amount(tx.amount)),0);
    const cashDates=Array.from(new Set(periodTransactions.filter(tx=>tx.payment_method==="cash").map(tx=>tx.transaction_date)));
    const reconciledDates=new Set((cashReconciliations||[]).filter(item=>item.reconciliation_date>=startDate&&item.reconciliation_date<=endDate).map(item=>item.reconciliation_date));
    const unreconciledCashDates=cashDates.filter(date=>!reconciledDates.has(date)).sort();
    const reconciliations=(cashReconciliations||[]).filter(item=>item.reconciliation_date>=startDate&&item.reconciliation_date<=endDate);
    const cashDifferenceTotal=reconciliations.reduce((sum,item)=>sum+amount(item.cash_difference),0);
    return {
      label,startDate,endDate,
      profitBreakdownVersion:6,
      calculatedAt:new Date().toISOString(),
      counts:{
        cars:rows.cars.length,soldCars:sold.length,inventoryCars:inventory.length,
        expenses:rows.expenses.length,debts:rows.debts.length,capitalEntries:rows.capital.length,
        partnerMovements:rows.partnerMovements.length,transactions:periodTransactions.length,
        legacyMovements:periodTransactions.filter(tx=>tx.is_legacy).length,
        cashReconciliations:reconciliations.length,unreconciledCashDays:unreconciledCashDates.length
      },
      sales,soldCost,allPurchaseCost,inventoryCost,
      grossProfit,showroomVehicleNetProfit,partnerProfitShare,operatingExpenses,profitFromPeople,lossToPeople,financeCommissionIncome,traderAdvanceCommissionIncome,trafficRevenue,trafficCost,trafficNetProfit,trafficCollected,trafficCollectedProfit,trafficCostPaid,trafficReceivables,trafficCostPayables,commissionNet,netResult,totalResultIncludingBrokerage,
      carReceivables,receivableDebts,payableDebts,totalReceivables:carReceivables+receivableDebts,
      carPaidToDate,capitalIn,capitalOut,capitalNet:capitalIn-capitalOut+profitFromPeople-lossToPeople,
      cashIn,cashOut,cashNet:cashIn-cashOut,bankIn,bankOut,bankNet:bankIn-bankOut,
      totalIn:allIn,totalOut:allOut,totalCashNet:allIn-allOut,
      carCollectionsInPeriod:netOf(collectionMovements),
      carPurchasePaymentsInPeriod:netPayments(purchaseMovements),
      carPrepPaymentsInPeriod:netPayments(prepMovements),
      cashDifferenceTotal,unreconciledCashDates,
      partnerBalances:(partnerBalances()||[]).map(item=>({
        partner:item.partner,contributed:item.contributed,withdrawn:item.withdrawn,balance:item.balance
      })),
      sourceIds:{
        cars:rows.cars.map(item=>String(item.id)),
        salesCars:sold.map(item=>String(item.id)),
        expenses:rows.expenses.map(item=>String(item.id)),
        debts:rows.debts.map(item=>String(item.id)),
        capital:rows.capital.map(item=>String(item.id)),
        partnerMovements:rows.partnerMovements.map(item=>String(item.id)),
        trafficInvoices:trafficInvoices.map(item=>String(item.id)),
        financialTransactions:periodTransactions.map(item=>String(item.id))
      }
    };
  }

  function monthDateRange(key) {
    const parts = String(key || "").split("-");
    const year = Number(parts[0]), month = Number(parts[1]);
    if (!year || month<1 || month>12) return null;
    const lastDay = new Date(year,month,0).getDate();
    return {start:year+"-"+String(month).padStart(2,"0")+"-01",end:year+"-"+String(month).padStart(2,"0")+"-"+String(lastDay).padStart(2,"0")};
  }

  function monthLabel(key) {
    const parts = String(key || "").split("-");
    const names = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    return (names[Number(parts[1])-1] || "شهر") + " " + (parts[0] || "");
  }

  function activityMonthsForYear(year) {
    const keys = new Set();
    const groups = [state.expenses || [],state.debts || [],state.capital || [],state.partnerMovements || [],state.trafficInvoices || []];
    groups.forEach(group=>group.forEach(item=>{
      const key = monthKey(recordDate(item));
      if (key && key.slice(0,4)===String(year)) keys.add(key);
    }));
    (state.cars||[]).forEach(car=>{
      [recordDate(car),String(car.saleDate||"").slice(0,10)].forEach(date=>{
        const key=monthKey(date);
        if(key&&key.slice(0,4)===String(year))keys.add(key);
      });
    });
    return Array.from(keys).sort();
  }

  function closingReadiness(startDate,endDate) {
    const missingDates = undatedFinancialRecords().length;
    const pending = pendingRequestsForPeriod(startDate,endDate);
    const blockers = [];
    if (missingDates) blockers.push("يوجد "+missingDates+" سجل مالي بلا تاريخ؛ حدّد تاريخه قبل التقفيل حتى لا يُستبعد من الفترة.");
    if (pending.length) blockers.push("يوجد "+pending.length+" طلب مصروف موظف معلق داخل الفترة؛ اعتمده أو ارفضه قبل التقفيل.");
    return {blockers,missingDates,pending};
  }

  function auditClosing(action,period,key,reason,snapshot) {
    state.closings = Object.assign({annual:{},months:{},halves:{},snapshots:[],audit:[]},state.closings || {});
    if (!Array.isArray(state.closings.audit)) state.closings.audit = [];
    state.closings.audit.unshift({
      id:makeId(),action,period,key,reason:reason || "",
      user:session && session.user ? (session.user.email || session.user.id) : "admin",
      at:new Date().toISOString(),
      snapshot:snapshot || null
    });
    state.closings.audit = state.closings.audit.slice(0,200);
  }

  function renderClosingAuditLog(period,key) {
    const rows=(state.closings.audit || []).filter(entry=>entry.period===period && (!key || entry.key===key)).slice(0,8);
    if(!rows.length) return "";
    return '<section class="panel section-gap"><h3>سجل مراجعة التقفيل</h3><p class="panel-note">آخر عمليات الإغلاق وإعادة الفتح مع اسم المسؤول والسبب.</p><div class="summary-list">'+rows.map(entry=>{
      const label=entry.action==="close"?"تقفيل":(entry.action==="reopen"?"إعادة فتح":"تعديل");
      return '<div class="summary-line"><span>'+label+' · '+esc(entry.user||"غير محدد")+'<small class="sub-line">'+esc(entry.reason||"بدون سبب — عملية تقفيل")+'</small></span><strong>'+esc(entry.at||"")+'</strong></div>';
    }).join("")+'</div></section>';
  }

  function snapshotShowroomNetResult(snapshot) {
    if (!snapshot) return 0;
    return Number(snapshot.profitBreakdownVersion)>=2 ? amount(snapshot.netResult) : amount(snapshot.netResult)-amount(snapshot.commissionNet);
  }

  function snapshotTotalResultIncludingBrokerage(snapshot) {
    return snapshotShowroomNetResult(snapshot)+amount(snapshot&&snapshot.commissionNet);
  }

  function renderClosingSnapshot(snapshot) {
    if (!snapshot) return '<div class="empty-state">هذا تقفيل قديم لا يحتوي على لقطة رقمية ثابتة؛ لا يمكن عرض سجلاته الحالية على أنها أرقام تاريخية معتمدة.</div>';
    const lines = [
      ["إيرادات بيع السيارات",snapshot.sales,"positive","مجموع أسعار السيارات التي تم بيعها فعليًا خلال الفترة بحسب تاريخ البيع."],
      ["إيرادات الفواتير المرورية",snapshot.trafficRevenue||0,"positive","المبالغ المستحقة على العملاء عن الفواتير الصادرة والمنفذة خلال الفترة."],
      ["تكلفة الفواتير المرورية",snapshot.trafficCost||0,"negative","التكلفة الفعلية للفواتير المرورية المسجلة خلال الفترة سواء سُددت أم بقيت مستحقة."],
      ["إجمالي ربح الفواتير المرورية",snapshot.trafficNetProfit||0,(snapshot.trafficNetProfit||0)>=0?"positive":"negative","هامش الربح على كامل الفواتير، ويشمل الجزء غير المحصل."],
      ["ربح الفواتير المرورية المحصل",snapshot.trafficCollectedProfit||0,(snapshot.trafficCollectedProfit||0)>=0?"positive":"negative","الربح الذي تحقق تحصيله فعليًا بعد استرداد التكلفة."],
      ["عمولات سلف التجار المحصلة",snapshot.traderAdvanceCommissionIncome||0,"positive","صافي عمولات السلف الواردة في دفتر الحركة بعد عكس القيود إن وجد."],
      ["تكلفة السيارات المباعة",snapshot.soldCost,"","الشراء والتجهيز للسيارات المباعة في الفترة."],
      ["المخزون غير المباع",snapshot.inventoryCost,"","قيمة الشراء والتجهيز للسيارات التي لم تُسجل كمباعة."],
      ["مجمل ربح أو خسارة السيارات قبل حصة الشركاء",snapshot.grossProfit,snapshot.grossProfit>=0?"positive":"negative","الإيرادات ناقص تكلفة السيارات المباعة."],
      ["حصة الشركاء من أرباح السيارات",snapshot.partnerProfitShare||0,"","تُخصم من مجمل الربح للوصول إلى ربح المعرض."],
      ["ربح المعرض من السيارات بعد حصة الشركاء",snapshot.showroomVehicleNetProfit||0,(snapshot.showroomVehicleNetProfit||0)>=0?"positive":"negative","ربح السيارات الذي يخص المعرض قبل مصروفات التشغيل."],
      ["مصروفات التشغيل",snapshot.operatingExpenses,"negative","مجموع المصروفات المسجلة في الفترة."],
      ["أرباح من أشخاص",snapshot.profitFromPeople,"positive","الأرباح الإضافية المسجلة في حركة رأس المال."],
      ["خسائر لأشخاص",snapshot.lossToPeople,"negative","الخسائر الإضافية المسجلة في حركة رأس المال."],
      ["صافي عمولات الوساطة",snapshot.commissionNet,amount(snapshot.commissionNet)>=0?"positive":"negative","العمولات الواردة ناقص العمولات المنصرفة بعد قيود العكس."],
      ["تحصيلات العملاء المؤرخة في الفترة",snapshot.carCollectionsInPeriod,"positive","مجموع قيود التحصيل الفعلية المؤرخة داخل الفترة، بعد تسويات العكس."],
      ["مدفوعات شراء السيارات في الفترة",snapshot.carPurchasePaymentsInPeriod,"negative","المدفوعات المسجلة في دفتر الحركة لشراء السيارات."],
      ["مدفوعات تجهيز السيارات في الفترة",snapshot.carPrepPaymentsInPeriod,"negative","المدفوعات المسجلة في دفتر الحركة لتجهيز السيارات."],
      ["صافي الحركة النقدية في الفترة",snapshot.cashNet,snapshot.cashNet>=0?"positive":"negative","الوارد النقدي ناقص المنصرف النقدي خلال الفترة."],
      ["صافي الحركة البنكية في الفترة",snapshot.bankNet,snapshot.bankNet>=0?"positive":"negative","التحويلات البنكية الواردة ناقص التحويلات البنكية المنصرفة."],
      ["إجمالي صافي حركة الدفتر",snapshot.totalCashNet,snapshot.totalCashNet>=0?"positive":"negative","كل الوارد ناقص كل المنصرف من دفتر الحركة."],
      ["صافي أرباح المعرض",snapshotShowroomNetResult(snapshot),snapshotShowroomNetResult(snapshot)>=0?"positive":"negative","مجمل ربح السيارات ناقص مصروفات التشغيل، مضافًا إليه أرباح الأشخاص ومطروحًا منه خسائرهم، دون عمولات الوساطة."],
      ["إجمالي النتيجة مع عمولات الوساطة",snapshotTotalResultIncludingBrokerage(snapshot),snapshotTotalResultIncludingBrokerage(snapshot)>=0?"positive":"negative","صافي أرباح المعرض مضافًا إليه صافي عمولات الوساطة كبند مستقل."]
    ];
    const partnerHtml = snapshot.partnerBalances && snapshot.partnerBalances.length
      ? '<section class="partner-snapshot"><h4>أرصدة الشركاء وقت التقفيل</h4><div class="summary-list">'+snapshot.partnerBalances.map(item=>'<div class="summary-line"><span>'+esc(item.partner)+' · مساهمات '+money(item.contributed)+' · مسحوبات '+money(item.withdrawn)+'</span><strong class="'+(item.balance>=0?"positive":"negative")+'">'+money(item.balance)+'</strong></div>').join("")+'</div></section>'
      : '<p class="panel-note section-gap">لا توجد أرصدة شركاء مسجلة في اللقطة.</p>';
    return '<div class="closing-lines">'+lines.map(line=>
      '<div class="closing-result-line"><div><strong>'+esc(line[0])+'</strong><small>'+esc(line[3])+'</small></div><b class="'+line[2]+'">'+money(line[1])+'</b></div>'
    ).join("")+'</div>'+
    '<div class="closing-secondary-grid">'+
      '<div><span>المتبقي على سيارات الفترة وقت التقفيل</span><b>'+money(snapshot.carReceivables)+'</b></div>'+
      '<div><span>الذمم المستحقة لنا</span><b>'+money(snapshot.receivableDebts)+'</b></div>'+
      '<div><span>الذمم المستحقة علينا</span><b>'+money(snapshot.payableDebts)+'</b></div>'+
      '<div><span>المبالغ المسددة على سيارات الفترة حتى وقت التقفيل (تراكمي)</span><b>'+money(snapshot.carPaidToDate)+'</b></div>'+
      '<div><span>إيداعات رأس المال في الفترة</span><b class="positive">'+money(snapshot.capitalIn)+'</b></div>'+
      '<div><span>مسحوبات رأس المال في الفترة</span><b class="negative">'+money(snapshot.capitalOut)+'</b></div>'+
      '<div><span>صافي حركة رأس المال بعد الأرباح والخسائر</span><b class="'+(snapshot.capitalNet>=0?"positive":"negative")+'">'+money(snapshot.capitalNet)+'</b></div>'+
      '<div><span>عدد السيارات / المباعة / المخزون</span><b>'+snapshot.counts.cars+' / '+snapshot.counts.soldCars+' / '+snapshot.counts.inventoryCars+'</b></div>'+
      '<div><span>عدد قيود المصروفات والذمم ورأس المال</span><b>'+snapshot.counts.expenses+' / '+snapshot.counts.debts+' / '+snapshot.counts.capitalEntries+'</b></div>'+
      '<div><span>عدد حركات الدفتر المالي</span><b>'+snapshot.counts.transactions+'</b></div>'+
      '<div><span>أيام لها حركات نقدية دون مطابقة</span><b class="'+(snapshot.counts.unreconciledCashDays?"negative":"positive")+'">'+snapshot.counts.unreconciledCashDays+'</b></div>'+
      '<div><span>إجمالي فروق جرد الخزينة المسجلة</span><b class="'+(Math.abs(snapshot.cashDifferenceTotal)<0.005?"positive":"negative")+'">'+money(snapshot.cashDifferenceTotal)+'</b></div>'+
    '</div>'+partnerHtml+
    (snapshot.counts.legacyMovements?'<div class="closing-alert section-gap">تتضمن هذه الفترة '+snapshot.counts.legacyMovements+' حركة مرحّلة من النظام السابق؛ لم تتوفر تواريخ كل دفعة أو طرق الدفع الأصلية، لذلك لا يمكن إعادة بناء تفاصيلها اليومية.</div>':"")+
    (snapshot.unreconciledCashDates&&snapshot.unreconciledCashDates.length?'<div class="closing-alert section-gap">توجد أيام حركة نقدية دون مطابقة خزينة: '+snapshot.unreconciledCashDates.map(esc).join("، ")+'</div>':"")+
    '<p class="panel-note section-gap">المبالغ المسددة على السيارات وقت التقفيل رصيد تراكمي. أما التحصيلات والمدفوعات الجديدة فتظهر منفصلة بحسب تاريخ كل حركة من دفتر الحركة.</p>';
  }

  async function closeMonthlyPeriod() {
    if (saving) return;
    const key = closeYear+"-"+String(closeMonth).padStart(2,"0");
    const bounds = monthDateRange(key);
    if (!bounds) return;
    if (key >= today().slice(0,7)) {
      toast("لا يمكن تقفيل الشهر الحالي أو شهر مستقبلي قبل انتهاء الفترة.", "error");
      return;
    }
    if (state.closings.annual[key.slice(0,4)]) {
      toast("السنة مقفلة بالفعل؛ أعد فتح السنة أولاً قبل إجراء أي تغيير على شهرها.", "error");
      return;
    }
    if (state.closings.months[key]) {
      toast("هذا الشهر مقفل بالفعل.", "error");
      return;
    }
    const readiness = closingReadiness(bounds.start,bounds.end);
    if (readiness.blockers.length) {
      toast(readiness.blockers.join(" "), "error");
      return;
    }
    const snapshot = buildPeriodSnapshot(bounds.start,bounds.end,monthLabel(key));
    if (!confirm("سيتم حفظ لقطة نهائية لشهر "+monthLabel(key)+" ومنع إضافة أو تعديل أو حذف قيود هذا الشهر. هل تريد إتمام التقفيل؟")) return;
    const previous = clone(state);
    state.closings.months[key] = {
      locked:true,period:"month",key,closedAt:new Date().toISOString(),
      closedBy:session.user.email || session.user.id,snapshot
    };
    auditClosing("close","month",key,"",snapshot);
    const saved = await saveState(true);
    if (!saved) { state=previous;render();toast("تعذر حفظ التقفيل في قاعدة البيانات.","error");return; }
    await writeAuditEvent({event_type:"close",entity_type:"month_closing",entity_id:key,description:"تقفيل "+monthLabel(key),after_data:snapshot});
    render();
    toast("تم تقفيل "+monthLabel(key)+" وحفظ اللقطة المالية.", "success");
  }

  async function reopenMonthlyPeriod() {
    if (saving) return;
    const key = closeYear+"-"+String(closeMonth).padStart(2,"0");
    const closure = state.closings.months[key];
    if (!closure) return;
    if (state.closings.annual[key.slice(0,4)]) {
      toast("أعد فتح التقفيل السنوي أولاً.", "error");
      return;
    }
    const reason = prompt("اكتب سبب إعادة فتح "+monthLabel(key)+":");
    if (reason === null) return;
    if (String(reason).trim().length < 4) {
      toast("يجب كتابة سبب واضح لإعادة الفتح (4 أحرف على الأقل).", "error");
      return;
    }
    if (!confirm("سيتم إعادة فتح الشهر والسماح بتعديل سجلاته. هل أنت متأكد؟")) return;
    const previous = clone(state);
    auditClosing("reopen","month",key,String(reason).trim(),closure.snapshot || null);
    delete state.closings.months[key];
    const saved = await saveState(true);
    if (!saved) { state=previous;render();toast("تعذر حفظ إعادة الفتح.","error");return; }
    await writeAuditEvent({event_type:"reopen",entity_type:"month_closing",entity_id:key,description:"إعادة فتح "+monthLabel(key)+": "+String(reason).trim(),before_data:closure});
    render();
    toast("تمت إعادة فتح الشهر وتسجيل السبب في سجل المراجعة.", "success");
  }

  async function closeAnnualPeriod() {
    if (saving) return;
    const year = String(closeAnnualYear);
    if (Number(year) >= new Date().getFullYear()) {
      toast("لا يمكن تقفيل السنة الحالية قبل انتهائها.", "error");
      return;
    }
    if (state.closings.annual[year]) {
      toast("هذه السنة مقفلة بالفعل.", "error");
      return;
    }
    const months = activityMonthsForYear(year);
    const unclosed = months.filter(key=>!state.closings.months[key]);
    if (unclosed.length) {
      toast("يجب تقفيل الأشهر ذات الحركات أولاً: "+unclosed.map(monthLabel).join("، "), "error");
      return;
    }
    const start = year+"-01-01", end = year+"-12-31";
    const readiness = closingReadiness(start,end);
    if (readiness.blockers.length) {
      toast(readiness.blockers.join(" "), "error");
      return;
    }
    const snapshot = buildPeriodSnapshot(start,end,"السنة "+year);
    snapshot.monthsIncluded = months.slice();
    if (!confirm("سيتم حفظ التقفيل السنوي لعام "+year+" وقفل كل سجلات السنة. هل تريد الاستمرار؟")) return;
    const previous = clone(state);
    state.closings.annual[year] = {
      locked:true,period:"year",key:year,closedAt:new Date().toISOString(),
      closedBy:session.user.email || session.user.id,snapshot,monthsIncluded:months
    };
    auditClosing("close","year",year,"",snapshot);
    const saved = await saveState(true);
    if (!saved) { state=previous;render();toast("تعذر حفظ التقفيل السنوي.","error");return; }
    await writeAuditEvent({event_type:"close",entity_type:"year_closing",entity_id:year,description:"تقفيل السنة "+year,after_data:snapshot});
    render();
    toast("تم تقفيل سنة "+year+" وحفظ اللقطة المالية.", "success");
  }

  async function reopenAnnualPeriod() {
    if (saving) return;
    const year = String(closeAnnualYear);
    const closure = state.closings.annual[year];
    if (!closure) return;
    const reason = prompt("اكتب سبب إعادة فتح سنة "+year+":");
    if (reason === null) return;
    if (String(reason).trim().length < 4) {
      toast("يجب كتابة سبب واضح لإعادة الفتح (4 أحرف على الأقل).", "error");
      return;
    }
    if (!confirm("سيتم إعادة فتح السنة. الأشهر المقفلة ستظل مقفلة حتى تعيد فتح كل شهر على حدة. هل أنت متأكد؟")) return;
    const previous = clone(state);
    auditClosing("reopen","year",year,String(reason).trim(),closure.snapshot || null);
    delete state.closings.annual[year];
    const saved = await saveState(true);
    if (!saved) { state=previous;render();toast("تعذر حفظ إعادة فتح السنة.","error");return; }
    await writeAuditEvent({event_type:"reopen",entity_type:"year_closing",entity_id:year,description:"إعادة فتح السنة "+year+": "+String(reason).trim(),before_data:closure});
    render();
    toast("تمت إعادة فتح السنة. افتح الأشهر المطلوبة منفردة عند الحاجة.", "success");
  }

  function renderMonthlyClosingDetails(startDate,endDate) {
    const inPeriod = value => {
      const date=String(value||"").slice(0,10);
      return /^\d{4}-\d{2}-\d{2}$/.test(date) && date>=startDate && date<=endDate;
    };
    const table = (title,headers,rows,emptyText) => {
      const head='<thead><tr>'+headers.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead>';
      const body=rows.length?'<tbody>'+rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody>':'<tbody><tr><td colspan="'+headers.length+'" class="panel-note">'+esc(emptyText||"لا توجد سجلات في الفترة المحددة.")+'</td></tr></tbody>';
      return '<section class="closing-detail-block"><h4>'+esc(title)+'</h4><div class="table-wrap"><table class="data-table">'+head+body+'</table></div></section>';
    };
    const purchases=(state.cars||[]).filter(car=>inPeriod(recordDate(car)));
    const purchaseRows=purchases.map(car=>{
      const paid=Math.max(0,amount(car.purchasePrice)-carPurchaseRemaining(car));
      return [esc(car.model||"سيارة"),esc(recordDate(car)),money(car.purchasePrice),money(paid),money(carPurchaseRemaining(car))];
    });
    const sales=(state.cars||[]).filter(car=>isSoldCar(car)&&inPeriod(car.saleDate||car.date));
    const salesRows=sales.map(car=>{
      const cost=amount(car.purchasePrice)+amount(car.prepCost);
      const profit=amount(car.salePrice)-cost;
      const collected=carPaid(car);
      return [esc(car.model||"سيارة"),esc(String(car.saleDate||car.date||"").slice(0,10)),money(car.salePrice),money(cost),money(profit),money(collected),money(carRemaining(car))];
    });
    const expenses=(state.expenses||[]).filter(x=>inPeriod(x.date));
    const expenseRows=expenses.map(x=>[esc(x.category||"غير محدد"),esc(x.description||""),esc(x.recipient||"—"),esc(String(x.date||"").slice(0,10)),money(x.amount)]);
    const reversed=new Set(financialTransactions.filter(x=>x.reversal_of).map(x=>String(x.reversal_of)));
    const activeTx=financialTransactions.filter(x=>!x.reversal_of&&!reversed.has(String(x.id))&&inPeriod(x.transaction_date));
    const rentalTx=activeTx.filter(x=>["rental_income","rental_owner_payout","rental_expense"].includes(String(x.source_type||"")));
    const rentalRows=rentalTx.map(x=>[
      esc(String(x.transaction_date||"").slice(0,10)),
      esc(x.source_type==="rental_income"?"تحصيل إيجار":(x.source_type==="rental_owner_payout"?"صرف مستحق المالك":"مصروف تأجير")),
      esc((state.rentalCars||[]).find(car=>String(car.id)===String(x.car_id||""))?.model||x.description||"—"),
      x.direction==="inflow"?"وارد":"منصرف",
      money(x.amount)
    ]);
    const settlements=(state.rentalProfitSettlements||[]).filter(x=>inPeriod(x.date));
    const settlementRows=settlements.map(x=>[
      esc(String(x.date||"").slice(0,10)),
      esc((state.rentalCars||[]).find(car=>String(car.id)===String(x.carId))?.model||"سيارة تأجير"),
      esc(x.notes||x.description||"تسوية أرباح إيجار"),
      money(x.amount)
    ]);
    const traffic=(state.trafficInvoices||[]).filter(x=>inPeriod(recordDate(x)));
    const trafficRows=traffic.map(x=>{
      const collected=(x.collections||[]).reduce((s,p)=>s+amount(p.amount),0);
      return [esc(x.customerName||x.customer||"—"),esc(recordDate(x)),money(x.customerAmount),money(x.actualCost),money(collected),money(Math.max(0,amount(x.customerAmount)-collected))];
    });
    const debts=(state.debts||[]).filter(x=>inPeriod(x.dueDate||x.date));
    const debtRows=debts.map(x=>[esc(x.personName||x.name||x.customer||x.creditor||"—"),esc(x.nature||x.type||"ذمة"),esc(String(x.dueDate||x.date||"").slice(0,10)),money(x.totalAmount),money(x.paidAmount),money(debtRemaining(x))]);
    const finance=(state.financeCommissions||[]).filter(x=>inPeriod(x.disbursedDate));
    const financeRows=finance.map(x=>[esc(x.provider||"—"),esc(x.customer||x.clientName||"—"),esc(x.disbursedDate||""),esc(x.status||"—"),money(x.commissionAmount),money(fcPaid(x)),money(fcLeft(x))]);
    const cashRows=activeTx.map(x=>[
      esc(String(x.transaction_date||"").slice(0,10)),
      esc(transactionCategoryLabel(x.category,x.source_type,x.direction)),
      esc(x.person_name||x.description||"—"),
      x.direction==="inflow"?"وارد":"منصرف",
      money(x.amount)
    ]);
    const reconciliations=cashReconciliations.filter(x=>inPeriod(x.reconciliation_date));
    const reconciliationRows=reconciliations.map(x=>[
      esc(x.reconciliation_date||""),
      money(x.expected_cash),
      money(x.counted_cash),
      money(amount(x.counted_cash)-amount(x.expected_cash)),
      esc(x.notes||"—")
    ]);
    return '<section class="panel section-gap closing-detail-review"><div class="section-title-row"><div><h3>التفاصيل التفصيلية لسجلات الفترة</h3><p class="panel-note">عرض مباشر للسجلات الحالية للقراءة فقط؛ لا ينشئ قيودًا ولا يغيّر الأرصدة أو لقطة التقفيل.</p></div><span class="badge badge-warn">مراجعة فقط</span></div>'+
      table("مشتريات السيارات داخل الفترة",["السيارة","التاريخ","سعر الشراء","مدفوع حتى الآن","المتبقي الحالي"],purchaseRows)+
      table("مبيعات السيارات داخل الفترة",["السيارة","تاريخ البيع","سعر البيع","التكلفة","ربح/خسارة السيارة","المحصل","المتبقي"],salesRows)+
      table("مصروفات المعرض المسجلة",["البند","البيان","المستلم","التاريخ","المبلغ"],expenseRows)+
      table("حركة التأجير داخل الفترة",["التاريخ","نوع الحركة","السيارة/البيان","الاتجاه","المبلغ"],rentalRows)+
      table("تسويات أرباح الإيجار المسجلة",["التاريخ","السيارة","البيان","المبلغ"],settlementRows)+
      table("الفواتير المرورية",["العميل","التاريخ","المستحق","التكلفة","المحصل","المتبقي"],trafficRows)+
      table("الذمم المسجلة في الفترة",["الطرف","النوع","التاريخ","الإجمالي","المدفوع المسجل","المتبقي الحالي"],debtRows)+
      table("عمولات التمويل",["الجهة","العميل","تاريخ الصرف","الحالة","العمولة","المحصل","المتبقي"],financeRows)+
      table("دفتر الحركة النقدية والبنكية",["التاريخ","نوع الحركة","البيان","الاتجاه","المبلغ"],cashRows)+
      table("مطابقات الخزينة اليومية",["التاريخ","الرصيد المتوقع","الرصيد الفعلي","الفرق","ملاحظات"],reconciliationRows,"لا توجد مطابقات مسجلة لهذه الفترة؛ هذا لا يثبت وجود عجز نقدي.")+
      '<p class="panel-note">تنبيه محاسبي: أعمدة «المتبقي الحالي» و«المدفوع حتى الآن» تعكس الحالة الحالية للسجل عند فتح الشاشة، وليست بالضرورة لقطة تاريخية كما كانت في يوم التقفيل. لا تعتمدها كأرصدة تاريخية دون مطابقة.</p></section>';
  }

  function renderMonthlyClosing() {
    const key = closeYear+"-"+String(closeMonth).padStart(2,"0");
    const bounds = monthDateRange(key);
    const closure = state.closings.months[key];
    const locked = Boolean(closure);
    const hasSavedSnapshot = Boolean(locked && closure && closure.snapshot);
    const snapshot = hasSavedSnapshot ? closure.snapshot : buildPeriodSnapshot(bounds.start,bounds.end,monthLabel(key));
    const readiness = closingReadiness(bounds.start,bounds.end);
    const canClose = !locked && key < today().slice(0,7) && !state.closings.annual[closeYear] && readiness.blockers.length===0;
    const years = new Set([String(new Date().getFullYear())]);
    (state.cars||[]).concat(state.expenses||[],state.debts||[],state.capital||[]).forEach(item=>{
      const date=recordDate(item);if(/^\d{4}/.test(date))years.add(date.slice(0,4));
    });
    const yearOptions=Array.from(years).sort((a,b)=>b.localeCompare(a)).map(year=>'<option value="'+year+'"'+(year===closeYear?" selected":"")+'>'+year+'</option>').join("");
    const monthNames=["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const monthOptions=monthNames.map((name,index)=>'<option value="'+(index+1)+'"'+(index+1===closeMonth?" selected":"")+'>'+name+'</option>').join("");
    const blockers=readiness.blockers.length ? '<div class="closing-alert"><strong>ملاحظات تمنع التقفيل</strong><ul>'+readiness.blockers.map(item=>'<li>'+esc(item)+'</li>').join("")+'</ul></div>' :
      '<div class="closing-ok">لا توجد طلبات موظفين معلقة أو سجلات مالية بلا تاريخ ضمن فحص الجاهزية.</div>';
    const undatedRecordsPanel=readiness.missingDates?renderUndatedFinancialRecords():"";
    const action=locked
      ? (state.closings.annual[closeYear] ? '<span class="panel-note">السنة مقفلة؛ يجب إعادة فتح السنة أولاً.</span>' : '<button class="btn btn-outline" data-action="reopen-month">إعادة فتح الشهر بسبب موثّق</button>')
      : '<button class="btn btn-primary" data-action="close-month"'+(canClose?"":" disabled")+'>مراجعة وتقفيل الشهر</button>';
    return heading("التقفيل الشهري","مراجعة نتائج الشهر وحفظ لقطة مالية ثابتة قبل منع تعديل سجلاته.",'<button class="btn btn-outline btn-small" data-action="print">طباعة الكشف</button>')+
      '<section class="panel closing-period-picker"><div><strong>اختر الفترة</strong><p class="panel-note">يُقفل الشهر بعد انتهائه فقط، ويمكن مراجعة أي شهر سابق.</p></div><div class="closing-selects"><label>الشهر<select id="closeMonthSelect" class="search-input">'+monthOptions+'</select></label><label>السنة<select id="closeYearSelect" class="search-input">'+yearOptions+'</select></label></div></section>'+
      '<div class="closing-status-panel"><div><span class="eyebrow">حالة الفترة</span><h3>'+esc(monthLabel(key))+'</h3><p>'+(locked?"تم التقفيل في "+esc(closure.closedAt||"سابقاً"):"الفترة مفتوحة للمراجعة")+'</p></div>'+badge(locked?"مقفل":(key>=today().slice(0,7)?"لم ينته الشهر":"مفتوح"),locked?"ok":"warn")+'</div>'+
      '<div class="kpi-grid">'+
      kpi("إيرادات البيع",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.sales),snapshot.counts.soldCars+" سيارة مباعة","blue")+
      kpi("مجمل الربح",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.grossProfit),"بعد تكلفة السيارات المباعة",snapshot.grossProfit>=0?"green":"red")+
      kpi("مصروفات التشغيل",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.operatingExpenses),"مصروفات الفترة","red")+
      kpi("صافي أرباح المعرض",locked&&!hasSavedSnapshot?"غير متاح":money(snapshotShowroomNetResult(snapshot)),"دون عمولات الوساطة",snapshotShowroomNetResult(snapshot)>=0?"green":"red")+
      kpi("صافي عمولات الوساطة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.commissionNet),"بند مستقل",amount(snapshot.commissionNet)>=0?"green":"red")+
      kpi("الإجمالي مع الوساطة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshotTotalResultIncludingBrokerage(snapshot)),"المعرض + صافي الوساطة",snapshotTotalResultIncludingBrokerage(snapshot)>=0?"green":"red")+
      kpi("المتبقي المستحق",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.totalReceivables),"سيارات وذمم الفترة","gold")+
      '</div>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>كشف المراجعة المالية</h3><p class="panel-note">راجع كل المبالغ قبل اعتماد الإغلاق.</p></div>'+badge(locked?(hasSavedSnapshot?"لقطة ثابتة":"تقفيل قديم بلا لقطة"):"معاينة قبل التقفيل",locked?"ok":"gold")+'</div>'+renderClosingSnapshot(locked&&!hasSavedSnapshot?null:snapshot)+'</section>'+
      renderMonthlyClosingDetails(bounds.start,bounds.end)+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>قائمة التحقق قبل الإقفال</h3><p class="panel-note">تُفحص الطلبات والسجلات التي لا تحمل تاريخًا.</p></div>'+action+'</div>'+blockers+'</section>'+undatedRecordsPanel+
      (locked?'<section class="panel section-gap"><h3>بيانات التقفيل</h3><div class="summary-list"><div class="summary-line"><span>نفّذ التقفيل</span><strong>'+esc(closure.closedBy||"غير مسجل")+'</strong></div><div class="summary-line"><span>وقت التقفيل</span><strong>'+esc(closure.closedAt||"غير متاح")+'</strong></div></div></section>':'')+
      renderClosingAuditLog("month",key);
  }

  function renderYearlyClosing() {
    const year=String(closeAnnualYear);
    const closure=state.closings.annual[year];
    const locked=Boolean(closure);
    const start=year+"-01-01",end=year+"-12-31";
    const months=activityMonthsForYear(year);
    const unclosed=months.filter(key=>!state.closings.months[key]);
    const readiness=closingReadiness(start,end);
    const hasSavedSnapshot=Boolean(locked && closure && closure.snapshot);
    const snapshot=hasSavedSnapshot?closure.snapshot:buildPeriodSnapshot(start,end,"السنة "+year);
    const notEnded=Number(year)>=new Date().getFullYear();
    const blockers=readiness.blockers.slice();
    if(unclosed.length) blockers.unshift("الأشهر التي تحتوي على حركات ولم تُقفل: "+unclosed.map(monthLabel).join("، "));
    if(notEnded) blockers.unshift("يجب انتهاء السنة أولاً قبل اعتماد التقفيل السنوي.");
    const canClose=!locked&&!notEnded&&!unclosed.length&&!readiness.blockers.length;
    const years=new Set([String(new Date().getFullYear()-1),String(new Date().getFullYear())]);
    (state.cars||[]).concat(state.expenses||[],state.debts||[],state.capital||[]).forEach(item=>{
      const date=recordDate(item);if(/^\d{4}/.test(date))years.add(date.slice(0,4));
    });
    const yearOptions=Array.from(years).sort((a,b)=>b.localeCompare(a)).map(y=>'<option value="'+y+'"'+(y===year?" selected":"")+'>'+y+'</option>').join("");
    const monthlyRows=months.length?months.map(key=>'<div class="summary-line"><span>'+esc(monthLabel(key))+'</span>'+badge(state.closings.months[key]?"مقفل":"مفتوح",state.closings.months[key]?"ok":"warn")+'</div>').join(""):empty("لا توجد حركات مالية مؤرخة في هذه السنة.");
    const action=locked
      ? '<button class="btn btn-outline" data-action="reopen-year">إعادة فتح السنة بسبب موثّق</button>'
      : '<button class="btn btn-primary" data-action="close-year"'+(canClose?"":" disabled")+'>اعتماد التقفيل السنوي</button>';
    const previous=state.closings.annual[String(Number(year)-1)];
     const previousText=previous&&previous.snapshot?'<section class="panel section-gap"><h3>مقارنة مع السنة السابقة</h3><div class="summary-list"><div class="summary-line"><span>صافي أرباح المعرض '+(Number(year)-1)+'</span><strong>'+money(snapshotShowroomNetResult(previous.snapshot))+'</strong></div><div class="summary-line"><span>صافي أرباح المعرض '+year+'</span><strong class="'+(snapshotShowroomNetResult(snapshot)>=0?"positive":"negative")+'">'+money(snapshotShowroomNetResult(snapshot))+'</strong></div><div class="summary-line"><span>التغير بين السنتين</span><strong class="'+(snapshotShowroomNetResult(snapshot)-snapshotShowroomNetResult(previous.snapshot)>=0?"positive":"negative")+'">'+money(snapshotShowroomNetResult(snapshot)-snapshotShowroomNetResult(previous.snapshot))+'</strong></div></div></section>':"";
    return heading("التقفيل السنوي","تجميع نتائج السنة من الأشهر المقفلة، ومراجعة صافي الربح والذمم ورأس المال.",'<button class="btn btn-outline btn-small" data-action="print">طباعة التقرير السنوي</button>')+
      '<section class="panel closing-period-picker"><div><strong>السنة المالية</strong><p class="panel-note">يشترط تقفيل كل شهر به حركة مالية قبل اعتماد السنة.</p></div><label>السنة<select id="closeAnnualYearSelect" class="search-input">'+yearOptions+'</select></label></section>'+
      '<div class="closing-status-panel"><div><span class="eyebrow">حالة السنة</span><h3>'+esc(year)+'</h3><p>'+(locked?"تم التقفيل في "+esc(closure.closedAt||"سابقاً"):"السنة مفتوحة للمراجعة")+'</p></div>'+badge(locked?"مقفل":(notEnded?"لم تنته السنة":"جاهز للمراجعة"),locked?"ok":"warn")+'</div>'+
      '<div class="kpi-grid">'+
      kpi("إيرادات السنة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.sales),snapshot.counts.soldCars+" سيارة مباعة","blue")+
      kpi("مجمل ربح السيارات",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.grossProfit),"المبيعات ناقص التكلفة",snapshot.grossProfit>=0?"green":"red")+
      kpi("مصروفات السنة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.operatingExpenses),"كل مصروفات التشغيل","red")+
      kpi("صافي أرباح المعرض",locked&&!hasSavedSnapshot?"غير متاح":money(snapshotShowroomNetResult(snapshot)),"دون عمولات الوساطة",snapshotShowroomNetResult(snapshot)>=0?"green":"red")+
      kpi("صافي عمولات الوساطة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.commissionNet),"بند مستقل",amount(snapshot.commissionNet)>=0?"green":"red")+
      kpi("الإجمالي مع الوساطة",locked&&!hasSavedSnapshot?"غير متاح":money(snapshotTotalResultIncludingBrokerage(snapshot)),"المعرض + صافي الوساطة",snapshotTotalResultIncludingBrokerage(snapshot)>=0?"green":"red")+
      kpi("إجمالي المستحقات",locked&&!hasSavedSnapshot?"غير متاح":money(snapshot.totalReceivables),"مبالغ باقية وذمم","gold")+
      '</div>'+
      '<div class="two-col section-gap"><section class="panel"><h3>حالة الأشهر ذات الحركة</h3><div class="summary-list">'+monthlyRows+'</div></section><section class="panel"><h3>شروط اعتماد السنة</h3>'+ (blockers.length?'<div class="closing-alert"><ul>'+blockers.map(x=>'<li>'+esc(x)+'</li>').join("")+'</ul></div>':'<div class="closing-ok">كل الأشهر ذات الحركات مقفلة، ولا توجد طلبات معلقة أو سجلات بلا تاريخ.</div>')+'<div class="section-gap">'+action+'</div></section></div>'+
      '<section class="panel section-gap"><h3>القائمة السنوية التفصيلية</h3>'+renderClosingSnapshot(locked&&!hasSavedSnapshot?null:snapshot)+'</section>'+
      previousText+
      (locked?'<section class="panel section-gap"><h3>بيانات التقفيل السنوي</h3><div class="summary-list"><div class="summary-line"><span>نفّذ التقفيل</span><strong>'+esc(closure.closedBy||"غير مسجل")+'</strong></div><div class="summary-line"><span>وقت التقفيل</span><strong>'+esc(closure.closedAt||"غير متاح")+'</strong></div></div></section>':'')+
      renderClosingAuditLog("year",year);
  }

  function transactionCategoryLabel(category,sourceType,direction) {
    if(category!=="reversal"&&sourceType==="trader_advance")return direction==="outflow"?"صرف أصل سلفة تاجر":"تحصيل أصل سلفة تاجر";
    if(category!=="reversal"&&sourceType==="trader_advance_commission")return "تحصيل عمولة سلفة تاجر";
    if(sourceType==="rental_owner_payout")return "صرف مستحق مالك سيارة تأجير";
    if(sourceType==="traffic_invoice_collection")return "تحصيل فاتورة مرورية";
    if(sourceType==="traffic_invoice_cost")return "سداد تكلفة فاتورة مرورية";
    if(sourceType==="reimbursable")return direction==="inflow"?"مبالغ مستحقة الاسترداد":"مصروفات قابلة للاسترداد";
    const labels={car_collection:"تحصيل سيارة",car_purchase:"سداد شراء سيارة",car_prep:"سداد تجهيز سيارة",commission_income:"وارد عمولة وساطة بيع سيارة",commission_expense:"منصرف عمولة وساطة بيع سيارة",finance_commission_collection:"تحصيل عمولة تمويل",expense:"مصروف تشغيل",capital_deposit:"إيداع رأس مال",capital_withdrawal:"سحب رأس مال",rental_owner_payout:"صرف مستحق مالك سيارة تأجير",manual:"حركة أخرى",reversal:"قيد عكسي"};
    return labels[category]||category||"حركة مالية";
  }
  function reimbursableBalances() {
    const reversed=new Set(financialTransactions.filter(t=>t.reversal_of).map(t=>String(t.reversal_of)));
    const balances=new Map();
    financialTransactions.filter(t=>t.source_type==="reimbursable"&&t.category==="manual"&&!t.reversal_of&&!reversed.has(String(t.id))).forEach(t=>{
      const party=String(t.person_name||"").trim();
      if(!party)return;
      const key=party.toLocaleLowerCase();
      if(!balances.has(key))balances.set(key,{party,balance:0});
      const entry=balances.get(key);
      entry.balance+=t.direction==="outflow"?amount(t.amount):-amount(t.amount);
    });
    return Array.from(balances.values()).filter(x=>x.balance>0.0001).sort((a,b)=>b.balance-a.balance);
  }
  function reimbursableOutstandingForParty(partyName) {
    const key=String(partyName||"").trim().toLocaleLowerCase();
    return reimbursableBalances().filter(x=>x.party.toLocaleLowerCase()===key).reduce((sum,x)=>sum+x.balance,0);
  }
  function paymentMethodLabel(method) {
    const labels={cash:"نقداً",bank_transfer:"تحويل بنكي",check:"شيك",card:"بطاقة",other:"غير محدد"};
    return labels[method]||method||"غير محدد";
  }
  function printFinancialReceipt(transactionId) {
    const tx=financialTransactions.find(item=>String(item.id)===String(transactionId));
    if(!tx){toast("الحركة المالية غير موجودة.","error");return;}
    const car=state.cars.find(item=>String(item.id)===String(tx.car_id||""))||(state.rentalCars||[]).find(item=>String(item.id)===String(tx.car_id||""));
    const receiptNo=tx.reference||String(tx.id||"").slice(0,8);
    const title=tx.direction==="inflow"?"إيصال استلام نقدية":"إيصال صرف نقدية";
    const host=$("printReceipt");
    host.innerHTML='<div class="receipt-sheet"><div class="receipt-brand"><div class="brand-mark">IRF</div><div><strong>ISLAM RAAFAT AL-FAYED MOTORS</strong><span>نظام الإدارة والحسابات</span></div></div><div class="receipt-heading"><h1>'+title+'</h1><p>رقم الإيصال: '+esc(receiptNo)+'</p></div><div class="receipt-meta"><span>التاريخ: <b>'+dateText(tx.transaction_date)+'</b></span><span>طريقة الدفع: <b>'+esc(paymentMethodLabel(tx.payment_method))+'</b></span></div><div class="receipt-amount"><small>المبلغ</small><strong>'+money(tx.amount)+'</strong></div><div class="receipt-details"><div><span>اسم الطرف</span><strong>'+esc(tx.person_name||"—")+'</strong></div><div><span>نوع الحركة</span><strong>'+esc(transactionCategoryLabel(tx.category,tx.source_type,tx.direction))+'</strong></div><div><span>السيارة المرتبطة</span><strong>'+esc(car?car.model:"—")+'</strong></div><div><span>المرجع</span><strong>'+esc(tx.reference||"—")+'</strong></div><div class="receipt-full"><span>البيان</span><strong>'+esc(tx.description||"—")+'</strong></div></div><div class="receipt-note">'+(tx.is_legacy?"حركة مرحّلة من سجلات سابقة.":"تم إصدار هذا الإيصال من دفتر الحركة المالي.")+'</div><div class="receipt-signatures"><div>المستلم / المسلم<br><small>الاسم والتوقيع</small></div><div>اعتماد الإدارة<br><small>التوقيع والختم</small></div></div><footer>ISLAM RAAFAT AL-FAYED MOTORS · إيصال صادر من النظام الإلكتروني</footer></div>';
    translateDOM(host);
    document.body.classList.add("print-receipt-mode");
    const cleanup=()=>{document.body.classList.remove("print-receipt-mode");host.innerHTML="";};
    window.addEventListener("afterprint",cleanup,{once:true});
    window.print();
  }

  function canDeleteCashbookTransaction(tx) {
    if (!isCashbookOwner || !tx || tx.is_legacy) return false;
    // Reversal entries are deletable from the cashbook. Source-linked original
    // entries remain managed by their originating module to prevent recreation.
    if (tx.reversal_of) return !["traffic_invoice_collection","traffic_invoice_cost"].includes(String(tx.source_type||""));
    const protectedSources = ["expense","capital","car_cash","car_sale_payment","car_purchase_payment","rental_income","rental_expense","rental_deposit","rental_deposit_refund","finance_commission","traffic_invoice_collection","traffic_invoice_cost"];
    if (protectedSources.includes(String(tx.source_type || ""))) return false;
    return true;
  }

  function financialLedgerIntegrityReport() {
    const desired=desiredAppCashMovements(state,{integrityCheck:true});
    const reversedIds=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    const active=financialTransactions.filter(tx=>
      ["expense","capital","car_cash","car_sale_payment","car_purchase_payment"].includes(tx.source_type) &&
      tx.category!=="reversal" && !reversedIds.has(String(tx.id))
    );
    const unmatched=active.slice();
    const missing=[];
    desired.forEach(item=>{
      const index=unmatched.findIndex(tx=>
        String(tx.source_type)===String(item.source_type) &&
        String(tx.source_id)===String(item.source_id) &&
        sameSourceMovement(tx,item)
      );
      if(index>=0) unmatched.splice(index,1);
      else missing.push(item);
    });
    const trafficPayments=(state.trafficInvoices||[]).flatMap(invoice=>
      (invoice.collections||[]).map(payment=>({invoice,payment,kind:"collect"}))
        .concat((invoice.costPayments||[]).map(payment=>({invoice,payment,kind:"cost"})))
    );
    const trafficActive=financialTransactions.filter(tx=>
      ["traffic_invoice_collection","traffic_invoice_cost"].includes(String(tx.source_type||"")) &&
      tx.category!=="reversal" && !reversedIds.has(String(tx.id))
    );
    trafficPayments.forEach(item=>{
      const tx=trafficActive.find(row=>String(row.id)===String(item.payment.transactionId||""));
      if(!tx)missing.push({description:"حركة فاتورة مرورية غير موجودة: "+item.invoice.customer,amount:item.payment.amount});
    });
    const trafficPaymentIds=new Set(trafficPayments.map(item=>String(item.payment.transactionId||"")));
    trafficActive.filter(tx=>!trafficPaymentIds.has(String(tx.id))).forEach(tx=>unmatched.push(tx));
    const activeKeys=new Map();
    active.forEach(tx=>{
      if(!tx.source_key)return;
      activeKeys.set(String(tx.source_key),(activeKeys.get(String(tx.source_key))||0)+1);
    });
    const trafficKeys=new Map();
    trafficActive.forEach(tx=>{if(tx.source_key)trafficKeys.set(String(tx.source_key),(trafficKeys.get(String(tx.source_key))||0)+1);});
    const duplicateKeys=[...activeKeys.values(),...trafficKeys.values()].filter(count=>count>1).length;
    const byId=new Map(financialTransactions.map(tx=>[String(tx.id),tx]));
    const reversalIssues=financialTransactions.filter(tx=>{
      if(!tx.reversal_of)return false;
      const original=byId.get(String(tx.reversal_of));
      return !original || tx.direction===original.direction ||
        Math.abs(amount(tx.amount)-amount(original.amount))>=0.0001;
    }).length;
    return {missing:missing.length,extra:unmatched.length,duplicateKeys,reversalIssues,
      details:missing.slice(0,5).map(item=>"حركة ناقصة: "+(item.description||item.source_type)+" — "+money(item.amount))
        .concat(unmatched.slice(0,5).map(item=>"حركة زائدة أو غير مطابقة: "+(item.description||item.source_type)+" — "+money(item.amount)))};
  }

  function renderCashbook() {
    const rows=financialTransactions.slice().sort((a,b)=>String(b.transaction_date||"").localeCompare(String(a.transaction_date||"")));
    const periodRows=rows.filter(t=>{const date=String(t.transaction_date||"").slice(0,10);if(cashbookDay)return date===cashbookDay;if(cashbookYear!=="ALL"&&!date.startsWith(cashbookYear))return false;if(cashbookMonth!=="ALL"&&date.slice(5,7)!==cashbookMonth)return false;return true;});
    const monthRows=periodRows;
    const sum=(list,direction)=>list.filter(t=>t.direction===direction).reduce((n,t)=>n+amount(t.amount),0);
    const inflow=sum(monthRows,"inflow"),outflow=sum(monthRows,"outflow");
    const daily=cashTotalsForDate(today());
    const reconciliation=cashReconciliations.find(r=>r.reconciliation_date===today());
    const previous=cashReconciliations.filter(r=>r.reconciliation_date<today()).sort((a,b)=>b.reconciliation_date.localeCompare(a.reconciliation_date))[0];
    const cashSincePrevious=previous?financialTransactions.filter(tx=>
      tx.transaction_date>previous.reconciliation_date && tx.transaction_date<today() && tx.payment_method==="cash"
    ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0):0;
    const opening=reconciliation?amount(reconciliation.opening_cash):(previous?amount(previous.counted_cash)+cashSincePrevious:0);
    const expected=reconciliation?amount(reconciliation.expected_cash):opening+daily.cashIn-daily.cashOut;
    const reimbursablePanel="";
    const integrity=financialLedgerIntegrityReport();
    const integrityCount=integrity.missing+integrity.extra+integrity.duplicateKeys+integrity.reversalIssues;
    const integrityPanel='<section class="panel section-gap"><div class="section-title-row"><div><h3>فحص سلامة دفتر الحركة</h3><p class="panel-note">مطابقة السجلات المصدرية مع الحركات النشطة، وفحص التكرار والقيود العكسية. الفحص للقراءة فقط ولا يغيّر أي رصيد.</p></div>'+badge(integrityCount===0?"لا توجد فروق مكتشفة":"يحتاج مراجعة",integrityCount===0?"ok":"warn")+'</div><div class="dashboard-info-strip"><span>حركات ناقصة: <b class="'+(integrity.missing?"negative":"positive")+'">'+integrity.missing+'</b></span><span>حركات زائدة/غير مطابقة: <b class="'+(integrity.extra?"negative":"positive")+'">'+integrity.extra+'</b></span><span>مفاتيح مكررة: <b class="'+(integrity.duplicateKeys?"negative":"positive")+'">'+integrity.duplicateKeys+'</b></span><span>قيود عكسية غير سليمة: <b class="'+(integrity.reversalIssues?"negative":"positive")+'">'+integrity.reversalIssues+'</b></span></div>'+(integrity.details.length?'<ul class="panel-note">'+integrity.details.map(line=>'<li>'+esc(line)+'</li>').join("")+'</ul>':'<p class="panel-note">كل السجلات المصدرية التي فُحصت لها حركة نشطة مطابقة، ولم يُكتشف تكرار بمفتاح المصدر أو عكس غير سليم.</p>')+'</section>';
    const cards=periodRows.map(t=>{
      const car=state.cars.find(c=>String(c.id)===String(t.car_id||""));
      const sign=t.direction==="inflow"?"+":"−";
      return '<article class="data-card" data-preview-kind="cashbook" data-preview-id="'+esc(t.id)+'" tabindex="0"><div class="data-card-head"><div><div class="data-card-title">'+esc(transactionCategoryLabel(t.category,t.source_type,t.direction))+'</div><div class="data-card-sub">'+dateText(t.transaction_date)+' · '+esc(t.person_name||"بدون اسم")+'</div></div>'+badge(t.direction==="inflow"?"وارد":"منصرف",t.direction==="inflow"?"ok":"warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>القيمة</span><strong class="'+(t.direction==="inflow"?"positive":"negative")+'">'+sign+money(t.amount)+'</strong></div><div class="data-cell"><span>طريقة الدفع</span><strong>'+esc(paymentMethodLabel(t.payment_method))+'</strong></div><div class="data-cell"><span>السيارة</span><strong>'+esc(car?car.model:(t.car_id||"—"))+'</strong></div><div class="data-cell"><span>المرجع</span><strong>'+esc(t.reference||"—")+'</strong></div></div>'+(t.is_legacy?'<p class="panel-note">رصيد مرحّل من السجلات السابقة؛ تاريخ الدفعة الأصلي غير متاح.</p>':"")+'<div class="card-actions"><button class="btn btn-outline btn-small" data-action="print-financial-receipt" data-id="' + esc(t.id) + '">طباعة إيصال</button>'+(canDeleteCashbookTransaction(t)?'<button class="btn btn-danger btn-small" data-action="delete-financial-transaction" data-id="'+esc(t.id)+'">حذف المعاملة</button>':"")+(["rental_income","rental_expense","rental_deposit","rental_deposit_refund"].includes(t.source_type)?badge("التسوية من قسم التأجير","warn"):(["traffic_invoice_collection","traffic_invoice_cost"].includes(t.source_type)?badge("التسوية من قسم الفواتير المرورية","warn"):(!t.reversal_of&&!financialTransactions.some(row=>String(row.reversal_of||"")===String(t.id))?'<button class="btn btn-danger btn-small" data-action="reverse-financial-transaction" data-id="'+esc(t.id)+'">عكس الحركة بسبب موثّق</button>':(t.reversal_of?badge("قيد عكسي","warn"):""))))+'</div></article>';
    }).join("");
    const yearValues=Array.from(new Set(rows.map(t=>String(t.transaction_date||"").slice(0,4)).filter(y=>y.length===4))).sort((a,b)=>b.localeCompare(a));
    if(!yearValues.includes(String(currentLocal.getFullYear())))yearValues.unshift(String(currentLocal.getFullYear()));
    const yearOptions='<option value="ALL"'+(cashbookYear==="ALL"?" selected":"")+">كل السنوات</option>"+yearValues.map(y=>'<option value="'+esc(y)+'"'+(cashbookYear===y?" selected":"")+">"+esc(y)+"</option>").join("");
    const monthNames=["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const monthOptions='<option value="ALL"'+(cashbookMonth==="ALL"?" selected":"")+">كل الشهور</option>"+monthNames.map((m,i)=>{const v=String(i+1).padStart(2,"0");return '<option value="'+v+'"'+(cashbookMonth===v?" selected":"")+">"+m+"</option>";}).join("");
    const selectedDay=cashbookDay?cashbookDay.slice(8,10):"";
    const daysInSelectedMonth=(cashbookYear!=="ALL"&&cashbookMonth!=="ALL")?new Date(Number(cashbookYear),Number(cashbookMonth),0).getDate():0;
    const dayOptions='<option value="">'+(daysInSelectedMonth?'كل أيام الشهر':'اختر السنة والشهر أولاً')+'</option>'+Array.from({length:daysInSelectedMonth},(_,i)=>{const d=String(i+1).padStart(2,"0");return '<option value="'+d+'"'+(selectedDay===d?' selected':'')+'>'+(i+1)+'</option>';}).join("");
    const periodLabel=cashbookDay?cashbookDay:(cashbookYear==="ALL"?"كل السنوات":cashbookMonth==="ALL"?cashbookYear:monthLabel(cashbookYear+"-"+cashbookMonth));
    return heading("دفتر الحركة والخزينة","دفتر موحد للمقبوضات والمدفوعات مع الاحتفاظ بالأثر التاريخي.",'<button class="btn btn-primary btn-small" data-action="add-financial-transaction">+ تسجيل حركة</button>')+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>تصفية الحركات حسب الفترة</h3><p class="panel-note">افتراضيًا يعرض الشهر الحالي كاملًا. يمكنك اختيار يوم محدد أو شهر أو سنة أو كل السجلات.</p></div></div><div class="form-grid three"><label>السنة<select id="cashbookYear" class="search-input">'+yearOptions+'</select></label><label>الشهر<select id="cashbookMonth" class="search-input">'+monthOptions+'</select></label><label>يوم محدد<select id="cashbookDay" class="search-input" '+(!daysInSelectedMonth?'disabled':'')+'>'+dayOptions+'</select></label></div><div class="page-actions section-gap"><button class="btn btn-outline btn-small" data-action="clear-cashbook-day">إلغاء تحديد اليوم</button></div></section>'+
      '<div class="kpi-grid">'+kpi("الوارد خلال الفترة",money(inflow),periodLabel,"green")+kpi("المنصرف خلال الفترة",money(outflow),periodLabel,"red")+kpi("صافي الحركة",money(inflow-outflow),"الوارد ناقص المنصرف",inflow>=outflow?"blue":"red")+kpi("عدد الحركات",monthRows.length,"حركة في الفترة المحددة","gold")+'</div>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>المطابقة اليومية للخزينة</h3><p class="panel-note">الرصيد المتوقع = الافتتاحي + وارد النقدية − منصرف النقدية.</p></div>'+badge(reconciliation?"تمت المطابقة":"بانتظار المطابقة",reconciliation?"ok":"warn")+'</div>'+
      '<div class="dashboard-info-strip"><span>وارد نقدي: <b class="positive">'+money(daily.cashIn)+'</b></span><span>منصرف نقدي: <b class="negative">'+money(daily.cashOut)+'</b></span><span>وارد بنكي: <b>'+money(daily.bankIn)+'</b></span><span>منصرف بنكي: <b>'+money(daily.bankOut)+'</b></span></div>'+
      '<div class="form-grid three section-gap"><label>النقدية الافتتاحية<input id="reconOpeningCash" type="number" min="0" step="0.01" value="'+opening+'" dir="ltr"></label><label>النقدية الفعلية بعد الجرد<input id="reconCountedCash" type="number" min="0" step="0.01" value="'+(reconciliation?amount(reconciliation.counted_cash):"")+'" placeholder="المبلغ الموجود فعلياً" dir="ltr"></label><label>الرصيد المتوقع<input readonly value="'+expected.toFixed(2)+' ج.م"></label><label class="full">ملاحظات<input id="reconNotes" value="'+esc(reconciliation?reconciliation.notes||"":"")+'" placeholder="تفاصيل فرق الخزينة أو الجرد"></label></div>'+
      (reconciliation?'<div class="summary-line section-gap"><span>فرق المطابقة</span><strong class="'+(Math.abs(amount(reconciliation.cash_difference))<0.005?"positive":"negative")+'">'+money(reconciliation.cash_difference)+'</strong></div>':"")+
      '<div class="page-actions section-gap"><button class="btn btn-primary btn-small" data-action="save-reconciliation">حفظ مطابقة اليوم</button></div></section>'+
      reimbursablePanel+
      integrityPanel+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>حركات الفترة المحددة</h3><p class="panel-note">جميع الحركات المسجلة في الفترة المختارة، مرتبة من الأحدث إلى الأقدم.</p></div>'+badge(financialTransactions.length+" حركة","gold")+'</div>'+(cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد حركات مالية بعد."))+'</section>';
  }
  async function saveCashReconciliation() {
    if(saving)return;
    const date=today();
    if(isPeriodLocked(date)){toast("الفترة الحالية مقفلة ولا يمكن تسجيل مطابقة فيها.","error");return;}
    const opening=num($("reconOpeningCash").value);
    if($("reconCountedCash").value.trim()===""){toast("أدخل النقدية الفعلية بعد الجرد.","error");return;}
    const counted=num($("reconCountedCash").value);
    if(opening<0||counted<0){toast("القيم النقدية لا يمكن أن تكون سالبة.","error");return;}
    const totals=cashTotalsForDate(date);
    const expected=opening+totals.cashIn-totals.cashOut;
    const beforeReconciliation=cashReconciliations.find(r=>r.reconciliation_date===date)||null;
    const payload={user_id:session.user.id,reconciliation_date:date,opening_cash:opening,cash_in:totals.cashIn,cash_out:totals.cashOut,expected_cash:expected,counted_cash:counted,bank_in:totals.bankIn,bank_out:totals.bankOut,notes:$("reconNotes").value.trim(),updated_by:session.user.id};
    const result=await db.from("cash_reconciliations").upsert(payload,{onConflict:"user_id,reconciliation_date"}).select("*").single();
    if(result.error){toast("تعذر حفظ المطابقة: "+result.error.message,"error");return;}
    const index=cashReconciliations.findIndex(r=>r.reconciliation_date===date);
    if(index>=0)cashReconciliations[index]=result.data;else cashReconciliations.unshift(result.data);
    await writeAuditEvent({event_type:"update",entity_type:"cash_reconciliations",entity_id:result.data.id,description:"مطابقة الخزينة ليوم "+date,before_data:beforeReconciliation,after_data:result.data});
    render();
    const difference=counted-expected;
    toast(Math.abs(difference)<0.005?"تمت مطابقة الخزينة دون فرق.":"تم حفظ المطابقة ويوجد فرق "+money(difference)+".",Math.abs(difference)<0.005?"success":"error");
    if(Math.abs(difference)>=0.005) reportSystemIssue("finance","اختلاف في مطابقة الخزينة","تم تسجيل فرق "+money(difference)+" بتاريخ "+date+".","cash-difference:"+date+":"+difference.toFixed(2));
  }

  function renderInventory() {
    const stock=state.cars.filter(car=>!isSoldCar(car));
    const sold=state.cars.filter(isSoldCar);
    const totalStock=stock.reduce((sum,car)=>sum+amount(car.purchasePrice)+amount(car.prepCost),0);
    const profits=sold.map(car=>({car,details:carProfitDetails(car)}));
    const totalGross=profits.reduce((sum,row)=>sum+row.details.profit,0);
    const stockCards=stock.slice().sort((a,b)=>String(a.date||"").localeCompare(String(b.date||""))).map(car=>{
      const cost=amount(car.purchasePrice)+amount(car.prepCost);
      const days=car.date?Math.max(0,Math.floor((new Date(today()+"T00:00:00")-new Date(car.date+"T00:00:00"))/86400000)):null;
      const paidToSupplier=carAcquisitionPaid(car.id);
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة")+'</div><div class="data-card-sub">'+esc(car.chassis||"بدون شاسيه")+' · '+dateText(car.date)+'</div></div>'+badge(car.status||"قيد البيع","gold")+'</div><div class="data-card-grid"><div class="data-cell"><span>تكلفة الشراء والتجهيز</span><strong>'+money(cost)+'</strong></div><div class="data-cell"><span>المسدد للمورد</span><strong>'+money(paidToSupplier)+'</strong></div><div class="data-cell"><span>مدة بقاء السيارة</span><strong>'+(days===null?"غير محدد":days+" يوم")+'</strong></div><div class="data-cell"><span>الشريك</span><strong>'+esc(car.partnerName||"—")+'</strong></div><div class="data-cell"><span>مساهمة الشريك</span><strong>'+money(car.partnerContribution)+'</strong></div></div></article>';
    }).join("");
    const profitCards=profits.map(row=>{
      const car=row.car,d=row.details;
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة")+'</div><div class="data-card-sub">'+esc(car.customer||"عميل غير محدد")+' · '+dateText(car.date)+'</div></div>'+badge(d.profit>=0?"ربح":"خسارة",d.profit>=0?"ok":"warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>سعر البيع</span><strong>'+money(car.salePrice)+'</strong></div><div class="data-cell"><span>تكلفة الشراء والتجهيز</span><strong>'+money(d.cost)+'</strong></div><div class="data-cell"><span>مجمل ربح السيارة</span><strong class="'+(d.profit>=0?"positive":"negative")+'">'+money(d.profit)+'</strong></div><div class="data-cell"><span>التحصيل / سعر البيع</span><strong>'+money(carPaid(car))+' / '+money(car.salePrice)+'</strong></div></div>'+(d.showPartner?d.partnerProfits.map(share=>'<div class="summary-line"><span>عائد '+esc(share.partner)+' على مساهمته ('+share.sharePercent+'%)</span><strong>'+money(share.profit)+'</strong></div>').join(''):"")+'<div class="summary-line"><span>حصة المعرض من ربح / خسارة السيارة</span><strong class="'+(d.showroomProfit>=0?'positive':'negative')+'">'+money(d.showroomProfit)+'</strong></div>'+'</article>';
    }).join("");
    return heading("مخزون السيارات وربحية كل سيارة","حالة السيارات المتاحة ومدة بقائها وربحية السيارات المباعة وتوزيع حصة الشريك.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      '<div class="kpi-grid">'+kpi("سيارات في المخزون",stock.length,"لم تسجل كمباعة","gold")+kpi("تكلفة المخزون",money(totalStock),"شراء وتجهيز","blue")+kpi("سيارات مباعة",sold.length,"بحالة بيع مسجلة","green")+kpi("مجمل ربح السيارات",money(totalGross),"قبل المصروفات التشغيلية",totalGross>=0?"green":"red")+'</div>'+
      '<section class="panel section-gap"><h3>السيارات المتاحة / قيد البيع</h3>'+(stockCards?'<div class="data-list">'+stockCards+'</div>':empty("لا توجد سيارات في المخزون."))+'</section>'+
      '<section class="panel section-gap"><h3>ربحية السيارات المباعة وتوزيع حصة الشريك</h3><p class="panel-note">يُحتسب عائد الشريك على رأس ماله بالنسبة المتفق عليها بعد بيع السيارة وتحقيق ربح، وبحد أقصى لا يتجاوز ربح السيارة الفعلي.</p>'+(profitCards?'<div class="data-list">'+profitCards+'</div>':empty("لا توجد سيارات مباعة."))+'</section>';
  }

  function renderCustomers() {
    if(selectedCustomer){
      const customer=customerGroups().find(item=>item.name===selectedCustomer);
      if(!customer){selectedCustomer="";return renderCustomers();}
      const cars=customer.cars;
      const carIds=new Set(cars.map(car=>String(car.id)));
      const transactions=financialTransactions.filter(tx=>carIds.has(String(tx.car_id||""))).sort((a,b)=>String(a.transaction_date).localeCompare(String(b.transaction_date)));
      const debts=(state.debts||[]).filter(item=>String(item.partyName||"").trim()===selectedCustomer);
      const carCards=cars.map(car=>{
        const payments=currentCarPaymentRows(car.id);
        return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة")+'</div><div class="data-card-sub">'+dateText(car.date)+' · '+esc(car.status||"")+'</div></div>'+badge(carRemaining(car)>0?"متبقي":"مسدد",carRemaining(car)>0?"warn":"ok")+'</div><div class="data-card-grid"><div class="data-cell"><span>سعر البيع</span><strong>'+money(car.salePrice)+'</strong></div><div class="data-cell"><span>المحصّل</span><strong class="positive">'+money(carPaid(car))+'</strong></div><div class="data-cell"><span>المتبقي</span><strong class="negative">'+money(carRemaining(car))+'</strong></div><div class="data-cell"><span>عدد الحركات</span><strong>'+payments.length+'</strong></div></div>'+(payments.length?'<div class="summary-list">'+payments.map(payment=>'<div class="summary-line"><span>'+dateText(payment.transaction_date)+' · '+esc(paymentMethodLabel(payment.payment_method))+' · '+esc(payment.reference||"تحصيل")+'</span><strong class="positive">'+money(payment.direction==="inflow"?payment.amount:-payment.amount)+'</strong></div>').join("")+'</div>':"")+'</article>';
      }).join("");
      const debtCards=debts.map(item=>'<div class="summary-line"><span>'+esc(item.description||item.nature||"ذمة")+' · استحقاق '+dateText(item.dueDate)+'</span><strong>'+money(debtRemaining(item))+'</strong></div>').join("");
      const legacyNote=transactions.some(tx=>tx.is_legacy)?'<p class="panel-note section-gap">بعض الدفعات رُحّلت من إجمالي مسدد سابق؛ لا تتوفر تواريخ أو طرق الدفع التفصيلية لها.</p>':"";
      return heading("كشف حساب العميل: "+selectedCustomer,"مبيعات العميل والتحصيلات والذمم المرتبطة به.",'<button class="btn btn-outline btn-small" data-action="customer-back">عودة للعملاء</button><button class="btn btn-outline btn-small" data-action="print">طباعة الكشف</button>')+
        '<div class="kpi-grid">'+kpi("إجمالي المبيعات",money(customer.sales),"قيمة السيارات المباعة","blue")+kpi("إجمالي التحصيل",money(customer.paid),"من دفتر التحصيلات","green")+kpi("المتبقي",money(customer.remaining),"رصيد السيارات","red")+kpi("الذمم المستحقة لنا",money(debts.filter(item=>String(item.nature||"").includes("لنا")).reduce((sum,item)=>sum+debtRemaining(item),0)),"مستحق من العميل","gold")+'</div>'+
        '<section class="panel section-gap"><h3>السيارات والدفعات</h3>'+(carCards?'<div class="data-list">'+carCards+'</div>':empty("لا توجد سيارات مرتبطة بهذا العميل."))+'</section>'+
        (debtCards?'<section class="panel section-gap"><h3>الذمم والأقساط</h3><div class="summary-list">'+debtCards+'</div></section>':"")+legacyNote;
    }
    const groups=customerGroups();
    const cards=groups.map(item=>'<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(item.name)+'</div><div class="data-card-sub">'+item.cars.length+' سيارة مرتبطة بالعميل</div></div>'+badge(item.remaining>0?"عليه رصيد":"مسدد",item.remaining>0?"warn":"ok")+'</div><div class="data-card-grid"><div class="data-cell"><span>المبيعات</span><strong>'+money(item.sales)+'</strong></div><div class="data-cell"><span>المحصّل</span><strong class="positive">'+money(item.paid)+'</strong></div><div class="data-cell"><span>المتبقي</span><strong class="negative">'+money(item.remaining)+'</strong></div><div class="data-cell"><span>عدد السيارات</span><strong>'+item.cars.length+'</strong></div><div class="data-cell"><span>ذمم إضافية مستحقة</span><strong>'+money(item.debtReceivable)+'</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="customer-statement" data-customer="'+esc(item.name)+'">فتح كشف الحساب</button></div></article>').join("");
    return heading("حسابات العملاء","كشف مجمّع لكل عميل من مبيعات السيارات ودفعات التحصيل والذمم.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      '<div class="kpi-grid">'+kpi("عدد العملاء",groups.length,"لديهم سيارات مسجلة","blue")+kpi("إجمالي المبيعات",money(groups.reduce((sum,item)=>sum+item.sales,0)),"قيمة المبيعات","green")+kpi("إجمالي التحصيل",money(groups.reduce((sum,item)=>sum+item.paid,0)),"دفعات مسجلة","gold")+kpi("إجمالي المتبقي",money(groups.reduce((sum,item)=>sum+item.remaining+item.debtReceivable,0)),"سيارات وذمم مستحقة","red")+'</div>'+
      (cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد أسماء عملاء مرتبطة بالسيارات."));
  }

  function renderReminders() {
    const now=today();
    const debtDue=(state.debts||[]).filter(item=>debtRemaining(item)>0&&item.dueDate).map(item=>{
      const days=Math.round((new Date(item.dueDate+"T00:00:00")-new Date(now+"T00:00:00"))/86400000);
      return Object.assign({days,kind:"debt"},item);
    });
    const carDue=[];
    const withoutDue=[];
    (state.cars||[]).filter(isSoldCar).forEach(car=>{
      const schedule=Array.isArray(car.installments)?car.installments:[];
      if(!schedule.length){
        if(carRemaining(car)>0&&car.nextDueDate){
          const days=Math.round((new Date(car.nextDueDate+"T00:00:00")-new Date(now+"T00:00:00"))/86400000);
          carDue.push({id:car.id,kind:"car",partyName:car.customer||"عميل غير محدد",description:car.model||"سيارة",dueDate:car.nextDueDate,totalAmount:car.salePrice,paidAmount:carPaid(car),remaining:carRemaining(car),phone:car.phone,days});
        }else if(carRemaining(car)>0)withoutDue.push({car,amount:carRemaining(car)});
        return;
      }
      let paidForSchedule=Math.max(0,carPaid(car)-amount(car.saleInitialPayment));
      schedule.forEach((entry,index)=>{
        const installmentAmount=amount(entry&&entry.amount);
        const allocated=Math.min(installmentAmount,paidForSchedule);
        paidForSchedule=Math.max(0,paidForSchedule-allocated);
        const remaining=Math.max(0,installmentAmount-allocated);
        const dueDate=String(entry&&entry.dueDate||"");
        if(remaining<=0)return;
        if(!dueDate){withoutDue.push({car,amount:remaining,index:index+1});return;}
        const days=Math.round((new Date(dueDate+"T00:00:00")-new Date(now+"T00:00:00"))/86400000);
        carDue.push({id:car.id,kind:"car",partyName:car.customer||"عميل غير محدد",description:(car.model||"سيارة")+" · الدفعة "+(index+1),dueDate,totalAmount:installmentAmount,paidAmount:allocated,remaining,phone:car.phone,days});
      });
    });
    const due=debtDue.concat(carDue).sort((a,b)=>a.days-b.days);
    const overdue=due.filter(item=>item.days<0);
    const soon=due.filter(item=>item.days>=0&&item.days<=7);
    const later=due.filter(item=>item.days>7);
    const renderList=list=>list.length?'<div class="data-list">'+list.map(item=>{
      const remaining=item.remaining!=null?item.remaining:(item.kind==="car"?carRemaining(item):debtRemaining(item));
      const collection=item.kind==="car"?"cars":"debts";
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(item.partyName||"جهة غير محددة")+'</div><div class="data-card-sub">'+esc(item.description||"ذمة / قسط")+' · '+dateText(item.dueDate)+' · '+(item.kind==="car"?"قسط سيارة":"ذمة")+'</div></div>'+badge(item.days<0?"متأخر "+Math.abs(item.days)+" يوم":(item.days===0?"مستحق اليوم":"خلال "+item.days+" يوم"),item.days<0?"warn":"gold")+'</div><div class="data-card-grid"><div class="data-cell"><span>قيمة الدفعة</span><strong>'+money(item.totalAmount)+'</strong></div><div class="data-cell"><span>المسدد منها</span><strong class="positive">'+money(item.paidAmount||0)+'</strong></div><div class="data-cell"><span>المتبقي منها</span><strong class="negative">'+money(remaining)+'</strong></div><div class="data-cell"><span>الهاتف</span><strong>'+esc(item.phone||"—")+'</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit" data-collection="'+collection+'" data-id="'+esc(item.id)+'">فتح السجل</button></div></article>';
    }).join("")+'</div>':empty("لا توجد استحقاقات في هذه المجموعة.");
    return heading("التنبيهات والاستحقاقات","الأقساط المتأخرة والقريبة، والأرصدة التي لا تحتوي على تاريخ استحقاق.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      '<div class="kpi-grid">'+kpi("أقساط متأخرة",overdue.length,"تجاوزت موعدها","red")+kpi("مستحقة خلال 7 أيام",soon.length,"تحتاج متابعة","gold")+kpi("مواعيد لاحقة",later.length,"بعد أكثر من أسبوع","blue")+kpi("دفعات بلا موعد",withoutDue.length,"تحتاج جدولة","")+'</div>'+
      '<section class="panel section-gap"><h3>متأخرة عن موعدها</h3>'+renderList(overdue)+'</section>'+
      '<section class="panel section-gap"><h3>مستحقة خلال أسبوع</h3>'+renderList(soon)+'</section>'+
      '<section class="panel section-gap"><h3>مواعيد قادمة</h3>'+renderList(later)+'</section>'+
      '<section class="panel section-gap"><h3>دفعات لها رصيد بلا تاريخ استحقاق</h3>'+(withoutDue.length?'<div class="summary-list">'+withoutDue.map(item=>'<div class="summary-line"><span>'+esc(item.car.customer||"عميل غير محدد")+' · '+esc(item.car.model||"سيارة")+(item.index?' · الدفعة '+item.index:'')+'</span><strong class="negative">'+money(item.amount)+'</strong></div>').join("")+'</div>':empty("لا توجد دفعات بلا تاريخ استحقاق."))+'</section>';
  }

  function renderTrash() {
    const allowedCollections=["cars","expenses","debts","capital","partnerMovements","documents"];
    const latestDeletes=new Map();
    auditEntries.filter(item=>item.event_type==="delete"&&allowedCollections.includes(item.entity_type)&&item.before_data).forEach(item=>{
      const key=item.entity_type+":"+String(item.entity_id||"");
      const current=latestDeletes.get(key);
      if(!current||new Date(item.created_at).getTime()>new Date(current.created_at).getTime())latestDeletes.set(key,item);
    });
    const rows=Array.from(latestDeletes.values()).filter(item=>
      !(state[item.entity_type]||[]).some(current=>String(current.id)===String(item.entity_id||"")) &&
      !auditEntries.some(event=>event.event_type==="restore"&&event.entity_type===item.entity_type&&String(event.entity_id||"")===String(item.entity_id||"")&&new Date(event.created_at).getTime()>new Date(item.created_at).getTime())
    ).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    const cards=rows.map(item=>{
      const data=item.before_data||{};
      const title=data.model||data.description||data.partner||data.name||data.title||item.entity_type;
      const detail=[data.customer,data.date,data.amount!=null?money(data.amount):""].filter(Boolean).join(" · ");
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(title)+'</div><div class="data-card-sub">'+esc(item.entity_type)+' · '+esc(item.created_at||"")+'</div></div>'+badge("محذوف","warn")+'</div><div class="data-card-sub">'+esc(detail||item.description||"")+'</div><div class="card-actions"><button class="btn btn-primary btn-small" data-action="restore-deleted" data-id="'+esc(item.id)+'">استعادة السجل</button></div></article>';
    }).join("");
    return heading("سلة المحذوفات","العناصر المحذوفة محفوظة هنا ويمكن استعادتها دون إعادة إدخالها.",'<button class="btn btn-outline btn-small" data-action="refresh-audit">تحديث السلة</button>')+
      '<div class="kpi-grid">'+kpi("سجلات قابلة للاستعادة",rows.length,"من سجل المراجعة","blue")+'</div>'+
      (cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد سجلات محذوفة قابلة للاستعادة."));
  }

  async function restoreDeletedItem(auditId) {
    if(role!=="admin"||!session||!session.user){toast("استعادة السجلات متاحة لمدير النظام فقط.","error");return;}
    const deletion=auditEntries.find(item=>String(item.id)===String(auditId)&&item.event_type==="delete");
    const allowedCollections=["cars","expenses","debts","capital","partnerMovements","documents"];
    if(!deletion||!allowedCollections.includes(deletion.entity_type)||!deletion.before_data){toast("تعذر العثور على بيانات السجل المحذوف.","error");return;}
    const collection=deletion.entity_type;
    const restored=clone(deletion.before_data);
    if(!restored||!restored.id||String(restored.id)!==String(deletion.entity_id)){toast("بيانات الاستعادة غير مكتملة؛ لم يتم تغيير أي شيء.","error");return;}
    if((state[collection]||[]).some(item=>String(item.id)===String(restored.id))){toast("هذا السجل موجود بالفعل في النظام.","error");return;}
    if(isPeriodLocked(recordDate(restored))){toast("لا يمكن الاستعادة داخل فترة مقفلة. أعد فتح الفترة بسبب موثّق أولاً.","error");return;}
    const previous=clone(state);
    if(collection==="expenses"&&restored.category==="صيانة"&&restored.carId&&amount(restored.carPrepApplied)>0){
      const linkedCar=(state.cars||[]).find(car=>String(car.id)===String(restored.carId));
      if(!linkedCar){toast("لا يمكن استعادة مصروف الصيانة قبل استعادة السيارة المرتبطة به.","error");return;}
      linkedCar.prepCost=amount(linkedCar.prepCost)+amount(restored.carPrepApplied);
    }
    state[collection]=state[collection]||[];
    state[collection].unshift(restored);
    if(collection==="cars"||collection==="capital"){
      const damagedPartner=worsenedPartnerBalance(previous);
      if(damagedPartner){state=previous;toast("تعذرت الاستعادة لأن رصيد الشريك "+damagedPartner.partner+" سيصبح سالبًا.","error");render();return;}
    }
    const saved=await saveState(false);
    if(!saved){state=previous;render();return;}
    await writeAuditEvent({event_type:"restore",entity_type:collection,entity_id:String(restored.id),description:"استعادة سجل من سلة المحذوفات",after_data:restored});
    render();
    toast("تمت استعادة السجل بنجاح.","success");
  }

  function renderAudit() {
    const rows=auditEntries.slice(0,120);
    const labels={create:"إضافة",update:"تعديل",delete:"حذف",close:"تقفيل",reopen:"إعادة فتح",restore:"استعادة",backup:"نسخ احتياطي",reversal:"عكس حركة",system:"نظام"};
    const cards=rows.map(item=>
      '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(labels[item.event_type]||item.event_type)+' · '+esc(item.entity_type)+'</div><div class="data-card-sub">'+esc(item.entity_id||"")+' · '+esc(item.created_at||"")+'</div></div>'+badge(labels[item.event_type]||item.event_type,item.event_type==="delete"?"warn":"gold")+'</div><div class="data-card-sub">'+esc(item.description||"")+'</div>'+
      ((item.before_data||item.after_data)?'<details class="formula-detail"><summary>عرض تفاصيل التغيير قبل وبعد</summary><div><strong>قبل</strong><pre>'+esc(JSON.stringify(item.before_data||null,null,2))+'</pre><strong>بعد</strong><pre>'+esc(JSON.stringify(item.after_data||null,null,2))+'</pre></div></details>':"")+'</article>'
    ).join("");
    return heading("سجل المراجعة والتعديلات","أثر زمني للإضافات والتعديلات والحذف والتقفيل والتسويات.",'<button class="btn btn-outline btn-small" data-action="refresh-audit">تحديث السجل</button><button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      (cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد أحداث مراجعة مسجلة بعد."));
  }

  async function createCloudBackup(type) {
    const payload={state:clone(state),financialTransactions:clone(financialTransactions),cashReconciliations:clone(cashReconciliations)};
    const label=type==="daily"?"نسخة تلقائية يومية "+today():(type==="before_restore"?"نسخة قبل الاستعادة "+new Date().toLocaleString("ar-EG"):"نسخة يدوية "+new Date().toLocaleString("ar-EG"));
    const result=await db.from("app_backups").insert({
      user_id:session.user.id,created_by:session.user.id,backup_type:type,label,payload
    }).select("id,created_at,backup_type,label").single();
    if(result.error)throw result.error;
    backupEntries.unshift(result.data);
    await writeAuditEvent({event_type:"backup",entity_type:"app_backups",entity_id:result.data.id,description:label});
    return result.data;
  }

  function renderBackups() {
    const rows=backupEntries.slice(0,60);
    const labels={daily:"تلقائية",manual:"يدوية",migration_baseline:"قبل التطوير",before_restore:"قبل الاستعادة",before_reset:"قبل إعادة الضبط"};
    const cards=rows.map(item=>
      '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(item.label||"نسخة احتياطية")+'</div><div class="data-card-sub">'+esc(item.created_at||"")+'</div></div>'+badge(labels[item.backup_type]||item.backup_type,"gold")+'</div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="restore-backup" data-id="'+esc(item.id)+'">استعادة النسخة</button></div></article>'
    ).join("");
    return heading("النسخ الاحتياطي والاستعادة","نسخ يومية تلقائية ونسخ يدوية محفوظة في قاعدة البيانات، مع نسخة قابلة للتنزيل.",'<button class="btn btn-primary btn-small" data-action="create-backup">إنشاء نسخة الآن</button><button class="btn btn-outline btn-small" data-action="backup-json">تنزيل JSON</button>')+
      '<div class="kpi-grid">'+kpi("النسخ المحفوظة",backupEntries.length,"في التخزين السحابي","blue")+kpi("النسخ اليومية",backupEntries.filter(x=>x.backup_type==="daily").length,"نسخ مجدولة تلقائيًا كل يوم","green")+kpi("النسخ اليدوية",backupEntries.filter(x=>x.backup_type==="manual").length,"بقرار المدير","gold")+'</div>'+
      (cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد نسخ احتياطية بعد."))+
      '<p class="panel-note section-gap">الاستعادة تحفظ سجل الحركات المالي ولا تحذف قيودًا تاريخية؛ عند اختلاف بيانات المصروفات أو رأس المال تُسجل تسويات عكسية للحفاظ على الأثر المحاسبي.</p>';
  }

  async function resetCurrentAccountData() {
    if(role!=="admin" || !session || !session.user) {
      toast("إعادة الضبط متاحة لمدير النظام فقط.","error");
      return;
    }
    const first=confirm("تحذير نهائي: سيتم مسح بيانات التشغيل للحساب الحالي (السيارات، المصروفات، الذمم، رأس المال، الشركاء، دفتر الحركة ومطابقات الخزينة). ستُحفظ نسخة احتياطية كاملة قبل المسح. هل تريد المتابعة؟");
    if(!first)return;
    const typed=prompt("لتأكيد العملية اكتب RESET كما هي. لن يتم تنفيذ أي حذف إذا لم تكتبها بشكل صحيح.");
    if(typed!=="RESET") {
      toast("تم إلغاء إعادة الضبط؛ لم يتم حذف أي بيانات.","");
      return;
    }
    try {
      setSync("إنشاء نسخة وإعادة ضبط البيانات","busy");
      const result=await db.rpc("reset_my_is_motors_data");
      if(result.error)throw result.error;
      state=normaliseState({appSettings:state.appSettings});
      persistedState=clone(state);
      financialTransactions=[];
      cashReconciliations=[];
      const refreshed=await db.from("app_backups").select("id,created_at,backup_type,label")
        .eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(60);
      if(refreshed.error)throw refreshed.error;
      backupEntries=refreshed.data||[];
      const audit=await db.from("audit_logs").select("id,created_at,event_type,entity_type,entity_id,description,before_data,after_data")
        .eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(500);
      if(audit.error)throw audit.error;
      auditEntries=audit.data||[];
      setSync("تم الحفظ","");
      currentView="overview";
      $("globalSearch").value="";
      render();
      const backupId=result.data&&result.data.backup_id?result.data.backup_id:"";
      toast("تمت إعادة ضبط بيانات التشغيل بنجاح. النسخة الاحتياطية محفوظة في قسم النسخ الاحتياطي."+(backupId?" رقم النسخة: "+backupId:""),"success");
    } catch(error) {
      setSync("تعذر إعادة الضبط","offline");
      toast("لم تتم إعادة الضبط: "+(error.message||"خطأ غير معروف"),"error");
    }
  }

  async function restoreCloudBackup(id) {
    const result=await db.from("app_backups").select("*").eq("id",id).eq("user_id",session.user.id).single();
    if(result.error){toast("تعذر تحميل النسخة: "+result.error.message,"error");return;}
    const snapshot=result.data.payload||{};
    const target=snapshot.state&&typeof snapshot.state==="object"?snapshot.state:snapshot;
    if(!target||typeof target!=="object"||!Array.isArray(target.cars)||!Array.isArray(target.expenses)){
      toast("صيغة النسخة غير صالحة أو لا تحتوي على بيانات التطبيق الأساسية.","error");return;
    }
    if(!confirm("سيتم استبدال بيانات التطبيق بهذه النسخة. سيظل دفتر الحركات المالي محفوظاً، وستُسجل التسويات اللازمة بدل حذف الحركات. هل تريد المتابعة؟"))return;
    const before=clone(state);
    try{
      await createCloudBackup("before_restore");
      state=normaliseState(target);
      const saved=await saveState(true);
      if(!saved)throw new Error("تعذر حفظ بيانات النسخة المستعادة.");
      if(Array.isArray(snapshot.cashReconciliations)){
        for(const reconciliation of snapshot.cashReconciliations){
          const restored=Object.assign({},reconciliation,{user_id:session.user.id,updated_by:session.user.id});
          delete restored.id;
          const upserted=await db.from("cash_reconciliations").upsert(restored,{onConflict:"user_id,reconciliation_date"}).select("*").single();
          if(upserted.error)throw upserted.error;
          const idx=cashReconciliations.findIndex(item=>item.reconciliation_date===upserted.data.reconciliation_date);
          if(idx>=0)cashReconciliations[idx]=upserted.data;else cashReconciliations.push(upserted.data);
        }
      }
      await syncCashbookWithAppState(state);
      await writeAuditEvent({event_type:"restore",entity_type:"app_backups",entity_id:id,description:"استعادة بيانات التطبيق ومطابقات الخزينة من نسخة محفوظة؛ دفتر الحركات المالي ظل append-only"});
      render();toast("تمت استعادة بيانات التطبيق مع الاحتفاظ بسجل الحركات المالية.","success");
    }catch(error){
      state=before;
      toast("تعذرت الاستعادة: "+(error.message||"خطأ غير معروف"),"error");
      render();
    }
  }

  async function createManualBackup() {
    try{
      const result=await createCloudBackup("manual");
      render();
      toast("تم حفظ النسخة الاحتياطية: "+result.label,"success");
    }catch(error){toast("تعذر إنشاء النسخة: "+error.message,"error");}
  }


  function managementRecommendations() {
    const current=today();
    const recommendations=[];
    const overdueDebts=(state.debts||[]).filter(item=>debtRemaining(item)>0&&item.dueDate&&item.dueDate<current);
    const overdueCars=(state.cars||[]).filter(car=>isSoldCar(car)&&carRemaining(car)>0&&car.nextDueDate&&car.nextDueDate<current);
    const dueSoonDebts=(state.debts||[]).filter(item=>debtRemaining(item)>0&&item.dueDate&&item.dueDate>=current&&item.dueDate<=new Date(Date.now()+7*86400000).toISOString().slice(0,10));
    const dueSoonCars=(state.cars||[]).filter(car=>isSoldCar(car)&&carRemaining(car)>0&&car.nextDueDate&&car.nextDueDate>=current&&car.nextDueDate<=new Date(Date.now()+7*86400000).toISOString().slice(0,10));
    const withoutDue=(state.cars||[]).filter(car=>isSoldCar(car)&&carRemaining(car)>0&&!car.nextDueDate);
    const agedStock=(state.cars||[]).filter(car=>!isSoldCar(car)&&car.date&&Math.floor((new Date(current+"T00:00:00")-new Date(car.date+"T00:00:00"))/86400000)>=60);
    const pending=requests.filter(item=>item.status==="pending");
    const unreconciledDates=Array.from(new Set((financialTransactions||[]).filter(tx=>tx.payment_method==="cash"&&tx.transaction_date<current).map(tx=>tx.transaction_date)))
      .filter(date=>!(cashReconciliations||[]).some(item=>item.reconciliation_date===date));
    const partnerAgreementMissing=(state.cars||[]).filter(car=>amount(car.partnerContribution)>0&&!(Number(car.partnerSharePercent)>0));
    const cashDifferences=(cashReconciliations||[]).filter(item=>Math.abs(amount(item.cash_difference))>=0.01);
    if(overdueDebts.length+overdueCars.length) recommendations.push({level:"urgent",title:"متابعة الأقساط المتأخرة",detail:"يوجد "+(overdueDebts.length+overdueCars.length)+" استحقاق متأخر يحتاج التواصل مع العميل وتحديث التحصيل.",view:"reminders",action:"فتح الاستحقاقات"});
    if(unreconciledDates.length) recommendations.push({level:"urgent",title:"استكمال مطابقة الخزينة",detail:"هناك "+unreconciledDates.length+" يوم سابق به حركة نقدية دون مطابقة. راجع النقدية الفعلية وسجّل المطابقة.",view:"cashbook",action:"فتح دفتر الخزينة"});
    if(dueSoonDebts.length+dueSoonCars.length) recommendations.push({level:"warning",title:"استحقاقات خلال 7 أيام",detail:"يوجد "+(dueSoonDebts.length+dueSoonCars.length)+" قسط أو ذمة يقترب موعدها؛ تواصل مع العملاء قبل موعد الاستحقاق.",view:"reminders",action:"مراجعة الأقساط"});
    if(withoutDue.length) recommendations.push({level:"warning",title:"جدولة المبالغ المتبقية",detail:"يوجد "+withoutDue.length+" سيارة مباعة عليها رصيد دون تاريخ قسط قادم. أضف موعداً واضحاً للمتابعة.",view:"reminders",action:"مراجعة الأرصدة"});
    if(pending.length) recommendations.push({level:"warning",title:"طلبات الموظفين المعلقة",detail:"يوجد "+pending.length+" طلب مصروف لم تتم مراجعته واعتماده أو رفضه.",view:"requests",action:"مراجعة الطلبات"});
    if(agedStock.length) recommendations.push({level:"warning",title:"تنشيط السيارات بطيئة الحركة",detail:"يوجد "+agedStock.length+" سيارة في المخزون تجاوز بقاؤها 60 يوماً؛ راجع التسعير والتسويق وتكلفة الاحتفاظ.",view:"inventory",action:"مراجعة المخزون"});
    if(partnerAgreementMissing.length) recommendations.push({level:"info",title:"تأكيد نسب أرباح الشركاء",detail:"يوجد "+partnerAgreementMissing.length+" سيارة بها مساهمة شريك دون إدخال نسبة ربح متفق عليها؛ النسبة الحالية المعروضة تقديرية حسب التمويل.",view:"inventory",action:"مراجعة حصص الشركاء"});
    if(cashDifferences.length) recommendations.push({level:"warning",title:"مراجعة فروق جرد الخزينة",detail:"تم تسجيل فروق في "+cashDifferences.length+" مطابقة خزينة. راجع أسباب الفروق وسجّل التسويات الموثقة.",view:"cashbook",action:"مراجعة المطابقات"});
    if(!recommendations.length) recommendations.push({level:"good",title:"لا توجد تنبيهات إدارية حالية",detail:"المؤشرات الحالية لا تُظهر استحقاقات متأخرة أو طلبات معلقة أو فروقاً مسجلة. استمر في المطابقة اليومية ومراجعة المخزون.",view:"cashbook",action:"مراجعة الخزينة"});
    return recommendations;
  }

  function renderManagementSuggestions(compact) {
    const items=managementRecommendations();
    const shown=compact?items.slice(0,4):items;
    const cards=shown.map(item=>
      '<article class="recommendation-card '+esc(item.level)+'"><div class="recommendation-copy"><div class="recommendation-title">'+esc(item.title)+'</div><p>'+esc(item.detail)+'</p></div><div class="recommendation-actions">'+badge(item.level==="urgent"?"أولوية عاجلة":(item.level==="warning"?"يحتاج متابعة":(item.level==="good"?"مستقر":"اقتراح إداري")),item.level==="urgent"||item.level==="warning"?"warn":"gold")+'<button class="btn btn-outline btn-small" data-action="go-view" data-view="'+esc(item.view)+'">'+esc(item.action)+'</button></div></article>'
    ).join("");
    return '<section class="panel section-gap management-recommendations"><div class="section-title-row"><div><h3>اقتراحات الإدارة</h3><p class="panel-note">توصيات تلقائية مبنية على البيانات المسجلة، وليست قرارات تنفذ دون مراجعتك.</p></div>'+badge(items.length+" توصية","gold")+'</div><div class="recommendation-list">'+cards+'</div>'+(compact&&items.length>4?'<div class="page-actions section-gap"><button class="btn btn-outline btn-small" data-action="go-view" data-view="management">عرض كل الاقتراحات</button></div>':"")+'</section>';
  }

  function renderManagementNotifications() {
    const unread=notificationRows.filter(row=>!row.read_at).length;
    const cards=notificationRows.slice(0,8).map(row=>
      '<article class="management-notification '+(row.read_at?"is-read":"is-unread")+'">'+
        '<div class="management-notification-main"><div class="management-notification-title">'+
          '<span class="management-notification-dot '+esc(row.kind||"info")+'"></span>'+esc(row.title)+
          '</div><p>'+esc(row.body)+'</p><small>'+esc(String(row.created_at||"").replace("T"," ").slice(0,16))+'</small></div>'+
        (row.read_at?'<span class="muted">مقروء</span>':'<button class="btn btn-outline btn-small" data-notification-read="'+esc(row.id)+'">تمت المراجعة</button>')+
      '</article>'
    ).join("");
    return '<section class="panel section-gap management-alerts"><div class="section-title-row"><div><h3>تنبيهات الإدارة</h3><p class="panel-note">الأخطاء والتنبيهات المالية والتنبيهات التشغيلية المسجلة في النظام.</p></div>'+
      badge(unread+" غير مقروء","gold")+'</div>'+
      (cards?'<div class="management-notification-list">'+cards+'</div>':'<p class="muted management-notification-empty">لا توجد تنبيهات مسجلة حاليًا.</p>')+
      '<div class="page-actions section-gap"><button class="btn btn-outline btn-small" data-action="open-notifications">فتح مركز الإشعارات</button></div></section>';
  }

  function adminHealthSnapshot() {
    const current=today();
    const cashDates=Array.from(new Set((financialTransactions||[]).filter(tx=>tx.payment_method==="cash"&&tx.transaction_date<current).map(tx=>tx.transaction_date)))
      .filter(date=>!(cashReconciliations||[]).some(item=>item.reconciliation_date===date));
    const differences=(cashReconciliations||[]).filter(item=>Math.abs(amount(item.cash_difference))>=0.01);
    const pending=requests.filter(item=>item.status==="pending");
    const stale=pending.filter(item=>item.created_at&&Math.floor((Date.now()-new Date(item.created_at).getTime())/86400000)>=2);
    const missingExpenseDetails=(state.expenses||[]).filter(item=>!item.date||!item.category).length;
    const score=Math.max(0,Math.min(100,100-cashDates.length*8-differences.length*15-pending.length*4-missingExpenseDetails*2));
    return {score,status:score>=90?"ممتاز":(score>=75?"جيد":(score>=55?"يحتاج متابعة":"يتطلب تدخلًا")),cashDates:cashDates.length,differences:differences.length,pending:pending.length,stale:stale.length,missingExpenseDetails};
  }

  function renderAdminHealthPanel() {
    const h=adminHealthSnapshot(), expensesByCategory=new Map();
    (state.expenses||[]).filter(item=>!isVehiclePrepExpense(item)).forEach(item=>{const key=String(item.category||"غير مصنف");expensesByCategory.set(key,(expensesByCategory.get(key)||0)+amount(item.amount));});
    const categories=Array.from(expensesByCategory.entries()).sort((a,b)=>b[1]-a[1]).slice(0,6);
    const max=categories.reduce((m,item)=>Math.max(m,item[1]),0)||1;
    const checks=[["مطابقات الخزينة غير المكتملة",h.cashDates,"يوم نقدي سابق دون مطابقة"],["فروق المطابقة المسجلة",h.differences,"مطابقة بها فرق يحتاج مراجعة"],["طلبات الموظفين المعلقة",h.pending,"طلب بانتظار قرار الإدارة"],["طلبات متأخرة عن يومين",h.stale,"طلب يحتاج حسمًا أو متابعة"],["مصروفات ناقصة التاريخ أو التصنيف",h.missingExpenseDetails,"سجل يحتاج استكمال البيانات"]];
    return '<section class="panel section-gap admin-health-panel"><div class="section-title-row"><div><h3>مؤشر صحة الإدارة والرقابة المالية</h3><p class="panel-note">مؤشر إرشادي من المطابقات والطلبات واكتمال بيانات المصروفات، وليس تقييمًا محاسبيًا معتمدًا.</p></div>'+badge(h.status,h.score>=90?"ok":(h.score>=70?"gold":"warn"))+'</div><div class="health-score-row"><div class="health-score"><strong>'+h.score+'</strong><span>/ 100</span></div><div class="health-score-copy"><strong>'+esc(h.status)+'</strong><p>إغلاق الملاحظات الرقابية يرفع المؤشر. لا يغيّر هذا المؤشر أي سجل أو رصيد.</p></div></div><div class="health-check-list">'+checks.map(item=>'<div class="health-check"><span>'+esc(item[0])+'<small>'+esc(item[2])+'</small></span>'+badge(String(item[1]),item[1]?"warn":"ok")+'</div>').join("")+'</div></section>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>تحليل مصروفات التشغيل حسب البند</h3><p class="panel-note">توزيع المصروفات المسجلة؛ الأرقام للمتابعة ولا تُنشئ قيودًا مالية.</p></div>'+badge(money(operatingExpenseTotal(state.expenses||[])),"gold")+'</div>'+(categories.length?'<div class="expense-category-bars">'+categories.map(item=>'<div class="expense-category-row"><div class="expense-category-label"><span>'+esc(item[0])+'</span><strong>'+money(item[1])+'</strong></div><div class="expense-category-track"><i style="width:'+Math.max(2,Math.round(item[1]/max*100))+'%"></i></div></div>').join("")+'</div>':empty("لا توجد مصروفات لتحليلها."))+'</section>';
  }

  function aiContextSummary() {
    const m=metrics();
    return {
      currency:"EGP",
      asOf:today(),
      sales:m.sales,
      grossProfit:m.grossProfit,
      operatingExpenses:m.expenses,
       netOperatingResult:m.netProfit,
       showroomNetProfit:m.netProfit,
      brokerageCommissionsNet:m.commissionNet,
      receivables:m.totalReceivables,
      capitalDeposits:m.capitalIn,
      capitalWithdrawals:m.capitalOut,
      cashReconciliationDifferences:(cashReconciliations||[]).filter(item=>Math.abs(amount(item.cash_difference))>=0.01).length,
      pendingEmployeeRequests:requests.filter(item=>item.status==="pending").length
    };
  }

  function renderAiConversation() {
    const host=$("aiChatHistory");
    if(!host)return;
    host.innerHTML=aiConversation.length?aiConversation.map(item=>'<div class="ai-message '+(item.role==="user"?"user":"assistant")+'"><strong>'+(item.role==="user"?"أنت":"مساعد ISLAM RAAFAT AL-FAYED MOTORS")+'</strong><p data-no-translate>'+esc(item.text).replace(/\n/g,"<br>")+'</p></div>').join(""):'<div class="ai-empty">اسأل عن صافي نتيجة النشاط أو المصروفات أو السيولة أو الملاحظات الرقابية. سيستخدم المساعد ملخصات مالية مجمعة فقط.</div>';
    host.scrollTop=host.scrollHeight;
  }

  function renderAiAssistantPanel() {
    return '<section class="panel section-gap ai-assistant-panel"><div class="section-title-row"><div><h3>المساعد الذكي للإدارة</h3><p class="panel-note">مساعد مدمج داخل لوحة الإدارة لتحليل الأرقام وتقديم اقتراحات عملية.</p></div>'+badge("خاص بالمدير","gold")+'</div><div id="aiChatHistory" class="ai-chat-history" aria-live="polite"></div><div class="ai-chat-compose"><textarea id="aiMessage" rows="2" maxlength="3000" placeholder="اكتب سؤالك عن الأداء المالي أو اطلب اقتراحًا إداريًا..."></textarea><button id="sendAiMessage" class="btn btn-primary" type="button" data-action="send-ai-message">إرسال</button></div><p class="panel-note">يُرسل إلى خدمة الذكاء الاصطناعي ملخص مالي مجمع دون أسماء العملاء أو أرقام الهواتف أو تفاصيل السجلات الفردية. المساعد يقدم توصيات ولا ينفذ أي تعديل.</p></section>';
  }

  async function sendAiMessage() {
    const input=$("aiMessage"),button=$("sendAiMessage");
    if(!input||!button)return;
    const message=input.value.trim();
    if(!message)return;
    if(message.length>3000){toast("الرسالة طويلة جدًا.","error");return;}
    aiConversation.push({role:"user",text:message});
    input.value="";
    renderAiConversation();
    button.disabled=true;button.textContent=translateText("جارٍ التحليل...");
    try{
      const response=await fetch("/api/assistant",{method:"POST",headers:{"Content-Type":"application/json","Authorization":"Bearer "+(session&&session.access_token||"")},body:JSON.stringify({message,context:aiContextSummary(),language:uiLanguage})});
      const payload=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(payload.error||"تعذر الاتصال بالمساعد الذكي.");
      aiConversation.push({role:"assistant",text:String(payload.answer||"لم يصل رد من المساعد.")});
    }catch(error){
      aiConversation.push({role:"assistant",text:translateText("تعذر إتمام الطلب: ")+(translateText(error.message||"خطأ غير معروف"))});
    }finally{
      button.disabled=false;button.textContent=translateText("إرسال");renderAiConversation();
    }
  }

  function renderManagementPage() {
    const items=managementRecommendations();
    const urgent=items.filter(item=>item.level==="urgent").length;
    const follow=items.filter(item=>item.level==="warning").length;
    const health=adminHealthSnapshot();
    return heading("لوحة الإدارة","مركز متابعة إداري يجمع الرقابة المالية ومؤشرات الأداء وسجل المراجعة.",'<button class="btn btn-outline btn-small" data-action="print">طباعة لوحة الإدارة</button>')+
      '<div class="kpi-grid">'+kpi("صحة الإدارة",health.score+"/100",health.status,health.score>=90?"green":(health.score>=70?"gold":"red"))+kpi("توصيات عاجلة",urgent,"تحتاج مراجعة فورية",urgent?"red":"green")+kpi("بنود للمتابعة",follow,"تحتاج إجراء إداري",follow?"gold":"green")+kpi("أحداث سجل المراجعة",auditEntries.length,"آخر الأحداث المحمّلة","blue")+'</div>'+
      renderManagementNotifications()+
      renderAdminHealthPanel()+
      renderAiAssistantPanel()+
      renderManagementSuggestions(false)+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>آخر أحداث المراجعة</h3><p class="panel-note">تظل التفاصيل الكاملة محفوظة في سجل المراجعة.</p></div><button class="btn btn-outline btn-small" data-action="go-view" data-view="audit">فتح سجل المراجعة</button></div>'+
      (auditEntries.length?'<div class="summary-list">'+auditEntries.slice(0,5).map(item=>'<div class="summary-line"><span>'+esc(item.description||item.entity_type||"حدث إداري")+'<small class="sub-line">'+esc(item.entity_type||"")+'</small></span><strong>'+esc(item.created_at||"")+'</strong></div>').join("")+'</div>':empty("لا توجد أحداث مراجعة مسجلة بعد."))+'</section>';
  }

  function renderOverview() {
    const m = metrics();
    const purchasePayables=purchasePayablesSummary();
    const cash=currentCashBalance();
    const showroom=showroomCapitalSummary();
    const funds=purchasingFundsSummary();
    const recent = (state.cars || []).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))).slice(0,4);
    const topExpenses = (state.expenses || []).slice().sort((a,b)=>amount(b.amount)-amount(a.amount)).slice(0,5);
    const waitingRequests = requests.filter(r=>r.status==="pending").length;
    const ownerSettlementRows=rentalOwnerBalances();
    const ownerSettlementTotals={
      collected:ownerSettlementRows.reduce((sum,row)=>sum+row.gross,0),
      commission:ownerSettlementRows.reduce((sum,row)=>sum+row.commission,0),
      paid:ownerSettlementRows.reduce((sum,row)=>sum+row.paid,0),
      remaining:ownerSettlementRows.reduce((sum,row)=>sum+row.balance,0)
    };
    const ownerSettlementPanel=
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>مستحقات ملاك سيارات التأجير</h3><p class="panel-note">حساب مستقل تمامًا عن مصروفات التشغيل؛ صرف مستحق المالك يخفض الخزنة والالتزام فقط.</p></div><button class="btn btn-primary btn-small" data-action="open-rental-owners">فتح شاشة مستحقات الملاك</button></div><div class="kpi-grid">' +
      kpi("إيجارات محصلة لسيارات العملاء",money(ownerSettlementTotals.collected),"إجمالي التحصيل المسجل","blue") +
      kpi("عمولة المعرض",money(ownerSettlementTotals.commission),"إيراد المعرض من التأجير","green") +
      kpi("تم صرفه للملاك",money(ownerSettlementTotals.paid),"تسويات من الخزنة / البنك","red") +
      kpi("المتبقي للملاك",money(ownerSettlementTotals.remaining),"التزام قائم غير مسدد","gold") +
      '</div><p class="panel-note">هذا القسم لا يدخل في إجمالي مصروفات التشغيل أو حساب صافي ربح التشغيل.</p></section>';
    const dashboardDetails =
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>الشرح التفصيلي للمركز المالي</h3><p class="panel-note">كل نتيجة موضحة بمعادلتها ومصدرها حتى تعرف من أين جاء الرقم.</p></div>' +
      badge("محسوب من السجلات الحالية","ok") + '</div>' +
      '<div class="finance-breakdown">' +
      '<div class="finance-line"><div><strong>إيرادات بيع السيارات</strong><small>إجمالي سعر بيع السيارات ذات حالة بيع مسجلة</small></div><b class="positive">' + money(m.sales) + '</b>' + formulaDetail("إيرادات البيع","مجموع أسعار بيع السيارات المباعة","يتم احتساب السيارة عندما تكون حالتها كاش أو متبقي أو تقسيط أو مباع. لا تدخل السيارات التي ما زالت قيد البيع.") + '</div>' +
      '<div class="finance-line"><div><strong>التحصيل الفعلي من المبيعات</strong><small>إجمالي ما تم تحصيله من العملاء على السيارات المباعة</small></div><b class="positive">' + money(m.salesCollected) + '</b>' + formulaDetail("التحصيل الفعلي","مجموع دفعات العملاء المسجلة في دفتر التحصيلات","هذا هو النقد المحصل فعلًا، ولا يشمل المبالغ المتبقية غير المسددة.") + '</div>' +
      '<div class="finance-line"><div><strong>تكلفة السيارات المباعة</strong><small>شراء السيارة مضافًا إليه التجهيز</small></div><b>' + money(m.soldCost) + '</b>' + formulaDetail("تكلفة السيارات المباعة","سعر الشراء + مصاريف التجهيز للسيارات المباعة","تُحسب التكلفة على السيارات التي دخلت في المبيعات، بينما السيارات غير المباعة تظهر كقيمة مخزون منفصلة.") + '</div>' +
      '<div class="finance-line"><div><strong>مجمل ربح أو خسارة السيارات</strong><small>قبل خصم مصروفات التشغيل</small></div><b class="' + (m.grossProfit>=0?"positive":"negative") + '">' + money(m.grossProfit) + '</b>' + formulaDetail("مجمل الربح","إيرادات البيع − تكلفة السيارات المباعة","الرقم لا يخصم الإيجار والرواتب وبقية مصروفات التشغيل بعد.") + '</div>' +
      '<div class="finance-line"><div><strong>مصروفات التشغيل</strong><small>كل المصروفات المسجلة</small></div><b class="negative">' + money(m.expenses) + '</b>' + formulaDetail("مصروفات التشغيل","مجموع مبالغ المصروفات المسجلة","يشمل البنود المسجلة في صفحة المصروفات فقط.") + '</div>' +
      '<div class="finance-line"><div><strong>صافي ربح الفواتير المرورية</strong><small>المبلغ المستحق من العملاء ناقص التكلفة الفعلية، بغض النظر عن التحصيل أو السداد</small></div><b class="' + (m.trafficNetProfit>=0?"positive":"negative") + '">' + money(m.trafficNetProfit) + '</b></div>' +
      '<div class="finance-line"><div><strong>أرباح من أشخاص</strong><small>كما سُجلت في حركات رأس المال</small></div><b class="positive">' + money(m.profitFromPeople) + '</b></div>' +
      '<div class="finance-line"><div><strong>خسائر لأشخاص</strong><small>كما سُجلت في حركات رأس المال</small></div><b class="negative">' + money(m.lossToPeople) + '</b></div>' +
      '<div class="finance-line"><div><strong>صافي عمولات الوساطة</strong><small>العمولات الواردة ناقص العمولات المنصرفة</small></div><b class="' + (m.commissionNet>=0?"positive":"negative") + '">' + money(m.commissionNet) + '</b></div>' + '<div class="finance-line"><div><strong>أرباح التأجير المعتمدة للمعرض</strong><small>عمولة المعرض من سيارات الملاك + المبالغ التي تم تحويلها للأرباح بتسوية معتمدة</small></div><b class="' + (m.rentalProfitTotal>=0?"positive":"negative") + '">' + money(m.rentalProfitTotal) + '</b></div>' +
       '<div class="finance-line finance-total"><div><strong>صافي أرباح المعرض</strong><small>مجمل ربح السيارات ناقص مصروفات التشغيل، مع الأرباح والخسائر الإضافية، دون عمولات الوساطة</small></div><b class="' + (m.netProfit>=0?"positive":"negative") + '">' + money(m.netProfit) + '</b></div>' +
       '<div class="finance-line finance-total"><div><strong>إجمالي النتيجة مع عمولات الوساطة</strong><small>صافي أرباح المعرض + صافي عمولات الوساطة</small></div><b class="' + (m.totalResultIncludingBrokerage>=0?"positive":"negative") + '">' + money(m.totalResultIncludingBrokerage) + '</b></div>' +
      '</div></section>';
    const liquidity =
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>الذمم ورأس المال</h3><p class="panel-note">أرصدة قائمة بحسب البيانات المسجلة حاليًا.</p></div></div><div class="summary-list">' +
      '<div class="summary-line"><span>إجمالي التحصيل الفعلي من العملاء</span><strong class="positive">' + money(m.salesCollected) + '</strong></div>' +
      '<div class="summary-line"><span>مبالغ متبقية على العملاء في السيارات</span><strong class="negative">' + money(m.carRemainingTotal) + '</strong></div>' +
      '<div class="summary-line"><span>ذمم مستحقة للمعرض</span><strong class="negative">' + money(m.receivableDebts) + '</strong></div>' +
      '<div class="summary-line"><span>متبقي الفواتير المرورية على العملاء</span><strong class="negative">' + money(m.trafficReceivables) + '</strong></div>' +
      '<div class="summary-line"><span>تكاليف فواتير مرورية غير مسددة</span><strong class="negative">' + money(m.trafficCostPayables) + '</strong></div>' +
      '<div class="summary-line"><span>ذمم مستحقة على المعرض</span><strong>' + money(m.payableDebts) + '</strong></div>' +
      '<div class="summary-line"><span><strong>التزامات شراء السيارات غير المسددة</strong><small class="sub-line">مستحقات شراء سيارات مرتبطة بسجلات السيارات فقط</small></span><strong class="negative">' + money(purchasePayables.total) + '</strong></div>' +
      (purchasePayables.rows.length ? purchasePayables.rows.map(row=>'<div class="summary-line"><span>' + esc(row.carName) + '<small class="sub-line">' + esc(row.partyName) + ' · ' + esc(row.description) + '</small></span><strong class="negative">' + money(row.remaining) + '</strong></div>').join("") : '<div class="summary-line"><span class="muted">لا توجد التزامات شراء سيارات غير مسددة.</span><strong>' + money(0) + '</strong></div>') +
      '<div class="summary-line"><span>إجمالي الإيداعات في رأس المال</span><strong class="positive">' + money(m.capitalIn) + '</strong></div>' +
      '<div class="summary-line"><span>إجمالي المسحوبات من رأس المال</span><strong class="negative">' + money(m.capitalOut) + '</strong></div>' +
      '<div class="summary-line"><span>صافي حركة رأس المال مع الربح والخسارة</span><strong class="' + (m.capitalNet>=0?"positive":"negative") + '">' + money(m.capitalNet) + '</strong></div>' +
      '<div class="summary-line"><span>زيادات رأس المال غير المرتبطة بسيارات (مضمنة بالفعل في رصيد رأس مال المعرض)</span><strong class="' + (showroom.addedCapital>=0?"positive":"negative") + '">' + money(showroom.addedCapital) + '</strong></div>' +
      '<div class="summary-line"><span>السيولة المتاحة لشراء السيارات (الخزينة + البنك + رأس المال غير المستثمر في السيارات)</span><strong class="' + (funds.availableForPurchase>=0?"positive":"negative") + '">' + money(funds.availableForPurchase) + '</strong></div>' +
      '<div class="summary-line"><span>مدفوعات شراء السيارات المسجلة بالفعل (لا تُخصم مرتين)</span><strong>' + money(funds.recordedInventoryPurchases) + '</strong></div>' +
      '<div class="summary-line"><span>رصيد الخزينة النقدي بعد احتساب رأس المال الافتتاحي</span><strong class="' + (funds.cash>=0?"positive":"negative") + '">' + money(funds.cash) + '</strong></div>' +
      '<div class="summary-line"><span>مشتريات سيارات قديمة غير مسجلة في دفتر الحركة (مخصومة من رأس المال الافتتاحي)</span><strong>' + money(funds.openingCarPurchasesNotInLedger) + '</strong></div>' +
      '<div class="summary-line"><span>صافي التحويلات البنكية المسجلة</span><strong class="' + (funds.bankTransfers>=0?"positive":"negative") + '">' + money(funds.bankTransfers) + '</strong></div>' +
      '<div class="summary-line"><span>صافي الشيكات المسجلة (غير مضافة للسيولة)</span><strong>' + money(funds.checks) + '</strong></div>' +
      '<div class="summary-line"><span>أرصدة الشركاء المتاحة حسابيًا بعد استبعاد تمويل السيارات غير المباعة</span><strong>' + money(funds.partnerAvailable) + '</strong></div>' +
      '<div class="summary-line"><span>رأس مال المعرض المتبقي (دفترّي، ويشمل زيادات رأس المال غير المرتبطة بسيارات)</span><strong class="' + (showroom.balance>=0?"positive":"negative") + '">' + money(showroom.balance) + '</strong></div>' +
      '<div class="summary-line"><span>طلبات الموظفين المعلقة</span><strong>' + waitingRequests + '</strong></div>' +
      '</div><p class="panel-note section-gap">رصيد الخزينة يبدأ من رأس المال الافتتاحي، بعد خصم دفعات شراء السيارات القديمة التي لا توجد لها حركة شراء مقابلة في دفتر الحركة، ثم تضاف أو تخصم الحركات النقدية المسجلة. بعد تسجيل أول تقفيل نقدي يصبح الرصيد الفعلي في التقفيل هو نقطة البداية. السيولة المتاحة تضيف صافي البنك والزيادات غير المسجلة فقط، وتستبعد أموال الشركاء المحجوزة لسيارات غير مباعة. التزامات شراء السيارات غير المسددة تظهر في بند مستقل ولا تُخصم من السيولة المتاحة أو رصيد الخزينة؛ تُسجل آثارها النقدية فقط عند دفعها فعليًا. المبالغ غير المحصلة والشيكات غير المحصلة لا تُعامل كسيولة جاهزة للشراء.</p></section>';
    const soldProfitRows=(state.cars||[]).filter(isSoldCar).map(car=>{const d=carProfitDetails(car),collected=Math.max(0,Math.min(Math.max(0,d.showroomProfit),carPaid(car)-d.cost));return {details:d,collected,remaining:Math.max(0,d.showroomProfit-collected)};});
    const realizedCarProfit=soldProfitRows.reduce((sum,row)=>sum+row.details.showroomProfit,0);
    const collectedCarProfit=soldProfitRows.reduce((sum,row)=>sum+row.collected,0);
    const outstandingCarProfit=soldProfitRows.reduce((sum,row)=>sum+row.remaining,0);
    const financeRows=(state.financeCommissions||[]).filter(x=>x.status!=="cancelled");
    const financeEarned=financeRows.reduce((sum,x)=>sum+amount(x.commissionAmount),0);
    const financeCollected=financeRows.reduce((sum,x)=>sum+fcPaid(x),0);
    const financeOutstanding=financeRows.reduce((sum,x)=>sum+fcLeft(x),0);
    const trafficUncollectedProfit=Math.max(0,m.trafficNetProfit-m.trafficCollectedProfit);
    const profitCenter='<section class="panel profit-center-panel section-gap"><div class="section-title-row"><div><h3>مركز الأرباح</h3><p class="panel-note">الأرباح المحاسبية منفصلة عن النقد المحصل والخزينة؛ الأرباح غير المحصلة لا تدخل في السيولة المتاحة للشراء.</p></div><div class="page-actions"><button class="btn btn-outline btn-small" data-action="go-view" data-view="inventory">تفاصيل ربح كل سيارة</button><button class="btn btn-primary btn-small" data-action="profit-total-details">تفاصيل إجمالي الأرباح</button></div></div><div class="kpi-grid">' +
      kpi("صافي أرباح المعرض",money(m.netProfit),"بعد مصروفات التشغيل والأرباح والخسائر المسجلة، ويشمل نشاط الفواتير المرورية","green") +
       kpi("إجمالي ربح الفواتير المرورية",money(m.trafficNetProfit),"هامش الربح على كامل الفواتير، محصل وغير محصل","blue") +
       kpi("ربح الفواتير المرورية المحصل",money(m.trafficCollectedProfit),"الربح الذي تحقق تحصيله فعليًا بعد استرداد التكلفة","green") +
       kpi("ربح الفواتير غير المحصل",money(trafficUncollectedProfit),"الجزء المتبقي من هامش ربح الفواتير ولم يدخل التحصيل بعد","gold") +
      kpi("ربح المعرض من السيارات المباعة",money(realizedCarProfit),"بعد حصة الشركاء وقبل مصروفات التشغيل","blue") +
       kpi("حصة الشركاء من أرباح السيارات",money(m.partnerProfitShare),"مخصومة قبل صافي ربح المعرض","") +
      kpi("أرباح سيارات محصلة نقديًا",money(collectedCarProfit),"من التحصيلات التي تجاوزت تكلفة السيارة","green") +
      kpi("أرباح سيارات لم تُحصّل بعد",money(outstandingCarProfit),"من ربح المعرض المحقق على السيارات","gold") +
      kpi("صافي عمولات الوسطاء",money(m.commissionNet),"الوارد من الوساطة ناقص المنصرف","blue") +
      kpi("إجمالي صافي الأرباح مع عمولة الوسطاء",money(m.totalResultIncludingBrokerage),"صافي أرباح المعرض + صافي عمولات الوسطاء","gold") +
      '</div><div class="summary-list section-gap"><div class="summary-line"><span>عمولات التمويل المستحقة (عرض مستقل)</span><strong>' + money(financeEarned) + '</strong></div><div class="summary-line"><span>عمولات التمويل المحصلة فعليًا</span><strong class="positive">' + money(financeCollected) + '</strong></div><div class="summary-line"><span>عمولات التمويل المتبقية</span><strong>' + money(financeOutstanding) + '</strong></div><div class="summary-line"><span>عمولات سلف التجار المحصلة فعليًا</span><strong class="positive">' + money(m.traderAdvanceCommissionIncome) + '</strong></div><div class="summary-line"><span>إجمالي دخل الإيجار المحصل</span><strong>' + money(m.rentalIncomeCollected) + '</strong></div><div class="summary-line"><span>المصروف للمالك من الإيجار</span><strong>' + money(m.rentalOwnerPayoutTotal) + '</strong></div><div class="summary-line"><span>المحول إلى أرباح المعرض من الإيجار</span><strong class="positive">' + money(m.rentalProfitSettlementsTotal) + '</strong></div></div></section>';
    const groups=new Map();(state.expenses||[]).forEach(x=>{const key=String(x.category||x.description||"أخرى");groups.set(key,(groups.get(key)||0)+amount(x.amount));});const total=Array.from(groups.values()).reduce((s,v)=>s+v,0),palette=["#1678ed","#f59e0b","#19b86b","#8b45dc","#e34b67"];let cursor=0;const slices=Array.from(groups.entries()).sort((a,b)=>b[1]-a[1]).slice(0,5).map((x,i)=>{const pct=total?x[1]/total*100:0,o={name:x[0],pct,color:palette[i],from:cursor};cursor+=pct;return o;});const stops=slices.length?slices.map(x=>x.color+" "+x.from+"% "+(x.from+x.pct)+"%").join(", "):"#e8edf5 0% 100%";
    const pie='<section class="panel expense-visual-panel"><div class="visual-panel-title"><div><h3>توزيع المصروفات</h3><p>حسب التصنيفات المسجلة</p></div><span class="visual-panel-icon">◔</span></div><div class="expense-visual-content"><div class="expense-donut" style="background:conic-gradient('+stops+')"><div><strong>'+money(total)+'</strong><small>إجمالي المصروفات</small></div></div><div class="expense-legend">'+(slices.length?slices.map(x=>'<div><i style="background:'+x.color+'"></i><span>'+esc(x.name)+'</span><b>'+Math.round(x.pct)+'%</b></div>').join(""):empty("لا توجد مصروفات مسجلة."))+'</div></div></section>';
    const latest=(Array.isArray(financialTransactions)?financialTransactions:[]).filter(x=>String(x.transaction_date||"").startsWith(today().slice(0,7))).slice().sort((a,b)=>String(b.transaction_date||b.date||"").localeCompare(String(a.transaction_date||a.date||"")));
    const overviewIn=latest.filter(x=>x.direction==="inflow").reduce((sum,x)=>sum+amount(x.amount),0);
    const overviewOut=latest.filter(x=>x.direction==="outflow").reduce((sum,x)=>sum+amount(x.amount),0);
    const txPanel='<section class="panel recent-visual-panel"><div class="visual-panel-title"><div><h3>حركة الشهر الحالي</h3><p>جميع قيود الشهر الحالي مع عرض إجمالي الحركات</p></div><button class="btn btn-outline btn-small" data-action="go-view" data-view="cashbook">عرض الكل</button></div><div class="dashboard-info-strip"><span>وارد الشهر: <b class="positive">'+money(overviewIn)+'</b></span><span>منصرف الشهر: <b class="negative">'+money(overviewOut)+'</b></span><span>صافي الحركة: <b>'+money(overviewIn-overviewOut)+'</b></span><span>عدد الحركات: <b>'+latest.length+'</b></span></div>'+(latest.length?'<div class="visual-tx-table"><div class="visual-tx-head"><span>التاريخ</span><span>النوع</span><span>الوصف</span><span>المبلغ</span></div>'+latest.map(x=>{const inc=x.direction==="inflow";return '<div class="visual-tx-row"><span>'+esc(x.transaction_date||x.date||"—")+'</span><span><em class="'+(inc?"tx-in":"tx-out")+'">'+(inc?"تحصيل":"مصروف")+'</em></span><span>'+esc(x.description||x.notes||x.category||"حركة مالية")+'</span><b class="'+(inc?"positive":"negative")+'">'+(inc?"+":"−")+money(x.amount)+'</b></div>';}).join("")+'</div>':empty("لا توجد حركات مالية مسجلة."))+'</section>';
    const quick='<section class="panel quick-actions-panel"><div class="visual-panel-title"><div><h3>أدوات سريعة</h3><p>انتقال مباشر لأهم المهام</p></div><span class="visual-panel-icon">ϟ</span></div><div class="quick-action-grid"><button data-action="go-view" data-view="cars"><span>🚘</span><b>إدارة السيارات</b></button><button data-action="go-view" data-view="cashbook"><span>⇄</span><b>حركة مالية</b></button><button data-action="go-view" data-view="expenses"><span>▤</span><b>المصروفات</b></button><button data-action="go-view" data-view="reports"><span>▥</span><b>تقارير مفصلة</b></button><button data-action="go-view" data-view="inventory"><span>▣</span><b>مخزون السيارات</b></button><button data-action="go-view" data-view="settings"><span>⚙</span><b>الإعدادات</b></button></div></section>';
    const cashPanel='<section class="panel cash-visual-panel"><div class="visual-panel-title"><div><h3>حركة الخزينة والسيولة</h3><p>الأرصدة الحالية من السجلات الفعلية</p></div><span class="visual-panel-icon">▣</span></div><div class="cash-visual-list"><div><span>رصيد الخزينة الحالي</span><b class="positive">'+money(funds.cash)+'</b></div><div><span>إجمالي المتبقي من العملاء</span><b>'+money(m.carRemainingTotal)+'</b></div><div><span>المتبقي من شراء السيارات</span><b>'+money(purchasePayables.total)+'</b></div><div class="cash-visual-total"><span>السيولة المتاحة للشراء</span><b>'+money(funds.availableForPurchase)+'</b></div></div></section>';
    const kpis='<div class="kpi-grid visual-kpi-grid">'+kpi("إجمالي المبيعات",money(m.sales),m.sold+" سيارة مباعة","blue")+kpi("إجمالي التحصيلات",money(m.salesCollected),"المبالغ المحصلة فعليًا","green")+kpi("إجمالي المصروفات",money(m.expenses),"مصروفات التشغيل المسجلة","red")+kpi("السيولة المتاحة",money(funds.availableForPurchase),"المتاح لشراء سيارات","blue")+kpi("السيارات المتاحة",String(m.inventory),"سيارة في المخزون","gold")+'</div>';
    return heading("لوحة المعرض الرئيسية","ملخص شامل للأداء المالي والسيولة وحركة المعرض.",'<button class="btn btn-outline btn-small" data-action="print" type="button">طباعة لوحة المعرض / حفظ PDF</button>')+'<section class="visual-dashboard">'+kpis+profitCenter+'<div class="visual-primary-grid">'+cashPanel+'<section class="panel showroom-promo"><div><small>ISLAM RAAFAT AL-FAYED MOTORS</small><h3>خطوتك نحو التميز</h3><p>إدارة أذكى.. لنجاح أكبر</p></div><div class="promo-car-art"><img src="https://images.pexels.com/photos/30360248/pexels-photo-30360248.jpeg" alt="مجموعة سيارات فاخرة مصطفة داخل معرض سيارات حديث" loading="lazy"></div></section></div><div class="visual-secondary-grid">'+txPanel+pie+quick+'</div></section>'+
      '<div class="dashboard-info-strip"><span>عدد السيارات: <b>'+m.cars+'</b></span><span>سيارات قيد البيع: <b>'+m.inventory+'</b></span><span>السيارات المباعة: <b>'+m.sold+'</b></span><span>تكلفة إجمالي السيارات: <b>'+money(m.purchase)+'</b></span></div>'+
      renderAdminCustodyPanel()+ownerSettlementPanel+dashboardDetails+renderManagementSuggestions(true)+
      '<div class="two-col section-gap"><section class="panel"><h3>أحدث السيارات المسجلة</h3>'+(recent.length?listMarkup(recent,carCard,"لا توجد سيارات مسجلة."):empty("لا توجد سيارات مسجلة."))+'</section><section class="panel"><h3>أعلى المصروفات المسجلة</h3>'+(topExpenses.length?'<div class="summary-list">'+topExpenses.map(e=>'<div class="summary-line"><span>'+esc(e.description||e.category||"مصروف")+'<small class="sub-line">'+esc(e.category||"عام")+'</small></span><strong class="negative">'+money(e.amount)+'</strong></div>').join("")+'</div>':empty("لا توجد مصروفات مسجلة."))+'</section></div>'+liquidity;
  }

  function renderAdminCustodyPanel() {
    const closures=(adminCustodyMonthlyClosures||[]).slice(0,12);
    const closureRows=closures.map(row=>{
      const label=row.status==="closed"?"مغلق ومعتمد":(row.status==="prepared"?"ينتظر اعتمادك":"أعيد فتحه");
      const action=row.status==="prepared"
        ? '<button class="btn btn-primary btn-small" data-action="approve-custody-month-close" data-month="'+esc(String(row.month_start).slice(0,7))+'">اعتماد التقفيل</button>'
        : (row.status==="closed"?'<button class="btn btn-outline btn-small" data-action="reopen-custody-month-close" data-month="'+esc(String(row.month_start).slice(0,7))+'">إعادة فتح بمبرر</button>':"");
      return '<article class="data-card"><div class="data-card-head"><strong>'+esc(String(row.month_start).slice(0,7))+'</strong><strong>'+esc(label)+'</strong></div><div class="data-card-grid"><div class="data-cell"><span>الرصيد المحاسبي</span><strong>'+money(row.book_balance)+'</strong></div><div class="data-cell"><span>الرصيد الفعلي</span><strong>'+money(row.actual_balance)+'</strong></div><div class="data-cell"><span>الفرق</span><strong class="'+(Number(row.difference)<0?"negative":(Number(row.difference)>0?"positive":""))+'">'+(Number(row.difference)>0?"+":"")+money(row.difference)+'</strong></div></div><div class="card-actions">'+action+'</div></article>';
    }).join("");
    const rows=(adminCustodyWorkspace.custody_movements||[]).slice(0,12);
    const movementRows=rows.map(m=>{
      const positive=m.movement_type==="funding"||m.movement_type==="return";
      const label=m.source_type==="employee_advance"?"سلفة موظف":(m.movement_type==="funding"?"تسليم / زيادة عهدة":(m.movement_type==="return"?"استرداد للخزنة":"مصروف فعلي"));
      return '<div class="summary-line"><span>'+dateText(m.movement_date)+' · '+esc(label)+'<small class="sub-line">'+esc(m.description||"")+'</small></span><strong class="'+(positive?"positive":"negative")+'">'+(positive?"+":"−")+money(m.amount)+'</strong></div>';
    }).join("");
    return '<div class="kpi-grid section-gap">'+
      kpi("إجمالي العهد",money(adminCustodyWorkspace.funding_total||0),"إجمالي مبالغ تغذية العهدة","blue")+
      kpi("إجمالي المبلغ المنصرف",money(adminCustodyWorkspace.expenses_total||0),"المصروفات فقط دون السلف","red")+
      kpi("إجمالي السلف",money(adminCustodyWorkspace.advances_total||0),"سلف الموظفين المخصومة من العهدة","gold")+
      kpi("إجمالي المنصرف + السلف",money(adminCustodyWorkspace.disbursed_total||0),"إجمالي ما تم استهلاكه من العهدة","red")+
      '</div>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>عهدة المصروفات — AN</h3><p class="panel-note">إجمالي المنصرف يعرض المصروفات فقط، وإجمالي المنصرف + السلف يجمع المصروفات والسلف المخصومة من العهدة. الرصيد الحالي يظهر بجوار العنوان.</p></div><strong>'+money(adminCustodyWorkspace.custody_balance||0)+'</strong></div>'+
      '<form id="adminCustodyForm" class="form-grid"><label>نوع الحركة<select name="operation" required><option value="funding">زيادة / تسليم مبلغ للعهدة</option><option value="return">استرداد مبلغ من العهدة إلى الخزنة</option></select></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label class="full">البيان<input name="description" maxlength="300" required placeholder="مثال: تغذية عهدة AN لمصروفات الشهر"></label><div class="full"><button class="btn btn-primary" type="submit">حفظ حركة العهدة</button></div></form>'+
      '<div class="summary-list section-gap">'+(movementRows||'<p class="muted">لا توجد حركات عهدة مسجلة.</p>')+'</div></section>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>اعتماد التقفيل الشهري لعهدة AN</h3><p class="panel-note">عبده يجهز التقفيل، وأنت تعتمد الإغلاق النهائي. الشهر المغلق لا يُفتح إلا بصلاحيتك مع تسجيل مبرر.</p></div></div>'+
      (closureRows?'<div class="data-list">'+closureRows+'</div>':empty("لا توجد تقفيلات شهرية مجهزة حتى الآن."))+'</section>';
  }

  function renderCarsManagement() {
    const available=(state.cars||[]).filter(car=>!isSoldCar(car));
    const sold=(state.cars||[]).filter(isSoldCar);
    const actions='<button class="btn btn-primary btn-small" data-action="buy-car">+ شراء سيارة</button><button class="btn btn-outline btn-small" data-action="sell-car">+ بيع سيارة</button>';
    return heading("السيارات","عمليتان منفصلتان: سجّل الشراء أولاً، ثم اختر السيارة نفسها عند تسجيل البيع.",actions)+
      '<section class="panel section-gap"><div class="partner-balance-head"><div><h3>السيارات المتاحة للبيع</h3><p class="panel-note">هذه السيارات لم يتم تسجيل بيعها بعد، ويمكن اختيارها من نموذج البيع.</p></div>'+badge(available.length+" سيارة","gold")+'</div>'+
      (available.length?'<div class="data-list">'+available.map(carCard).join("")+'</div>':empty("لا توجد سيارات متاحة للبيع. استخدم زر شراء سيارة لإضافة سيارة جديدة."))+'</section>'+
      '<section class="panel section-gap"><div class="partner-balance-head"><div><h3>سجل السيارات المباعة</h3><p class="panel-note">سجلات البيع مرتبطة بالسيارات الأصلية، ولا يتم إنشاء نسخة أخرى من السيارة.</p></div>'+badge(sold.length+" سيارة","ok")+'</div>'+
      (sold.length?'<div class="data-list">'+sold.map(carCard).join("")+'</div>':empty("لا توجد سيارات مسجلة كمباعة بعد."))+'</section>';
  }

  function selectedExpenseLedgerMonth(){return /^\d{4}-\d{2}$/.test(expenseLedgerMonth)?expenseLedgerMonth:cairoMonthKey();}
  function expenseMonthTitle(monthKey){
    const match=/^(\d{4})-(\d{2})$/.exec(monthKey||"");
    if(!match)return monthKey||"";
    return new Intl.DateTimeFormat("ar-EG",{month:"long",year:"numeric",timeZone:"UTC"}).format(new Date(Date.UTC(Number(match[1]),Number(match[2])-1,15)));
  }
  function expenseMonthNavigator(monthKey){
    return '<div class="expense-month-navigator"><button type="button" class="btn btn-outline btn-small" data-expense-month-step="-1">‹ السابق</button><label class="expense-month-current">الشهر المعروض<input id="expenseLedgerMonth" type="month" value="'+esc(monthKey)+'"></label><button type="button" class="btn btn-outline btn-small" data-expense-month-step="1">التالي ›</button></div>';
  }
  function shiftExpenseLedgerMonth(step){
    const match=/^(\d{4})-(\d{2})$/.exec(selectedExpenseLedgerMonth());
    const date=new Date(Date.UTC(Number(match[1]),Number(match[2])-1+Number(step),1));
    expenseLedgerMonth=date.getUTCFullYear()+"-"+String(date.getUTCMonth()+1).padStart(2,"0");
  }
  function renderAdminExpenses(){
    const month=selectedExpenseLedgerMonth();
    const all=(state.expenses||[]).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const match=/^(\d{4})-(\d{2})$/.exec(month);
    const year=match?match[1]:String(cairoToday()).slice(0,4);
    const monthNumber=match?match[2]:String(cairoToday()).slice(5,7);
    const selectedDay=expenseLedgerDay?String(expenseLedgerDay).slice(8,10):"";
    const daysInMonth=new Date(Number(year),Number(monthNumber),0).getDate();
    const years=[...new Set(all.map(x=>String(x.date||"").slice(0,4)).filter(y=>/^\d{4}$/.test(y)))].sort((a,b)=>b.localeCompare(a));
    if(!years.includes(year))years.unshift(year);
    const yearOptions=years.map(y=>'<option value="'+esc(y)+'"'+(y===year?' selected':'')+'>'+esc(y)+'</option>').join("");
    const monthNames=["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const monthOptions=monthNames.map((name,i)=>{const v=String(i+1).padStart(2,"0");return '<option value="'+v+'"'+(v===monthNumber?' selected':'')+'>'+name+'</option>';}).join("");
    const dayOptions='<option value="">كل أيام الشهر</option>'+Array.from({length:daysInMonth},(_,i)=>{const d=String(i+1).padStart(2,"0");return '<option value="'+d+'"'+(d===selectedDay?' selected':'')+'>'+(i+1)+'</option>';}).join("");
    const periodRows=all.filter(x=>String(x.date||"").slice(0,7)===month&&(!expenseLedgerDay||String(x.date||"").slice(0,10)===expenseLedgerDay));
    const q=($("globalSearch").value||"").trim().toLowerCase();
    const rows=q?periodRows.filter(item=>Object.values(item).some(v=>String(v==null?"":v).toLowerCase().includes(q))):periodRows;
    const total=periodRows.reduce((sum,x)=>sum+amount(x.amount),0);
    const categories=[...new Set(periodRows.map(x=>String(x.category||"غير مصنف")))].sort();
    const breakdown=categories.map(category=>'<div class="summary-line"><span>'+esc(category)+' · '+periodRows.filter(x=>String(x.category||"غير مصنف")===category).length+' حركة</span><strong>'+money(periodRows.filter(x=>String(x.category||"غير مصنف")===category).reduce((sum,x)=>sum+amount(x.amount),0))+'</strong></div>').join("");
    const periodTitle=expenseLedgerDay?expenseLedgerDay:expenseMonthTitle(month);
    const add='<button class="btn btn-primary btn-small" data-action="add" data-collection="expenses">+ إضافة مصروف</button>';
    return heading("مصروفات التشغيل","اختر السنة والشهر واليوم لعرض المصروفات المسجلة في الفترة المطلوبة.",add)+
      '<section class="panel section-gap"><h3>كشف المصروفات — '+esc(periodTitle)+'</h3><div class="form-grid three"><label>السنة<select id="expenseFilterYear" class="search-input">'+yearOptions+'</select></label><label>الشهر<select id="expenseFilterMonth" class="search-input">'+monthOptions+'</select></label><label>يوم محدد<select id="expenseFilterDay" class="search-input">'+dayOptions+'</select></label></div><div class="kpi-grid section-gap">'+kpi("إجمالي المصروفات",money(total),periodRows.length+" مصروف مسجل","red")+kpi("عدد المصروفات",periodRows.length,"الحركات في الفترة المحددة","")+'</div><div class="summary-list section-gap">'+(breakdown||'<p class="muted">لا توجد مصروفات مسجلة في الفترة المحددة.</p>')+'</div></section>'+
      (rows.length?'<div class="data-list">'+rows.map(expenseCard).join("")+'</div>':empty(q?"لا توجد مصروفات مطابقة للبحث في الفترة المحددة.":"لا توجد مصروفات مسجلة في الفترة المحددة."));
  }
  function renderCollection(collection, title, subtitle, renderer) {
    const q = ($("globalSearch").value || "").trim().toLowerCase();
    let items = (state[collection] || []).slice().sort((a,b)=>String(b.date||b.dueDate||"").localeCompare(String(a.date||a.dueDate||"")));
    if (q) items = items.filter(item => Object.values(item).some(v => String(v == null ? "" : v).toLowerCase().includes(q)));
    const add = '<button class="btn btn-primary btn-small" data-action="add" data-collection="' + collection + '">+ إضافة</button>';
    return heading(title,subtitle,add) + listMarkup(items,renderer,"لا توجد سجلات مطابقة. استخدم زر إضافة لإنشاء سجل جديد.");
  }

  function renderInstallmentsTab() {
    const query=($("globalSearch").value||"").trim().toLowerCase();
    const cars=(state.cars||[]).filter(car=>isSoldCar(car)&&Array.isArray(car.installments)&&car.installments.length>0&&carRemaining(car)>0)
      .filter(car=>!query||[car.customer,car.model,car.chassis,car.phone].some(value=>String(value||"").toLowerCase().includes(query)));
    const totalRemaining=cars.reduce((sum,car)=>sum+carRemaining(car),0);
    let remainingInstallmentCount=0;
    const scheduleCards=cars.map(car=>{
      let paidForSchedule=Math.max(0,carPaid(car)-amount(car.saleInitialPayment));
      const rows=car.installments.map((entry,index)=>{
        const installmentAmount=amount(entry&&entry.amount);
        const paid=Math.min(installmentAmount,paidForSchedule);
        paidForSchedule=Math.max(0,paidForSchedule-paid);
        const remaining=Math.max(0,installmentAmount-paid);
        const dueDate=String(entry&&entry.dueDate||"");
        const isLate=remaining>0&&dueDate&&dueDate<today();
        return {index:index+1,amount:installmentAmount,paid,remaining,dueDate,isLate};
      });
      const openRows=rows.filter(row=>row.remaining>0);
      remainingInstallmentCount+=openRows.length;
      const lateRows=openRows.filter(row=>row.isLate);
      const scheduleRemaining=rows.reduce((sum,row)=>sum+row.remaining,0);
      return '<article class="data-card installment-group-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة")+'</div><div class="data-card-sub">العميل: '+esc(car.customer||"غير محدد")+' · '+(car.phone?'هاتف '+esc(car.phone):'لا يوجد هاتف مسجل')+'</div></div>'+badge(openRows.length+' دفعة متبقية',lateRows.length?'warn':(openRows.length?'gold':'ok'))+'</div><div class="data-card-grid"><div class="data-cell"><span>سعر البيع</span><strong>'+money(car.salePrice)+'</strong></div><div class="data-cell"><span>إجمالي المسدد</span><strong class="positive">'+money(carPaid(car))+'</strong></div><div class="data-cell"><span>متبقي السيارة</span><strong class="negative">'+money(carRemaining(car))+'</strong></div><div class="data-cell"><span>دفعات متأخرة</span><strong class="'+(lateRows.length?'negative':'positive')+'">'+lateRows.length+'</strong></div></div><div class="installment-schedule-list">'+rows.map(row=>'<div class="installment-schedule-item"><div><strong>الدفعة '+row.index+'</strong><small>'+(row.dueDate?'الاستحقاق '+dateText(row.dueDate):'بدون تاريخ استحقاق')+'</small></div><div class="installment-schedule-values"><strong>'+money(row.amount)+'</strong><span class="'+(row.remaining>0?'negative':'positive')+'">'+(row.remaining>0?'متبقي '+money(row.remaining):'تم السداد')+'</span></div>'+badge(row.remaining<=0?'مسدد':(row.isLate?'متأخر':'قادم'),row.remaining<=0?'ok':(row.isLate?'warn':'gold'))+'</div>').join("")+'</div><div class="summary-line"><span>المتبقي حسب جدول الدفعات</span><strong class="'+(scheduleRemaining>0?'negative':'positive')+'">'+money(scheduleRemaining)+'</strong></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit-car-sale" data-id="'+esc(car.id)+'">فتح السيارة وتسجيل دفعة</button></div></article>';
    }).join("");
    return '<div class="kpi-grid">'+kpi("سيارات بالتقسيط",cars.length,"لها دفعات غير مسددة","")+kpi("إجمالي المتبقي بالأقساط",money(totalRemaining),"من سجل بيع السيارات","red")+kpi("إجمالي الدفعات المتبقية",remainingInstallmentCount,"يشمل الدفعات المسددة وغير المسددة","")+'</div>'+(scheduleCards?'<div class="data-list">'+scheduleCards+'</div>':empty(query?"لا توجد سيارات بالتقسيط مطابقة للبحث.":"لا توجد أقساط سيارات مفتوحة حالياً."));
  }

  function renderCarBalancesInDebts() {
    const query=($("globalSearch").value||"").trim().toLowerCase();
    const cars=(state.cars||[]).filter(car=>isSoldCar(car)&&(!Array.isArray(car.installments)||car.installments.length===0)&&carRemaining(car)>0)
      .filter(car=>!query||[car.customer,car.model,car.chassis,car.phone].some(value=>String(value||"").toLowerCase().includes(query)));
    const total=cars.reduce((sum,car)=>sum+carRemaining(car),0);
    const cards=cars.map(car=>'<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة")+'</div><div class="data-card-sub">العميل: '+esc(car.customer||"غير محدد")+' · '+(car.phone?'هاتف '+esc(car.phone):'لا يوجد هاتف مسجل')+'</div></div>'+badge("متبقي من ثمن السيارة","warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>سعر البيع</span><strong>'+money(car.salePrice)+'</strong></div><div class="data-cell"><span>المدفوع</span><strong class="positive">'+money(carPaid(car))+'</strong></div><div class="data-cell"><span>المتبقي</span><strong class="negative">'+money(carRemaining(car))+'</strong></div><div class="data-cell"><span>حالة الأوراق</span><strong>بانتظار استكمال السداد</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit-car-sale" data-id="'+esc(car.id)+'">فتح سجل البيع وتسجيل السداد</button></div></article>').join("");
    return '<section class="panel section-gap"><div class="partner-balance-head"><div><h3>متبقي ثمن السيارات المباعة</h3><p class="panel-note">تظهر هنا السيارات التي لها رصيد مستحق غير مقسم إلى أقساط. عند اكتمال التحصيل تختفي تلقائياً من المستحقات المفتوحة، ويظل سجل البيع محفوظاً.</p></div>'+badge(cars.length+" سيارة",cars.length?"gold":"ok")+'</div><div class="kpi-grid">'+kpi("إجمالي متبقي السيارات",money(total),"بدون جداول أقساط","red")+'</div>'+(cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد سيارات عليها مبالغ متبقية خارج نظام الأقساط."))+'</section>';
  }

  function trafficInvoiceTotals(invoice) {
    const collections=Array.isArray(invoice.collections)?invoice.collections:[];
    const costPayments=Array.isArray(invoice.costPayments)?invoice.costPayments:[];
    const collected=collections.reduce((sum,p)=>sum+amount(p.amount),0);
    const costPaid=costPayments.reduce((sum,p)=>sum+amount(p.amount),0);
    return {collected,costPaid,receivable:Math.max(0,amount(invoice.customerAmount)-collected),costPayable:Math.max(0,amount(invoice.actualCost)-costPaid),profit:amount(invoice.customerAmount)-amount(invoice.actualCost)};
  }
  function trafficInvoiceRealizedProfit(invoice, throughDate) {
    const customerAmount=amount(invoice&&invoice.customerAmount);
    const actualCost=amount(invoice&&invoice.actualCost);
    const collected=(Array.isArray(invoice&&invoice.collections)?invoice.collections:[])
      .filter(payment=>!throughDate||String(payment.date||"")<=String(throughDate))
      .reduce((sum,payment)=>sum+amount(payment.amount),0);
    // Traffic-invoice receipts recover the invoice cost first. Only the excess
    // collected above cost is recognized as realized profit, capped at the invoice margin.
    return Math.min(Math.max(0,customerAmount-actualCost),Math.max(0,Math.min(customerAmount,collected)-actualCost));
  }
  function trafficInvoiceRealizedProfitForPeriod(startDate,endDate) {
    const beforeDate=new Date(String(startDate)+"T12:00:00");
    beforeDate.setDate(beforeDate.getDate()-1);
    const beforeKey=beforeDate.getFullYear()+"-"+String(beforeDate.getMonth()+1).padStart(2,"0")+"-"+String(beforeDate.getDate()).padStart(2,"0");
    return (state.trafficInvoices||[]).reduce((sum,invoice)=>
      sum+trafficInvoiceRealizedProfit(invoice,endDate)-trafficInvoiceRealizedProfit(invoice,beforeKey),0);
  }
  function renderTrafficInvoices() {
    const invoices=(state.trafficInvoices||[]).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const totals=invoices.reduce((sum,item)=>{const t=trafficInvoiceTotals(item);sum.revenue+=amount(item.customerAmount);sum.cost+=amount(item.actualCost);sum.profit+=t.profit;sum.collected+=t.collected;sum.costPaid+=t.costPaid;sum.receivable+=t.receivable;sum.costPayable+=t.costPayable;return sum;},{revenue:0,cost:0,profit:0,collected:0,costPaid:0,receivable:0,costPayable:0});
    const query=String(($("globalSearch").value||"")).trim().toLowerCase();
    const renderInvoiceCard = invoice => {
      const t=trafficInvoiceTotals(invoice),id=String(invoice.id);
      const collectForm=trafficInvoiceOpenId===id+":collect" ? '<form class="panel section-gap form-grid two" data-traffic-invoice-action="collect" data-invoice-id="'+esc(id)+'"><h4 class="full">تسجيل تحصيل من '+esc(invoice.customer)+'</h4><label>مبلغ التحصيل<input name="amount" type="number" min="0.01" max="'+t.receivable.toFixed(2)+'" step="0.01" required></label><label>تاريخ التحصيل<input name="date" type="date" value="'+today()+'" required></label><label>طريقة التحصيل<select name="method"><option value="cash">نقداً</option><option value="bank_transfer">تحويل بنكي</option><option value="check">شيك</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label><label>رقم الإيصال<input name="reference" maxlength="120"></label><label class="full">ملاحظات<input name="notes" maxlength="300"></label><div class="full card-actions"><button class="btn btn-primary" type="submit">تأكيد التحصيل</button><button class="btn btn-outline" type="button" data-action="traffic-invoice-close">إلغاء</button></div></form>' : "";
      const costForm=trafficInvoiceOpenId===id+":cost" ? '<form class="panel section-gap form-grid two" data-traffic-invoice-action="cost" data-invoice-id="'+esc(id)+'"><h4 class="full">تسجيل سداد تكلفة الفاتورة</h4><label>مبلغ السداد<input name="amount" type="number" min="0.01" max="'+t.costPayable.toFixed(2)+'" step="0.01" required></label><label>تاريخ السداد<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الدفع<select name="method"><option value="cash">نقداً من الخزينة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label>رقم الإيصال<input name="reference" maxlength="120"></label><label class="full">ملاحظات<input name="notes" maxlength="300"></label><div class="full card-actions"><button class="btn btn-primary" type="submit">تأكيد سداد التكلفة</button><button class="btn btn-outline" type="button" data-action="traffic-invoice-close">إلغاء</button></div></form>' : "";
      const collectionHistory=(Array.isArray(invoice.collections)?invoice.collections:[]).map(p=>'<div class="summary-line"><span>تحصيل '+dateText(p.date)+' · '+esc(p.reference||"بدون إيصال")+'</span><strong class="positive">'+money(p.amount)+'</strong></div>'+(p.transactionId?'<button class="btn btn-danger btn-small" data-action="traffic-invoice-reverse-payment" data-id="'+esc(id)+'" data-payment-id="'+esc(p.id)+'" data-kind="collect">عكس التحصيل</button>':"")).join("");
      const settlementHistory=(Array.isArray(invoice.costPayments)?invoice.costPayments:[]).map(p=>'<div class="summary-line"><span>سداد تكلفة '+dateText(p.date)+' · '+esc(p.reference||"بدون إيصال")+'</span><strong class="negative">'+money(p.amount)+'</strong></div>'+(p.transactionId?'<button class="btn btn-danger btn-small" data-action="traffic-invoice-reverse-payment" data-id="'+esc(id)+'" data-payment-id="'+esc(p.id)+'" data-kind="cost">عكس السداد</button>':"")).join("");
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(invoice.customer||"عميل غير محدد")+'</div><div class="data-card-sub">'+(invoice.invoiceNumber?'فاتورة رقم '+esc(invoice.invoiceNumber)+' · ':"")+(invoice.date?esc(String(invoice.date).split("-").reverse().join("/")):"—")+' · '+esc(invoice.description||"فاتورة مرورية")+'</div></div>'+badge(t.receivable<=0.005?"محصلة بالكامل":"مستحق للمعرض",t.receivable<=0.005?"ok":"gold")+'</div><div class="data-card-grid"><div class="data-cell"><span>المبلغ على العميل</span><strong>'+money(invoice.customerAmount)+'</strong></div><div class="data-cell"><span>التكلفة الفعلية</span><strong>'+money(invoice.actualCost)+'</strong></div><div class="data-cell"><span>صافي الربح</span><strong class="'+(t.profit>=0?"positive":"negative")+'">'+money(t.profit)+'</strong></div><div class="data-cell"><span>المحصل فعليًا</span><strong class="positive">'+money(t.collected)+'</strong></div><div class="data-cell"><span>متبقي على العميل</span><strong class="negative">'+money(t.receivable)+'</strong></div><div class="data-cell"><span>التكلفة المسددة</span><strong>'+money(t.costPaid)+'</strong></div><div class="data-cell"><span>تكلفة غير مسددة</span><strong class="negative">'+money(t.costPayable)+'</strong></div></div><div class="card-actions">'+(t.receivable>0.005?'<button class="btn btn-primary btn-small" data-action="traffic-invoice-collect" data-id="'+esc(id)+'">تسجيل تحصيل</button>':"")+(t.costPayable>0.005?'<button class="btn btn-outline btn-small" data-action="traffic-invoice-cost" data-id="'+esc(id)+'">سداد تكلفة</button>':"")+'</div>'+(collectionHistory?'<details class="section-gap"><summary>سجل تحصيلات العميل</summary><div class="summary-list">'+collectionHistory+'</div></details>':"")+(settlementHistory?'<details class="section-gap"><summary>سجل سداد التكلفة</summary><div class="summary-list">'+settlementHistory+'</div></details>':"")+collectForm+costForm+'</article>';
    };
    const filteredInvoices=invoices.filter(x=>!query||[x.invoiceNumber,x.customer,x.description,x.notes].some(v=>String(v||"").toLowerCase().includes(query)));
    const archiveDates=invoices.flatMap(x=>[x.date,...(x.collections||[]).map(p=>p.date),...(x.costPayments||[]).map(p=>p.date)]).map(x=>String(x||"").slice(0,10)).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x));
    const latestArchiveDate=archiveDates.slice().sort().reverse()[0]||today();
    const archiveYears=[...new Set(archiveDates.map(x=>x.slice(0,4)))].sort().reverse();
    if(!archiveYears.length)archiveYears.push(today().slice(0,4));
    if(!trafficInvoiceArchiveYear||!archiveYears.includes(trafficInvoiceArchiveYear))trafficInvoiceArchiveYear=latestArchiveDate.slice(0,4);
    const selectedYear=trafficInvoiceArchiveYear;
    if(trafficInvoiceArchiveMonth===null)trafficInvoiceArchiveMonth=latestArchiveDate.slice(5,7);
    const selectedMonthNumber=String(trafficInvoiceArchiveMonth||"");
    if(trafficInvoiceArchiveDay&&!selectedMonthNumber)trafficInvoiceArchiveDay="";
    const selectedDay=String(trafficInvoiceArchiveDay||"");
    const archiveDateMatches=value=>{
      const date=String(value||"").slice(0,10);
      if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date.slice(0,4)!==selectedYear)return false;
      if(selectedMonthNumber&&date.slice(5,7)!==selectedMonthNumber)return false;
      if(selectedDay&&date.slice(8,10)!==selectedDay)return false;
      return true;
    };
    const selectedInvoices=filteredInvoices.filter(x=>archiveDateMatches(x.date));
    const summaryMonthNumber=selectedMonthNumber||latestArchiveDate.slice(5,7);
    const selectedMonth=selectedYear+"-"+summaryMonthNumber;
    const monthStart=selectedMonth+"-01";
    const monthYear=Number(selectedMonth.slice(0,4)),monthNumber=Number(selectedMonth.slice(5,7));
    const monthEnd=monthYear+"-"+String(monthNumber).padStart(2,"0")+"-"+String(new Date(monthYear,monthNumber,0).getDate()).padStart(2,"0");
    const monthIssued=invoices.filter(x=>String(x.date||"").startsWith(selectedMonth));
    const monthTotals=monthIssued.reduce((sum,item)=>{
      const t=trafficInvoiceTotals(item);
      const monthCollected=(item.collections||[]).filter(p=>String(p.date||"")>=monthStart&&String(p.date||"")<=monthEnd).reduce((v,p)=>v+amount(p.amount),0);
      const monthCostPaid=(item.costPayments||[]).filter(p=>String(p.date||"")>=monthStart&&String(p.date||"")<=monthEnd).reduce((v,p)=>v+amount(p.amount),0);
      const collectedByMonthEnd=(item.collections||[]).filter(p=>String(p.date||"")<=monthEnd).reduce((v,p)=>v+amount(p.amount),0);
      const paidByMonthEnd=(item.costPayments||[]).filter(p=>String(p.date||"")<=monthEnd).reduce((v,p)=>v+amount(p.amount),0);
      sum.count++;sum.revenue+=amount(item.customerAmount);sum.cost+=amount(item.actualCost);sum.profit+=t.profit;
      sum.monthCollected+=monthCollected;sum.monthCostPaid+=monthCostPaid;
      sum.endReceivable+=Math.max(0,amount(item.customerAmount)-collectedByMonthEnd);
      sum.endCostPayable+=Math.max(0,amount(item.actualCost)-paidByMonthEnd);
      sum.currentCollected+=t.collected;sum.currentCostPaid+=t.costPaid;
      sum.currentReceivable+=t.receivable;sum.currentCostPayable+=t.costPayable;
      return sum;
    },{count:0,revenue:0,cost:0,profit:0,monthCollected:0,monthCostPaid:0,endReceivable:0,endCostPayable:0,currentCollected:0,currentCostPaid:0,currentReceivable:0,currentCostPayable:0});
    const monthNames=["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const yearOptions=archiveYears.map(y=>'<option value="'+esc(y)+'"'+(y===selectedYear?' selected':'')+'>'+esc(y)+'</option>').join("");
    const monthOptions='<option value="">كل شهور السنة</option>'+monthNames.map((name,i)=>{const v=String(i+1).padStart(2,"0");return '<option value="'+v+'"'+(v===selectedMonthNumber?' selected':'')+'>'+name+'</option>';}).join("");
    const daysInMonth=selectedMonthNumber?new Date(Number(selectedYear),Number(selectedMonthNumber),0).getDate():31;
    const dayOptions='<option value="">كل أيام '+(selectedMonthNumber?'الشهر':'السنة')+'</option>'+Array.from({length:daysInMonth},(_,i)=>{const d=String(i+1).padStart(2,"0");return '<option value="'+d+'"'+(d===selectedDay?' selected':'')+'>'+(i+1)+'</option>';}).join("");
    const monthLabel=new Intl.DateTimeFormat("ar-EG",{month:"long",year:"numeric"}).format(new Date(selectedMonth+"-01T12:00:00"));
    const archivePeriodLabel=selectedDay?selectedDay+"/"+selectedMonthNumber+"/"+selectedYear:(selectedMonthNumber?monthLabel:"سنة "+selectedYear);
    // عرض مستقل للأرصدة المفتوحة الحالية؛ لا ينشئ حركات ولا يغيّر بيانات أو معادلات.
    const openReceivables=invoices.filter(item=>trafficInvoiceTotals(item).receivable>0.005);
    const openCostPayables=invoices.filter(item=>trafficInvoiceTotals(item).costPayable>0.005);
    const openBalanceCard=(item,side)=>{
      const t=trafficInvoiceTotals(item),date=String(item.date||"—"),period=/^\d{4}-\d{2}/.test(date)?new Intl.DateTimeFormat("ar-EG",{month:"long",year:"numeric"}).format(new Date(date.slice(0,7)+"-01T12:00:00")):"غير محدد";
      const receivable=side==="customer",party=receivable?(item.customer||"عميل غير محدد"):"محمود الوكيل";
      const total=receivable?amount(item.customerAmount):amount(item.actualCost),paid=receivable?t.collected:t.costPaid,remaining=receivable?t.receivable:t.costPayable;
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(party)+'</div><div class="data-card-sub">'+(item.invoiceNumber?"فاتورة رقم "+esc(item.invoiceNumber)+" · ":"")+esc(item.description||"فاتورة مرورية")+'</div></div>'+badge(receivable?"مستحق للمعرض":"مستحق لمحمود","gold")+'</div><div class="data-card-grid"><div class="data-cell"><span>تاريخ الفاتورة</span><strong>'+dateText(date)+'</strong></div><div class="data-cell"><span>الشهر الأصلي</span><strong>'+esc(period)+'</strong></div><div class="data-cell"><span>إجمالي الفاتورة</span><strong>'+money(total)+'</strong></div><div class="data-cell"><span>'+(receivable?"المحصل":"المسدّد")+' فعليًا</span><strong class="positive">'+money(paid)+'</strong></div><div class="data-cell"><span>المتبقي الحالي</span><strong class="negative">'+money(remaining)+'</strong></div></div></article>';
    };
    const openBalancesLedger='<section class="panel section-gap"><div class="data-card-head"><div><h3>سجل الأرصدة المفتوحة — الوضع الحالي</h3><p class="panel-note">يعرض تلقائيًا كل الفواتير التي ما زال عليها رصيد الآن، بصرف النظر عن فلاتر أرشيف الحركة. تاريخ الفاتورة وشهرها الأصلي محفوظان للرجوع إليهما. هذا عرض فقط ولا يضيف أو يعدّل أي حركة مالية.</p></div></div><div class="grid-two"><section><h4>مبالغ مستحقة للمعرض عند العملاء</h4><div class="kpi-grid">'+kpi("إجمالي المتبقي على العملاء",money(openReceivables.reduce((sum,item)=>sum+trafficInvoiceTotals(item).receivable,0)),openReceivables.length+" فاتورة مفتوحة","gold")+'</div><div class="data-list">'+(openReceivables.length?openReceivables.map(item=>openBalanceCard(item,"customer")).join(""):empty("لا توجد مبالغ مفتوحة على العملاء."))+'</div></section><section><h4>مبالغ مستحقة لمحمود الوكيل</h4><div class="kpi-grid">'+kpi("إجمالي المتبقي لمحمود",money(openCostPayables.reduce((sum,item)=>sum+trafficInvoiceTotals(item).costPayable,0)),openCostPayables.length+" فاتورة مفتوحة","gold")+'</div><div class="data-list">'+(openCostPayables.length?openCostPayables.map(item=>openBalanceCard(item,"supplier")).join(""):empty("لا توجد مبالغ مفتوحة لمحمود الوكيل."))+'</div></section></div></section>';
    const archiveControls='<div class="panel section-gap"><div class="data-card-head"><div><h3>أرشيف الفواتير والحركة اليومية</h3><p class="panel-note">اختر السنة أو الشهر أو اليوم لعرض إصدار الفواتير وتحصيلات العملاء وسداد المورد في تواريخها الفعلية.</p></div></div><div class="form-grid three"><label>السنة<select id="trafficInvoiceArchiveYear" class="search-input">'+yearOptions+'</select></label><label>الشهر<select id="trafficInvoiceArchiveMonth" class="search-input">'+monthOptions+'</select></label><label>يوم محدد<select id="trafficInvoiceArchiveDay" class="search-input" '+(selectedMonthNumber?'':'disabled')+'>'+dayOptions+'</select></label></div></div>';
    const monthActivity='<section class="panel section-gap"><h3>حركة '+esc(monthLabel)+' فقط</h3><div class="kpi-grid">'+kpi("عدد الفواتير",String(monthTotals.count),"الفواتير الصادرة خلال الشهر","blue")+kpi("إجمالي تكلفة الفواتير",money(monthTotals.cost),"تكلفة فواتير هذا الشهر","red")+kpi("تحصيلات الشهر",money(monthTotals.monthCollected),"ما تم قبضه خلال الشهر","green")+kpi("مدفوعات محمود خلال الشهر",money(monthTotals.monthCostPaid),"ما تم سداده خلال الشهر","red")+'</div><div class="summary-line"><span>متبقي العملاء بنهاية الشهر</span><strong>'+money(monthTotals.endReceivable)+'</strong></div><div class="summary-line"><span>متبقي مستحق لمحمود بنهاية الشهر</span><strong>'+money(monthTotals.endCostPayable)+'</strong></div><p class="panel-note">الأرصدة بنهاية الشهر محسوبة من دفعات وتحصيلات فواتير هذا الشهر حتى آخر يوم فيه فقط.</p></section>';
    const currentPosition='<section class="panel section-gap"><h3>الوضع الحالي لفواتير '+esc(monthLabel)+'</h3><div class="kpi-grid">'+kpi("إجمالي ما تم تحصيله حتى الآن",money(monthTotals.currentCollected),"بما في ذلك التحصيلات اللاحقة","green")+kpi("إجمالي ما تم سداده لمحمود",money(monthTotals.currentCostPaid),"بما في ذلك السداد اللاحق","red")+kpi("المتبقي الحالي على العملاء",money(monthTotals.currentReceivable),"الرصيد القائم الآن","gold")+kpi("المتبقي الحالي لمحمود",money(monthTotals.currentCostPayable),"الرصيد القائم الآن","gold")+'</div></section>';
    const archiveSummary=selectedMonthNumber?monthActivity+currentPosition:"";
    const collectionOptions=invoices.filter(x=>trafficInvoiceTotals(x).receivable>0.005).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.invoiceNumber?("فاتورة "+x.invoiceNumber+" — "):"")+esc(x.customer||"عميل")+' · متبقي '+money(trafficInvoiceTotals(x).receivable)+'</option>').join("");
    const settlementOptions=invoices.filter(x=>trafficInvoiceTotals(x).costPayable>0.005).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.invoiceNumber?("فاتورة "+x.invoiceNumber+" — "):"")+esc(x.customer||"عميل")+' · مستحق السداد '+money(trafficInvoiceTotals(x).costPayable)+'</option>').join("");
    const independentForms='<div class="grid-two section-gap">'+
      '<section class="panel"><h3>تحصيل من العميل</h3><p class="panel-note">عملية مستقلة تمامًا عن سداد المورد. اختر الفاتورة وسجّل ما قبضته فعليًا فقط.</p><form class="form-grid" data-traffic-invoice-action="collect"><label class="full">الفاتورة<select name="invoiceId" required '+(collectionOptions?"":"disabled")+'><option value="">'+(collectionOptions?"اختر الفاتورة":"لا توجد مبالغ مستحقة للتحصيل")+'</option>'+collectionOptions+'</select></label><label>مبلغ التحصيل<input name="amount" type="number" min="0.01" step="0.01" required></label><label>تاريخ التحصيل<input name="date" type="date" value="'+today()+'" required></label><label>طريقة التحصيل<select name="method"><option value="cash">نقداً</option><option value="bank_transfer">تحويل بنكي</option><option value="check">شيك</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label><label>رقم الإيصال<input name="reference" maxlength="120"></label><label class="full">ملاحظات<input name="notes" maxlength="300"></label><div class="full"><button class="btn btn-primary" type="submit" '+(collectionOptions?"":"disabled")+'>تأكيد التحصيل</button></div></form></section>'+
      '<section class="panel"><h3>سداد الفواتير المرورية</h3><p class="panel-note">عملية مستقلة عن تحصيل العميل. اختر الفاتورة وسجّل المبلغ الذي دفعته لمحمود فعليًا.</p><form class="form-grid" data-traffic-invoice-action="cost"><label class="full">الفاتورة<select name="invoiceId" required '+(settlementOptions?"":"disabled")+'><option value="">'+(settlementOptions?"اختر الفاتورة":"لا توجد مبالغ مستحقة للسداد")+'</option>'+settlementOptions+'</select></label><label>مبلغ السداد<input name="amount" type="number" min="0.01" step="0.01" required></label><label>تاريخ السداد<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الدفع<select name="method"><option value="cash">نقداً من الخزينة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label>رقم الإيصال<input name="reference" maxlength="120"></label><label class="full">ملاحظات<input name="notes" maxlength="300"></label><div class="full"><button class="btn btn-primary" type="submit" '+(settlementOptions?"":"disabled")+'>تأكيد السداد لمحمود</button></div></form></section></div>';
    return heading("الفواتير المرورية","سجل مستقل لكل فاتورة؛ التحصيل من العميل وسداد محمود عمليتان منفصلتان تمامًا، ولكل منهما سجل وحركة خزينة مستقلة.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      independentForms+
      '<section class="panel section-gap"><h3>تسجيل فاتورة مرورية جديدة</h3><p class="panel-note">أدخل المبلغ المطلوب من العميل والتكلفة الفعلية. لا تتغير الخزينة عند إصدار الفاتورة؛ سجّل التحصيل وسداد التكلفة كلٌ على حدة عند حدوثه.</p><form id="trafficInvoiceCreateForm" class="form-grid"><label>رقم الفاتورة (اختياري)<input name="invoiceNumber" maxlength="80"></label><label>تاريخ الفاتورة وتنفيذ الخدمة<input name="date" type="date" value="'+today()+'" required></label><label>اسم العميل<input name="customer" maxlength="140" required></label><label>بيان الخدمة<input name="description" maxlength="240" required></label><label>المبلغ المطلوب من العميل (ج.م)<input name="customerAmount" type="number" min="0.01" step="0.01" required></label><label>التكلفة الفعلية (ج.م)<input name="actualCost" type="number" min="0" step="0.01" required></label><label class="full">ملاحظات<input name="notes" maxlength="500"></label><div class="full"><button class="btn btn-primary" type="submit">حفظ الفاتورة وإثبات ربحها</button></div></form></section>'+
      '<section class="panel section-gap"><h3>ملخص الفواتير المسجلة</h3><div class="kpi-grid">'+kpi("عدد الفواتير",String(invoices.length),"إجمالي الفواتير المسجلة","blue")+kpi("إجمالي المستحق على العملاء",money(totals.revenue),"قيمة الفواتير الصادرة","blue")+kpi("إجمالي التكلفة الفعلية",money(totals.cost),"تكاليف الفواتير","red")+kpi("صافي الربح",money(totals.profit),"الإيراد ناقص التكلفة","green")+kpi("المحصل فعليًا",money(totals.collected),"لا يشمل الذمم غير المحصلة","green")+kpi("متبقي للعملاء",money(totals.receivable),"ذمم الفواتير المرورية","gold")+kpi("تكاليف لم تُسدد",money(totals.costPayable),"التزامات تكلفة قائمة","")+'</div><p class="panel-note">المبالغ المحصلة وسداد التكلفة لا تُضاف مرة أخرى إلى الأرباح؛ أثرها النقدي فقط يُسجل في دفتر الحركة والخزينة.</p></section>'+
      openBalancesLedger+archiveControls+archiveSummary+
      '<section class="panel section-gap"><h3>سجل الحركة اليومية — '+esc(archivePeriodLabel)+'</h3><p class="panel-note">كل حركة تظهر بتاريخ تنفيذها الفعلي، والتحصيل منفصل عن سداد محمود. إصدار الفاتورة يظهر في تاريخ الفاتورة المسجل.</p><div class="data-list">'+(function(){const events=[];invoices.forEach(invoice=>{const id=String(invoice.id),label=(invoice.invoiceNumber?"فاتورة رقم "+invoice.invoiceNumber+" — ":"")+String(invoice.customer||"عميل")+(invoice.description?" — "+invoice.description:"");if(archiveDateMatches(invoice.date))events.push({date:String(invoice.date),order:0,title:"إصدار الفاتورة وتسليمها للعميل",label,amount:amount(invoice.customerAmount),kind:"invoice"});(invoice.collections||[]).forEach(p=>{if(archiveDateMatches(p.date))events.push({date:String(p.date),order:1,title:"تحصيل من العميل",label,amount:amount(p.amount),meta:(p.reference?"إيصال "+p.reference:"")+(p.method?" · "+p.method:""),kind:"collect"});});(invoice.costPayments||[]).forEach(p=>{if(archiveDateMatches(p.date))events.push({date:String(p.date),order:2,title:"سداد لمحمود الوكيل",label,amount:amount(p.amount),meta:(p.reference?"إيصال "+p.reference:"")+(p.method?" · "+p.method:""),kind:"cost"});});});const days=[...new Set(events.map(e=>e.date))].sort().reverse();return days.length?days.map(day=>{const dayEvents=events.filter(e=>e.date===day).sort((a,b)=>a.order-b.order);return '<section class="panel section-gap"><h4>'+esc(day.split("-").reverse().join("/"))+' · '+dayEvents.length+' حركة</h4><div class="summary-list">'+dayEvents.map(e=>'<div class="summary-line"><span><strong>'+esc(e.title)+'</strong><br>'+esc(e.label)+(e.meta?"<br>"+esc(e.meta):"")+'</span><strong class="'+(e.kind==="collect"?"positive":(e.kind==="cost"?"negative":""))+'">'+money(e.amount)+'</strong></div>').join("")+'</div></section>';}).join(""):empty("لا توجد حركات مسجلة في هذا الشهر.")})()+'</div></section>'+'<section class="panel section-gap"><h3>تفاصيل فواتير الفترة المحددة</h3><div class="data-list">'+(selectedInvoices.length?selectedInvoices.map(renderInvoiceCard).join(""):empty("لا توجد فواتير صادرة في هذا الشهر."))+'</div></section>';
  }
  async function submitTrafficInvoiceCreate(form) {
    if(role!=="admin"||!session)throw new Error("لا توجد صلاحية لتسجيل الفواتير المرورية.");
    const data=new FormData(form),date=String(data.get("date")||"");
    const invoiceNumber=String(data.get("invoiceNumber")||"").trim(),customer=String(data.get("customer")||"").trim(),description=String(data.get("description")||"").trim();
    const customerAmount=num(data.get("customerAmount")),actualCost=num(data.get("actualCost"));
    if(!customer||!description||customerAmount<=0||actualCost<0||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("راجع اسم العميل والبيان والتاريخ والمبالغ.");
    if(isPeriodLocked(date))throw new Error("تاريخ الفاتورة داخل فترة مقفلة؛ أعد فتح الفترة بسبب موثّق أولاً.");
    if(invoiceNumber&&(state.trafficInvoices||[]).some(x=>String(x.invoiceNumber||"").trim().toLowerCase()===invoiceNumber.toLowerCase()))throw new Error("رقم الفاتورة مسجل من قبل.");
    const previous=clone(state);state.trafficInvoices=Array.isArray(state.trafficInvoices)?state.trafficInvoices:[];
    state.trafficInvoices.unshift({id:makeId(),invoiceNumber,date,customer,description,customerAmount,actualCost,notes:String(data.get("notes")||"").trim(),collections:[],costPayments:[],createdAt:new Date().toISOString()});
    if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ الفاتورة؛ لم يتم اعتمادها.");}
    trafficInvoiceOpenId="";form.reset();render();toast("تم حفظ الفاتورة وإثبات صافي ربحها دون إنشاء حركة خزينة قبل التحصيل أو السداد.","success");
  }
  async function submitTrafficInvoicePayment(form) {
    if(role!=="admin"||!session)throw new Error("لا توجد صلاحية لتسجيل الحركة.");
    const data=new FormData(form),invoiceId=String(form.dataset.invoiceId||data.get("invoiceId")||""),invoice=(state.trafficInvoices||[]).find(x=>String(x.id)===invoiceId);
    if(!invoice)throw new Error("الفاتورة غير موجودة.");
    const kind=String(form.dataset.trafficInvoiceAction||""),date=String(data.get("date")||""),value=num(data.get("amount"));
    const method=String(data.get("method")||"cash"),reference=String(data.get("reference")||"").trim();
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||value<=0)throw new Error("أدخل تاريخًا ومبلغًا صحيحين.");
    if(isPeriodLocked(date))throw new Error("تاريخ الحركة داخل فترة مقفلة؛ أعد فتح الفترة بسبب موثّق أولاً.");
    const totals=trafficInvoiceTotals(invoice),isCollection=kind==="collect",remaining=isCollection?totals.receivable:totals.costPayable;
    if(!isCollection&&!["cash","bank_transfer"].includes(method))throw new Error("سداد التكلفة متاح نقدًا أو بتحويل بنكي حتى ينعكس على السيولة الفعلية.");
    if(value>remaining+0.0001)throw new Error("المبلغ أكبر من المتبقي ("+money(remaining)+").");
    const previous=clone(state),paymentId=makeId(),payment={id:paymentId,date,amount:value,method:dbPaymentMethod(method),reference,notes:String(data.get("notes")||"").trim()};
    if(isCollection){invoice.collections=Array.isArray(invoice.collections)?invoice.collections:[];invoice.collections.push(payment);}
    else{invoice.costPayments=Array.isArray(invoice.costPayments)?invoice.costPayments:[];invoice.costPayments.push(payment);}
    let transaction=null;
    try{
      transaction=await insertFinancialTransaction({transaction_date:date,direction:isCollection?"inflow":"outflow",category:"manual",payment_method:dbPaymentMethod(method),amount:value,car_id:null,person_name:invoice.customer,description:(isCollection?"تحصيل فاتورة مرورية ":"سداد تكلفة فاتورة مرورية ")+(invoice.invoiceNumber||invoice.id)+" — "+invoice.customer+(reference?" — إيصال "+reference:""),reference:reference||invoice.invoiceNumber||null,source_type:isCollection?"traffic_invoice_collection":"traffic_invoice_cost",source_id:invoice.id,source_key:"traffic-invoice-"+kind+":"+invoice.id+":"+paymentId,is_legacy:false});
      payment.transactionId=transaction.id||"";
      if(!await saveState(true))throw new Error("تعذر حفظ تفاصيل الحركة في سجل الفاتورة.");
      trafficInvoiceOpenId="";render();
      toast(isCollection?"تم تسجيل التحصيل في الخزينة وتحديث المتبقي دون إضافة ربح جديد.":"تم تسجيل سداد التكلفة وخصمها من السيولة الفعلية دون خصمها مرة أخرى من الأرباح.","success");
    }catch(error){
      state=previous;try{await saveState(true);}catch(_){}
      if(transaction)try{await reverseFinancialTransaction(transaction,"تعذر إتمام حركة الفاتورة المرورية؛ تم عكس حركة الخزينة.");}
      catch(reverseError){throw new Error("تعذر حفظ الفاتورة وتعذر عكس حركة الخزينة تلقائيًا. أوقف التسجيل وراجع دفتر الحركة فورًا: "+(reverseError.message||"خطأ غير معروف"));}
      throw error;
    }
  }

  async function reverseTrafficInvoicePayment(invoiceId,kind,paymentId) {
    if(role!=="admin"||!session)throw new Error("لا توجد صلاحية لعكس حركة الفاتورة.");
    const invoice=(state.trafficInvoices||[]).find(x=>String(x.id)===String(invoiceId));
    if(!invoice)throw new Error("الفاتورة غير موجودة.");
    const list=kind==="collect"?invoice.collections:invoice.costPayments;
    const payment=(Array.isArray(list)?list:[]).find(x=>String(x.id)===String(paymentId));
    if(!payment||!payment.transactionId)throw new Error("دفعة الفاتورة أو حركتها المرتبطة غير موجودة.");
    const original=financialTransactions.find(x=>String(x.id)===String(payment.transactionId));
    if(!original)throw new Error("حركة الخزينة الأصلية غير موجودة؛ أوقف العملية وراجع دفتر الحركة.");
    if(financialTransactions.some(x=>String(x.reversal_of||"")===String(original.id)))throw new Error("سبق عكس هذه الحركة.");
    if(isPeriodLocked(original.transaction_date))throw new Error("تاريخ الحركة داخل فترة مقفلة؛ أعد فتحها أولاً.");
    const reason=prompt("اكتب سبب عكس حركة الفاتورة المرورية:");
    if(reason===null)return;
    if(reason.trim().length<4)throw new Error("اكتب سببًا واضحًا لا يقل عن 4 أحرف.");
    if(!confirm("سيتم إنشاء قيد عكسي وإرجاع المبلغ للمتبقي في سجل الفاتورة. هل تريد المتابعة؟"))return;
    const previous=clone(state);let reversal=null;
    try{
      reversal=await reverseFinancialTransaction(original,reason.trim());
      if(!reversal)throw new Error("لم يتم إنشاء القيد العكسي.");
      const current=(state.trafficInvoices||[]).find(x=>String(x.id)===String(invoiceId));
      const target=kind==="collect"?current.collections:current.costPayments;
      const index=target.findIndex(x=>String(x.id)===String(paymentId));
      if(index<0)throw new Error("تعذر العثور على الدفعة أثناء تحديث سجل الفاتورة.");
      target.splice(index,1);
      if(!await saveState(true))throw new Error("تعذر حفظ تحديث سجل الفاتورة.");
      await writeAuditEvent({event_type:"reversal",entity_type:"trafficInvoices",entity_id:invoiceId,description:"عكس "+(kind==="collect"?"تحصيل":"سداد تكلفة")+" فاتورة مرورية: "+reason.trim(),before_data:payment});
      trafficInvoiceOpenId="";render();toast("تم عكس الحركة وإرجاع المبلغ إلى المتبقي في سجل الفاتورة.","success");
    }catch(error){
      state=previous;try{await saveState(true);}catch(_){}
      if(reversal)try{await reverseFinancialTransaction(reversal,"إلغاء عكس غير مكتمل لحركة فاتورة مرورية.");}catch(_){}
      throw error;
    }
  }

  function renderDebtsWorkspace() {
    const tabs='<div class="debt-tabs" role="tablist" aria-label="نوع المستحقات"><button type="button" class="debt-tab '+(debtSectionTab==="installments"?"is-active":"")+'" role="tab" aria-selected="'+(debtSectionTab==="installments"?"true":"false")+'" data-debt-tab="installments">الأقساط</button><button type="button" class="debt-tab '+(debtSectionTab==="debts"?"is-active":"")+'" role="tab" aria-selected="'+(debtSectionTab==="debts"?"true":"false")+'" data-debt-tab="debts">الذمم المالية</button></div>';
    const intro=heading("متابعة مستحقات العملاء","افصل بين الأقساط المجدولة والمتبقي من ثمن السيارات والذمم الأخرى.",'');
    if(debtSectionTab==="installments")return intro+tabs+renderInstallmentsTab();
    return intro+tabs+renderCollection("debts","الذمم المالية المسجلة","الذمم المستقلة المسجلة على العملاء والجهات.",debtCard)+renderCarBalancesInDebts();
  }

  function renderDebtSettlements() {
    const all=Array.isArray(state.debts)?state.debts:[];
    const receivableTotal=all.filter(d=>String(d.nature||"").includes("لنا")).reduce((sum,d)=>sum+debtRemaining(d),0);
    const payableTotal=all.filter(d=>String(d.nature||"").includes("علينا")).reduce((sum,d)=>sum+debtRemaining(d),0);
    const isReceivable=debtSettlementTab==="receivable";
    const directionLabel=isReceivable?"لنا":"علينا";
    const query=String(($("globalSearch").value||"")).trim().toLowerCase();
    const rows=all.filter(d=>String(d.nature||"").includes(directionLabel)&&debtRemaining(d)>0.005)
      .filter(d=>!query||[d.partyName,d.description,d.phone,d.notes].some(value=>String(value||"").toLowerCase().includes(query)))
      .sort((a,b)=>debtRemaining(b)-debtRemaining(a));
    const total=rows.reduce((sum,d)=>sum+debtRemaining(d),0);
    const cards=rows.map(debt=>{
      const remaining=debtRemaining(debt);
      const paid=Math.max(0,amount(debt.totalAmount)-remaining);
      const linkedCar=debt.sourceCarId?(state.cars||[]).find(car=>String(car.id)===String(debt.sourceCarId)):null;
      const history=Array.isArray(debt.settlementHistory)?debt.settlementHistory:[];
      const methodLabels={cash:"نقداً",bank_transfer:"تحويل بنكي",check:"شيك",card:"بطاقة",other:"أخرى"};
      const historyMarkup=history.slice().reverse().map(payment=>
        '<div class="summary-line"><span>'+dateText(payment.date)+' · '+esc(methodLabels[payment.method]||payment.method||"غير محدد")+
        (payment.reference?' · مرجع '+esc(payment.reference):'')+
        (payment.notes?' · '+esc(payment.notes):'')+
        '</span><strong class="positive">'+money(payment.amount)+'</strong></div>'
      ).join("");
      const historySection='<details class="section-gap"><summary class="btn btn-outline btn-small" style="display:inline-flex;cursor:pointer">سجل الدفعات ('+history.length+')</summary><div class="summary-list section-gap">'+(historyMarkup||'<p class="panel-note">لا توجد دفعات مسجلة من شاشة التسوية حتى الآن.</p>')+'</div></details>';
      const paymentForm=debtSettlementOpenId===String(debt.id)
        ? '<form id="debtSettlementForm" class="panel section-gap" data-debt-id="'+esc(debt.id)+'"><h4>'+(isReceivable?"تسجيل تحصيل من ":"تسجيل سداد إلى ")+esc(debt.partyName||"جهة غير محددة")+'</h4><p class="panel-note">المتاح '+(isReceivable?"للتحصيل":"للسداد")+' الآن: <strong>'+money(remaining)+'</strong>. لا يمكن تسجيل دفعة أكبر من المتبقي.</p><div class="form-grid two"><label>مبلغ الدفعة (ج.م)<input name="amount" type="number" min="0.01" max="'+remaining.toFixed(2)+'" step="0.01" required></label><label>تاريخ الدفعة<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الدفع<select name="method" required><option value="cash">نقداً</option><option value="bank_transfer">تحويل بنكي</option><option value="check">شيك</option><option value="card">بطاقة</option><option value="other">أخرى</option></select></label><label>رقم الإيصال / المرجع<input name="reference" maxlength="120" placeholder="اختياري"></label><label class="full">ملاحظات<input name="notes" maxlength="300" placeholder="اختياري"></label><div class="full card-actions"><button class="btn btn-primary" type="submit">تأكيد '+(isReceivable?"التحصيل":"السداد")+'</button><button class="btn btn-outline" type="button" data-action="close-debt-settlement">إلغاء</button></div></div></form>'
        : '<div class="card-actions"><button class="btn btn-primary btn-small" data-action="open-debt-settlement" data-id="'+esc(debt.id)+'">'+(isReceivable?"تسجيل تحصيل":"تسجيل سداد")+'</button></div>';
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(debt.partyName||"جهة غير محددة")+'</div><div class="data-card-sub">'+esc(debt.description||"ذمة مالية")+' · الاستحقاق '+dateText(debt.dueDate)+(debt.phone?' · '+esc(debt.phone):'')+'</div></div>'+badge(remaining<=0.005?"تم السداد":(debt.status||"قيد المتابعة"),remaining<=0.005?"ok":(debt.status==="متأخر"?"warn":"gold"))+'</div><div class="data-card-grid"><div class="data-cell"><span>أصل الذمة</span><strong>'+money(debt.totalAmount)+'</strong></div><div class="data-cell"><span>إجمالي المدفوع</span><strong class="positive">'+money(paid)+'</strong></div><div class="data-cell"><span>المتبقي</span><strong class="negative">'+money(remaining)+'</strong></div><div class="data-cell"><span>طبيعة المستحق</span><strong>'+esc(isReceivable?"مستحق للمعرض":"مستحق على المعرض")+'</strong></div>'+(linkedCar?'<div class="data-cell"><span>السيارة المرتبطة</span><strong>'+esc(linkedCar.model||"سيارة")+'</strong></div>':'')+'</div>'+historySection+paymentForm+'</article>';
    }).join("");
    const tabs='<div class="debt-tabs" role="tablist" aria-label="نوع التسوية"><button type="button" class="debt-tab '+(isReceivable?"is-active":"")+'" data-debt-settlement-tab="receivable" role="tab" aria-selected="'+(isReceivable?"true":"false")+'">تحصيل مستحقات لنا</button><button type="button" class="debt-tab '+(!isReceivable?"is-active":"")+'" data-debt-settlement-tab="payable" role="tab" aria-selected="'+(!isReceivable?"true":"false")+'">سداد مستحقات علينا</button></div>';
    return heading("تحصيل وسداد الذمم","اختر اتجاه المستحق، ثم افتح الشخص وسجل دفعة مستقلة. يظل أصل الذمة محفوظاً ويُحدّث المدفوع والمتبقي مع تسجيل حركة خزينة واحدة.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>')+
      '<div class="kpi-grid">'+kpi("مستحقات لنا",money(receivableTotal),"المبالغ المفتوحة للتحصيل","green")+kpi("مستحقات علينا",money(payableTotal),"المبالغ المفتوحة للسداد","red")+'</div>'+
      '<section class="panel section-gap"><p class="panel-note">هذا القسم يعرض الذمم المسجلة بالفعل فقط. لا يتم تعديل أي رصيد عند فتح الصفحة؛ يتغير المدفوع والمتبقي فقط بعد تأكيد دفعة جديدة.</p>'+tabs+
      '<div class="partner-balance-head section-gap"><div><h3>'+(isReceivable?"الأشخاص والجهات المطلوب التحصيل منهم":"الأشخاص والجهات المطلوب السداد لهم")+'</h3><p class="panel-note">'+rows.length+' مستحق مفتوح · إجمالي '+money(total)+'</p></div>'+badge(rows.length+" سجل",rows.length?"gold":"ok")+'</div>'+
      (cards?'<div class="data-list">'+cards+'</div>':empty(query?"لا توجد ذمم مفتوحة مطابقة للبحث.":(isReceivable?"لا توجد مبالغ مستحقة للمعرض حالياً.":"لا توجد مبالغ مستحقة على المعرض حالياً.")))+'</section>';
  }

  function renderReceivables() {
    const cars = state.cars.filter(c=>carRemaining(c)>0).map(c=>({kind:"car",item:c,remaining:carRemaining(c),name:c.customer || "بدون اسم عميل",description:c.model || "سيارة"}));
    const debts = state.debts.filter(d=>String(d.nature||"").includes("لنا") && debtRemaining(d)>0).map(d=>({kind:"debt",item:d,remaining:debtRemaining(d),name:d.partyName || "بدون اسم",description:d.description || "ذمة مالية"}));
    const all = cars.concat(debts).sort((a,b)=>b.remaining-a.remaining);
    const q = ($("globalSearch").value || "").trim().toLowerCase();
    const rows = q ? all.filter(x=>(x.name+" "+x.description).toLowerCase().includes(q)) : all;
    const total = rows.reduce((s,x)=>s+x.remaining,0);
    return heading("المبالغ المتبقية","كل مبلغ لم يتم تحصيله بالكامل، مع اسم العميل أو السيارة.",'<button class="btn btn-outline btn-small" data-action="print">طباعة</button>') +
      '<div class="kpi-grid">' + kpi("إجمالي المتبقي",money(total),"للسجلات الظاهرة","red") + kpi("متبقي السيارات",money(rows.filter(x=>x.kind==="car").reduce((s,x)=>s+x.remaining,0)),"أقساط ومبالغ بيع السيارات","") + kpi("الذمم المستحقة لنا",money(rows.filter(x=>x.kind==="debt").reduce((s,x)=>s+x.remaining,0)),"من العملاء والجهات","") + '</div>' +
      (rows.length ? '<div class="data-list">' + rows.map(x=>'<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">' + esc(x.name) + '</div><div class="data-card-sub">' + esc(x.description) + (x.item.phone ? " · " + esc(x.item.phone) : "") + '</div></div>' + badge(x.kind==="car"?"مستحق سيارة":"ذمة مستحقة","warn") + '</div><div class="data-card-grid"><div class="data-cell"><span>إجمالي المبلغ</span><strong>' + money(x.kind==="car"?x.item.salePrice:x.item.totalAmount) + '</strong></div><div class="data-cell"><span>المدفوع</span><strong class="positive">' + money(x.kind==="car"?carPaid(x.item):x.item.paidAmount) + '</strong></div><div class="data-cell"><span>المتبقي</span><strong class="negative">' + money(x.remaining) + '</strong></div><div class="data-cell"><span>تاريخ الحركة</span><strong>' + dateText(x.item.date || x.item.dueDate) + '</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit" data-collection="' + (x.kind==="car"?"cars":"debts") + '" data-id="' + esc(x.item.id) + '">تعديل / تسجيل دفعة</button></div></article>').join("") + '</div>' : empty("لا توجد مبالغ متبقية حالياً."));
  }

  function renderEmployeeAdvances() {
    if(expenseReviewerTab==="monthlyClosing")return renderExpenseCustodyMonthlyClosing();
    const rows=(employeeAdvances||[]);
    const totalAmount=rows.reduce((sum,row)=>sum+amount(row.amount),0);
    const employeeTotals=new Map();
    rows.forEach(row=>{
      const name=String(row.employee_name||"غير محدد").trim()||"غير محدد";
      const current=employeeTotals.get(name)||{name,total:0,count:0};
      current.total+=amount(row.amount);current.count+=1;employeeTotals.set(name,current);
    });
    const employeeCards=Array.from(employeeTotals.values()).sort((a,b)=>b.total-a.total).map(item=>
      '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(item.name)+'</div><div class="data-card-sub">'+item.count+' حركة سلفة مسجلة</div></div><strong>'+money(item.total)+'</strong></div></article>'
    ).join("");
    const cards=rows.map(row=>{
      const details=[row.reason?'<div class="data-cell"><span>السبب / البيان</span><strong>'+esc(row.reason)+'</strong></div>':'','<div class="data-cell"><span>تاريخ التسجيل</span><strong>'+dateText(row.advance_date)+'</strong></div>'].filter(Boolean).join("");
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(row.employee_name)+'</div><div class="data-card-sub">'+dateText(row.advance_date)+'</div></div>'+badge("سلفة مسجلة","warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>قيمة السلفة</span><strong>'+money(row.amount)+'</strong></div></div><details class="section-gap"><summary class="btn btn-outline btn-small" style="display:inline-flex;cursor:pointer">عرض تفاصيل الحركة</summary><div class="data-card-grid section-gap">'+details+'</div></details></article>';
    }).join("");
    return '<div class="card-actions section-gap"><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="expenses">المصروفات والعهدة</button><button class="btn btn-primary btn-small" data-action="advances-tab" data-tab="advances">سلف الموظفين</button><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="monthlyClosing">التقفيل الشهري</button></div>'+
      heading("سلف الموظفين","سجل مستقل يديره عبده فقط. تُخصم قيمة السلفة من العهدة عند تسجيلها، دون تسجيلها كمصروف في حسابات المعرض.",'<button class="btn btn-outline btn-small" data-action="refresh-requests">تحديث</button>')+
      '<div class="kpi-grid">'+kpi("إجمالي المبالغ المصروفة كسلف",money(totalAmount),"إجمالي كل حركات السلف المسجلة",totalAmount>0?"red":"green")+kpi("عدد حركات السلف",rows.length,"كل سلفة مسجلة تُحسب كحركة","")+kpi("عدد الموظفين",employeeTotals.size,"موظفون لديهم سلف مسجلة","")+'</div>'+
      '<section class="panel section-gap"><h3>إجمالي السلف لكل موظف</h3>'+(employeeCards?'<div class="data-list">'+employeeCards+'</div>':empty("لا توجد سلف مسجلة حتى الآن."))+'</section>'+
      '<section class="panel section-gap"><h3>تسجيل سلفة لموظف</h3><form id="employeeAdvanceForm" class="form-grid"><label>اسم الموظف<input name="employee_name" maxlength="120" required placeholder="اسم الموظف"></label><label>مبلغ السلفة (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>تاريخ السلفة<input name="date" type="date" value="'+today()+'" required></label><label class="full">البيان / السبب<input name="reason" maxlength="500" placeholder="اكتب سبب السلفة أو البيان"></label><div class="full"><button class="btn btn-primary" type="submit">حفظ السلفة</button></div></form></section>'+
      '<section class="panel section-gap"><h3>سجل حركات السلف ('+rows.length+')</h3>'+(cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد سلف مسجلة حتى الآن."))+'</section>';
  }


  function renderExpenseCustodyMonthlyClosing() {
    const data=expenseCustodyMonthlyClosing;
    const previous=expenseCustodyPreviousMonthlyClosing;
    if(!data)return heading("التقفيل الشهري للعهدة","جارٍ تحميل بيانات الشهر المحدد...");
    const closure=data.closure&&data.closure.id?data.closure:null;
    const status=closure?closure.status:"open";
    const statusText=status==="closed"?"مغلق ومعتمد":(status==="prepared"?"مجهز وينتظر اعتماد صاحب المعرض":(status==="reopened"?"أعيد فتحه بموافقة صاحب المعرض":"لم يتم تجهيز التقفيل"));
    const pending=Array.isArray(data.pending_requests)?data.pending_requests:[];
    const movementRows=(data.movements||[]).map(row=>{
      const positive=row.movement_type==="funding"||row.movement_type==="return";
      const label=row.movement_type==="funding"?"تمويل العهدة":(row.movement_type==="return"?"مبالغ مرتجعة":"مصروف / سلفة");
      return '<div class="summary-line"><span>'+dateText(row.movement_date)+' · '+esc(label)+'<small class="sub-line">'+esc(row.description||"")+'</small></span><strong class="'+(positive?"positive":"negative")+'">'+(positive?"+":"−")+money(row.amount)+'</strong></div>';
    }).join("");
    const expenseRows=(data.expenses||[]).map(row=>'<div class="summary-line"><span>'+dateText(row.date)+' · '+esc(row.description||row.category||"مصروف")+'<small class="sub-line">'+esc(row.category||"غير مصنف")+'</small></span><strong>'+money(row.amount)+'</strong></div>').join("");
    const advanceRows=(data.advances||[]).map(row=>'<div class="summary-line"><span>'+dateText(row.advance_date)+' · '+esc(row.employee_name)+'<small class="sub-line">'+esc(row.reason||"سلفة موظف")+'</small></span><strong>'+money(row.amount)+'</strong></div>').join("");
    const previousExpense=Number(previous&&previous.expenses_total||0);
    const expenseDelta=Number(data.expenses_total||0)-previousExpense;
    const canPrepare=status!=="closed";
    return '<div class="card-actions section-gap"><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="expenses">المصروفات والعهدة</button><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="advances">سلف الموظفين</button><button class="btn btn-primary btn-small" data-action="advances-tab" data-tab="monthlyClosing">التقفيل الشهري</button></div>'+
      heading("التقفيل الشهري للعهدة والمصروفات","عبده يجهز التقفيل، وصاحب المعرض يراجعه ويعتمده نهائيًا. هذا القسم مستقل عن تقفيل حسابات المعرض.")+
      '<section class="panel section-gap"><div class="form-grid"><label>الشهر المطلوب<input id="custodyCloseMonth" type="month" value="'+esc(expenseCustodyCloseMonth)+'" max="'+esc(previousCairoMonthKey(cairoMonthKey()))+'"></label><div class="full"><button class="btn btn-primary btn-small" data-action="load-custody-month-close" type="button">عرض الشهر</button></div></div><div class="summary-line section-gap"><span>حالة التقفيل</span><strong>'+esc(statusText)+'</strong></div></section>'+
      '<section class="panel section-gap"><h3>ملخص الشهر</h3><div class="kpi-grid">'+
      kpi("رصيد بداية الشهر",money(data.opening_balance),"من رصيد الشهر السابق المعتمد أو صافي الحركات السابقة","")+
      kpi("إجمالي تمويل العهدة",money(data.funding_total),"المبالغ المسلّمة لعبده","")+
      kpi("إجمالي المصروفات",money(data.expenses_total),"المصروفات التشغيلية الفعلية","")+
      kpi("إجمالي السلف",money(data.advances_total),"منفصلة عن المصروفات التشغيلية","")+
      kpi("المبالغ المرتجعة",money(data.returns_total),"مرتجعات وتسويات العهدة","")+
      kpi("الرصيد المحاسبي الختامي",money(data.book_balance),"قبل مقارنة الجرد الفعلي","")+
      '</div><div class="summary-list section-gap"><div class="summary-line"><span>مصروفات الشهر السابق</span><strong>'+money(previousExpense)+'</strong></div><div class="summary-line"><span>الفرق عن الشهر السابق</span><strong class="'+(expenseDelta>0?"negative":(expenseDelta<0?"positive":""))+'">'+(expenseDelta>0?"+":"")+money(expenseDelta)+'</strong></div></div></section>'+
      '<section class="panel section-gap"><h3>مراجعة الطلبات المعلقة</h3><p class="muted">لا يمكن تجهيز التقفيل بوجود طلبات معلقة في الشهر. راجعها واعتمدها أو ارفضها أولًا حتى لا تُرحّل التزامات غير محسومة.</p>'+
      (pending.length?'<div class="data-list">'+pending.map(row=>'<article class="data-card"><div class="data-card-head"><strong>'+esc(row.description||"طلب مصروف")+'</strong><strong>'+money(row.amount)+'</strong></div><div class="data-card-sub">'+dateText(row.expense_date)+'</div></article>').join("")+'</div>':empty("لا توجد طلبات معلقة في هذا الشهر."))+'</section>'+
      '<section class="panel section-gap"><h3>مراجعة الجرد والفرق</h3><p class="muted">أدخل الرصيد الفعلي الموجود بعد الجرد. الفرق يظهر بشكل مستقل ولا يتم تسويته أو إضافته تلقائيًا إلى الحركات.</p>'+
      '<div class="form-grid"><label>الرصيد الفعلي بعد الجرد (ج.م)<input id="custodyCloseActual" type="number" min="0" max="1000000000" step="0.01" value="'+(closure?esc(closure.actual_balance):"")+'" '+(status==="closed"?"disabled":"")+'></label><label class="full">ملاحظات التقفيل<textarea id="custodyCloseNotes" rows="3" maxlength="2000" '+(status==="closed"?"disabled":"")+'>'+esc(closure&&closure.notes||"")+'</textarea></label></div>'+
      (closure?'<div class="summary-list section-gap"><div class="summary-line"><span>الفرق بين الرصيد الفعلي والمحاسبي</span><strong class="'+(Number(closure.difference)<0?"negative":(Number(closure.difference)>0?"positive":""))+'">'+(Number(closure.difference)>0?"+":"")+money(closure.difference)+'</strong></div></div>':"")+
      (canPrepare?'<div class="card-actions section-gap"><button class="btn btn-primary btn-small" data-action="prepare-custody-month-close" type="button">تجهيز التقفيل وإرساله للاعتماد</button><button class="btn btn-outline btn-small" data-action="export-custody-month-close" type="button">تصدير CSV متوافق مع Excel</button><button class="btn btn-outline btn-small" data-action="print-custody-month-close" type="button">طباعة / PDF</button></div>':'<div class="card-actions section-gap"><button class="btn btn-outline btn-small" data-action="export-custody-month-close" type="button">تصدير CSV متوافق مع Excel</button><button class="btn btn-outline btn-small" data-action="print-custody-month-close" type="button">طباعة / PDF</button></div>')+
      '</section>'+
      '<section class="panel section-gap"><h3>تفاصيل الحركات</h3><h4>التمويلات والمصروفات والمرتجعات</h4><div class="summary-list">'+(movementRows||'<p class="muted">لا توجد حركات في هذا الشهر.</p>')+'</div><h4 class="section-gap">تفاصيل المصروفات</h4><div class="summary-list">'+(expenseRows||'<p class="muted">لا توجد مصروفات مسجلة.</p>')+'</div><h4 class="section-gap">تفاصيل السلف</h4><div class="summary-list">'+(advanceRows||'<p class="muted">لا توجد سلف مسجلة.</p>')+'</div></section>';
  }
  function downloadCustodyMonthlyCloseExcel() {
    if(!expenseCustodyMonthlyClosing)return;
    const d=expenseCustodyMonthlyClosing,c=d.closure||{};
    const previousExpense=Number(expenseCustodyPreviousMonthlyClosing&&expenseCustodyPreviousMonthlyClosing.expenses_total||0);
    const expenseDelta=Number(d.expenses_total||0)-previousExpense;
    const rows=[
      ["تقرير تقفيل عهدة المصروفات","ISLAM RAAFAT AL-FAYED MOTORS","الشهر",expenseCustodyCloseMonth],
      ["حالة التقفيل",c.status||"غير معتمد"],
      ["ملخص الشهر","القيمة بالجنيه"],
      ["رصيد بداية الشهر",d.opening_balance],["تمويل العهدة",d.funding_total],
      ["المصروفات التشغيلية",d.expenses_total],["السلف",d.advances_total],
      ["المبالغ المرتجعة",d.returns_total],["الرصيد المحاسبي الختامي",d.book_balance],
      ["الرصيد الفعلي بعد الجرد",c.actual_balance],["الفرق",c.difference],
      ["مصروفات الشهر السابق",previousExpense],["الفرق عن الشهر السابق",expenseDelta],
      [],
      ["حركات العهدة","التاريخ","النوع","البيان","المبلغ بالجنيه"],
      ...(d.movements||[]).map(row=>[null,row.movement_date,row.movement_type,row.description,row.amount]),
      [],
      ["تفاصيل المصروفات","التاريخ","البند","البيان","المبلغ بالجنيه"],
      ...(d.expenses||[]).map(row=>[null,row.date,row.category,row.description,row.amount]),
      [],
      ["تفاصيل السلف","التاريخ","الموظف","البيان","المبلغ بالجنيه"],
      ...(d.advances||[]).map(row=>[null,row.advance_date,row.employee_name,row.reason,row.amount]),
      [],
      ["الطلبات المعلقة","التاريخ","البيان","المبلغ بالجنيه"],
      ...(d.pending_requests||[]).map(row=>[null,row.expense_date,row.description,row.amount])
    ];
    const safe=v=>'"'+String(v==null?"":v).replace(/"/g,'""')+'"';
    const csv="\uFEFF"+rows.map(row=>row.map(safe).join(",")).join("\r\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="IS-Motors-custody-close-"+expenseCustodyCloseMonth+".csv";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  }
  function printCustodyMonthlyClose() {
    if(!expenseCustodyMonthlyClosing)return;
    const d=expenseCustodyMonthlyClosing,c=d.closure||{};
    const w=window.open("","_blank");
    if(!w){toast("اسمح بالنوافذ المنبثقة لطباعة التقرير.","error");return;}
    const table=(headers,rows)=>'<table><thead><tr>'+headers.map(x=>'<th>'+esc(x)+'</th>').join("")+'</tr></thead><tbody>'+
      (rows.length?rows.map(row=>'<tr>'+row.map(x=>'<td>'+esc(x==null?"—":x)+'</td>').join("")+'</tr>').join(""):'<tr><td colspan="'+headers.length+'">لا توجد بيانات</td></tr>')+'</tbody></table>';
    const summary=[
      ["رصيد بداية الشهر",d.opening_balance],["تمويل العهدة",d.funding_total],
      ["المصروفات التشغيلية",d.expenses_total],["السلف",d.advances_total],
      ["المبالغ المرتجعة",d.returns_total],["الرصيد المحاسبي الختامي",d.book_balance],
      ["الرصيد الفعلي بعد الجرد",c.actual_balance],["الفرق",c.difference]
    ];
    const movements=(d.movements||[]).map(row=>[row.movement_date,row.movement_type,row.description,row.amount]);
    const expenses=(d.expenses||[]).map(row=>[row.date,row.category,row.description,row.amount]);
    const advances=(d.advances||[]).map(row=>[row.advance_date,row.employee_name,row.reason,row.amount]);
    const pending=(d.pending_requests||[]).map(row=>[row.expense_date,row.description,row.amount]);
    const previousExpense=Number(expenseCustodyPreviousMonthlyClosing&&expenseCustodyPreviousMonthlyClosing.expenses_total||0);
    const expenseDelta=Number(d.expenses_total||0)-previousExpense;
    w.document.write('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>تقفيل عهدة '+esc(expenseCustodyCloseMonth)+'</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#222}h2{text-align:center}h3{margin-top:26px}table{width:100%;border-collapse:collapse;margin-top:12px}td,th{border:1px solid #bbb;padding:8px;text-align:right;font-size:12px}th{background:#eee}p{margin:8px 0}@media print{body{padding:8px}h3{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid}}</style>'+
      '<h2>ISLAM RAAFAT AL-FAYED MOTORS — تقفيل عهدة المصروفات</h2><p>الشهر: '+esc(expenseCustodyCloseMonth)+' · الحالة: '+esc(c.status||"غير معتمد")+'</p>'+
      '<h3>ملخص الشهر</h3>'+table(["البند","القيمة (ج.م)"],summary)+
      '<p>مصروفات الشهر السابق: '+esc(previousExpense)+' ج.م · الفرق عن الشهر السابق: '+esc(expenseDelta)+' ج.م</p>'+
      '<p>ملاحظات التقفيل: '+esc(c.notes||"—")+'</p>'+
      '<h3>حركات العهدة</h3>'+table(["التاريخ","النوع","البيان","المبلغ"],movements)+
      '<h3>تفاصيل المصروفات</h3>'+table(["التاريخ","البند","البيان","المبلغ"],expenses)+
      '<h3>تفاصيل السلف</h3>'+table(["التاريخ","الموظف","البيان","المبلغ"],advances)+
      '<h3>الطلبات المعلقة</h3>'+table(["التاريخ","البيان","المبلغ"],pending)+'</html>');
    w.document.close();w.focus();w.print();
  }
  function expenseEmployeeLabel(item){const v=String(item.submittedBy||item.submitted_by||item.employeeName||item.createdBy||"عبده (AN)");return v.length>28?"موظف · "+v.slice(0,8):v;}
  function expenseReportRows(){const rows=(expenseWorkspace.expenses||[]).filter(x=>String(x.createdBy||"").trim().toUpperCase()==="AN");return expenseReportMode==="monthly"?rows.filter(x=>String(x.date||"").slice(0,7)===expenseReportValue):rows.filter(x=>String(x.date||"").slice(0,10)===expenseReportValue);}
  function downloadExpenseReportExcel(){
    const rows=expenseReportRows(),headers=["التاريخ","البند","البيان","الموظف","المبلغ بالجنيه","طريقة الدفع","المستلم","ملاحظات"];
    const safe=v=>'"'+String(v==null?"":v).replace(/"/g,'""')+'"';
    const csv="\uFEFF"+headers.map(safe).join(",")+"\r\n"+rows.map(x=>[x.date,x.category,x.description,expenseEmployeeLabel(x),x.amount,x.paymentMethod,x.recipient,x.notes].map(safe).join(",")).join("\r\n");
    const blob=new Blob([csv],{type:"text/csv;charset=utf-8;"}),url=URL.createObjectURL(blob),a=document.createElement("a");
    a.href=url;a.download="IS-Motors-expenses-"+expenseReportMode+"-"+expenseReportValue+".csv";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
  }
  function expenseCategoryOptions(expenses,selected){const values=[...new Set(expenses.map(x=>String(x.category||"غير مصنف")))].sort();return '<option value="">كل البنود</option>'+values.map(v=>'<option value="'+esc(v)+'"'+(v===selected?' selected':'')+'>'+esc(v)+'</option>').join("");}
  function expenseEmployeeOptions(expenses,selected){const values=[...new Set(expenses.map(expenseEmployeeLabel))].sort();return '<option value="">كل الموظفين</option>'+values.map(v=>'<option value="'+esc(v)+'"'+(v===selected?' selected':'')+'>'+esc(v)+'</option>').join("");}

  function compactAnWorkspaceSections(html) {
    let index=0;
    const sections=html.replace(/<section class="panel section-gap">([\s\S]*?)<\/section>/g,(whole,body)=>{
      const titleMatch=body.match(/<h3>([\s\S]*?)<\/h3>/i);
      const title=titleMatch?titleMatch[1].replace(/<[^>]*>/g,"").trim():"تفاصيل الحساب";
      const open=index++===0?" open":"";
      return '<details class="panel section-gap an-workspace-section"'+open+'><summary class="an-workspace-summary"><span>'+title+'</span><span class="an-workspace-chevron">⌄</span></summary><div class="an-workspace-section-body">'+body+'</div></details>';
    });
    const style='<style>.an-workspace-section{padding:0;overflow:hidden}.an-workspace-summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:17px 19px;cursor:pointer;font-weight:700;font-size:15px}.an-workspace-summary::-webkit-details-marker{display:none}.an-workspace-summary:after{content:"";position:absolute}.an-workspace-chevron{font-size:20px;color:var(--muted,#888);transition:transform .2s}.an-workspace-section[open] .an-workspace-chevron{transform:rotate(180deg)}.an-workspace-section-body{padding:0 16px 16px;border-top:1px solid var(--border,#ddd)}.an-workspace-section-body>h3:first-child{display:none}.an-workspace-section-body .section-gap{margin-top:12px}@media(max-width:640px){.an-workspace-summary{padding:15px;font-size:14px}.an-workspace-section-body{padding:0 12px 12px}}</style>';
    return style+'<div class="an-workspace-accordion">'+sections+'</div>';
  }

  function renderRequests() {
    if(role==="expense_reviewer"&&expenseReviewerTab==="monthlyClosing")return renderExpenseCustodyMonthlyClosing();
    if(role==="expense_reviewer"&&expenseReviewerTab==="advances")return renderEmployeeAdvances();
    const q=($("globalSearch").value||"").trim().toLowerCase();
    const allRequests=requests.slice();
    const pending=allRequests.filter(r=>r.status==="pending").length;
    const expenses=(expenseWorkspace.expenses||[]).filter(x=>String(x.createdBy||"").trim().toUpperCase()==="AN").sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const selectedMonth=selectedExpenseLedgerMonth();
    const monthExpenses=expenses.filter(x=>String(x.date||"").slice(0,7)===selectedMonth);
    const filteredExpenses=monthExpenses.filter(x=>(!expenseFilters.category||String(x.category||"غير مصنف")===expenseFilters.category)&&(!expenseFilters.employee||expenseEmployeeLabel(x)===expenseFilters.employee));
    const shownExpenses=q?filteredExpenses.filter(x=>(String(x.description||"")+" "+String(x.category||"")).toLowerCase().includes(q)):filteredExpenses;
    const monthExpenseTotal=monthExpenses.reduce((sum,item)=>sum+amount(item.amount),0);
    const monthExpenseBreakdown=[...new Set(monthExpenses.map(x=>String(x.category||"غير مصنف")))].sort().map(category=>({category,rows:monthExpenses.filter(x=>String(x.category||"غير مصنف")===category),total:monthExpenses.filter(x=>String(x.category||"غير مصنف")===category).reduce((sum,x)=>sum+amount(x.amount),0)}));
    const custodyBalance=Number(expenseWorkspace.custody_balance||0),reportRows=expenseReportRows();
    const todayKey=cairoToday();
    const todayExpenseRows=expenses.filter(item=>String(item.date||"").slice(0,10)===todayKey);
    const todayExpenseTotal=todayExpenseRows.reduce((sum,item)=>sum+amount(item.amount),0);
    const advancesTotal=(employeeAdvances||[]).reduce((sum,item)=>sum+amount(item.amount),0);
    const reportTotal=reportRows.reduce((sum,item)=>sum+amount(item.amount),0);
    const reportBreakdown=[...new Set(reportRows.map(x=>String(x.category||"غير مصنف")))].map(category=>({category,total:reportRows.filter(x=>String(x.category||"غير مصنف")===category).reduce((sum,x)=>sum+amount(x.amount),0)}));
    const rows=q?allRequests.filter(r=>(String(r.description||"")+" "+String(r.status||"")).toLowerCase().includes(q)):allRequests;
    const carOptions='<option value="">بدون ربط بسيارة</option>'+(expenseWorkspace.cars||[]).map(car=>'<option value="'+esc(car.id)+'">'+esc([car.model||car.name,car.year,car.plateNumber||car.plate].filter(Boolean).join(" · "))+'</option>').join("");
    const expenseCards=shownExpenses.map(x=>{
      const canManageApproved=!!x.requestId;
      const editCarOptions='<option value="">بدون ربط بسيارة</option>'+(expenseWorkspace.cars||[]).map(car=>'<option value="'+esc(car.id)+'"'+(String(x.carId||"")===String(car.id)?" selected":"")+'>'+esc([car.model||car.name,car.year,car.plateNumber||car.plate].filter(Boolean).join(" · "))+'</option>').join("");
      const categoryOptions=["إيجار","رواتب وأجور","كهرباء ومرافق","مستلزمات","صيانة","تسويق وإعلانات","انتقالات","رسوم حكومية","أخرى"].map(v=>'<option value="'+esc(v)+'"'+(String(x.category||"")===v?" selected":"")+'>'+esc(v)+'</option>').join("");
      const editor=canManageApproved
        ? '<details class="section-gap"><summary>تعديل بيانات المصروف المعتمد</summary><form class="form-grid an-approved-expense-edit-form" data-expense-id="'+esc(x.id)+'"><label class="full">بيان المصروف<input name="description" maxlength="500" value="'+esc(x.description||"")+'" required></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" max="1000000000" step="0.01" value="'+esc(x.amount)+'" required></label><label>التاريخ<input name="date" type="date" value="'+esc(String(x.date||today()).slice(0,10))+'" required></label><label>السيارة المرتبطة<select name="car_id">'+editCarOptions+'</select></label><label>طريقة الدفع<input name="payment_method" maxlength="80" value="'+esc(x.paymentMethod||"نقداً")+'" required></label><label>المستلم / المورد<input name="recipient" maxlength="160" value="'+esc(x.recipient||"")+'"></label><label class="full">ملاحظات<textarea name="notes" maxlength="1000" rows="2">'+esc(x.notes||"")+'</textarea></label><div class="full"><button class="btn btn-primary btn-small" type="submit">حفظ التعديلات</button></div></form></details><div class="card-actions"><button class="btn btn-danger btn-small" data-action="delete-approved-expense" data-id="'+esc(x.id)+'">حذف المصروف المعتمد</button></div>'
        : '<details class="section-gap"><summary>تعديل بيانات المصروف</summary><form class="form-grid an-actual-expense-edit-form" data-expense-id="'+esc(x.id)+'"><label class="full">بيان المصروف<input name="description" maxlength="500" value="'+esc(x.description||"")+'" required></label><label>بند المصروف<select name="category" required>'+categoryOptions+'</select></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" max="1000000000" step="0.01" value="'+esc(x.amount)+'" required></label><label>التاريخ<input name="date" type="date" value="'+esc(String(x.date||today()).slice(0,10))+'" required></label><label>السيارة المرتبطة (للصيانة)<select name="car_id">'+editCarOptions+'</select></label><label>طريقة الدفع<input name="payment_method" maxlength="80" value="'+esc(x.paymentMethod||"نقداً")+'" required></label><label>المستلم / المورد<input name="recipient" maxlength="160" value="'+esc(x.recipient||"")+'"></label><label class="full">ملاحظات<textarea name="notes" maxlength="1000" rows="2">'+esc(x.notes||"")+'</textarea></label><div class="full"><button class="btn btn-primary btn-small" type="submit">حفظ التعديلات</button></div></form></details>';
      return '<article class="data-card"><div class="data-card-head"><div><strong>'+esc(x.description||"مصروف")+'</strong><div class="data-card-sub">'+dateText(x.date)+' · '+esc(x.category||"غير مصنف")+(x.carId?' · '+esc(expenseReviewerCarName(x.carId)):"")+'</div></div><strong>'+money(x.amount)+'</strong></div><div class="data-card-sub">'+esc(x.paymentMethod||"")+(x.recipient?' · المستلم: '+esc(x.recipient):"")+(x.createdBy?' · تسجيل AN':"")+'</div>'+editor+'</article>';
    }).join("");
    const requestCard=(r)=>'<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(r.description)+'</div><div class="data-card-sub">'+dateText(r.expense_date)+' · '+(r.car_id?"سيارة: "+esc(expenseReviewerCarName(r.car_id)||r.car_id):"بدون سيارة")+'</div></div>'+badge(r.status==="recorded"?"تم الاعتماد":(r.status==="rejected"?"مرفوض":(r.status==="voided"?"ملغي بعد الاعتماد":"بانتظار المراجعة")),r.status==="recorded"?"ok":(r.status==="rejected"?"danger":"warn"))+'</div><div class="data-card-grid"><div class="data-cell"><span>المبلغ</span><strong>'+money(r.amount)+'</strong></div><div class="data-cell"><span>النوع</span><strong>'+esc(({supplies:"مستلزمات",operating:"مصروفات تشغيل",maintenance:"صيانة",other:"أخرى"})[r.expense_type]||r.expense_type)+'</strong></div><div class="data-cell"><span>تاريخ الإرسال</span><strong>'+dateText(String(r.created_at||"").slice(0,10))+'</strong></div><div class="data-cell"><span>الحالة</span><strong>'+esc(r.status)+'</strong></div></div>'+(r.rejection_reason?'<p class="muted">سبب الرفض: '+esc(r.rejection_reason)+'</p>':"")+'<div class="card-actions">'+(r.status==="pending"?'<button class="btn btn-primary btn-small" data-action="record-request" data-id="'+esc(r.id)+'">موافقة وخصم من العهدة</button><button class="btn btn-danger btn-small" data-action="delete-request" data-id="'+esc(r.id)+'">رفض الطلب</button>':(r.status==="recorded"?badge("تمت إضافته للمصروفات","ok"):(r.status==="voided"?badge("تم إلغاء المصروف بعد الاعتماد","warn"):badge("تم رفض الطلب","warn"))))+'</div></article>';
    const pendingRequestCards=rows.filter(r=>r.status==="pending").map(requestCard).join("");
    const requestHistoryCards=rows.filter(r=>r.status!=="pending").map(requestCard).join("");
    const movements=(expenseWorkspace.custody_movements||[]).slice(0,12).map(m=>{const positive=m.movement_type==="funding"||m.movement_type==="return";return '<div class="summary-line"><span>'+dateText(m.movement_date)+' · '+esc(m.description)+'</span><strong class="'+(positive?"positive":"negative")+'">'+(positive?"+":"−")+money(m.amount)+'</strong></div>';}).join("");
    const pageHtml = (role==="expense_reviewer"?'<div class="card-actions section-gap"><button class="btn btn-primary btn-small" data-action="advances-tab" data-tab="expenses">المصروفات والعهدة</button><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="advances">سلف الموظفين</button><button class="btn btn-outline btn-small" data-action="advances-tab" data-tab="monthlyClosing">التقفيل الشهري</button><button class="btn btn-outline btn-small" data-action="enable-an-notifications">تفعيل إشعارات التطبيق</button></div>':"")+heading("إدارة المصروفات والعهدة","AN مسؤول عن تسجيل المصروفات الفعلية ومراجعة طلبات AW. الموافقة تخصم المصروف من العهدة وتضيفه إلى حسابات المعرض.",'<button class="btn btn-outline btn-small" data-action="refresh-requests">تحديث</button>')+
      '<section class="panel section-gap"><h3>ملخص مسؤول العهدة</h3><div class="kpi-grid">'+kpi("رصيد العهدة المتبقي",money(custodyBalance),"المتاح حاليًا بعد المصروفات والسلف",custodyBalance>0?"":"red")+kpi("مصروفات العهدة فقط",money(expenseWorkspace.custody_expenses_total||0),"إجمالي ما اتصرف فعليًا من العهدة دون سلف الموظفين","red")+kpi("مصروفات اليوم",money(todayExpenseTotal),todayExpenseRows.length+" حركة اليوم","")+kpi("إجمالي السلف",money(advancesTotal),"منفصلة عن مصروفات المعرض","")+'</div></section>'+
      (custodyBalance<=expenseCustodyAlertLimit?'<section class="panel section-gap" style="border:1px solid #d97706;background:rgba(217,119,6,.10)"><strong>تنبيه انخفاض رصيد العهدة</strong><p>رصيد العهدة الحالي '+money(custodyBalance)+' وصل إلى حد التنبيه ('+money(expenseCustodyAlertLimit)+') أو أقل.</p></section>':"")+
      '<section class="panel section-gap"><h3>حد تنبيه انخفاض العهدة</h3><div class="form-grid"><label>حد التنبيه بالجنيه<input id="expenseCustodyAlertLimit" type="number" min="0" step="100" value="'+esc(expenseCustodyAlertLimit)+'"></label><div class="full"><button class="btn btn-outline btn-small" type="button" data-action="save-custody-alert-limit">حفظ حد التنبيه</button></div></div><p class="muted">الحد محفوظ على هذا المتصفح.</p></section>'+
      '<section class="panel section-gap"><h3>جرد العهدة اليومي أو الأسبوعي</h3><p class="muted">سجّل المبلغ الموجود معك فعليًا. سيقارنه النظام بالرصيد المحاسبي وقت الجرد، دون تعديل رصيد العهدة أو إنشاء حركة مالية تلقائيًا.</p><div class="form-grid"><label>نوع الجرد<select id="custodyCountFrequency"><option value="daily"'+(expenseCustodyCountFrequency==="daily"?" selected":"")+' >يومي</option><option value="weekly"'+(expenseCustodyCountFrequency==="weekly"?" selected":"")+' >أسبوعي</option></select></label><label>المبلغ الموجود فعليًا (ج.م)<input id="custodyActualBalance" type="number" min="0" max="1000000000" step="0.01" placeholder="اكتب المبلغ الفعلي الموجود معك"></label><label class="full">ملاحظات الجرد (اختياري)<textarea id="custodyCountNotes" rows="2" maxlength="500" placeholder="أي ملاحظات عن فرق الجرد"></textarea></label><div class="full"><button class="btn btn-primary btn-small" type="button" data-action="save-custody-count">حفظ الجرد ومقارنة الرصيد</button></div></div><div class="summary-list section-gap"><div class="summary-line"><span>الرصيد المحاسبي الحالي</span><strong>'+money(custodyBalance)+'</strong></div>'+((expenseCustodyCounts||[]).length?'<div class="summary-line"><span>آخر جرد</span><strong>'+(expenseCustodyCounts[0].frequency==="weekly"?"أسبوعي":"يومي")+' · '+dateText(expenseCustodyCounts[0].counted_on)+'</strong></div>':"")+'</div>'+((expenseCustodyCounts||[]).length?'<h4 class="section-gap">سجل آخر عمليات الجرد</h4><div class="summary-list">'+expenseCustodyCounts.slice(0,10).map(row=>'<div class="summary-line"><span>'+(row.frequency==="weekly"?"جرد أسبوعي":"جرد يومي")+' · '+dateText(row.period_start)+(row.frequency==="weekly"?" إلى "+dateText(row.period_end):"")+(row.notes?" · "+esc(row.notes):"")+'</span><strong class="'+(Number(row.difference)<0?"negative":(Number(row.difference)>0?"positive":""))+'">'+(Number(row.difference)>0?"+":"")+money(row.difference)+'</strong></div>').join("")+'</div>':'<p class="muted">لم يتم تسجيل أي جرد حتى الآن.</p>')+'</section>'+
      '<section class="panel section-gap"><h3>فلترة مصروفات الشهر</h3><div class="form-grid"><label>البند<select id="expenseFilterCategory">'+expenseCategoryOptions(monthExpenses,expenseFilters.category)+'</select></label><label>الموظف<select id="expenseFilterEmployee">'+expenseEmployeeOptions(monthExpenses,expenseFilters.employee)+'</select></label><div class="full card-actions"><button class="btn btn-primary btn-small" type="button" data-action="apply-expense-filters">تطبيق الفلترة</button><button class="btn btn-outline btn-small" type="button" data-action="clear-expense-filters">مسح الفلاتر</button></div></div><p class="muted">عدد النتائج بعد الفلترة: '+shownExpenses.length+' · إجمالي الشهر بالكامل: '+money(monthExpenseTotal)+'</p></section>'+
      '<section class="panel section-gap"><h3>التقارير اليومية والشهرية</h3><div class="form-grid"><label>نوع التقرير<select id="expenseReportMode"><option value="daily"'+(expenseReportMode==="daily"?" selected":"")+'>يومي</option><option value="monthly"'+(expenseReportMode==="monthly"?" selected":"")+'>شهري</option></select></label><label>الفترة<input id="expenseReportValue" type="'+(expenseReportMode==="daily"?"date":"month")+'" value="'+esc(expenseReportValue||(expenseReportMode==="daily"?today():cairoMonthKey()))+'"></label><div class="full card-actions"><button class="btn btn-primary btn-small" type="button" data-action="show-expense-report">عرض التقرير</button><button class="btn btn-outline btn-small" type="button" data-action="export-expense-report">تصدير CSV متوافق مع Excel</button></div></div><div class="summary-list section-gap"><div class="summary-line"><span>إجمالي التقرير</span><strong>'+money(reportTotal)+'</strong></div><div class="summary-line"><span>عدد المصروفات</span><strong>'+reportRows.length+'</strong></div>'+reportBreakdown.map(x=>'<div class="summary-line"><span>'+esc(x.category)+'</span><strong>'+money(x.total)+'</strong></div>').join("")+'</div><p class="muted">ملف CSV متوافق مع Excel.</p></section>'+
      '<section class="panel section-gap"><h3>استرداد المصروفات — حساب AN المستقل</h3><p class="panel-note">هذه الحركات تخص عهدة AN فقط. لا تدخل في دفتر الخزينة أو سيولة شراء السيارات أو الحساب الرئيسي.</p><form id="anReimbursableExpenseForm" class="form-grid"><label>الشخص / الجهة المطلوب منها الاسترداد<input name="party_name" maxlength="160" required></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label class="full">البيان<input name="description" maxlength="500" required placeholder="سبب الدفع ولماذا سيُسترد"></label><div class="full"><button class="btn btn-primary" type="submit">تسجيل مصروف قابل للاسترداد وخصمه من العهدة</button></div></form><div class="section-gap"><h4>المبالغ المستحقة للاسترداد</h4>'+(expenseCustodyReimbursements.length?'<div class="data-list">'+expenseCustodyReimbursements.map(x=>'<article class="data-card"><div class="data-card-head"><div><strong>'+esc(x.party_name)+'</strong><div class="data-card-sub">'+dateText(x.movement_date)+' · '+esc(x.description)+'</div></div><strong>'+money(x.outstanding_amount)+'</strong></div><div class="data-card-grid"><div class="data-cell"><span>الأصل</span><strong>'+money(x.original_amount)+'</strong></div><div class="data-cell"><span>المسترد</span><strong>'+money(x.returned_amount)+'</strong></div></div><form id="anReimbursableReturnForm" class="form-grid" data-reimbursement-id="'+esc(x.id)+'"><label>مبلغ رجع للعهدة<input name="amount" type="number" min="0.01" max="'+Number(x.outstanding_amount).toFixed(2)+'" step="0.01" required></label><label>تاريخ الاسترداد<input name="date" type="date" value="'+today()+'" required></label><label class="full">ملاحظات<input name="notes" maxlength="500"></label><div class="full"><button class="btn btn-outline btn-small" type="submit">تسجيل الاسترداد وإضافته للعهدة</button></div></form></article>').join('')+'</div>':empty("لا توجد مبالغ مستحقة للاسترداد حاليًا."))+'</div></section>'+
      '<section class="panel section-gap"><h3>العهدة المسلمة من المدير</h3><p class="muted">زيادة العهدة أو استرداد جزء منها تتم من لوحة المدير. سجل كل مصروف فعلي هنا ليُخصم من رصيد العهدة.</p><div class="summary-list section-gap">'+(movements||'<p class="muted">لا توجد حركات عهدة بعد.</p>')+'</div></section>'+
      '<section class="panel section-gap"><h3>تسجيل مصروف فعلي بواسطة AN</h3><p class="muted">يُسجل المصروف مباشرة في مصروفات المعرض ويُخصم من العهدة بعد نجاح الحفظ.</p><form id="anActualExpenseForm" class="form-grid"><label>بند المصروف<select name="category" required><option value="" selected>يتحدد تلقائيًا من البيان</option><option>إيجار</option><option>رواتب وأجور</option><option>كهرباء ومرافق</option><option>مستلزمات</option><option>صيانة</option><option>تسويق وإعلانات</option><option>انتقالات</option><option>رسوم حكومية</option><option>أخرى</option></select></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>السيارة المرتبطة (للصيانة)<select name="car_id">'+carOptions+'</select></label><label>طريقة الدفع<select name="payment_method"><option>نقداً</option><option>تحويل بنكي</option><option>شيك</option><option>بطاقة</option><option>أخرى</option></select></label><label>المستلم / المورد<input name="recipient" maxlength="160"></label><label class="full">البيان<input name="description" maxlength="500" required placeholder="اكتب وصف المصروف وسيتم تحديد البند تلقائيًا"></label><p class="muted full">سيختار النظام بند المصروف من كلمات البيان، ويمكنك تغييره يدويًا قبل الحفظ.</p><label class="full">ملاحظات<textarea name="notes" rows="2"></textarea></label><div class="full"><button class="btn btn-primary" type="submit">تسجيل المصروف وخصمه من العهدة</button></div></form></section>'+
      '<section class="panel section-gap"><h3>المصروفات الفعلية المسجلة — '+esc(expenseMonthTitle(selectedMonth))+'</h3>'+expenseMonthNavigator(selectedMonth)+'<div class="kpi-grid">'+kpi("إجمالي مصروفات الشهر",money(monthExpenseTotal),monthExpenses.length+" مصروف مسجل","red")+kpi("عدد المصروفات",monthExpenses.length,"كل مصروفات الشهر دون استثناء","")+'</div><div class="summary-list section-gap">'+(monthExpenseBreakdown.map(x=>'<div class="summary-line"><span>'+esc(x.category)+' · '+x.rows.length+' حركة</span><strong>'+money(x.total)+'</strong></div>').join("")||'<p class="muted">لا توجد مصروفات مسجلة في هذا الشهر.</p>')+'</div>'+(expenseCards?'<div class="data-list">'+expenseCards+'</div>':empty("لا توجد مصروفات مطابقة في الشهر المحدد."))+'</section>'+
      '<section class="panel section-gap"><h3>صندوق الطلبات المعلقة ('+pending+')</h3><p class="muted">راجع كل طلب ثم اعتمده أو ارفضه. عند الرفض سيُطلب منك تسجيل السبب، والطلب المرفوض يظل محفوظًا في سجل المراجعة.</p>'+(pendingRequestCards?'<div class="data-list">'+pendingRequestCards+'</div>':empty("لا توجد طلبات معلقة حاليًا."))+'</section>'+
      '<section class="panel section-gap"><h3>سجل الطلبات السابقة ('+(allRequests.length-pending)+')</h3>'+(requestHistoryCards?'<div class="data-list">'+requestHistoryCards+'</div>':empty("لا توجد طلبات سابقة."))+'</section>';
    return role==="expense_reviewer" ? compactAnWorkspaceSections(pageHtml) : pageHtml;
  }


  function isHrManager(){return Boolean(session&&session.user&&role==="employee_manager");}
  function isDesignatedEmployeeAccount() {
    return Boolean(session && session.user && String(session.user.email||"").toLowerCase()==="an01028111@gmail.com");
  }
  async function loadEmployeeAttendance() {
    const result=await db.from("employee_attendance").select("id,attendance_date,clock_in_at,clock_out_at").eq("user_id",session.user.id).order("attendance_date",{ascending:false}).limit(30);
    if(result.error)throw result.error;
    employeeAttendanceRows=result.data||[];
  }
  function cairoToday(){
    return new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  }
  function cairoMonthKey(){return cairoToday().slice(0,7);}
  function cairoClockMinutes(value){
    if(!value)return null;
    const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Cairo",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(value));
    const values=Object.fromEntries(parts.map(x=>[x.type,x.value]));
    return Number(values.hour)*60+Number(values.minute);
  }
  function employeeMonthStats(userId,monthKey){
    const rows=hrAttendanceRows.filter(r=>String(r.user_id)===String(userId)&&String(r.attendance_date).startsWith(monthKey+"-"));
    let lateMinutes=0,lateDays=0,incompleteCheckoutDays=0;
    rows.forEach(r=>{
      const clock=cairoClockMinutes(r.clock_in_at);
      const late=clock===null?0:Math.max(0,clock-735);
      lateMinutes+=late;
      if(late>0)lateDays++;
      if(!r.clock_out_at)incompleteCheckoutDays++;
    });
    return {rows,attendanceDays:rows.length,lateMinutes,lateDays,incompleteCheckoutDays};
  }
  async function loadEmployeePortalHrData(){
    const [p,s,e,t,r,a]=await Promise.all([
      db.from('hr_employee_profiles').select('full_name,department,job_title,hire_date').eq('user_id',session.user.id).maybeSingle(),
      db.from('hr_salary_settings').select('monthly_salary').eq('user_id',session.user.id).maybeSingle(),
      db.from('hr_payroll_entries').select('period_month,entry_type,amount,description,status').eq('user_id',session.user.id).neq('status','cancelled').order('effective_date',{ascending:false}).limit(50),
      db.from('hr_tasks').select('id,title,description,due_date,status').eq('assigned_to',session.user.id).order('due_date').limit(50),
      db.from('hr_performance_reviews').select('review_period,score,strengths,improvement_areas,goals').eq('user_id',session.user.id).order('review_period',{ascending:false}).limit(12),
      db.from('hr_advance_requests').select('id,amount,period_month,reason,status,manager_note,created_at').eq('user_id',session.user.id).order('created_at',{ascending:false}).limit(30)
    ]);for(const x of [p,s,e,t,r,a])if(x.error)throw x.error;employeePortalHr={profile:p.data,salary:s.data,entries:e.data||[],tasks:t.data||[],reviews:r.data||[],advanceRequests:a.data||[]};
  }
  function renderEmployeeHrPortal(){
    const host=$('employeeHrPortal');if(!host)return;
    const p=employeePortalHr.profile;
    const advanceCards=employeePortalHr.advanceRequests.map(a=>'<article class="data-card"><div class="data-card-head"><strong>'+money(a.amount)+' · '+esc(String(a.period_month).slice(0,7))+'</strong>'+badge(a.status==='pending'?'قيد المراجعة':(a.status==='approved'?'موافق عليها':(a.status==='rejected'?'مرفوضة':'ملغاة')),a.status==='approved'?'ok':(a.status==='rejected'?'warn':'gold'))+'</div><p>'+esc(a.reason)+'</p>'+(a.manager_note?'<p class="muted">ملاحظة الإدارة: '+esc(a.manager_note)+'</p>':'')+'</article>').join('');
    host.innerHTML='<section class="panel section-gap"><h2>ملفي الوظيفي</h2>'+(p?'<p><strong>'+esc(p.full_name)+'</strong> · '+esc(p.department||'—')+' · '+esc(p.job_title||'—')+'</p>':'<p class="muted">لا يوجد ملف وظيفي مرتبط.</p>')+'<h3>مستحقاتي</h3><p>الراتب الشهري: '+(employeePortalHr.salary?money(employeePortalHr.salary.monthly_salary):'غير محدد')+'</p><div class="summary-list">'+employeePortalHr.entries.map(e=>'<div class="summary-line"><span>'+esc(e.entry_type)+' · '+esc(String(e.period_month).slice(0,7))+' · '+esc(e.description||'')+'</span><strong>'+money(e.amount)+'</strong></div>').join('')+'</div></section><section class="panel section-gap"><h2>طلبات السلف</h2><div class="data-list">'+(advanceCards||'<p class="muted">لم ترسل طلب سلفة بعد.</p>')+'</div></section><section class="panel section-gap"><h2>مهامي</h2><div class="data-list">'+employeePortalHr.tasks.map(t=>'<article class="data-card"><strong>'+esc(t.title)+'</strong><p>'+esc(t.description||'')+' · '+dateText(t.due_date)+' · '+esc(t.status)+'</p>'+(t.status!=='completed'?'<button class="btn btn-outline btn-small" data-employee-task="'+esc(t.id)+'" data-status="'+(t.status==='pending'?'in_progress':'completed')+'">'+(t.status==='pending'?'بدء المهمة':'إنهاء المهمة')+'</button>':'')+'</article>').join('')+'</div><h3>تقييماتي</h3><div class="data-list">'+employeePortalHr.reviews.map(x=>'<article class="data-card"><strong>'+esc(String(x.review_period).slice(0,7))+' · '+esc(x.score)+'/100</strong><p>'+esc(x.strengths||'')+' · '+esc(x.improvement_areas||'')+' · '+esc(x.goals||'')+'</p></article>').join('')+'</div></section>';
  }
  async function setEmployeeTaskStatus(id,status){const q=await db.rpc('hr_employee_update_task_status',{p_task_id:id,p_status:status});if(q.error)throw q.error;await loadEmployeePortalHrData();renderEmployeeHrPortal();toast('تم تحديث حالة المهمة.','success');}
  function renderEmployeePortal(){
    const todayDate=cairoToday();
    const row=employeeAttendanceRows.find(item=>item.attendance_date===todayDate);
    const gate=$("employeeAttendanceGate");
    const work=$("employeeWorkArea");
    if(!gate||!work)return;
    work.hidden=!row;
    renderEmployeeHrPortal();
    const time=row&&row.clock_in_at?new Date(row.clock_in_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"";
    gate.innerHTML='<section class="panel"><div class="data-card-head"><div><p class="eyebrow">الحضور اليومي</p><h2>'+todayDate+'</h2><p class="muted">يجب تسجيل الحضور من شبكة المعرض المعتمدة قبل استخدام بوابة الموظف.</p></div>'+badge(row?(row.clock_out_at?"تم تسجيل الحضور والانصراف":"تم تسجيل الحضور"):"بانتظار تسجيل الحضور",row?"ok":"gold")+'</div>'+(row?'<p class="form-feedback">وقت تسجيل الحضور: <strong>'+esc(time)+'</strong></p>'+(row.clock_out_at?'<p class="muted">تم تسجيل الانصراف لهذا اليوم.</p>':'<button class="btn btn-outline" data-action="employee-clock-out">تسجيل الانصراف</button>'):'<p class="panel-note">لن تظهر طلبات المصروفات والإجازات قبل نجاح التحقق من شبكة المعرض وتسجيل الحضور.</p><button class="btn btn-primary btn-wide" data-action="employee-clock-in">تسجيل الحضور الآن</button>')+'</section>';
  }
  async function employeeNetworkClock(action){
    const result=await db.functions.invoke("employee-attendance",{body:{action:action==="in"?"clock_in":"clock_out"}});
    if(result.error)throw new Error(result.data&&result.data.error||result.error.message||"تعذر تسجيل الحضور.");
    await loadEmployeeAttendance();
    renderEmployeePortal();
    toast(action==="in"?"تم تسجيل الحضور بنجاح من شبكة المعرض.":"تم تسجيل الانصراف بوقت الخادم.","success");
  }
  async function loadEmployeeCustomers() {
    const result=await db.from("employee_customer_records").select("id,full_name,phone,id_image_path,created_at").eq("user_id",session.user.id).order("created_at",{ascending:false});
    if(result.error)throw result.error;
    employeeCustomerRows=await Promise.all((result.data||[]).map(async row=>{
      if(!row.id_image_path)return Object.assign({},row,{signed_image_url:""});
      const signed=await db.storage.from("employee-id-documents").createSignedUrl(row.id_image_path,90);
      return Object.assign({},row,{signed_image_url:signed.error?"":signed.data.signedUrl});
    }));
  }
  function renderEmployeeAttendance() {
    const todayDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const todayRow=employeeAttendanceRows.find(row=>row.attendance_date===todayDate);
    const history=employeeAttendanceRows.map(row=>'<article class="data-card"><div class="data-card-head"><strong>'+dateText(row.attendance_date)+'</strong>'+badge(row.clock_out_at?"انصرف":"حضور مسجل",row.clock_out_at?"ok":"warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>وقت الحضور</span><strong>'+ (row.clock_in_at?new Date(row.clock_in_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"—")+'</strong></div><div class="data-cell"><span>وقت الانصراف</span><strong>'+(row.clock_out_at?new Date(row.clock_out_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"لم يسجل بعد")+'</strong></div></div></article>').join("");
    return heading("الحضور والانصراف","تسجيل وقت الحضور والانصراف باستخدام توقيت خادم قاعدة البيانات.",'<button class="btn btn-outline btn-small" data-action="refresh-attendance">تحديث</button>')+
      '<section class="panel"><div class="data-card-head"><div><p class="eyebrow">تسجيل اليوم</p><h3>'+todayDate+'</h3><p class="muted">الوقت يُحفظ من الخادم وليس من ساعة الجهاز.</p></div>'+badge(todayRow?(todayRow.clock_out_at?"تم الانصراف":"تم تسجيل الحضور"):"لم يسجل اليوم",todayRow&&todayRow.clock_out_at?"ok":(todayRow?"warn":""))+'</div><div class="card-actions">'+(todayRow?(todayRow.clock_out_at?'<button class="btn btn-outline" disabled>تم تسجيل الانصراف اليوم</button>':'<button class="btn btn-danger" data-action="clock-out">تسجيل الانصراف</button>'):'<button class="btn btn-primary" data-action="clock-in">تسجيل الحضور</button>')+'</div></section>'+
      '<section class="section-gap"><h3>سجل آخر 30 يومًا</h3>'+(history?'<div class="data-list">'+history+'</div>':empty("لا توجد سجلات حضور حتى الآن."))+'</section>';
  }
  function renderEmployeeCustomers() {
    const cards=employeeCustomerRows.map(row=>'<article class="data-card"><div class="data-card-head"><div><strong>'+esc(row.full_name)+'</strong><div class="data-card-sub" dir="ltr">'+esc(row.phone)+'</div></div><button class="btn btn-danger btn-small" data-action="delete-employee-customer" data-id="'+esc(row.id)+'">حذف</button></div>'+(row.signed_image_url?'<a href="'+esc(row.signed_image_url)+'" target="_blank" rel="noopener"><img class="customer-id-scan" src="'+esc(row.signed_image_url)+'" alt="صورة بطاقة العميل"></a>':'<p class="muted">لا توجد صورة بطاقة مرفقة.</p>')+'</article>').join("");
    return heading("ملفات العملاء","حفظ الاسم ورقم الهاتف وصورة البطاقة في مساحة خاصة بهذا الحساب.",'<button class="btn btn-outline btn-small" data-action="refresh-employee-customers">تحديث</button>')+
      '<section class="panel"><form id="employeeCustomerForm" class="form-stack"><label>اسم العميل<input name="full_name" type="text" minlength="2" maxlength="160" required></label><label>رقم الهاتف<input name="phone" type="tel" inputmode="tel" maxlength="30" required dir="ltr" placeholder="01xxxxxxxxx"></label><label>صورة البطاقة الشخصية<input name="id_image" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"><span class="field-hint">على الهاتف يمكن فتح الكاميرا الخلفية لالتقاط صورة البطاقة. الحد الأقصى 10 ميجابايت.</span></label><button class="btn btn-primary" type="submit">حفظ ملف العميل</button></form></section>'+
      '<section class="section-gap"><h3>العملاء المحفوظون ('+employeeCustomerRows.length+')</h3>'+(cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد ملفات عملاء محفوظة."))+'</section>';
  }
  async function saveEmployeeCustomer(form) {
    if(!isDesignatedEmployeeAccount()||role!=="employee_manager")throw new Error("غير مصرح بهذا القسم.");
    const fullName=String(form.elements.full_name.value||"").trim(), phone=String(form.elements.phone.value||"").trim();
    const file=form.elements.id_image.files&&form.elements.id_image.files[0];
    if(fullName.length<2||phone.length<6)throw new Error("أدخل اسمًا ورقم هاتف صحيحين.");
    let imagePath=null;
    if(file){
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>10*1024*1024)throw new Error("صيغة الصورة غير مدعومة أو حجمها أكبر من 10 ميجابايت.");
      const ext=file.type==="image/png"?"png":(file.type==="image/webp"?"webp":"jpg");
      imagePath=session.user.id+"/"+crypto.randomUUID()+"."+ext;
      const uploaded=await db.storage.from("employee-id-documents").upload(imagePath,file,{contentType:file.type,upsert:false});
      if(uploaded.error)throw uploaded.error;
    }
    const inserted=await db.from("employee_customer_records").insert({user_id:session.user.id,full_name:fullName,phone,id_image_path:imagePath}).select("id").single();
    if(inserted.error){if(imagePath)await db.storage.from("employee-id-documents").remove([imagePath]);throw inserted.error;}
    await loadEmployeeCustomers();render();toast("تم حفظ ملف العميل بصورة خاصة.","success");
  }
  async function deleteEmployeeCustomer(id) {
    if(!isDesignatedEmployeeAccount())return;
    const row=employeeCustomerRows.find(item=>String(item.id)===String(id));
    if(!row||!confirm("هل أنت متأكد من حذف ملف العميل وصورة البطاقة؟"))return;
    const removed=await db.from("employee_customer_records").delete().eq("id",id);
    if(removed.error){toast("تعذر حذف الملف: "+removed.error.message,"error");return;}
    if(row.id_image_path)await db.storage.from("employee-id-documents").remove([row.id_image_path]);
    await loadEmployeeCustomers();render();toast("تم حذف ملف العميل.","success");
  }
  async function loadHrData() {
    if(!isHrManager())throw new Error("غير مصرح بإدارة الموارد البشرية.");
    const [profiles,leaves,attendance,salaries,closures,documents,payrollEntries,tasks,reviews,advances,audit]=await Promise.all([
      db.from("hr_employee_profiles").select("*").order("full_name"),
      db.from("hr_leave_requests").select("*").order("created_at",{ascending:false}).limit(200),
      db.from("employee_attendance").select("id,user_id,attendance_date,clock_in_at,clock_out_at").order("attendance_date",{ascending:false}).limit(1000),
      db.from("hr_salary_settings").select("*").order("employee_name"),
      db.from("hr_payroll_closures").select("*").order("period_month",{ascending:false}).limit(500),
      db.from("hr_employee_documents").select("*").order("created_at",{ascending:false}).limit(300),
      db.from("hr_payroll_entries").select("*").order("effective_date",{ascending:false}).limit(500),
      db.from("hr_tasks").select("*").order("created_at",{ascending:false}).limit(500),
      db.from("hr_performance_reviews").select("*").order("review_period",{ascending:false}).limit(300),
      db.from("hr_advance_requests").select("*").order("created_at",{ascending:false}).limit(300),
      db.from("audit_logs").select("id,created_at,event_type,entity_type,description").eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(150)
    ]);
    for(const result of [profiles,leaves,attendance,salaries,closures,documents,payrollEntries,tasks,reviews,advances,audit])if(result.error)throw result.error;
    hrProfiles=profiles.data||[];hrLeaveRequests=leaves.data||[];hrAttendanceRows=attendance.data||[];hrSalarySettings=salaries.data||[];hrPayrollClosures=closures.data||[];
    hrDocuments=documents.data||[];hrPayrollEntries=payrollEntries.data||[];hrTasks=tasks.data||[];hrReviews=reviews.data||[];hrAdvanceRequests=advances.data||[];hrAuditRows=audit.data||[];
    if(!hrSelectedMonth)hrSelectedMonth=cairoMonthKey();
  }
  function hrExtendedHtml(){
    const opts=hrProfiles.map(p=>'<option value="'+esc(p.user_id)+'">'+esc(p.full_name)+'</option>').join('');
    const docs=hrDocuments.map(d=>'<article class="data-card"><strong>'+esc(hrProfiles.find(p=>p.user_id===d.user_id)?.full_name||'موظف')+' · '+esc(d.title)+'</strong><div class="card-actions"><button class="btn btn-outline btn-small" data-action="hr-doc-open" data-id="'+esc(d.id)+'">فتح</button><button class="btn btn-danger btn-small" data-action="hr-doc-delete" data-id="'+esc(d.id)+'">حذف</button></div></article>').join('');
    const payroll=hrPayrollEntries.map(e=>'<article class="data-card"><strong>'+esc(hrProfiles.find(p=>p.user_id===e.user_id)?.full_name||'موظف')+' · '+money(e.amount)+'</strong><p>'+esc(e.entry_type)+' · '+esc(String(e.period_month).slice(0,7))+' · '+esc(e.status)+'</p></article>').join('');
    const advances=hrAdvanceRequests.map(a=>'<article class="data-card"><div class="data-card-head"><strong>'+esc(hrProfiles.find(p=>p.user_id===a.user_id)?.full_name||'موظف')+' · '+money(a.amount)+'</strong>'+badge(a.status==='pending'?'بانتظار الموافقة':(a.status==='approved'?'مقبول':(a.status==='rejected'?'مرفوض':'ملغي')),a.status==='approved'?'ok':(a.status==='rejected'?'warn':'gold'))+'</div><p>'+esc(String(a.period_month).slice(0,7))+' · '+esc(a.reason)+'</p>'+(a.status==='pending'?'<div class="card-actions"><button class="btn btn-primary btn-small" data-action="review-advance-request" data-id="'+esc(a.id)+'" data-status="approved">موافقة</button><button class="btn btn-danger btn-small" data-action="review-advance-request" data-id="'+esc(a.id)+'" data-status="rejected">رفض</button></div>':(a.manager_note?'<p class="muted">ملاحظة: '+esc(a.manager_note)+'</p>':''))+'</article>').join('');
    const tasks=hrTasks.map(t=>'<article class="data-card"><strong>'+esc(t.title)+'</strong><p>'+esc(hrProfiles.find(p=>p.user_id===t.assigned_to)?.full_name||'موظف')+' · '+dateText(t.due_date)+' · '+esc(t.status)+'</p><button class="btn btn-outline btn-small" data-action="hr-task-status" data-id="'+esc(t.id)+'" data-status="'+(t.status==='pending'?'in_progress':'completed')+'">'+(t.status==='pending'?'بدء':'إكمال')+'</button></article>').join('');
    const reviews=hrReviews.map(x=>'<article class="data-card"><strong>'+esc(hrProfiles.find(p=>p.user_id===x.user_id)?.full_name||'موظف')+' · '+esc(String(x.review_period).slice(0,7))+' · '+esc(x.score)+'/100</strong><p>'+esc(x.strengths||'')+' · '+esc(x.improvement_areas||'')+' · '+esc(x.goals||'')+'</p></article>').join('');
    return '<section class="panel section-gap"><h3>طلبات السلف</h3><p class="muted">مراجعة الطلبات واعتمادها أو رفضها. الموافقة لا تعني صرف المبلغ؛ يتم تسجيل الصرف لاحقًا في بنود الرواتب.</p><div class="data-list">'+(advances||empty('لا توجد طلبات سلف.'))+'</div></section>'+
    '<section class="panel section-gap"><h3>مستندات الموظفين</h3><form id="hrDocumentForm" class="form-grid two"><label>الموظف<select name="user_id" required><option value="">اختر</option>'+opts+'</select></label><label>اسم المستند<input name="title" required></label><label>النوع<select name="document_type"><option value="contract">عقد</option><option value="id">هوية</option><option value="certificate">شهادة</option><option value="warning">إنذار</option><option value="other">أخرى</option></select></label><label>تاريخ انتهاء المستند / العقد (اختياري)<input name="expires_on" type="date"></label><label>الملف<input name="file" type="file" required accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx"></label><button class="btn btn-primary">رفع المستند</button></form><div class="data-list section-gap">'+(docs||empty('لا توجد مستندات.'))+'</div></section>'+
    '<section class="panel section-gap"><h3>السلف والمكافآت والخصومات</h3><form id="hrPayrollEntryForm" class="form-grid two"><label>الموظف<select name="user_id" required><option value="">اختر</option>'+opts+'</select></label><label>النوع<select name="entry_type"><option value="advance">سلفة</option><option value="bonus">مكافأة</option><option value="deduction">خصم</option><option value="advance_repayment">استرداد سلفة</option></select></label><label>المبلغ<input name="amount" type="number" min="0.01" step="0.01" required></label><label>الشهر<input name="period_month" type="month" value="'+esc(hrSelectedMonth||cairoMonthKey())+'" required></label><label>التاريخ<input name="effective_date" type="date" value="'+cairoToday()+'" required></label><label>البيان<input name="description"></label><button class="btn btn-primary">حفظ البند</button></form><div class="data-list section-gap">'+(payroll||empty('لا توجد بنود.'))+'</div></section>'+
    '<section class="panel section-gap"><h3>المهام</h3><form id="hrTaskForm" class="form-grid two"><label>الموظف<select name="assigned_to" required><option value="">اختر</option>'+opts+'</select></label><label>المهمة<input name="title" required></label><label>موعد التسليم<input name="due_date" type="date"></label><label>الأولوية<select name="priority"><option value="normal">عادية</option><option value="high">مرتفعة</option><option value="urgent">عاجلة</option><option value="low">منخفضة</option></select></label><label class="full-field">التفاصيل<textarea name="description"></textarea></label><button class="btn btn-primary">إسناد المهمة</button></form><div class="data-list section-gap">'+(tasks||empty('لا توجد مهام.'))+'</div></section>'+
    '<section class="panel section-gap"><h3>تقييم الأداء</h3><form id="hrReviewForm" class="form-grid two"><label>الموظف<select name="user_id" required><option value="">اختر</option>'+opts+'</select></label><label>الشهر<input name="review_period" type="month" value="'+esc(hrSelectedMonth||cairoMonthKey())+'" required></label><label>الدرجة / 100<input name="score" type="number" min="0" max="100" required></label><label>نقاط القوة<input name="strengths"></label><label>مجالات التحسين<input name="improvement_areas"></label><label>الأهداف<input name="goals"></label><button class="btn btn-primary">حفظ التقييم</button></form><div class="data-list section-gap">'+(reviews||empty('لا توجد تقييمات.'))+'</div></section>'+
    '<section class="panel section-gap"><h3>التقارير وسجل العمليات</h3><button class="btn btn-outline" data-action="hr-export-excel">تصدير CSV متوافق مع Excel</button> <button class="btn btn-primary" data-action="hr-export-pdf">تصدير PDF</button><div class="summary-list section-gap">'+hrAuditRows.map(x=>'<div class="summary-line"><span>'+esc(x.description||x.entity_type)+'</span><strong>'+new Date(x.created_at).toLocaleString('ar-EG')+'</strong></div>').join('')+'</div></section>';
  }
  function renderHrPage(){
    const people=staffRows.filter(x=>["user","suspended","employee_manager"].includes(x.role));
    const profileMap=new Map(hrProfiles.map(x=>[String(x.user_id),x]));
    const nameFor=id=>{const p=profileMap.get(String(id));const u=people.find(x=>String(x.user_id)===String(id));return p&&p.full_name||u&&u.email||"موظف";};
    const active=hrProfiles.filter(x=>x.employment_status==="active").length;
    const pending=hrLeaveRequests.filter(x=>x.status==="pending").length;
    const todayDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
    const presentToday=new Set(hrAttendanceRows.filter(x=>x.attendance_date===todayDate).map(x=>String(x.user_id))).size;
    const pendingTasks=hrTasks.filter(x=>x.status==='pending'||x.status==='in_progress').length;
    const incompleteToday=hrAttendanceRows.filter(x=>x.attendance_date===todayDate&&!x.clock_out_at).length;
    const openPayroll=hrProfiles.filter(p=>p.employment_status!=='inactive'&&!hrPayrollClosures.some(x=>String(x.user_id)===String(p.user_id)&&String(x.period_month).slice(0,7)===(hrSelectedMonth||cairoMonthKey()))).length;
    const options=people.map(x=>'<option value="'+esc(x.user_id)+'">'+esc(x.email||x.user_id)+'</option>').join("");
    const profiles=hrProfiles.map(p=>{
      const user=people.find(x=>String(x.user_id)===String(p.user_id));
      return '<article class="data-card"><div class="data-card-head"><div><strong>'+esc(p.full_name)+'</strong><div class="data-card-sub">'+esc(p.job_title||"بدون مسمى وظيفي")+' · '+esc(p.department||"بدون قسم")+'</div></div>'+badge(p.employment_status==="active"?"على رأس العمل":(p.employment_status==="on_leave"?"إجازة":"غير نشط"),p.employment_status==="active"?"ok":"warn")+'</div><div class="data-card-grid"><div class="data-cell"><span>حساب الدخول</span><strong>'+esc(user&&user.email||"—")+'</strong></div><div class="data-cell"><span>الهاتف</span><strong dir="ltr">'+esc(p.phone||"—")+'</strong></div><div class="data-cell"><span>تاريخ التعيين</span><strong>'+dateText(p.hire_date)+'</strong></div></div><div class="card-actions"><button class="btn btn-outline btn-small" data-action="edit-hr-profile" data-id="'+esc(p.user_id)+'">تعديل الملف</button></div></article>';
    }).join("");
    const leaveCards=hrLeaveRequests.map(r=>'<article class="data-card"><div class="data-card-head"><div><strong>'+esc(nameFor(r.user_id))+'</strong><div class="data-card-sub">'+({annual:"سنوية",sick:"مرضية",emergency:"عارضة",unpaid:"بدون أجر",other:"أخرى"}[r.leave_type]||r.leave_type)+' · '+dateText(r.start_date)+' إلى '+dateText(r.end_date)+'</div></div>'+badge(r.status==="pending"?"بانتظار المراجعة":(r.status==="approved"?"مقبولة":"مرفوضة"),r.status==="approved"?"ok":(r.status==="rejected"?"warn":"gold"))+'</div><p>'+esc(r.reason||"لا توجد تفاصيل")+'</p>'+(r.status==="pending"?'<div class="card-actions"><button class="btn btn-primary btn-small" data-action="review-hr-leave" data-id="'+esc(r.id)+'" data-status="approved">اعتماد</button><button class="btn btn-danger btn-small" data-action="review-hr-leave" data-id="'+esc(r.id)+'" data-status="rejected">رفض</button></div>':(r.manager_note?'<p class="muted">ملاحظة الإدارة: '+esc(r.manager_note)+'</p>':""))+'</article>').join("");
    const salaryCards=hrSalarySettings.map(s=>'<div class="summary-line"><span>'+esc(s.employee_name)+'</span><strong>'+money(s.monthly_salary)+' شهريًا</strong></div>').join("");
    const lateSuggestions=hrAttendanceRows.slice(0,120).map(r=>{
      const profile=profileMap.get(String(r.user_id));
      const employeeName=profile&&profile.full_name||"";
      const salary=hrSalarySettings.find(x=>String(x.employee_name).trim()===String(employeeName).trim());
      let lateMinutes=0;
      if(r.clock_in_at){
        const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Africa/Cairo",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(r.clock_in_at));
        const values=Object.fromEntries(parts.map(x=>[x.type,x.value]));
        lateMinutes=Math.max(0,(Number(values.hour)*60+Number(values.minute))-735);
      }
      const proposed=salary?lateMinutes*(Number(salary.monthly_salary)/30/8/60):0;
      return '<div class="summary-line"><span>'+esc(nameFor(r.user_id))+' · '+dateText(r.attendance_date)+' · تأخير '+lateMinutes+' دقيقة'+(salary?'':' · الراتب غير مربوط بملف الموظف')+'</span><strong>'+(salary?money(proposed):"—")+'</strong></div>';
    }).join("");
    const monthKey=hrSelectedMonth||cairoMonthKey();
    const todayRows=hrAttendanceRows.filter(r=>r.attendance_date===todayDate);
    const todayStatuses=hrProfiles.filter(p=>p.employment_status==="active").map(p=>{
      const r=todayRows.find(x=>String(x.user_id)===String(p.user_id));
      if(!r)return '<div class="summary-line"><span>'+esc(p.full_name)+'</span><strong>'+badge("لم يسجل حضور اليوم","warn")+'</strong></div>';
      const late=cairoClockMinutes(r.clock_in_at)>735;
      const state=!r.clock_out_at?"لم يسجل الانصراف":(late?"حضر متأخرًا وانصرف":"حضر وانصرف");
      return '<div class="summary-line"><span>'+esc(p.full_name)+' · '+new Date(r.clock_in_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"})+' / '+(r.clock_out_at?new Date(r.clock_out_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"—")+'</span><strong>'+badge(state,!r.clock_out_at?"gold":(late?"warn":"ok"))+'</strong></div>';
    }).join("");
    const monthlyAttendance=hrProfiles.map(p=>{
      const stats=employeeMonthStats(p.user_id,monthKey);
      const lines=stats.rows.map(r=>{
        const late=cairoClockMinutes(r.clock_in_at)>735;
        const status=!r.clock_out_at?"انصراف غير مسجل":(late?"حضور متأخر":"حضور مكتمل");
        return '<div class="summary-line"><span>'+dateText(r.attendance_date)+'</span><strong>'+new Date(r.clock_in_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"})+' / '+(r.clock_out_at?new Date(r.clock_out_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"—")+' · '+badge(status,!r.clock_out_at?"gold":(late?"warn":"ok"))+'</strong></div>';
      }).join("");
      return '<article class="data-card"><div class="data-card-head"><strong>'+esc(p.full_name)+'</strong>'+badge(stats.attendanceDays+" يوم حضور","ok")+'</div><div class="summary-list">'+(lines||'<p class="muted">لا توجد سجلات حضور لهذا الشهر.</p>')+'</div></article>';
    }).join("");
    const monthlyPayroll=hrProfiles.filter(p=>p.employment_status!=="inactive").map(p=>{
      const salary=hrSalarySettings.find(x=>String(x.user_id||"")===String(p.user_id))||hrSalarySettings.find(x=>String(x.employee_name).trim()===String(p.full_name).trim());
      const stats=employeeMonthStats(p.user_id,monthKey);
      const closed=hrPayrollClosures.find(x=>String(x.user_id)===String(p.user_id)&&String(x.period_month).slice(0,7)===monthKey);
      const deduction=salary?Math.round(stats.lateMinutes*(Number(salary.monthly_salary)/30/8/60)*100)/100:0;
      const adjustments=hrPayrollEntries.filter(e=>String(e.user_id)===String(p.user_id)&&String(e.period_month).slice(0,7)===monthKey&&['approved','paid'].includes(e.status));
      const bonus=adjustments.filter(e=>e.entry_type==='bonus').reduce((n,e)=>n+Number(e.amount||0),0);
      const manualDeductions=adjustments.filter(e=>['deduction','advance','advance_repayment'].includes(e.entry_type)).reduce((n,e)=>n+Number(e.amount||0),0);
      const net=salary?Math.max(0,Number(salary.monthly_salary)-deduction-manualDeductions+bonus):0;
      const details=closed
        ? '<p class="form-feedback">تم تقفيل الشهر في '+dateText(String(closed.closed_at).slice(0,10))+' · '+money(closed.proposed_deduction)+' خصم مقترح · '+money(closed.suggested_net_salary)+' صافي مقترح</p>'
        : '<p class="panel-note">أيام الحضور: '+stats.attendanceDays+' · أيام التأخير: '+stats.lateDays+' · دقائق التأخير بعد السماح: '+stats.lateMinutes+' · انصراف غير مسجل: '+stats.incompleteCheckoutDays+'</p><p><strong>الراتب:</strong> '+(salary?money(salary.monthly_salary):"غير مربوط")+' · <strong>الخصم المقترح:</strong> '+(salary?money(deduction):"—")+' · <strong>مكافآت:</strong> '+money(bonus)+' · <strong>سلف وخصومات:</strong> '+money(manualDeductions)+' · <strong>الصافي المقترح:</strong> '+(salary?money(net):"—")+'</p>';
      return '<article class="data-card"><div class="data-card-head"><div><strong>'+esc(p.full_name)+'</strong><div class="data-card-sub">'+monthKey+'</div></div>'+badge(closed?"مقفل":"مفتوح",closed?"ok":"gold")+'</div>'+details+(!closed?'<div class="card-actions"><button class="btn btn-primary btn-small" data-action="close-employee-month" data-user-id="'+esc(p.user_id)+'" '+(!salary?'disabled':'')+'>تقفيل الشهر لهذا الموظف</button></div>':"")+'</article>';
    }).join("");
    const attendance=hrAttendanceRows.slice(0,120).map(r=>'<div class="summary-line"><span>'+esc(nameFor(r.user_id))+' · '+dateText(r.attendance_date)+'</span><strong>'+(r.clock_in_at?new Date(r.clock_in_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"—")+' / '+(r.clock_out_at?new Date(r.clock_out_at).toLocaleTimeString("ar-EG",{hour:"2-digit",minute:"2-digit",timeZone:"Africa/Cairo"}):"لم ينصرف")+'</strong></div>').join("");
    return heading("إدارة الموارد البشرية","ملفات الموظفين والإجازات ومتابعة الحضور في مساحة إدارية مخصصة.",'<button class="btn btn-outline btn-small" data-action="refresh-hr">تحديث البيانات</button>')+
      '<div class="kpi-grid">'+kpi("ملفات الموظفين",hrProfiles.length,"ملفات الموارد البشرية","blue")+kpi("موظفون على رأس العمل",active,"حالة نشطة","green")+kpi("طلبات إجازة معلقة",pending,"تحتاج قرارًا",pending?"red":"")+kpi("حضور اليوم",presentToday,"موظفون سجلوا حضورهم","gold")+kpi("مهام قيد التنفيذ",pendingTasks,"مهام مفتوحة","blue")+kpi("انصراف غير مسجل",incompleteToday,"يحتاج متابعة",incompleteToday?"red":"")+kpi("تقفيل رواتب مفتوح",openPayroll,"موظفون لم يُقفل شهرهم","gold")+'</div>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>إنشاء حساب مستقل لموظف</h3><p class="panel-note">أدخل رقم الهاتف المصري وكلمة المرور. يُنشأ الحساب بصلاحية موظف عادية، وليس مديرًا.</p></div></div><form id="hrCreateEmployeeForm" class="form-grid two"><label>اسم الموظف<input name="full_name" required minlength="2" maxlength="160"></label><label>رقم الهاتف المصري<input name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="20" dir="ltr" placeholder="012XXXXXXXX"></label><label>كلمة المرور<input name="password" type="password" autocomplete="new-password" required minlength="8" maxlength="72"></label><label>الراتب الشهري (جنيه)<input name="monthly_salary" type="number" min="0" step="0.01" value="5000" required dir="ltr"></label><div class="form-actions"><button class="btn btn-primary" type="submit">إنشاء حساب الموظف</button></div></form></section>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>إضافة / تحديث ملف موظف</h3><p class="panel-note">اربط الملف بحساب دخول موجود أو حدّث بياناته وراتبه.</p></div></div><form id="hrProfileForm" class="form-grid two"><label>حساب الموظف<select name="user_id" required><option value="">اختر الحساب</option>'+options+'</select></label><label>الاسم الكامل<input name="full_name" required minlength="2" maxlength="160"></label><label>رقم الهاتف<input name="phone" maxlength="30" dir="ltr"></label><label>القسم<input name="department" maxlength="100" placeholder="المبيعات / الحسابات / الإدارة"></label><label>المسمى الوظيفي<input name="job_title" maxlength="100"></label><label>الراتب الشهري (جنيه)<input name="monthly_salary" type="number" min="0" step="0.01" dir="ltr"></label><label>يوم صرف الراتب شهريًا (اختياري)<input name="payment_day" type="number" min="1" max="28" step="1" placeholder="من 1 إلى 28"></label><label>تاريخ التعيين<input name="hire_date" type="date"></label><label>الحالة<select name="employment_status"><option value="active">على رأس العمل</option><option value="on_leave">إجازة</option><option value="inactive">غير نشط</option></select></label><label class="full-field">ملاحظات<textarea name="notes" maxlength="2000" rows="2"></textarea></label><div class="form-actions"><button class="btn btn-primary" type="submit">حفظ ملف الموظف</button><button class="btn btn-ghost" type="reset">تفريغ الحقول</button></div></form></section>'+
      '<section class="section-gap"><div class="section-title-row"><h3>دليل الموظفين ('+hrProfiles.length+')</h3></div>'+(profiles?'<div class="data-list">'+profiles+'</div>':empty("لا توجد ملفات موظفين بعد."))+'</section>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>طلبات الإجازات</h3><p class="panel-note">تُحفظ الطلبات بانتظار مراجعة مدير الموارد البشرية.</p></div></div>'+(leaveCards?'<div class="data-list">'+leaveCards+'</div>':empty("لا توجد طلبات إجازة."))+'</section>'+
      '<section class="panel section-gap"><h3>الرواتب الشهرية</h3><p class="panel-note">الرواتب المسجلة حسب الأسماء التي زودت بها الإدارة. اربط كل اسم بحساب الموظف من ملف الموظف بالاسم نفسه.</p><div class="summary-list">'+(salaryCards||'<p class="muted">لا توجد رواتب مسجلة.</p>')+'</div></section>'+
      '<section class="panel section-gap"><div class="section-title-row"><div><h3>تقفيل الشهر لكل موظف</h3><p class="panel-note">يتم حفظ التقفيل كملخص مستقل للموظف والشهر. الخصومات مقترحة فقط ولا تُخصم تلقائيًا. لا تُحتسب أيام الغياب من عدم وجود سجل؛ يلزم تحديد جدول أيام العمل أولًا.</p></div><label>الشهر <input type="month" id="hrPayrollMonth" value="'+esc(monthKey)+'"></label></div><div class="data-list">'+(monthlyPayroll||empty("لا توجد ملفات موظفين نشطة."))+'</div></section>'+
      '<section class="panel section-gap"><h3>حالة الحضور والانصراف اليوم</h3><p class="panel-note">حالة كل موظف نشط، مع وقت الحضور والانصراف. عدم وجود سجل يعني «لم يسجل» وليس غيابًا معتمدًا.</p><div class="summary-list">'+(todayStatuses||'<p class="muted">لا توجد ملفات موظفين نشطة.</p>')+'</div></section>'+
      '<section class="panel section-gap"><h3>تفاصيل الحضور والانصراف للشهر</h3><p class="panel-note">السجلات المسجلة لكل موظف في '+esc(monthKey)+'.</p><div class="data-list">'+(monthlyAttendance||empty("لا توجد سجلات."))+'</div></section>'+
      '<section class="panel section-gap"><h3>مقترحات خصم التأخير — غير مطبقة</h3><p class="panel-note">موعد الحضور 12:00 ظهرًا، وفترة السماح 15 دقيقة. بعد 12:15 يُحسب الخصم المقترح على أساس الراتب الشهري ÷ 30 ÷ 8 ÷ 60. لا يُخصم أي مبلغ تلقائيًا.</p><div class="summary-list">'+(lateSuggestions||'<p class="muted">لا توجد سجلات حضور لحساب التأخير.</p>')+'</div></section>'+
      '<section class="panel section-gap"><h3>سجل الحضور للفريق</h3><p class="panel-note">آخر 120 حركة حضور محملة من قاعدة البيانات.</p><div class="summary-list">'+(attendance||'<p class="muted">لا توجد حركات حضور مسجلة.</p>')+'</div></section>'+hrExtendedHtml();
  }
  async function hrAudit(description,type,id,data){const q=await db.from('audit_logs').insert({user_id:session.user.id,event_type:'hr',entity_type:type,entity_id:String(id||''),description,after_data:data||{},created_by:session.user.id});if(q.error)console.warn('HR audit failed',q.error.code);}
  async function hrUploadDocument(form){if(!isHrManager())throw new Error('غير مصرح.');const d=form.elements,file=d.file.files[0],userId=d.user_id.value,title=d.title.value.trim();const allowed=['application/pdf','image/jpeg','image/png','image/webp','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];if(!file||!userId||title.length<2||!allowed.includes(file.type)||file.size>20*1024*1024)throw new Error('اختر ملفًا صالحًا لا يتجاوز 20 ميجابايت.');const path=userId+'/'+crypto.randomUUID()+'.'+(file.name.split('.').pop()||'bin').replace(/[^a-z0-9]/gi,'');const u=await db.storage.from('hr-employee-documents').upload(path,file,{contentType:file.type});if(u.error)throw u.error;const s=await db.from('hr_employee_documents').insert({user_id:userId,title,document_type:d.document_type.value,file_path:path,expires_on:d.expires_on.value||null,uploaded_by:session.user.id});if(s.error){await db.storage.from('hr-employee-documents').remove([path]);throw s.error;}await hrAudit('رفع مستند موظف','hr_employee_documents',path,{title});await loadHrData();render();}
  async function hrSavePayrollEntry(form){const d=new FormData(form),month=String(d.get('period_month')||''),amountValue=Number(d.get('amount'));if(!/^\\d{4}-\\d{2}$/.test(month)||!Number.isFinite(amountValue)||amountValue<=0)throw new Error('تحقق من الشهر والمبلغ.');const p={user_id:d.get('user_id'),period_month:month+'-01',entry_type:d.get('entry_type'),amount:amountValue,effective_date:d.get('effective_date'),description:d.get('description')||'',status:'approved',created_by:session.user.id,approved_by:session.user.id,approved_at:new Date().toISOString()};const q=await db.from('hr_payroll_entries').insert(p);if(q.error)throw q.error;await hrAudit('إضافة بند راتب','hr_payroll_entries',p.user_id,{amount:amountValue,entry_type:p.entry_type});await loadHrData();render();}
  async function hrSaveTask(form){const d=new FormData(form),p={assigned_to:d.get('assigned_to'),title:d.get('title'),description:d.get('description')||'',due_date:d.get('due_date')||null,priority:d.get('priority'),status:'pending',created_by:session.user.id};const q=await db.from('hr_tasks').insert(p);if(q.error)throw q.error;await hrAudit('إسناد مهمة','hr_tasks',p.assigned_to,{title:p.title});await loadHrData();render();}
  async function hrSaveReview(form){const d=new FormData(form),m=String(d.get('review_period')||''),score=Number(d.get('score'));if(!/^\d{4}-\d{2}$/.test(m)||score<0||score>100)throw new Error('تحقق من الشهر والدرجة.');const p={user_id:d.get('user_id'),review_period:m+'-01',score,strengths:d.get('strengths')||'',improvement_areas:d.get('improvement_areas')||'',goals:d.get('goals')||'',reviewer_id:session.user.id};const q=await db.from('hr_performance_reviews').upsert(p,{onConflict:'user_id,review_period'});if(q.error)throw q.error;await hrAudit('تقييم أداء موظف','hr_performance_reviews',p.user_id,{score,review_period:p.review_period});await loadHrData();render();}
  function hrExportExcel(){const rows=[['الموظف','الهاتف','القسم','المسمى','الراتب','الحضور','أيام التأخير','دقائق التأخير','السلف','المكافآت','الخصومات']];hrProfiles.forEach(p=>{const s=hrSalarySettings.find(x=>String(x.user_id)===String(p.user_id)),st=employeeMonthStats(p.user_id,hrSelectedMonth||cairoMonthKey()),es=hrPayrollEntries.filter(x=>String(x.user_id)===String(p.user_id)&&String(x.period_month).slice(0,7)===(hrSelectedMonth||cairoMonthKey())&&['approved','paid'].includes(x.status)),sum=types=>es.filter(x=>types.includes(x.entry_type)).reduce((n,x)=>n+Number(x.amount||0),0);rows.push([p.full_name,p.phone,p.department,p.job_title,s?s.monthly_salary:'',st.attendanceDays,st.lateDays,st.lateMinutes,sum(['advance']),sum(['bonus']),sum(['deduction','advance_repayment'])]);});const xesc=v=>String(v==null?'':v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');const xml='<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="HR"><Table>'+rows.map((row,i)=>'<Row>'+row.map((v,j)=>'<Cell><Data ss:Type="'+(i>0&&j>=4&&j<=10&&v!==''?'Number':'String')+'">'+xesc(v)+'</Data></Cell>').join('')+'</Row>').join('')+'</Table></Worksheet></Workbook>';const url=URL.createObjectURL(new Blob([xml],{type:'application/vnd.ms-excel;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='IRF-Motors-HR-'+(hrSelectedMonth||cairoMonthKey())+'.xls';link.click();URL.revokeObjectURL(url);}
  function hrExportPdf(){const month=hrSelectedMonth||cairoMonthKey(),rows=hrProfiles.map(p=>{const s=hrSalarySettings.find(x=>String(x.user_id)===String(p.user_id)),st=employeeMonthStats(p.user_id,month),es=hrPayrollEntries.filter(x=>String(x.user_id)===String(p.user_id)&&String(x.period_month).slice(0,7)===month&&['approved','paid'].includes(x.status)),bonus=es.filter(x=>x.entry_type==='bonus').reduce((n,x)=>n+Number(x.amount||0),0),ded=es.filter(x=>['advance','deduction','advance_repayment'].includes(x.entry_type)).reduce((n,x)=>n+Number(x.amount||0),0);return '<tr><td>'+esc(p.full_name)+'</td><td>'+esc(p.department||'')+'</td><td>'+(s?money(s.monthly_salary):'—')+'</td><td>'+st.attendanceDays+'</td><td>'+st.lateMinutes+'</td><td>'+money(bonus)+'</td><td>'+money(ded)+'</td></tr>';}).join('');const w=window.open('','_blank');if(!w){toast('اسمح بفتح نافذة التقرير للطباعة.','error');return;}w.document.write('<!doctype html><html lang=ar dir=rtl><meta charset=utf-8><title>تقرير الموارد البشرية</title><style>body{font-family:Arial;padding:24px;color:#152033}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{border:1px solid #ccd3df;padding:8px;text-align:right}th{background:#eef2f8}@media print{button{display:none}}</style><h1>ISLAM RAAFAT AL-FAYED MOTORS - تقرير الموارد البشرية</h1><p>الشهر: '+esc(month)+' · التاريخ: '+esc(cairoToday())+'</p><table><tr><th>الموظف</th><th>القسم</th><th>الراتب</th><th>الحضور</th><th>التأخير</th><th>المكافآت</th><th>السلف والخصومات</th></tr>'+rows+'</table><script>onload=()=>print()<\\/script></html>');w.document.close();}
  async function saveHrProfile(form){
    if(!isHrManager())throw new Error("غير مصرح.");
    const data={user_id:form.elements.user_id.value,full_name:form.elements.full_name.value.trim(),phone:form.elements.phone.value.trim(),department:form.elements.department.value.trim(),job_title:form.elements.job_title.value.trim(),hire_date:form.elements.hire_date.value||null,employment_status:form.elements.employment_status.value,notes:form.elements.notes.value.trim(),updated_at:new Date().toISOString()};
    if(!data.user_id||data.full_name.length<2)throw new Error("اختر حسابًا وأدخل الاسم الكامل.");
    if(form.elements.monthly_salary&&String(form.elements.monthly_salary.value).trim()!==""&&(!Number.isFinite(Number(form.elements.monthly_salary.value))||Number(form.elements.monthly_salary.value)<0))throw new Error("تحقق من قيمة الراتب الشهري.");
    const result=await db.from("hr_employee_profiles").upsert(data,{onConflict:"user_id"});
    if(result.error)throw result.error;
    const salaryValue=String(form.elements.monthly_salary?.value||"").trim();
    let salaryRow=hrSalarySettings.find(x=>String(x.user_id||"")===data.user_id)||hrSalarySettings.find(x=>String(x.employee_name).trim()===data.full_name);
    if(salaryValue!==""){
      const salaryPayload={employee_name:data.full_name,monthly_salary:Number(salaryValue),user_id:data.user_id,payment_day:form.elements.payment_day&&form.elements.payment_day.value?Number(form.elements.payment_day.value):null,updated_at:new Date().toISOString()};
      const salaryResult=salaryRow
        ? await db.from("hr_salary_settings").update(salaryPayload).eq("id",salaryRow.id)
        : await db.from("hr_salary_settings").insert(salaryPayload);
      if(salaryResult.error)throw salaryResult.error;
    }else if(salaryRow&&String(salaryRow.user_id||"")!==data.user_id){
      const linked=await db.from("hr_salary_settings").update({user_id:data.user_id,updated_at:new Date().toISOString()}).eq("id",salaryRow.id);
      if(linked.error)throw linked.error;
    }
    await hrAudit('تحديث ملف موظف','hr_employee_profiles',data.user_id,{full_name:data.full_name});
    await loadHrData();render();toast("تم حفظ ملف الموظف وربط راتبه بحسابه.","success");
  }
  async function createHrEmployee(form){
    if(!isHrManager())throw new Error("غير مصرح بإنشاء حسابات الموظفين.");
    const payload={full_name:form.elements.full_name.value.trim(),phone:normalizeEgyptPhone(form.elements.phone.value.trim()),password:form.elements.password.value,monthly_salary:Number(form.elements.monthly_salary.value)};
    if(payload.full_name.length<2||!payload.phone||payload.password.length<8||!Number.isFinite(payload.monthly_salary)||payload.monthly_salary<0)throw new Error("أكمل الاسم ورقم الهاتف المصري وكلمة مرور من 8 أحرف على الأقل والراتب بصورة صحيحة.");
    const result=await db.functions.invoke("hr-create-employee",{body:payload});
    if(result.error)throw new Error(result.data&&result.data.error||result.error.message||"تعذر إنشاء حساب الموظف.");
    await hrAudit('إنشاء حساب موظف','hr_employee_profiles',payload.phone,{full_name:payload.full_name});
    await loadStaff();await loadHrData();render();
    toast("تم إنشاء حساب الموظف برقم الهاتف وكلمة المرور وربطه بملف الموارد البشرية.","success");
  }
  async function closeHrEmployeeMonth(userId){
    if(!isHrManager())throw new Error("غير مصرح بتقفيل الرواتب.");
    const monthKey=hrSelectedMonth||cairoMonthKey();
    const periodMonth=monthKey+"-01";
    const profile=hrProfiles.find(p=>String(p.user_id)===String(userId));
    if(!profile)throw new Error("ملف الموظف غير موجود.");
    if(hrPayrollClosures.some(x=>String(x.user_id)===String(userId)&&String(x.period_month).slice(0,7)===monthKey))throw new Error("تم تقفيل هذا الشهر لهذا الموظف بالفعل.");
    const salary=hrSalarySettings.find(x=>String(x.user_id||"")===String(userId))||hrSalarySettings.find(x=>String(x.employee_name).trim()===String(profile.full_name).trim());
    if(!salary)throw new Error("اربط راتب الموظف بحسابه أولًا من ملف الموظف.");
    const stats=employeeMonthStats(userId,monthKey);
    const lateDeduction=Math.round(stats.lateMinutes*(Number(salary.monthly_salary)/30/8/60)*100)/100;
    const adjustments=hrPayrollEntries.filter(e=>String(e.user_id)===String(userId)&&String(e.period_month).slice(0,7)===monthKey&&['approved','paid'].includes(e.status));
    const bonus=adjustments.filter(e=>e.entry_type==='bonus').reduce((n,e)=>n+Number(e.amount||0),0);
    const otherDeductions=adjustments.filter(e=>['deduction','advance','advance_repayment'].includes(e.entry_type)).reduce((n,e)=>n+Number(e.amount||0),0);
    const proposed=lateDeduction+otherDeductions;
    const payload={user_id:userId,period_month:periodMonth,employee_name:profile.full_name,monthly_salary:Number(salary.monthly_salary),attendance_days:stats.attendanceDays,late_days:stats.lateDays,late_minutes:stats.lateMinutes,incomplete_checkout_days:stats.incompleteCheckoutDays,proposed_deduction:proposed,suggested_net_salary:Math.max(0,Number(salary.monthly_salary)-proposed+bonus),status:"closed",closed_by:session.user.id,notes:"تقفيل مقترح يشمل التأخير والسلف والخصومات والمكافآت المعتمدة؛ لا ينفذ أي صرف أو خصم تلقائيًا."};
    const result=await db.from("hr_payroll_closures").insert(payload);
    if(result.error){if(result.error.code==="23505")throw new Error("تم تقفيل هذا الشهر لهذا الموظف بالفعل.");throw result.error;}
    await hrAudit('تقفيل راتب شهري','hr_payroll_closures',userId,{period_month:periodMonth,proposed_deduction:proposed});
    await loadHrData();render();toast("تم تقفيل شهر "+monthKey+" للموظف "+profile.full_name+" دون تطبيق خصومات.","success");
  }
  async function reviewHrLeave(id,status){
    if(!isHrManager()||!["approved","rejected"].includes(status))return;
    const row=hrLeaveRequests.find(x=>String(x.id)===String(id));if(!row||row.status!=="pending")return;
    const note=prompt("ملاحظة الإدارة (اختياري):",row.manager_note||"");if(note===null)return;
    const result=await db.from("hr_leave_requests").update({status,manager_note:note.trim(),reviewed_by:session.user.id,reviewed_at:new Date().toISOString()}).eq("id",id).eq("status","pending");
    if(result.error)throw result.error;
    await hrAudit(status==='approved'?'اعتماد طلب إجازة':'رفض طلب إجازة','hr_leave_requests',id,{status,manager_note:note.trim()});
    await loadHrData();render();toast(status==="approved"?"تم اعتماد الإجازة.":"تم رفض طلب الإجازة.","success");
  }
  async function reviewHrAdvanceRequest(id,status){
    if(!isHrManager()||!["approved","rejected"].includes(status))return;
    const row=hrAdvanceRequests.find(x=>String(x.id)===String(id));if(!row||row.status!=="pending")return;
    const note=prompt("ملاحظة الإدارة (اختياري):",row.manager_note||"");if(note===null)return;
    const result=await db.from("hr_advance_requests").update({status,manager_note:note.trim(),reviewed_by:session.user.id,reviewed_at:new Date().toISOString()}).eq("id",id).eq("status","pending");
    if(result.error)throw result.error;
    await hrAudit(status==="approved"?"اعتماد طلب سلفة":"رفض طلب سلفة","hr_advance_requests",id,{status,manager_note:note.trim(),amount:row.amount});
    await loadHrData();render();toast(status==="approved"?"تمت الموافقة على طلب السلفة. يتم تسجيل الصرف لاحقًا.":"تم رفض طلب السلفة.","success");
  }
  async function employeeClock(action) {
    if(!isDesignatedEmployeeAccount())throw new Error("غير مصرح بهذا الإجراء.");
    const result=await db.rpc(action==="in"?"employee_clock_in":"employee_clock_out");
    if(result.error)throw result.error;
    await loadEmployeeAttendance();render();
    toast(action==="in"?"تم تسجيل الحضور بوقت الخادم.":"تم تسجيل الانصراف بوقت الخادم.","success");
  }
  function renderStaffPage() {
    const active=staffRows.filter(item=>item.role==="user").length;
    const suspended=staffRows.filter(item=>item.role==="suspended").length;
    const cards=staffRows.map(item=>{
      const roleLabel=item.role==="admin"?"مدير النظام":(item.role==="employee_manager"?"مدير الموظفين":(item.role==="suspended"?"موقوف":(item.role==="user"?"موظف نشط":"غير مضاف")));
      const roleClass=item.role==="admin"||item.role==="employee_manager"?"gold":(item.role==="user"?"ok":"warn");
      const canManage=item.role!=="admin"&&item.role!=="employee_manager";
      const action=item.role==="user"
        ? '<button class="btn btn-danger btn-small" data-action="toggle-staff-access" data-id="'+esc(item.user_id)+'" data-status="suspended">إيقاف الوصول</button>'
        : (canManage?'<button class="btn btn-primary btn-small" data-action="toggle-staff-access" data-id="'+esc(item.user_id)+'" data-status="user">تفعيل الوصول</button>':badge("صلاحية محمية","gold"));
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(item.email||"حساب بدون بريد")+'</div><div class="data-card-sub">تاريخ إنشاء الحساب: '+dateText(String(item.created_at||"").slice(0,10))+'</div></div>'+badge(roleLabel,roleClass)+'</div><div class="data-card-grid"><div class="data-cell"><span>إجمالي طلبات المصروفات</span><strong>'+Number(item.total_requests||0)+'</strong></div><div class="data-cell"><span>طلبات معلقة</span><strong>'+Number(item.pending_requests||0)+'</strong></div><div class="data-cell"><span>طلبات معتمدة</span><strong>'+Number(item.recorded_requests||0)+'</strong></div><div class="data-cell"><span>آخر طلب</span><strong>'+dateText(String(item.last_request_at||"").slice(0,10))+'</strong></div></div><div class="card-actions">'+action+'</div></article>';
    }).join("");
    return heading("الموظفون والصلاحيات","متابعة حسابات الدخول ونشاط طلبات المصروفات. يمكن تفعيل أو إيقاف حساب الموظف؛ لا يمكن ترقية حساب إلى مدير من هذه الشاشة.",'<button class="btn btn-outline btn-small" data-action="refresh-staff">تحديث القائمة</button>')+
      '<div class="kpi-grid">'+kpi("كل الحسابات",staffRows.length,"حسابات مسجلة","blue")+kpi("موظفون نشطون",active,"صلاحية موظف","green")+kpi("حسابات موقوفة",suspended,"لا يمكنها دخول النظام",suspended?"red":"")+'</div>'+
      '<section class="panel section-gap"><p class="panel-note">مؤشرات الأداء هنا تقيس طلبات المصروفات المسجلة في النظام فقط، ولا تمثل تقييمًا شاملًا لأداء الموظف. إيقاف الحساب لا يحذف بياناته أو طلباته.</p></section>'+
      (cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد حسابات مسجلة."));
  }

  function renderSettings() {
    return heading("الإعدادات والروابط","معلومات النظام والروابط التي تحتاجها للإدارة والتعديل.") +
      '<div class="two-col"><section class="panel"><h3>حالة الاتصال</h3><div class="summary-list">' +
      '<div class="summary-line"><span>المستخدم الحالي</span><strong>' + esc(session.user.email || "") + '</strong></div>' +
      '<div class="summary-line"><span>الصلاحية</span><strong class="positive">مدير النظام</strong></div>' +
      '<div class="summary-line"><span>قاعدة البيانات</span><strong class="positive">Supabase متصل</strong></div>' +
      '<div class="summary-line"><span>سجل البيانات</span><strong>' + (recordId ? "موجود ومحفوظ" : "سيتم إنشاؤه عند الحفظ") + '</strong></div>' +
      '</div><p class="panel-note section-gap">صلاحيات القراءة والكتابة تتحكم بها سياسات قاعدة البيانات نفسها، وليس شكل الواجهة.</p></section>' +
      '<section class="panel"><h3>نسخة احتياطية للبيانات</h3><p class="panel-note">يمكنك تنزيل نسخة JSON من بيانات الحساب الحالي للاحتفاظ بها. هذا لا يحذف أو يغيّر البيانات على قاعدة البيانات.</p><button class="btn btn-outline" data-action="backup-json">تنزيل نسخة احتياطية</button></section></div>' +
      '<section class="panel section-gap"><h3>إعادة ضبط بيانات النظام</h3><p class="panel-note">يمسح سيارات ومصروفات وذمم ورأس مال وحركات الشركاء ودفتر الحركات ومطابقات الخزينة للحساب الحالي فقط. تُنشأ نسخة سحابية كاملة قبل التنفيذ. تبقى إعدادات النظام وحساب المدير وسجل المراجعة والنسخ الاحتياطية وطلبات الموظفين وإشعارات النظام محفوظة.</p><div class="card-actions"><button class="btn btn-danger" data-action="reset-account-data">إعادة ضبط بيانات النظام</button></div><p class="panel-note">طلبات الموظفين محفوظة لأنها مرتبطة بحسابات الموظفين ولا يوجد بها حقل يحدد مالك المعرض. يمكن استعادتها من النسخة الاحتياطية عند الحاجة.</p></section>' +
      '<section class="panel section-gap"><h3>روابط الإدارة والتطوير</h3><div class="link-grid">' +
      '<a class="link-card" href="https://is-motors.vercel.app" target="_blank" rel="noopener"><strong>الموقع الرئيسي</strong><span>https://is-motors.vercel.app</span></a>' +
      '<a class="link-card" href="https://is-motors-admin.vercel.app" target="_blank" rel="noopener"><strong>بوابة الإدارة</strong><span>https://is-motors-admin.vercel.app</span></a>' +
      '<a class="link-card" href="https://github.com/abdoahme/is-2" target="_blank" rel="noopener"><strong>الكود البرمجي على GitHub</strong><span>github.com/abdoahme/is-2</span></a>' +
      '<a class="link-card" href="https://vercel.com/dashboard" target="_blank" rel="noopener"><strong>النشر والاستضافة على Vercel</strong><span>vercel.com/dashboard</span></a>' +
      '<a class="link-card" href="https://supabase.com/dashboard/project/xnogogvdxforrpdijuuu" target="_blank" rel="noopener"><strong>قاعدة البيانات والصلاحيات</strong><span>supabase.com/dashboard/project/xnogogvdxforrpdijuuu</span></a>' +
      '</div></section>';
  }

  function renderPartners() {
    const source = Array.isArray(state.partnerMovements) ? state.partnerMovements.slice() : [];
    const linkedCapitalIds = new Set(source.map(m=>m.sourceCapitalId == null ? "" : String(m.sourceCapitalId)).filter(Boolean));
    (state.capital || []).forEach(entry=>{
      if (!entry.partner || entry.linkedMovementId || (entry.id && linkedCapitalIds.has(String(entry.id)))) return;
      const linkedByCar = entry.sourceCarId && source.some(m=>m.type==="contribution" && String(m.sourceCarId||"")===String(entry.sourceCarId) && String(m.partner||"").trim()===String(entry.partner||"").trim());
      if (linkedByCar) return;
      const base = {partner:entry.partner,date:entry.date,note:entry.description || entry.movementType || "حركة رأس مال",sourceCarId:entry.sourceCarId,sourceCapitalId:entry.id};
      if (amount(entry.deposited)>0) source.push(Object.assign({},base,{id:"capital-in-"+entry.id,type:"contribution",amount:amount(entry.deposited)}));
      if (amount(entry.withdrawn)>0) source.push(Object.assign({},base,{id:"capital-out-"+entry.id,type:"payout",amount:amount(entry.withdrawn)}));
    });
    const q = ($("globalSearch").value || "").trim().toLowerCase();
    const filtered = source.filter(m => {
      const car = state.cars.find(c => String(c.id) === String(m.sourceCarId));
      const haystack = [m.partner,m.note,m.type,car && car.model,m.date].join(" ").toLowerCase();
      return !q || haystack.includes(q);
    }).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||"")));
    const sums = {contribution:0,payout:0,profit:0,loss:0};
    source.forEach(m => { if (sums[m.type] !== undefined) sums[m.type] += amount(m.amount); });
    const labels = {contribution:"مساهمة / إيداع",payout:"دفعات سحب الشركاء",profit:"أرباح",loss:"خسائر"};
    const cards = filtered.length ? '<div class="data-list">' + filtered.map(m=>{
      const car = state.cars.find(c => String(c.id) === String(m.sourceCarId));
      const label = labels[m.type] || m.type || "حركة شريك";
      const color = m.type==="contribution" || m.type==="profit" ? "ok" : "warn";
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">' + esc(m.partner || "شريك غير محدد") + '</div><div class="data-card-sub">' + esc(m.note || label) + '</div></div>' + badge(label,color) + '</div><div class="data-card-grid"><div class="data-cell"><span>قيمة الحركة</span><strong class="' + (m.type==="payout"?"negative":"positive") + '">' + money(m.amount) + '</strong></div><div class="data-cell"><span>التاريخ</span><strong>' + dateText(m.date) + '</strong></div><div class="data-cell"><span>السيارة المرتبطة</span><strong>' + esc(car ? car.model : "—") + '</strong></div><div class="data-cell"><span>نوع المصدر</span><strong>' + esc(m.sourceCarId ? "شراكة سيارة" : (m.type==="payout"?"سحب من رأس المال":"رأس مال")) + '</strong></div></div></article>';
    }).join("") + '</div>' : empty("لا توجد حركات شركاء مسجلة.");
    return heading("حركة الشركاء","متابعة مساهمات كل شريك وأرصدته ودفعات السحب المسجلة.",'<button class="btn btn-primary btn-small" data-action="add-partner-payout"' + (partnerBalances().some(x=>x.balance>0)?"":' disabled') + '>+ تسجيل دفعة سحب</button>') +
      '<div class="kpi-grid">' +
      kpi("إجمالي المساهمات",money(sums.contribution),"إيداعات ومساهمات","green") +
      kpi("دفعات سحب الشركاء",money(sums.payout),"مبالغ صُرفت للشركاء","red") +
      kpi("الأرباح المسجلة",money(sums.profit),"أرباح مرتبطة بالحركات","gold") +
      kpi("الخسائر المسجلة",money(sums.loss),"خسائر مرتبطة بالحركات","") +
      '</div>' + renderPartnerBalances() +
      '<section class="panel section-gap"><h3>دفعات سحب الشركاء وسجل الحركات</h3><p class="panel-note">كل دفعة سحب تُسجَّل هنا وتُخصم في الوقت نفسه من رصيد الشريك ورأس المال.</p>' + cards + '</section>';
  }
  function renderReports() {
    const allYears = Array.from(new Set(
      [].concat((state.trafficInvoices||[]).map(x=>String(x.date||"").slice(0,4)),state.cars.map(x=>String(x.date||"").slice(0,4)),
        state.cars.filter(isSoldCar).map(x=>String(x.saleDate||x.date||"").slice(0,4)),
        state.expenses.map(x=>String(x.date||"").slice(0,4)),
        state.capital.map(x=>String(x.date||"").slice(0,4)),
        state.debts.map(x=>String(x.dueDate||x.date||"").slice(0,4)),(state.rentalExpenses||[]).map(x=>String(x.date||"").slice(0,4)),(financialTransactions||[]).filter(x=>x.source_type==="rental_income").map(x=>String(x.transaction_date||"").slice(0,4)))
        .filter(x=>/^\d{4}$/.test(x))
    )).sort((a,b)=>b.localeCompare(a));
    const currentYear = String(new Date().getFullYear());
    if (!allYears.includes(currentYear)) allYears.unshift(currentYear);
    const months = ["كل الشهور","يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
    const yearsHtml = '<option value="ALL"' + (reportYear==="ALL"?" selected":"") + '>كل السنوات</option>' +
      allYears.map(y=>'<option value="' + esc(y) + '"' + (reportYear===y?" selected":"") + '>' + esc(y) + '</option>').join("");
    const monthsHtml = months.map((m,i)=>'<option value="' + (i===0?"ALL":i) + '"' + (String(reportMonth)===(i===0?"ALL":String(i))?" selected":"") + '>' + m + '</option>').join("");
    const inPeriod = (value) => {
      const date = String(value || "");
      if (reportYear !== "ALL" && !date.startsWith(reportYear)) return false;
      if (reportMonth !== "ALL" && !date.startsWith(reportYear + "-" + String(reportMonth).padStart(2,"0"))) return false;
      return true;
    };
    const cars = state.cars.filter(c=>inPeriod(c.date));
    const expenses = state.expenses.filter(e=>inPeriod(e.date));
    const debts = state.debts.filter(d=>inPeriod(d.date || d.dueDate));
    const capital = state.capital.filter(c=>inPeriod(c.date));
    const sold = state.cars.filter(c=>isSoldCar(c)&&inPeriod(c.saleDate||c.date));
    const revenue = sold.reduce((s,c)=>s+amount(c.salePrice),0);
    const cost = sold.reduce((s,c)=>s+amount(c.purchasePrice)+amount(c.prepCost),0);
    const gross = revenue-cost;
    const expenseTotal = operatingExpenseTotal(expenses);
    const reversedRentalIds=new Set((financialTransactions||[]).filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
    const rentalIncome=(financialTransactions||[]).filter(tx=>tx.source_type==="rental_income"&&tx.direction==="inflow"&&!tx.reversal_of&&!reversedRentalIds.has(String(tx.id))&&inPeriod(tx.transaction_date)).reduce((sum,tx)=>sum+amount(tx.amount),0);
    const rentalExpenses=(state.rentalExpenses||[]).filter(x=>inPeriod(x.date));
    const rentalExpenseTotal=rentalExpenses.reduce((sum,x)=>sum+amount(x.amount),0);
    const rentalNet=rentalIncome-rentalExpenseTotal;
    const rentalAssets=(state.rentalCars||[]).reduce((sum,x)=>sum+amount(x.purchaseCost),0);
    const carRemainingTotal = sold.reduce((s,c)=>s+carRemaining(c),0);
    const debtRemainingTotal = debts.filter(d=>String(d.nature||"").includes("لنا")).reduce((s,d)=>s+debtRemaining(d),0);
    const capitalIn = capital.reduce((s,c)=>s+amount(c.deposited),0);
    const capitalOut = capital.reduce((s,c)=>s+amount(c.withdrawn),0);
    const profitFromPeople = capital.filter(c=>c.profitLossType==="ربح من شخص").reduce((s,c)=>s+amount(c.profitLossAmount),0);
    const lossToPeople = capital.filter(c=>c.profitLossType==="خسارة لشخص").reduce((s,c)=>s+amount(c.profitLossAmount),0);
    const reportTransactions=(financialTransactions||[]).filter(tx=>inPeriod(tx.transaction_date));
    const commissionNet=commissionNetForTransactions(reportTransactions);
    const collectionTransactions=reportTransactions.filter(tx=>
      tx.category==="car_collection" || (tx.category==="reversal"&&["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type))
    );
    const collectionsInPeriod=collectionTransactions.reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
     const financeCommissionIncomeForPeriod=(state.financeCommissions||[]).filter(x=>x.status!=="cancelled"&&inPeriod(x.disbursedDate)).reduce((s,x)=>s+amount(x.commissionAmount),0);
    const trafficInvoicesInPeriod=(state.trafficInvoices||[]).filter(x=>inPeriod(x.date));
    const trafficRevenue=trafficInvoicesInPeriod.reduce((sum,x)=>sum+amount(x.customerAmount),0);
    const trafficCost=trafficInvoicesInPeriod.reduce((sum,x)=>sum+amount(x.actualCost),0);
    const trafficNetProfit=trafficRevenue-trafficCost;
    const trafficCollected=(state.trafficInvoices||[]).reduce((sum,x)=>sum+(x.collections||[]).filter(p=>inPeriod(p.date)).reduce((v,p)=>v+amount(p.amount),0),0);
    const trafficCostPaid=(state.trafficInvoices||[]).reduce((sum,x)=>sum+(x.costPayments||[]).filter(p=>inPeriod(p.date)).reduce((v,p)=>v+amount(p.amount),0),0);
    const showroomVehicleNetProfit=showroomVehicleProfit(sold);
     const partnerProfitShare=gross-showroomVehicleNetProfit;
     const trafficCollectedProfit=trafficInvoiceRealizedProfitForPeriod(reportStartDate,reportEndDate);
     const net = showroomVehicleNetProfit-expenseTotal+profitFromPeople-lossToPeople+financeCommissionIncomeForPeriod+trafficCollectedProfit;
     const totalResultIncludingBrokerage=net+commissionNet;
    let comparisonData=null,comparisonLabel="";
    if(reportYear!=="ALL"&&reportMonth!=="ALL"){
      const prevDate=new Date(Number(reportYear),Number(reportMonth)-2,1);
      const prevKey=prevDate.getFullYear()+"-"+String(prevDate.getMonth()+1).padStart(2,"0");
      const prevSold=state.cars.filter(c=>isSoldCar(c)&&String(c.saleDate||c.date||"").startsWith(prevKey));
      const prevRevenue=prevSold.reduce((sum,c)=>sum+amount(c.salePrice),0);
      const prevCost=prevSold.reduce((sum,c)=>sum+amount(c.purchasePrice)+amount(c.prepCost),0);
      const prevExpenses=operatingExpenseTotal(state.expenses.filter(e=>String(e.date||"").startsWith(prevKey)));
      const prevCapital=state.capital.filter(c=>String(c.date||"").startsWith(prevKey));
      const prevCommissionNet=commissionNetForTransactions((financialTransactions||[]).filter(tx=>String(tx.transaction_date||"").startsWith(prevKey)));
       const prevVehicleProfit=showroomVehicleProfit(prevSold);
       const prevNet=prevVehicleProfit-prevExpenses+prevCapital.filter(c=>c.profitLossType==="ربح من شخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)-prevCapital.filter(c=>c.profitLossType==="خسارة لشخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)+(state.trafficInvoices||[]).filter(x=>String(x.date||"").startsWith(prevKey)).reduce((sum,x)=>sum+amount(x.customerAmount)-amount(x.actualCost),0);
       comparisonData={revenue:prevRevenue,expenses:prevExpenses,net:prevNet,commissionNet:prevCommissionNet};
      comparisonLabel="مقارنة بالشهر السابق ("+prevKey+")";
    }else if(reportYear!=="ALL"&&reportMonth==="ALL"){
      const prevYear=String(Number(reportYear)-1);
      const prevSold=state.cars.filter(c=>isSoldCar(c)&&String(c.saleDate||c.date||"").startsWith(prevYear));
      const prevRevenue=prevSold.reduce((sum,c)=>sum+amount(c.salePrice),0);
      const prevCost=prevSold.reduce((sum,c)=>sum+amount(c.purchasePrice)+amount(c.prepCost),0);
      const prevExpenses=operatingExpenseTotal(state.expenses.filter(e=>String(e.date||"").startsWith(prevYear)));
      const prevCapital=state.capital.filter(c=>String(c.date||"").startsWith(prevYear));
      const prevCommissionNet=commissionNetForTransactions((financialTransactions||[]).filter(tx=>String(tx.transaction_date||"").startsWith(prevYear)));
       const prevVehicleProfit=showroomVehicleProfit(prevSold);
       const prevNet=prevVehicleProfit-prevExpenses+prevCapital.filter(c=>c.profitLossType==="ربح من شخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)-prevCapital.filter(c=>c.profitLossType==="خسارة لشخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)+(state.trafficInvoices||[]).filter(x=>String(x.date||"").startsWith(prevYear)).reduce((sum,x)=>sum+amount(x.customerAmount)-amount(x.actualCost),0);
       comparisonData={revenue:prevRevenue,expenses:prevExpenses,net:prevNet,commissionNet:prevCommissionNet};
      comparisonLabel="مقارنة بالسنة السابقة ("+prevYear+")";
    }
    const expenseCategories=new Map();
    expenses.filter(item=>!isVehiclePrepExpense(item)).forEach(item=>{const key=String(item.category||"غير مصنف");expenseCategories.set(key,(expenseCategories.get(key)||0)+amount(item.amount));});
    const categoryRows=Array.from(expenseCategories.entries()).sort((a,b)=>b[1]-a[1]);
     const comparisonPanel=comparisonData?'<section class="panel section-gap"><h3>مقارنة الأداء بالفترة السابقة</h3><p class="panel-note">'+esc(comparisonLabel)+'</p><div class="kpi-grid">'+kpi("أرباح المعرض السابقة",money(comparisonData.net),"دون الوساطة",comparisonData.net>=0?"green":"red")+kpi("عمولات الوساطة السابقة",money(comparisonData.commissionNet),"بند مستقل",comparisonData.commissionNet>=0?"green":"red")+kpi("تغير أرباح المعرض",money(net-comparisonData.net),"الحالي ناقص السابق",(net-comparisonData.net)>=0?"green":"red")+'</div></section>':'<section class="panel section-gap"><h3>مقارنة الأداء</h3><p class="panel-note">اختر سنة أو شهرًا محددًا لعرض مقارنة تلقائية مع الفترة السابقة.</p></section>';
    const expenseAnalysis='<section class="panel section-gap"><h3>تفصيل مصروفات الفترة حسب البند</h3><p class="panel-note">مصروفات الفترة المختارة مرتبة من الأعلى إلى الأقل.</p>'+(categoryRows.length?'<div class="summary-list">'+categoryRows.map(item=>'<div class="summary-line"><span>'+esc(item[0])+'</span><strong>'+money(item[1])+'</strong></div>').join("")+'</div>':empty("لا توجد مصروفات مسجلة في الفترة المحددة."))+'</section>';
    let closingText = "اعرض شهراً محدداً لمعرفة حالة التقفيل.";
    let closingClass = "gold";
    if (reportYear!=="ALL" && reportMonth!=="ALL") {
      const key = reportYear + "-" + String(reportMonth).padStart(2,"0");
      const closed = Boolean(state.closings && state.closings.months && state.closings.months[key]);
      closingText = closed ? "الشهر مقفل حسب السجل المحفوظ" : "الشهر مفتوح حسب السجل المحفوظ";
      closingClass = closed ? "ok" : "warn";
    } else if (reportYear!=="ALL" && reportMonth==="ALL") {
      const closed = Boolean(state.closings && state.closings.annual && state.closings.annual[reportYear]);
      closingText = closed ? "السنة مقفلة حسب السجل المحفوظ" : "السنة غير مقفلة حسب السجل المحفوظ";
      closingClass = closed ? "ok" : "warn";
    }
    return heading("التقارير والتقفيل","تقرير مشتريات ومبيعات ومصروفات ونتيجة الفترة من السجلات الحالية.",
      '<button class="btn btn-outline btn-small" data-action="print">طباعة / حفظ PDF</button><select id="reportYear" class="search-input" style="width:auto">' + yearsHtml + '</select><select id="reportMonth" class="search-input" style="width:auto"' + (reportYear==="ALL"?" disabled":"") + '>' + monthsHtml + '</select>') +
      '<div class="kpi-grid">' +
      kpi("إيرادات بيع السيارات",money(revenue),"السيارات المسجلة كمباعة بتاريخ البيع داخل الفترة","green") +
      kpi("التحصيلات الفعلية خلال الفترة",money(collectionsInPeriod),"دفعات العملاء المسجلة في دفتر الحركة","blue") +
      kpi("تكلفة السيارات المباعة",money(cost),"شراء وتجهيز السيارات المباعة","") +
      kpi("مجمل ربح / خسارة السيارات",money(gross),"قبل خصم حصة الشركاء والمصروفات",gross>=0?"gold":"red") +
      kpi("حصة الشركاء من أرباح السيارات",money(partnerProfitShare),"تُخصم قبل صافي ربح المعرض","") +
      kpi("مصروفات الفترة",money(expenseTotal),"مصروفات التشغيل","red") +
       kpi("إيرادات الفواتير المرورية",money(trafficRevenue),"الفواتير الصادرة خلال الفترة","green") +
       kpi("تكلفة الفواتير المرورية",money(trafficCost),"التكلفة المستحقة للفواتير","red") +
       kpi("صافي ربح الفواتير المرورية",money(trafficNetProfit),"الإيراد ناقص التكلفة","blue") +
       kpi("تحصيل الفواتير المرورية",money(trafficCollected),"ما تم قبضه فعليًا خلال الفترة","green") +
       kpi("تكاليف مرورية مدفوعة",money(trafficCostPaid),"ما تم دفعه فعليًا خلال الفترة","") +
       kpi("عمولات التمويل المستحقة",money(financeCommissionIncomeForPeriod),"بعد صرف التمويل","green") +
       kpi("صافي أرباح المعرض",money(net),"دون عمولات الوساطة",net>=0?"green":"red") +
       kpi("صافي عمولات الوساطة",money(commissionNet),"بند مستقل",commissionNet>=0?"green":"red") +
       kpi("الإجمالي مع الوساطة",money(totalResultIncludingBrokerage),"المعرض + صافي الوساطة",totalResultIncludingBrokerage>=0?"green":"red") +
      '</div><div class="two-col"><section class="panel"><h3>ملخص حركة الفترة</h3><div class="summary-list">' +
      '<div class="summary-line"><span>عدد السيارات المسجلة</span><strong>' + cars.length + '</strong></div>' +
      '<div class="summary-line"><span>عدد السيارات المباعة</span><strong>' + sold.length + '</strong></div>' +
      '<div class="summary-line"><span>المتبقي حاليًا على السيارات المباعة في الفترة</span><strong class="negative">' + money(carRemainingTotal) + '</strong></div>' +
      '<div class="summary-line"><span>الذمم المستحقة للمعرض</span><strong class="negative">' + money(debtRemainingTotal) + '</strong></div>' +
      '<div class="summary-line"><span>إيداعات رأس المال</span><strong class="positive">' + money(capitalIn) + '</strong></div>' +
      '<div class="summary-line"><span>مسحوبات رأس المال</span><strong class="negative">' + money(capitalOut) + '</strong></div>' +
      '</div></section><section class="panel"><h3>حالة التقفيل المالي</h3>' + badge(closingText,closingClass) +
      '<p class="panel-note section-gap">الحالة معروضة كما هي محفوظة في قاعدة البيانات. لا يتم إقفال فترة أو تعديل لقطة مالية تلقائياً من هذه الصفحة.</p>' +
      '<div class="summary-list"><div class="summary-line"><span>تقفيل شهري محفوظ</span><strong>' + Object.values((state.closings&&state.closings.months)||{}).filter(Boolean).length + '</strong></div>' +
      '<div class="summary-line"><span>تقفيل نصف سنوي محفوظ</span><strong>' + Object.values((state.closings&&state.closings.halves)||{}).filter(Boolean).length + '</strong></div>' +
      '<div class="summary-line"><span>تقفيل سنوي محفوظ</span><strong>' + Object.values((state.closings&&state.closings.annual)||{}).filter(Boolean).length + '</strong></div></div></section></div><section class="panel section-gap"><h3>نشاط تأجير السيارات — تقرير مستقل</h3><div class="summary-list"><div class="summary-line"><span>إجمالي أصول سيارات التأجير المسجلة</span><strong>'+money(rentalAssets)+'</strong></div><div class="summary-line"><span>إيرادات الإيجار المحصلة خلال الفترة</span><strong class="positive">'+money(rentalIncome)+'</strong></div><div class="summary-line"><span>مصروفات وصيانة التأجير خلال الفترة</span><strong class="negative">'+money(rentalExpenseTotal)+'</strong></div><div class="summary-line"><span>صافي نتيجة نشاط التأجير خلال الفترة</span><strong class="'+(rentalNet>=0?'positive':'negative')+'">'+money(rentalNet)+'</strong></div></div><p class="panel-note">هذا كشف مستقل لنشاط التأجير، ولا يخلط إيراداته أو مصروفاته مع أرباح بيع السيارات. أصول التأجير معروضة بقيمة الشراء المسجلة دون احتساب إهلاك.</p></section>'+comparisonPanel+expenseAnalysis;
  }


  function rentalCarHasOverlap(carId,startDate,endDate,excludeContractId) {
    return (state.rentalContracts||[]).some(contract=>
      String(contract.id)!==String(excludeContractId||"") &&
      String(contract.carId)===String(carId) &&
      contract.status!=="closed" &&
      String(contract.startDate||"")<=String(endDate||"") &&
      String(contract.endDate||"")>=String(startDate||"")
    );
  }
  function rentalCarIsAvailable(car) {
    const currentDate=today();
    return !rentalCarHasOverlap(car.id,currentDate,currentDate);
  }
  function rentalContractDays(start,end) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(String(start||""))||!/^\d{4}-\d{2}-\d{2}$/.test(String(end||"")))return 0;
    const a=new Date(start+"T00:00:00"),b=new Date(end+"T00:00:00");
    if(!Number.isFinite(a.getTime())||!Number.isFinite(b.getTime())||b<a)return 0;
    const valid=(d,value)=>d.getFullYear()===Number(value.slice(0,4))&&d.getMonth()+1===Number(value.slice(5,7))&&d.getDate()===Number(value.slice(8,10));
    if(!valid(a,start)||!valid(b,end))return 0;
    return Math.round((b-a)/86400000)+1;
  }
  function rentalRatesFromForm(data,car) {
    const dailyRaw=String(data.get("dailyRate")??"").trim();
    const monthlyRaw=String(data.get("monthlyRate")??"").trim();
    const monthly=monthlyRaw!==""?num(monthlyRaw):num(car&&car.monthlyRate);
    const daily=dailyRaw!==""?num(dailyRaw):(monthlyRaw!==""&&monthly>0?monthly/30:(num(car&&car.dailyRate)||monthly/30));
    return {dailyRate:daily,monthlyRate:monthly};
  }
  function rentalPricing(start,end,dailyRate,monthlyRate) {
    const days=rentalContractDays(start,end),daily=num(dailyRate),monthly=num(monthlyRate);
    if(!days||(!daily&&!monthly))return {days,months:0,extraDays:0,dailyRate:daily||(monthly/30),monthlyRate:monthly,total:0};
    if(monthly<=0)return {days,months:0,extraDays:days,dailyRate:daily,monthlyRate:0,total:days*daily};
    const startDate=new Date(start+"T00:00:00"),exclusiveEnd=new Date(end+"T00:00:00");
    exclusiveEnd.setDate(exclusiveEnd.getDate()+1);
    let months=0,anchor=new Date(startDate);
    while(months<1200){
      const next=new Date(startDate);
      next.setMonth(startDate.getMonth()+months+1);
      if(next.getDate()!==startDate.getDate())next.setDate(0);
      if(next>exclusiveEnd)break;
      months++;anchor=next;
    }
    const extraDays=Math.max(0,Math.round((exclusiveEnd-anchor)/86400000));
    const effectiveDaily=daily>0?daily:(monthly/30);
    return {days,months,extraDays,dailyRate:effectiveDaily,monthlyRate:monthly,total:(months*monthly)+(extraDays*effectiveDaily)};
  }
  function rentalContractCollectionBreakdown(contract,asOf) {
    const total=Math.max(0,amount(contract.totalAmount));
    const paid=Math.max(0,amount(contract.paidAmount));
    const todayKey=asOf||today();
    let accrued=0,usedDays=0;
    if(contract.startDate&&contract.endDate&&todayKey>=contract.startDate){
      const through=todayKey<contract.endDate?todayKey:contract.endDate;
      usedDays=rentalContractDays(contract.startDate,through);
      if(usedDays>0)accrued=rentalPricing(contract.startDate,through,contract.dailyRate,contract.monthlyRate).total;
    }
    accrued=Math.min(total,Math.max(0,accrued));
    const dueNow=Math.max(0,accrued-paid);
    const future=Math.max(0,total-Math.max(accrued,paid));
    return {total,paid,accrued,usedDays,dueNow,future,remaining:Math.max(0,total-paid)};
  }
  function openRentalCarEdit(id){
    const car=(state.rentalCars||[]).find(x=>String(x.id)===String(id));if(!car)throw new Error("سيارة التأجير غير موجودة.");
    const d=$("rentalCarEditDialog"),f=$("rental-car-edit-form");f.reset();
    ["model","plate","purchaseDate","purchaseCost","dailyRate","monthlyRate","ownerName","ownerCommissionMode","ownerCommissionValue","notes"].forEach(k=>{if(f.elements[k])f.elements[k].value=car[k]??"";});
    f.elements.carId.value=car.id;d.showModal();
  }
  function openRentalContractEdit(id){
    const x=(state.rentalContracts||[]).find(v=>String(v.id)===String(id));if(!x)throw new Error("عقد الإيجار غير موجود.");
    const d=$("rentalContractEditDialog"),f=$("rental-contract-edit-form");f.reset();
    const options=(state.rentalCars||[]).filter(car=>String(car.id)===String(x.carId)||!(state.rentalContracts||[]).some(other=>String(other.id)!==String(x.id)&&String(other.carId)===String(car.id)&&other.status!=="closed"&&String(other.startDate||"")<=String(x.endDate||"")&&String(other.endDate||"")>=String(x.startDate||""))).map(car=>'<option value="'+esc(car.id)+'">'+esc(car.model||"سيارة")+' · '+esc(car.plate||"بدون لوحة")+'</option>').join("");
    f.elements.carId.innerHTML=options;f.elements.carId.value=x.carId;
    ["customer","phone","startDate","endDate","dailyRate","monthlyRate","ownerCommissionValue","deposit","notes"].forEach(k=>{if(f.elements[k])f.elements[k].value=x[k]??"";});
    f.elements.contractId.value=x.id;if(f.elements.ownerCommissionMode)f.elements.ownerCommissionMode.value=x.ownerCommissionMode||"inherit";
    const payments=Array.isArray(x.payments)?x.payments:[];
    $("rentalContractEditHistory").innerHTML='<strong>سجل الدفعات والتحصيلات المحفوظة</strong><br>إجمالي الإيجار المحصل: '+money(x.paidAmount)+'<br>التأمين المستلم: '+money(x.depositCollected)+' · المرتجع: '+money(x.depositRefunded)+' · المحتجز: '+money(x.depositRetained)+'<br>'+(payments.length?payments.map((p,i)=>'دفعة '+(i+1)+': '+money(p.amount)+' — '+esc(p.date||"")+' — '+esc(p.method||"")).join("<br>"):"لا توجد دفعات إيجار مسجلة.")+'<br><small>التعديل لا يغيّر أي دفعة أو حركة خزنة سابقة.</small>';
    d.showModal();
  }

  function rentalOwnerCommission(contract,car,collected){
    const mode=contract&&contract.ownerCommissionMode&&contract.ownerCommissionMode!=="inherit"?contract.ownerCommissionMode:(car.ownerCommissionMode||"none");
    const value=amount(contract&&contract.ownerCommissionMode&&contract.ownerCommissionMode!=="inherit"?contract.ownerCommissionValue:car.ownerCommissionValue);
    if(mode==="percent")return Math.min(collected,collected*Math.max(0,Math.min(100,value))/100);
    if(mode==="fixed")return Math.min(collected,amount(contract&&contract.ownerCommissionMode&&contract.ownerCommissionMode!=="inherit"?contract.ownerCommissionValue:car.ownerCommissionValue)*Math.min(1,collected/Math.max(1,amount(contract.totalAmount))));
    return 0;
  }
  function rentalOwnerBalances(){
    const reversed=new Set(financialTransactions.filter(t=>t.reversal_of).map(t=>String(t.reversal_of)));
    const valid=financialTransactions.filter(t=>!t.reversal_of&&!reversed.has(String(t.id)));
    const groups=new Map();
    (state.rentalCars||[]).filter(car=>String(car.ownerName||"").trim()).forEach(car=>{
      const key=String(car.id),owner=String(car.ownerName||"").trim();
      const contracts=(state.rentalContracts||[]).filter(c=>String(c.carId)===key);
      let gross=0,commission=0;
      contracts.forEach(contract=>{
        const collected=valid.filter(t=>t.source_type==="rental_income"&&String(t.source_id||"")===String(contract.id)&&t.direction==="inflow").reduce((sum,t)=>sum+amount(t.amount),0);
        gross+=collected;commission+=rentalOwnerCommission(contract,car,collected);
      });
      const paid=valid.filter(t=>t.source_type==="rental_owner_payout"&&String(t.car_id||"")===key).reduce((sum,t)=>sum+amount(t.amount),0);
      const transferredToProfit=(state.rentalProfitSettlements||[]).filter(t=>String(t.carId)===key).reduce((sum,t)=>sum+amount(t.amount),0);
      const due=Math.max(0,gross-commission);
      const row={carId:key,car:car.model||"سيارة",plate:car.plate||"",owner,gross,commission,due,paid,transferredToProfit,balance:Math.max(0,due-paid-transferredToProfit)};
      groups.set(key,row);
    });
    return Array.from(groups.values());
  }
  function rentalProfitTransferRows(){
    const reversed=new Set(financialTransactions.filter(t=>t.reversal_of).map(t=>String(t.reversal_of)));
    const valid=financialTransactions.filter(t=>!t.reversal_of&&!reversed.has(String(t.id)));
    const ownerRows=rentalOwnerBalances();
    return (state.rentalCars||[]).map(car=>{
      const key=String(car.id),contracts=(state.rentalContracts||[]).filter(c=>String(c.carId)===key);
      let gross=0;
      contracts.forEach(contract=>{
        const collected=valid.filter(t=>t.source_type==="rental_income"&&String(t.source_id||"")===String(contract.id)&&t.direction==="inflow").reduce((sum,t)=>sum+amount(t.amount),0);
        gross+=collected;
      });
      const transferred=(state.rentalProfitSettlements||[]).filter(t=>String(t.carId)===key).reduce((sum,t)=>sum+amount(t.amount),0);
      const expenses=(state.rentalExpenses||[]).filter(t=>String(t.carId)===key).reduce((sum,t)=>sum+amount(t.amount),0);
      const ownerRow=String(car.ownerName||"").trim()?ownerRows.find(t=>t.carId===key):null;
      const available=ownerRow?Math.min(ownerRow.balance,Math.max(0,gross-expenses-ownerRow.paid-transferred)):Math.max(0,gross-expenses-transferred);
      return {carId:key,car:car.model||"سيارة",owner:String(car.ownerName||"").trim(),gross,expenses,transferred,available};
    });
  }
  function renderRentalOwners(){
    const rows=rentalOwnerBalances(),totalDue=rows.reduce((s,x)=>s+x.due,0),totalPaid=rows.reduce((s,x)=>s+x.paid,0),totalBalance=rows.reduce((s,x)=>s+x.balance,0),totalTransferred=(state.rentalProfitSettlements||[]).reduce((s,x)=>s+amount(x.amount),0);
    const options=rows.filter(x=>x.balance>0.0001).map(x=>'<option value="'+esc(x.carId)+'">'+esc(x.car)+' — '+esc(x.owner)+' (متاح '+money(x.balance)+')</option>').join("");
    const transferRows=rentalProfitTransferRows().filter(x=>x.available>0.0001);
    const transferOptions=transferRows.map(x=>'<option value="'+esc(x.carId)+'">'+esc(x.car)+(x.owner?' — '+esc(x.owner):' — ملك المعرض')+' (متاح للتحويل '+money(x.available)+')</option>').join("");
    const cards=rows.map(x=>'<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(x.owner)+'</div><div class="data-card-sub">'+esc(x.car)+' · '+esc(x.plate||"بدون لوحة")+'</div></div><strong class="'+(x.balance>0?"negative":"positive")+'">'+money(x.balance)+'</strong></div><div class="summary-list"><div class="summary-line"><span>إجمالي الإيجار المحصل</span><b>'+money(x.gross)+'</b></div><div class="summary-line"><span>عمولة المعرض</span><b>'+money(x.commission)+'</b></div><div class="summary-line"><span>صافي مستحق المالك قبل التسويات</span><b>'+money(x.due)+'</b></div><div class="summary-line"><span>ما تم صرفه للمالك</span><b>'+money(x.paid)+'</b></div><div class="summary-line"><span>تم تحويله لأرباح المعرض</span><b class="positive">'+money(x.transferredToProfit)+'</b></div><div class="summary-line"><span>المتبقي للمالك</span><b class="'+(x.balance>0?"negative":"positive")+'">'+money(x.balance)+'</b></div></div></article>').join("");
    const history=(state.rentalProfitSettlements||[]).slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))).map(x=>{
      const car=(state.rentalCars||[]).find(c=>String(c.id)===String(x.carId));
      return '<article class="data-card"><div class="data-card-head"><div><strong>'+esc(car&&car.model||"سيارة تأجير")+'</strong><div class="data-card-sub">'+dateText(x.date)+' · '+esc(x.ownerName||"ملك المعرض")+'</div></div><strong class="positive">'+money(x.amount)+'</strong></div><p class="panel-note">'+esc(x.notes||"تحويل رصيد التأجير إلى أرباح المعرض")+'</p></article>';
    }).join("");
    return heading("مستحقات ملاك سيارات التأجير","إدارة صرف مستحقات الملاك وتحويل رصيد التأجير إلى أرباح المعرض في أي وقت، دون انتظار انتهاء عقد الإيجار.")+
      '<div class="kpi-grid">'+kpi("إجمالي الإيجار المحصل",money(rows.reduce((s,x)=>s+x.gross,0)),"للسيارات المسجلة بأسماء ملاك","blue")+kpi("عمولة المعرض",money(rows.reduce((s,x)=>s+x.commission,0)),"تدخل الأرباح تلقائيًا","green")+kpi("تم صرفه للملاك",money(totalPaid),"صرف من الخزنة / البنك","red")+kpi("تم تحويله للأرباح",money(totalTransferred),"تسوية داخلية معتمدة","green")+kpi("المتبقي للملاك",money(totalBalance),"التزام قائم غير مسدد","gold")+'</div>'+
      '<section class="panel section-gap"><h3>تحويل رصيد التأجير إلى أرباح المعرض</h3><p class="panel-note">تقدر تحول كل الرصيد المتاح أو جزءًا منه في أي وقت، حتى لو العربية ما زالت مؤجرة. لو السيارة مسجلة باسم مالك، التحويل يخصم المبلغ من مستحقاته ويعتبر موافقة على تنازله عنه لصالح المعرض. لو السيارة ملك المعرض، المتاح هو صافي الإيجار المحصل بعد مصروفات التأجير والتحويلات السابقة.</p><form id="rental-profit-transfer-form" class="form-grid"><label>السيارة / مصدر الرصيد<select name="carId" required><option value="">اختر السيارة</option>'+transferOptions+'</select></label><label>المبلغ المراد تحويله إلى الأرباح<input name="amount" type="number" min="0.01" step="0.01" required></label><label>تاريخ التسوية<input name="date" type="date" value="'+today()+'" required></label><label class="full">بيان التسوية<input name="notes" maxlength="300" placeholder="مثال: تحويل رصيد إيجارات محصلة إلى أرباح المعرض"></label><div class="full"><button class="btn btn-primary" type="submit" '+(transferOptions?"":"disabled")+'>اعتماد التحويل إلى أرباح المعرض</button></div></form><p class="panel-note">التحويل تصنيف محاسبي داخلي فقط؛ لا ينشئ واردًا أو منصرفًا جديدًا في الخزينة لأن الإيجار سبق تحصيله وتسجيله. ويظهر المبلغ في صافي أرباح المعرض دون تكرار التحصيل.</p></section>'+
      (history?'<section class="panel section-gap"><h3>سجل تحويلات أرباح التأجير</h3><div class="data-list">'+history+'</div></section>':'')+
      '<section class="panel section-gap"><h3>صرف مستحق لمالك سيارة</h3><form id="rental-owner-payout-form" class="form-grid"><label>السيارة / المالك<select name="carId" required><option value="">اختر السيارة والمالك</option>'+options+'</select></label><label>المبلغ المراد صرفه<input name="amount" type="number" min="0.01" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الصرف<select name="method"><option value="cash">نقداً من الخزنة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label class="full">بيان / رقم إيصال<input name="notes" maxlength="300" placeholder="مثال: تسليم مستحقات إيجار شهر ديسمبر"></label><div class="full"><button class="btn btn-primary" type="submit" '+(options?"":"disabled")+'>تسجيل صرف مستحق المالك</button></div></form><p class="panel-note">الصرف يسجل كمنصرف نقدي في دفتر الحركة ويخفض التزام المالك، ولا يسجل كمصروف تشغيل أو مصروف تأجير.</p></section>'+
      '<section class="panel section-gap"><h3>كشف حساب ملاك السيارات</h3>'+(cards?'<div class="data-list">'+cards+'</div>':empty("لا توجد سيارات مسجلة بأسماء ملاك خارجيين. أضف اسم المالك في بيانات سيارة التأجير."))+'</section>';
  }

  function renderRentals() {
    const cars=state.rentalCars||[],contracts=state.rentalContracts||[],expenses=state.rentalExpenses||[];
    const available=cars.filter(rentalCarIsAvailable);
    const currentDate=today();
    const active=contracts.filter(x=>x.status!=="closed"&&String(x.startDate||"")<=currentDate&&String(x.endDate||"")>=currentDate);
    const reversedRentalTransactions=new Set(financialTransactions.filter(x=>x.reversal_of).map(x=>String(x.reversal_of)));
    const collected=financialTransactions.filter(x=>x.source_type==="rental_income"&&x.direction==="inflow"&&!x.reversal_of&&!reversedRentalTransactions.has(String(x.id))).reduce((s,x)=>s+amount(x.amount),0);
    const depositsHeld=contracts.reduce((s,x)=>s+Math.max(0,amount(x.depositCollected)-amount(x.depositRefunded)-amount(x.depositRetained)),0);
    const collectionTotals=contracts.reduce((s,x)=>{const b=rentalContractCollectionBreakdown(x);s.dueNow+=b.dueNow;s.future+=b.future;s.remaining+=b.remaining;return s;},{dueNow:0,future:0,remaining:0});
    const outstanding=collectionTotals.dueNow;
    const expenseTotal=expenses.reduce((s,x)=>s+amount(x.amount),0);
    const retainedDeposits=contracts.reduce((s,x)=>s+amount(x.depositRetained),0);
    const carOptions=cars.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.model||"سيارة")+' · '+esc(x.plate||"بدون لوحة")+'</option>').join("");
    const availableCarOptions=cars.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.model||"سيارة")+' · '+esc(x.plate||"بدون لوحة")+'</option>').join("");
    const carCards=cars.map(car=>{
      const rented=active.find(x=>String(x.carId)===String(car.id));
      const carIncome=contracts.filter(x=>String(x.carId)===String(car.id)).reduce((v,x)=>v+amount(x.paidAmount),0);
      const carExpense=expenses.filter(x=>String(x.carId)===String(car.id)).reduce((v,x)=>v+amount(x.amount),0);
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car.model||"سيارة تأجير")+'</div><div class="data-card-sub">'+esc(car.plate||"بدون لوحة")+' · '+(rented?'<span class="negative">مؤجرة</span>':'<span class="positive">متاحة للإيجار</span>')+'</div></div><strong>'+money(car.purchaseCost)+'</strong></div><div class="summary-list"><div class="summary-line"><span>تاريخ الشراء</span><b>'+esc(car.purchaseDate||"—")+'</b></div>'+(car.ownerName?'<div class="summary-line"><span>مالك السيارة</span><b>'+esc(car.ownerName)+'</b></div>':'<div class="summary-line"><span>الملكية</span><b>المعرض</b></div>')+'<div class="summary-line"><span>الإيجار اليومي المقترح</span><b>'+money(car.dailyRate||((amount(car.monthlyRate)||0)/30))+'</b></div><div class="summary-line"><span>الإيجار الشهري المقترح</span><b>'+money(car.monthlyRate)+'</b></div><div class="summary-line"><span>إيراد محصل</span><b class="positive">'+money(carIncome)+'</b></div><div class="summary-line"><span>مصروفات وصيانة</span><b class="negative">'+money(carExpense)+'</b></div><div class="summary-line"><span>صافي التشغيل المحصل</span><b class="'+(carIncome-carExpense>=0?'positive':'negative')+'">'+money(carIncome-carExpense)+'</b></div></div><div class="dialog-actions"><button class="btn btn-outline btn-small" type="button" data-action="rental-car-edit" data-id="'+esc(car.id)+'">تعديل بيانات السيارة</button></div><p class="panel-note">الأصل مسجل خارج خزنة ومخزون سيارات البيع.</p></article>';
    }).join("");
    const contractCards=contracts.slice().sort((a,b)=>String(b.startDate||"").localeCompare(String(a.startDate||""))).map(x=>{
      const car=cars.find(c=>String(c.id)===String(x.carId)),collection=rentalContractCollectionBreakdown(x),remaining=collection.remaining;
      const depositBalance=Math.max(0,amount(x.depositCollected)-amount(x.depositRefunded)-amount(x.depositRetained));
      return '<article class="data-card"><div class="data-card-head"><div><div class="data-card-title">'+esc(car&&car.model||"سيارة")+' — '+esc(x.customer||"عميل")+'</div><div class="data-card-sub">'+esc(x.startDate)+' إلى '+esc(x.endDate)+' · '+rentalContractDays(x.startDate,x.endDate)+' يوم</div></div><strong>'+money(x.totalAmount)+'</strong></div><div class="summary-list"><div class="summary-line"><span>سعر اليوم</span><b>'+money(x.dailyRate)+'</b></div><div class="summary-line"><span>سعر الشهر</span><b>'+money(x.monthlyRate)+'</b></div><div class="summary-line"><span>مدة محسوبة</span><b>'+((x.totalMonths||0)>0?(x.totalMonths+' شهر'):'')+((x.totalExtraDays||0)>0?(' و '+x.totalExtraDays+' يوم'):'')+'</b></div><div class="summary-line"><span>قيمة الإيجار المستهلك حتى اليوم ('+collection.usedDays+' يوم)</span><b>'+money(collection.accrued)+'</b></div><div class="summary-line"><span>المستحق تحصيله حاليًا</span><b class="'+(collection.dueNow>0?'negative':'positive')+'">'+money(collection.dueNow)+'</b></div><div class="summary-line"><span>قيمة المدة المتبقية مستقبلًا</span><b>'+money(collection.future)+'</b></div><div class="summary-line"><span>إيجار محصل</span><b class="positive">'+money(x.paidAmount)+'</b></div><div class="summary-line"><span>إجمالي المتبقي من العقد</span><b class="'+(remaining>0?'negative':'positive')+'">'+money(remaining)+'</b></div><div class="summary-line"><span>التأمين المتفق عليه</span><b>'+money(x.deposit)+'</b></div><div class="summary-line"><span>تأمين مستلم</span><b>'+money(x.depositCollected)+'</b></div><div class="summary-line"><span>تأمين لم تتم تسويته</span><b>'+money(depositBalance)+'</b></div></div>'+
      (remaining>0?'<form class="rental-payment-form form-grid" data-contract-id="'+esc(x.id)+'"><label>تحصيل إيجار (ج.م)<input name="amount" type="number" min="0.01" max="'+remaining+'" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>طريقة التحصيل<select name="method"><option value="cash">نقداً بالخزنة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label>ملاحظات<input name="notes" maxlength="300"></label><div class="full"><button class="btn btn-primary btn-small" type="submit">تسجيل تحصيل الإيجار</button></div></form>':'<p class="panel-note">تم تحصيل قيمة الإيجار بالكامل.</p>')+
      (amount(x.deposit)>amount(x.depositCollected)?'<form class="rental-deposit-collect-form form-grid" data-contract-id="'+esc(x.id)+'"><label>تحصيل التأمين المتبقي (ج.م)<input name="amount" type="number" min="0.01" max="'+(amount(x.deposit)-amount(x.depositCollected))+'" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>طريقة التحصيل<select name="method"><option value="cash">نقداً بالخزنة</option><option value="bank_transfer">تحويل بنكي</option></select></label><button class="btn btn-outline btn-small" type="submit">تسجيل استلام التأمين</button></form>':'')+
      (depositBalance>0?'<form class="rental-deposit-refund-form form-grid" data-contract-id="'+esc(x.id)+'"><label>مبلغ التأمين المرتجع للعميل (ج.م)<input name="amount" type="number" min="0" max="'+depositBalance+'" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الرد<select name="method"><option value="cash">نقداً من الخزنة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label>ملاحظات التسوية / التلفيات<input name="notes" maxlength="300" required></label><button class="btn btn-outline btn-small" type="submit">تسجيل رد التأمين وتسوية العقد</button></form>':'')+'<div class="dialog-actions"><button class="btn btn-outline btn-small" type="button" data-action="rental-contract-edit" data-id="'+esc(x.id)+'">تعديل العقد والمدة والدفعات</button></div></article>';
    }).join("");
    const expenseCards=expenses.slice().sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))).map(x=>{
      const car=cars.find(c=>String(c.id)===String(x.carId));
      return '<article class="data-card"><div class="data-card-head"><div><strong>'+esc(x.description||"مصروف تأجير")+'</strong><div class="data-card-sub">'+esc(car&&car.model||"سيارة")+' · '+dateText(x.date)+'</div></div><strong class="negative">'+money(x.amount)+'</strong></div><div class="data-cell"><span>البند</span><strong>'+esc(x.category||"مصروف تشغيل")+'</strong></div><div class="data-cell"><span>طريقة الدفع</span><strong>'+esc(x.paymentMethod||"—")+'</strong></div></article>';
    }).join("");
    return heading("تأجير السيارات","إدارة الأصول والعقود والتأمين والمصروفات وتقارير ربحية كل سيارة بصورة مستقلة عن مخزون البيع.")+
      '<section class="panel section-gap"><h3>ملخص نشاط التأجير</h3><div class="summary-list"><div class="summary-line"><span>إجمالي أصول التأجير</span><strong>'+money(cars.reduce((s,x)=>s+amount(x.purchaseCost),0))+'</strong></div><div class="summary-line"><span>سيارات متاحة / مؤجرة</span><strong>'+available.length+' / '+active.length+'</strong></div><div class="summary-line"><span>إيرادات إيجار محصلة</span><strong class="positive">'+money(collected)+'</strong></div><div class="summary-line"><span>مصروفات وصيانة</span><strong class="negative">'+money(expenseTotal)+'</strong></div><div class="summary-line"><span>صافي التشغيل المحصل</span><strong class="'+(collected-expenseTotal>=0?'positive':'negative')+'">'+money(collected-expenseTotal)+'</strong></div><div class="summary-line"><span>مبالغ مستحقة للتحصيل حاليًا</span><strong class="negative">'+money(collectionTotals.dueNow)+'</strong></div><div class="summary-line"><span>مبالغ متوقعة عن المدة المتبقية</span><strong>'+money(collectionTotals.future)+'</strong></div><div class="summary-line"><span>إجمالي المتبقي من جميع العقود</span><strong>'+money(collectionTotals.remaining)+'</strong></div><div class="summary-line"><span>تعويضات محتجزة من التأمين بعد التسوية</span><strong>'+money(retainedDeposits)+'</strong></div><div class="summary-line"><span>تأمينات مستلمة ولم تُرد بعد (التزام)</span><strong>'+money(depositsHeld)+'</strong></div></div><p class="panel-note">التأمين المستلم ليس إيرادًا ولا ربحًا. استلام ورد التأمين يسجل حركة نقدية منفصلة ولا يدخل في إيرادات الإيجار. أصل السيارة لا يغير خزنة المعرض أو سيولة شراء سيارات البيع.</p></section>'+
      '<section class="panel section-gap"><h3>إضافة أصل سيارة للتأجير</h3><form id="rental-car-form" class="form-grid"><label>موديل / بيان السيارة<input name="model" required maxlength="120"></label><label>رقم اللوحة<input name="plate" maxlength="40"></label><label>تاريخ الشراء<input name="purchaseDate" type="date" value="'+today()+'" required></label><label>قيمة شراء الأصل (ج.م)<input name="purchaseCost" type="number" min="0.01" step="0.01" required></label><label>الإيجار اليومي المقترح (ج.م)<input name="dailyRate" type="number" min="0" step="0.01"></label><label>الإيجار الشهري المقترح (ج.م)<input name="monthlyRate" type="number" min="0" step="0.01"></label><label>مالك السيارة (اتركه فارغًا إذا كانت ملك المعرض)<input name="ownerName" maxlength="120"></label><label>نظام عمولة المعرض<select name="ownerCommissionMode"><option value="none">بدون عمولة</option><option value="percent">نسبة مئوية</option><option value="fixed">مبلغ ثابت لكل عقد</option></select></label><label>قيمة العمولة (% أو ج.م)<input name="ownerCommissionValue" type="number" min="0" step="0.01" value="0"></label><label class="full">ملاحظات<input name="notes" maxlength="500"></label><div class="full"><button class="btn btn-primary" type="submit">حفظ أصل سيارة التأجير</button></div></form></section>'+
      '<section class="panel section-gap"><h3>تسجيل عقد إيجار</h3><form id="rental-contract-form" class="form-grid"><label>السيارة<select name="carId" required><option value="">اختر السيارة</option>'+availableCarOptions+'</select></label><label>اسم المستأجر<input name="customer" required maxlength="120"></label><label>رقم الهاتف<input name="phone" type="tel" maxlength="40"></label><label>بداية الإيجار<input name="startDate" type="date" value="'+today()+'" required></label><label>نهاية الإيجار<input name="endDate" type="date" required></label><label>سعر الإيجار اليومي<input name="dailyRate" type="number" min="0" step="0.01"></label><label>سعر الإيجار الشهري<input name="monthlyRate" type="number" min="0" step="0.01"></label><label>عمولة المعرض لهذا العقد<select name="ownerCommissionMode"><option value="inherit">حسب إعداد السيارة</option><option value="none">بدون عمولة</option><option value="percent">نسبة مئوية</option><option value="fixed">مبلغ ثابت للعقد</option></select></label><label>قيمة العمولة (% أو ج.م)<input name="ownerCommissionValue" type="number" min="0" step="0.01" value="0"></label><label>التأمين المطلوب (مسترد)<input name="deposit" type="number" min="0" step="0.01" value="0"></label><label class="full">شروط وملاحظات العقد<input name="notes" maxlength="500"></label><div class="full"><button class="btn btn-primary" type="submit" '+(cars.length?"":"disabled")+'>حفظ عقد الإيجار</button></div></form><p class="panel-note">يتم احتساب كل شهر كامل بسعر الشهر، ثم الأيام الإضافية بسعر اليوم. إذا أدخلت السعر الشهري فقط، يُحسب سعر اليوم تلقائيًا بقسمة الشهر على 30. ولو هتحاسب يومي فقط، أدخل السعر اليومي واجعل الشهري صفرًا. والتأمين المتفق عليه لا يُعتبر مستلمًا إلا بعد تسجيل تحصيله فعليًا أدناه.</p></section>'+
      '<section class="panel section-gap"><h3>تسجيل مصروف أو صيانة لسيارة تأجير</h3><form id="rental-expense-form" class="form-grid"><label>السيارة<select name="carId" required><option value="">اختر السيارة</option>'+carOptions+'</select></label><label>نوع المصروف<select name="category"><option>صيانة</option><option>غسيل ونظافة</option><option>ترخيص ورسوم</option><option>تأمين السيارة</option><option>وقود وانتقالات</option><option>أخرى</option></select></label><label>البيان<input name="description" required maxlength="180"></label><label>المبلغ (ج.م)<input name="amount" type="number" min="0.01" step="0.01" required></label><label>التاريخ<input name="date" type="date" value="'+today()+'" required></label><label>طريقة الدفع<select name="method"><option value="cash">نقداً من الخزنة</option><option value="bank_transfer">تحويل بنكي</option></select></label><label class="full">ملاحظات<input name="notes" maxlength="300"></label><div class="full"><button class="btn btn-primary" type="submit" '+(cars.length?"":"disabled")+'>حفظ المصروف وربطه بالسيارة</button></div></form></section>'+
      '<section class="panel section-gap"><h3>كشف حساب وربحية كل سيارة</h3>'+(carCards||empty("لم تتم إضافة سيارات للتأجير بعد."))+'</section>'+
      '<section class="panel section-gap"><h3>العقود والتحصيلات والتأمين</h3>'+(contractCards||empty("لا توجد عقود إيجار مسجلة بعد."))+'</section>'+
      '<section class="panel section-gap"><h3>مصروفات التأجير المسجلة</h3>'+(expenseCards||empty("لا توجد مصروفات تأجير مسجلة بعد."))+'</section>'+'<dialog id="rentalCarEditDialog" class="editor-dialog"><form id="rental-car-edit-form" class="form-grid"><input type="hidden" name="carId"><h3 class="full">تعديل بيانات سيارة التأجير</h3><label>موديل / بيان السيارة<input name="model" required maxlength="120"></label><label>رقم اللوحة<input name="plate" maxlength="40"></label><label>تاريخ الشراء<input name="purchaseDate" type="date" required></label><label>قيمة شراء الأصل (ج.م)<input name="purchaseCost" type="number" min="0.01" step="0.01" required></label><label>الإيجار اليومي المقترح<input name="dailyRate" type="number" min="0" step="0.01"></label><label>الإيجار الشهري المقترح<input name="monthlyRate" type="number" min="0" step="0.01"></label><label>مالك السيارة<input name="ownerName" maxlength="120"></label><label>نظام عمولة المعرض<select name="ownerCommissionMode"><option value="none">بدون عمولة</option><option value="percent">نسبة مئوية</option><option value="fixed">مبلغ ثابت لكل عقد</option></select></label><label>قيمة العمولة<input name="ownerCommissionValue" type="number" min="0" step="0.01"></label><label class="full">ملاحظات<input name="notes" maxlength="500"></label><div class="dialog-actions full"><button class="btn btn-primary" type="submit">حفظ تعديل السيارة</button><button class="btn btn-outline" type="button" data-action="rental-edit-close">إلغاء</button></div></form></dialog><dialog id="rentalContractEditDialog" class="editor-dialog"><form id="rental-contract-edit-form" class="form-grid"><input type="hidden" name="contractId"><h3 class="full">تعديل عقد الإيجار</h3><label>السيارة<select name="carId" required></select></label><label>اسم المستأجر<input name="customer" required maxlength="120"></label><label>رقم الهاتف<input name="phone" type="tel" maxlength="40"></label><label>بداية الإيجار<input name="startDate" type="date" required></label><label>نهاية الإيجار<input name="endDate" type="date" required></label><label>سعر الإيجار اليومي<input name="dailyRate" type="number" min="0" step="0.01"></label><label>سعر الإيجار الشهري<input name="monthlyRate" type="number" min="0" step="0.01"></label><label>عمولة المعرض لهذا العقد<select name="ownerCommissionMode"><option value="inherit">حسب إعداد السيارة</option><option value="none">بدون عمولة</option><option value="percent">نسبة مئوية</option><option value="fixed">مبلغ ثابت للعقد</option></select></label><label>قيمة العمولة (% أو ج.م)<input name="ownerCommissionValue" type="number" min="0" step="0.01"></label><label>التأمين المتفق عليه<input name="deposit" type="number" min="0" step="0.01" required></label><label class="full">شروط وملاحظات العقد<input name="notes" maxlength="500"></label><div class="full panel-note" id="rentalContractEditHistory"></div><div class="dialog-actions full"><button class="btn btn-primary" type="submit">حفظ تعديلات العقد</button><button class="btn btn-outline" type="button" data-action="rental-edit-close">إلغاء</button></div></form></dialog>';
  }

  async function loadTraderAdvanceSearchRows() {
    const result = await db.from("trader_advance_movements").select("*")
      .eq("user_id", session.user.id)
      .order("movement_date", {ascending:false}).order("created_at", {ascending:false});
    if (result.error) throw result.error;
    traderAdvanceSearchRows = result.data || [];
  }

  function normaliseGlobalSearchText(value) {
    return String(value == null ? "" : value).toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
      .replace(/[ـ\u064B-\u065F\u0670]/g, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  function renderGlobalSearchResults(query) {
    const q = normaliseGlobalSearchText(query);
    if (!q) return "";
    const words = q.split(/\s+/).filter(Boolean);
    const routeMap = {
      cars:["السيارات","cars"], rentalCars:["سيارات التأجير","rentals"],
      rentalContracts:["عقود التأجير","rentals"], rentalExpenses:["مصروفات التأجير","rentals"],
      expenses:["المصروفات","expenses"], debts:["الذمم والأقساط","debts"],
      capital:["رأس المال والخزينة","capital"], partnerMovements:["حركة الشركاء","partners"],
      financeCommissions:["عمولات التمويل","financeCommissions"],
      financeCommissionProviders:["جهات التمويل","financeCommissions"],
      trafficInvoices:["الفواتير المرورية","trafficInvoices"], documents:["المستندات","backups"],
      traderAdvanceSearchRows:["حركات سلف التجار","traderAdvances"]
    };
    const searchable = [];
    const indexedRecords = new WeakSet();
    const addRows = (rows,label,view,key) => {
      if (!Array.isArray(rows)) return;
      rows.forEach(record => {
        if (!record || typeof record !== "object" || indexedRecords.has(record)) return;
        indexedRecords.add(record);
        searchable.push({record,label,view,key});
      });
    };
    // Walk every nested state branch. Arrays are indexed as records; standalone
    // objects (such as settings and closing summaries) are indexed as well.
    // Use an ancestor set rather than a global visited set so a shared record
    // cannot disappear merely because it was encountered through another path.
    const walkState = (value,path,insideRecord=false,ancestors=new WeakSet()) => {
      if (!value || typeof value !== "object" || ancestors.has(value)) return;
      ancestors.add(value);
      if (Array.isArray(value)) {
        const rootKey=String(path||"").split(".")[0].split("[")[0];
        const mapped=routeMap[rootKey] || [titles[rootKey] || rootKey || "بيانات النظام","overview"];
        addRows(value,mapped[0],mapped[1],path);
        value.forEach((child,index)=>walkState(child,path+"["+index+"]",true,ancestors));
      } else {
        if (path && !insideRecord) {
          const rootKey=String(path).split(".")[0].split("[")[0];
          const mapped=routeMap[rootKey] || [titles[rootKey] || rootKey || "بيانات النظام","overview"];
          addRows([value],mapped[0],mapped[1],path);
        }
        Object.entries(value).forEach(([key,child])=>
          walkState(child,path?path+"."+key:key,insideRecord,ancestors));
      }
      ancestors.delete(value);
    };
    walkState(state || {},"");
    [
      [financialTransactions,"حركات الخزينة","cashbook","financialTransactions"],
      [traderAdvanceSearchRows,"حركات سلف التجار","traderAdvances","traderAdvanceSearchRows"],
      [employeeAdvances,"سلف الموظفين","requests","employeeAdvances"],
      [requests,"طلبات الموظفين","requests","requests"],
      [auditEntries,"سجل المراجعة","audit","audit"],
      [backupEntries,"النسخ الاحتياطية","backups","backupEntries"],
      [cashReconciliations,"مطابقات الخزينة","cashbook","cashReconciliations"],
      [staffRows,"الموظفون","staff","staff"],
      [employeeCustomerRows,"ملفات العملاء","employeeCustomers","employeeCustomerRows"],
      [hrProfiles,"ملفات الموارد البشرية","hr","hrProfiles"],
      [hrLeaveRequests,"طلبات الإجازات","hr","hrLeaveRequests"],
      [hrAttendanceRows,"سجلات الحضور","hr","hrAttendanceRows"],
      [hrSalarySettings,"إعدادات الرواتب","hr","hrSalarySettings"],
      [hrPayrollClosures,"إقفالات الرواتب","hr","hrPayrollClosures"],
      [hrDocuments,"مستندات الموظفين","hr","hrDocuments"],
      [hrPayrollEntries,"حركات الرواتب","hr","hrPayrollEntries"],
      [hrTasks,"مهام الموظفين","hr","hrTasks"],
      [hrReviews,"تقييمات الموظفين","hr","hrReviews"],
      [hrAdvanceRequests,"طلبات السلف","hr","hrAdvanceRequests"],
      [expenseCustodyReimbursements,"مبالغ مستحقة للاسترداد","requests","expenseCustodyReimbursements"],
      [expenseCustodyCounts,"مطابقات العهدة","requests","expenseCustodyCounts"],
      [adminCustodyMonthlyClosures,"إقفالات العهدة","requests","adminCustodyMonthlyClosures"],
      [adminCustodyWorkspace && adminCustodyWorkspace.custody_movements,"حركات العهدة","requests","custodyMovements"],
      [expenseWorkspace && expenseWorkspace.expenses,"مصروفات العهدة","expenses","custodyExpenses"],
      [expenseWorkspace && expenseWorkspace.cars,"سيارات المصروفات","cars","expenseCars"],
      [expenseWorkspace && expenseWorkspace.custody_movements,"حركات العهدة","requests","expenseCustodyMovements"]
    ].forEach(([rows,label,view,key])=>addRows(rows,label,view,key));

    const getText = value => {
      if (value == null) return "";
      if (["string","number","boolean"].includes(typeof value)) return String(value);
      if (Array.isArray(value)) return value.map(getText).join(" ");
      if (typeof value === "object") return Object.entries(value)
        .map(([key,val]) => key+" "+getText(val)).join(" ");
      return "";
    };
    const compactQuery=q.replace(/\s+/g,"");
    const results = searchable.map(item => {
      const rawText = getText(item.record);
      const searchText = normaliseGlobalSearchText([item.label,item.key,rawText].filter(Boolean).join(" "));
      return Object.assign({},item,{rawText,searchText});
    }).filter(item =>
      words.every(word => item.searchText.includes(word)) ||
      item.searchText.replace(/\s+/g,"").includes(compactQuery)
    ).slice(0,100);

    const cards = results.map(item => {
      const r=item.record||{};
      const name=String(r.model||r.name||r.full_name||r.fullName||r.person_name||
        r.trader_name||r.traderName||r.employee_name||r.employeeName||
        r.customerName||r.customer_name||r.customer||r.partyName||
        r.partnerName||r.partner||r.provider_name||r.title||
        r.sellerName||r.seller_name||r.category||r.description||"سجل بدون اسم");
      const detail=[r.chassis,r.phone,r.sellerName,r.seller_name,r.customer,
        r.person_name,r.trader_name,r.employee_name,r.date||r.transaction_date||
        r.movement_date||r.expense_date||r.saleDate||r.dueDate,
        r.description,r.note,r.notes,r.reference,r.reason]
        .filter(Boolean).map(String).join(" · ");
      return '<button type="button" class="data-card global-search-result" data-search-view="'+esc(item.view)+'" style="width:100%;text-align:inherit;cursor:pointer"><div class="data-card-head"><div><div class="data-card-title">'+esc(name)+'</div><div class="data-card-sub">'+esc(item.label)+'</div></div><span class="badge badge-gold">فتح القسم</span></div>'+(detail?'<div class="data-card-sub">'+esc(detail.slice(0,220))+'</div>':'')+'</button>';
    }).join("");
    return '<section class="panel section-gap global-search-panel"><div class="section-title-row"><div><h3>'+(results.length?"نتائج البحث في كل الأقسام":"لا توجد نتائج مطابقة")+'</h3><p class="panel-note">البحث يشمل السجلات والبيانات المحمّلة التي يملك حسابك الحالي صلاحية الوصول إليها فقط.</p></div><span class="muted">'+results.length+' نتيجة'+(results.length===100?' · أول 100':'')+'</span></div>'+(cards?'<div class="data-list">'+cards+'</div>':empty("راجع كتابة الاسم أو جرّب جزءًا مميزًا منه."))+'</section>';
  }

  function render() {
    if (role !== "admin" && role !== "employee_manager" && role !== "expense_reviewer") return;
    if (role === "employee_manager" && !(["staff","requests","hr"].includes(currentView) || (isDesignatedEmployeeAccount() && ["attendance","employeeCustomers"].includes(currentView)))) currentView = "staff";
    if (role === "expense_reviewer" && currentView!=="requests") currentView="requests";
    const host = $("mainContent");
    if (currentView === "traderAdvances") { /* Trader advances renders its own workspace; preserve it during app-wide refreshes. */ }
    else if (currentView === "overview") host.innerHTML = renderOverview();
    else if (currentView === "cars") host.innerHTML = renderCarsManagement();
    else if (currentView === "rentals") host.innerHTML = renderRentals();
    else if (currentView === "rentalOwners") host.innerHTML = renderRentalOwners();
    else if (currentView === "expenses") host.innerHTML = renderAdminExpenses();
    else if (currentView === "trafficInvoices") host.innerHTML = renderTrafficInvoices();
    else if (currentView === "debts") host.innerHTML = renderDebtsWorkspace();
    else if (currentView === "debtSettlements") host.innerHTML = renderDebtSettlements();
    else if (currentView === "capital") host.innerHTML = renderCollection("capital","رأس المال وحركة الخزينة","الإيداعات والمسحوبات وحركة الشركاء.",capitalCard) +
      '<section class="panel section-gap"><h3>ملخص رأس المال</h3><div class="summary-list"><div class="summary-line"><span>إجمالي الإيداعات</span><strong class="positive">' + money(metrics().capitalIn) + '</strong></div><div class="summary-line"><span>إجمالي المسحوبات</span><strong class="negative">' + money(metrics().capitalOut) + '</strong></div><div class="summary-line"><span>أرباح من أشخاص</span><strong class="positive">' + money(metrics().profitFromPeople) + '</strong></div><div class="summary-line"><span>خسائر لأشخاص</span><strong class="negative">' + money(metrics().lossToPeople) + '</strong></div><div class="summary-line"><span>صافي الحركة بعد الأرباح والخسائر</span><strong class="' + (metrics().capitalNet >= 0 ? 'positive' : 'negative') + '">' + money(metrics().capitalNet) + '</strong></div></div></section>' + renderCapitalProfitLossStatement() + renderPartnerBalances();
    else if (currentView === "partners") host.innerHTML = renderPartners();
    else if (currentView === "cashbook") host.innerHTML = renderCashbook();
    else if (currentView === "financeCommissions") host.innerHTML = renderFinanceCommissions();
    else if (currentView === "inventory") host.innerHTML = renderInventory();
    else if (currentView === "customers") host.innerHTML = renderCustomers();
    else if (currentView === "reminders") host.innerHTML = renderReminders();
    else if (currentView === "audit") host.innerHTML = renderAudit();
    else if (currentView === "trash") host.innerHTML = renderTrash();
    else if (currentView === "backups") host.innerHTML = renderBackups();
    else if (currentView === "management") host.innerHTML = renderManagementPage();
    else if (currentView === "staff") host.innerHTML = renderStaffPage();
    else if (currentView === "attendance" && isDesignatedEmployeeAccount()) host.innerHTML = renderEmployeeAttendance();
    else if (currentView === "employeeCustomers" && isDesignatedEmployeeAccount()) host.innerHTML = renderEmployeeCustomers();
    else if (currentView === "hr" && isHrManager()) host.innerHTML = renderHrPage();
    else if (currentView === "reports") host.innerHTML = renderReports();
    else if (currentView === "monthlyClosing") host.innerHTML = renderMonthlyClosing();
    else if (currentView === "yearlyClosing") host.innerHTML = renderYearlyClosing();
    else if (currentView === "receivables") host.innerHTML = renderReceivables();
    else if (currentView === "requests") host.innerHTML = renderRequests();
    else if (currentView === "settings") host.innerHTML = renderSettings();
    if (($("globalSearch").value || "").trim()) host.innerHTML += renderGlobalSearchResults($("globalSearch").value);
    $("pageTitle").textContent = currentView==="traderAdvances" ? "سلف التجار المستحقة" : (role==="expense_reviewer" ? (expenseReviewerTab==="advances"?"سلف الموظفين":(expenseReviewerTab==="monthlyClosing"?"التقفيل الشهري للعهدة":"المصروفات والعهدة")) : (titles[currentView] || "الرئيسية"));
    if(currentView==="management") renderAiConversation();
    translateDOM(document);
    document.querySelectorAll(".language-select").forEach(select=>{select.value=uiLanguage;});
    document.querySelectorAll(".nav-btn").forEach(btn=>btn.classList.toggle("active",btn.dataset.view===currentView));
  }

  function updateConditionalEditorFields(){
    const host=$("editorFields");if(!host)return;
    host.querySelectorAll("[data-show-field]").forEach(wrapper=>{
      const trigger=host.querySelector('[name="'+wrapper.dataset.showField+'"]');
      const allowed=wrapper.dataset.showValues?JSON.parse(wrapper.dataset.showValues):[wrapper.dataset.showValue];
      wrapper.hidden=!trigger||!allowed.includes(trigger.value);
    });
    const carSelect=host.querySelector('[name="car_id"]');
    if(carSelect&&editingCollection==="financialTransactions"){
      const category=String((host.querySelector('[name="category"]')||{}).value||"");
      const current=carSelect.value;
      let cars=state.cars||[];
      if(category==="تحصيل من عميل")cars=cars.filter(car=>isSoldCar(car)&&carRemaining(car)>0);
      if(category==="سداد ثمن شراء سيارة")cars=cars.filter(car=>carPurchaseRemaining(car)>0);
      const purchasePayment=category==="سداد ثمن شراء سيارة";
      const options=[{value:"",label:category==="تحصيل من عميل"?"— اختر سيارة مباعة لها متبقي —":(purchasePayment?"— اختر سيارة عليها باقي للمورد —":"— اختر السيارة —")}]
        .concat(cars.map(car=>{
          const remaining=purchasePayment?carPurchaseRemaining(car):0;
          const paid=purchasePayment?Math.max(0,amount(car.purchasePrice)-remaining):0;
          const label=String(car.model||"سيارة")+" · "+String(car.chassis||"");
          return {value:String(car.id)+"|"+String(car.model||"سيارة"),label:purchasePayment?label+" · الشراء "+money(car.purchasePrice)+" · المدفوع "+money(paid)+" · المتبقي "+money(remaining):label};
        }));
      if(["وارد عمولة وساطة بيع سيارة","منصرف عمولة وساطة بيع سيارة"].includes(category))options.push({value:"__other__",label:"أخرى — سيارة من خارج المعرض"});
      carSelect.innerHTML=options.map(option=>'<option value="'+esc(option.value)+'">'+esc(option.label)+'</option>').join("");
      carSelect.value=options.some(option=>String(option.value)===String(current))?current:"";
    }
  }

  function updateCarSalePreview(){
    const host=$("carSaleCalcPreview"),fields=$("editorFields");
    if(!host||!fields||!(editingCollection==="cars"||editingCollection==="carSale"))return;
    const read=name=>fields.querySelector('[name="'+name+'"]');
    const sale=amount(read("salePrice")&&read("salePrice").value);
    const first=amount(read("saleInitialPayment")&&read("saleInitialPayment").value);
    const status=String(read("status")&&read("status").value||"");
    const carId=editingId?String(editingId):"";
    const otherPaid=financialTransactions.filter(tx=>String(tx.car_id||"")===carId&&tx.source_type!=="car_sale_payment"&&
      (tx.category==="car_collection"||(tx.category==="reversal"&&["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type)))
    ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
    const totalPaid=Math.max(0,otherPaid)+first;
    const remaining=Math.max(0,sale-totalPaid);
    const sold=["كاش","خالص الثمن","متبقي","تقسيط","مباع"].includes(status)||first>0;
    host.innerHTML=sold
      ? '<span>إجمالي المدفوع المتوقع: <strong class="positive">'+money(totalPaid)+'</strong></span><span>المتبقي من سعر البيع: <strong class="'+(remaining>0?"negative":"positive")+'">'+money(remaining)+'</strong></span>'
      : '<span>أدخل سعر البيع والدفعة الأولى، وسيظهر المتبقي تلقائيًا عند تحديد حالة البيع.</span>';
    translateDOM(host);
  }
  function openEditor(collection,id) {
    const schema = schemas[collection];
    if (!schema) return;
    editingCollection = collection;
    editingId = id || null;
    const carMode=collection==="carPurchase"||collection==="carSale";
    const item = id ? (state[carMode?"cars":collection] || []).find(x=>String(x.id)===String(id)) : null;
    if (collection==="capital" && item && isLinkedCapitalEntry(item)) {
      toast("هذا القيد مرتبط بسيارة أو حركة شريك. عدّله من سجل السيارة أو اتركه كما هو للحفاظ على تطابق الدفاتر.", "error");
      return;
    }
    const defaults = {id:makeId(),date:today(),saleDate:today(),dueDate:today(),status:collection==="cars"||collection==="carPurchase"?"قيد البيع":(collection==="carSale"?"متبقي":(collection==="debts"?"قيد المتابعة":"")),paidAmount:0,saleInitialPayment:0,installmentCount:0,installments:[],purchasePrice:0,purchaseInitialPayment:0,purchasePaymentMethod:"نقداً",prepCost:0,salePrice:0,amount:0,totalAmount:0,deposited:0,withdrawn:0,profitLossAmount:0,partnerContribution:0};
    const value = Object.assign({},defaults,item||{});
    if(collection==="carPurchase"&&item&&!Object.prototype.hasOwnProperty.call(item,"purchaseInitialPayment"))value.purchaseInitialPayment=amount(item.purchasePrice);
    if((collection==="carSale"||collection==="cars")&&value.status==="كاش")value.status="خالص الثمن";
    if(collection==="carSale" && !Number(value.installmentDurationMonths))value.installmentDurationMonths=(Number(value.installmentYears)||0)*12+(Number(value.installmentMonths)||0);
    if((collection==="cars"||collection==="carPurchase") && item && !value.saleDate) value.saleDate=value.date||today();
    if(collection==="cars"||collection==="carPurchase")value.partnerAllocations=carPartnerAllocations(value);
    if(collection==="carSale")value.carId=String(item&&item.id||id||"");
    const fields = collection==="carSale"
      ? schema.fields.map(field=>field.key==="carId"
        ? Object.assign({},field,{options:[{value:"",label:"— اختر السيارة المتاحة —"}].concat((state.cars||[]).filter(car=>!isSoldCar(car)||String(car.id)===String(value.carId||"")).map(car=>({value:String(car.id),label:String(car.model||"سيارة")+" · "+String(car.chassis||"")+" · شراء "+money(car.purchasePrice)})))})
        : field)
      : collection === "partnerPayouts"
      ? schema.fields.map(field => field.key === "partner"
        ? Object.assign({},field,{options:partnerBalances().filter(x=>x.balance>0).map(x=>x.partner)})
        : field)
      : collection === "financialTransactions"
        ? schema.fields.map(field=>field.key==="car_id"
          ? Object.assign({},field,{options:[{value:"",label:"— اختر السيارة —"}].concat(state.cars.map(car=>({value:String(car.id)+"|"+String(car.model||"سيارة"),label:String(car.model||"سيارة")+" · "+String(car.chassis||"")}))).concat([{value:"__other__",label:"أخرى — سيارة من خارج المعرض"}])})
          : field)
        : collection === "expenses"
          ? schema.fields.map(field=>field.key==="carId"
            ? Object.assign({},field,{options:[{value:"",label:"— اختر السيارة —"}].concat(state.cars.filter(car=>!isSoldCar(car)||String(car.id)===String(value.carId||"")).map(car=>({value:String(car.id),label:String(car.model||"سيارة")+" · "+String(car.chassis||"")})))})
            : field)
          : schema.fields;
    $("editorTitle").textContent = (item ? "تعديل " : "إضافة ") + schema.title;
    $("editorFields").innerHTML = fields.map(field=>{
      const val = value[field.key] == null ? "" : value[field.key];
      const cls = (field.full ? "full " : "") + (field.showWhen ? "conditional-field" : "");
      let control = "";
      if (field.type === "select") {
        control = '<select name="' + esc(field.key) + '">' + field.options.map(opt=>{
          const optionValue=typeof opt==="string"?opt:opt.value;
          const optionLabel=typeof opt==="string"?(opt||"—"):opt.label;
          return '<option value="' + esc(optionValue) + '"' + (String(val)===String(optionValue)?" selected":"") + '>' + esc(optionLabel) + '</option>';
        }).join("") + '</select>';
      } else if (field.type === "partners") {
        const allocations=Array.isArray(val)&&val.length?val:[{}];
        control = '<div class="partner-allocation-editor full" id="partnerAllocationEditor"><div class="partner-allocation-list">' + allocations.map((allocation,index)=>'<div class="partner-allocation-row" data-partner-row><div class="partner-row-title">الشريك '+(index+1)+'</div><label>اسم الشريك<input type="text" data-partner-field="partner" maxlength="100" placeholder="اكتب اسم الشريك" value="'+esc(allocation.partner||'')+'"></label><label>مبلغ المساهمة (ج.م)<input type="number" data-partner-field="contribution" min="0" step="0.01" dir="ltr" placeholder="مثال: 50000" value="'+(allocation.contribution==null?'':esc(allocation.contribution))+'"></label><label>نسبة العائد %<input type="number" data-partner-field="sharePercent" min="0" max="100" step="0.01" dir="ltr" placeholder="مثال: 30" value="'+(allocation.sharePercent==null?'':esc(allocation.sharePercent))+'"></label><button type="button" class="btn btn-danger btn-small" data-remove-partner-row>حذف الشريك</button></div>').join('')+'</div><button type="button" class="btn btn-outline btn-small" data-add-partner-row>+ إضافة شريك آخر</button><p class="panel-note">أدخل بيانات كل شريك في حقول مستقلة. يمكنك إضافة أكثر من شريك أو ترك القسم فارغًا إذا كانت السيارة من رأس مال المعرض.</p></div>';
      } else if (field.type === "installments") {
        const frequency=value.installmentFrequency||"شهري";const interval=frequency==="ربع سنوي"?3:(frequency==="نصف سنوي"?6:1);const totalMonths=Number(value.installmentDurationMonths)||((Number(value.installmentYears)||0)*12+(Number(value.installmentMonths)||0));const count=["متبقي","تقسيط"].includes(value.status)?Math.max(0,Math.min(120,Math.ceil(totalMonths/interval))):0;
        const installments=Array.isArray(value.installments)?value.installments:[];
        control='<div class="installment-editor full" id="installmentEditor-'+field.key+'">'+Array.from({length:count},(_,index)=>'<div class="installment-row"><strong>الدفعة '+(index+1)+'</strong><label>المبلغ (ج.م)<input type="number" data-installment-amount="'+index+'" min="0.01" step="0.01" dir="ltr" placeholder="مبلغ الدفعة '+(index+1)+'" value="'+(installments[index]&&installments[index].amount!=null?esc(installments[index].amount):'')+'" required></label><label>تاريخ الاستحقاق<input type="date" data-installment-date="'+index+'" value="'+(installments[index]&&installments[index].dueDate?esc(installments[index].dueDate):'')+'" required></label></div>').join('')+'<p class="panel-note">حدد مبلغ وتاريخ استحقاق لكل دفعة. سيظهر تنبيه تلقائي عند التأخر عن الموعد.</p></div>';
      } else if (field.type === "textarea") {
        control = '<textarea name="' + esc(field.key) + '" maxlength="1000">' + esc(val) + '</textarea>';
      } else {
        control = '<input name="' + esc(field.key) + '" type="' + (field.type || "text") + '"' + (field.type==="number"?' min="0" step="0.01" dir="ltr"':'') + (field.type==="date"?'':'') + ' value="' + esc(val) + '"' + (field.required?' required':'') + '>';
      }
      if(field.type==="partners")return '<div class="' + cls + ' partner-field-wrap"><div class="partner-field-label">' + esc(field.label) + '</div>' + control + '</div>';
      if(field.type==="installments")return '<div class="' + cls + ' installment-field-wrap" data-show-field="' + esc(field.showWhen.field) + '"' + (field.showWhen.values?' data-show-values="' + esc(JSON.stringify(field.showWhen.values)) + '"':' data-show-value="' + esc(field.showWhen.value) + '"') + '><div class="partner-field-label">' + esc(field.label) + '</div>' + control + '</div>';
      return '<label class="' + cls + '"' + (field.showWhen?' data-show-field="' + esc(field.showWhen.field) + '"' + (field.showWhen.values?' data-show-values="' + esc(JSON.stringify(field.showWhen.values)) + '"':' data-show-value="' + esc(field.showWhen.value) + '"'):"") + '>' + esc(field.label) + control + '</label>';
    }).join("") + (collection==="cars" ? '<div id="carSaleCalcPreview" class="dashboard-info-strip full section-gap" aria-live="polite"></div>' : (collection==="carPurchase" ? '<div id="carPurchaseCalcPreview" class="dashboard-info-strip full section-gap" aria-live="polite"></div>' : ""));
    updateConditionalEditorFields();
    if(collection==="cars"||collection==="carSale") updateCarSalePreview();
    if(collection==="carPurchase") updateCarPurchasePreview();
    translateDOM($("editorDialog"));
    $("editorDialog").showModal();
  }

  function updateCarPurchasePreview(){
    const host=$("carPurchaseCalcPreview"),fields=$("editorFields");if(!host||!fields||editingCollection!=="carPurchase")return;
    const read=name=>fields.querySelector('[name="'+name+'"]');
    const price=amount(read("purchasePrice")&&read("purchasePrice").value),paid=amount(read("purchaseInitialPayment")&&read("purchaseInitialPayment").value),remaining=Math.max(0,price-paid);
    host.innerHTML='<span>سعر شراء السيارة: <strong>'+money(price)+'</strong></span><span>الدفعة عند كتابة العقد: <strong class="positive">'+money(paid)+'</strong></span><span>المتبقي على المعرض: <strong class="'+(remaining>0?"negative":"positive")+'">'+money(remaining)+'</strong></span>';
    translateDOM(host);
  }

  function syncCarPurchaseDebt(car){
    state.debts=Array.isArray(state.debts)?state.debts:[];
    const total=amount(car.purchasePrice);
    const paid=Math.min(total,carPurchasePaidAmount(car.id,car.purchaseInitialPayment));
    const remaining=Math.max(0,total-paid);
    const debtId=String(car.purchaseDebtId||("car-purchase-debt-"+car.id));car.purchaseDebtId=debtId;
    const index=state.debts.findIndex(item=>String(item.id)===debtId);
    if(remaining<=0){
      if(index>=0)state.debts[index]=Object.assign({},state.debts[index],{
        sourceCarId:String(car.id),partyName:String(car.sellerName||"بائع السيارة"),
        nature:"علينا (مستحق على المعرض)",description:"ثمن شراء "+String(car.model||"السيارة")+" — مسدد بالكامل",
        totalAmount:total,paidAmount:total,status:"تم السداد",
        notes:"تم سداد كامل ثمن السيارة وفق حركات السداد المرتبطة بها."
      });
      return;
    }
    const debt={id:debtId,sourceCarId:String(car.id),partyName:String(car.sellerName||"بائع السيارة"),nature:"علينا (مستحق على المعرض)",description:"المتبقي من ثمن شراء "+String(car.model||"السيارة"),totalAmount:total,paidAmount:paid,dueDate:"",status:"قيد المتابعة",phone:car.sellerPhone||"",notes:"ذمة مرتبطة بعقد شراء السيارة؛ ينخفض المتبقي تلقائياً مع تسجيل سداد ثمن الشراء."};
    if(index>=0)state.debts[index]=Object.assign({},state.debts[index],debt);else state.debts.unshift(debt);
  }

  function syncCarPartnerContribution(car,previousCar) {
    state.partnerMovements=Array.isArray(state.partnerMovements)?state.partnerMovements:[];state.capital=Array.isArray(state.capital)?state.capital:[];
    const links=Array.isArray(previousCar&&previousCar.partnerAllocationLinks)?previousCar.partnerAllocationLinks:[],mids=new Set(links.map(x=>String(x.movementId||"")).filter(Boolean)),cids=new Set(links.map(x=>String(x.capitalId||"")).filter(Boolean));
    if(previousCar&&previousCar.partnerMovementId)mids.add(String(previousCar.partnerMovementId));if(previousCar&&previousCar.partnerCapitalId)cids.add(String(previousCar.partnerCapitalId));
    if(previousCar){state.partnerMovements=state.partnerMovements.filter(m=>!mids.has(String(m.id))&&!(m.type==="contribution"&&String(m.sourceCarId||"")===String(car.id)));state.capital=state.capital.filter(x=>!cids.has(String(x.id))&&!(String(x.sourceCarId||"")===String(car.id)&&x.movementType==="مساهمة شريك في شراء سيارة"));}
    car.partnerAllocationLinks=[];car.partnerMovementId=null;car.partnerCapitalId=null;
    carPartnerAllocations(car).forEach(a=>{const movementId=makeId(),capitalId=makeId(),movement={id:movementId,partner:a.partner,type:"contribution",amount:a.contribution,date:car.date||today(),note:"مساهمة في شراء السيارة "+String(car.model||""),sourceCarId:car.id,sourceCapitalId:capitalId},entry={id:capitalId,date:car.date||today(),partner:a.partner,movementType:"مساهمة شريك في شراء سيارة",deposited:a.contribution,withdrawn:0,method:car.partnerPaymentMethod||"نقداً بالخزينة",description:"مساهمة "+a.partner+" في شراء السيارة "+String(car.model||""),sourceCarId:car.id,linkedMovementId:movementId};state.partnerMovements.unshift(movement);state.capital.unshift(entry);car.partnerAllocationLinks.push({partner:a.partner,movementId,capitalId});});
    if(car.partnerAllocationLinks.length===1){car.partnerMovementId=car.partnerAllocationLinks[0].movementId;car.partnerCapitalId=car.partnerAllocationLinks[0].capitalId;}
  }


  async function submitEditor(event) {
    event.preventDefault();
    if (saving) { toast("هناك عملية حفظ جارية؛ انتظر تأكيدها قبل تسجيل حركة جديدة.", "error"); return; }
    if (!editingCollection) return;
    const editorType=editingCollection;
    const collection=(editorType==="carPurchase"||editorType==="carSale")?"cars":editorType;
    const schema = schemas[editorType];
    if (collection==="capital" && editingId) {
      const linkedEntry = state.capital.find(entry=>String(entry.id)===String(editingId));
      if (linkedEntry && isLinkedCapitalEntry(linkedEntry)) {
        toast("لا يمكن تعديل قيد مرتبط منفردًا. عدّل العملية من سجل السيارة أو الشريك.", "error");
        return;
      }
    }
    const previous = clone(state);
    const previousCar = (collection==="cars" || editorType==="carPurchase" || editorType==="carSale") && editingId
      ? clone(state.cars.find(x=>String(x.id)===String(editingId)) || null)
      : null;
    const previousExpense = collection==="expenses" && editingId
      ? clone(state.expenses.find(x=>String(x.id)===String(editingId)) || null)
      : null;
    const form = new FormData($("editorForm"));
    const data = {};
    schema.fields.forEach(field=>{
      if(field.key==="partnerAllocations"||field.type==="installments")return;
      const raw=form.get(field.key);data[field.key]=field.type==="number"?num(raw):String(raw||"").trim();
    });
    if(editorType==="carSale")data.installments=Array.from($("editorFields").querySelectorAll(".installment-field-wrap:not([hidden]) [data-installment-amount]")).map(input=>{const index=input.dataset.installmentAmount;const date=$("editorFields").querySelector('[data-installment-date="'+index+'"]');return {amount:num(input.value),dueDate:date?date.value:""};});
    if(editorType==="carPurchase" || collection==="cars"){
      const allocations=[];
      const rows=Array.from($("editorFields").querySelectorAll("[data-partner-row]"));
      for(const row of rows){
        const partner=row.querySelector('[data-partner-field="partner"]').value.trim();
        const contributionRaw=row.querySelector('[data-partner-field="contribution"]').value.trim();
        const shareRaw=row.querySelector('[data-partner-field="sharePercent"]').value.trim();
        if(!partner&&!contributionRaw&&!shareRaw)continue;
        const contribution=num(contributionRaw),sharePercent=num(shareRaw);
        if(!partner||!contributionRaw||!shareRaw||!Number.isFinite(contribution)||!Number.isFinite(sharePercent)||contribution<=0||sharePercent<0||sharePercent>100){
          toast("أكمل اسم الشريك ومبلغ مساهمته ونسبة العائد بشكل صحيح لكل شريك.","error");return;
        }
        allocations.push({partner,contribution,sharePercent});
      }
      if(new Set(allocations.map(x=>x.partner.toLocaleLowerCase())).size!==allocations.length){toast("لا تكرر اسم الشريك في السيارة نفسها؛ اجمع مساهمته في صف واحد.","error");return;}
      data.partnerAllocations=allocations;delete data.partnerName;delete data.partnerContribution;delete data.partnerSharePercent;
    }
    const originalRecord = editingId ? (state[collection] || []).find(item=>String(item.id)===String(editingId)) : null;
    if(editorType==="carSale"){
      const selectedCar=(state.cars||[]).find(car=>String(car.id)===String(data.carId||""));
      if(!selectedCar){toast("اختر سيارة من قائمة السيارات المتاحة للبيع.","error");return;}
      if(isSoldCar(selectedCar) && String(selectedCar.id)!==String(editingId||"")){toast("هذه السيارة مسجلة كمباعة بالفعل.","error");return;}
      const saleFields=["saleDate","salePrice","saleInitialPayment","salePaymentMethod","status","installmentCount","installmentDurationMonths","installmentYears","installmentMonths","installmentFrequency","installments","nextDueDate","customer","phone"];
      const saleData={};saleFields.forEach(key=>saleData[key]=data[key]);
      saleData.saleDate=saleData.saleDate||today();
      if(amount(saleData.salePrice)<=0){toast("أدخل إجمالي سعر البيع بشكل صحيح.","error");return;}
      if(amount(saleData.saleInitialPayment)>amount(saleData.salePrice)+0.0001){toast("الدفعة الأولى لا يمكن أن تتجاوز إجمالي سعر البيع.","error");return;}
      if(saleData.status==="متبقي"||saleData.status==="تقسيط"){
        const otherPaid=financialTransactions.filter(tx=>String(tx.car_id||"")===String(selectedCar.id)&&tx.source_type!=="car_sale_payment"&&(tx.category==="car_collection"||(tx.category==="reversal"&&["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type)))).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
        const remaining=Math.max(0,amount(saleData.salePrice)-Math.max(0,otherPaid)-amount(saleData.saleInitialPayment));
        const frequency=saleData.installmentFrequency||"شهري";const interval=frequency==="ربع سنوي"?3:(frequency==="نصف سنوي"?6:1);const totalMonths=Math.floor(amount(saleData.installmentDurationMonths))||(Math.floor(amount(saleData.installmentYears))*12+Math.floor(amount(saleData.installmentMonths)));const count=["متبقي","تقسيط"].includes(saleData.status)?Math.ceil(totalMonths/interval):0;saleData.installmentCount=count;
        const installments=Array.isArray(saleData.installments)?saleData.installments:[];
        const total=installments.reduce((sum,entry)=>sum+amount(entry.amount),0);
        if(count<1||count>120||installments.length!==count||installments.some(entry=>amount(entry.amount)<=0||!/^\d{4}-\d{2}-\d{2}$/.test(String(entry.dueDate||"")))){toast("حدد عدد الدفعات وأدخل مبلغًا وتاريخ استحقاق صحيحًا لكل دفعة.","error");return;}
        if(Math.abs(total-remaining)>0.01){toast("مجموع الدفعات ("+money(total)+") يجب أن يساوي المبلغ المتبقي ("+money(remaining)+").","error");return;}
      }else{saleData.installmentCount=0;saleData.installmentDurationMonths="";saleData.installmentYears="";saleData.installmentMonths="";saleData.installmentFrequency="";saleData.installments=[];}
      const merged=Object.assign({},selectedCar,saleData,{notes:data.notes||selectedCar.notes||""});
      if(amount(merged.saleInitialPayment)>0 && amount(merged.saleInitialPayment)<amount(merged.salePrice) && merged.status==="خالص الثمن")merged.status="متبقي";
      if(amount(merged.saleInitialPayment)>=amount(merged.salePrice)-0.0001 && merged.status==="متبقي")merged.status="خالص الثمن";
      Object.keys(data).forEach(key=>delete data[key]);
      Object.assign(data,merged);
      editingId=String(selectedCar.id);
    } else if(editorType==="carPurchase"){
      data.salePrice=0;data.saleInitialPayment=0;data.salePaymentMethod="نقداً";data.saleDate="";
      data.status="قيد البيع";data.customer="";data.phone="";data.nextDueDate="";
    }
    const originalDate = editorType==="carSale"
      ? recordDate({date:originalRecord&&(originalRecord.saleDate||originalRecord.date)})
      : recordDate(originalRecord);
    const proposedDate = editorType==="carSale"?recordDate({date:data.saleDate}):recordDate(data);
    if (isPeriodLocked(originalDate) || isPeriodLocked(proposedDate)) {
      toast("هذه الفترة مقفلة. لا يمكن إضافة أو تعديل سجلات فيها قبل إعادة فتح التقفيل بسبب موثّق.", "error");
      return;
    }
    if (collection==="financialTransactions") {
      const categories={
        "تحصيل من عميل":{direction:"inflow",category:"car_collection",source_type:"car_collection",requiresCar:true},
        "سداد ثمن شراء سيارة":{direction:"outflow",category:"car_purchase",source_type:"car_purchase",requiresCar:true},
        "سداد تجهيز سيارة":{direction:"outflow",category:"car_prep",source_type:"car_prep",requiresCar:true},
        "وارد عمولة وساطة بيع سيارة":{direction:"inflow",category:"commission_income",source_type:"broker_commission",requiresCar:false},
        "منصرف عمولة وساطة بيع سيارة":{direction:"outflow",category:"commission_expense",source_type:"broker_commission",requiresCar:false},
        "مصروفات قابلة للاسترداد":{direction:"outflow",category:"manual",source_type:"reimbursable",requiresCar:false},
        "مبالغ مستحقة الاسترداد":{direction:"inflow",category:"manual",source_type:"reimbursable",requiresCar:false},
        "حركة واردة أخرى":{direction:"inflow",category:"manual",source_type:"manual",requiresCar:false},
        "حركة منصرفة أخرى":{direction:"outflow",category:"manual",source_type:"manual",requiresCar:false}
      };
      const definition=categories[data.category];
      const amountValue=amount(data.amount);
      const carId=String(data.car_id||"").split("|")[0];
      const car=state.cars.find(item=>String(item.id)===carId);
      const externalCarName=String(data.car_external_name||"").trim();
      if(!definition || amountValue<=0 || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.date||""))){
        toast("راجع نوع الحركة والتاريخ والمبلغ؛ يجب أن يكون المبلغ أكبر من صفر.", "error");
        return;
      }
      if(definition.requiresCar && !car){
        toast("اختر السيارة المرتبطة بهذه الحركة.", "error");
        return;
      }
      const partyName=String(data.person_name||"").trim();
      if(definition.source_type==="reimbursable"&&!partyName){
        toast("اكتب اسم الشخص أو الشركة أو الجهة المرتبط بها مبلغ الاسترداد.", "error");
        return;
      }
      if(data.category==="مبالغ مستحقة الاسترداد"){
        const outstanding=reimbursableOutstandingForParty(partyName);
        if(amountValue>outstanding+0.0001){
          toast("مبلغ الاسترداد أكبر من المستحق لهذا الطرف ("+money(outstanding)+").", "error");
          return;
        }
      }
      if(data.car_id==="__other__" && !["وارد عمولة وساطة بيع سيارة","منصرف عمولة وساطة بيع سيارة"].includes(data.category)){
        toast("اختيار سيارة أخرى متاح لحركات عمولات الوساطة فقط.","error");return;
      }
      if(data.car_id==="__other__" && !externalCarName){
        toast("اكتب اسم السيارة من خارج المعرض.","error");return;
      }
      if(data.category==="تحصيل من عميل" && car && (!isSoldCar(car)||carRemaining(car)<=0)){
        toast("لا يمكن تسجيل تحصيل إلا لسيارة مباعة ولها مبلغ متبقٍ على العميل.", "error");
        return;
      }
      if(data.category==="تحصيل من عميل" && car && amountValue>carRemaining(car)+0.0001){
        toast("مبلغ التحصيل أكبر من المتبقي المستحق على العميل.", "error");
        return;
      }
      if(data.category==="سداد ثمن شراء سيارة" && car){
        const remaining=carPurchaseRemaining(car);
        if(remaining<=0){toast("السيارة لا يوجد عليها مبلغ متبقٍ للمورد أو البائع.", "error");return;}
        if(amountValue>remaining+0.0001){toast("مبلغ السداد أكبر من المتبقي عليك للبائع ("+money(remaining)+").", "error");return;}
      }
      if(data.category==="سداد تجهيز سيارة" && car){
        const reversed=new Set(financialTransactions.filter(tx=>tx.reversal_of).map(tx=>String(tx.reversal_of)));
        const already=financialTransactions.filter(tx=>String(tx.car_id||"")===String(car.id)&&tx.category==="car_prep"&&!reversed.has(String(tx.id))).reduce((sum,tx)=>sum+amount(tx.amount),0);
        if(already+amountValue>amount(car.prepCost)+0.0001){toast("مبلغ سداد التجهيز يتجاوز تكلفة التجهيز المسجلة.", "error");return;}
      }
      try{
        const result=await insertFinancialTransaction({
          transaction_date:data.date,direction:definition.direction,category:definition.category,
          payment_method:dbPaymentMethod(data.payment_method),amount:amountValue,
          car_id:car?String(car.id):null,
          person_name:partyName || (car?car.customer||"": ""),
          description:[data.description || data.category,externalCarName?"السيارة: "+externalCarName:""].filter(Boolean).join(" — "),
          reference:data.reference || null,
          source_type:definition.source_type,source_id:car?String(car.id):null,is_legacy:false
        });
        $("editorDialog").close();
        editingCollection=null;editingId=null;
        render();
        toast("تم تسجيل الحركة المالية في الدفتر.", "success");
      }catch(error){
        toast("تعذر تسجيل الحركة: "+(error.message||"خطأ غير معروف"),"error");
      }
      return;
    }
    if(collection==="expenses" && data.category==="صيانة" && !data.carId){toast("اختر السيارة المرتبطة بالصيانة.","error");return;}
    if(collection==="expenses" && data.category!=="صيانة")data.carId="";
    const negativeField = schema.fields.find(field=>field.type==="number" && data[field.key] < 0);
    if (negativeField) {
      toast("لا يمكن إدخال مبلغ سالب في حقل " + negativeField.label + ".", "error");
      return;
    }
    if (collection==="expenses" && amount(data.amount)<=0) {
      toast("يجب أن يكون مبلغ المصروف أكبر من صفر.", "error");
      return;
    }
    if(editorType==="carPurchase" && amount(data.purchaseInitialPayment)>amount(data.purchasePrice)+0.0001){toast("الدفعة عند كتابة العقد لا يمكن أن تتجاوز سعر شراء السيارة.","error");return;}
    if (collection==="cars" && editorType!=="carPurchase" && amount(data.saleInitialPayment) > amount(data.salePrice) + 0.0001) {
      toast("الدفعة الأولى لا يمكن أن تتجاوز إجمالي سعر البيع.", "error");
      return;
    }
    if(collection==="cars" && editorType!=="carPurchase" && isSoldCar(data) && amount(data.salePrice)<=0){toast("أدخل سعر البيع قبل اعتماد بيع السيارة.","error");return;}
    if(collection==="cars" && editorType!=="carPurchase" && amount(data.saleInitialPayment)>0 && !isSoldCar(data)) data.status="متبقي";
    if(collection==="cars" && editorType!=="carPurchase" && isSoldCar(data)){
      data.saleDate=data.saleDate||data.date||today();
      const carId=String(data.id||editingId||"");
      const otherPaid=financialTransactions.filter(tx=>String(tx.car_id||"")===carId&&tx.source_type!=="car_sale_payment"&&
        (tx.category==="car_collection"||(tx.category==="reversal"&&["car","car_collection","car_cash","car_sale_payment"].includes(tx.source_type)))
      ).reduce((sum,tx)=>sum+(tx.direction==="inflow"?amount(tx.amount):-amount(tx.amount)),0);
      if(["كاش","خالص الثمن"].includes(data.status) && Math.max(0,otherPaid)+amount(data.saleInitialPayment)<amount(data.salePrice)-0.0001) data.status="متبقي";
    }
    if(editorType==="carPurchase" && data.partnerAllocations.some(x=>!x.partner||x.contribution<=0||x.sharePercent<0||x.sharePercent>100)){toast("تحقق من أسماء الشركاء ومساهماتهم ونسب العائد.","error");return;}
    if (collection==="debts" && (data.totalAmount<=0 || data.paidAmount > data.totalAmount + 0.0001)) {
      toast("يجب أن يكون إجمالي الذمة أكبر من صفر، ولا يمكن أن يتجاوز المسدد إجماليها.", "error");
      return;
    }
    if (collection==="capital") {
      if (amount(data.deposited)>0 && amount(data.withdrawn)>0) {
        toast("سجّل الإيداع والسحب في حركتين منفصلتين حتى تكون حركة الخزينة واضحة.", "error");
        return;
      }
      if ((data.profitLossType && amount(data.profitLossAmount)<=0) || (!data.profitLossType && amount(data.profitLossAmount)>0)) {
        toast("اختر نوع الربح أو الخسارة وأدخل مبلغًا أكبر من صفر، أو اترك الحقلين فارغين.", "error");
        return;
      }
    }
    if (collection==="partnerPayouts") {
      const available = partnerBalances().find(x=>x.partner===data.partner);
      if (!available || amount(data.amount)<=0) {
        toast("اختر شريكاً لديه رصيد متاح وأدخل مبلغاً صحيحاً.", "error");
        return;
      }
      if (amount(data.amount) > available.balance + 0.0001) {
        toast("مبلغ السحب أكبر من رصيد الشريك المتاح (" + money(available.balance) + ").", "error");
        return;
      }
      const movementId = makeId();
      const capitalId = makeId();
      const note = data.description || "دفعة سحب من رصيد الشريك";
      state.partnerMovements.unshift({
        id:movementId, partner:data.partner, type:"payout", amount:amount(data.amount),
        date:data.date || today(), note, sourceCapitalId:capitalId, method:data.method || ""
      });
      state.capital.unshift({
        id:capitalId, date:data.date || today(), partner:data.partner,
        movementType:"سحب شريك من رأس المال", deposited:0, withdrawn:amount(data.amount),
        method:data.method || "نقداً من الخزينة", description:note, linkedMovementId:movementId
      });
    } else {
      if (editingId) {
        const idx = state[collection].findIndex(x=>String(x.id)===String(editingId));
        if (idx>=0) state[collection][idx] = Object.assign({},state[collection][idx],data);
      } else {
        data.id = makeId();
        state[collection].unshift(data);
      }
      if (collection==="expenses") {
        const savedExpense=state.expenses.find(x=>String(x.id)===String(editingId||data.id));
        try{applyMaintenanceExpenseCost(previousExpense,savedExpense);}
        catch(error){state=previous;toast(error.message||"تعذر ربط مصروف الصيانة بالسيارة.","error");render();return;}
      }
      if (collection==="cars" && editorType!=="carSale") {
        const savedCar = state.cars.find(x=>String(x.id)===String(editingId || data.id));
        try {
          if (savedCar && editorType==="carPurchase") syncCarPurchaseDebt(savedCar);
          if (savedCar) syncCarPartnerContribution(savedCar, previousCar);
        } catch (error) {
          state = previous;
          toast(error.message || "تعذر ربط مساهمة الشريك.", "error");
          render();
          return;
        }
      }
    }
    const damagedPartner = worsenedPartnerBalance(previous);
    if (damagedPartner) {
      state = previous;
      toast("لا يمكن حفظ الحركة؛ رصيد الشريك " + damagedPartner.partner + " سيصبح سالبًا بسبب السحب السابق.", "error");
      render();
      return;
    }
    $("editorDialog").close();
    render();
    const ok = await saveState(false);
    if (!ok) { state = previous; render(); }
    else { editingCollection=null; editingId=null; render(); }
  }
  async function deleteItem(collection,id) {
    if (saving) { toast("هناك عملية حفظ جارية؛ انتظر حتى تنتهي.", "error"); return; }
    const item = (state[collection] || []).find(x=>String(x.id)===String(id));
    if (!item) return;
    if(collection==="cars" && (state.expenses||[]).some(expense=>isVehiclePrepExpense(expense)&&String(expense.carId)===String(item.id))){toast("لا يمكن حذف سيارة مرتبطة بمصاريف صيانة مسجلة. احذف أو انقل مصروفات الصيانة المرتبطة أولاً.","error");return;}
    if (isPeriodLocked(recordDate(item))) {
      toast("لا يمكن حذف سجل داخل فترة مقفلة. أعد فتح الفترة بسبب موثّق أولاً.", "error");
      return;
    }
    if (collection==="capital" && isLinkedCapitalEntry(item)) {
      toast("هذا القيد مرتبط بمساهمة سيارة أو سحب شريك؛ لا تحذفه منفردًا حتى لا تختلف الدفاتر.", "error");
      return;
    }
    if (!confirm("هل تريد نقل هذا السجل إلى سلة المحذوفات؟ يمكنك استعادته لاحقًا.")) return;
    const previous = clone(state);
    if (collection==="expenses" && isVehiclePrepExpense(item)) {
      const linkedCar=(state.cars||[]).find(car=>String(car.id)===String(item.carId));
      if(linkedCar)linkedCar.prepCost=Math.max(0,amount(linkedCar.prepCost)-amount(item.carPrepApplied));
    }
    if (collection==="cars") {
      state.debts=(state.debts||[]).filter(debt=>String(debt.sourceCarId||"")!==String(item.id));
      const linkedMovements = (state.partnerMovements || []).filter(m =>
        m.type==="contribution" &&
        (String(m.id)===String(item.partnerMovementId || "") || String(m.sourceCarId || "")===String(item.id))
      );
      const linkedMovementIds = new Set(linkedMovements.map(m=>String(m.id)));
      const linkedCapitalIds = new Set([
        item.partnerCapitalId == null ? "" : String(item.partnerCapitalId),
        ...linkedMovements.map(m=>m.sourceCapitalId == null ? "" : String(m.sourceCapitalId))
      ].filter(Boolean));
      state.partnerMovements = (state.partnerMovements || []).filter(m=>!linkedMovementIds.has(String(m.id)));
      state.capital = (state.capital || []).filter(c=>
        !linkedCapitalIds.has(String(c.id)) &&
        !(String(c.sourceCarId || "")===String(item.id) && c.movementType==="مساهمة شريك في شراء سيارة")
      );
    }
    state[collection] = (state[collection] || []).filter(x=>String(x.id)!==String(id));
    if (collection==="cars" || collection==="capital") {
      const damagedPartner = worsenedPartnerBalance(previous);
      if (damagedPartner) {
        state = previous;
        render();
        toast("لا يمكن حذف الحركة؛ رصيد الشريك " + damagedPartner.partner + " سيصبح سالبًا بسبب السحب المسجل.", "error");
        return;
      }
    }
    render();
    const ok = await saveState(false);
    if (!ok) state = previous;
    render();
  }


  async function recordRequest(id) {
    const request = requests.find(r=>String(r.id)===String(id));
    if (!request || request.status!=="pending") return;
    if (isPeriodLocked(request.expense_date)) {
      toast("تاريخ هذا الطلب يقع داخل فترة مقفلة؛ أعد فتحها قبل اعتماد الطلب.", "error");
      return;
    }
    const previous = clone(state);
    if (!state.expenses.some(e=>String(e.requestId||"")===String(request.id))) {
      state.expenses.unshift({
        id:"request_" + request.id,
        requestId:request.id,
        date:request.expense_date,
        category:"مستلزمات",
        description:request.description,
        amount:num(request.amount),
        paymentMethod:"نقداً",
        recipient:"",
        notes:"مصروف تم اعتماده من طلب موظف",
        submittedBy:request.submitted_by
      });
    }
    const saved = await saveState(false);
    if (!saved) { state=previous; render(); return; }
    const result = await db.from("expense_submissions").update({status:"recorded"}).eq("id",request.id);
    if (result.error) {
      toast("تمت إضافة المصروف، لكن تعذر تحديث حالة الطلب. حدّث القائمة قبل إعادة المحاولة.", "error");
    } else {
      toast("تم اعتماد الطلب وإضافته للمصروفات.", "success");
    }
    await loadRequests();
    render();
  }

  async function recordEmployeeRequestForManager(id) {
    const request=requests.find(item=>String(item.id)===String(id));
    if(!request||request.status!=="pending")return;
    if(!confirm("اعتماد طلب الموظف وإضافته إلى مصروفات المعرض؟"))return;
    try{
      const result=await db.rpc("employee_manager_record_expense_request",{target_request_id:id});
      if(result.error)throw result.error;
      await loadRequests();
      render();
      toast("تم اعتماد طلب الموظف وإضافته للمصروفات.", "success");
    }catch(error){toast("تعذر اعتماد الطلب: "+(error.message||"خطأ غير معروف"),"error");}
  }

  async function deleteRequest(id) {
    const reason=String(prompt("اكتب سبب رفض طلب المصروف:")||"").trim();
    if(!reason){toast("يجب كتابة سبب الرفض قبل رفض الطلب.","error");return;}
    if (!confirm("هل أنت متأكد من رفض هذا الطلب؟ سيتم حفظ سبب الرفض في سجل المراجعة.")) return;
    const result = await db.rpc("reject_expense_request",{target_request_id:id,p_reason:reason});
    if (result.error) { toast("تعذر رفض الطلب: " + result.error.message,"error"); return; }
    await loadRequests();
    render();
    toast("تم رفض الطلب وحفظ سبب الرفض.","success");
  }

  async function loadExpenseCars() {
    const result=await db.rpc("expense_submitter_list_available_cars");
    if(result.error)throw result.error;
    return Array.isArray(result.data)?result.data:[];
  }
  function renderExpenseCarOptions() {
    const select=$("requestCar");
    if(!select)return;
    select.innerHTML='<option value="">بدون ربط بسيارة</option>'+expenseCars.map(car=>'<option value="'+esc(car.id)+'">'+esc([car.model,car.year,car.plate].filter(Boolean).join(" · "))+'</option>').join("");
    const type=$("requestExpenseType");
    const sync=()=>{const maintenance=type.value==="maintenance";select.required=maintenance;if(maintenance&&!select.value)select.setCustomValidity("مصروف الصيانة يتطلب اختيار سيارة متاحة.");else select.setCustomValidity("");};
    type.addEventListener("change",sync);select.addEventListener("change",sync);sync();
  }
  async function submitEmployeeExpense(event) {
    event.preventDefault();
    const description = $("requestDescription").value.trim();
    const amountValue = num($("requestAmount").value);
    const expenseDate = $("requestDate").value || today();
    const expenseType=$("requestExpenseType").value;
    const carId=$("requestCar").value||null;
    const feedback = $("requestFeedback");
    feedback.textContent = "";
    if (description.length<3 || description.length>500 || amountValue<=0 || (expenseType==="maintenance"&&!carId)) {
      feedback.textContent = "يرجى استكمال نوع المصروف والبيان والمبلغ والسيارة للصيانة.";
      return;
    }
    const button = $("expenseRequestForm").querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const result = await db.rpc("submit_expense_request",{
        p_expense_type:expenseType,p_description:description,p_amount:amountValue,
        p_expense_date:expenseDate,p_car_id:carId
      });
      if (result.error) throw result.error;
      $("expenseRequestForm").reset();
      $("requestDate").value = today();
      $("requestCar").value = "";
      feedback.textContent = "تم إرسال المصروف إلى AN للمراجعة، ولن يدخل الحسابات قبل الموافقة.";
      toast("تم إرسال طلب المصروف للمراجعة.","success");
    } catch (error) {
      feedback.textContent = "تعذر إرسال الطلب: " + (error.message || "تحقق من الاتصال.");
      feedback.style.color = "var(--red)";
    } finally {
      button.disabled = false;
    }
  }

  function exportCsv() {
    let rows = [], filename = currentView + ".csv";
    if (currentView==="cars") rows = state.cars.map(c=>({date:c.date,saleDate:c.saleDate,model:c.model,customer:c.customer,phone:c.phone,purchasePrice:c.purchasePrice,partnerName:c.partnerName,partnerContribution:c.partnerContribution,prepCost:c.prepCost,salePrice:c.salePrice,paidAmount:carPaid(c),remaining:carRemaining(c),status:c.status,notes:c.notes}));
    else if (currentView==="expenses") rows = state.expenses.map(e=>({date:e.date,category:e.category,vehicle:(state.cars.find(car=>String(car.id)===String(e.carId||""))||{}).model||"",description:e.description,amount:e.amount,addedToVehiclePreparation:e.carPrepApplied||0,paymentMethod:e.paymentMethod,recipient:e.recipient,notes:e.notes}));
    else if (currentView==="debts") rows = state.debts.map(d=>({partyName:d.partyName,nature:d.nature,description:d.description,totalAmount:d.totalAmount,paidAmount:d.paidAmount,remaining:debtRemaining(d),dueDate:d.dueDate,status:d.status,phone:d.phone}));
    else if (currentView==="capital") rows = state.capital.map(c=>({date:c.date,partner:c.partner,movementType:c.movementType,deposited:c.deposited,withdrawn:c.withdrawn,profitLossType:c.profitLossType,profitLossAmount:c.profitLossAmount,method:c.method,receiptNo:c.receiptNo,description:c.description}));
    else if (currentView==="requests") rows = requests.map(r=>({date:r.expense_date,description:r.description,amount:r.amount,status:r.status,created_at:r.created_at}));
    else if (currentView==="receivables") {
      rows = state.cars.filter(c=>isSoldCar(c)&&carRemaining(c)>0).map(c=>({customer:c.customer,vehicle:c.model,total:c.salePrice,paid:carPaid(c),remaining:carRemaining(c)}))
        .concat(state.debts.filter(d=>String(d.nature||"").includes("لنا")&&debtRemaining(d)>0).map(d=>({customer:d.partyName,vehicle:d.description,total:d.totalAmount,paid:d.paidAmount,remaining:debtRemaining(d)})));
    }
    else if(currentView==="financeCommissions") rows=(state.financeCommissions||[]).map(x=>({provider:x.provider,customer:x.customer,vehicle:x.vehicle,financingAmount:x.financingAmount,commissionAmount:x.commissionAmount,disbursedDate:x.disbursedDate,earnedMonth:x.earnedMonth,dueDate:x.dueDate,collected:fcPaid(x),remaining:fcLeft(x)}));
    else if(currentView==="cashbook") rows=financialTransactions.map(tx=>({
      date:tx.transaction_date,direction:tx.direction==="inflow"?"وارد":"منصرف",
      category:transactionCategoryLabel(tx.category),paymentMethod:paymentMethodLabel(tx.payment_method),
      amount:tx.amount,vehicle:state.cars.find(car=>String(car.id)===String(tx.car_id||""))?.model||"",
      customer:tx.person_name||"",reference:tx.reference||"",legacy:tx.is_legacy?"ترحيل قديم":"جديد"
    }));
    else if(currentView==="inventory") rows=state.cars.map(car=>({
      date:car.date,vehicle:car.model,status:car.status,purchase:car.purchasePrice,prep:car.prepCost,
      supplierPaid:carAcquisitionPaid(car.id),sale:car.salePrice,paid:carPaid(car),remaining:carRemaining(car),
      profit:carProfitDetails(car).profit,partner:car.partnerName,partnerShare:carProfitDetails(car).partnerProfit
    }));
    else if(currentView==="customers") rows=customerGroups().map(customer=>({
      customer:customer.name,cars:customer.cars.length,sales:customer.sales,paid:customer.paid,
      remaining:customer.remaining,debtsReceivable:customer.debtReceivable,debtsPayable:customer.debtPayable
    }));
    else if(currentView==="reminders") rows=(state.debts||[]).filter(item=>debtRemaining(item)>0&&item.dueDate).map(item=>({
      party:item.partyName,description:item.description,dueDate:item.dueDate,remaining:debtRemaining(item),phone:item.phone
    })).concat((state.cars||[]).filter(car=>isSoldCar(car)&&carRemaining(car)>0&&car.nextDueDate).map(car=>({
      party:car.customer,description:car.model,dueDate:car.nextDueDate,remaining:carRemaining(car),phone:car.phone
    })));
    else if(currentView==="audit") rows=auditEntries.map(item=>({
      date:item.created_at,event:item.event_type,entity:item.entity_type,id:item.entity_id,description:item.description
    }));
    else if(currentView==="monthlyClosing") {
      const key=closeYear+"-"+String(closeMonth).padStart(2,"0"),bounds=monthDateRange(key),closure=state.closings.months[key];
      if (closure && !closure.snapshot) { toast("هذا التقفيل القديم لا يحتوي على لقطة محفوظة يمكن تصديرها كمرجع تاريخي.","error"); return; }
      const snap=closure?closure.snapshot:buildPeriodSnapshot(bounds.start,bounds.end,monthLabel(key));
       rows=[["إيرادات البيع",snap.sales],["تكلفة السيارات المباعة",snap.soldCost],["مجمل الربح",snap.grossProfit],["مصروفات التشغيل",snap.operatingExpenses],["أرباح من أشخاص",snap.profitFromPeople],["خسائر لأشخاص",snap.lossToPeople],["صافي أرباح المعرض",snapshotShowroomNetResult(snap)],["صافي عمولات الوساطة",snap.commissionNet],["إجمالي النتيجة مع الوساطة",snapshotTotalResultIncludingBrokerage(snap)],["المتبقي المستحق",snap.totalReceivables]].map(x=>({البند:x[0],المبلغ:x[1]}));
      filename="تقفيل-"+key+".csv";
    }
    else if (currentView==="yearlyClosing") {
      const year=String(closeAnnualYear),closure=state.closings.annual[year];
      if (closure && !closure.snapshot) { toast("هذا التقفيل السنوي القديم لا يحتوي على لقطة محفوظة يمكن تصديرها كمرجع تاريخي.","error"); return; }
      const snap=closure?closure.snapshot:buildPeriodSnapshot(year+"-01-01",year+"-12-31","السنة "+year);
       rows=[["إيرادات السنة",snap.sales],["تكلفة السيارات المباعة",snap.soldCost],["مجمل الربح",snap.grossProfit],["مصروفات التشغيل",snap.operatingExpenses],["أرباح من أشخاص",snap.profitFromPeople],["خسائر لأشخاص",snap.lossToPeople],["صافي أرباح المعرض",snapshotShowroomNetResult(snap)],["صافي عمولات الوساطة",snap.commissionNet],["إجمالي النتيجة مع الوساطة",snapshotTotalResultIncludingBrokerage(snap)],["المتبقي المستحق",snap.totalReceivables]].map(x=>({البند:x[0],المبلغ:x[1]}));
      filename="تقفيل-سنوي-"+year+".csv";
    } else if (currentView==="management") {
      const h=adminHealthSnapshot();
      rows=[{metric:"مؤشر صحة الإدارة",value:h.score,unit:"من 100"},{metric:"مطابقات خزينة غير مكتملة",value:h.cashDates},{metric:"فروق مطابقة مسجلة",value:h.differences},{metric:"طلبات موظفين معلقة",value:h.pending},{metric:"طلبات متأخرة أكثر من يومين",value:h.stale},{metric:"مصروفات ناقصة التاريخ أو التصنيف",value:h.missingExpenseDetails}];
      filename="مؤشرات-الإدارة.csv";
    } else if(currentView==="reports"){
      const year=reportYear,month=reportMonth;
      const inPeriod=value=>{const date=String(value||"");if(year!=="ALL"&&!date.startsWith(year))return false;if(month!=="ALL"&&!date.startsWith(year+"-"+String(month).padStart(2,"0")))return false;return true;};
      const periodCars=state.cars.filter(c=>isSoldCar(c)&&inPeriod(c.saleDate||c.date));
      const periodExpenses=state.expenses.filter(e=>inPeriod(e.date));
      const categories=new Map();periodExpenses.filter(e=>!isVehiclePrepExpense(e)).forEach(e=>{const key=String(e.category||"غير مصنف");categories.set(key,(categories.get(key)||0)+amount(e.amount));});
      const sales=periodCars.reduce((sum,c)=>sum+amount(c.salePrice),0),cost=periodCars.reduce((sum,c)=>sum+amount(c.purchasePrice)+amount(c.prepCost),0);
       const periodShowroomVehicleProfit=showroomVehicleProfit(periodCars);
        const periodTrafficInvoices=(state.trafficInvoices||[]).filter(x=>inPeriod(x.date));
        const periodTrafficRevenue=periodTrafficInvoices.reduce((sum,x)=>sum+amount(x.customerAmount),0);
        const periodTrafficCost=periodTrafficInvoices.reduce((sum,x)=>sum+amount(x.actualCost),0);
        const periodTrafficProfit=periodTrafficRevenue-periodTrafficCost;
      const expTotal=operatingExpenseTotal(periodExpenses);
       const partnerProfitShare=(sales-cost)-periodShowroomVehicleProfit;
      const periodCapital=state.capital.filter(c=>inPeriod(c.date));
       const showroomNet=periodShowroomVehicleProfit-expTotal+periodCapital.filter(c=>c.profitLossType==="ربح من شخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)-periodCapital.filter(c=>c.profitLossType==="خسارة لشخص").reduce((sum,c)=>sum+amount(c.profitLossAmount),0)+periodTrafficProfit;
       const reportCommissionNet=commissionNetForTransactions((financialTransactions||[]).filter(tx=>inPeriod(tx.transaction_date)));
       const net=showroomNet+reportCommissionNet;
       rows=[{البند:"إيرادات البيع",المبلغ:sales},{البند:"تكلفة السيارات المباعة",المبلغ:cost},{البند:"مجمل الربح قبل حصة الشركاء",المبلغ:sales-cost},{البند:"حصة الشركاء من أرباح السيارات",المبلغ:partnerProfitShare},{البند:"ربح المعرض من السيارات بعد حصة الشركاء",المبلغ:periodShowroomVehicleProfit},{البند:"إيرادات الفواتير المرورية",المبلغ:periodTrafficRevenue},{البند:"تكلفة الفواتير المرورية",المبلغ:periodTrafficCost},{البند:"صافي ربح الفواتير المرورية",المبلغ:periodTrafficProfit},{البند:"مصروفات التشغيل",المبلغ:expTotal},{البند:"صافي أرباح المعرض",المبلغ:showroomNet},{البند:"صافي عمولات الوساطة",المبلغ:reportCommissionNet},{البند:"إجمالي النتيجة مع الوساطة",المبلغ:net},...Array.from(categories.entries()).map(item=>({البند:"مصروف: "+item[0],المبلغ:item[1]}))];
      filename="تقرير-"+(year==="ALL"?"كل-السنوات":year)+(month==="ALL"?"":"-"+String(month).padStart(2,"0"))+".csv";
    } else { toast("افتح صفحة بيانات أولاً لتصديرها.","error"); return; }
    if (!rows.length) { toast("لا توجد بيانات للتصدير.","error"); return; }
    const keys = Object.keys(rows[0]);
    const csv = "\uFEFF" + [keys.join(","),...rows.map(r=>keys.map(k=>'"'+String(r[k] == null ? "" : r[k]).replace(/"/g,'""')+'"').join(","))].join("\r\n");
    const url = URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const a = document.createElement("a"); a.href=url; a.download="IS-Motors-"+filename; a.click(); URL.revokeObjectURL(url);
  }

  async function backupJson() {
    const payload = {
      generatedAt:new Date().toISOString(),user:session.user.email,
      state:state,financialTransactions:financialTransactions,cashReconciliations:cashReconciliations
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="IS-Motors-full-backup-"+today()+".json";a.click();URL.revokeObjectURL(url);
    try{
      const cloud=await createCloudBackup("manual");
      toast("تم تنزيل النسخة وحفظ نسخة سحابية: "+cloud.label,"success");
      render();
    }catch(error){toast("تم التنزيل محلياً، لكن تعذر حفظ النسخة السحابية: "+error.message,"error");}
  }

  async function logout(options) {
    const settings=options||{};if(sessionLogoutInProgress)return;sessionLogoutInProgress=true;
    const activeUserId=sessionGuardUserId||(session&&session.user&&session.user.id)||"";
    if(settings.broadcast!==false&&activeUserId){const message={userId:activeUserId,at:Date.now()};sessionWrite(SESSION_KEYS.logout,JSON.stringify(message));broadcastSessionMessage({type:"logout",...message});}
    clearSessionGuard(true);
    showLoading("جارٍ إنهاء الجلسة وإكمال أي عملية حفظ جارية...");
    try{await waitForPendingApiRequests();}catch(_){}
    try{if(session){const revoked=await db.rpc("revoke_current_session");if(revoked.error)console.warn("session revoke check",revoked.error.code||"unknown");}}
    catch(error){console.warn("session revoke check failed",error&&error.message||"unknown");}
    try{const result=settings.scope==="local"?await db.auth.signOut({scope:"local"}):await db.auth.signOut();if(result.error)toast("تعذر تسجيل الخروج: "+result.error.message,"error");}
    catch(error){toast("تعذر إكمال تسجيل الخروج: "+(error.message||"خطأ غير معروف"),"error");}
    if(notificationChannel){db.removeChannel(notificationChannel);notificationChannel=null;}
    if(coreRealtimeChannel){db.removeChannel(coreRealtimeChannel);coreRealtimeChannel=null;}
    if(hrRealtimeChannel){db.removeChannel(hrRealtimeChannel);hrRealtimeChannel=null;}
    if(employeeRealtimeChannel){db.removeChannel(employeeRealtimeChannel);employeeRealtimeChannel=null;}
    clearTimeout(coreRealtimeRefreshTimer);clearTimeout(hrRealtimeRefreshTimer);clearTimeout(employeeRealtimeRefreshTimer);
    notificationRows=[];notificationPanelOpen=false;session=null;role=null;recordId=null;state=emptyState();requests=[];showLogin();sessionLogoutInProgress=false;
  }

  function normalizeEgyptPhone(value){
    let digits=String(value||"").replace(/[^0-9+]/g,"");
    if(digits.startsWith("00"))digits="+"+digits.slice(2);
    if(digits.startsWith("01")&&digits.length===11)digits="+2"+digits;
    else if(digits.startsWith("201")&&digits.length===12)digits="+"+digits;
    else if(digits.startsWith("+201")&&digits.length===13){}
    else return null;
    return /^\+201[0125]\d{8}$/.test(digits)?digits:null;
  }

  $("loginForm").addEventListener("submit", async (event)=>{
    event.preventDefault();
    const button=$("loginForm").querySelector('button[type="submit"]');
    const errorBox=$("loginError");errorBox.textContent="";
    const identifier=$("loginEmail").value.trim();const password=$("loginPassword").value;
    button.disabled=true;button.textContent=translateText("جارٍ تسجيل الدخول...");
    try {
      const isPhone=!identifier.includes("@");
      const phone=isPhone?normalizeEgyptPhone(identifier):null;
      if(isPhone&&!phone)throw new Error("أدخل رقم هاتف مصري صحيح أو بريدًا إلكترونيًا.");
      const credentials=isPhone?{phone,password}:{email:identifier,password};
      const result=await db.auth.signInWithPassword(credentials);
      if(result.error) throw result.error;
      await boot(result.data.session);
    } catch(error) {
      errorBox.textContent=translateText(error.message||"تعذر تسجيل الدخول. راجع البريد وكلمة المرور.");
    } finally {
      button.disabled=false;button.textContent=translateText("تسجيل الدخول");
    }
  });

  $("logoutBtn").addEventListener("click",logout);
  $("employeeNotificationsEnableBtn").addEventListener("click",()=>enablePhonePush());
  $("notificationsBtn").addEventListener("click",()=>{
    notificationPanelOpen=!notificationPanelOpen;
    renderNotificationPanel();
  });
  $("mainContent").addEventListener("click",async(event)=>{
    const fixUndated=event.target.closest('[data-action="fix-undated-date"]');
    if(fixUndated){
      if(role!=="admin"||!recordId){toast("لا تتوفر صلاحية الإدارة أو سجل البيانات الحالي.","error");return;}
      const collection=String(fixUndated.dataset.collection||"");
      const allowed=["cars","trafficInvoices","expenses","debts","capital","partnerMovements"];
      const item=(allowed.includes(collection)?(state[collection]||[]):[]).find(row=>String(row.id)===String(fixUndated.dataset.id||""));
      if(!item){toast("السجل غير موجود؛ حدّث الشاشة وأعد الفحص.","error");return;}
      const date=await pickDateFromCalendar("تحديد التاريخ الصحيح للسجل — دون تغيير أي مبلغ أو حركة خزينة",recordDate(item));
      if(!date)return;
      const match=date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if(!match){toast("صيغة التاريخ غير صحيحة. استخدم YYYY-MM-DD.","error");return;}
      const parsed=new Date(Date.UTC(Number(match[1]),Number(match[2])-1,Number(match[3])));
      if(parsed.getUTCFullYear()!==Number(match[1])||parsed.getUTCMonth()!==Number(match[2])-1||parsed.getUTCDate()!==Number(match[3])){toast("التاريخ غير صالح.","error");return;}
      if(!window.confirm("سيتم حفظ التاريخ الذي أدخلته فقط داخل السجل المحدد. لن يتم تشغيل مزامنة دفتر الخزينة أو تعديل أي مبلغ. هل تؤكد؟"))return;
      const previous=clone(state),before=clone(item);
      const dateField=collection==="debts"&&!Object.prototype.hasOwnProperty.call(item,"date")?"dueDate":"date";
      item[dateField]=date;
      const payload=clone(state);
      try{
        const saved=await db.from("app_records").update({payload:payload,updated_at:new Date().toISOString()}).eq("id",recordId).select("id").maybeSingle();
        if(saved.error)throw saved.error;
        if(!saved.data||!saved.data.id)throw new Error("لم تؤكد قاعدة البيانات حفظ التاريخ.");
        persistedState=clone(payload);
        await writeAuditEvent({event_type:"update",entity_type:collection,entity_id:String(item.id),description:"تعديل تاريخ سجل بلا تاريخ من شاشة التقفيل الشهري فقط؛ دون مزامنة دفتر الخزينة.",before_data:before,after_data:clone(item)});
        render();
        toast("تم حفظ التاريخ فقط. لم يتم تعديل أي مبلغ أو حركة واردة أو منصرفة.","success");
      }catch(error){
        state=previous;
        toast("لم يتم حفظ التاريخ: "+(error.message||"خطأ غير معروف"),"error");
        render();
      }
      return;
    }
    const globalResult=event.target.closest("[data-search-view]");
    if(globalResult){currentView=globalResult.dataset.searchView; $("globalSearch").value=""; render(); return;}
    if(event.target.closest('[data-action="open-rental-owners"]')){currentView="rentalOwners";render();return;}
    const monthStep=event.target.closest("[data-expense-month-step]");
    if(monthStep){shiftExpenseLedgerMonth(Number(monthStep.dataset.expenseMonthStep)||0);render();return;}
    const expenseAction=event.target.closest("[data-action]");
    if(expenseAction&&role==="expense_reviewer"){
      const action=expenseAction.dataset.action;
      if(action==="advances-tab"){expenseReviewerTab=expenseAction.dataset.tab==="advances"?"advances":(expenseAction.dataset.tab==="monthlyClosing"?"monthlyClosing":"expenses");render();return;}
      if(action==="load-custody-month-close"){
        const selected=$("custodyCloseMonth").value;
        if(!/^\d{4}-\d{2}$/.test(selected)){toast("اختر شهرًا صحيحًا.","error");return;}
        expenseCustodyCloseMonth=selected;
        expenseAction.disabled=true;
        try{await loadExpenseMonthlyCustodyClosing();render();}
        catch(error){toast("تعذر تحميل التقفيل: "+(error.message||"خطأ غير معروف"),"error");}
        finally{expenseAction.disabled=false;}
        return;
      }
      if(action==="prepare-custody-month-close"){
        const actual=Number($("custodyCloseActual").value);
        const notes=String($("custodyCloseNotes").value||"").trim();
        if(!Number.isFinite(actual)||actual<0||actual>1000000000){toast("أدخل الرصيد الفعلي بعد الجرد بشكل صحيح.","error");return;}
        if(!confirm("سيتم إرسال تقفيل شهر "+expenseCustodyCloseMonth+" لصاحب المعرض للمراجعة والاعتماد. لن يُقفل الشهر إلا بعد موافقته. هل تريد المتابعة؟"))return;
        expenseAction.disabled=true;
        try{
          const result=await db.rpc("expense_reviewer_prepare_monthly_custody_close",{p_month:expenseCustodyCloseMonth+"-01",p_actual_balance:actual,p_notes:notes});
          if(result.error)throw result.error;
          await loadExpenseMonthlyCustodyClosing();render();
          toast("تم تجهيز التقفيل وإرساله لصاحب المعرض للاعتماد.","success");
        }catch(error){toast("تعذر تجهيز التقفيل: "+(error.message||"خطأ غير معروف"),"error");}
        finally{expenseAction.disabled=false;}
        return;
      }
      if(action==="export-custody-month-close"){downloadCustodyMonthlyCloseExcel();return;}
      if(action==="print-custody-month-close"){printCustodyMonthlyClose();return;}
      if(action==="enable-an-notifications"){enablePhonePush();return;}
      if(action==="apply-expense-filters"){expenseFilters={from:"",to:"",category:$("expenseFilterCategory").value,employee:$("expenseFilterEmployee").value};render();return;}
      if(action==="clear-expense-filters"){expenseFilters={from:"",to:"",category:"",employee:""};render();return;}
      if(action==="show-expense-report"){expenseReportMode=$("expenseReportMode").value==="monthly"?"monthly":"daily";expenseReportValue=$("expenseReportValue").value||(expenseReportMode==="daily"?today():cairoMonthKey());render();return;}
      if(action==="export-expense-report"){downloadExpenseReportExcel();return;}
      if(action==="save-custody-alert-limit"){const value=Number($("expenseCustodyAlertLimit").value);if(!Number.isFinite(value)||value<0){toast("أدخل حد تنبيه صحيحاً.","error");return;}expenseCustodyAlertLimit=value;try{localStorage.setItem("isMotorsExpenseCustodyAlertLimit",String(value));}catch(_){}render();toast("تم حفظ حد تنبيه العهدة.","success");return;}
      if(action==="save-custody-count"){const frequency=$("custodyCountFrequency").value==="weekly"?"weekly":"daily",actual=Number($("custodyActualBalance").value),notes=String($("custodyCountNotes").value||"").trim();if(!Number.isFinite(actual)||actual<0||actual>1000000000){toast("أدخل المبلغ الفعلي بشكل صحيح.","error");return;}expenseAction.disabled=true;try{const saved=await db.rpc("expense_reviewer_create_custody_count",{p_frequency:frequency,p_actual_balance:actual,p_notes:notes});if(saved.error)throw saved.error;expenseCustodyCountFrequency=frequency;await Promise.all([loadExpenseWorkspace(),loadExpenseCustodyCounts()]);render();const row=saved.data||{};toast("تم حفظ الجرد. الفرق: "+money(row.difference||0),"success");}catch(error){toast("تعذر حفظ الجرد: "+(error.message||"خطأ غير معروف"),"error");}finally{expenseAction.disabled=false;}return;}
      if(action==="record-request"){expenseAction.disabled=true;try{await recordEmployeeRequestForManager(expenseAction.dataset.id);await Promise.all([loadRequests(),loadExpenseWorkspace()]);render();}finally{expenseAction.disabled=false;}return;}
      if(action==="delete-approved-expense"){
        if(!confirm("هل أنت متأكد من حذف المصروف المعتمد؟ سيتم إرجاع قيمته إلى العهدة، وإلغاء اعتماده مع الاحتفاظ بسجل المراجعة."))return;
        expenseAction.disabled=true;
        try{
          const q=await db.rpc("expense_reviewer_delete_approved_expense",{p_expense_id:expenseAction.dataset.id});
          if(q.error)throw q.error;
          await Promise.all([loadRequests(),loadExpenseWorkspace()]);
          render();
          toast("تم حذف المصروف المعتمد وإرجاع قيمته إلى العهدة.","success");
        }catch(error){toast("تعذر حذف المصروف: "+(error.message||"خطأ غير معروف"),"error");}
        finally{expenseAction.disabled=false;}
        return;
      }
      if(action==="delete-request"){await deleteRequest(expenseAction.dataset.id);return;}
      if(action==="refresh-requests"){await Promise.all([loadRequests(),loadExpenseWorkspace(),loadEmployeeAdvances(),loadExpenseCustodyCounts(),loadExpenseMonthlyCustodyClosing()]);render();toast("تم تحديث بيانات المصروفات والسلف والجرد والتقفيل الشهري.","success");return;}
    }
    const debtTab=event.target.closest("[data-debt-tab]");
    if(debtTab){debtSectionTab=debtTab.dataset.debtTab==="debts"?"debts":"installments";render();return;}
    const debtSettlementTabButton=event.target.closest("[data-debt-settlement-tab]");
    if(debtSettlementTabButton){debtSettlementTab=debtSettlementTabButton.dataset.debtSettlementTab==="payable"?"payable":"receivable";debtSettlementOpenId="";render();return;}
    const openDebtSettlement=event.target.closest('[data-action="open-debt-settlement"]');
    if(openDebtSettlement){debtSettlementOpenId=String(openDebtSettlement.dataset.id||"");render();return;}
    if(event.target.closest('[data-action="close-debt-settlement"]')){debtSettlementOpenId="";render();return;}
    if(event.target.closest('[data-action="open-notifications"]')){
      notificationPanelOpen=true;
      renderNotificationPanel();
      return;
    }
    const read=event.target.closest("[data-notification-read]");
    if(read && event.target.closest(".management-alerts")){
      await markNotificationRead(read.dataset.notificationRead);
    }
  });


  $("mainContent").addEventListener("submit",async(event)=>{
    const form=event.target;
    if(form instanceof HTMLFormElement && form.id==="trafficInvoiceCreateForm"){
      event.preventDefault();const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
      try{await submitTrafficInvoiceCreate(form);}catch(error){toast("تعذر حفظ الفاتورة: "+(error.message||"خطأ غير معروف"),"error");}
      finally{if(button)button.disabled=false;}return;
    }
    if(form instanceof HTMLFormElement && form.dataset.trafficInvoiceAction){
      event.preventDefault();const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
      try{await submitTrafficInvoicePayment(form);}catch(error){toast("تعذر تسجيل الحركة: "+(error.message||"خطأ غير معروف"),"error");}
      finally{if(button)button.disabled=false;}return;
    }

    if(form instanceof HTMLFormElement && form.id==="debtSettlementForm"){
      event.preventDefault();
      if(role!=="admin"||!session){toast("انتهت جلسة الإدارة أو لا توجد صلاحية للحفظ.","error");return;}
      if(debtSettlementSaving)return;
      debtSettlementSaving=true;
      const submitButton=form.querySelector('button[type="submit"]');
      if(submitButton)submitButton.disabled=true;
      let transaction=null;
      let previous=null;
      let stateTouched=false;
      let stateSaved=false;
      try{
        const formData=new FormData(form);
        const debtId=String(form.dataset.debtId||"");
        const debt=(state.debts||[]).find(item=>String(item.id)===debtId);
        const paymentAmount=num(formData.get("amount"));
        const paymentDate=String(formData.get("date")||"");
        const method=String(formData.get("method")||"cash");
        const reference=String(formData.get("reference")||"").trim();
        const notes=String(formData.get("notes")||"").trim();
        if(!debt)throw new Error("الذمة المطلوبة غير موجودة؛ حدّث الصفحة وحاول مرة أخرى.");
        const remaining=debtRemaining(debt);
        if(!Number.isFinite(paymentAmount)||paymentAmount<=0||paymentAmount>remaining+0.0001)throw new Error("مبلغ الدفعة يجب أن يكون أكبر من صفر ولا يتجاوز المتبقي ("+money(remaining)+").");
        if(!/^\d{4}-\d{2}-\d{2}$/.test(paymentDate))throw new Error("اختر تاريخاً صحيحاً للدفعة.");
        const isReceivable=String(debt.nature||"").includes("لنا");
        const isPayable=String(debt.nature||"").includes("علينا");
        if(!isReceivable&&!isPayable)throw new Error("اتجاه الذمة غير محدد؛ لم يتم تسجيل أي حركة.");
        previous=clone(state);
        const paymentId=makeId();
        const description=(isReceivable?"تحصيل ذمة من ":"سداد ذمة إلى ")+String(debt.partyName||"جهة غير محددة")+" — "+String(debt.description||"ذمة مالية")+(notes?" — "+notes:"");
        transaction=await insertFinancialTransaction({
          transaction_date:paymentDate,
          direction:isReceivable?"inflow":"outflow",
          category:debt.sourceCarId?"car_purchase":"manual",
          payment_method:dbPaymentMethod(method),
          amount:paymentAmount,
          car_id:debt.sourceCarId?String(debt.sourceCarId):null,
          person_name:String(debt.partyName||""),
          description,
          reference:reference||null,
          source_type:"debt_settlement",
          source_id:debtId,
          source_key:"debt-settlement:"+debtId+":"+paymentId,
          is_legacy:false
        });
        const currentDebt=(state.debts||[]).find(item=>String(item.id)===debtId);
        if(!currentDebt)throw new Error("اختفى سجل الذمة قبل حفظ الدفعة.");
        currentDebt.settlementHistory=Array.isArray(currentDebt.settlementHistory)?currentDebt.settlementHistory:[];
        currentDebt.settlementHistory.push({id:paymentId,date:paymentDate,amount:paymentAmount,method:dbPaymentMethod(method),reference,notes,transactionId:transaction.id||""});
        if(!currentDebt.sourceCarId)currentDebt.paidAmount=amount(currentDebt.paidAmount)+paymentAmount;
        stateTouched=true;
        const remainingAfter=debtRemaining(currentDebt);
        if(remainingAfter<=0.005)currentDebt.status="تم السداد";
        else if(currentDebt.status==="تم السداد")currentDebt.status="قيد المتابعة";
        if(!await saveState(true))throw new Error("لم يؤكد النظام حفظ سجل الذمة. ستتم محاولة عكس حركة الخزينة وإرجاع الحالة السابقة.");
        stateSaved=true;
        debtSettlementOpenId="";
        render();
        toast((isReceivable?"تم تسجيل التحصيل":"تم تسجيل السداد")+" وحفظ الدفعة في سجل الذمة ودفتر الحركة.","success");
      }catch(error){
        if(stateTouched&&previous){
          state=previous;
          try{await saveState(true);}catch(rollbackStateError){console.warn("debt settlement state rollback failed",rollbackStateError.message);}
        }
        if(transaction&&!stateSaved){
          try{await reverseFinancialTransaction(transaction,"تعذر حفظ تسوية الذمم؛ تم عكس حركة الخزينة.");}
          catch(reverseError){toast("تعذر حفظ التسوية وتعذر عكس حركة الخزينة تلقائياً. أوقف التسجيل وراجع دفتر الحركة فوراً: "+(reverseError.message||"خطأ غير معروف"),"error");return;}
        }
        toast("تعذر تسجيل الدفعة: "+(error.message||"خطأ غير معروف"),"error");
      }finally{
        debtSettlementSaving=false;
        if(submitButton)submitButton.disabled=false;
      }
      return;
    }
    if(!(form instanceof HTMLFormElement))return;
    const rentalForms=["rental-car-form","rental-car-edit-form","rental-contract-form","rental-contract-edit-form","rental-expense-form","rental-owner-payout-form","rental-profit-transfer-form"];
    const isRentalPayment=form.classList.contains("rental-payment-form");
    const isDepositCollect=form.classList.contains("rental-deposit-collect-form");
    const isDepositRefund=form.classList.contains("rental-deposit-refund-form");
    if(!rentalForms.includes(form.id)&&!isRentalPayment&&!isDepositCollect&&!isDepositRefund)return;
    // Always stop native browser submission first: otherwise a transient auth-state
    // mismatch can reload the whole app and look like an unexpected logout.
    event.preventDefault();
    if(role!=="admin"||!session){toast("انتهت جلسة الإدارة أو لا توجد صلاحية للحفظ. حدّث الصفحة وسجّل الدخول مرة أخرى.","error");return;}
    const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
    const previous=clone(state);
    try{
      const data=new FormData(form);
      if(form.id==="rental-car-edit-form"){
        const car=(state.rentalCars||[]).find(x=>String(x.id)===String(data.get("carId")||""));if(!car)throw new Error("سيارة التأجير غير موجودة.");
        const model=String(data.get("model")||"").trim(),purchaseCost=num(data.get("purchaseCost")),dailyRate=num(data.get("dailyRate")),monthlyRate=num(data.get("monthlyRate"));
        if(!model||purchaseCost<=0||(dailyRate<=0&&monthlyRate<=0))throw new Error("راجع بيانات السيارة وقيمة الأصل والسعر اليومي أو الشهري.");
        Object.assign(car,{model,plate:String(data.get("plate")||"").trim(),purchaseDate:String(data.get("purchaseDate")||""),purchaseCost,dailyRate,monthlyRate,ownerName:String(data.get("ownerName")||"").trim(),ownerCommissionMode:String(data.get("ownerCommissionMode")||"none"),ownerCommissionValue:num(data.get("ownerCommissionValue")),notes:String(data.get("notes")||"").trim()});
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ تعديل السيارة.");}
        $("rentalCarEditDialog").close();render();toast("تم تعديل بيانات سيارة التأجير دون إنشاء حركة خزنة.","success");return;
      }
      if(form.id==="rental-contract-edit-form"){
        const contract=(state.rentalContracts||[]).find(x=>String(x.id)===String(data.get("contractId")||""));if(!contract)throw new Error("عقد الإيجار غير موجود.");
        const carId=String(data.get("carId")||""),car=(state.rentalCars||[]).find(x=>String(x.id)===carId);
        const startDate=String(data.get("startDate")||""),endDate=String(data.get("endDate")||""),rates=rentalRatesFromForm(data,car),dailyRate=rates.dailyRate,monthlyRate=rates.monthlyRate,pricing=rentalPricing(startDate,endDate,dailyRate,monthlyRate),deposit=num(data.get("deposit"));
        if(!car||!startDate||!endDate||pricing.days<1||(dailyRate<=0&&monthlyRate<=0)||deposit<0)throw new Error("راجع السيارة والتواريخ والأسعار والتأمين.");
        const overlap=rentalCarHasOverlap(carId,startDate,endDate,contract.id);
        if(overlap)throw new Error("السيارة مرتبطة بعقد آخر يتداخل مع المدة الجديدة.");
        if(pricing.total+0.0001<amount(contract.paidAmount))throw new Error("إجمالي الإيجار الجديد أقل من المبالغ المحصلة بالفعل ("+money(contract.paidAmount)+").");
        if(deposit+0.0001<amount(contract.depositCollected))throw new Error("لا يمكن تخفيض التأمين عن المبلغ الذي تم استلامه بالفعل ("+money(contract.depositCollected)+").");
        const customer=String(data.get("customer")||"").trim();
        if(!customer)throw new Error("اكتب اسم المستأجر.");
        Object.assign(contract,{carId,customer,phone:String(data.get("phone")||"").trim(),startDate,endDate,dailyRate:pricing.dailyRate,monthlyRate,totalDays:pricing.days,totalMonths:pricing.months,totalExtraDays:pricing.extraDays,totalAmount:pricing.total,ownerCommissionMode:String(data.get("ownerCommissionMode")||"inherit"),ownerCommissionValue:num(data.get("ownerCommissionValue")),deposit,notes:String(data.get("notes")||"").trim(),updatedAt:new Date().toISOString()});
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ تعديلات العقد.");}
        $("rentalContractEditDialog").close();render();toast("تم تعديل العقد مع الحفاظ على كل الدفعات والتأمينات والحركات السابقة.","success");return;
      }

      if(form.id==="rental-profit-transfer-form"){
        const carId=String(data.get("carId")||""),car=(state.rentalCars||[]).find(x=>String(x.id)===carId),value=num(data.get("amount")),date=String(data.get("date")||today()),notes=String(data.get("notes")||"").trim();
        const row=rentalProfitTransferRows().find(x=>x.carId===carId);
        if(!car||!row)throw new Error("سيارة التأجير غير موجودة أو لا يوجد رصيد متاح للتحويل.");
        if(value<=0||value>row.available+0.0001||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("المبلغ يتجاوز رصيد التأجير المتاح أو تاريخ التسوية غير صحيح.");
        if(isPeriodLocked(date))throw new Error("تاريخ التسوية داخل فترة مقفلة؛ أعد فتح الفترة بسبب موثّق أولاً.");
        if(String(car.ownerName||"").trim()&&!window.confirm("تأكيد تحويل "+money(value)+" من مستحقات المالك "+car.ownerName+" إلى أرباح المعرض؟ سيتم تخفيض مستحقات المالك بهذا المبلغ."))return;
        state.rentalProfitSettlements=Array.isArray(state.rentalProfitSettlements)?state.rentalProfitSettlements:[];
        state.rentalProfitSettlements.unshift({id:makeId(),carId,carName:car.model||"سيارة تأجير",ownerName:String(car.ownerName||"").trim(),amount:value,date,notes,createdAt:new Date().toISOString()});
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ تسوية أرباح التأجير.");}
        form.reset();render();toast("تم اعتماد التحويل وإضافة المبلغ إلى أرباح المعرض دون إنشاء حركة خزنة مكررة.", "success");return;
      }
      if(form.id==="rental-owner-payout-form"){
        const carId=String(data.get("carId")||""),car=(state.rentalCars||[]).find(x=>String(x.id)===carId),value=num(data.get("amount")),date=String(data.get("date")||today()),method=String(data.get("method")||"cash");
        const row=rentalOwnerBalances().find(x=>x.carId===carId);
        if(!car||!String(car.ownerName||"").trim()||!row)throw new Error("السيارة أو مالكها غير موجود.");
        if(value<=0||value>row.balance+0.0001||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("قيمة الصرف تتجاوز المستحق المتاح أو التاريخ غير صحيح.");
        await insertFinancialTransaction({transaction_date:date,direction:"outflow",category:"manual",payment_method:method,amount:value,car_id:carId,person_name:car.ownerName,description:"صرف مستحق مالك سيارة تأجير — "+car.model+" — "+String(data.get("notes")||"").trim(),reference:null,source_type:"rental_owner_payout",source_id:carId,is_legacy:false});
        form.reset();render();toast("تم تسجيل صرف مستحق المالك وتحديث الخزنة دون تحميله على مصروفات التشغيل.","success");return;
      }
      if(form.id==="rental-car-form"){
        const car={id:makeId(),model:String(data.get("model")||"").trim(),plate:String(data.get("plate")||"").trim(),purchaseDate:String(data.get("purchaseDate")||today()),purchaseCost:num(data.get("purchaseCost")),dailyRate:num(data.get("dailyRate")),monthlyRate:num(data.get("monthlyRate")),ownerName:String(data.get("ownerName")||"").trim(),ownerCommissionMode:String(data.get("ownerCommissionMode")||"none"),ownerCommissionValue:num(data.get("ownerCommissionValue")),notes:String(data.get("notes")||"").trim(),assetSource:"owner_funds_outside_showroom_cash",createdAt:new Date().toISOString()};
        if(!car.model||car.purchaseCost<=0||(car.dailyRate<=0&&car.monthlyRate<=0))throw new Error("راجع بيانات السيارة وقيمة الأصل، وأدخل سعرًا يوميًا أو شهريًا على الأقل.");
        state.rentalCars.unshift(car);
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ أصل السيارة.");}
        form.reset();render();toast("تم تسجيل السيارة كأصل للتأجير دون التأثير على الخزنة أو مخزون البيع.","success");return;
      }
      if(form.id==="rental-contract-form"){
        const carId=String(data.get("carId")||""),car=(state.rentalCars||[]).find(x=>String(x.id)===carId);
        const startDate=String(data.get("startDate")||""),endDate=String(data.get("endDate")||""),rates=rentalRatesFromForm(data,car),dailyRate=rates.dailyRate,monthlyRate=rates.monthlyRate,pricing=rentalPricing(startDate,endDate,dailyRate,monthlyRate),days=pricing.days,deposit=num(data.get("deposit"));
        if(!car)throw new Error("السيارة غير موجودة في سجل التأجير.");
        if(!startDate||!endDate||days<1||(dailyRate<=0&&monthlyRate<=0)||deposit<0)throw new Error("راجع تواريخ العقد وأدخل سعرًا يوميًا أو شهريًا صحيحًا.");
        if(rentalCarHasOverlap(carId,startDate,endDate))throw new Error("السيارة مرتبطة بعقد آخر يتداخل مع المدة المحددة.");
        const contract={id:makeId(),carId,customer:String(data.get("customer")||"").trim(),phone:String(data.get("phone")||"").trim(),startDate,endDate,dailyRate:pricing.dailyRate,monthlyRate,totalDays:days,totalMonths:pricing.months,totalExtraDays:pricing.extraDays,totalAmount:pricing.total,paidAmount:0,ownerCommissionMode:String(data.get("ownerCommissionMode")||"inherit"),ownerCommissionValue:num(data.get("ownerCommissionValue")),deposit,depositCollected:0,depositRefunded:0,depositSettlements:[],notes:String(data.get("notes")||"").trim(),status:"active",createdAt:new Date().toISOString()};
        if(!contract.customer)throw new Error("اكتب اسم المستأجر.");
        state.rentalContracts.unshift(contract);
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ عقد الإيجار.");}
        form.reset();render();toast("تم تسجيل عقد الإيجار. سجّل التحصيل والتأمين عند استلامهما فعليًا.","success");return;
      }
      if(form.id==="rental-expense-form"){
        const carId=String(data.get("carId")||""),car=(state.rentalCars||[]).find(x=>String(x.id)===carId),value=num(data.get("amount")),date=String(data.get("date")||today()),method=String(data.get("method")||"cash");
        if(!car||value<=0||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("اختر سيارة وأدخل مبلغًا وتاريخًا صحيحين.");
        const expense={id:makeId(),carId,category:String(data.get("category")||"أخرى"),description:String(data.get("description")||"").trim(),amount:value,date,method,paymentMethod:method==="cash"?"نقداً":"تحويل بنكي",notes:String(data.get("notes")||"").trim(),createdAt:new Date().toISOString()};
        if(!expense.description)throw new Error("اكتب بيان المصروف.");
        state.rentalExpenses.unshift(expense);
        if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ مصروف التأجير.");}
        try{await insertFinancialTransaction({transaction_date:date,direction:"outflow",category:"manual",payment_method:method,amount:value,car_id:carId,person_name:"",description:"مصروف تأجير — "+car.model+" — "+expense.category+" — "+expense.description,reference:null,source_type:"rental_expense",source_id:expense.id,is_legacy:false});}
        catch(e){state=previous;await saveState(true);throw e;}
        render();toast("تم تسجيل المصروف وربطه بسيارة التأجير، وتحديث دفتر الحركة.","success");return;
      }
      const contract=(state.rentalContracts||[]).find(x=>String(x.id)===String(form.dataset.contractId));
      if(!contract)throw new Error("عقد الإيجار غير موجود.");
      const value=num(data.get("amount")),date=String(data.get("date")||today()),method=String(data.get("method")||"cash");
      if(value<=0||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error("أدخل مبلغًا وتاريخًا صحيحين.");
      let tx=null;
      if(isRentalPayment){
        const remaining=Math.max(0,amount(contract.totalAmount)-amount(contract.paidAmount));
        if(value>remaining+0.0001)throw new Error("قيمة التحصيل تتجاوز المتبقي من الإيجار.");
        contract.paidAmount=amount(contract.paidAmount)+value;
        if(!Array.isArray(contract.payments))contract.payments=[];
        contract.payments.unshift({amount:value,date,method,notes:String(data.get("notes")||"").trim()});
        tx={transaction_date:date,direction:"inflow",category:"manual",payment_method:method,amount:value,car_id:String(contract.carId||""),person_name:contract.customer,description:"تحصيل إيجار سيارة — "+((state.rentalCars||[]).find(x=>String(x.id)===String(contract.carId))||{}).model,reference:null,source_type:"rental_income",source_id:contract.id,is_legacy:false};
      }else if(isDepositCollect){
        const remaining=Math.max(0,amount(contract.deposit)-amount(contract.depositCollected));
        if(value>remaining+0.0001)throw new Error("قيمة التأمين تتجاوز التأمين المتفق عليه.");
        contract.depositCollected=amount(contract.depositCollected)+value;
        tx={transaction_date:date,direction:"inflow",category:"manual",payment_method:method,amount:value,car_id:String(contract.carId||""),person_name:contract.customer,description:"استلام تأمين مسترد لعقد تأجير",reference:null,source_type:"rental_deposit",source_id:contract.id,is_legacy:false};
      }else if(isDepositRefund){
        const balance=Math.max(0,amount(contract.depositCollected)-amount(contract.depositRefunded)-amount(contract.depositRetained));
        if(value>balance+0.0001)throw new Error("المبلغ المرتجع يتجاوز التأمين المستلم غير المسوى.");
        contract.depositRefunded=amount(contract.depositRefunded)+value;
        const retained=Math.max(0,balance-value);
        contract.depositRetained=amount(contract.depositRetained)+retained;
        if(!Array.isArray(contract.depositSettlements))contract.depositSettlements=[];
        contract.depositSettlements.unshift({refunded:value,retained,date,method,notes:String(data.get("notes")||"").trim()});
        tx={transaction_date:date,direction:"outflow",category:"manual",payment_method:method,amount:value,car_id:String(contract.carId||""),person_name:contract.customer,description:"رد تأمين عقد تأجير — "+String(data.get("notes")||"").trim(),reference:null,source_type:"rental_deposit_refund",source_id:contract.id,is_legacy:false};
      }
      if(!tx)throw new Error("نوع الحركة غير معروف.");
      if(!await saveState(true)){state=previous;throw new Error("تعذر حفظ بيانات العقد.");}
      try{await insertFinancialTransaction(tx);}
      catch(ledgerError){state=previous;await saveState(true);throw ledgerError;}
      render();
      toast(isRentalPayment?"تم تسجيل تحصيل الإيجار.":(isDepositCollect?"تم تسجيل استلام التأمين كالتزام وليس إيرادًا.":"تم تسجيل رد التأمين وتسوية المبلغ المحتجز إن وجد."),"success");
    }catch(error){toast("تعذر حفظ العملية: "+(error.message||"خطأ غير معروف"),"error");}
    finally{if(button)button.disabled=false;}
  });
  $("mainContent").addEventListener("input",(event)=>{
    const form=event.target.closest("#anActualExpenseForm");
    if(!form||event.target.name!=="description")return;
    const description=String(event.target.value||"").trim().toLowerCase();
    const category=form.elements.category;
    if(!category||category.dataset.manualSelection==="true")return;
    const rules=[
      ["رسوم حكومية",/توكيل|مرور|ترخيص|مخالفات|معاينة|إيبان|ابيان|رسوم|شهر عقاري|نيابة|ضريبة/],
      ["صيانة",/صيانة|ميكانيك|زيت|كاوتش|بطارية|قطع غيار|سمكرة|دهان|كهرباء سيارة|غسيل سيارة/],
      ["تسويق وإعلانات",/إعلان|اعلان|فيس ?بوك|تمويل إعلان|تسويق|دعاية/],
      ["انتقالات",/أوبر|اوبر|بنزين|سولار|مواصلات|انتقالات|تاكسي|كريم/],
      ["كهرباء ومرافق",/كهرباء|مياه|غاز|إنترنت|انترنت|تليفون|فاتورة/],
      ["رواتب وأجور",/راتب|رواتب|أجر|اجور|يومية عامل|مرتب/],
      ["إيجار",/إيجار|ايجار|إيجار مقر|إيجار معرض/],
      ["مستلزمات",/مستلزمات|منظفات|قهوة|شاي|مياه شرب|أدوات مكتبية|ورق|حبر/]
    ];
    const match=rules.find(rule=>rule[1].test(description));
    category.value=description.length>=3?(match?match[0]:"أخرى"):"";
  });
  $("mainContent").addEventListener("change",(event)=>{
    if(event.target.id==="trafficInvoiceArchiveYear"){trafficInvoiceArchiveYear=String(event.target.value||"");trafficInvoiceArchiveDay="";render();return;}
    if(event.target.id==="trafficInvoiceArchiveMonth"){trafficInvoiceArchiveMonth=String(event.target.value||"");trafficInvoiceArchiveDay="";render();return;}
    if(event.target.id==="trafficInvoiceArchiveDay"){trafficInvoiceArchiveDay=String(event.target.value||"");render();return;}
    if(event.target.id==="expenseFilterYear"){const value=String(event.target.value||"");const month=selectedExpenseLedgerMonth().slice(5,7);expenseLedgerMonth=value+"-"+month;expenseLedgerDay="";render();return;}
    if(event.target.id==="expenseFilterMonth"){const value=String(event.target.value||"");const year=selectedExpenseLedgerMonth().slice(0,4);expenseLedgerMonth=year+"-"+value;expenseLedgerDay="";render();return;}
    if(event.target.id==="expenseFilterDay"){const day=String(event.target.value||"");expenseLedgerDay=day?selectedExpenseLedgerMonth()+"-"+day:"";render();return;}
    if(event.target.matches("#expenseLedgerMonth")){const value=String(event.target.value||"");if(/^\d{4}-\d{2}$/.test(value)){expenseLedgerMonth=value;expenseFilters={from:"",to:"",category:"",employee:""};render();}return;}
    if(event.target.matches("#anActualExpenseForm select[name=category]"))event.target.dataset.manualSelection=event.target.value?"true":"false";
  });
  $("mainContent").addEventListener("submit",async(event)=>{
    if(role!=="expense_reviewer")return;
    const form=event.target;
    const isApprovedExpenseEdit=form.classList.contains("an-approved-expense-edit-form");
    const isActualExpenseEdit=form.classList.contains("an-actual-expense-edit-form");
    if(form.id!=="expenseCustodyForm"&&form.id!=="anActualExpenseForm"&&form.id!=="employeeAdvanceForm"&&form.id!=="anReimbursableExpenseForm"&&form.id!=="anReimbursableReturnForm"&&!isApprovedExpenseEdit&&!isActualExpenseEdit)return;
    event.preventDefault();
    const button=form.querySelector("button[type=submit]");if(button)button.disabled=true;
    try{
      if(isActualExpenseEdit){
        const q=await db.rpc("expense_reviewer_update_actual_expense",{
          p_expense_id:form.dataset.expenseId,
          p_category:form.elements.category.value,
          p_description:form.elements.description.value.trim(),
          p_amount:num(form.elements.amount.value),
          p_date:form.elements.date.value||today(),
          p_car_id:form.elements.car_id.value||null,
          p_payment_method:form.elements.payment_method.value.trim(),
          p_recipient:form.elements.recipient.value.trim(),
          p_notes:form.elements.notes.value.trim()
        });
        if(q.error)throw q.error;
        toast("تم تعديل المصروف وتحديث فرق المبلغ في العهدة.","success");
        await Promise.all([loadRequests(),loadExpenseWorkspace()]);render();return;
      }else if(isApprovedExpenseEdit){
        const q=await db.rpc("expense_reviewer_update_approved_expense",{
          p_expense_id:form.dataset.expenseId,
          p_description:form.elements.description.value.trim(),
          p_amount:num(form.elements.amount.value),
          p_date:form.elements.date.value||today(),
          p_car_id:form.elements.car_id.value||null,
          p_payment_method:form.elements.payment_method.value.trim(),
          p_recipient:form.elements.recipient.value.trim(),
          p_notes:form.elements.notes.value.trim()
        });
        if(q.error)throw q.error;
        toast("تم تعديل المصروف المعتمد وتسوية فرق المبلغ في العهدة.","success");
        await Promise.all([loadRequests(),loadExpenseWorkspace()]);render();return;
      }else if(form.id==="expenseCustodyForm"){
        const q=await db.rpc("expense_reviewer_add_custody_funds",{p_amount:num(form.elements.amount.value),p_description:form.elements.description.value.trim(),p_date:form.elements.date.value||today()});
        if(q.error)throw q.error;
        toast("تمت إضافة مبلغ العهدة بنجاح.","success");
      }else if(form.id==="employeeAdvanceForm"){
        const q=await db.rpc("expense_reviewer_add_employee_advance",{p_employee_name:form.elements.employee_name.value.trim(),p_amount:num(form.elements.amount.value),p_date:form.elements.date.value||today(),p_reason:form.elements.reason.value.trim()});
        if(q.error)throw q.error;
        toast("تم تسجيل السلفة في السجل المستقل بنجاح.","success");
        await Promise.all([loadEmployeeAdvances(),loadExpenseWorkspace()]);render();return;
      }else if(form.id==="anReimbursableExpenseForm"){
        const q=await db.rpc("expense_reviewer_add_reimbursable_expense",{p_party_name:form.elements.party_name.value.trim(),p_description:form.elements.description.value.trim(),p_amount:num(form.elements.amount.value),p_date:form.elements.date.value||today()});
        if(q.error)throw q.error;
        toast("تم تسجيل المبلغ القابل للاسترداد وخصمه من عهدة AN فقط.","success");
        await loadExpenseWorkspace();render();return;
      }else if(form.id==="anReimbursableReturnForm"){
        const q=await db.rpc("expense_reviewer_return_reimbursable_amount",{p_reimbursement_id:form.dataset.reimbursementId,p_amount:num(form.elements.amount.value),p_date:form.elements.date.value||today(),p_notes:form.elements.notes.value.trim()});
        if(q.error)throw q.error;
        toast("تم تسجيل الاسترداد وإرجاع المبلغ إلى عهدة AN.","success");
        await loadExpenseWorkspace();render();return;
      }else{
        const category=form.elements.category.value;
        const carId=form.elements.car_id.value||null;
        if(category==="صيانة"&&!carId)throw new Error("اختر السيارة المرتبطة بمصروف الصيانة.");
        const q=await db.rpc("expense_reviewer_record_actual_expense",{p_category:category,p_description:form.elements.description.value.trim(),p_amount:num(form.elements.amount.value),p_date:form.elements.date.value||today(),p_car_id:carId,p_payment_method:form.elements.payment_method.value,p_recipient:form.elements.recipient.value.trim(),p_notes:form.elements.notes.value.trim()});
        if(q.error)throw q.error;
        toast("تم تسجيل المصروف وخصمه من العهدة وإضافته لحسابات المعرض.","success");
      }
      await Promise.all([loadRequests(),loadExpenseWorkspace()]);render();
    }catch(error){toast("تعذر حفظ العملية: "+(error.message||"خطأ غير معروف"),"error");}
    finally{if(button)button.disabled=false;}
  });
  $("mainContent").addEventListener("submit",async(event)=>{
    const form=event.target;
    if(form.id!=="adminCustodyForm"||role!=="admin")return;
    event.preventDefault();
    const button=form.querySelector('button[type="submit"]');
    if(button)button.disabled=true;
    try{
      const result=await db.rpc("admin_adjust_expense_custody",{
        p_operation:form.elements.operation.value,
        p_amount:num(form.elements.amount.value),
        p_description:form.elements.description.value.trim(),
        p_date:form.elements.date.value||today()
      });
      if(result.error)throw result.error;
      await Promise.all([loadAdminCustodyWorkspace(),loadFinancialOperations()]);
      render();
      toast(form.elements.operation.value==="funding"?"تمت زيادة عهدة AN وتحديث رصيد الخزينة.":"تم استرداد المبلغ إلى الخزنة وتحديث السيولة.","success");
    }catch(error){toast("تعذر حفظ حركة العهدة: "+(error.message||"خطأ غير معروف"),"error");}
    finally{if(button)button.disabled=false;}
  });
  $("notificationsPanel").addEventListener("click",async(event)=>{
    const read=event.target.closest("[data-notification-read]");
    if(read)await markNotificationRead(read.dataset.notificationRead);
    if(event.target.closest("[data-notification-enable]"))await enablePhonePush();
    if(event.target.closest("[data-notification-close]")){notificationPanelOpen=false;renderNotificationPanel();}
  });
  window.addEventListener("error",(event)=>{
    if(role!=="admin"||!session)return;
    const now=Date.now();if(now-lastSystemErrorReport<60000)return;lastSystemErrorReport=now;
    const message=String(event.message||"حدث خطأ JavaScript").replace(/https?:\/\/\S+/g,"[رابط مخفي]").slice(0,350);
    reportSystemIssue("error","خطأ في الموقع",message,"browser-error:"+message);
  });
  window.addEventListener("unhandledrejection",(event)=>{
    if(role!=="admin"||!session)return;
    const now=Date.now();if(now-lastSystemErrorReport<60000)return;lastSystemErrorReport=now;
    const reason=event.reason;
    const message=String(reason&&reason.message||reason||"عملية غير مكتملة").replace(/https?:\/\/\S+/g,"[رابط مخفي]").slice(0,350);
    reportSystemIssue("error","تعذر إكمال عملية في الموقع",message,"promise-error:"+message);
  });

  document.querySelectorAll(".language-select").forEach(select=>select.addEventListener("change",()=>setLanguage(select.value)));
  $("employeeLogoutBtn").addEventListener("click",logout);
  $("employeeShell").addEventListener("click",async(event)=>{
    const taskButton=event.target.closest('[data-employee-task]');if(taskButton){try{await setEmployeeTaskStatus(taskButton.dataset.employeeTask,taskButton.dataset.status);}catch(error){toast(error.message||'تعذر تحديث المهمة.','error');}return;}
    const btn=event.target.closest("[data-action]");
    if(!btn)return;
    const action=btn.dataset.action;
    if(action==="employee-clock-in"||action==="employee-clock-out"){
      btn.disabled=true;
      try{await employeeNetworkClock(action==="employee-clock-in"?"in":"out");}
      catch(error){toast(error.message||"تعذر تسجيل الحضور.","error");}
      finally{btn.disabled=false;}
    }
  });
  $("editorFields").addEventListener("change",event=>{
    if(event.target.name==="category"||event.target.name==="status"||event.target.name==="car_id")updateConditionalEditorFields();
    if(["installmentCount","installmentDurationMonths","installmentFrequency"].includes(event.target.name)){
      const fields=$("editorFields");const status=(fields.querySelector('[name="status"]')||{}).value||"";const months=Number((fields.querySelector('[name="installmentDurationMonths"]')||{}).value||0);const frequency=(fields.querySelector('[name="installmentFrequency"]')||{}).value||"شهري";const interval=frequency==="ربع سنوي"?3:(frequency==="نصف سنوي"?6:1);const count=["متبقي","تقسيط"].includes(status)?Math.max(0,Math.min(120,Math.ceil(months/interval))):0;
      const host=fields.querySelector(".installment-field-wrap:not([hidden]) .installment-editor");
      if(host){
        const previous=Array.from(host.querySelectorAll("[data-installment-amount]")).map(input=>({amount:input.value,dueDate:(host.querySelector('[data-installment-date="'+input.dataset.installmentAmount+'"]')||{}).value||""}));
        host.innerHTML=Array.from({length:count},(_,index)=>'<div class="installment-row"><strong>الدفعة '+(index+1)+'</strong><label>المبلغ (ج.م)<input type="number" data-installment-amount="'+index+'" min="0.01" step="0.01" dir="ltr" placeholder="مبلغ الدفعة '+(index+1)+'" value="'+esc(previous[index]&&previous[index].amount||"")+'" required></label><label>تاريخ الاستحقاق<input type="date" data-installment-date="'+index+'" value="'+esc(previous[index]&&previous[index].dueDate||"")+'" required></label></div>').join('')+'<p class="panel-note">حدد مبلغ وتاريخ استحقاق لكل دفعة. سيظهر تنبيه تلقائي عند التأخر عن الموعد.</p>';
      }
    }
    if(["salePrice","saleInitialPayment","status"].includes(event.target.name))updateCarSalePreview();
  });
  $("editorFields").addEventListener("click",event=>{
    const add=event.target.closest("[data-add-partner-row]");
    if(add){
      const list=$("editorFields").querySelector(".partner-allocation-list");
      if(!list)return;
      const index=list.querySelectorAll("[data-partner-row]").length+1;
      const row=document.createElement("div");
      row.className="partner-allocation-row";
      row.setAttribute("data-partner-row","");
      row.innerHTML='<div class="partner-row-title">الشريك '+index+'</div><label>اسم الشريك<input type="text" data-partner-field="partner" maxlength="100" placeholder="اكتب اسم الشريك"></label><label>مبلغ المساهمة (ج.م)<input type="number" data-partner-field="contribution" min="0" step="0.01" dir="ltr" placeholder="مثال: 50000"></label><label>نسبة العائد %<input type="number" data-partner-field="sharePercent" min="0" max="100" step="0.01" dir="ltr" placeholder="مثال: 30"></label><button type="button" class="btn btn-danger btn-small" data-remove-partner-row>حذف الشريك</button>';
      list.appendChild(row);
      row.querySelector('[data-partner-field="partner"]').focus();
      return;
    }
    const remove=event.target.closest("[data-remove-partner-row]");
    if(remove){
      const list=$("editorFields").querySelector(".partner-allocation-list");
      const row=remove.closest("[data-partner-row]");
      if(row)row.remove();
      if(list)Array.from(list.querySelectorAll("[data-partner-row]")).forEach((item,index)=>{
        const title=item.querySelector(".partner-row-title");if(title)title.textContent="الشريك "+(index+1);
      });
    }
  });
  $("editorFields").addEventListener("input",event=>{if(["salePrice","saleInitialPayment","status"].includes(event.target.name))updateCarSalePreview();if(["purchasePrice","purchaseInitialPayment"].includes(event.target.name))updateCarPurchasePreview();});
  $("editorForm").addEventListener("submit",submitEditor);
  $("closeEditorBtn").addEventListener("click",()=>$("editorDialog").close());
  $("cancelEditorBtn").addEventListener("click",()=>$("editorDialog").close());
  $("exportBtn").addEventListener("click",exportCsv);
  function runGlobalSearch(){
    const input=$("globalSearch"),host=$("mainContent");
    if(!input||!host)return;
    const query=String(input.value||"").trim();
    const previous=host.querySelector(".global-search-panel");
    if(previous)previous.remove();
    if(!query){
      toast("اكتب كلمة البحث أولاً.","");
      input.focus();
      return;
    }
    try{
      const markup=renderGlobalSearchResults(query);
      host.insertAdjacentHTML("beforeend",markup);
      const panel=host.querySelector(".global-search-panel");
      if(panel)panel.scrollIntoView({behavior:"smooth",block:"start"});
      else toast("تعذر عرض نتائج البحث. حاول تحديث الصفحة.","error");
    }catch(error){
      console.error("global search failed",error);
      toast("تعذر تنفيذ البحث: "+(error&&error.message?error.message:"خطأ غير معروف"),"error");
    }
  }
  $("globalSearch").addEventListener("input",runGlobalSearch);
  $("globalSearch").addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();runGlobalSearch();$("globalSearch").blur();}});
  $("globalSearchBtn").addEventListener("click",event=>{event.preventDefault();runGlobalSearch();});
  $("mainNav").addEventListener("click",(event)=>{
    const groupToggle=event.target.closest(".nav-group-title");
    if(groupToggle){
      const group=groupToggle.closest(".nav-group");
      if(!group)return;
      const wasOpen=group.classList.contains("is-open");
      $("mainNav").querySelectorAll(".nav-group.is-open").forEach(item=>{
        item.classList.remove("is-open");
        const heading=item.querySelector(".nav-group-title");
        if(heading)heading.setAttribute("aria-expanded","false");
      });
      if(!wasOpen){
        group.classList.add("is-open");
        groupToggle.setAttribute("aria-expanded","true");
      }
      return;
    }
    const btn=event.target.closest("[data-view]");
    if(!btn)return;
    currentView=btn.dataset.view;
    $("globalSearch").value="";
    render();
  });
  const sidebar=$("mainNav").closest(".sidebar"),appShell=$("appShell"),sidebarToggle=$("sidebarToggle"),sidebarSearch=$("sidebarSearch");
  const mainNav=$("mainNav"),navFrame=$("sidebarNavFrame"),scrollTrack=$("sidebarScrollTrack"),scrollThumb=$("sidebarScrollThumb");
  let sidebarScrollDrag=null;
  const updateSidebarScrollbar=()=>{
    if(!navFrame||!scrollTrack||!scrollThumb)return;
    const trackHeight=scrollTrack.clientHeight,viewHeight=mainNav.clientHeight,totalHeight=mainNav.scrollHeight;
    if(!trackHeight||!viewHeight)return;
    scrollTrack.hidden=false;
    const maxScroll=Math.max(0,totalHeight-viewHeight);
    const thumbHeight=maxScroll>1?Math.max(30,Math.min(trackHeight,trackHeight*viewHeight/totalHeight)):trackHeight;
    const maxThumbTop=Math.max(0,trackHeight-thumbHeight);
    const top=maxScroll>1?maxThumbTop*mainNav.scrollTop/maxScroll:0;
    scrollThumb.style.height=thumbHeight+"px";
    scrollThumb.style.transform="translateY("+top+"px)";
    scrollTrack.setAttribute("aria-valuenow",String(maxScroll>1?Math.round(100*(mainNav.scrollTop/maxScroll)):0));
  };
  const scrollFromTrackPointer=event=>{
    const rect=scrollTrack.getBoundingClientRect(),trackHeight=scrollTrack.clientHeight;
    const thumbHeight=scrollThumb.offsetHeight,maxThumbTop=Math.max(0,trackHeight-thumbHeight);
    const localY=Math.max(0,Math.min(trackHeight,event.clientY-rect.top));
    const thumbTop=Math.max(0,Math.min(maxThumbTop,localY-(sidebarScrollDrag?sidebarScrollDrag.offset:thumbHeight/2)));
    const maxScroll=Math.max(0,mainNav.scrollHeight-mainNav.clientHeight);
    mainNav.scrollTop=maxThumbTop?maxScroll*thumbTop/maxThumbTop:0;
    updateSidebarScrollbar();
  };
  scrollTrack.addEventListener("pointerdown",event=>{
    if(scrollTrack.hidden)return;
    const onThumb=event.target===scrollThumb;
    const thumbRect=scrollThumb.getBoundingClientRect();
    sidebarScrollDrag={pointerId:event.pointerId,offset:onThumb?event.clientY-thumbRect.top:scrollThumb.offsetHeight/2};
    scrollTrack.setPointerCapture(event.pointerId);
    if(!onThumb)scrollFromTrackPointer(event);
    event.preventDefault();
  });
  scrollTrack.addEventListener("pointermove",event=>{if(sidebarScrollDrag&&sidebarScrollDrag.pointerId===event.pointerId)scrollFromTrackPointer(event);});
  const endSidebarScrollDrag=event=>{if(sidebarScrollDrag&&sidebarScrollDrag.pointerId===event.pointerId)sidebarScrollDrag=null;};
  scrollTrack.addEventListener("pointerup",endSidebarScrollDrag);
  scrollTrack.addEventListener("pointercancel",endSidebarScrollDrag);
  scrollTrack.addEventListener("keydown",event=>{
    const step=Math.max(48,mainNav.clientHeight*.7);
    if(event.key==="ArrowUp")mainNav.scrollTop-=48;
    else if(event.key==="ArrowDown")mainNav.scrollTop+=48;
    else if(event.key==="PageUp")mainNav.scrollTop-=step;
    else if(event.key==="PageDown")mainNav.scrollTop+=step;
    else if(event.key==="Home")mainNav.scrollTop=0;
    else if(event.key==="End")mainNav.scrollTop=mainNav.scrollHeight;
    else return;
    event.preventDefault();updateSidebarScrollbar();
  });
  mainNav.addEventListener("scroll",updateSidebarScrollbar,{passive:true});
  window.addEventListener("resize",updateSidebarScrollbar);
  if(typeof ResizeObserver!=="undefined"){const navResizeObserver=new ResizeObserver(updateSidebarScrollbar);navResizeObserver.observe(navFrame);navResizeObserver.observe(mainNav);}
  if(typeof MutationObserver!=="undefined"){const navMutationObserver=new MutationObserver(()=>requestAnimationFrame(updateSidebarScrollbar));navMutationObserver.observe(mainNav,{subtree:true,childList:true,attributes:true,attributeFilter:["class","hidden"]});}
  const applySidebarState=()=>{
    let savedCollapsed=false;try{savedCollapsed=localStorage.getItem("isMotorsNavCollapsed")==="1";}catch(_){}
    const collapsed=window.matchMedia("(min-width: 921px)").matches&&savedCollapsed;
    appShell.classList.toggle("nav-collapsed",collapsed);
    sidebarToggle.setAttribute("aria-expanded",String(!collapsed));
    sidebarToggle.setAttribute("aria-label",collapsed?"فتح القائمة":"طي القائمة");
    sidebarToggle.title=collapsed?"فتح القائمة":"طي القائمة";
  };
  const filterSidebar=()=>{
    const term=String(sidebarSearch.value||"").trim().toLocaleLowerCase("ar");
    const homeItem=sidebar.querySelector(".nav-home-item");
    if(homeItem)homeItem.classList.toggle("nav-search-hidden",Boolean(term)&&!homeItem.textContent.toLocaleLowerCase("ar").includes(term));
    if(!term){
      sidebar.querySelectorAll(".nav-group").forEach(group=>{
        const containsCurrent=Array.from(group.querySelectorAll(".nav-btn[data-view]")).some(btn=>btn.dataset.view===currentView);
        group.classList.toggle("is-open",containsCurrent);
        const heading=group.querySelector(".nav-group-title");
        if(heading)heading.setAttribute("aria-expanded",String(containsCurrent));
      });
    }
    sidebar.querySelectorAll(".nav-group").forEach(group=>{
      if(term && !group.classList.contains("is-open")){
        group.classList.add("is-open");
        const heading=group.querySelector(".nav-group-title");
        if(heading)heading.setAttribute("aria-expanded","true");
      }
      let visible=0;
      group.querySelectorAll(".nav-btn[data-view]").forEach(btn=>{
        const match=!term||btn.textContent.toLocaleLowerCase("ar").includes(term);
        btn.classList.toggle("nav-search-hidden",!match);
        if(match&&!btn.hidden)visible++;
      });
      group.classList.toggle("nav-search-empty",visible===0);
    });
  };
  applySidebarState();
  sidebarToggle.addEventListener("click",()=>{
    if(window.matchMedia("(max-width: 920px)").matches){
      const open=sidebar.classList.toggle("mobile-nav-open");
      sidebarToggle.setAttribute("aria-expanded",String(open));
      sidebarToggle.setAttribute("aria-label",open?"إغلاق القائمة":"فتح القائمة");
    }else{
      const collapsed=!appShell.classList.contains("nav-collapsed");
      try{localStorage.setItem("isMotorsNavCollapsed",collapsed?"1":"0");}catch(_){}
      applySidebarState();
    }
  });
  sidebarSearch.addEventListener("input",filterSidebar);
  window.addEventListener("resize",applySidebarState);
  $("mainNav").addEventListener("click",event=>{
    if(event.target.closest("[data-view]")&&window.matchMedia("(max-width: 920px)").matches){
      sidebar.classList.remove("mobile-nav-open");
      sidebarToggle.setAttribute("aria-expanded","false");
    }
  });
  filterSidebar();
  requestAnimationFrame(updateSidebarScrollbar);
  $("mainContent").addEventListener("input",event=>{if(event.target&&event.target.closest("#fcForm")){if(event.target.name==="dueDate")event.target.dataset.touched="1";updateFcForm();}});
  $("mainContent").addEventListener("change",event=>{if(event.target&&event.target.closest("#fcForm")){if(["source","commissionMode","cycle"].includes(event.target.name))updateFcForm();if(["disbursedDate","cycle","days"].includes(event.target.name)){const f=$("fcForm").elements;f.dueDate.dataset.touched="";f.dueDate.value=fcDue(f.disbursedDate.value||today(),f.cycle.value,num(f.days.value));}}});
  $("mainContent").addEventListener("submit",async event=>{if(event.target&&event.target.id==="fcForm"){event.preventDefault();const b=event.target.querySelector('button[type="submit"]');if(b)b.disabled=true;try{await saveFcForm(event.target);}catch(e){const box=$("fcError");if(box)box.textContent=e.message||"تعذر حفظ العملية.";}finally{if(b)b.disabled=false;}}if(event.target&&event.target.id==="fcCollectForm"){event.preventDefault();const form=event.target,b=form.querySelector('button[type="submit"]');if(b)b.disabled=true;try{await fcCollect(form);}catch(e){const box=$("fcCollectError");if(box)box.textContent=e.message||"تعذر تسجيل التحصيل.";}finally{if(b)b.disabled=false;}}});
  $("mainContent").addEventListener("change",async(event)=>{
    if(event.target&&event.target.id==="hrPayrollMonth"){
      hrSelectedMonth=event.target.value||cairoMonthKey();
      try{await loadHrData();render();}catch(error){toast(error.message||"تعذر تحميل الشهر المحدد.","error");}
    }
  });
  $("mainContent").addEventListener("submit",async(event)=>{
    if(event.target && event.target.id==="hrProfileForm"){
      event.preventDefault();const submit=event.target.querySelector("button[type=submit]");if(submit)submit.disabled=true;
      try{await saveHrProfile(event.target);}catch(error){toast(error.message||"تعذر حفظ ملف الموظف.","error");}finally{if(submit)submit.disabled=false;}
    }
    if(event.target && event.target.id==="hrDocumentForm"){event.preventDefault();try{await hrUploadDocument(event.target);event.target.reset();}catch(e){toast(e.message||'تعذر رفع المستند.','error');}}
    if(event.target && event.target.id==="hrPayrollEntryForm"){event.preventDefault();try{await hrSavePayrollEntry(event.target);event.target.reset();}catch(e){toast(e.message||'تعذر حفظ بند الراتب.','error');}}
    if(event.target && event.target.id==="hrTaskForm"){event.preventDefault();try{await hrSaveTask(event.target);event.target.reset();}catch(e){toast(e.message||'تعذر إسناد المهمة.','error');}}
    if(event.target && event.target.id==="hrReviewForm"){event.preventDefault();try{await hrSaveReview(event.target);event.target.reset();}catch(e){toast(e.message||'تعذر حفظ التقييم.','error');}}
    if(event.target && event.target.id==="hrCreateEmployeeForm"){
      event.preventDefault();const form=event.target,submit=form.querySelector("button[type=submit]");if(submit)submit.disabled=true;
      try{await createHrEmployee(form);form.reset();}catch(error){toast(error.message||"تعذر إنشاء حساب الموظف.","error");}finally{if(submit)submit.disabled=false;}
    }
    if(event.target && event.target.id==="advanceRequestForm"){
      event.preventDefault();const form=event.target,submit=form.querySelector("button[type=submit]");if(submit)submit.disabled=true;
      try{
        const amount=Number(form.elements.amount.value);
        const month=form.elements.period_month.value;
        const reason=form.elements.reason.value.trim();
        if(!Number.isFinite(amount)||amount<=0||amount>1000000)throw new Error("أدخل مبلغ سلفة صحيحًا.");
        if(!/^\d{4}-\d{2}$/.test(month))throw new Error("اختر شهر السلفة.");
        if(reason.length<3)throw new Error("اكتب سبب طلب السلفة.");
        const result=await db.from("hr_advance_requests").insert({user_id:session.user.id,amount,period_month:month+"-01",reason,status:"pending"});
        if(result.error)throw result.error;
        form.reset();form.elements.period_month.value=cairoMonthKey();
        $("advanceRequestFeedback").textContent="تم إرسال طلب السلفة إلى مدير الموارد البشرية للمراجعة.";
        await loadEmployeePortalHrData();renderEmployeeHrPortal();
      }catch(error){$("advanceRequestFeedback").textContent=error.message||"تعذر إرسال الطلب.";}finally{if(submit)submit.disabled=false;}
    }
    if(event.target && event.target.id==="leaveRequestForm"){
      event.preventDefault();const form=event.target,submit=form.querySelector("button[type=submit]");if(submit)submit.disabled=true;
      try{
        const payload={user_id:session.user.id,leave_type:form.elements.leave_type.value,start_date:form.elements.start_date.value,end_date:form.elements.end_date.value,reason:form.elements.reason.value.trim(),status:"pending"};
        if(!payload.start_date||!payload.end_date||payload.end_date<payload.start_date)throw new Error("تحقق من تاريخ بداية ونهاية الإجازة.");
        const result=await db.from("hr_leave_requests").insert(payload);if(result.error)throw result.error;
        form.reset();$("leaveRequestFeedback").textContent="تم إرسال طلب الإجازة إلى الموارد البشرية للمراجعة.";
      }catch(error){$("leaveRequestFeedback").textContent=error.message||"تعذر إرسال الطلب.";}finally{if(submit)submit.disabled=false;}
    }
    if(event.target && event.target.id==="employeeCustomerForm"){
      event.preventDefault();
      const submit=event.target.querySelector("button[type=submit]");
      if(submit)submit.disabled=true;
      try{await saveEmployeeCustomer(event.target);}catch(error){toast(error.message||"تعذر حفظ ملف العميل.","error");}
      finally{if(submit)submit.disabled=false;}
    }
  });
  $("mainContent").addEventListener("change",(event)=>{
    if(event.target.id==="cashbookYear") { cashbookYear=event.target.value;if(cashbookYear==="ALL")cashbookMonth="ALL";cashbookDay="";render(); }
    if(event.target.id==="cashbookMonth") { cashbookMonth=event.target.value;cashbookDay="";render(); }
    if(event.target.id==="cashbookDay") { const day=event.target.value||""; cashbookDay=day&&cashbookYear!=="ALL"&&cashbookMonth!=="ALL"?(cashbookYear+"-"+cashbookMonth+"-"+day):""; render(); }
    if(event.target.id==="reportYear") { reportYear=event.target.value; if(reportYear==="ALL") reportMonth="ALL"; render(); }
    if(event.target.id==="reportMonth" && reportYear!=="ALL") { reportMonth=event.target.value; render(); }
    if(event.target.id==="closeMonthSelect") { closeMonth=Number(event.target.value); render(); }
    if(event.target.id==="closeYearSelect") { closeYear=String(event.target.value); render(); }
    if(event.target.id==="closeAnnualYearSelect") { closeAnnualYear=String(event.target.value); render(); }
  });
  $("mainContent").addEventListener("click",async(event)=>{
    const btn=event.target.closest("[data-action]");
    if(!btn)return;
    const action=btn.dataset.action;
    if(role==="admin"&&action==="traffic-invoice-collect"){trafficInvoiceOpenId=String(btn.dataset.id||"")+":collect";render();return;}
    if(role==="admin"&&action==="traffic-invoice-cost"){trafficInvoiceOpenId=String(btn.dataset.id||"")+":cost";render();return;}
    if(role==="admin"&&action==="traffic-invoice-close"){trafficInvoiceOpenId="";render();return;}
    if(role==="admin"&&action==="traffic-invoice-reverse-payment"){try{await reverseTrafficInvoicePayment(btn.dataset.id,btn.dataset.kind,btn.dataset.paymentId);}catch(error){toast("تعذر عكس الحركة: "+(error.message||"خطأ غير معروف"),"error");}return;}
    if(role==="admin"&&action==="approve-custody-month-close"){
      const month=String(btn.dataset.month||"");
      if(!/^\d{4}-\d{2}$/.test(month))return;
      if(!confirm("اعتماد وإغلاق عهدة شهر "+month+"؟ بعد الاعتماد لن يمكن تعديل حركات هذا الشهر إلا بعد إعادة فتحه بمبرر."))return;
      btn.disabled=true;
      try{
        const result=await db.rpc("admin_approve_expense_custody_month_close",{p_month:month+"-01"});
        if(result.error)throw result.error;
        await Promise.all([loadAdminCustodyMonthlyClosures(),loadAdminCustodyWorkspace()]);
        render();toast("تم اعتماد وإغلاق عهدة شهر "+month+".","success");
      }catch(error){toast("تعذر اعتماد التقفيل: "+(error.message||"خطأ غير معروف"),"error");}
      finally{btn.disabled=false;}
      return;
    }
    if(role==="admin"&&action==="reopen-custody-month-close"){
      const month=String(btn.dataset.month||"");
      if(!/^\d{4}-\d{2}$/.test(month))return;
      const reason=prompt("اكتب مبرر إعادة فتح عهدة شهر "+month+" (8 أحرف على الأقل):");
      if(reason===null)return;
      if(reason.trim().length<8){toast("اكتب مبررًا واضحًا لا يقل عن 8 أحرف.","error");return;}
      if(!confirm("سيُعاد فتح الشهر للتعديل، وسيتم تسجيل اسمك ووقت العملية والمبرر في سجل المراجعة. هل تريد المتابعة؟"))return;
      btn.disabled=true;
      try{
        const result=await db.rpc("admin_reopen_expense_custody_month",{p_month:month+"-01",p_reason:reason.trim()});
        if(result.error)throw result.error;
        await loadAdminCustodyMonthlyClosures();render();toast("تمت إعادة فتح الشهر مع حفظ المبرر في سجل المراجعة.","success");
      }catch(error){toast("تعذر إعادة فتح الشهر: "+(error.message||"خطأ غير معروف"),"error");}
      finally{btn.disabled=false;}
      return;
    }
    if(role==="employee_manager"){
      try{
        if(action==="refresh-hr"){await loadHrData();render();toast("تم تحديث بيانات الموارد البشرية.","success");return;}
        if(action==='hr-doc-open'){const d=hrDocuments.find(x=>String(x.id)===String(btn.dataset.id));if(d){const u=await db.storage.from('hr-employee-documents').createSignedUrl(d.file_path,120);if(u.error)throw u.error;window.open(u.data.signedUrl,'_blank','noopener');}return;}
        if(action==='hr-doc-delete'){const d=hrDocuments.find(x=>String(x.id)===String(btn.dataset.id));if(!d||!confirm('هل أنت متأكد من حذف المستند؟'))return;const q=await db.from('hr_employee_documents').delete().eq('id',d.id);if(q.error)throw q.error;await db.storage.from('hr-employee-documents').remove([d.file_path]);await loadHrData();render();return;}
        if(action==='hr-task-status'){const q=await db.from('hr_tasks').update({status:btn.dataset.status,updated_at:new Date().toISOString(),completed_at:btn.dataset.status==='completed'?new Date().toISOString():null}).eq('id',btn.dataset.id);if(q.error)throw q.error;await hrAudit('تحديث حالة مهمة','hr_tasks',btn.dataset.id,{status:btn.dataset.status});await loadHrData();render();return;}
        if(action==='hr-export-excel'){hrExportExcel();return;}
        if(action==='hr-export-pdf'){hrExportPdf();return;}
        if(action==="close-employee-month"){await closeHrEmployeeMonth(btn.dataset.userId);return;}
        if(action==="review-hr-leave"){await reviewHrLeave(btn.dataset.id,btn.dataset.status);return;}
        if(action==="review-advance-request"){await reviewHrAdvanceRequest(btn.dataset.id,btn.dataset.status);return;}
        if(action==="edit-hr-profile"){const p=hrProfiles.find(x=>String(x.user_id)===String(btn.dataset.id));const form=$("hrProfileForm");if(p&&form){Object.entries(p).forEach(([k,v])=>{if(form.elements[k])form.elements[k].value=v==null?"":v;});const salary=hrSalarySettings.find(x=>String(x.user_id||"")===String(p.user_id))||hrSalarySettings.find(x=>String(x.employee_name).trim()===String(p.full_name).trim());if(form.elements.monthly_salary)form.elements.monthly_salary.value=salary?salary.monthly_salary:"";form.scrollIntoView({behavior:"smooth",block:"center"});}return;}
        if(action==="clock-in"||action==="clock-out"){await employeeClock(action==="clock-in"?"in":"out");return;}
        if(action==="refresh-attendance"){await loadEmployeeAttendance();render();return;}
        if(action==="refresh-employee-customers"){await loadEmployeeCustomers();render();return;}
        if(action==="delete-employee-customer"){await deleteEmployeeCustomer(btn.dataset.id);return;}
      }catch(error){toast(error.message||"تعذر إكمال العملية.","error");return;}
    }
    if(action==="rental-car-edit"){try{openRentalCarEdit(btn.dataset.id);}catch(e){toast(e.message||"تعذر فتح تعديل السيارة.","error");}return;}
    if(action==="rental-contract-edit"){try{openRentalContractEdit(btn.dataset.id);}catch(e){toast(e.message||"تعذر فتح تعديل العقد.","error");}return;}
    if(action==="rental-edit-close"){const cd=$("rentalCarEditDialog"),td=$("rentalContractEditDialog");if(cd&&cd.open)cd.close();if(td&&td.open)td.close();return;}
    if(action==="fc-add"){openFcForm();return;}
    else if(action==="fc-edit"){try{openFcForm(btn.dataset.id);}catch(e){toast(e.message||"تعذر فتح التعديل","error");}return;}
    else if(action==="fc-close"){const d=$("fcDialog");if(d)d.close();return;}
    else if(action==="fc-collect"){try{openFcCollect(btn.dataset.id);}catch(e){toast(e.message||"تعذر فتح التحصيل","error");}return;}else if(action==="fc-delete"){const commission=(state.financeCommissions||[]).find(item=>String(item.id)===String(btn.dataset.id));if(!commission){toast("عملية عمولة التمويل غير موجودة.","error");return;}const count=(commission.payments||[]).length;if(!confirm("هل أنت متأكد من حذف عملية عمولة التمويل الخاصة بـ "+(commission.provider||"")+"؟"+(count?" سيتم عكس "+count+" دفعة تحصيل من الخزينة وحذف مصاريف التحويل المرتبطة بها.":"")+" سيتم الاحتفاظ بسجل مراجعة للحذف."))return;btn.disabled=true;try{await deleteFcCommission(btn.dataset.id);}catch(error){toast("تعذر حذف عملية العمولة: "+(error.message||"خطأ غير معروف"),"error");}finally{btn.disabled=false;}return;}else if(action==="fc-collect-close"){const d=$("fcCollectDialog");if(d)d.close();return;}
    if(action==="add")openEditor(btn.dataset.collection);
    else if(action==="buy-car")openEditor("carPurchase");
    else if(action==="sell-car")openEditor("carSale");
    else if(action==="edit-car-purchase")openEditor("carPurchase",btn.dataset.id);
    else if(action==="edit-car-sale")openEditor("carSale",btn.dataset.id);
    else if(action==="add-financial-transaction")openEditor("financialTransactions");
    else if(action==="print-financial-receipt")printFinancialReceipt(btn.dataset.id);
    else if(action==="delete-financial-transaction"){
      const tx=financialTransactions.find(item=>String(item.id)===String(btn.dataset.id));
      if(!isCashbookOwner){toast("حذف المعاملات متاح لمالك النظام فقط.","error");return;}
      if(!tx){toast("المعاملة غير موجودة.","error");return;}
      if(!canDeleteCashbookTransaction(tx)){toast("هذه الحركة مرتبطة بسجل أصلي في قسم آخر؛ احذفها من القسم المسؤول حتى لا تعود للظهور.","error");return;}
      if(isPeriodLocked(tx.transaction_date)){toast("لا يمكن حذف معاملة داخل فترة مقفلة. أعد فتح الفترة أولاً.","error");return;}
      const hasReversal=financialTransactions.some(item=>String(item.reversal_of||"")===String(tx.id));
      const promptText=tx.reversal_of
        ?"هل أنت متأكد من حذف هذا القيد العكسي فقط؟ ستعود الحركة الأصلية لتأثيرها على الرصيد."
        :(hasReversal
          ?"هل أنت متأكد من حذف الحركة الأصلية وكل القيود العكسية المرتبطة بها؟ سيتم تسجيل كل عمليات الحذف في سجل المراجعة."
          :"هل أنت متأكد من حذف المعاملة؟ سيتم تحديث الأرصدة مع الاحتفاظ بسجل تدقيق.");
      if(!confirm(promptText))return;
      try{
        const result=await db.rpc("delete_financial_transaction",{p_transaction_id:tx.id});
        if(result.error)throw result.error;
        financialTransactions=financialTransactions.filter(item=>String(item.id)!==String(tx.id));
        const audit=await db.from("audit_logs").select("id,created_at,event_type,entity_type,entity_id,description,before_data,after_data").eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(500);
        if(!audit.error)auditEntries=audit.data||[];
        render();
        toast("تم حذف المعاملة وتحديث الأرصدة بنجاح.","success");
      }catch(error){toast("تعذر حذف المعاملة: "+(error.message||"خطأ غير معروف"),"error");}
    }
    else if(action==="reverse-financial-transaction"){
      const tx=financialTransactions.find(item=>String(item.id)===String(btn.dataset.id));
      if(!tx){toast("الحركة غير موجودة.","error");return;}
      if(isPeriodLocked(tx.transaction_date)){toast("لا يمكن عكس حركة داخل فترة مقفلة. أعد فتح الفترة بسبب موثّق أولاً.","error");return;}
      if(["rental_income","rental_expense","rental_deposit","rental_deposit_refund"].includes(tx.source_type)){toast("حركة التأجير مرتبطة ببيانات العقد أو المصروف. لا تعكسها من دفتر الحركة مباشرة حتى لا يختلف رصيد العقد عن الخزنة؛ يلزم تسويتها من قسم التأجير.","error");return;}
      if(["traffic_invoice_collection","traffic_invoice_cost"].includes(tx.source_type)){toast("حركة الفاتورة المرورية مرتبطة بسجلها. اعكسها من قسم الفواتير المرورية حتى يتحدث المتبقي بشكل صحيح.","error");return;}
      if(financialTransactions.some(item=>String(item.reversal_of||"")===String(tx.id))){toast("هذه الحركة سبق عكسها.","error");return;}
      const reason=prompt("اكتب سبب عكس الحركة المالية:");
      if(reason===null)return;
      if(String(reason).trim().length<4){toast("اكتب سببًا واضحًا (4 أحرف على الأقل).","error");return;}
      if(!confirm("سيتم إنشاء قيد عكسي ولن يتم حذف الحركة الأصلية. هل تريد المتابعة؟"))return;
      try{
        await reverseFinancialTransaction(tx,String(reason).trim());
        await writeAuditEvent({event_type:"reversal",entity_type:"financial_transactions",entity_id:tx.id,description:"عكس حركة مالية: "+String(reason).trim(),before_data:tx});
        render();toast("تم تسجيل القيد العكسي مع الاحتفاظ بالحركة الأصلية.","success");
      }catch(error){toast("تعذر عكس الحركة: "+error.message,"error");}
    }
    else if(action==="add-partner-payout") {
      if (!partnerBalances().some(x=>x.balance>0)) { toast("لا يوجد رصيد متاح للسحب حالياً.", "error"); return; }
      openEditor("partnerPayouts");
    }
    else if(action==="set-showroom-capital"){
      const current=amount(state.appSettings&&state.appSettings.showroomCapitalOpening),entered=prompt("أدخل رأس مال المعرض الافتتاحي بالجنيه:",String(current));
      if(entered===null)return;const normalized=String(entered).replace(/,/g,"").trim();
      if(!normalized||!Number.isFinite(Number(normalized))||Number(normalized)<0){toast("أدخل مبلغًا صحيحًا لا يقل عن صفر.","error");return;}
      const previous=clone(state);state.appSettings=Object.assign({},state.appSettings||{},{showroomCapitalOpening:Number(normalized)});
      const ok=await saveState(false);if(!ok)state=previous;render();
    }
    else if(action==="edit")openEditor(btn.dataset.collection,btn.dataset.id);
    else if(action==="delete")await deleteItem(btn.dataset.collection,btn.dataset.id);
    else if(action==="record-request"){
      if(role==="employee_manager" || role==="expense_reviewer")await recordEmployeeRequestForManager(btn.dataset.id);
      else await recordRequest(btn.dataset.id);
    }
    else if(action==="delete-request")await deleteRequest(btn.dataset.id);
    else if(action==="refresh-requests"){await loadRequests();render();toast("تم تحديث قائمة الطلبات.","success");}
    else if(action==="refresh-staff"){try{await loadStaff();render();toast("تم تحديث قائمة الموظفين.","success");}catch(error){toast("تعذر تحميل الموظفين: "+error.message,"error");}}
    else if(action==="send-ai-message")await sendAiMessage();
    else if(action==="toggle-staff-access"){
      if(role!=="admin" && role!=="employee_manager")return;
      const target=staffRows.find(item=>String(item.user_id)===String(btn.dataset.id));
      const nextStatus=btn.dataset.status;
      if(!target||target.role==="admin"||target.role==="employee_manager"||!["user","suspended"].includes(nextStatus))return;
      const actionText=nextStatus==="suspended"?"إيقاف دخول هذا الموظف":"إعادة تفعيل دخول هذا الموظف";
      if(!confirm(actionText+"؟ لن يتم حذف أي بيانات أو طلبات سابقة."))return;
      try{
        const changed=await db.rpc("admin_set_is_motors_user_status",{target_user_id:target.user_id,new_status:nextStatus});
        if(changed.error)throw changed.error;
        await loadStaff();await loadRequests();render();
        toast(nextStatus==="suspended"?"تم إيقاف وصول الحساب مع الاحتفاظ ببياناته.":"تم تفعيل وصول الحساب.","success");
      }catch(error){toast("تعذر تغيير الصلاحية: "+(error.message||"خطأ غير معروف"),"error");}
    }
    else if(action==="backup-json")await backupJson();
    else if(action==="create-backup")await createManualBackup();
    else if(action==="reset-account-data")await resetCurrentAccountData();
    else if(action==="restore-backup")await restoreCloudBackup(btn.dataset.id);
    else if(action==="restore-deleted")await restoreDeletedItem(btn.dataset.id);
    else if(action==="customer-statement"){selectedCustomer=btn.dataset.customer||"";currentView="customers";render();}
    else if(action==="customer-back"){selectedCustomer="";render();}
    else if(action==="save-reconciliation")await saveCashReconciliation();
    else if(action==="profit-total-details"){
      if(role!=="admin")return;
      reportYear="ALL";reportMonth="ALL";currentView="reports";$("globalSearch").value="";render();return;
    }
    else if(action==="clear-cashbook-day"){cashbookDay="";render();return;}
    else if(action==="go-view"){
      if(role!=="admin" && !(role==="employee_manager" && (["staff","requests","hr"].includes(btn.dataset.view) || (isDesignatedEmployeeAccount() && ["attendance","employeeCustomers"].includes(btn.dataset.view)))))return;
      currentView=btn.dataset.view||"overview";
      $("globalSearch").value="";
      render();
    }
    else if(action==="refresh-audit"){
      const audit=await db.from("audit_logs").select("id,created_at,event_type,entity_type,entity_id,description,before_data,after_data").eq("user_id",session.user.id).order("created_at",{ascending:false}).limit(500);
      if(audit.error)toast("تعذر تحديث سجل المراجعة: "+audit.error.message,"error");
      else{auditEntries=audit.data||[];render();toast("تم تحديث سجل المراجعة.","success");}
    }
    else if(action==="close-month")await closeMonthlyPeriod();
    else if(action==="reopen-month")await reopenMonthlyPeriod();
    else if(action==="close-year")await closeAnnualPeriod();
    else if(action==="reopen-year")await reopenAnnualPeriod();
    else if(action==="print")window.print();
  });

  // Smart, record-aware previews: show the data behind a record or dashboard metric.
  (function installSmartDataPreviews(){
    if(document.getElementById("smartDataPreview")) return;
    const tip=document.createElement("div");
    tip.id="smartDataPreview";
    tip.className="smart-data-preview";
    tip.setAttribute("role","tooltip");
    tip.hidden=true;
    document.body.appendChild(tip);
    let active=null, hideTimer=null;
    const clean=value=>String(value==null?"":value).trim();
    const line=(label,value)=>value===undefined||value===null||value===""? "":'<div class="smart-preview-row"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>';
    const moneyLine=(label,value)=>line(label,money(value));
    const list=(title,items,mapper,limit=7)=>{
      const rows=(items||[]).slice(0,limit).map(mapper).filter(Boolean).join("");
      return '<section class="smart-preview-section"><b>'+esc(title)+'</b>'+(rows||'<p>لا توجد سجلات مرتبطة.</p>')+'</section>';
    };
    function carPreview(car){
      if(!car)return "";
      // Only show information that is not already visible on the car card.
      const extra=[
        line("رقم الشاسيه",car.chassis),
        line("هاتف المشتري",car.phone),
        line("عنوان البائع",car.sellerAddress),
        line("ملاحظات الشراء",car.purchaseNotes),
        line("ملاحظات البيع",car.notes)
      ].filter(Boolean).join("");
      if(!extra)return "";
      return '<div class="smart-preview-title">تفاصيل إضافية · '+esc(car.model||"السيارة")+'</div><div class="smart-preview-grid">'+extra+'</div>';
    }
    function kpiPreview(label){
      const sold=(state.cars||[]).filter(isSoldCar);
      const debts=(state.debts||[]).filter(d=>String(d.nature||"").includes("لنا")&&debtRemaining(d)>0);
      const carsWithBalance=sold.filter(c=>carRemaining(c)>0);
      if(label==="إيرادات المبيعات"){
        return '<div class="smart-preview-title">السيارات المسجلة كمباعة ('+sold.length+')</div>'+list("تفاصيل السيارات",sold,c=>'<div class="smart-preview-item"><b>'+esc(c.model||"سيارة")+'</b><span>المشتري: '+esc(c.customer||"غير مسجل")+'</span><span>سعر البيع '+money(c.salePrice)+' · المحصل '+money(carPaid(c))+' · المتبقي '+money(carRemaining(c))+'</span></div>',12);
      }
      if(label==="المبالغ المتبقية"){
        const totalCars=carsWithBalance.reduce((s,c)=>s+carRemaining(c),0);
        const totalDebts=debts.reduce((s,d)=>s+debtRemaining(d),0);
        return '<div class="smart-preview-title">تفاصيل المبالغ المتبقية</div>'+list("سيارات عليها مبالغ متبقية · "+money(totalCars),carsWithBalance,c=>'<div class="smart-preview-item"><b>'+esc(c.model||"سيارة")+' · '+esc(c.customer||"بدون عميل")+'</b><span>إجمالي البيع '+money(c.salePrice)+' · المحصل '+money(carPaid(c))+' · المتبقي '+money(carRemaining(c))+'</span></div>',12)+list("الذمم المستحقة لنا · "+money(totalDebts),debts,d=>'<div class="smart-preview-item"><b>'+esc(d.partyName||"جهة")+'</b><span>'+esc(d.description||"")+' · إجمالي '+money(d.totalAmount)+' · مسدد '+money(d.paidAmount)+' · متبقي '+money(debtRemaining(d))+'</span></div>',10);
      }
      if(label==="متبقي السيارات"){
        return '<div class="smart-preview-title">السيارات التي عليها مبالغ متبقية ('+carsWithBalance.length+')</div>'+list("تفاصيل السيارات",carsWithBalance,c=>'<div class="smart-preview-item"><b>'+esc(c.model||"سيارة")+' · '+esc(c.customer||"بدون عميل")+'</b><span>المتبقي '+money(carRemaining(c))+'</span></div>',12);
      }
      if(label==="الذمم المستحقة لنا"){
        return '<div class="smart-preview-title">الذمم المستحقة للمعرض ('+debts.length+')</div>'+list("تفاصيل الذمم",debts,d=>'<div class="smart-preview-item"><b>'+esc(d.partyName||"جهة")+'</b><span>'+esc(d.description||"")+' · إجمالي '+money(d.totalAmount)+' · مسدد '+money(d.paidAmount)+' · متبقي '+money(debtRemaining(d))+'</span></div>',12);
      }
      return "";
    }
    function previewFor(el){
      const kind=el.dataset.previewKind,id=el.dataset.previewId;
      if(kind==="car")return carPreview((state.cars||[]).find(x=>String(x.id)===String(id)));
      if(kind==="expense"){
        const x=(state.expenses||[]).find(v=>String(v.id)===String(id));if(!x)return "";
        const car=(state.cars||[]).find(v=>String(v.id)===String(x.carId));
        return '<div class="smart-preview-title">'+esc(x.description||"تفاصيل المصروف")+'</div><div class="smart-preview-grid">'+[line("البند",x.category),moneyLine("المبلغ",x.amount),line("المستلم / المورد",x.recipient),line("طريقة الدفع",x.paymentMethod),line("التاريخ",x.date),line("السيارة المرتبطة",car&&car.model),line("ملاحظات",x.notes)].filter(Boolean).join("")+'</div>';
      }
      if(kind==="debt"){
        const x=(state.debts||[]).find(v=>String(v.id)===String(id));if(!x)return "";
        return '<div class="smart-preview-title">'+esc(x.partyName||"تفاصيل الذمة")+'</div><div class="smart-preview-grid">'+[line("البيان",x.description),moneyLine("الإجمالي",x.totalAmount),moneyLine("المسدد",x.paidAmount),moneyLine("المتبقي",debtRemaining(x)),line("الاستحقاق",x.dueDate),line("الهاتف",x.phone),line("الطبيعة",x.nature),line("ملاحظات",x.notes)].filter(Boolean).join("")+'</div>';
      }
      if(kind==="cashbook"){
        const x=financialTransactions.find(v=>String(v.id)===String(id));if(!x)return "";
        const car=(state.cars||[]).find(v=>String(v.id)===String(x.car_id));
        return '<div class="smart-preview-title">'+esc(transactionCategoryLabel(x.category,x.source_type,x.direction))+'</div><div class="smart-preview-grid">'+[line("التاريخ",x.transaction_date),line("الاتجاه",x.direction==="inflow"?"وارد":"منصرف"),moneyLine("المبلغ",x.amount),line("الطرف",x.person_name),line("السيارة",car&&car.model),line("طريقة الدفع",paymentMethodLabel(x.payment_method)),line("المرجع",x.reference),line("الوصف",x.description),line("نوع المصدر",x.source_type),line("حركة مرحّلة",x.is_legacy?"نعم":"لا")].filter(Boolean).join("")+'</div>';
      }
      if(kind==="capital"){
        const x=(state.capital||[]).find(v=>String(v.id)===String(id));if(!x)return "";
        const net=amount(x.deposited)-amount(x.withdrawn)+(x.profitLossType==="ربح من شخص"?amount(x.profitLossAmount):x.profitLossType==="خسارة لشخص"?-amount(x.profitLossAmount):0);
        return '<div class="smart-preview-title">'+esc(x.partner||"حركة رأس مال")+'</div><div class="smart-preview-grid">'+[line("نوع الحركة",x.movementType),line("التاريخ",x.date),moneyLine("وارد",x.deposited),moneyLine("منصرف",x.withdrawn),line("الربح / الخسارة",x.profitLossType),moneyLine("قيمة الربح / الخسارة",x.profitLossAmount),moneyLine("صافي الحركة",net),line("طريقة الدفع",x.method),line("رقم الإيصال",x.receiptNo),line("ملاحظات",x.notes)].filter(Boolean).join("")+'</div>';
      }
      if(kind==="kpi")return kpiPreview(clean(el.dataset.previewLabel));
      return "";
    }
    function show(el,temporary){
      const html=previewFor(el);if(!html)return;
      clearTimeout(hideTimer);active=el;tip.innerHTML=html;tip.hidden=false;
      const r=el.getBoundingClientRect(),width=Math.min(360,window.innerWidth-24);
      tip.style.maxWidth=width+"px";
      const left=Math.max(12,Math.min(window.innerWidth-width-12,r.left+(r.width-width)/2));
      const h=tip.offsetHeight,top=r.bottom+h+12<window.innerHeight?r.bottom+8:Math.max(12,r.top-h-8);
      tip.style.left=left+"px";tip.style.top=top+"px";
      if(temporary)hideTimer=setTimeout(()=>{tip.hidden=true;active=null;},4500);
    }
    function hide(delay=100){clearTimeout(hideTimer);hideTimer=setTimeout(()=>{tip.hidden=true;active=null;},delay);}
    document.addEventListener("pointerover",e=>{if(e.pointerType==="touch")return;const el=e.target.closest("[data-preview-kind], .data-card");if(el)show(el,false);});
    document.addEventListener("pointerout",e=>{if(!active)return;const el=e.target.closest("[data-preview-kind], .data-card");if(el===active&&!active.contains(e.relatedTarget))hide();});
    document.addEventListener("focusin",e=>{const el=e.target.closest("[data-preview-kind], .data-card");if(el)show(el,false);});
    document.addEventListener("focusout",()=>hide());
    document.addEventListener("click",e=>{const el=e.target.closest("[data-preview-kind], .data-card");if(el&&window.matchMedia("(pointer: coarse)").matches)show(el,true);},true);
    window.addEventListener("scroll",()=>hide(0),true);window.addEventListener("resize",()=>hide(0));
  })();

  $("expenseRequestForm").addEventListener("submit",submitEmployeeExpense);

  db.auth.onAuthStateChange((event,authSession)=>{
    // A null INITIAL_SESSION can arrive while Supabase is restoring storage.
    // Only an explicit SIGNED_OUT event should clear the active app session.
    if(event==="SIGNED_OUT"){clearSessionGuard(true);session=null;role=null;showLogin();return;}
    if(authSession && event==="INITIAL_SESSION") {
      setTimeout(()=>boot(authSession),0);
    }
  });
  window.addEventListener("online",()=>{if(role==="admin")setSync("متصل","");});
  window.addEventListener("offline",()=>setSync("لا يوجد اتصال","offline"));

  (async function start(){
    try{
      if(!window.supabase || !window.supabase.createClient) throw new Error("تعذر تحميل مكتبة الاتصال. أعد تحميل الصفحة.");
      const result=await db.auth.getSession();
      if(result.error) throw result.error;
      if(result.data.session) await boot(result.data.session);
      else showLogin();
    }catch(error){showLogin();$("loginError").textContent=error.message||"تعذر بدء النظام.";}
  })();
})();