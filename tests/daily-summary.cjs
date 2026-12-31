// node tests/daily-summary.cjs — pure helpers of js/daily-summary.js (เมนูสรุปงานรายวัน)
const assert = require('assert');
const fs = require('fs');
const ds = require('../js/daily-summary.js');

// 31 sites in 5 staff groups, each code once, all present in the QC site list
const codes = ds.STAFF_GROUPS.flatMap((g) => g.sites);
assert.strictEqual(codes.length, 31);
assert.strictEqual(new Set(codes).size, 31);
const html = fs.readFileSync(__dirname + '/../index.html', 'utf8');
for (const c of codes) assert.ok(html.includes('<option value="' + c + '"'), c + ' missing from #siteSelect');
assert.deepStrictEqual(ds.STAFF_GROUPS.map((g) => g.name), ['พี่อ้น', 'พี่อุ๊', 'อาทิตย์', 'แม็ค', 'BB']);
assert.strictEqual(ds.staffOf('NANGRONG'), 'อาทิตย์');
assert.ok(ds.isStaffUser('StaffBB'));
assert.ok(!ds.isStaffUser('fcyp46777501-03'));

assert.strictEqual(ds.thDate('2026-12-31'), '31 ธ.ค. 69');
assert.strictEqual(ds.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(ds.bangkokToday(Date.parse('2026-12-31T17:30:00Z')), '2027-01-01');
assert.strictEqual(ds.bkkTime('2026-12-31T10:42:44.948+00:00'), '17:42');

// carry-forward: 31 Dec (old form) 100 jobs, 30 done -> 70 left, all dated 31 Dec
const legacy = { report_date: '2026-12-31', total_jobs: 100, done_jobs: 30, yellow_jobs: 0, red_jobs: 0 };
let L = ds.siteLedger([legacy], '2027-01-01');
assert.deepStrictEqual([L.carried, L.prevDate, L.today], [70, '2026-12-31', null]);
// 1 Jan: 20 new, 40 done, 45 left -> paid 5; the 45 taken come off the oldest lot (31 Dec)
const jan1 = { report_date: '2027-01-01', new_jobs: 20, done_jobs: 40, remaining: 45, yellow_jobs: 0, red_jobs: 0, workers: 2, sick: 1, note: 'ฝนตก' };
let row = ds.siteRow([legacy, jan1], '2027-01-01');
assert.deepStrictEqual([row.sent, row.carried, row.new_jobs, row.done_jobs, row.paid, row.remaining, row.normal], [true, 70, 20, 40, 5, 45, 45]);
L = ds.siteLedger([legacy, jan1], '2027-01-02');
assert.deepStrictEqual(L.lots, [{ d: '2026-12-31', in: 100, q: 25 }, { d: '2027-01-01', in: 20, q: 20 }]);
// ages: day it came out = day 1; 5–7 เหลือง, 8+ แดง; age 7 = จะแดงพรุ่งนี้
assert.strictEqual(ds.ageOf('2026-12-31', '2027-01-04'), 5);
assert.deepStrictEqual(['2027-01-03', '2027-01-04', '2027-01-06', '2027-01-07'].map((d) => ds.bucket(ds.ageOf('2026-12-31', d))), ['n', 'y', 'y', 'r']);
row = ds.siteRow([legacy, jan1], '2027-01-06'); // not sent: 25 of 31 Dec are age 7, 20 of 1 Jan age 6
assert.deepStrictEqual([row.sent, row.remaining, row.yellow, row.red, row.soon], [false, 45, 45, 0, 25]);
row = ds.siteRow([legacy, jan1], '2027-01-07');
assert.deepStrictEqual([row.yellow, row.red, row.soon], [20, 25, 20]);
// a site with a longer limit
assert.strictEqual(ds.bucket(9, { yellowFrom: 5, redFrom: 13 }), 'y');
// more left than expected becomes a lot of that day instead of going negative
const lots = ds.applyDay([{ d: '2027-01-01', in: 10, q: 10 }], '2027-01-02', 0, 12);
assert.deepStrictEqual(lots.map((l) => [l.d, l.q, !!l.extra]), [['2027-01-01', 10, false], ['2027-01-02', 2, true]]);

const rows = {};
ds.STAFF_GROUPS.flatMap((g) => g.sites).forEach((c) => { rows[c] = ds.siteRow([], '2027-01-01'); });
rows.KHONKAEN = ds.siteRow([legacy, jan1], '2027-01-01');
rows.PHON = ds.siteRow([{ report_date: '2026-12-31', total_jobs: 50, done_jobs: 0 }], '2027-01-01');
const t = ds.sumRows(ds.STAFF_GROUPS[0].sites, rows);
assert.deepStrictEqual([t.sites, t.sent, t.carried, t.new_jobs, t.done_jobs, t.paid, t.remaining, t.sick], [6, 1, 120, 20, 40, 5, 95, 1]);
assert.strictEqual(ds.percent(604, 950), 64);

const text = ds.lineText('2027-01-01', rows, (c) => c, '18:05');
assert.ok(text.startsWith('📋 สรุปงานประจำวันที่ 1 ม.ค. 70 (ข้อมูล ณ 18:05 น.)'), text);
assert.ok(text.includes('ส่งรายงาน 1/31 ไซด์'));
assert.ok(text.includes('ยกมา 120 · เข้าใหม่ 20 · ทำได้ 40 · จ่ายแล้ว 5 · คงเหลือ 95'));
assert.ok(text.includes('【พี่อ้น】 ส่ง 1/6 · ทำได้ 40 · คงเหลือ 95 · แดง 0'));
assert.ok(text.includes('⚠ KHONKAEN: ฝนตก'));
assert.ok(text.includes('❌ ยังไม่ส่ง: BANPHAI, PHON, KRANUAN, NONGSONGHONG, BANFANG'));
console.log('daily-summary ok');
