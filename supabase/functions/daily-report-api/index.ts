// เมนูสรุปงานรายวัน (2026-12-31): daily report per site, filled and edited by the 5 staff (and admin).
// Tables: public.daily_site_reports, public.daily_site_report_log (supabase/migrations/20261231110000_daily_site_reports.sql).
// Also returns the photos sent for that work date (image_batches.raw_date) to pre-fill "ทำได้" and "คนวิ่งงาน".
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const EXPECTED_LINE_CHANNEL_ID = "2011407195";
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession:false, autoRefreshToken:false } });

// who may use the menu: the main admin, any role=admin user, and the staff who look after the sites
export const STAFF_USERS: Record<string,string> = { staffaon:"พี่อ้น", staffau:"พี่อุ๊", staffarthit:"อาทิตย์", staffmac:"แม็ค", staffbb:"BB" };
// carry-forward report (2027-01-01 on): ยกมา + new_jobs − done_jobs − paid = remaining; carried_in / paid / total_jobs worked out here
export const FIELDS = ["new_jobs","done_jobs","remaining","yellow_jobs","red_jobs","workers","sick","leave","resigned","short_staff"] as const;
// the first version of the page (still open in some browsers until they refresh)
export const OLD_FIELDS = ["total_jobs","done_jobs","yellow_jobs","red_jobs","workers","sick","leave","resigned","short_staff"] as const;

