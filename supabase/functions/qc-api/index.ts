import { createClient } from "npm:@supabase/supabase-js@2";
import { r2ConfigFromEnv } from "../_shared/r2.ts";
import { listBatchPhotos, signedPhotoUrl } from "../_shared/photo-store.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "insx-images";
const EXPECTED_LINE_CHANNEL_ID = "2011407195";
const R2 = r2ConfigFromEnv((k) => Deno.env.get(k));

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession:false, autoRefreshToken:false }
});

function json(body: unknown, status=200) {
  return new Response(JSON.stringify(body), {
    status,
    headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8"}
  });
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

async function registrationStatus(lineUserId:string) {
  const {data,error}=await supabase.from("qc_access_requests")
    .select("id,status,requested_at,reviewed_at,note,line_display_name,requested_name")
    .eq("line_user_id",lineUserId).maybeSingle();
  if(error) throw error;
  return data || null;
}

function reqText(v:unknown,n:string){
  if(typeof v!=="string"||!v.trim()) throw new Error("INVALID_"+n.toUpperCase());
  return v.trim();
}
function optionalText(v:unknown,max=120){return typeof v==="string"?v.trim().slice(0,max):"";}
function safeSegment(v:unknown,n:string){const s=reqText(v,n);if(!/^[A-Za-z0-9_-]+$/.test(s))throw new Error("INVALID_"+n.toUpperCase());return s;}
function safeRequestId(v:unknown){const n=Number(v);if(!Number.isSafeInteger(n)||n<=0)throw new Error("INVALID_REQUEST_ID");return n;}
function requireAdmin(user:any){if(!user||user.source!=="app_users"||user.role!=="admin")throw new Error("ADMIN_ACCESS_DENIED");}
function requireQc(user:any){if(!user||user.can_access_qc!==true)throw new Error("QC_ACCESS_DENIED");}

Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:corsHeaders});
  if(req.method!=="POST") return json({error:"METHOD_NOT_ALLOWED"},405);
  try{
    const auth:any=await authenticate(req);
    if(auth?.error) return json({error:auth.error},auth.status||401);
    const body=await req.json().catch(()=>({}));
    const action=body?.action;
    const user=auth.user;
    const profile=auth.profile;

    if(action==="registration-status"){
      if(user&&user.can_access_qc===true){
        return json({allowed:true,registration_status:"approved",username:user.username,display_name:user.line_display_name||profile?.displayName||user.username||"",user_role:user.role||"user",auth_mode:auth.authMode});
      }
      if(auth.authMode!=="line"||!profile?.userId) return json({allowed:false,registration_status:"not_registered",auth_mode:auth.authMode});
      const request=await registrationStatus(profile.userId);
      return json({allowed:false,registration_status:request?.status||"not_registered",requested_at:request?.requested_at||null,reviewed_at:request?.reviewed_at||null,note:request?.note||null,display_name:profile.displayName||"",auth_mode:"line"});
    }

    if(action==="register"){
      if(auth.authMode!=="line"||!profile?.userId) return json({error:"LINE_REQUIRED_FOR_REGISTRATION"},400);
      if(user&&user.can_access_qc===true) return json({allowed:true,registration_status:"approved"});
      const requestedName=optionalText(body?.requestedName,120)||optionalText(profile.displayName,120);
      const displayName=optionalText(profile.displayName,120);
      const existing=await registrationStatus(profile.userId);
      if(existing?.status==="approved") return json({allowed:true,registration_status:"approved"});
      const payload:any={line_user_id:profile.userId,line_display_name:displayName,requested_name:requestedName,status:"pending",requested_at:new Date().toISOString(),reviewed_at:null,reviewed_by:null,note:null};
      const {error}=await supabase.from("qc_access_requests").upsert(payload,{onConflict:"line_user_id"});
      if(error) throw error;
      return json({allowed:false,registration_status:"pending"});
    }

    if(action==="admin-requests"||action==="admin-users"||action==="admin-approve"||action==="admin-reject"||action==="admin-revoke") requireAdmin(user);

    if(action==="admin-requests"){
      const status=optionalText(body?.status,20)||"pending";
      if(!["pending","approved","rejected","all"].includes(status))throw new Error("INVALID_STATUS");
      let q=supabase.from("qc_access_requests").select("id,line_display_name,requested_name,status,requested_at,reviewed_at,reviewed_by,note").order("requested_at",{ascending:false});
      if(status!=="all")q=q.eq("status",status);const {data,error}=await q;if(error)throw error;return json({requests:data||[]});
    }
    if(action==="admin-users"){
      const {data,error}=await supabase.from("qc_access_requests").select("id,line_display_name,requested_name,status,requested_at,reviewed_at,reviewed_by,note").eq("status","approved").order("reviewed_at",{ascending:false});if(error)throw error;return json({users:data||[]});
    }
    if(action==="admin-approve"||action==="admin-reject"||action==="admin-revoke"){
      const requestId=safeRequestId(body?.requestId);const note=optionalText(body?.note,250);const now=new Date().toISOString();
      const {data:target,error:targetError}=await supabase.from("qc_access_requests").select("id,status").eq("id",requestId).maybeSingle();if(targetError)throw targetError;if(!target)return json({error:"REQUEST_NOT_FOUND"},404);
      if(action==="admin-revoke"&&target.status!=="approved")return json({error:"REQUEST_NOT_APPROVED"},409);
      const status=action==="admin-approve"?"approved":"rejected";
      const finalNote=action==="admin-revoke"?(note||"สิทธิ์เข้าใช้งาน QC ถูกถอนโดยผู้ดูแล"):(note||null);
      const {error}=await supabase.from("qc_access_requests").update({status,reviewed_at:now,reviewed_by:user.username||"admin",note:finalNote}).eq("id",requestId);if(error)throw error;
      return json({ok:true,request_id:requestId,status});
    }

    requireQc(user);
    if(action==="access") return json({allowed:true,username:user.username,display_name:user.line_display_name||profile?.displayName||user.username||"",user_role:user.role||"user",auth_mode:auth.authMode});
    if(action==="sites"){
      const {data,error}=await supabase.from("image_batches").select("site_code,site_name,created_at").order("created_at",{ascending:false}).limit(5000);
      if(error)throw error;
      const seen=new Map<string,{site_code:string,site_name:string}>();
      for(const row of data||[]){
        const code=String((row as any)?.site_code||"").trim();
        if(!code||seen.has(code))continue;
        seen.set(code,{site_code:code,site_name:String((row as any)?.site_name||code).trim()||code});
      }
      const sites=[...seen.values()].sort((a,b)=>a.site_name.localeCompare(b.site_name,"th"));
      return json({sites});
    }
    if(action==="site-logins"){
      // Credentials for the sites' own systems; QC users only (requireQc above). Never cached.
      const {data,error}=await supabase.from("qc_site_logins").select("site_code,office_name,login_username,login_password,sort_order").eq("is_active",true).order("site_code").order("sort_order");
      if(error)throw error;
      const logins=(data||[]).map((r:any)=>({site_code:r.site_code,office_name:r.office_name||null,login_username:r.login_username,login_password:r.login_password}));
      return new Response(JSON.stringify({logins}),{status:200,headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    }
    if(action==="batches"){
      const siteCode=safeSegment(body?.siteCode,"siteCode");
      const {data,error}=await supabase.from("image_batches").select("batch_id,site_code,site_name,raw_date,image_count,ca_count,status,created_at").eq("site_code",siteCode).order("created_at",{ascending:false});if(error)throw error;return json({batches:data||[]});
    }
    if(action==="daily-summary"){
      // เมนูสรุปงานรายวัน: batches whose work date (raw_date ddMMyyyy, Buddhist year) is `date` or one of the `days` before it,
      // so the page can list who sent today and who sent recently but not today.
      const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(body?.date||""));if(!m)throw new Error("INVALID_DATE");
      const days=Math.max(0,Math.min(14,Math.floor(Number(body?.days??7))||0));
      const base=Date.UTC(+m[1],+m[2]-1,+m[3]);const rawDates:string[]=[];
      for(let i=0;i<=days;i++){const d=new Date(base-i*86400000);rawDates.push(String(d.getUTCDate()).padStart(2,"0")+String(d.getUTCMonth()+1).padStart(2,"0")+String(d.getUTCFullYear()+543));}
      const {data,error}=await supabase.from("image_batches").select("batch_id,site_code,site_name,raw_date,image_count,ca_count,status,employee_name,uploaded_by_username,created_at").in("raw_date",rawDates).order("created_at",{ascending:true}).limit(10000);
      if(error)throw error;
      return new Response(JSON.stringify({date:m[0],raw_dates:rawDates,rows:data||[]}),{status:200,headers:{...corsHeaders,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
    }
    if(action==="images"){
      const siteCode=safeSegment(body?.siteCode,"siteCode"),rawDate=safeSegment(body?.rawDate,"rawDate"),batchId=safeSegment(body?.batchId,"batchId");const folder=`${siteCode}/${rawDate}/${batchId}`;
      const indexed=await listBatchPhotos(supabase,siteCode,rawDate,batchId);if(indexed)return json({files:indexed});
      const {data,error}=await supabase.storage.from(BUCKET).list(folder,{limit:1000,offset:0,sortBy:{column:"name",order:"asc"}});if(error)throw error;return json({files:(data||[]).filter(x=>x?.name&&!String(x.name).endsWith("/")).map(x=>({name:x.name,objectPath:`${folder}/${x.name}`}))});
    }
    if(action==="signed-url"){
      const objectPath=reqText(body?.objectPath,"objectPath");if(objectPath.includes("..")||objectPath.startsWith("/")||objectPath.includes("\\"))throw new Error("INVALID_OBJECT_PATH");
      const parts=objectPath.split("/");if(parts.length!==4)throw new Error("INVALID_OBJECT_PATH");const [siteCode,rawDate,batchId,fileName]=parts;safeSegment(siteCode,"siteCode");safeSegment(rawDate,"rawDate");safeSegment(batchId,"batchId");if(!/^INSx\d+_[0-9]{8}_[0-9]{6}\.(jpg|jpeg|png)$/i.test(fileName))throw new Error("INVALID_IMAGE_NAME");
      const {data:batch,error:batchError}=await supabase.from("image_batches").select("batch_id").eq("batch_id",batchId).eq("site_code",siteCode).eq("raw_date",rawDate).maybeSingle();if(batchError)throw batchError;if(!batch)return json({error:"BATCH_NOT_FOUND"},404);
      const link=await signedPhotoUrl(supabase,R2,objectPath);return json({signedUrl:link.signedUrl,expiresIn:link.expiresIn});
    }
    return json({error:"UNKNOWN_ACTION"},400);
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    const status=message==="ADMIN_ACCESS_DENIED"||message==="QC_ACCESS_DENIED"?403:message==="REQUEST_NOT_APPROVED"?409:message.startsWith("INVALID_")?400:500;
    console.error("qc-api",message);
    return json({error:status===500?"SERVER_ERROR":message},status);
  }
});
