const SUPABASE_URL = process.env.SUPABASE_URL || "https://xnogogvdxforrpdijuuu.supabase.co";
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "sb_publishable_Hgm9b9fTqPS9RWm7QGdeJA_dx4FBZ0m";
const MODEL = "gemini-3.8-flash";
const requestCounts = new Map();

function send(res, status, payload) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, max-age=0");
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function numericContext(context) {
  const allowed = [
    "sales", "grossProfit", "operatingExpenses", "netOperatingResult",
    "receivables", "capitalDeposits", "capitalWithdrawals",
    "cashReconciliationDifferences", "pendingEmployeeRequests"
  ];
  const clean = { currency: "EGP", asOf: String(context && context.asOf || "").slice(0, 10) };
  allowed.forEach((key) => {
    const value = Number(context && context[key]);
    clean[key] = Number.isFinite(value) ? value : 0;
  });
  return clean;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "طريقة الطلب غير مدعومة." });
  const authorization = String(req.headers.authorization || "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return send(res, 401, { error: "سجّل الدخول أولاً." });

  try {
    const userResponse = await fetch(SUPABASE_URL + "/auth/v1/user", {
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token }
    });
    if (!userResponse.ok) return send(res, 401, { error: "انتهت جلسة الدخول. سجّل الدخول مرة أخرى." });

    const sessionResponse = await fetch(SUPABASE_URL + "/rest/v1/rpc/is_current_session_active", {
      method: "POST",
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: "{}"
    });
    if (!sessionResponse.ok || (await sessionResponse.json()) !== true) {
      return send(res, 401, { error: "انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى." });
    }

    const roleResponse = await fetch(SUPABASE_URL + "/rest/v1/rpc/get_my_is_motors_role", {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + token,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    if (!roleResponse.ok || (await roleResponse.json()) !== "admin") {
      return send(res, 403, { error: "المساعد الذكي متاح لمدير النظام فقط." });
    }

    const user = await userResponse.json();
    const now = Date.now();
    const bucket = Math.floor(now / 60000);
    const rateKey = String(user.id) + ":" + bucket;
    const used = requestCounts.get(rateKey) || 0;
    if (used >= 20) return send(res, 429, { error: "تم الوصول إلى حد الطلبات المؤقت. حاول بعد دقيقة." });
    requestCounts.set(rateKey, used + 1);
    for (const key of requestCounts.keys()) if (!key.endsWith(":" + bucket)) requestCounts.delete(key);

    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
    const message = String(body.message || "").trim();
    if (!message || message.length > 3000) return send(res, 400, { error: "اكتب سؤالاً لا يتجاوز 3000 حرف." });
    if (!process.env.GEMINI_API_KEY) return send(res, 503, { error: "المساعد جاهز، لكن يلزم إضافة GEMINI_API_KEY في متغيرات Vercel السرية." });

    const context = numericContext(body.context || {});
    const responseLanguage = body.language === "en" ? "English" : "Arabic";
    const languageInstruction = responseLanguage === "English"
      ? "You are the administrative and financial assistant for ISLAM RAAFAT AL-FAYED MOTORS. Answer in clear, professional English."
      : "أنت المساعد الإداري والمالي لنظام ISLAM RAAFAT AL-FAYED MOTORS. أجب باللغة العربية وبأسلوب واضح ومهني.";
    const prompt = [
      languageInstruction,
      "حلل الأرقام المجمعة فقط. لا تخترع بيانات أو معاملات أو أسماء. وضّح الافتراضات وحدود الحسابات.",
      "لا تقدم فتوى محاسبية أو قانونية نهائية، ولا تنفذ أي تعديل أو حذف أو تحويل مالي. اقترح خطوات يراجعها المدير.",
      "بيانات مالية مجمعة بصيغة JSON:",
      JSON.stringify(context),
      "سؤال المدير:",
      message
    ].join("\n\n");

    // Retry one time for transient Gemini availability/server failures only.
    // Do not retry quota, authentication, permission, or invalid-request responses.
    let aiResponse;
    for (let attempt = 0; attempt < 2; attempt++) {
      aiResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + MODEL + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: responseLanguage === "English" ? "You are a careful financial and administrative advisor. Never reveal secrets or ask for passwords or API keys." : "أنت مستشار إداري مالي حذر. لا تكشف أسرارًا ولا تطلب كلمات مرور أو مفاتيح API." }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.35, maxOutputTokens: 900 }
        }),
        signal: AbortSignal.timeout(25000)
      });

      const transientFailure = [500, 502, 503, 504].includes(aiResponse.status);
      if (!transientFailure || attempt === 1) break;

      const retryAfterSeconds = Number(aiResponse.headers.get("retry-after"));
      const retryDelay = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.min(1500, Math.max(300, retryAfterSeconds * 1000))
        : 800;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }

    const result = await aiResponse.json().catch(() => ({}));
    if (!aiResponse.ok) {
      const providerError = result && result.error || {};
      const providerStatus = String(providerError.status || "").toUpperCase();
      const providerCode = Number(providerError.code || aiResponse.status);
      // Log only provider diagnostics. Never log request headers, prompts, or API keys.
      console.error("[admin-assistant] Gemini request failed", {
        httpStatus: aiResponse.status,
        providerCode,
        providerStatus,
        model: MODEL
      });
      if (aiResponse.status === 429 || providerStatus === "RESOURCE_EXHAUSTED") {
        return send(res, 429, { error: "وصلت خدمة Gemini إلى حد الاستخدام أو الرصيد المتاح. تحقق من الحصة والفوترة في Google AI Studio." });
      }
      if (aiResponse.status === 401 || aiResponse.status === 403 || providerStatus === "PERMISSION_DENIED" || providerStatus === "UNAUTHENTICATED") {
        return send(res, 502, { error: "مفتاح Gemini غير صالح أو لا يملك صلاحية استخدام Gemini API. تحقق من المفتاح وتفعيل Gemini API وقيود المفتاح." });
      }
      if (aiResponse.status === 404 || providerStatus === "NOT_FOUND") {
        return send(res, 502, { error: "نموذج Gemini المحدد غير متاح لهذا المفتاح أو لهذا الإصدار من API." });
      }
      if (aiResponse.status === 400 || providerStatus === "INVALID_ARGUMENT") {
        return send(res, 502, { error: "رفضت Gemini صيغة الطلب. راجع إعدادات النموذج أو محتوى الطلب." });
      }
      return send(res, 502, { error: "خدمة Gemini تواجه مشكلة مؤقتة. حاول مرة أخرى لاحقًا." });
    }
    const answer = (result.candidates && result.candidates[0] && result.candidates[0].content && result.candidates[0].content.parts || [])
      .map((part) => part.text || "").join("\n").trim();
    if (!answer) return send(res, 502, { error: "لم تُرجع خدمة الذكاء الاصطناعي إجابة نصية." });
    return send(res, 200, { answer });
  } catch (error) {
    return send(res, 500, { error: "حدث خطأ داخلي أثناء معالجة طلب المساعد." });
  }
};
