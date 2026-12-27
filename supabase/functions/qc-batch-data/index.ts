import { createClient } from "npm:@supabase/supabase-js@2";
import { listBatchPhotos } from "../_shared/photo-store.ts";

const H={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const U=Deno.env.get("SUPABASE_URL")!,K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db=createClient(U,K,{auth:{persistSession:false,autoRefreshToken:false}});
const reply=(b:any,s=200)=>new Response(JSON.stringify(b),{status:s,headers:{...H,"Content-Type":"application/json"}});

function bearer(req:Request){const a=req.headers.get("Authorization")||"";const m=a.match(/^Bearer\s+(.+)$/i);return m?m[1].trim():"";}
function validUser(u:any){return !!u&&u.is_active===true&&u.can_access_qc===true&&(!u.expires_at||new Date(u.expires_at).getTime()>Date.now());}
async function auth(req:Request){
  const t=bearer(req);if(!t)return null;
  try{
    const p=await fetch("https://api.line.me/v2/profile",{headers:{Authorization:"Bearer "+t}});
    if(p.ok){
      const x=await p.json();
      const {data}=await db.from("app_users").select("id,username,role,is_active,expires_at,can_access_qc").eq("line_user_id",x.userId).maybeSingle();
      if(validUser(data))return {mode:"line",user:data};
      const {data:q}=await db.from("qc_access_requests").select("status").eq("line_user_id",x.userId).eq("status","approved").maybeSingle();
      if(q)return {mode:"line-legacy",user:{can_access_qc:true,is_active:true}};
    }
  }catch(_){ }
  const {data:s}=await db.from("app_sessions").select("user_id,expires_at,is_active").eq("token",t).maybeSingle();
  if(!s||s.is_active!==true||!s.expires_at||new Date(s.expires_at).getTime()<=Date.now())return null;
  const {data:u}=await db.from("app_users").select("id,username,role,is_active,expires_at,can_access_qc").eq("id",s.user_id).maybeSingle();
  return validUser(u)?{mode:"session",user:u}:null;
}
function seg(v:any){const s=String(v||"");if(!/^[A-Za-z0-9_-]+$/.test(s))throw new Error("INVALID_SEGMENT");return s;}
function validCoord(lat:any,lng:any){const a=Number(lat),b=Number(lng);return Number.isFinite(a)&&Number.isFinite(b)&&!(a===0&&b===0)&&Math.abs(a)<=90&&Math.abs(b)<=180;}
function stem(v:any){return String(v||"").replace(/\.[^.]+$/,'').toLowerCase();}

Deno.serve(async(req)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:H});
  if(req.method!=="POST")return reply({error:"METHOD"},405);
  try{
    if(!await auth(req))return reply({error:"ACCESS_DENIED"},403);
    const b=await req.json();
    const site=seg(b.siteCode),date=seg(b.rawDate),batch=seg(b.batchId),folder=`${site}/${date}/${batch}`;

    // Photos come from image_search_index (they may already live in R2 only);
    // storage.list stays as the fallback for batches the index does not know.
    let files:any[]|null=await listBatchPhotos(db,site,date,batch);
    if(!files){
      const {data,error:fe}=await db.storage.from("insx-images").list(folder,{limit:1000,offset:0,sortBy:{column:"name",order:"asc"}});
      if(fe)throw fe;
      files=data||[];
    }
    const imgs=(files||[]).filter((x:any)=>x?.name&&!String(x.name).endsWith("/")).map((x:any)=>{
      const m=String(x.name).match(/^INSx(\d+)_/i);
      return {name:x.name,ca:m?.[1]||"",objectPath:`${folder}/${x.name}`};
    });
    const cas=[...new Set(imgs.map((x:any)=>x.ca).filter(Boolean))];

    const notice:any[]=[];
    const meters:any[]=[];
    for(let i=0;i<cas.length;i+=100){
      const part=cas.slice(i,i+100);
      const [n,c]=await Promise.all([
        db.from("image_work_locations")
          .select("ca_number,actual_latitude,actual_longitude,event_datetime,photo_datetime,source_photo_name,source_photo_stem,source_file,source_site_code,source_batch_id,created_at,match_status,matched_site_code,matched_batch_id,matched_object_path")
          .in("ca_number",part)
          .not("actual_latitude","is",null)
          .not("actual_longitude","is",null)
          .order("event_datetime",{ascending:false,nullsFirst:false})
          .order("created_at",{ascending:false}),
        db.from("customers")
          .select("ca,pea_no,mru,name,address,installation,latitude,longitude,google_map,site_id,updated_at")
          .in("ca",part)
      ]);
      if(n.error)throw n.error;
      if(c.error)throw c.error;
      notice.push(...(n.data||[]));
      meters.push(...(c.data||[]));
    }

    const byCa:any={};
    for(const x of notice){
      if(!validCoord(x.actual_latitude,x.actual_longitude))continue;
      (byCa[x.ca_number] ||= []).push(x);
    }
    const meterByCa:any={};
    for(const x of meters){
      const ca=String(x.ca||"");
      if(!ca||meterByCa[ca])continue;
      if(validCoord(x.latitude,x.longitude))meterByCa[ca]=x;
    }

    function chooseNotice(img:any){
      const rows=byCa[img.ca]||[];
      if(!rows.length)return {row:null,type:"none"};
      const exact=rows.find((x:any)=>String(x.matched_object_path||"")===img.objectPath);
      if(exact)return {row:exact,type:"exact_object"};
      const batchMatch=rows.find((x:any)=>String(x.matched_site_code||"")===site&&String(x.matched_batch_id||"")===batch);
      if(batchMatch)return {row:batchMatch,type:"matched_batch"};
      const imgStem=stem(img.name);
      const nameMatch=rows.find((x:any)=>stem(x.source_photo_name)===imgStem||stem(x.source_photo_stem)===imgStem);
      if(nameMatch)return {row:nameMatch,type:"photo_name"};
      const sourceBatch=rows.find((x:any)=>String(x.source_site_code||"")===site&&String(x.source_batch_id||"")===batch);
      if(sourceBatch)return {row:sourceBatch,type:"source_batch"};
      // Preserve the old QC behavior: if an exact batch link is unavailable,
      // show the latest valid work/notice coordinate for the same CA.
      return {row:rows[0],type:"ca_latest_fallback"};
    }

    const coordMap:any={};
    for(const img of imgs){
      if(!img.ca)continue;
      if(coordMap[img.ca])continue;
      const picked=chooseNotice(img);
      coordMap[img.ca]={
        ca:img.ca,
        notice:picked.row||null,
        meter:meterByCa[img.ca]||null,
        route:null,
        notice_match_type:picked.type
      };
    }

    return reply({
      version:6,
      images:imgs,
      coordinates:cas.map(ca=>coordMap[ca]||{ca,notice:null,meter:meterByCa[ca]||null,route:null,notice_match_type:"none"})
    });
  }catch(e){return reply({error:"SERVER_ERROR",detail:String((e as any)?.message||e)},500)}
});
