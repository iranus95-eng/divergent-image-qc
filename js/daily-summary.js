/* สรุปงานรายวัน (2026-12-31)
 * One report per site per day, filled by the staff. Carry-forward (from 2027-01-01): 1 ยอดยกมา (= คงเหลือ of the site's
 * previous report) + 2 งานเข้าใหม่ − 3 ทำได้ − จ่ายแล้ว (worked out) = 4 คงเหลือจริง (typed by the staff after taking out the
 * customers who already paid). Each day's new jobs are a lot; done + paid come off the oldest lots first, which gives the
 * age of what is left: day 1–4 ปกติ, 5–7 เหลือง, more than 7 แดง (fine; SITE_RULES for sites with another limit).
 * งานเหลือง / งานแดง are filled from that age and the staff may change them. Then คนวิ่งงาน, ป่วย / ลา / ลาออก / ขาด, หมายเหตุ.
 * Reports saved on 2026-12-31 have only งานของวันนี้ (total_jobs) / ทำได้: they count as new jobs of that day.
 * The first page lists every site grouped by its staff with staff and grand totals; a row opens the site's form, locked
 * after saving until "แก้ไข", with a history of saves. Data: edge function daily-report-api (daily_site_reports, _log).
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
  // numbers the staff type in the form (yellow/red are filled by the system from the age of the jobs, staff may change them)
  var FIELDS = ['new_jobs', 'done_jobs', 'remaining', 'yellow_jobs', 'red_jobs', 'workers', 'sick', 'leave', 'resigned', 'short_staff'];
  var PEOPLE = ['workers', 'sick', 'leave', 'resigned', 'short_staff'];
  // age of a job (day it came out = day 1): 1–4 ปกติ, 5–7 เหลือง, more than 7 แดง (fine). Same rule for every site (user 2026-12-31).
  var DEFAULT_RULE = { yellowFrom: 5, redFrom: 8 };
  // sites with another limit go here, e.g. { AMNATCHAROEN: { yellowFrom: 5, redFrom: 13 } } (= แดงเมื่อเกิน 12 วัน)
  var SITE_RULES = {};
  function ruleOf(code) { return SITE_RULES[code] || DEFAULT_RULE; }
  var TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  var NOTE_TAGS = ['ฝนตก', 'รถเสีย', 'คนป่วย/ลา', 'ระบบ/แอปมีปัญหา', 'หาบ้านไม่เจอ', 'สุนัขดุ / เข้าบ้านไม่ได้', 'มือถือเสีย'];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function n(v) { return Number(v) || 0; }
  function num(v) { return n(v).toLocaleString('en-US'); }
  function bangkokToday(now) { return new Date((now == null ? Date.now() : now) + 7 * 3600 * 1000).toISOString().slice(0, 10); }
  function dayNo(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : NaN; }
  function addDays(iso, d) { return new Date((dayNo(iso) + d) * 86400000).toISOString().slice(0, 10); }
  function thDate(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' ' + TH_MONTHS[+m[2] - 1] + ' ' + String(+m[1] + 543).slice(-2) : ''; }
  function bkkTime(ts) { var t = Date.parse(ts); return isNaN(t) ? '' : new Date(t + 7 * 3600 * 1000).toISOString().slice(11, 16); }
  function shortSite(name) { return String(name || '').replace(/^การไฟฟ้าส่วนภูมิภาค/, '').replace(/^(สาขา|อำเภอ|จังหวัด)/, '').trim(); }
  function staffOf(code) { for (var i = 0; i < STAFF_GROUPS.length; i++) if (STAFF_GROUPS[i].sites.indexOf(code) >= 0) return STAFF_GROUPS[i].name; return ''; }
  function isStaffUser(username) { var u = String(username || '').toLowerCase(); return STAFF_GROUPS.some(function (g) { return g.user === u; }); }
  function percent(done, total) { return total ? Math.round(done / total * 100) : 0; }

  // ---- carry-forward ledger: each day's new jobs are one lot; what was done or paid comes off the oldest lots first
  function ageOf(lotDate, date) { return dayNo(date) - dayNo(lotDate) + 1; }
  function bucket(age, rule) { rule = rule || DEFAULT_RULE; return age >= rule.redFrom ? 'r' : age >= rule.yellowFrom ? 'y' : 'n'; }
  function lotSum(lots) { return lots.reduce(function (s, l) { return s + l.q; }, 0); }
  // remaining at the end of a saved report (reports from before 2027-01-01 had only งานของวันนี้ / ทำได้)
  function remainingOf(r) { return r.remaining != null ? n(r.remaining) : Math.max(0, n(r.total_jobs) - n(r.done_jobs)); }
  // one day: add the new lot, then take (lots − remaining) off the oldest lots. Returns the new lots and what came off each.
  function applyDay(lots, date, newJobs, remaining) {
    var out = lots.map(function (l) { return { d: l.d, in: l.in, before: l.q, q: l.q, cut: 0 }; });
    if (newJobs > 0) out.push({ d: date, in: newJobs, before: 0, q: newJobs, cut: 0, isNew: true });
    var take = lotSum(out) - remaining;
    if (take < 0) { out.push({ d: date, in: -take, before: 0, q: -take, cut: 0, extra: true }); take = 0; }
    for (var i = 0; i < out.length && take > 0; i++) { var c = Math.min(out[i].q, take); out[i].q -= c; out[i].cut = c; take -= c; }
    return out;
  }
  function keepLots(lots) { return lots.filter(function (l) { return l.q > 0; }).map(function (l) { return { d: l.d, in: l.in, q: l.q }; }); }
  // hist: one site's saved reports (any order). Returns the state just before `date`'s report and that report (or null).
  function siteLedger(hist, date) {
    var rows = (hist || []).filter(function (r) { return r.report_date <= date; }).sort(function (a, b) { return a.report_date < b.report_date ? -1 : 1; });
    var lots = [], prev = null, today = null;
    rows.forEach(function (r) {
      if (r.report_date === date) { today = r; return; }
      var nj = r.new_jobs != null ? n(r.new_jobs) : Math.max(0, n(r.total_jobs) - lotSum(lots));
      lots = keepLots(applyDay(lots, r.report_date, nj, remainingOf(r)));
      prev = r;
    });
    return { lots: lots, carried: lotSum(lots), prevDate: prev ? prev.report_date : '', today: today };
  }
  function aging(lots, date, rule) {
    var a = { n: 0, y: 0, r: 0, soon: 0 }; rule = rule || DEFAULT_RULE;
    lots.forEach(function (l) { if (l.q <= 0) return; var g = ageOf(l.d, date); a[bucket(g, rule)] += l.q; if (g === rule.redFrom - 1) a.soon += l.q; });
    return a;
  }
  // one row of the summary for a site on `date` (sent or not)
  function siteRow(hist, date, rule) {
    var L = siteLedger(hist, date), r = L.today, row = { sent: !!r, r: r, carried: L.carried, prevDate: L.prevDate };
    if (r) {
      var nj = r.new_jobs != null ? n(r.new_jobs) : Math.max(0, n(r.total_jobs) - L.carried);
      var rem = remainingOf(r), after = applyDay(L.lots, date, nj, rem), ag = aging(after, date, rule);
      row.new_jobs = nj; row.done_jobs = n(r.done_jobs); row.remaining = rem;
      row.paid = r.paid != null && r.remaining != null ? n(r.paid) : Math.max(0, L.carried + nj - n(r.done_jobs) - rem);
      row.yellow = n(r.yellow_jobs); row.red = n(r.red_jobs); row.normal = Math.max(0, rem - row.yellow - row.red); row.soon = ag.soon;
      PEOPLE.forEach(function (k) { row[k] = n(r[k]); }); row.note = r.note || '';
    } else {
      var a0 = aging(L.lots, date, rule);
      row.new_jobs = 0; row.done_jobs = 0; row.paid = 0; row.remaining = L.carried;
      row.normal = a0.n; row.yellow = a0.y; row.red = a0.r; row.soon = a0.soon;
      PEOPLE.forEach(function (k) { row[k] = 0; }); row.note = '';
    }
    return row;
  }
  var SUM_KEYS = ['carried', 'new_jobs', 'done_jobs', 'paid', 'remaining', 'normal', 'yellow', 'red', 'soon'].concat(PEOPLE);
  function sumRows(codes, rows) {
    var t = { sites: codes.length, sent: 0 };
    SUM_KEYS.forEach(function (k) { t[k] = 0; });
    codes.forEach(function (c) { var r = rows[c]; if (!r) return; if (r.sent) t.sent++; SUM_KEYS.forEach(function (k) { t[k] += n(r[k]); }); });
    return t;
  }
  // text to paste in a LINE group
  function lineText(date, rows, label, asOf) {
    var all = [], lines = [];
    STAFF_GROUPS.forEach(function (g) { all = all.concat(g.sites); });
    var T = sumRows(all, rows);
    lines.push('📋 สรุปงานประจำวันที่ ' + thDate(date) + (asOf ? ' (ข้อมูล ณ ' + asOf + ' น.)' : ''));
    lines.push('ส่งรายงาน ' + T.sent + '/' + T.sites + ' ไซด์');
    lines.push('ยกมา ' + num(T.carried) + ' · เข้าใหม่ ' + num(T.new_jobs) + ' · ทำได้ ' + num(T.done_jobs) + ' · จ่ายแล้ว ' + num(T.paid) + ' · คงเหลือ ' + num(T.remaining));
    lines.push('🟢 ปกติ ' + num(T.normal) + ' · 🟡 เหลือง ' + num(T.yellow) + ' · 🔴 แดง ' + num(T.red) + ' · ⏰ จะแดงพรุ่งนี้ ' + num(T.soon));
    lines.push('👷 คนวิ่งงาน ' + num(T.workers) + ' · ป่วย ' + num(T.sick) + ' · ลา ' + num(T.leave) + ' · ลาออก ' + num(T.resigned) + ' · ขาด ' + num(T.short_staff));
    STAFF_GROUPS.forEach(function (g) {
      var t = sumRows(g.sites, rows);
      lines.push('', '【' + g.name + '】 ส่ง ' + t.sent + '/' + t.sites + ' · ทำได้ ' + num(t.done_jobs) + ' · คงเหลือ ' + num(t.remaining) + ' · แดง ' + num(t.red) + (t.soon ? ' · จะแดงพรุ่งนี้ ' + num(t.soon) : ''));
      g.sites.forEach(function (c) { var r = rows[c]; if (r && r.note) lines.push('⚠ ' + label(c) + ': ' + r.note); });
      var miss = g.sites.filter(function (c) { return !(rows[c] && rows[c].sent); });
      if (miss.length) lines.push('❌ ยังไม่ส่ง: ' + miss.map(label).join(', '));
    });
    return lines.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { STAFF_GROUPS: STAFF_GROUPS, FIELDS: FIELDS, bangkokToday: bangkokToday, addDays: addDays, thDate: thDate, bkkTime: bkkTime, shortSite: shortSite, staffOf: staffOf, isStaffUser: isStaffUser, percent: percent, ageOf: ageOf, bucket: bucket, ruleOf: ruleOf, applyDay: applyDay, siteLedger: siteLedger, aging: aging, siteRow: siteRow, sumRows: sumRows, lineText: lineText };
    return;
  }

  // ---------------------------------------------------------------- page
  var API = 'https://neauzvqroaszvqffahkv.functions.supabase.co/daily-report-api';
  var st = { date: '', view: 'list', site: '', editing: false, reports: {}, hist: {}, logs: {}, photos: {}, me: null, loaded: false, loading: false, saving: false, err: '', filter: 'all', staff: '', loadedAt: 0 };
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
      '.ds-form{display:grid;grid-template-columns:minmax(0,2.2fr) minmax(250px,1fr);gap:16px}',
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
      '.ds-lots th:nth-child(2),.ds-lots td:nth-child(2),.ds-lots th:nth-child(3),.ds-lots td:nth-child(3){display:none}',
      '}',
      '.ds-t td{vertical-align:middle}',
      '.ds-flow{display:grid;grid-template-columns:1fr auto 1fr auto 1fr auto 1fr auto 1fr;gap:6px;align-items:start}.ds-flow>i{font-style:normal;font-size:22px;font-weight:800;color:#9b86b8;align-self:center;padding-top:8px}',
      '#dailySummaryWorkspace .ds-f.paid input{background:#e7f6ec!important;color:#1d7a3f;border-color:#9fd3b0!important}',
      '.ds-eq{background:#f7f3fc;border-radius:10px;padding:9px 12px;font-size:14px;margin-top:10px}.ds-ok{color:#1d7a3f}.ds-bad{color:#b3261e;font-weight:700}',
      '.ds-lots td.nm:last-child{white-space:normal;min-width:150px}.ds-lots .ds-t th,.ds-lots .ds-t td{padding:6px 8px}.ds-lots{margin-top:10px;overflow-x:auto}.ds-lots .ds-t{border:1px solid #eadff8;border-radius:12px}.ds-lots .hint{font-size:12px;color:#7b6a93;margin-top:4px}',
      '.ds-t tr.lv-y td{background:#fff8dc!important}.ds-t tr.lv-y td:first-child{box-shadow:inset 5px 0 0 #e0a800}',
      '.ds-t tr.lv-r td{background:#fdecea!important}.ds-t tr.lv-r td:first-child{box-shadow:inset 5px 0 0 #d93025}',
      '.ds-t tr.site.lv-r:hover td{background:#fbdcd8!important}.ds-t tr.site.lv-y:hover td{background:#fff1c2!important}.ds-t tr.miss.lv-r td,.ds-t tr.miss.lv-y td{color:#6f5f88}',
      'html body #dailySummaryWorkspace button.ds-mcard.lv-y[data-ds]{background:#fff8dc!important;border-color:#f0c64a!important;border-left:6px solid #e0a800!important}html body #dailySummaryWorkspace button.ds-mcard.lv-r[data-ds]{background:#fdecea!important;border-color:#ef9a94!important;border-left:6px solid #d93025!important}',
      '.ds-paid{color:#1d7a3f}.ds-t th small{font-weight:400;color:#8a7aa3}',
      '@media(max-width:1250px){.ds-flow{grid-template-columns:repeat(2,minmax(0,1fr))}.ds-flow>i{display:none}}'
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
  function pill(v, cls) { return v ? '<span class="ds-pill ' + cls + '">' + num(v) + '</span>' : '-'; }
  function people(t) { return [t.sick, t.leave, t.resigned, t.short_staff].map(function (v) { return n(v) || '-'; }).join(' / '); }
  // the columns after ไซด์ / ส่งรายงาน (same for a site, a staff total and the grand total)
  function cells(t, extra) {
    return '<td>' + num(t.carried) + '</td><td>' + num(t.new_jobs) + '</td><td>' + num(t.done_jobs) + '</td><td class="ds-paid">' + num(t.paid) + '</td><td><b>' + num(t.remaining) + '</b></td>' +
      '<td>' + num(t.normal) + '</td><td>' + pill(t.yellow, 'y') + '</td><td>' + pill(t.red, 'r') + '</td><td>' + pill(t.soon, 'r') + '</td>' +
      '<td>' + num(t.workers) + '</td><td>' + people(t) + '</td><td class="note">' + (extra || '') + '</td>';
  }
  // whole row coloured when the site has jobs past the contract limits: แดง wins over เหลือง
  function level(t) { return n(t.red) ? ' lv-r' : n(t.yellow) ? ' lv-y' : ''; }
  function computeRows() {
    var rows = {};
    STAFF_GROUPS.forEach(function (g) { g.sites.forEach(function (c) { rows[c] = siteRow(st.hist[c], st.date, ruleOf(c)); }); });
    return rows;
  }

  function renderList() {
    var isToday = st.date === bangkokToday();
    var h = head('ทุกไซด์ในหน้าเดียว เรียงตามสตาฟที่ดูแล กดที่ไซด์เพื่อกรอกหรือดูรายละเอียด');
    h += '<div class="ds-bar"><button class="ds-btn" data-ds="prev" title="วันก่อนหน้า">◀</button>' +
      '<input type="date" data-ds="date" value="' + esc(st.date) + '" max="' + esc(bangkokToday()) + '" aria-label="วันที่">' +
      '<button class="ds-btn" data-ds="next" title="วันถัดไป"' + (isToday ? ' disabled' : '') + '>▶</button>' +
      (isToday ? '' : '<button class="ds-btn" data-ds="today">วันนี้</button>') +
      '<select data-ds="filter" aria-label="กรอง"><option value="all">ทุกไซด์</option><option value="miss">ยังไม่ส่งรายงาน</option><option value="prob">มีงานแดง / จะแดง / มีหมายเหตุ</option></select>' +
      '<select data-ds="staff" aria-label="สตาฟ"><option value="">สตาฟทุกคน</option>' + STAFF_GROUPS.map(function (g) { return '<option>' + esc(g.name) + '</option>'; }).join('') + '</select>' +
      '<button class="ds-btn" data-ds="reload">↻ รีเฟรช</button>' +
      '<button class="ds-btn pri" data-ds="copy"' + (st.loaded ? '' : ' disabled') + '>📋 คัดลอกสรุปส่ง LINE</button>' +
      '<span class="ds-asof">' + (st.loading ? 'กำลังโหลด…' : st.loadedAt ? 'ข้อมูล ณ ' + bkkTime(new Date(st.loadedAt).toISOString()) + ' น.' : '') + '</span></div>';
    if (st.err) h += '<div class="ds-err">' + esc(st.err) + '</div>';
    if (!st.loaded) return h + (st.err ? '' : '<div class="ds-note">กำลังโหลดข้อมูล…</div>');
    var rows = computeRows();
    var groups = STAFF_GROUPS.filter(function (g) { return !st.staff || g.name === st.staff; });
    var allCodes = []; groups.forEach(function (g) { allCodes = allCodes.concat(g.sites); });
    var T = sumRows(allCodes, rows);
    h += '<div class="ds-kpis">' +
      kpi('ส่งรายงานแล้ว', T.sent, '/ ' + T.sites + ' ไซด์', T.sent === T.sites ? 'g' : '') +
      kpi('ทำได้วันนี้', num(T.done_jobs), 'ราย · จ่ายแล้ว ' + num(T.paid), 'g') +
      kpi('คงเหลือรวม', num(T.remaining), 'ยกมา ' + num(T.carried) + ' + ใหม่ ' + num(T.new_jobs), '') +
      kpi('งานเหลือง', num(T.yellow), 'ราย (5–7 วัน)', 'y') + kpi('งานแดง', num(T.red), 'ราย (เกิน 7 วัน)', 'r') +
      kpi('จะแดงพรุ่งนี้', num(T.soon), 'ราย ต้องเคลียร์วันนี้', 'r') +
      kpi('คนวิ่งงาน', num(T.workers), 'คน · ป่วย ' + T.sick + ' ลา ' + T.leave + ' ลาออก ' + T.resigned + ' ขาด ' + T.short_staff, '') + '</div>';
    var keep = function (c) { var r = rows[c]; return st.filter === 'all' || (st.filter === 'miss' ? !r.sent : (r.red || r.soon || r.note)); };
    h += '<div class="ds-scroll"><table class="ds-t"><thead><tr><th class="nm">ไซด์งาน</th><th>ส่งรายงาน</th><th>ยกมา</th><th>เข้าใหม่</th><th>ทำได้</th><th>จ่ายแล้ว</th><th>คงเหลือ</th>' +
      '<th>ปกติ<br><small>1–4 วัน</small></th><th>เหลือง<br><small>5–7 วัน</small></th><th>แดง<br><small>เกิน 7 วัน</small></th><th>จะแดง<br><small>พรุ่งนี้</small></th><th>คนวิ่งงาน</th><th>ป่วย/ลา/<br>ลาออก/ขาด</th><th class="nm">หมายเหตุ</th></tr></thead><tbody>';
    var cards = '';
    groups.forEach(function (g) {
      var list = g.sites.filter(keep); if (!list.length) return;
      var t = sumRows(g.sites, rows);
      cards += mobileGroup(g, list, rows, t);
      h += '<tr class="staff"><td colspan="14">สตาฟ ' + esc(g.name) + ' · ' + g.sites.length + ' ไซด์ · ส่งรายงานแล้ว ' + t.sent + '/' + t.sites + '</td></tr>';
      list.forEach(function (c) {
        var r = rows[c], p = st.photos[c];
        var status = r.sent ? '<span class="ds-pill ok">ส่งแล้ว ' + esc(bkkTime(r.r.updated_at)) + '</span>'
          : '<span class="ds-pill no" title="' + esc(p ? 'ระบบเห็นรูปเข้ามาแล้ว ' + num(p.cas) + ' CA จาก ' + p.people + ' คน' : 'ยังไม่มีรูปวันนี้') + '">ยังไม่ส่ง' + (p ? ' · รูป ' + num(p.cas) : '') + '</span>';
        h += '<tr class="site' + (r.sent ? '' : ' miss') + level(r) + '" data-ds="open" data-k="' + esc(c) + '"><td class="nm"><b>' + esc(siteName(c)) + '</b></td><td>' + status + '</td>' + cells(r, esc(r.note)) + '</tr>';
      });
      h += '<tr class="sub"><td class="nm">รวม ' + esc(g.name) + '</td><td>' + t.sent + '/' + t.sites + '</td>' + cells(t) + '</tr>';
    });
    var notes = allCodes.filter(function (c) { return rows[c].note; }).length;
    h += '<tr class="sum"><td class="nm">รวม' + (st.staff ? ' ' + esc(st.staff) : 'ทุกไซด์') + '</td><td>' + T.sent + '/' + T.sites + '</td>' + cells(T, '<span style="color:#fff">มีหมายเหตุ ' + notes + ' ไซด์</span>') + '</tr>';
    h += '</tbody></table></div>';
    h += '<div class="ds-cards">' + cards + '<div class="ds-mtotal"><b>รวม' + (st.staff ? ' ' + esc(st.staff) : 'ทุกไซด์') + ' · ส่ง ' + T.sent + '/' + T.sites + '</b>' + mobileNums(T) + '</div></div>';
    h += '<div class="ds-note">ยกมา = คงเหลือของวันที่ส่งรายงานล่าสุด · จ่ายแล้ว = ยกมา + เข้าใหม่ − ทำได้ − คงเหลือ · อายุงานนับวันที่งานออกเป็นวันที่ 1 และถือว่างานเก่าถูกทำหรือจ่ายก่อน (ค่าประมาณ) · ' +
      'ไซด์ที่ยังไม่ส่ง ใช้ยอดยกมาเป็นคงเหลือไปก่อน · แถวสีม่วงอ่อน = รวมของสตาฟ · แถวสีเข้ม = รวมทุกไซด์</div>';
    return h;
  }

  // phone layout: one card per site instead of the wide table
  function mobileNums(t) {
    return '<div class="ds-mnums"><span>ยกมา<b>' + num(t.carried) + '</b></span><span>เข้าใหม่<b>' + num(t.new_jobs) + '</b></span><span>ทำได้<b>' + num(t.done_jobs) + '</b></span>' +
      '<span>จ่ายแล้ว<b>' + num(t.paid) + '</b></span><span>คงเหลือ<b>' + num(t.remaining) + '</b></span><span>คนวิ่ง<b>' + num(t.workers) + '</b></span>' +
      '<span class="y">เหลือง<b>' + num(t.yellow) + '</b></span><span class="r">แดง<b>' + num(t.red) + '</b></span><span class="r">จะแดงพรุ่งนี้<b>' + num(t.soon) + '</b></span></div>' +
      (n(t.sick) || n(t.leave) || n(t.resigned) || n(t.short_staff) ? '<div class="ds-mleave">ป่วย ' + num(t.sick) + ' · ลา ' + num(t.leave) + ' · ลาออก ' + num(t.resigned) + ' · ขาด ' + num(t.short_staff) + ' คน</div>' : '');
  }
  function mobileGroup(g, list, rows, t) {
    var h = '<div class="ds-mstaff">สตาฟ ' + esc(g.name) + '<span>ส่ง ' + t.sent + '/' + t.sites + '</span></div>';
    list.forEach(function (c) {
      var r = rows[c], p = st.photos[c];
      h += '<button type="button" class="ds-mcard' + (r.sent ? '' : ' miss') + level(r) + '" data-ds="open" data-k="' + esc(c) + '">' +
        '<div class="ds-mhead"><b>' + esc(siteName(c)) + '</b>' + (r.sent ? '<span class="ds-pill ok">ส่งแล้ว ' + esc(bkkTime(r.r.updated_at)) + '</span>' : '<span class="ds-pill no">ยังไม่ส่ง · กดเพื่อกรอก</span>') + '</div>' +
        mobileNums(r) + (r.note ? '<div class="ds-mnote">⚠ ' + esc(r.note) + '</div>' : '') +
        (!r.sent && p ? '<div class="ds-mnote">ระบบเห็นรูปเข้ามาแล้ว ' + num(p.cas) + ' CA จาก ' + p.people + ' คน</div>' : '') +
        '</button>';
    });
    return h + '<div class="ds-msub"><b>รวม ' + esc(g.name) + '</b>' + mobileNums(t) + '</div>';
  }

  function field(id, no, label, hint, cls) {
    return '<div class="ds-f ' + (cls || '') + '"><label for="ds_' + id + '">' + (no ? '<em>' + no + '</em>' : '') + esc(label) + '</label>' +
      '<input id="ds_' + id + '" data-f="' + id + '" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7" autocomplete="off"' + (cls === 'auto' ? ' readonly tabindex="-1"' : '') + '>' +
      (hint ? '<div class="hint" id="ds_' + id + '_hint">' + hint + '</div>' : '') + '</div>';
  }
  function renderDetail() {
    var c = st.site, r = st.reports[c], p = st.photos[c] || { cas: 0, people: 0 }, ro = !!r && !st.editing;
    var L = siteLedger(st.hist[c], st.date), rule = ruleOf(c);
    var h = head('รายละเอียดรายไซด์ · กรอกหรือแก้ไขรายงานของวันที่เลือก');
    var opts = STAFF_GROUPS.map(function (g) { return '<optgroup label="' + esc(g.name) + '">' + g.sites.map(function (s) { return '<option value="' + s + '"' + (s === c ? ' selected' : '') + '>กฟภ.' + esc(siteName(s)) + (st.reports[s] ? ' ✓' : '') + '</option>'; }).join('') + '</optgroup>'; }).join('');
    h += '<div class="ds-bar"><button class="ds-btn" data-ds="back">← กลับหน้ารวม</button><select data-ds="site" aria-label="ไซด์">' + opts + '</select>' +
      '<input type="date" data-ds="date" value="' + esc(st.date) + '" max="' + esc(bangkokToday()) + '" aria-label="วันที่">' +
      '<span class="ds-pill ' + (r ? 'ok' : 'no') + '">' + (r ? 'ส่งรายงานแล้ว' : 'ยังไม่ส่งรายงาน') + ' · สตาฟ ' + esc(staffOf(c)) + '</span></div>';
    if (st.err) h += '<div class="ds-err">' + esc(st.err) + '</div>';
    if (!st.loaded) return h + '<div class="ds-note">กำลังโหลดข้อมูล…</div>';
    h += '<div class="ds-form"><form class="ds-card' + (ro ? ' ds-ro' : '') + '" id="dsForm" autocomplete="off">' +
      (ro ? '<div class="ds-lock">🔒 รายงานนี้บันทึกแล้ว กด "แก้ไข" ด้านล่างถ้าต้องการเปลี่ยนตัวเลข</div>' : '') +
      '<div class="ds-flow">' +
      field('carried', 1, 'ยอดยกมา', L.prevDate ? 'คงเหลือของ ' + thDate(L.prevDate) + ' (ระบบดึงให้)' : 'วันแรกของไซด์นี้ = 0', 'auto') + '<i>+</i>' +
      field('new_jobs', 2, 'งานเข้าใหม่วันนี้', 'ไม่มีงานเข้าใส่ 0') + '<i>−</i>' +
      field('done_jobs', 3, 'ทำได้วันนี้', 'ระบบนับจากรูป: ' + num(p.cas) + ' CA') + '<i>−</i>' +
      field('paid', '', 'จ่ายแล้ว (ระบบคิดให้)', 'ไม่ต้องกรอก', 'auto paid') + '<i>=</i>' +
      field('remaining', 4, 'คงเหลือจริง', 'หลังหักรายที่ผู้ใช้ไฟจ่ายแล้ว') + '</div>' +
      '<div class="ds-eq" id="dsEq"></div>' +
      '<div class="ds-lots" id="dsLots"></div>' +
      '<div class="ds-grid" style="margin-top:12px">' +
      field('yellow_jobs', 5, 'งานเหลือง (ราย)', 'ระบบนับให้จากอายุงาน แก้ได้', 'yel') +
      field('red_jobs', 5, 'งานแดง (ราย)', 'ระบบนับให้จากอายุงาน แก้ได้', 'red') +
      field('workers', 6, 'คนวิ่งงานวันนี้ (คน)', 'ระบบนับจากคนที่ส่งรูป: ' + p.people + ' คน') +
      field('sick', 7, 'ป่วย (คน)', '') + field('leave', 7, 'ลา (คน)', '') +
      field('resigned', 7, 'พนักงานลาออก (คน)', '') + field('short_staff', 7, 'พนักงานขาด (คน)', 'จำนวนคนที่ยังไม่ครบตามที่ต้องมี') +
      '<div class="ds-f ds-wide"><label for="ds_note"><em>8</em>หมายเหตุ / ปัญหาที่ทำให้งานล่าช้า</label><textarea id="ds_note" data-f="note" maxlength="1000" placeholder="เช่น ฝนตกหนักช่วงบ่าย ออกงานไม่ได้ 2 ชม."></textarea>' +
      '<div class="ds-tags">' + NOTE_TAGS.map(function (t) { return '<button type="button" data-ds="tag">' + esc(t) + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="ds-bar ds-actions" style="margin:14px 0 0">' +
      (ro ? '<button type="button" class="ds-btn pri" data-ds="edit">✏️ แก้ไข</button>'
        : '<button type="submit" class="ds-btn pri"' + (st.saving ? ' disabled' : '') + '>' + (st.saving ? 'กำลังบันทึก…' : r ? '💾 บันทึกการแก้ไข' : '💾 บันทึกรายงาน') + '</button>' + (r ? '<button type="button" class="ds-btn" data-ds="cancel">ยกเลิก</button>' : '')) +
      '<span style="color:#7b6a93;font-size:13px">' + (r ? 'บันทึกล่าสุด ' + esc(bkkTime(r.updated_at)) + ' น. โดย ' + esc(r.updated_by || '-') : 'ยังไม่ได้บันทึกของวันนี้') + '</span></div></form>';
    var logs = st.logs[c] || [];
    h += '<div class="ds-card"><h3 style="margin:0 0 8px;font-size:17px">ภาพรวมของไซด์นี้</h3><div class="ds-big" id="dsPct">0</div><div style="color:#7b6a93;margin-bottom:10px">คงเหลือ (ราย)</div>' +
      '<div class="ds-mini" id="dsMini"></div>' +
      '<div class="ds-note">เหลือง = อายุ ' + rule.yellowFrom + '–' + (rule.redFrom - 1) + ' วัน · แดง = เกิน ' + (rule.redFrom - 1) + ' วัน (มีค่าปรับ) · นับวันที่งานออกเป็นวันที่ 1</div>' +
      (logs.length ? '<div class="ds-hist"><b>ประวัติการบันทึก</b><br>' + logs.map(function (l) { return esc(bkkTime(l.saved_at)) + ' น. · ' + esc(l.saved_by || '-') + ' · ' + (l.action === 'edit' ? 'แก้ไขรายงาน' : 'บันทึกรายงาน'); }).join('<br>') + '</div>' : '') +
      '</div></div>';
    return h;
  }
  var touched = {};
  function setForm(vals, ro) {
    touched = {};
    FIELDS.forEach(function (k) { var e = document.getElementById('ds_' + k); if (e) { e.value = vals[k] == null ? '' : vals[k]; e.readOnly = ro; } });
    var note = document.getElementById('ds_note'); if (note) { note.value = vals.note || ''; note.readOnly = ro; }
    // a saved report keeps the yellow/red the staff confirmed; a new one is filled from the age of the jobs
    if (vals.yellow_jobs != null) touched.yellow_jobs = true;
    if (vals.red_jobs != null) touched.red_jobs = true;
    calc();
  }
  function fillForm() {
    var c = st.site, r = st.reports[c], p = st.photos[c] || {};
    if (r) {
      var v = {}; FIELDS.forEach(function (k) { v[k] = r[k]; }); v.note = r.note;
      var row = siteRow(st.hist[c], st.date, ruleOf(c)); v.new_jobs = row.new_jobs; v.remaining = row.remaining;
      setForm(v, !st.editing);
    } else setForm({ done_jobs: p.cas || '', workers: p.people || '' }, false);
  }
  function box(id) { return document.getElementById('ds_' + id); }
  function filled(id) { var e = box(id); return !!e && e.value.trim() !== ''; }
  function calc() {
    if (!box('carried')) return;
    var c = st.site, rule = ruleOf(c), L = siteLedger(st.hist[c], st.date);
    var nj = n(box('new_jobs').value), dj = n(box('done_jobs').value), expect = Math.max(0, L.carried + nj - dj);
    var hasRem = filled('remaining'), rem = hasRem ? n(box('remaining').value) : expect;
    var paid = L.carried + nj - dj - rem;
    box('carried').value = L.carried;
    box('paid').value = hasRem && filled('new_jobs') && filled('done_jobs') ? paid : '';
    var eq = document.getElementById('dsEq');
    if (eq) eq.innerHTML = 'ถ้าไม่มีใครจ่าย คงเหลือจะเป็น ' + num(L.carried) + ' + ' + num(nj) + ' − ' + num(dj) + ' = <b>' + num(L.carried + nj - dj) + '</b>' +
      (hasRem ? (paid < 0 ? ' · <span class="ds-bad">⚠ คงเหลือที่กรอก (' + num(rem) + ') มากกว่าที่ควรเป็น เช็กตัวเลขอีกครั้ง</span>' : ' · กรอกคงเหลือ <b>' + num(rem) + '</b> → <b class="ds-ok">จ่ายแล้ว ' + num(paid) + ' ราย</b>') : ' · กรอกช่อง 4 คงเหลือจริงหลังหักรายที่จ่ายแล้ว');
    var lots = applyDay(L.lots, st.date, nj, rem), ag = aging(lots, st.date, rule);
    if (!touched.yellow_jobs && !box('yellow_jobs').readOnly) box('yellow_jobs').value = ag.y;
    if (!touched.red_jobs && !box('red_jobs').readOnly) box('red_jobs').value = ag.r;
    var tb = document.getElementById('dsLots');
    if (tb) {
      var shown = lots.filter(function (l) { return l.before > 0 || l.q > 0 || l.cut > 0; });
      tb.innerHTML = shown.length ? '<table class="ds-t"><thead><tr><th class="nm">งานค้าง แยกตามวันที่งานออก</th><th>ค้างก่อนวันนี้</th><th>ตัดออกวันนี้</th><th>คงเหลือ</th><th>อายุวันนี้</th><th class="nm">สถานะ</th></tr></thead><tbody>' +
        shown.map(function (l) {
          var g = ageOf(l.d, st.date), b = bucket(g, rule), redDay = addDays(l.d, rule.redFrom - 1), yDay = addDays(l.d, rule.yellowFrom - 1);
          var s = l.q === 0 ? '<span class="ds-ok">ปิดครบแล้ว ✓</span>' : b === 'r' ? '<span class="ds-pill r">แดง · เกินกำหนด</span>' : b === 'y' ? '<span class="ds-pill y">เหลือง</span> แดง ' + thDate(redDay) + (g === rule.redFrom - 1 ? ' <b class="ds-bad">(พรุ่งนี้)</b>' : '') : 'ปกติ · เหลือง ' + thDate(yDay);
          return '<tr class="' + (l.q > 0 ? (b === 'r' ? 'lv-r' : b === 'y' ? 'lv-y' : '') : '') + '"><td class="nm">' + thDate(l.d) + (l.isNew ? ' (วันนี้)' : '') + (l.extra ? ' (ไม่สมดุล)' : '') + '</td><td>' + (l.isNew || l.extra ? '-' : num(l.before)) + '</td><td>' + (l.cut ? '−' + num(l.cut) : '0') + '</td><td><b>' + num(l.q) + '</b></td><td>' + g + ' วัน</td><td class="nm">' + s + '</td></tr>';
        }).join('') + '</tbody></table><div class="hint">* อายุงานเป็นค่าประมาณ ระบบถือว่างานเก่าถูกทำหรือจ่ายก่อน</div>' : '';
    }
    var v = function (k) { return num((box(k) || {}).value); };
    var big = document.getElementById('dsPct'); if (big) big.textContent = num(rem);
    var mini = document.getElementById('dsMini');
    if (mini) mini.innerHTML = [['ยกมา', num(L.carried)], ['เข้าใหม่', num(nj)], ['ทำได้', num(dj)], ['จ่ายแล้ว', hasRem ? num(Math.max(0, paid)) : '-'], ['ปกติ', num(ag.n)], ['งานเหลือง', v('yellow_jobs')], ['งานแดง', v('red_jobs')], ['จะแดงพรุ่งนี้', num(ag.soon)], ['คนวิ่งงาน', v('workers') + ' คน'], ['ป่วย / ลา', v('sick') + ' / ' + v('leave') + ' คน'], ['ลาออก / ขาด', v('resigned') + ' / ' + v('short_staff') + ' คน']]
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
      st.reports = {}; st.logs = {}; st.hist = {};
      (j.history || []).concat(j.reports || []).forEach(function (r) { if (r.report_date <= date) (st.hist[r.site_code] = st.hist[r.site_code] || []).push(r); });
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
    FIELDS.forEach(function (k) { v[k] = n(box(k).value); });
    v.note = document.getElementById('ds_note').value;
    return v;
  }
  async function onSubmit(e) {
    if (e.target.id !== 'dsForm') return;
    e.preventDefault();
    if (st.saving) return;
    var need = [['new_jobs', '2 งานเข้าใหม่วันนี้ (ไม่มีให้ใส่ 0)'], ['done_jobs', '3 ทำได้วันนี้'], ['remaining', '4 คงเหลือจริง']];
    for (var i = 0; i < need.length; i++) if (!filled(need[i][0])) { alert('กรุณากรอกช่อง ' + need[i][1]); box(need[i][0]).focus(); return; }
    var v = formValues(), keepTouched = touched, carried = siteLedger(st.hist[st.site], st.date).carried;
    if (v.remaining > carried + v.new_jobs - v.done_jobs) { alert('คงเหลือจริง (' + num(v.remaining) + ') มากกว่า ยกมา + เข้าใหม่ − ทำได้ (' + num(carried + v.new_jobs - v.done_jobs) + ')\nกรุณาเช็กตัวเลขอีกครั้ง'); box('remaining').focus(); return; }
    st.saving = true; st.err = ''; render(); setForm(v, false); touched = keepTouched;
    try {
      await api('save', Object.assign({ date: st.date, site_code: st.site }, v));
      st.editing = false; st.saving = false;
      await load();
    } catch (er) {
      st.saving = false; st.err = 'บันทึกไม่สำเร็จ: ' + ((er && er.message) || er);
      if (/INVALID_BALANCE/.test(st.err)) st.err = 'บันทึกไม่สำเร็จ: คงเหลือมากกว่ายอดที่ควรเป็น (ยอดยกมาอาจเปลี่ยนเพราะมีคนแก้รายงานวันก่อน) กดรีเฟรชแล้วลองใหม่';
      render(); setForm(v, false); touched = keepTouched; calc();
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
    if (a === 'edit') { st.editing = true; render(); var t = document.getElementById('ds_new_jobs'); if (t) t.focus(); }
    if (a === 'cancel') { st.editing = false; st.err = ''; render(); }
    if (a === 'tag') { var note = document.getElementById('ds_note'); if (note && !note.readOnly) { var v = note.value.trim(); note.value = (v ? v + ' · ' : '') + b.textContent; } }
    if (a === 'copy' && st.loaded) {
      var text = lineText(st.date, computeRows(), siteName, st.loadedAt ? bkkTime(new Date(st.loadedAt).toISOString()) : '');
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
    if (f === 'yellow_jobs' || f === 'red_jobs') touched[f] = t.value.trim() !== '';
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
