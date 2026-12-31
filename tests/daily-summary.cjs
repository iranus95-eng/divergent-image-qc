// node tests/daily-summary.cjs — pure helpers of js/daily-summary.js (เมนูสรุปงานรายวัน)
const assert = require('assert');
const ds = require('../js/daily-summary.js');

assert.strictEqual(ds.rawDate('2026-12-31'), '31122569');
assert.strictEqual(ds.thDate('2026-12-31'), '31 ธ.ค. 69');
assert.strictEqual(ds.addDays('2026-12-31', 1), '2027-01-01');
assert.strictEqual(ds.addDays('2027-03-01', -1), '2027-02-28');
assert.strictEqual(ds.bangkokToday(Date.parse('2026-12-31T17:30:00Z')), '2027-01-01');
assert.strictEqual(ds.bkkTime('2026-12-31T10:42:44.948+00:00'), '17:42');
assert.strictEqual(ds.shortSite('การไฟฟ้าส่วนภูมิภาคสาขานางรอง'), 'นางรอง');

const sites = [
  { code: 'NANGRONG', name: 'การไฟฟ้าส่วนภูมิภาคสาขานางรอง', province: 'บุรีรัมย์', start: '2026-12-31' },
  { code: 'SATUEK', name: 'การไฟฟ้าส่วนภูมิภาคสาขาสตึก', province: 'บุรีรัมย์', start: '2026-12-31' },
  { code: 'THATUM', name: 'การไฟฟ้าส่วนภูมิภาคสาขาท่าตูม', province: 'สุรินทร์', start: '2027-01-05' },
];
const rows = [
  { site_code: 'NANGRONG', raw_date: '31122569', image_count: 269, ca_count: 256, employee_name: 'นายก', created_at: '2026-12-31T10:42:44Z' },
  { site_code: 'NANGRONG', raw_date: '31122569', image_count: 91, ca_count: 89, employee_name: 'นายข', created_at: '2026-12-31T10:06:13Z' },
  { site_code: 'NANGRONG', raw_date: '31122569', image_count: 10, ca_count: 10, employee_name: 'นายข', created_at: '2026-12-31T03:00:00Z' },
  { site_code: 'NANGRONG', raw_date: '30122569', image_count: 50, ca_count: 50, employee_name: 'นายค', created_at: '2026-12-30T09:00:00Z' },
  { site_code: 'SATUEK', raw_date: '30122569', image_count: 5, ca_count: 5, employee_name: 'นายง', created_at: '2026-12-30T09:00:00Z' },
  { site_code: 'UNKNOWN', raw_date: '31122569', image_count: 3, ca_count: 3, site_name: 'ไซด์ใหม่', employee_name: 'x', created_at: '2026-12-31T05:00:00Z' },
];
const s = ds.summarize(sites, rows, '2026-12-31');
const nr = s.sites.find((x) => x.code === 'NANGRONG');
assert.strictEqual(nr.state, 'sent');
assert.strictEqual(nr.people.length, 2);
assert.strictEqual(nr.images, 370);
assert.strictEqual(nr.batches, 3);
assert.deepStrictEqual(nr.recentMissing, ['นายค']);
assert.strictEqual(nr.last, '2026-12-31T10:42:44Z');
const nb = nr.people.find((p) => p.name === 'นายข');
assert.strictEqual(nb.first, '2026-12-31T03:00:00Z');
assert.strictEqual(s.sites.find((x) => x.code === 'SATUEK').state, 'missing');
assert.strictEqual(s.sites.find((x) => x.code === 'THATUM').state, 'notStarted');
assert.ok(s.sites.find((x) => x.code === 'UNKNOWN'), 'a site not in the list that sent today is still shown');
assert.strictEqual(s.totals.sites, 3);  // NANGRONG, SATUEK, UNKNOWN (THATUM not started)
assert.strictEqual(s.totals.sent, 2);
assert.strictEqual(s.totals.missing, 1);
assert.strictEqual(s.totals.recentMissing, 2);

const text = ds.lineText(s, '17:45');
assert.ok(text.includes('สรุปงานประจำวันที่ 31 ธ.ค. 69 (ข้อมูล ณ 17:45 น.)'));
assert.ok(text.includes('ส่งงานแล้ว 2/3 ไซด์'));
assert.ok(text.includes('• นางรอง 2 คน 370 รูป (ยังไม่ส่ง 1 คน)'));
assert.ok(text.includes('❌ ยังไม่ส่ง 1 ไซด์\n• สตึก'));
assert.ok(!text.includes('ท่าตูม'));
console.log('daily-summary ok');
