/* สรุปงานรายวัน (2026-12-31)
 * One page that shows, for a work date, which sites sent photos (image_batches.raw_date), who sent them,
 * how many photos / CA and when, and which sites or employees have not sent yet — so the office no longer
 * has to phone every site for its daily report. "คัดลอกสรุป" makes a text to paste in a LINE group.
 * Data: qc-api action "daily-summary" (the date and the 7 days before it). Sites: the QC site list in
 * index.html (#siteSelect without data-qc-hidden, grouped by QC_SITE_PROVINCES).
 * Visible to everyone with QC access, like the ตรวจสอบงาน menu.
 */
(function () {
  'use strict';

  // ---------------------------------------------------------------- pure helpers (also used by tests/daily-summary.cjs)
  var TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function num(n) { return (Number(n) || 0).toLocaleString('en-US'); }
  // Bangkok calendar day, "2026-12-31"
  function bangkokToday(now) { return new Date((now == null ? Date.now() : now) + 7 * 3600 * 1000).toISOString().slice(0, 10); }
  function addDays(iso, n) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + n * 86400000).toISOString().slice(0, 10);
  }
  // "2026-12-31" -> "31122569" (image_batches.raw_date)
  function rawDate(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? m[3] + m[2] + (+m[1] + 543) : ''; }
  // "2026-12-31" -> "31 ธ.ค. 69"
  function thDate(iso) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? (+m[3]) + ' ' + TH_MONTHS[+m[2] - 1] + ' ' + String(+m[1] + 543).slice(-2) : ''; }
  // ISO timestamp -> "17:42" Bangkok
  function bkkTime(ts) { var t = Date.parse(ts); return isNaN(t) ? '' : new Date(t + 7 * 3600 * 1000).toISOString().slice(11, 16); }
  function shortSite(name) { return String(name || '').replace(/^การไฟฟ้าส่วนภูมิภาค/, '').replace(/^(สาขา|อำเภอ|จังหวัด)/, '').trim(); }
  function personKey(r) { return String(r.employee_name || r.uploaded_by_username || '').replace(/\s+/g, ' ').trim() || '(ไม่ระบุชื่อ)'; }

  /* sites: [{code, name, province, start}] in display order; rows: image_batches of the date and the days before.
   * Returns {date, sites:[{..., state, people, recentMissing, batches, images, cas, last}], totals}.
   * state: 'sent' | 'missing' | 'notStarted' (contract starts after the date). */
  function summarize(sites, rows, date) {
    var today = rawDate(date), byCode = {}, out = [];
    sites.forEach(function (s) { byCode[s.code] = { today: {}, recent: {} }; });
    (rows || []).forEach(function (r) {
      var code = String(r.site_code || '').trim();
      if (!byCode[code]) { byCode[code] = { today: {}, recent: {}, extra: true, name: r.site_name || code }; }
      var k = personKey(r), bucket = r.raw_date === today ? byCode[code].today : byCode[code].recent;
      var p = bucket[k] || (bucket[k] = { name: k, batches: 0, images: 0, cas: 0, first: '', last: '' });
      p.batches += 1; p.images += Number(r.image_count) || 0; p.cas += Number(r.ca_count) || 0;
      if (!p.first || r.created_at < p.first) p.first = r.created_at;
      if (!p.last || r.created_at > p.last) p.last = r.created_at;
    });
    var all = sites.slice();
    Object.keys(byCode).forEach(function (c) { if (byCode[c].extra && Object.keys(byCode[c].today).length) all.push({ code: c, name: byCode[c].name, province: 'อื่น ๆ', start: '' }); });
    var t = { sites: 0, sent: 0, missing: 0, notStarted: 0, people: 0, recentMissing: 0, batches: 0, images: 0, cas: 0 };
    all.forEach(function (s) {
      var d = byCode[s.code];
      var people = Object.keys(d.today).map(function (k) { return d.today[k]; }).sort(function (a, b) { return a.last < b.last ? 1 : -1; });
      var recentMissing = Object.keys(d.recent).filter(function (k) { return !d.today[k]; }).sort(function (a, b) { return a.localeCompare(b, 'th'); });
      var row = { code: s.code, name: s.name, province: s.province, start: s.start || '', people: people, recentMissing: recentMissing, batches: 0, images: 0, cas: 0, last: '' };
      people.forEach(function (p) { row.batches += p.batches; row.images += p.images; row.cas += p.cas; if (p.last > row.last) row.last = p.last; });
      row.state = people.length ? 'sent' : (row.start && row.start > date ? 'notStarted' : 'missing');
      t.sites += row.state === 'notStarted' ? 0 : 1;
      t[row.state] += 1;
      t.people += people.length; t.recentMissing += row.state === 'notStarted' ? 0 : recentMissing.length;
      t.batches += row.batches; t.images += row.images; t.cas += row.cas;
      out.push(row);
    });
    return { date: date, sites: out, totals: t };
  }

  // text to paste in a LINE group
  function lineText(sum, asOf) {
    var t = sum.totals, lines = [];
    lines.push('📋 สรุปงานประจำวันที่ ' + thDate(sum.date) + (asOf ? ' (ข้อมูล ณ ' + asOf + ' น.)' : ''));
    lines.push('ส่งงานแล้ว ' + t.sent + '/' + t.sites + ' ไซด์ · ' + t.people + ' คน · ' + num(t.images) + ' รูป · ' + num(t.cas) + ' CA');
    var sent = sum.sites.filter(function (s) { return s.state === 'sent'; });
    var missing = sum.sites.filter(function (s) { return s.state === 'missing'; });
    if (sent.length) {
      lines.push('', '✅ ส่งแล้ว ' + sent.length + ' ไซด์');
      sent.forEach(function (s) {
        lines.push('• ' + shortSite(s.name) + ' ' + s.people.length + ' คน ' + num(s.images) + ' รูป' + (s.recentMissing.length ? ' (ยังไม่ส่ง ' + s.recentMissing.length + ' คน)' : ''));
      });
    }
    if (missing.length) {
      lines.push('', '❌ ยังไม่ส่ง ' + missing.length + ' ไซด์');
      missing.forEach(function (s) { lines.push('• ' + shortSite(s.name)); });
    }
    return lines.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { rawDate: rawDate, thDate: thDate, addDays: addDays, bangkokToday: bangkokToday, bkkTime: bkkTime, shortSite: shortSite, summarize: summarize, lineText: lineText };
    return;
  }

  // ---------------------------------------------------------------- page
  var st = { date: '', data: null, sum: null, err: '', loading: false, filter: 'all', open: {}, loadedAt: 0, partial: false };
  var timer = 0;

  function siteList() {
    var sel = document.getElementById('siteSelect'); if (!sel) return [];
    var opts = Array.prototype.filter.call(sel.options, function (o) { return o.value && !o.getAttribute('data-qc-hidden'); });
    var prov = {}, order = [];
    try { (window.QC_SITE_PROVINCES || []).forEach(function (g) { g[1].forEach(function (c) { prov[c] = g[0]; order.push(c); }); }); } catch (_) {}
    var list = opts.map(function (o) { return { code: o.value, name: o.text, province: prov[o.value] || 'อื่น ๆ', start: o.getAttribute('data-qc-start') || '' }; });
    list.sort(function (a, b) {
      var ia = order.indexOf(a.code), ib = order.indexOf(b.code);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
    return list;
  }

  function style() {
    if (document.getElementById('dailySummaryStyle')) return;
    var s = document.createElement('style'); s.id = 'dailySummaryStyle';
    s.textContent =
      '#dailySummaryWorkspace .ds-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:4px 0 14px}' +
      '#dailySummaryWorkspace .ds-bar input[type=date]{padding:8px 10px;border:1px solid #d8c9ee;border-radius:9px;font-weight:700}' +
      '#dailySummaryWorkspace .ds-bar button{border:1px solid #d8c9ee;background:#fff;color:#4b2486;border-radius:9px;padding:8px 12px;font-weight:700;cursor:pointer}' +
      '#dailySummaryWorkspace .ds-bar button.primary{background:linear-gradient(135deg,#6531b4,#8952d4);color:#fff;border:0}' +
      '#dailySummaryWorkspace .ds-bar .ds-asof{color:#7b6a93;font-size:13px;margin-left:auto}' +
      '.ds-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px}' +
      '.ds-kpi{background:#faf7ff;border:1px solid #e6dcf5;border-radius:12px;padding:12px 14px}' +
      '.ds-kpi span{display:block;color:#6f5f88;font-size:13px}.ds-kpi b{font-size:24px;color:#2e1a4d}.ds-kpi small{color:#8a7aa3;margin-left:4px}' +
      '.ds-kpi.bad b{color:#c0392b}.ds-kpi.good b{color:#1e8449}' +
      '.ds-filters{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}' +
      '.ds-filters button{border:1px solid #d8c9ee;background:#fff;border-radius:999px;padding:6px 12px;cursor:pointer;font-weight:700;color:#4b2486}' +
      '.ds-filters button.on{background:#4b2486;color:#fff;border-color:#4b2486}' +
      '.ds-prov{margin:14px 0 6px;font-weight:800;color:#4b2486}' +
      '.ds-table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #eadff8;border-radius:10px;overflow:hidden}' +
      '.ds-table th,.ds-table td{padding:8px 10px;border-bottom:1px solid #f0e9fa;text-align:left;font-size:14px;vertical-align:top}' +
      '.ds-table th{background:#f6f1fd;color:#5b4380;font-size:13px}.ds-table td.n{text-align:right;white-space:nowrap}' +
      '.ds-table tr.ds-site{cursor:pointer}.ds-table tr.ds-site:hover{background:#fbf8ff}' +
      '.ds-badge{display:inline-block;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:800;white-space:nowrap}' +
      '.ds-badge.sent{background:#e3f6ea;color:#1e8449}.ds-badge.missing{background:#fde8e6;color:#c0392b}.ds-badge.notStarted{background:#eee;color:#777}' +
      '.ds-warn{color:#b9770e;font-size:12px;font-weight:700}' +
      '.ds-detail td{background:#fcfaff}.ds-people{display:grid;gap:4px}.ds-people div{display:flex;gap:10px;flex-wrap:wrap}' +
      '.ds-people .who{min-width:210px;font-weight:700}.ds-miss{color:#c0392b;margin-top:6px}' +
      '.ds-detail button{margin-top:8px;border:1px solid #d8c9ee;background:#fff;color:#4b2486;border-radius:8px;padding:5px 10px;cursor:pointer;font-weight:700}' +
      '.ds-err{background:#fde8e6;color:#922;border-radius:10px;padding:10px 12px;margin-bottom:10px}' +
      '.ds-note{color:#7b6a93;font-size:13px;margin-top:10px}' +
      '@media(max-width:700px){.ds-table .hide-sm{display:none}.ds-people .who{min-width:0}}';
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
    if (qc && qc.parentNode) qc.parentNode.insertBefore(w, qc.nextSibling); else (document.querySelector('.main-shell') || document.body).appendChild(w);
    return w;
  }

  function kpi(label, value, sub, cls) {
    return '<div class="ds-kpi' + (cls ? ' ' + cls : '') + '"><span>' + esc(label) + '</span><b>' + value + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  }

  function render() {
    var w = page(), sum = st.sum, t = sum && sum.totals;
    var isToday = st.date === bangkokToday();
    var h = '<div class="workspace-title"><div class="workspace-copy"><h2>สรุปงานรายวัน</h2>' +
      '<p>ดูว่าแต่ละไซด์ส่งงานวันนี้หรือยัง ใครส่งแล้ว ส่งกี่รูป โดยไม่ต้องโทรถามทีละไซด์</p></div>' +
      '<div class="workspace-badge">Daily · ' + esc(thDate(st.date)) + '</div></div>';
    h += '<div class="ds-bar"><button data-ds="prev" title="วันก่อนหน้า">◀</button>' +
      '<input type="date" data-ds="date" value="' + esc(st.date) + '" max="' + esc(bangkokToday()) + '">' +
      '<button data-ds="next" title="วันถัดไป"' + (isToday ? ' disabled' : '') + '>▶</button>' +
      (isToday ? '' : '<button data-ds="today">วันนี้</button>') +
      '<button data-ds="reload">↻ รีเฟรช</button>' +
      '<button class="primary" data-ds="copy"' + (sum ? '' : ' disabled') + '>📋 คัดลอกสรุปส่ง LINE</button>' +
      '<span class="ds-asof">' + (st.loading ? 'กำลังโหลด…' : st.loadedAt ? 'ข้อมูล ณ ' + bkkTime(new Date(st.loadedAt).toISOString()) + ' น.' + (isToday ? ' · รีเฟรชเองทุก 5 นาที' : '') : '') + '</span></div>';
    if (st.err) h += '<div class="ds-err">' + esc(st.err) + '</div>';
    if (sum) {
      h += '<div class="ds-kpis">' +
        kpi('ไซด์ที่ส่งงานแล้ว', t.sent, '/ ' + t.sites + ' ไซด์', t.sent === t.sites ? 'good' : '') +
        kpi('ไซด์ที่ยังไม่ส่ง', t.missing, 'ไซด์', t.missing ? 'bad' : 'good') +
        kpi('พนักงานที่ส่งแล้ว', t.people, 'คน' + (st.partial ? '' : (t.recentMissing ? ' · ยังไม่ส่ง ' + t.recentMissing + ' คน' : ''))) +
        kpi('รูปทั้งหมด', num(t.images), 'รูป') +
        kpi('CA ทั้งหมด', num(t.cas), 'CA') + '</div>';
      var f = st.filter;
      h += '<div class="ds-filters">' +
        '<button data-ds="filter" data-v="all" class="' + (f === 'all' ? 'on' : '') + '">ทั้งหมด (' + sum.sites.length + ')</button>' +
        '<button data-ds="filter" data-v="missing" class="' + (f === 'missing' ? 'on' : '') + '">ยังไม่ส่ง (' + t.missing + ')</button>' +
        '<button data-ds="filter" data-v="sent" class="' + (f === 'sent' ? 'on' : '') + '">ส่งแล้ว (' + t.sent + ')</button>' +
        (st.partial ? '' : '<button data-ds="filter" data-v="people" class="' + (f === 'people' ? 'on' : '') + '">มีคนยังไม่ส่ง</button>') + '</div>';
      var rows = sum.sites.filter(function (s) {
        if (f === 'missing') return s.state === 'missing';
        if (f === 'sent') return s.state === 'sent';
        if (f === 'people') return s.state !== 'notStarted' && s.recentMissing.length;
        return true;
      });
      if (!rows.length) h += '<div class="ds-note">ไม่มีไซด์ในกลุ่มนี้</div>';
      var prov = null, open = false;
      rows.forEach(function (s) {
        if (s.province !== prov) {
          if (open) h += '</tbody></table>';
          prov = s.province; open = true;
          h += '<div class="ds-prov">จ.' + esc(prov) + '</div><table class="ds-table"><thead><tr><th>ไซด์งาน</th><th>สถานะ</th><th class="n">คนส่ง</th><th class="n hide-sm">ชุดงาน</th><th class="n">รูป</th><th class="n hide-sm">CA</th><th class="n">ส่งล่าสุด</th></tr></thead><tbody>';
        }
        var badge = s.state === 'sent' ? 'ส่งแล้ว' : s.state === 'missing' ? 'ยังไม่ส่ง' : 'ยังไม่เริ่มงาน';
        h += '<tr class="ds-site" data-ds="toggle" data-k="' + esc(s.code) + '"><td><b>' + esc(shortSite(s.name)) + '</b>' +
          (s.recentMissing.length && s.state !== 'notStarted' && !st.partial ? '<br><span class="ds-warn">ยังไม่ส่ง ' + s.recentMissing.length + ' คน</span>' : '') + '</td>' +
          '<td><span class="ds-badge ' + s.state + '">' + badge + '</span></td>' +
          '<td class="n">' + (s.people.length || '-') + '</td><td class="n hide-sm">' + (s.batches || '-') + '</td>' +
          '<td class="n">' + (s.images ? num(s.images) : '-') + '</td><td class="n hide-sm">' + (s.cas ? num(s.cas) : '-') + '</td>' +
          '<td class="n">' + (s.last ? bkkTime(s.last) + ' น.' : '-') + '</td></tr>';
        if (st.open[s.code]) {
          var d = '<div class="ds-people">';
          if (s.people.length) {
            s.people.forEach(function (p) {
              d += '<div><span class="who">✅ ' + esc(p.name) + '</span><span>' + num(p.images) + ' รูป · ' + num(p.cas) + ' CA · ' + p.batches + ' ชุด</span><span>ส่ง ' + bkkTime(p.first) + (p.last !== p.first ? '–' + bkkTime(p.last) : '') + ' น.</span></div>';
            });
          } else if (!st.partial) d += '<div>ยังไม่มีใครส่งงานของวันนี้</div>';
          d += '</div>';
          if (s.recentMissing.length && !st.partial) d += '<div class="ds-miss">❌ ยังไม่ส่ง (เคยส่งใน 7 วันก่อน): ' + s.recentMissing.map(esc).join(', ') + '</div>';
          if (s.state === 'notStarted') d += '<div class="ds-note">เริ่มงานตามสัญญา ' + esc(thDate(s.start)) + '</div>';
          d += '<button data-ds="qc" data-k="' + esc(s.code) + '">เปิดดูรูปในเมนูตรวจสอบงาน →</button>';
          h += '<tr class="ds-detail"><td colspan="7">' + d + '</td></tr>';
        }
      });
      if (open) h += '</tbody></table>';
      h += '<div class="ds-note">นับจากวันที่ทำงานของชุดรูปที่ส่งเข้าระบบ (ไม่ใช่วันที่อัปโหลด) · "ยังไม่ส่ง" รายคน = คนที่เคยส่งงานของไซด์นี้ใน 7 วันก่อน แต่ยังไม่ส่งของวันที่เลือก · กดที่ไซด์เพื่อดูรายชื่อ</div>';
      if (st.partial) h += '<div class="ds-note">ตอนนี้ยังแสดงรายชื่อพนักงานไม่ได้ (ระบบหลังบ้านยังไม่อัปเดต) จึงแสดงเฉพาะจำนวนรูปต่อไซด์</div>';
    } else if (!st.err) {
      h += '<div class="ds-note">กำลังโหลดข้อมูล…</div>';
    }
    w.innerHTML = h;
  }

  async function fetchRows(date) {
    try {
      var d = await window.qcApi('daily-summary', { date: date, days: 7 });
      if (d && Array.isArray(d.rows)) return { rows: d.rows, partial: false };
    } catch (e) {
      if (!/UNKNOWN_ACTION/.test(String(e && e.message))) throw e;
    }
    // qc-api not updated yet: read each site's batches (no employee names there)
    var raw = rawDate(date), rows = [];
    var lists = await Promise.all(siteList().map(function (s) {
      return window.qcApi('batches', { siteCode: s.code }).then(function (j) { return (j && j.batches) || []; }, function () { return []; });
    }));
    lists.forEach(function (l) { l.forEach(function (b) { if (b.raw_date === raw) rows.push(Object.assign({}, b, { employee_name: b.batch_id })); }); });
    return { rows: rows, partial: true };
  }

  async function load() {
    if (st.loading) return;
    st.loading = true; st.err = ''; render();
    var date = st.date;
    try {
      var r = await fetchRows(date);
      if (date !== st.date) return;
      st.partial = r.partial;
      st.sum = summarize(siteList(), r.rows, date);
      if (st.partial) st.sum.sites.forEach(function (s) { s.people.forEach(function (p) { p.name = 'ชุดงาน ' + p.name; }); });
      st.loadedAt = Date.now();
    } catch (e) {
      st.err = 'โหลดข้อมูลไม่สำเร็จ: ' + ((e && e.message) || e);
    } finally {
      st.loading = false;
      render();
    }
  }

  function setDate(d) {
    var today = bangkokToday();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return;
    st.date = d > today ? today : d; st.sum = null; st.open = {};
    load();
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
    var a = b.getAttribute('data-ds'), k = b.getAttribute('data-k');
    if (a === 'prev') setDate(addDays(st.date, -1));
    if (a === 'next') setDate(addDays(st.date, 1));
    if (a === 'today') setDate(bangkokToday());
    if (a === 'reload') load();
    if (a === 'filter') { st.filter = b.getAttribute('data-v'); render(); }
    if (a === 'toggle') { st.open[k] = !st.open[k]; render(); }
    if (a === 'qc') {
      e.stopPropagation();
      try { window.switchWorkspace('qc'); if (typeof window.chooseQcSite === 'function') window.chooseQcSite(k); } catch (_) {}
    }
    if (a === 'copy' && st.sum) {
      var text = lineText(st.sum, st.loadedAt ? bkkTime(new Date(st.loadedAt).toISOString()) : '');
      copyText(text).then(function () { b.textContent = '✓ คัดลอกแล้ว วางในไลน์ได้เลย'; setTimeout(render, 2500); },
        function () { window.prompt('คัดลอกข้อความนี้', text); });
    }
  }
  function onChange(e) {
    if (e.target.getAttribute('data-ds') === 'date') setDate(e.target.value);
  }

  // ---------------------------------------------------------------- menu (same permission as ตรวจสอบงาน)
  function canSee() {
    try { return !!(window.effectiveMenuAccess && window.effectiveMenuAccess().qc); } catch (_) { return false; }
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
    if (!canSee()) { alert('เมนูสรุปงานรายวันเปิดให้เฉพาะผู้มีสิทธิ์ตรวจสอบงาน (QC)'); return; }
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
    render();
    load();
    clearInterval(timer);
    timer = setInterval(function () {
      if (w.style.display === 'none') { clearInterval(timer); return; }
      if (document.visibilityState === 'visible' && st.date === bangkokToday()) load();
    }, 5 * 60 * 1000);
  }
  window.openDailySummary = showPage;

  function boot() {
    ensureNav();
    var t = 0;
    new MutationObserver(function () { clearTimeout(t); t = setTimeout(function () { ensureNav(); syncNav(); }, 150); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();
