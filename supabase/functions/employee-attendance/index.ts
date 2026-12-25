import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ALLOWED_IP = "156.208.111.22";
function reply(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), { status, headers: {
    "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store",
    "Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods":"POST, OPTIONS"
  }});
}
function cairoDate() {
  const p=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{timeZone:"Africa/Cairo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return reply(200,{ok:true});
  if(req.method!=="POST")return reply(405,{error:"طريقة الطلب غير مدعومة."});
  const authorization=req.headers.get("authorization")||"";
  const token=authorization.startsWith("Bearer ")?authorization.slice(7):"";
  if(!token)return reply(401,{error:"سجّل الدخول أولاً."});
  try{
    // Use only the Cloudflare client-IP header for the security decision.
    const clientIp=(req.headers.get("cf-connecting-ip")||"").trim().replace(/^::ffff:/i,"");
    if(clientIp!==ALLOWED_IP)return reply(403,{error:"تسجيل الحضور متاح فقط عند الاتصال بشبكة المعرض المعتمدة."});
    const userClient=createClient(SUPABASE_URL,ANON_KEY,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false,autoRefreshToken:false}});
    const {data:userData,error:userError}=await userClient.auth.getUser(token);
    if(userError||!userData.user)return reply(401,{error:"انتهت جلسة الدخول. سجّل الدخول مرة أخرى."});
    const {data:sessionActive,error:sessionError}=await userClient.rpc("is_current_session_active");
    if(sessionError||sessionActive!==true)return reply(401,{error:"انتهت صلاحية الجلسة. سجّل الدخول مرة أخرى."});
    const {data:role,error:roleError}=await userClient.rpc("get_my_is_motors_role");
    if(roleError||!["user","employee_manager"].includes(role))return reply(403,{error:"هذا الحساب غير مصرح له بتسجيل الحضور."});
    const body=await req.json().catch(()=>({}));
    const action=String(body.action||"");
    if(!["clock_in","clock_out"].includes(action))return reply(400,{error:"إجراء الحضور غير معروف."});
    const admin=createClient(SUPABASE_URL,SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
    const attendanceDate=cairoDate();
    if(action==="clock_in"){
      const {data,error}=await admin.from("employee_attendance").insert({user_id:userData.user.id,attendance_date:attendanceDate,clock_in_at:new Date().toISOString(),network_ip:clientIp}).select("id,user_id,attendance_date,clock_in_at,clock_out_at").single();
      if(error){if(error.code==="23505")return reply(409,{error:"تم تسجيل الحضور لهذا اليوم بالفعل."});console.error("attendance insert failed",error.code||"unknown");return reply(500,{error:"تعذر حفظ تسجيل الحضور. حاول مرة أخرى."});}
      return reply(200,{attendance:data});
    }
    const {data,error}=await admin.from("employee_attendance").update({clock_out_at:new Date().toISOString()}).eq("user_id",userData.user.id).eq("attendance_date",attendanceDate).is("clock_out_at",null).select("id,user_id,attendance_date,clock_in_at,clock_out_at").maybeSingle();
    if(error||!data)return reply(409,{error:"لا يوجد تسجيل حضور مفتوح لهذا اليوم."});
    return reply(200,{attendance:data});
  }catch(error){console.error("attendance function failed",error instanceof Error?error.message:"unknown");return reply(500,{error:"حدث خطأ أثناء معالجة تسجيل الحضور."});}
});
