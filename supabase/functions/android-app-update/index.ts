// Update prompt for the employee Android app. Only builds up to 6.16.x call this
// (6.20+ source has no update check). Deployed to Supabase separately from Vercel.
const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0"
};

Deno.serve((req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "METHOD_NOT_ALLOWED" }), { status: 405, headers });
  }
  return new Response(JSON.stringify({
    version_code: 62400,
    version_name: "6.22.0",
    title: "มีแอป Divergent เวอร์ชันใหม่",
    message: "เวอร์ชัน 6.22.0 มีไซด์งานใหม่ปี 2570 ครบ 31 ไซด์ กรุณาอัปเดตแอป (ส่งงานที่ค้างให้หมดก่อนอัปเดต)",
    download_url: "https://github.com/iranus95-eng/divergent-image-qc/releases/download/v6.22.0-test-7/app-release.apk",
    force_update: false,
    published_at: "2026-12-31T00:30:00Z"
  }), { status: 200, headers });
});
