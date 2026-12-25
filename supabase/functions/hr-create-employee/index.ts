import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const HR_MANAGER_EMAIL = "an01028111@gmail.com";
const ALLOWED_ORIGIN = "https://is-motors.vercel.app";

function response(status: number, body: Record<string, unknown>, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : ALLOWED_ORIGIN,
      "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Vary": "Origin"
    }
  });
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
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
    if (String(authData.user.email || "").toLowerCase() !== HR_MANAGER_EMAIL) {
      return response(403, { error: "إنشاء حسابات الموظفين متاح لمدير الموارد البشرية فقط." }, origin);
    }
    const { data: role, error: roleError } = await userClient.rpc("get_my_is_motors_role");
    if (roleError || role !== "employee_manager") {
      return response(403, { error: "هذا الحساب غير مصرح له بإنشاء الموظفين." }, origin);
    }

    const body = await req.json().catch(() => ({}));
    const fullName = String(body.full_name || "").trim();
    const email = String(body.email || "").trim().toLowerCase();
    const monthlySalary = Number(body.monthly_salary);
    if (fullName.length < 2 || fullName.length > 160 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !Number.isFinite(monthlySalary) || monthlySalary < 0 || monthlySalary > 100000000) {
      return response(400, { error: "تحقق من الاسم والبريد الإلكتروني والراتب." }, origin);
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    const { data: inviteData, error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName }
    });
    if (inviteError || !inviteData.user) {
      const message = inviteError?.message || "";
      const duplicate = /already|registered|exists/i.test(message);
      return response(duplicate ? 409 : 400, {
        error: duplicate ? "هذا البريد مسجل بالفعل. اربط الحساب الموجود من نموذج ملف الموظف." : "تعذر إرسال دعوة الحساب. تحقق من البريد وإعدادات البريد الإلكتروني."
      }, origin);
    }

    const { error: profileError } = await admin.rpc("hr_register_employee_profile", {
      p_user_id: inviteData.user.id,
      p_full_name: fullName,
      p_monthly_salary: monthlySalary
    });
    if (profileError) {
      await admin.auth.admin.deleteUser(inviteData.user.id);
      console.error("employee profile registration failed", profileError.code || "unknown");
      return response(500, { error: "تعذر إكمال إعداد ملف الموظف؛ لم نحتفظ بالحساب غير المكتمل." }, origin);
    }

    return response(200, { ok: true, email, full_name: fullName }, origin);
  } catch (error) {
    console.error("hr employee invitation failed", error instanceof Error ? error.message : "unknown");
    return response(500, { error: "حدث خطأ أثناء إنشاء حساب الموظف." }, origin);
  }
});