function json(body: unknown, status=200) {
  return new Response(JSON.stringify(body), { status, headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"} });
}

function bearer(req:Request){
  const auth=req.headers.get("Authorization")||"";
  const m=auth.match(/^Bearer\s+(.+)$/i);
  return m?m[1].trim():"";
}

async function lineIdentity(token:string) {
  if(!token) return null;
  try{
    const verifyRes = await fetch(
      "https://api.line.me/oauth2/v2.1/verify?access_token=" + encodeURIComponent(token),
      { method: "GET" }
    );
    const verified=await verifyRes.json().catch(()=>({}));
    if (!verifyRes.ok) return null;
    if (String(verified?.client_id || "") !== EXPECTED_LINE_CHANNEL_ID) return null;
    if (!(Number(verified?.expires_in) > 0)) return null;

    const profileRes = await fetch("https://api.line.me/v2/profile", {
      method: "GET",
      headers: { Authorization: "Bearer " + token }
    });
    const profile=await profileRes.json().catch(()=>({}));
    if (!profileRes.ok || !profile?.userId) return null;
    return {profile,verified};
  }catch(_){ return null; }
}

async function appUserByLine(lineUserId:string) {
  const {data,error}=await supabase.from("app_users")
    .select("id,username,role,is_active,expires_at,line_display_name,line_user_id,can_access_qc")
    .eq("line_user_id",lineUserId).maybeSingle();
  if(error) throw error;
  return data||null;
}

async function appUserBySession(token:string){
  if(!token) return null;
  const {data:s,error}=await supabase.from("app_sessions")
    .select("user_id,expires_at,is_active")
    .eq("token",token).maybeSingle();
  if(error) throw error;
  if(!s||s.is_active!==true||!s.expires_at||new Date(s.expires_at).getTime()<=Date.now()) return null;
  const {data:u,error:ue}=await supabase.from("app_users")
    .select("id,username,role,is_active,expires_at,line_display_name,line_user_id,can_access_qc")
    .eq("id",s.user_id).maybeSingle();
  if(ue) throw ue;
  return u||null;
}

async function approvedLegacyQcUser(lineUserId:string) {
  const {data,error}=await supabase.from("qc_access_requests")
    .select("line_user_id,line_display_name,requested_name,status")
    .eq("line_user_id",lineUserId)
    .eq("status","approved")
    .maybeSingle();
  if(error) throw error;
  if(!data) return null;
  return {
    id:null,
    username:data.requested_name || data.line_display_name || "QC User",
    role:"qc_user",
    is_active:true,
    expires_at:null,
    line_display_name:data.line_display_name,
    line_user_id:data.line_user_id,
    can_access_qc:true,
    source:"qc_access_requests"
  };
}

function validateAppUser(user:any){
  if(!user) return {ok:false,error:"AUTH_INVALID",status:401};
  if(user.is_active!==true) return {ok:false,error:"USER_DISABLED",status:403};
  if(user.expires_at&&new Date(user.expires_at).getTime()<=Date.now()) return {ok:false,error:"USER_EXPIRED",status:403};
  return {ok:true};
}

async function authenticate(req:Request){
  const token=bearer(req);
  if(!token) return {error:"AUTH_REQUIRED",status:401};

  const line=await lineIdentity(token);
  if(line){
    let user=await appUserByLine(line.profile.userId);
    if(!user) user=await approvedLegacyQcUser(line.profile.userId);
    if(user){
      const v=validateAppUser(user); if(!v.ok) return v;
      return {user:{...user,source:user.source||"app_users"},profile:line.profile,authMode:"line"};
    }
    return {user:null,profile:line.profile,authMode:"line",lineUnlinked:true};
  }

  const user=await appUserBySession(token);
  const v=validateAppUser(user); if(!v.ok) return v;
  return {user:{...user,source:"app_users"},profile:null,authMode:"session"};
}


export function canUse(user:any){
  if(!user||user.source!=="app_users") return false;
  const name=String(user.username||"").toLowerCase();
  return user.role==="admin"||name in STAFF_USERS;
}
export function displayName(user:any){
  const name=String(user?.username||"").toLowerCase();
  return STAFF_USERS[name]||(name==="admin"?"admin":String(user?.username||""));
}
// "2026-12-31" -> "31122569"
export function rawDate(iso:string){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);return m?m[3]+m[2]+String(+m[1]+543):"";}
export function remainingOf(r:any){return r?.remaining!=null?Number(r.remaining)||0:Math.max(0,(Number(r?.total_jobs)||0)-(Number(r?.done_jobs)||0));}
export function cleanReport(body:any){
  const out:Record<string,unknown>={};
  for(const k of (body?.new_jobs===undefined?OLD_FIELDS:FIELDS)){
    const v=Number(body?.[k]??0);
    if(!Number.isInteger(v)||v<0||v>1000000) throw new Error("INVALID_"+k.toUpperCase());
    out[k]=v;
  }
  out.note=typeof body?.note==="string"?body.note.trim().slice(0,1000):"";
  return out;
}
function reqDate(v:unknown){const s=String(v||"");if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||isNaN(Date.parse(s+"T00:00:00Z")))throw new Error("INVALID_DATE");return s;}
function reqSite(v:unknown){const s=String(v||"").trim();if(!/^[A-Z0-9_]{2,40}$/.test(s))throw new Error("INVALID_SITE");return s;}

Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
  if(req.method!=="POST") return json({error:"METHOD_NOT_ALLOWED"},405);
  try{
    const auth:any=await authenticate(req);
    if(auth?.error) return json({error:auth.error},auth.status||401);
    if(!canUse(auth.user)) return json({error:"DAILY_REPORT_ACCESS_DENIED"},403);
    const user=auth.user, body=await req.json().catch(()=>({})), action=body?.action;

    if(action==="list"){
      const date=reqDate(body?.date);
      const since=new Date(Date.parse(date+"T00:00:00Z")-120*86400000).toISOString().slice(0,10);
      const [rep,hist,log,img]=await Promise.all([
        supabase.from("daily_site_reports").select("*").eq("report_date",date),
        supabase.from("daily_site_reports").select("site_code,report_date,total_jobs,done_jobs,new_jobs,remaining,paid").lt("report_date",date).gte("report_date",since).order("report_date",{ascending:true}).limit(20000),
        supabase.from("daily_site_report_log").select("site_code,action,saved_by,saved_at").eq("report_date",date).order("saved_at",{ascending:true}).limit(5000),
        supabase.from("image_batches").select("site_code,ca_count,image_count,employee_name,uploaded_by_username").eq("raw_date",rawDate(date)).limit(10000),
      ]);
      if(rep.error)throw rep.error; if(hist.error)throw hist.error; if(log.error)throw log.error; if(img.error)throw img.error;
      const photos:Record<string,{cas:number,images:number,people:number}>={}, ppl:Record<string,Set<string>>={};
      for(const r of img.data||[]){
        const c=String(r.site_code||""); const p=photos[c]||(photos[c]={cas:0,images:0,people:0});
        p.cas+=Number(r.ca_count)||0; p.images+=Number(r.image_count)||0;
        (ppl[c]=ppl[c]||new Set()).add(String(r.employee_name||r.uploaded_by_username||"").trim());
      }
      for(const c in ppl) photos[c].people=ppl[c].size;
      return json({date,reports:rep.data||[],history:hist.data||[],logs:log.data||[],photos,me:{username:user.username,name:displayName(user)}});
    }

    if(action==="save"){
      const date=reqDate(body?.date), site=reqSite(body?.site_code), data=cleanReport(body), by=displayName(user), now=new Date().toISOString();
      const {data:old,error:oe}=await supabase.from("daily_site_reports").select("id").eq("report_date",date).eq("site_code",site).maybeSingle();
      if(oe)throw oe;
      if(body?.new_jobs!==undefined){
        // ยกมา = คงเหลือ of the site's previous report
        const {data:prev,error:pe}=await supabase.from("daily_site_reports").select("total_jobs,done_jobs,remaining").eq("site_code",site).lt("report_date",date).order("report_date",{ascending:false}).limit(1).maybeSingle();
        if(pe)throw pe;
        const carried=prev?remainingOf(prev):0, total=carried+Number(data.new_jobs), paid=total-Number(data.done_jobs)-Number(data.remaining);
        if(paid<0) throw new Error("INVALID_BALANCE");
        Object.assign(data,{carried_in:carried,total_jobs:total,paid});
      }
      let row;
      if(old){
        const r=await supabase.from("daily_site_reports").update({...data,updated_by:by,updated_at:now}).eq("id",old.id).select("*").single();
        if(r.error)throw r.error; row=r.data;
      }else{
        const r=await supabase.from("daily_site_reports").insert({report_date:date,site_code:site,...data,created_by:by,updated_by:by,created_at:now,updated_at:now}).select("*").single();
        if(r.error)throw r.error; row=r.data;
      }
      const l=await supabase.from("daily_site_report_log").insert({report_id:row.id,report_date:date,site_code:site,action:old?"edit":"create",saved_by:by,saved_at:now,data});
      if(l.error)throw l.error;
      return json({report:row});
    }
    return json({error:"UNKNOWN_ACTION"},400);
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    const status=message.startsWith("INVALID_")?400:500;
    console.error("daily-report-api",message);
    return json({error:status===500?"SERVER_ERROR":message},status);
  }
});
