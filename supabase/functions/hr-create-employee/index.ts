import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_ORIGIN = "https://is-motors.vercel.app";

function response(status: number, body: Record<string, unknown>, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin"
    }
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && origin !== ALLOWED_ORIGIN) return response(403, { error: "مصدر الطلب غير مسموح." }, origin);
  if (req.method === "OPTIONS") return response(200, { ok: true }, origin);
  if (req.method !== "POST") return response(405, { error: "طريقة الطلب غير مدعومة." }, origin);

  const authorization = req.headers.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return response(401, { error: "سجّل الدخول أولاً." }, origin);

  try {
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: "Bearer " + token } },
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(token);
    if (authError || !authData.user) return response(401, { error: "انتهت جلسة الدخول." }, origin);
    const { data: sessionActive, error: sessionError } = await userClient.rpc("is_current_session_active");
    if (sessionError || sessionActive !== true) return response(401, { error: "انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى." }, origin);
    const { data: role, error: roleError } = await userClient.rpc("get_my_is_motors_role");
    if (roleError || role !== "employee_manager") {
      return response(403, { error: "هذا الحساب غير مصرح له بإنشاء الموظفين." }, origin);
    }

    const body = await req.json().catch(() => ({}));
    const fullName = String(body.full_name || "").trim();
    const phoneInput = String(body.phone || "").trim();
    const phoneDigits = phoneInput.replace(/[^0-9+]/g, "");
    const phone = phoneDigits.startsWith("01") && phoneDigits.length === 11
      ? "+2" + phoneDigits
      : phoneDigits.startsWith("201") && phoneDigits.length === 12
        ? "+" + phoneDigits
        : phoneDigits;
    const password = String(body.password || "");
    const monthlySalary = Number(body.monthly_salary);
    if (fullName.length < 2 || fullName.length > 160 ||
        !/^\+201[0125]\d{8}$/.test(phone) ||
        password.length < 8 || password.length > 72 ||
        !Number.isFinite(monthlySalary) || monthlySalary < 0 || monthlySalary > 100000000) {
      return response(400, { error: "تحقق من الاسم ورقم الهاتف المصري وكلمة المرور (8 إلى 72 حرفًا) والراتب." }, origin);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      phone,
      password,
      phone_confirm: true,
      user_metadata: { full_name: fullName, phone }
    });
    if (createError || !created.user) {
      const message = createError?.message || "";
      const duplicate = /already|registered|exists|unique/i.test(message);
      return response(duplicate ? 409 : 400, {
        error: duplicate ? "رقم الهاتف مسجل بالفعل. لا يمكن إنشاء حساب مكرر." : "تعذر إنشاء حساب الهاتف. تحقق من تفعيل تسجيل الدخول بالهاتف في إعدادات Supabase."
      }, origin);
    }

    const { error: profileError } = await admin.rpc("hr_register_employee_profile", {
      p_user_id: created.user.id,
      p_full_name: fullName,
      p_monthly_salary: monthlySalary
    });
    if (profileError) {
      await admin.auth.admin.deleteUser(created.user.id);
      console.error("employee profile registration failed", profileError.code || "unknown");
      return response(500, { error: "تعذر إكمال إعداد ملف الموظف؛ لم نحتفظ بالحساب غير المكتمل." }, origin);
    }

    const { error: phoneError } = await admin.from("hr_employee_profiles")
      .update({ phone: phone })
      .eq("user_id", created.user.id);
    if (phoneError) {
      await admin.auth.admin.deleteUser(created.user.id);
      await admin.from("hr_employee_profiles").delete().eq("user_id", created.user.id);
      console.error("employee phone profile update failed", phoneError.code || "unknown");
      return response(500, { error: "تعذر حفظ رقم الهاتف في ملف الموظف؛ أُلغي إنشاء الحساب غير المكتمل." }, origin);
    }

    return response(200, { ok: true, phone, full_name: fullName }, origin);
  } catch (error) {
    console.error("hr phone account creation failed", error instanceof Error ? error.message : "unknown");
    return response(500, { error: "حدث خطأ أثناء إنشاء حساب الموظف." }, origin);
  }
});
