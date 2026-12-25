const webpush = require("web-push");
const crypto = require("crypto");
const SUPABASE_URL = "https://xnogogvdxforrpdijuuu.supabase.co";
const SUPABASE_KEY = "sb_publishable_Hgm9b9fTqPS9RWm7QGdeJA_dx4FBZ0m";

function supaHeaders(token, extra) {
  return Object.assign({apikey:SUPABASE_KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"},extra||{});
}
async function verifyUser(req) {
  const token=String(req.headers.authorization||"").replace(/^Bearer\s+/i,"");
  if(!token)throw Object.assign(new Error("يلزم تسجيل الدخول."),{status:401});
  const userResponse=await fetch(SUPABASE_URL+"/auth/v1/user",{headers:{apikey:SUPABASE_KEY,Authorization:"Bearer "+token}});
  if(!userResponse.ok)throw Object.assign(new Error("جلسة الدخول غير صالحة."),{status:401});
  const user=await userResponse.json();
  const sessionResponse=await fetch(SUPABASE_URL+"/rest/v1/rpc/is_current_session_active",{method:"POST",headers:supaHeaders(token),body:"{}"});
  if(!sessionResponse.ok||(await sessionResponse.json())!==true)throw Object.assign(new Error("انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى."),{status:401});
  const roleResponse=await fetch(SUPABASE_URL+"/rest/v1/rpc/get_my_is_motors_role",{method:"POST",headers:supaHeaders(token),body:"{}"});
  if(!roleResponse.ok)throw Object.assign(new Error("تعذر التحقق من صلاحية الحساب."),{status:403});
  const role=await roleResponse.json();
  if(!["admin","employee_manager","user"].includes(role))throw Object.assign(new Error("هذه الخدمة غير متاحة لهذا الحساب."),{status:403});
  return {token,user,role};
}
async function subscriptionsFor(token,userId) {
  const response=await fetch(SUPABASE_URL+"/rest/v1/push_subscriptions?select=id,endpoint,subscription&user_id=eq."+encodeURIComponent(userId),{headers:supaHeaders(token)});
  if(!response.ok)throw Object.assign(new Error("تعذر قراءة أجهزة الهاتف المسجلة."),{status:502});
  return response.json();
}
async function sendPush(token,userId,payload) {
  const subscriptions=await subscriptionsFor(token,userId);
  if(!subscriptions.length)return {pushSent:0,pushFailed:0,noSubscriptions:true};
  if(!process.env.VAPID_PUBLIC_KEY||!process.env.VAPID_PRIVATE_KEY||!process.env.VAPID_SUBJECT)
    throw Object.assign(new Error("إعدادات إشعارات الهاتف على الخادم غير مكتملة."),{status:503});
  webpush.setVapidDetails(process.env.VAPID_SUBJECT,process.env.VAPID_PUBLIC_KEY,process.env.VAPID_PRIVATE_KEY);
  const results=await Promise.allSettled(subscriptions.map(async row=>{
    try{await webpush.sendNotification(row.subscription,JSON.stringify(payload));return true;}
    catch(error){
      if(error.statusCode===404||error.statusCode===410){
        await fetch(SUPABASE_URL+"/rest/v1/push_subscriptions?id=eq."+encodeURIComponent(row.id),{method:"DELETE",headers:supaHeaders(token)});
      }
      throw error;
    }
  }));
  return {pushSent:results.filter(x=>x.status==="fulfilled").length,pushFailed:results.filter(x=>x.status==="rejected").length};
}
module.exports=async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  if(req.method==="GET"){
    if(!process.env.VAPID_PUBLIC_KEY)return res.status(503).json({error:"إعداد إشعارات الهاتف غير مكتمل على الخادم."});
    return res.status(200).json({publicKey:process.env.VAPID_PUBLIC_KEY});
  }
  if(req.method!=="POST")return res.status(405).json({error:"Method not allowed"});
  try{
    const {token,user,role}=await verifyUser(req);
    const body=req.body||{};
    if(body.action==="subscribe"){
      const sub=body.subscription;
      if(!sub||typeof sub.endpoint!=="string"||!sub.endpoint.startsWith("https://")||!sub.keys||!sub.keys.p256dh||!sub.keys.auth)
        return res.status(400).json({error:"بيانات اشتراك الإشعارات غير صحيحة."});
      const response=await fetch(SUPABASE_URL+"/rest/v1/push_subscriptions?on_conflict=endpoint",{
        method:"POST",headers:supaHeaders(token,{Prefer:"resolution=merge-duplicates,return=minimal"}),
        body:JSON.stringify({user_id:user.id,endpoint:sub.endpoint,subscription:sub,user_agent:String(body.userAgent||"").slice(0,240),updated_at:new Date().toISOString()})
      });
      if(!response.ok)return res.status(502).json({error:"تعذر حفظ اشتراك الهاتف."});
      return res.status(200).json({ok:true});
    }
    if(body.action==="unsubscribe"){
      const endpoint=String(body.endpoint||"");
      const response=await fetch(SUPABASE_URL+"/rest/v1/push_subscriptions?endpoint=eq."+encodeURIComponent(endpoint)+"&user_id=eq."+encodeURIComponent(user.id),{method:"DELETE",headers:supaHeaders(token,{Prefer:"return=minimal"})});
      if(!response.ok)return res.status(502).json({error:"تعذر إلغاء اشتراك الهاتف."});
      return res.status(200).json({ok:true});
    }
    if(body.action==="test"){
      const result=await sendPush(token,user.id,{title:"تم تفعيل إشعارات ISLAM RAAFAT AL-FAYED MOTORS",body:"هذا إشعار تجريبي للتأكد من وصول التنبيهات إلى هاتفك.",tag:"is-motors-push-test:"+user.id,url:"/"});
      return res.status(200).json({ok:true,...result});
    }
    if(body.action==="deliver"){
      const id=String(body.notificationId||"");
      if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"معرّف الإشعار غير صحيح."});
      const response=await fetch(SUPABASE_URL+"/rest/v1/app_notifications?select=id,kind,title,body,created_at&id=eq."+encodeURIComponent(id)+"&user_id=eq."+encodeURIComponent(user.id),{headers:supaHeaders(token)});
      if(!response.ok)return res.status(502).json({error:"تعذر قراءة الإشعار."});
      const rows=await response.json();
      if(!rows.length)return res.status(404).json({error:"الإشعار غير موجود لهذا الحساب."});
      const row=rows[0];
      const result=await sendPush(token,user.id,{title:row.title,body:row.body,tag:"is-motors-notification:"+row.id,url:"/"});
      return res.status(200).json({ok:true,...result});
    }
    if(body.action==="notify"){
      if(role!=="admin")return res.status(403).json({error:"هذه العملية متاحة لمدير النظام فقط."});
      const title=String(body.title||"تنبيه ISLAM RAAFAT AL-FAYED MOTORS").slice(0,160);
      const message=String(body.body||"يوجد تنبيه جديد في النظام.").slice(0,800);
      const kind=["info","warning","error","finance","system"].includes(body.kind)?body.kind:"info";
      const dedupe=crypto.createHash("sha256").update(user.id+":"+String(body.dedupeKey||title+message)).digest("hex");
      const insert=await fetch(SUPABASE_URL+"/rest/v1/app_notifications?on_conflict=dedupe_key",{
        method:"POST",headers:supaHeaders(token,{Prefer:"resolution=ignore-duplicates,return=representation"}),
        body:JSON.stringify({user_id:user.id,kind,title,body:message,dedupe_key:dedupe,metadata:{source:"web-client"}})
      });
      if(!insert.ok)return res.status(502).json({error:"تعذر حفظ سجل التنبيه."});
      const rows=await insert.json();
      if(!rows.length)return res.status(200).json({ok:true,deduplicated:true});
      const result=await sendPush(token,user.id,{title,body:message,tag:dedupe,url:"/"});
      return res.status(200).json({ok:true,saved:true,...result});
    }
    return res.status(400).json({error:"إجراء غير معروف."});
  }catch(error){return res.status(error.status||500).json({error:error.message||"حدث خطأ بالخادم."});}
};
