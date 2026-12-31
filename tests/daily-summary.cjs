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

const reports = {
  PHON: { total_jobs: 450, done_jobs: 346, yellow_jobs: 60, red_jobs: 20, workers: 3, sick: 0, leave: 0, note: 'ฝนตก' },
  BANPHAI: { total_jobs: 500, done_jobs: 258, yellow_jobs: 120, red_jobs: 35, workers: 1, sick: 0, leave: 2, resigned: 1, short_staff: 2, note: '' },
  NANGRONG: { total_jobs: 850, done_jobs: 768, yellow_jobs: 40, red_jobs: 14, workers: 4, sick: 1, leave: 0, note: '' },
};
const t = ds.sumReports(ds.STAFF_GROUPS[0].sites, reports);
assert.deepStrictEqual([t.sites, t.sent, t.total_jobs, t.done_jobs, t.left, t.red_jobs, t.leave, t.resigned, t.short_staff], [6, 2, 950, 604, 346, 55, 2, 1, 2]);
assert.strictEqual(ds.percent(604, 950), 64);
assert.strictEqual(ds.percent(5, 0), 0);

const text = ds.lineText('2026-12-31', reports, (c) => c, '18:05');
assert.ok(text.startsWith('📋 สรุปงานประจำวันที่ 31 ธ.ค. 69 (ข้อมูล ณ 18:05 น.)'));
assert.ok(text.includes('ส่งรายงาน 3/31 ไซด์'));
assert.ok(text.includes('【พี่อ้น】 ส่ง 2/6 · ทำได้ 604/950 · แดง 55'));
assert.ok(text.includes('⚠ PHON: ฝนตก'));
assert.ok(text.includes('❌ ยังไม่ส่ง: KHONKAEN, KRANUAN, NONGSONGHONG, BANFANG'));
console.log('daily-summary ok');
