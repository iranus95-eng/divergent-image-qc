/* สรุปงานรายวัน (2026-12-31)
 * Every evening the staff fill one report per site: 1 งานของวันนี้, 2 ทำได้, 3 คงเหลือ (= 1 − 2), 4 งานเหลือง / งานแดง,
 * 5 คนวิ่งงาน, 6 ป่วย / ลา, 7 หมายเหตุ. The first page lists every site as a row, grouped by the staff who looks after it,
 * with a total row per staff and for all sites (8). Clicking a row opens that site's form: saved reports are locked
 * until "แก้ไข"; every save is kept in a history list. "ทำได้" and "คนวิ่งงาน" are pre-filled from the photos sent
 * for that work date. Data: edge function daily-report-api (tables daily_site_reports, daily_site_report_log).
 * Menu: the main admin, role=admin users and the 5 staff (STAFF_GROUPS usernames).
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- pure helpers (also used by tests/daily-summary.cjs)
  // Sites by responsible staff, in the order the user gave (2026-12-31). Codes = QC site codes (#siteSelect).
  var STAFF_GROUPS = [
    { name: 'พี่อ้น', user: 'staffaon', sites: ['KHONKAEN', 'BANPHAI', 'PHON', 'KRANUAN', 'NONGSONGHONG', 'BANFANG'] },
    { name: 'พี่อุ๊', user: 'staffau', sites: ['CHAIYAPHUM', 'CHUMPHAE', 'PHUWIANG', 'MANCHAKHIRI', 'NONGRUEA'] },
    { name: 'อาทิตย์', user: 'staffarthit', sites: ['SANGKHA', 'THATUM', 'SATUEK', 'NANGRONG', 'LAHANSAI', 'BANKRUAT'] },
    { name: 'แม็ค', user: 'staffmac', sites: ['PHUTTHAISONG', 'PRAKHONCHAI', 'KHONBURI', 'PAKTHONGCHAI', 'CHAKKARAT', 'PHIMAI', 'PAKCHONG'] },
    { name: 'BB', user: 'staffbb', sites: ['NONGBUNMAK', 'BUAYAI', 'SUNGNOEN', 'CHOKCHAI', 'KORAT3', 'AMNATCHAROEN', 'YASOTHON'] }
  ];
  // names the user uses for a few sites
  var SITE_LABELS = { NANGRONG: 'นางรอง-ปะคำ', KORAT3: 'นม.3', MANCHAKHIRI: 'มัญจาคีรี' };
  var FIELDS = ['total_jobs', 'done_jobs', 'yellow_jobs', 'red_jobs', 'workers', 'sick', 'leave', 'resigned', 'short_staff'];
  var TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var NOTE_TAGS = ['ฝนตก', 'รถเสีย', 'คนป่วย/ลา', 'ระบบ/แอปมีปัญหา', 'หาบ้านไม่เจอ', 'สุนัขดุ / เข้าบ้านไม่ได้', 'มือถือเสีย'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Number(v) || 0; }
  function num(v) { return n(v).toLocaleString('en-US'); }
  function bangkokToday(now) { return new Date((now == null ? Date.now() : now) + 7 * 3600 * 1000).toISOString().slice(0, 10); }
  function addDays(iso, d) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + d * 86400000).toISOString().slice(0, 10); }
  function thDate(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' ' + TH_MONTHS[+m[2] - 1] + ' ' + String(+m[1] + 543).slice(-2) : ''; }
  function bkkTime(ts) { var t = Date.parse(ts); return isNaN(t) ? '' : new Date(t + 7 * 3600 * 1000).toISOString().slice(11, 16); }
  function shortSite(name) { return String(name || '').replace(/^การไฟฟ้าส่วนภูมิภาค/, '').replace(/^(สาขา|อำเภอ|จังหวัด)/, '').trim(); }
  function staffOf(code) { for (var i = 0; i < STAFF_GROUPS.length; i++) if (STAFF_GROUPS[i].sites.indexOf(code) >= 0) return STAFF_GROUPS[i].name; return ''; }
  function isStaffUser(username) { var u = String(username || '').toLowerCase(); return STAFF_GROUPS.some(function (g) { return g.user === u; }); }
  // totals of the reports of these site codes (sites without a report count 0)
  function sumReports(codes, reports) {
    var t = { sites: codes.length, sent: 0 };
    FIELDS.forEach(function (k) { t[k] = 0; });
    codes.forEach(function (c) { var r = reports[c]; if (!r) return; t.sent++; FIELDS.forEach(function (k) { t[k] += n(r[k]); }); });
    t.left = Math.max(0, t.total_jobs - t.done_jobs);
    return t;
  }
  function percent(done, total) { return total ? Math.round(done / total * 100) : 0; }
  // text to paste in a LINE group
  function lineText(date, reports, label, asOf) {
    var all = [], lines = [];
    STAFF_GROUPS.forEach(function (g) { all = all.concat(g.sites); });
    var T = sumReports(all, reports);
    lines.push('📋 สรุปงานประจำวันที่ ' + thDate(date) + (asOf ? ' (ข้อมูล ณ ' + asOf + ' น.)' : ''));
    lines.push('ส่งรายงาน ' + T.sent + '/' + T.sites + ' ไซด์');
    lines.push('งานวันนี้ ' + num(T.total_jobs) + ' · ทำได้ ' + num(T.done_jobs) + ' (' + percent(T.done_jobs, T.total_jobs) + '%) · คงเหลือ ' + num(T.left));
    lines.push('🟡 เหลือง ' + num(T.yellow_jobs) + ' · 🔴 แดง ' + num(T.red_jobs));
    lines.push('👷 คนวิ่งงาน ' + num(T.workers) + ' · ป่วย ' + num(T.sick) + ' · ลา ' + num(T.leave) + ' · ลาออก ' + num(T.resigned) + ' · ขาด ' + num(T.short_staff));
    STAFF_GROUPS.forEach(function (g) {
      var t = sumReports(g.sites, reports);
      lines.push('', '【' + g.name + '】 ส่ง ' + t.sent + '/' + t.sites + ' · ทำได้ ' + num(t.done_jobs) + '/' + num(t.total_jobs) + ' · แดง ' + num(t.red_jobs));
      g.sites.forEach(function (c) { var r = reports[c]; if (r && r.note) lines.push('⚠ ' + label(c) + ': ' + r.note); });
      var miss = g.sites.filter(function (c) { return !reports[c]; });
      if (miss.length) lines.push('❌ ยังไม่ส่ง: ' + miss.map(label).join(', '));
    });
    return lines.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { STAFF_GROUPS: STAFF_GROUPS, FIELDS: FIELDS, bangkokToday: bangkokToday, addDays: addDays, thDate: thDate, bkkTime: bkkTime, shortSite: shortSite, staffOf: staffOf, isStaffUser: isStaffUser, sumReports: sumReports, percent: percent, lineText: lineText };
    return;
  }

  // ---------------------------------------------------------------- page
  var API = 'https://neauzvqroaszvqffahkv.functions.supabase.co/daily-report-api';
  var st = { date: '', view: 'list', site: '', editing: false, reports: {}, logs: {}, photos: {}, me: null, loaded: false, loading: false, saving: false, err: '', filter: 'all', staff: '', loadedAt: 0 };
  var timer = 0;

  function siteName(code) {
    if (SITE_LABELS[code]) return SITE_LABELS[code];
    var sel = document.getElementById('siteSelect'), o = sel && Array.prototype.filter.call(sel.options, function (x) { return x.value === code; })[0];
    return o ? shortSite(o.text) : code;
  }
  async function api(action, payload) {
    var token = typeof window.getBestDataToken === 'function' ? await window.getBestDataToken() : '';
    if (!token) throw new Error('กรุณาเข้าสู่ระบบใหม่');
    var r = await fetch(API, { method: 'POST', headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ action: action }, payload || {})) });
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok) {
      var msg = j.error || ('HTTP ' + r.status);
      if (msg === 'DAILY_REPORT_ACCESS_DENIED') msg = 'บัญชีนี้ยังไม่มีสิทธิ์ใช้เมนูสรุปงานรายวัน';
      throw new Error(msg);
    }
    return j;
  }

  function style() {
    if (document.getElementById('dailySummaryStyle')) return;
    var s = document.createElement('style'); s.id = 'dailySummaryStyle';
    s.textContent = [
      '#dailySummaryWorkspace{color:#2e1a4d}',
      '#dailySummaryWorkspace .ds-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 14px}',
      '#dailySummaryWorkspace .ds-bar input,#dailySummaryWorkspace .ds-bar select{font-weight:600;font-size:15px;padding:8px 10px;border:1px solid #d8c9ee;border-radius:10px;background:#fff;color:#2e1a4d;min-height:42px;width:auto!important;flex:0 0 auto}',
      '#dailySummaryWorkspace .ds-bar>input,#dailySummaryWorkspace .ds-bar>select,#dailySummaryWorkspace .ds-bar>button{margin:0!important;box-sizing:border-box!important;height:42px!important;min-height:42px!important;padding-top:0!important;padding-bottom:0!important;line-height:normal!important;vertical-align:middle;align-self:center}',
      '#dailySummaryWorkspace .ds-btn{font-weight:700;border:1px solid #d8c9ee;background:#fff;color:#5b2ea6;border-radius:10px;padding:8px 13px;cursor:pointer;min-height:42px}',
      '#dailySummaryWorkspace .ds-btn.pri{background:linear-gradient(135deg,#6531b4,#8952d4);border:0;color:#fff}',
      '#dailySummaryWorkspace .ds-btn:disabled{opacity:.5;cursor:default}',
      '.ds-asof{color:#7b6a93;font-size:13px;margin-left:auto}',
      '.ds-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}',
      '.ds-kpi{background:#fff;border:1px solid #eadff8;border-radius:14px;padding:11px 14px}.ds-kpi span{display:block;color:#6f5f88;font-size:13px}',
      '.ds-kpi b{font-size:26px;line-height:1.15}.ds-kpi small{color:#8a7aa3;margin-left:4px;font-size:13px}',
      '.ds-kpi.y b{color:#b07d00}.ds-kpi.r b{color:#d93025}.ds-kpi.g b{color:#1e8449}',
      '.ds-scroll{overflow-x:auto;border:1px solid #eadff8;border-radius:14px;background:#fff}',
      '.ds-t{width:100%;border-collapse:collapse;font-size:14px}',
      '.ds-t th,.ds-t td{padding:8px 10px;border-bottom:1px solid #f0e9fa;text-align:right;white-space:nowrap}',
      '.ds-t th{background:#f6f1fd;color:#5b4380;font-size:13px}.ds-t .nm{text-align:left}',
      '.ds-t td.note{text-align:left;white-space:normal;min-width:200px;color:#5b4a73;font-size:13px}',
      '.ds-t tr.site{cursor:pointer}.ds-t tr.site:hover td{background:#fbf8ff}.ds-t tr.miss td{color:#a99cbc}',
      '.ds-t tr.staff td{background:#efe6fb;color:#4b2486;font-weight:800;text-align:left;border-top:2px solid #d8c9ee}',
      '.ds-t tr.sub td{background:#f8f4fe;font-weight:800;color:#4b2486}',
      '.ds-t tr.sum td{background:#2b1747;color:#fff;font-weight:800;border:0}',
      '.ds-pill{display:inline-block;border-radius:999px;padding:1px 8px;font-size:12px;font-weight:800}',
      '.ds-pill.y{background:#fff3cc;color:#8a6200}.ds-pill.r{background:#fde4e2;color:#b3261e}.ds-pill.ok{background:#e3f6ea;color:#1e8449}.ds-pill.no{background:#eee;color:#777}',
      '.ds-prog{display:inline-block;width:56px;height:7px;border-radius:9px;background:#eee;vertical-align:middle;margin-left:6px;overflow:hidden}.ds-prog i{display:block;height:100%;background:#1e8449}',
      '.ds-err{background:#fde8e6;color:#922;border-radius:10px;padding:10px 12px;margin-bottom:10px}',
      '.ds-note{color:#7b6a93;font-size:13px;margin-top:10px}',
      '.ds-form{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:16px}',
      '.ds-card{background:#fff;border:1px solid #eadff8;border-radius:16px;padding:18px}',
      '.ds-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
      '.ds-f label{display:block;font-weight:700;font-size:14px;margin-bottom:4px}.ds-f label em{font-style:normal;color:#6531b4;margin-right:4px}',
      '.ds-f input,.ds-f textarea{width:100%;box-sizing:border-box;font-weight:700;font-size:19px;padding:9px 12px;border:1px solid #d8c9ee;border-radius:10px;color:#2e1a4d;background:#fff}',
      '.ds-f textarea{font-weight:400;font-size:15px;line-height:1.5;min-height:90px;resize:vertical}',
      '.ds-f .hint{font-size:12px;color:#7b6a93;margin-top:3px}',
      '#dailySummaryWorkspace .ds-f.auto input{background:#f6f1fd!important}#dailySummaryWorkspace .ds-f.yel input{border-color:#f0c64a!important;background:#fffbea!important}#dailySummaryWorkspace .ds-f.red input{border-color:#ef9a94!important;background:#fff5f4!important}',
      '.ds-wide{grid-column:1/-1}',
      '.ds-tags{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.ds-tags button{font-weight:600;font-size:13px;border:1px solid #d8c9ee;background:#fff;color:#5b4380;border-radius:999px;padding:5px 10px;cursor:pointer}',
      '#dailySummaryWorkspace .ds-ro input,#dailySummaryWorkspace .ds-ro textarea{background:#faf8fd!important;border-color:#eee6f7!important}.ds-ro .ds-tags{display:none}',
      '.ds-lock{background:#f6f1fd;border-radius:10px;padding:8px 12px;margin-bottom:12px;color:#5b4380;font-size:14px;font-weight:600}',
      '.ds-mini div{display:flex;justify-content:space-between;border-bottom:1px dashed #eadff8;padding:6px 0}.ds-mini b{font-size:17px}',
      '.ds-big{font-size:42px;font-weight:800;line-height:1;color:#1e8449}',
      '.ds-hist{margin-top:14px;border-top:1px solid #eadff8;padding-top:10px;font-size:13px;color:#7b6a93}.ds-hist b{color:#2e1a4d}',
      '.ds-cards{display:none}',
      '@media(max-width:900px){.ds-form{grid-template-columns:minmax(0,1fr)}}',
      '@media(max-width:700px){',
      '#dailySummaryWorkspace{padding:12px!important}#dailySummaryWorkspace .workspace-title{margin-bottom:8px}',
      '.ds-scroll{display:none}.ds-cards{display:grid;gap:8px}',
      '#dailySummaryWorkspace .ds-bar{gap:6px}#dailySummaryWorkspace .ds-bar select{flex:1 1 40%!important;min-width:0}#dailySummaryWorkspace .ds-bar input[type=date]{flex:1 1 auto!important}',
      '#dailySummaryWorkspace .ds-bar .ds-btn.pri{flex:1 1 100%!important}.ds-asof{margin-left:0;width:100%}',
      '.ds-kpis{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.ds-kpi{padding:9px 11px}.ds-kpi b{font-size:22px}.ds-kpi small{display:block;margin:0}',
      '.ds-mstaff{display:flex;justify-content:space-between;align-items:center;background:#efe6fb;color:#4b2486;font-weight:800;border-radius:12px;padding:9px 12px;margin-top:8px}.ds-mstaff span{font-size:13px}',
      '.ds-mcard{display:block;width:100%;text-align:left;background:#fff;border:1px solid #eadff8;border-radius:14px;padding:11px 12px;font:inherit;color:#2e1a4d;cursor:pointer}',
      '.ds-mcard.miss{background:#fbfafd;color:#8a7aa3}.ds-mcard:active{background:#f6f1fd}',
      '.ds-mhead{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px}.ds-mhead b{font-size:17px}',
      '.ds-mnums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 8px}.ds-mnums span{font-size:12px;color:#7b6a93}.ds-mnums b{display:block;font-size:17px;color:#2e1a4d}',
      '.ds-mnums .y b{color:#b07d00}.ds-mnums .r b{color:#d93025}',
      '.ds-mnote{font-size:13px;margin-top:6px;color:#6f5f88}.ds-mleave{font-size:12px;color:#7b6a93;margin-top:4px}',
      '.ds-msub{background:#f8f4fe;border-radius:12px;padding:9px 12px;color:#4b2486}.ds-msub>b{display:block;margin-bottom:4px}',
      '.ds-mtotal{background:#2b1747;color:#fff;border-radius:14px;padding:11px 12px;margin-top:6px}.ds-mtotal>b{display:block;margin-bottom:6px}.ds-mtotal .ds-mnums span,.ds-mtotal .ds-mnums b,.ds-mtotal .ds-mleave{color:#fff}',
      '.ds-card{padding:13px}.ds-grid{gap:10px}',
      '#dailySummaryWorkspace .ds-f input{font-size:22px;min-height:52px;padding:8px 12px}#dailySummaryWorkspace .ds-f textarea{font-size:16px}',
      '.ds-f label{font-size:13px}.ds-tags button{padding:8px 12px;font-size:14px}',
      '.ds-actions{position:sticky;bottom:calc(64px + env(safe-area-inset-bottom));z-index:5;background:#fff;margin:14px -13px -13px!important;padding:10px 13px;border-top:1px solid #eadff8;border-radius:0 0 16px 16px;box-shadow:0 -6px 16px rgba(53,26,85,.08)}',
      '.ds-actions .ds-btn{flex:1 1 auto!important;height:50px!important;min-height:50px!important;font-size:16px}.ds-actions span{width:100%;text-align:center}',
      '.ds-big{font-size:34px}',
      '}',
      '.ds-t td{vertical-align:middle}'
    ].join('\n');
    document.head.appendChild(s);
  }

  function page() {
    var w = document.getElementById('dailySummaryWorkspace');
    if (w) return w;
    var qc = document.getElementById('qcWorkspace');
    w = document.createElement('div');
    w.className = 'card'; w.id = 'dailySummaryWorkspace'; w.style.display = 'none';
    w.addEventListener('click', onClick);
    w.addEventListener('change', onChange);
    w.addEventListener('input', onInput);
    w.addEventListener('submit', onSubmit);
    if (qc && qc.parentNode) qc.parentNode.insertBefore(w, qc.nextSibling); else (document.querySelector('.main-shell') || document.body).appendChild(w);
    return w;
  }

  function head(sub) {
    return '<div class="workspace-title"><div class="workspace-copy"><h2>สรุปงานรายวัน</h2><p>' + esc(sub) + '</p></div>' +
      '<div class="workspace-badge">' + esc(thDate(st.date)) + '</div></div>';
  }
  function kpi(label, value, sub, cls) { return '<div class="ds-kpi ' + (cls || '') + '"><span>' + esc(label) + '</span><b>' + value + '</b><small>' + sub + '</small></div>'; }
  function cells(t, extra) {
    return '<td>' + num(t.total_jobs) + '</td><td>' + num(t.done_jobs) + '</td><td>' + num(t.left) + '</td><td>' + num(t.yellow_jobs) + '</td><td>' + num(t.red_jobs) + '</td>' +
      '<td>' + num(t.workers) + '</td><td>' + num(t.sick) + '</td><td>' + num(t.leave) + '</td><td>' + num(t.resigned) + '</td><td>' + num(t.short_staff) + '</td><td class="note">' + (extra || '') + '</td>';
  }

  function renderList() {
    var isToday = st.date === bangkokToday();
    var h = head('ทุกไซด์ในหน้าเดียว เรียงตามสตาฟที่ดูแล กดที่ไซด์เพื่อกรอกหรือดูรายละเอียด');
    h += '<div class="ds-bar"><button class="ds-btn" data-ds="prev" title="วันก่อนหน้า">◀</button>' +
      '<input type="date" data-ds="date" value="' + esc(st.date) + '" max="' + esc(bangkokToday()) + '" aria-label="วันที่">' +
      '<button class="ds-btn" data-ds="next" title="วันถัดไป"' + (isToday ? ' disabled' : '') + '>▶</button>' +
      (isToday ? '' : '<button class="ds-btn" data-ds="today">วันนี้</button>') +
      '<select data-ds="filter" aria-label="กรอง"><option value="all">ทุกไซด์</option><option value="miss">ยังไม่ส่งรายงาน</option><option value="prob">มีงานแดง / มีหมายเหตุ</option></select>' +
      '<select data-ds="staff" aria-label="สตาฟ"><option value="">สตาฟทุกคน</option>' + STAFF_GROUPS.map(function (g) { return '<option>' + esc(g.name) + '</option>'; }).join('') + '</select>' +
      '<button class="ds-btn" data-ds="reload">↻ รีเฟรช</button>' +
      '<button class="ds-btn pri" data-ds="copy"' + (st.loaded ? '' : ' disabled') + '>📋 คัดลอกสรุปส่ง LINE</button>' +
      '<span class="ds-asof">' + (st.loading ? 'กำลังโหลด…' : st.loadedAt ? 'ข้อมูล ณ ' + bkkTime(new Date(st.loadedAt).toISOString()) + ' น.' : '') + '</span></div>';
    if (st.err) h += '<div class="ds-err">' + esc(st.err) + '</div>';
    if (!st.loaded) return h + (st.err ? '' : '<div class="ds-note">กำลังโหลดข้อมูล…</div>');
    var groups = STAFF_GROUPS.filter(function (g) { return !st.staff || g.name === st.staff; });
    var allCodes = []; groups.forEach(function (g) { allCodes = allCodes.concat(g.sites); });
    var T = sumReports(allCodes, st.reports);
    h += '<div class="ds-kpis">' +
      kpi('ส่งรายงานแล้ว', T.sent, '/ ' + T.sites + ' ไซด์', T.sent === T.sites ? 'g' : '') +
      kpi('ทำได้รวม', num(T.done_jobs), '/ ' + num(T.total_jobs) + ' (' + percent(T.done_jobs, T.total_jobs) + '%)', 'g') +
      kpi('คงเหลือรวม', num(T.left), 'ราย', '') + kpi('งานเหลือง', num(T.yellow_jobs), 'ราย', 'y') + kpi('งานแดง', num(T.red_jobs), 'ราย', 'r') +
      kpi('คนวิ่งงาน', num(T.workers), 'คน · ป่วย ' + T.sick + ' ลา ' + T.leave + ' ลาออก ' + T.resigned + ' ขาด ' + T.short_staff, '') + '</div>';
    var keep = function (c) { var r = st.reports[c]; return st.filter === 'all' || (st.filter === 'miss' ? !r : r && (r.red_jobs || r.note)); };
    h += '<div class="ds-scroll"><table class="ds-t"><thead><tr><th class="nm">ไซด์งาน</th><th>ส่งรายงาน</th><th>งานวันนี้</th><th>ทำได้</th><th>คงเหลือ</th><th>เหลือง</th><th>แดง</th><th>คนวิ่งงาน</th><th>ป่วย</th><th>ลา</th><th>ลาออก</th><th>ขาด</th><th class="nm">หมายเหตุ</th></tr></thead><tbody>';
    var cards = '';
    groups.forEach(function (g) {
      var rows = g.sites.filter(keep); if (!rows.length) return;
      var t = sumReports(g.sites, st.reports);
      cards += mobileGroup(g, rows, t);
      h += '<tr class="staff"><td colspan="13">สตาฟ ' + esc(g.name) + ' · ' + g.sites.length + ' ไซด์ · ส่งรายงานแล้ว ' + t.sent + '/' + t.sites + '</td></tr>';
      rows.forEach(function (c) {
        var r = st.reports[c], p = st.photos[c];
        if (!r) {
          h += '<tr class="site miss" data-ds="open" data-k="' + esc(c) + '"><td class="nm"><b>' + esc(siteName(c)) + '</b></td><td><span class="ds-pill no">ยังไม่ส่ง</span></td>' +
            '<td colspan="10" style="text-align:left">' + (p ? 'ระบบเห็นรูปเข้ามาแล้ว ' + num(p.cas) + ' CA จาก ' + p.people + ' คน' : 'ยังไม่มีข้อมูลวันนี้') + '</td><td class="note"></td></tr>';
          return;
        }
        var pc = percent(r.done_jobs, r.total_jobs);
        h += '<tr class="site" data-ds="open" data-k="' + esc(c) + '"><td class="nm"><b>' + esc(siteName(c)) + '</b></td><td><span class="ds-pill ok">ส่งแล้ว ' + esc(bkkTime(r.updated_at)) + '</span></td>' +
          '<td>' + num(r.total_jobs) + '</td><td>' + num(r.done_jobs) + '<span class="ds-prog"><i style="width:' + Math.min(100, pc) + '%"></i></span></td><td>' + num(Math.max(0, r.total_jobs - r.done_jobs)) + '</td>' +
          '<td>' + (r.yellow_jobs ? '<span class="ds-pill y">' + num(r.yellow_jobs) + '</span>' : '-') + '</td><td>' + (r.red_jobs ? '<span class="ds-pill r">' + num(r.red_jobs) + '</span>' : '-') + '</td>' +
          '<td>' + num(r.workers) + '</td><td>' + (r.sick || '-') + '</td><td>' + (r.leave || '-') + '</td><td>' + (r.resigned || '-') + '</td><td>' + (r.short_staff || '-') + '</td><td class="note">' + esc(r.note) + '</td></tr>';
      });
      h += '<tr class="sub"><td class="nm">รวม ' + esc(g.name) + '</td><td>' + t.sent + '/' + t.sites + '</td>' + cells(t) + '</tr>';
    });
    var notes = allCodes.filter(function (c) { return st.reports[c] && st.reports[c].note; }).length;
    h += '<tr class="sum"><td class="nm">รวม' + (st.staff ? ' ' + esc(st.staff) : 'ทุกไซด์') + '</td><td>' + T.sent + '/' + T.sites + '</td>' + cells(T, '<span style="color:#fff">มีหมายเหตุ ' + notes + ' ไซด์</span>') + '</tr>';
    h += '</tbody></table></div>';
    h += '<div class="ds-cards">' + cards + '<div class="ds-mtotal"><b>รวม' + (st.staff ? ' ' + esc(st.staff) : 'ทุกไซด์') + ' · ส่ง ' + T.sent + '/' + T.sites + '</b>' + mobileNums(T) + '</div></div>';
    h += '<div class="ds-note">แถวสีม่วงอ่อน = รวมของสตาฟแต่ละคน · แถวสีเข้มล่างสุด = รวมทุกไซด์ · ไซด์ที่ยังไม่ส่ง ระบบบอกจำนวนรูปที่พนักงานส่งเข้ามาแล้วให้ดูก่อน</div>';
    return h;
  }

  // phone layout: one card per site instead of the wide table
  function mobileNums(t) {
    var left = t.left != null ? t.left : Math.max(0, n(t.total_jobs) - n(t.done_jobs));
    return '<div class="ds-mnums"><span>งาน<b>' + num(t.total_jobs) + '</b></span><span>ทำได้<b>' + num(t.done_jobs) + '</b></span><span>คงเหลือ<b>' + num(left) + '</b></span>' +
      '<span class="y">เหลือง<b>' + num(t.yellow_jobs) + '</b></span><span class="r">แดง<b>' + num(t.red_jobs) + '</b></span><span>คนวิ่ง<b>' + num(t.workers) + '</b></span></div>' +
      (n(t.sick) || n(t.leave) || n(t.resigned) || n(t.short_staff) ? '<div class="ds-mleave">ป่วย ' + num(t.sick) + ' · ลา ' + num(t.leave) + ' · ลาออก ' + num(t.resigned) + ' · ขาด ' + num(t.short_staff) + ' คน</div>' : '');
  }
  function mobileGroup(g, rows, t) {
    var h = '<div class="ds-mstaff">สตาฟ ' + esc(g.name) + '<span>ส่ง ' + t.sent + '/' + t.sites + '</span></div>';
    rows.forEach(function (c) {
      var r = st.reports[c], p = st.photos[c];
      h += '<button type="button" class="ds-mcard' + (r ? '' : ' miss') + '" data-ds="open" data-k="' + esc(c) + '">' +
        '<div class="ds-mhead"><b>' + esc(siteName(c)) + '</b>' + (r ? '<span class="ds-pill ok">ส่งแล้ว ' + esc(bkkTime(r.updated_at)) + '</span>' : '<span class="ds-pill no">ยังไม่ส่ง · กดเพื่อกรอก</span>') + '</div>' +
        (r ? mobileNums(r) + (r.note ? '<div class="ds-mnote">⚠ ' + esc(r.note) + '</div>' : '')
          : '<div class="ds-mnote">' + (p ? 'ระบบเห็นรูปเข้ามาแล้ว ' + num(p.cas) + ' CA จาก ' + p.people + ' คน' : 'ยังไม่มีข้อมูลวันนี้') + '</div>') +
        '</button>';
    });
    return h + '<div class="ds-msub"><b>รวม ' + esc(g.name) + '</b>' + mobileNums(t) + '</div>';
  }

  function field(id, no, label, hint, cls) {
    return '<div class="ds-f ' + (cls || '') + '"><label for="ds_' + id + '"><em>' + no + '</em>' + esc(label) + '</label>' +
      '<input id="ds_' + id + '" data-f="' + id + '" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7" autocomplete="off"' + (id === 'left' ? ' readonly tabindex="-1"' : '') + '>' +
      (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }
  function renderDetail() {
    var c = st.site, r = st.reports[c], p = st.photos[c] || { cas: 0, people: 0 }, ro = !!r && !st.editing;
    var h = head('รายละเอียดรายไซด์ · กรอกหรือแก้ไขรายงานของวันที่เลือก');
    var opts = STAFF_GROUPS.map(function (g) { return '<optgroup label="' + esc(g.name) + '">' + g.sites.map(function (s) { return '<option value="' + s + '"' + (s === c ? ' selected' : '') + '>กฟภ.' + esc(siteName(s)) + (st.reports[s] ? ' ✓' : '') + '</option>'; }).join('') + '</optgroup>'; }).join('');
    h += '<div class="ds-bar"><button class="ds-btn" data-ds="back">← กลับหน้ารวม</button><select data-ds="site" aria-label="ไซด์">' + opts + '</select>' +
      '<input type="date" data-ds="date" value="' + esc(st.date) + '" max="' + esc(bangkokToday()) + '" aria-label="วันที่">' +
      '<span class="ds-pill ' + (r ? 'ok' : 'no') + '">' + (r ? 'ส่งรายงานแล้ว' : 'ยังไม่ส่งรายงาน') + ' · สตาฟ ' + esc(staffOf(c)) + '</span></div>';
    if (st.err) h += '<div class="ds-err">' + esc(st.err) + '</div>';
    if (!st.loaded) return h + '<div class="ds-note">กำลังโหลดข้อมูล…</div>';
    h += '<div class="ds-form"><form class="ds-card' + (ro ? ' ds-ro' : '') + '" id="dsForm" autocomplete="off">' +
      (ro ? '<div class="ds-lock">🔒 รายงานนี้บันทึกแล้ว กด "แก้ไข" ด้านล่างถ้าต้องการเปลี่ยนตัวเลข</div>' : '') +
      '<div class="ds-grid">' +
      field('total_jobs', 1, 'งานของวันนี้ (ราย)', 'จำนวนงานที่ได้รับมอบวันนี้') +
      field('done_jobs', 2, 'ทำได้วันนี้ (ราย)', 'ระบบนับจากรูปที่ส่งเข้ามา: ' + num(p.cas) + ' CA') +
      field('left', 3, 'งานคงเหลือ (ราย)', 'คำนวณให้ = งานของวันนี้ − ทำได้', 'auto') +
      field('workers', 5, 'คนวิ่งงานวันนี้ (คน)', 'ระบบนับจากคนที่ส่งรูป: ' + p.people + ' คน') +
      field('yellow_jobs', 4, 'งานเหลือง (ราย)', '', 'yel') +
      field('red_jobs', 4, 'งานแดง (ราย)', '', 'red') +
      field('sick', 6, 'ป่วย (คน)', '') + field('leave', 6, 'ลา (คน)', '') +
      field('resigned', 6, 'พนักงานลาออก (คน)', '') + field('short_staff', 6, 'พนักงานขาด (คน)', 'จำนวนคนที่ยังไม่ครบตามที่ต้องมี') +
      '<div class="ds-f ds-wide"><label for="ds_note"><em>7</em>หมายเหตุ / ปัญหาที่ทำให้งานล่าช้า</label><textarea id="ds_note" data-f="note" maxlength="1000" placeholder="เช่น ฝนตกหนักช่วงบ่าย ออกงานไม่ได้ 2 ชม."></textarea>' +
      '<div class="ds-tags">' + NOTE_TAGS.map(function (t) { return '<button type="button" data-ds="tag">' + esc(t) + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="ds-bar ds-actions" style="margin:14px 0 0">' +
      (ro ? '<button type="button" class="ds-btn pri" data-ds="edit">✏️ แก้ไข</button>'
        : '<button type="submit" class="ds-btn pri"' + (st.saving ? ' disabled' : '') + '>' + (st.saving ? 'กำลังบันทึก…' : r ? '💾 บันทึกการแก้ไข' : '💾 บันทึกรายงาน') + '</button>' + (r ? '<button type="button" class="ds-btn" data-ds="cancel">ยกเลิก</button>' : '')) +
      '<span style="color:#7b6a93;font-size:13px">' + (r ? 'บันทึกล่าสุด ' + esc(bkkTime(r.updated_at)) + ' น. โดย ' + esc(r.updated_by || '-') : 'ยังไม่ได้บันทึกของวันนี้') + '</span></div></form>';
    var logs = st.logs[c] || [];
    h += '<div class="ds-card"><h3 style="margin:0 0 8px;font-size:17px">ภาพรวมของไซด์นี้</h3><div class="ds-big" id="dsPct">0%</div><div style="color:#7b6a93;margin-bottom:10px">ทำได้เทียบกับงานของวันนี้</div>' +
      '<div class="ds-mini" id="dsMini"></div>' +
      (logs.length ? '<div class="ds-hist"><b>ประวัติการบันทึก</b><br>' + logs.map(function (l) { return esc(bkkTime(l.saved_at)) + ' น. · ' + esc(l.saved_by || '-') + ' · ' + (l.action === 'edit' ? 'แก้ไขรายงาน' : 'บันทึกรายงาน'); }).join('<br>') + '</div>' : '') +
      '</div></div>';
    return h;
  }
  function setForm(vals, ro) {
    FIELDS.forEach(function (k) { var e = document.getElementById('ds_' + k); if (e) { e.value = vals[k] == null ? '' : vals[k]; e.readOnly = ro; } });
    var note = document.getElementById('ds_note'); if (note) { note.value = vals.note || ''; note.readOnly = ro; }
    calc();
  }
  function fillForm() {
    var c = st.site, r = st.reports[c], p = st.photos[c] || {};
    setForm(r ? r : { done_jobs: p.cas || '', workers: p.people || '' }, !!r && !st.editing);
  }
  function calc() {
    var t = n((document.getElementById('ds_total_jobs') || {}).value), d = n((document.getElementById('ds_done_jobs') || {}).value);
    var totalBox = document.getElementById('ds_total_jobs'), filled = totalBox && totalBox.value.trim() !== '';
    var left = document.getElementById('ds_left'); if (left) left.value = filled ? Math.max(0, t - d) : '';
    var pct = document.getElementById('dsPct'); if (pct) pct.textContent = percent(d, t) + '%';
    var v = function (k) { return num((document.getElementById('ds_' + k) || {}).value); };
    var mini = document.getElementById('dsMini');
    if (mini) mini.innerHTML = [['คงเหลือ', filled ? num(Math.max(0, t - d)) : '-'], ['งานเหลือง', v('yellow_jobs')], ['งานแดง', v('red_jobs')], ['คนวิ่งงาน', v('workers') + ' คน'], ['ป่วย / ลา', v('sick') + ' / ' + v('leave') + ' คน'], ['ลาออก / ขาด', v('resigned') + ' / ' + v('short_staff') + ' คน']]
      .map(function (x) { return '<div><span>' + x[0] + '</span><b>' + x[1] + '</b></div>'; }).join('');
  }

  function render() {
    var w = page();
    w.innerHTML = st.view === 'detail' && st.site ? renderDetail() : renderList();
    if (st.view === 'detail' && st.site && st.loaded) fillForm();
    var f = w.querySelector('[data-ds="filter"]'); if (f) f.value = st.filter;
    var s = w.querySelector('[data-ds="staff"]'); if (s) s.value = st.staff;
  }

  async function load() {
    if (st.loading) return;
    st.loading = true; st.err = ''; if (!(st.view === 'detail' && st.editing)) render();
    var date = st.date;
    try {
      var j = await api('list', { date: date });
      if (date !== st.date) return;
      st.reports = {}; st.logs = {};
      (j.reports || []).forEach(function (r) { st.reports[r.site_code] = r; });
      (j.logs || []).forEach(function (l) { (st.logs[l.site_code] = st.logs[l.site_code] || []).push(l); });
      st.photos = j.photos || {}; st.me = j.me || null; st.loaded = true; st.loadedAt = Date.now();
    } catch (e) {
      st.err = 'โหลดข้อมูลไม่สำเร็จ: ' + ((e && e.message) || e);
    } finally {
      st.loading = false;
      if (!(st.view === 'detail' && st.editing)) render();
    }
  }
  function setDate(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return;
    var today = bangkokToday();
    st.date = d > today ? today : d; st.loaded = false; st.editing = false;
    load();
  }
  function formValues() {
    var v = {};
    FIELDS.forEach(function (k) { v[k] = n(document.getElementById('ds_' + k).value); });
    v.note = document.getElementById('ds_note').value;
    return v;
  }
  async function onSubmit(e) {
    if (e.target.id !== 'dsForm') return;
    e.preventDefault();
    if (st.saving) return;
    var v = formValues();
    if (document.getElementById('ds_total_jobs').value.trim() === '') { alert('กรุณากรอกช่อง 1 งานของวันนี้ (ถ้าวันนี้ไม่มีงานให้ใส่ 0)'); document.getElementById('ds_total_jobs').focus(); return; }
    if (v.done_jobs > v.total_jobs && !confirm('ทำได้ (' + v.done_jobs + ') มากกว่างานของวันนี้ (' + v.total_jobs + ') บันทึกต่อไหม?')) return;
    st.saving = true; st.err = ''; render(); setForm(v, false);
    try {
      await api('save', Object.assign({ date: st.date, site_code: st.site }, v));
      st.editing = false; st.saving = false;
      await load();
    } catch (er) {
      st.saving = false; st.err = 'บันทึกไม่สำเร็จ: ' + ((er && er.message) || er);
      render(); setForm(v, false);
    }
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, bad) {
      var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? ok() : bad(new Error('copy failed')); } catch (e) { bad(e); } finally { ta.remove(); }
    });
  }
  function onClick(e) {
    var b = e.target.closest('[data-ds]'); if (!b) return;
    var a = b.getAttribute('data-ds');
    if (a === 'prev') setDate(addDays(st.date, -1));
    if (a === 'next') setDate(addDays(st.date, 1));
    if (a === 'today') setDate(bangkokToday());
    if (a === 'reload') load();
    if (a === 'open') { st.view = 'detail'; st.site = b.getAttribute('data-k'); st.editing = false; st.err = ''; render(); window.scrollTo(0, 0); }
    if (a === 'back') { st.view = 'list'; st.editing = false; st.err = ''; render(); load(); }
    if (a === 'edit') { st.editing = true; render(); var t = document.getElementById('ds_total_jobs'); if (t) t.focus(); }
    if (a === 'cancel') { st.editing = false; st.err = ''; render(); }
    if (a === 'tag') { var note = document.getElementById('ds_note'); if (note && !note.readOnly) { var v = note.value.trim(); note.value = (v ? v + ' · ' : '') + b.textContent; } }
    if (a === 'copy' && st.loaded) {
      var text = lineText(st.date, st.reports, siteName, st.loadedAt ? bkkTime(new Date(st.loadedAt).toISOString()) : '');
      copyText(text).then(function () { b.textContent = '✓ คัดลอกแล้ว วางในไลน์ได้เลย'; setTimeout(function () { if (st.view === 'list') render(); }, 2500); },
        function () { window.prompt('คัดลอกข้อความนี้', text); });
    }
  }
  function onChange(e) {
    var a = e.target.getAttribute('data-ds');
    if (a === 'date') setDate(e.target.value);
    if (a === 'filter') { st.filter = e.target.value; render(); }
    if (a === 'staff') { st.staff = e.target.value; render(); }
    if (a === 'site') { st.site = e.target.value; st.editing = false; st.err = ''; render(); }
  }
  // plain text boxes (not type=number) so the mouse wheel and arrow keys never change a typed value; keep digits only
  function onInput(e) {
    var t = e.target, f = t.getAttribute('data-f');
    if (!f) return;
    if (f !== 'note') { var d = t.value.replace(/[^0-9]/g, ''); if (d !== t.value) t.value = d; }
    calc();
  }

  // ---------------------------------------------------------------- menu (main admin, role admin, the 5 staff)
  function currentUser() {
    var u = window.currentMenuUser || null;
    if (!u) { try { u = JSON.parse(localStorage.getItem('divergent_web_session_user') || 'null'); } catch (_) { u = null; } }
    return u || {};
  }
  function canSee() {
    var u = currentUser(), q = window.qcAuthorizedUser || {};
    var role = String(u.role || q.user_role || '').toLowerCase();
    var name = String(u.username || q.username || '').toLowerCase();
    return role === 'admin' || name === 'admin' || isStaffUser(name);
  }
  function syncNav() {
    var nav = document.getElementById('navDailySummary'); if (!nav) return;
    var want = canSee() ? 'flex' : 'none';
    if (nav.style.display !== want) nav.style.display = want;
  }
  function ensureNav() {
    var side = document.querySelector('.side-nav');
    if (!side || document.getElementById('navDailySummary')) return;
    var nav = document.createElement('div');
    nav.className = 'nav-item'; nav.id = 'navDailySummary'; nav.style.display = 'none';
    nav.innerHTML = '<span class="nav-ico">📋</span><span>สรุปงานรายวัน</span>';
    nav.addEventListener('click', showPage);
    var qc = document.getElementById('navQc');
    if (qc && qc.parentNode === side) side.insertBefore(nav, qc.nextSibling); else side.appendChild(nav);
    syncNav();
  }
  function showPage() {
    if (!canSee()) { alert('เมนูสรุปงานรายวันเปิดให้สตาฟและผู้ดูแลระบบ'); return; }
    style();
    var w = page();
    // register as a normal workspace so ย้อนกลับ / เมนูหลัก / other menus hide this page
    try { if (typeof workspaceRoutes !== 'undefined' && !workspaceRoutes.dailySummary) workspaceRoutes.dailySummary = ['dailySummaryWorkspace', 'navDailySummary']; } catch (_) {}
    try { if (typeof window.showWorkspace === 'function') window.showWorkspace('dailySummary'); } catch (_) {}
    document.querySelectorAll('.side-nav .nav-item').forEach(function (x) { x.classList.toggle('active', x.id === 'navDailySummary'); });
    document.querySelectorAll('.main-shell [id$="Workspace"]').forEach(function (el) { if (el !== w && !w.contains(el)) el.style.display = 'none'; });
    w.style.display = 'block';
    window.scrollTo(0, 0);
    if (!st.date) st.date = bangkokToday();
    st.view = 'list'; st.editing = false;
    render();
    load();
    clearInterval(timer);
    timer = setInterval(function () {
      if (w.style.display === 'none') { clearInterval(timer); return; }
      if (document.visibilityState === 'visible' && st.view === 'list' && st.date === bangkokToday()) load();
    }, 5 * 60 * 1000);
  }
  window.openDailySummary = showPage;

  function boot() {
    ensureNav();
    var t = 0;
    new MutationObserver(function () { clearTimeout(t); t = setTimeout(function () { ensureNav(); syncNav(); }, 150); }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();
