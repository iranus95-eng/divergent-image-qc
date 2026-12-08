// แผนที่ตารางประมูลแจ้งเตือน (js/notice-map.js): which district each row of the table marks
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const root=path.join(__dirname,'..');
const ctx={window:{}};
vm.runInNewContext(fs.readFileSync(path.join(root,'js/notice-map-data.js'),'utf8'),ctx);
vm.runInNewContext(fs.readFileSync(path.join(root,'js/notice-map.js'),'utf8'),ctx);
const M=ctx.window.NoticeMap;
const of=site=>JSON.parse(JSON.stringify(M.districtsOf({site}).map(d=>d.p+'/'+d.n)));

assert.equal(ctx.window.NOTICE_MAP_DATA.districts.length,228);   // 12 provinces (user, 26 พ.ย. 69)
assert.equal(ctx.window.NOTICE_MAP_DATA.provinces.length,12);
// site names as they are in the table
assert.deepEqual(of('ขอนแก่น'),['ขอนแก่น/เมืองขอนแก่น']);
assert.deepEqual(of('ขอนแก่น 2'),['ขอนแก่น/เมืองขอนแก่น']);
assert.deepEqual(of('นม1'),['นครราชสีมา/เมืองนครราชสีมา']);
assert.deepEqual(of('นครราชสีมา 2'),['นครราชสีมา/เมืองนครราชสีมา']);
assert.deepEqual(of('เมืองนครราชสีมา 3'),['นครราชสีมา/เมืองนครราชสีมา']);
assert.deepEqual(of('ลำปลายมาศ + หนองหงส์'),['บุรีรัมย์/ลำปลายมาศ','บุรีรัมย์/หนองหงส์']);
assert.deepEqual(of('ท่าตูม'),['สุรินทร์/ท่าตูม']);
assert.deepEqual(of('บุรีรัมย์'),['บุรีรัมย์/เมืองบุรีรัมย์']);
assert.deepEqual(of('ชัยภูมิ'),['ชัยภูมิ/เมืองชัยภูมิ']);
assert.deepEqual(of('จอหอ'),['นครราชสีมา/เมืองนครราชสีมา']);
assert.deepEqual(of('หมูสี'),['นครราชสีมา/ปากช่อง']);
assert.deepEqual(of('กฟส.หมูสี'),['นครราชสีมา/ปากช่อง']);
// ต.หมูสี is drawn inside ปากช่อง, with its own name, and goes green with ปากช่อง when won (user, 11 พ.ย. 69)
{ const t=ctx.window.NOTICE_MAP_DATA.tambons; assert.deepEqual(JSON.parse(JSON.stringify(t.map(x=>x.p+'/'+x.a+'/'+x.n))),['นครราชสีมา/ปากช่อง/หมูสี']);
  const h=M.html([{id:1,site:'ปากช่อง',status:'ชนะประมูล'}]);
  assert.ok(h.includes('>ต.หมูสี</text>'));
  assert.ok(/class="nm-tb won" fill="#f9e4c5"/.test(h));   // a won district keeps its province colour, with a red outline
  assert.ok(h.includes('รวม ต.หมูสี'));
  assert.ok(M.pictureSvg([{id:1,site:'ปากช่อง',status:'ชนะประมูล'}],'').svg.includes('>ต.หมูสี</text>')); }
assert.deepEqual(of('อุดรธานี'),[]);   // outside the 12 provinces
assert.deepEqual(of('สว่างแดนดิน'),[]);
// the 7 provinces added on 26 พ.ย. 69
assert.deepEqual(of('ร้อยเอ็ด 2'),['ร้อยเอ็ด/เมืองร้อยเอ็ด']);
assert.deepEqual(of('ยโสธร'),['ยโสธร/เมืองยโสธร']);
assert.deepEqual(of('มหาสารคาม'),['มหาสารคาม/เมืองมหาสารคาม']);
assert.deepEqual(of('ขุขันธ์'),['ศรีสะเกษ/ขุขันธ์']);
assert.deepEqual(of('กฟจ.อุบลราชธานี'),['อุบลราชธานี/เมืองอุบลราชธานี']);
// every district of COVER exists
Object.keys(M.COVER).forEach(k=>{ assert.ok(of(k.split('/')[1]).includes(k),k); M.COVER[k].forEach(c=>assert.ok(of(c.split('/')[1]).includes(c),c)); });

// a win beats a wait or a loss on the same district; the office's other districts are ticked only when won; cancelled rows mark nothing
const rows=[
  {site:'นครราชสีมา 2',status:'ชนะประมูล',qty:120000},{site:'นม1',status:null},
  {site:'ขอนแก่น 2',status:'ไม่ชนะประมูล'},
  {site:'โชคชัย',status:'ไม่ชนะประมูล'},
  {site:'พล',status:'ไม่ชนะประมูล'},
  {site:'บัวใหญ่',status:null},
  {site:'พิมาย',status:'ยกเลิก'},
  {site:'อุดรธานี',status:null},
];
const mk=M.marks(rows), st=k=>M.state(mk.m[k]);
assert.equal(st('นครราชสีมา/เมืองนครราชสีมา'),'won');
assert.equal(st('นครราชสีมา/ขามทะเลสอ'),'won');
assert.equal(st('ขอนแก่น/เมืองขอนแก่น'),'lost');
assert.equal(st('ขอนแก่น/พระยืน'),'');
assert.equal(st('นครราชสีมา/โชคชัย'),'lost');
assert.equal(st('ขอนแก่น/แวงใหญ่'),'');
assert.equal(st('นครราชสีมา/บัวใหญ่'),'wait');
assert.equal(st('นครราชสีมา/พิมาย'),'');
assert.equal(mk.off.length,1);
assert.ok(M.html(rows).includes('nm-svg'));
// waiting sites are not pinned (user, 3 พ.ย. 69) unless picked with 📍 เป้าหมาย in the list (setFocus)
const pins=h=>(h.match(/class="nm-pin"/g)||[]).length;
const aimRows=rows.map((r,i)=>Object.assign({id:i+1},r));
assert.equal(pins(M.html(aimRows)),0);
M.setFocus(6);   // บัวใหญ่, waiting
assert.equal(pins(M.html(aimRows)),2);   // the district and the legend
assert.ok(M.html(aimRows).includes('เป้าหมาย 1 ไซด์: บัวใหญ่'));
assert.ok(M.pictureSvg(aimRows,'').svg.includes('เป้าหมาย 1 ไซด์: บัวใหญ่'));
M.setFocus([1]);   // a won site gets no pin
assert.equal(pins(M.html(aimRows)),0);
// several sites at once (user, 4 พ.ย. 69): บัวใหญ่ and นม1 (waiting), the won one is still skipped
const many=[{id:1,site:'บัวใหญ่'},{id:2,site:'ท่าตูม'},{id:3,site:'พล',status:'ชนะประมูล'},{id:4,site:'สตึก'}];
M.setFocus([1,2,3]);
assert.equal(pins(M.html(many)),3);   // บัวใหญ่, ท่าตูม and the legend; สตึก not picked, พล won
assert.ok(M.html(many).includes('เป้าหมาย 2 ไซด์: บัวใหญ่, ท่าตูม'));
M.setFocus(null);
// a cancelled site announced again (auction day still to come) is waiting again; one with a past day stays cancelled
assert.equal(M.state(M.marks([{site:'พิมาย',status:'ยกเลิก',bid_date:'2099-11-09'}]).m['นครราชสีมา/พิมาย']),'wait');
assert.equal(M.state(M.marks([{site:'พิมาย',status:'ยกเลิก',bid_date:'2020-11-09'}]).m['นครราชสีมา/พิมาย']),'');
console.log('notice-map: ok');
// the downloaded picture: one SVG document with the title, the date and the legend counts
const pic=M.pictureSvg(rows,'');
assert.ok(pic.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
assert.ok(pic.svg.includes('แผนที่ไซด์ประมูลแจ้งเตือน 12 จังหวัด'));
assert.ok(pic.svg.includes('ขอนแก่น • ชัยภูมิ • นครราชสีมา • บุรีรัมย์ • สุรินทร์ • กาฬสินธุ์ • มหาสารคาม • ร้อยเอ็ด • ยโสธร • อำนาจเจริญ • ศรีสะเกษ • อุบลราชธานี'));
assert.equal((pic.svg.match(/class="nm-pb"/g)||[]).length,12);   // a name badge per province
assert.ok(pic.svg.includes('ชนะประมูล 1 ไซด์ • 10,000 ราย/เดือน'));
// a won row without จำนวนราย: วงเงิน ÷ 1.07 ÷ ราคากลาง
assert.ok(M.pictureSvg([{site:'พล',status:'ชนะประมูล',budget:667680,mid_price:8}],'').svg.includes('6,500 ราย/เดือน'));
// the quotation's จำนวนราย (setQty, from the bid table) wins over the table and the budget (บ้านไผ่: 172,488 ราย/ปี)
M.setQty(r=>r.site==='พล'?172488:null);
assert.ok(M.pictureSvg([{site:'พล',status:'ชนะประมูล',budget:667680,mid_price:8}],'').svg.includes('14,374 ราย/เดือน'));
M.setQty(null);
assert.match(pic.name,/^notice-bid-map-\d{4}-\d{2}-\d{2}\.png$/);
console.log('notice-map picture: ok');

// sub-branches named in a quotation: pdf.js text of the น้ำพอง quotation (marks dropped/replaced, words cut in pieces)
const np='การไฟฟ้า กฟส.|นํ|Ê| |าพอง||พื|Ê|นที|É| |ระบบจําหน่าย ... พื้นที่โซน B กฟส.เขาสวนกวาง พืÊนทีÉ ... โซน C กฟส.อุบลรัตน์ขออนุมัติ กฟฟ.ในสังกัด';
const names=M.branchNames(np);
assert.deepEqual(JSON.parse(JSON.stringify(M.districtsOfNames(names,'ขอนแก่น').map(d=>d.n))),['น้ำพอง','เขาสวนกวาง','อุบลรัตน์']);
// the longest name wins (พลับพลาชัย, not พล); a name in two provinces goes to the site's province; กฟจ.<province> is its เมือง
const dn=(t,p)=>JSON.parse(JSON.stringify(M.districtsOfNames(M.branchNames(t),p).map(d=>d.p+'/'+d.n)));
assert.deepEqual(dn('กฟส.พลับพลาชัย ','บุรีรัมย์'),['บุรีรัมย์/พลับพลาชัย']);
assert.deepEqual(dn('กฟส.เฉลิมพระเกียรติ ','นครราชสีมา'),['นครราชสีมา/เฉลิมพระเกียรติ']);
assert.deepEqual(dn('กฟจ.นครราชสีมา ','นครราชสีมา'),['นครราชสีมา/เมืองนครราชสีมา']);
assert.deepEqual(dn('กฟส.จอหอ','นครราชสีมา'),['นครราชสีมา/เมืองนครราชสีมา']);
// a won site's quotation branches replace the old-map COVER guess; not won → nothing extra
M.setBranches({1:['ปะคำพื้นที่']});
const mb=M.marks([{id:1,site:'นางรอง',status:'ชนะประมูล'},{id:2,site:'ชุมแพ',status:'ชนะประมูล'},{id:3,site:'พล',status:'ไม่ชนะประมูล'}]);
assert.equal(M.state(mb.m['บุรีรัมย์/ปะคำ']),'won');
assert.equal(M.state(mb.m['ขอนแก่น/ภูผาม่าน']),'won');   // ชุมแพ: no branches read → COVER
M.setBranches({2:['ชุมแพ','สีชมพู']});
const mc=M.marks([{id:2,site:'ชุมแพ',status:'ชนะประมูล'}]);
assert.equal(M.state(mc.m['ขอนแก่น/สีชมพู']),'won');
assert.equal(M.state(mc.m['ขอนแก่น/ภูผาม่าน']),'');
M.setBranches({});
// พลับพลาชัย is ticked with ประโคนชัย, also when the quotation names other sub-branches
{ const pk=M.marks([{id:40,site:'ประโคนชัย',status:'ชนะประมูล'}]);
  assert.equal(M.state(pk.m['บุรีรัมย์/พลับพลาชัย']),'won');
  M.setBranches({40:['บ้านกรวด']});
  assert.equal(M.state(M.marks([{id:40,site:'ประโคนชัย',status:'ชนะประมูล'}]).m['บุรีรัมย์/พลับพลาชัย']),'won');
  M.setBranches({});
  assert.equal(M.state(M.marks([{id:40,site:'ประโคนชัย',status:null}]).m['บุรีรัมย์/พลับพลาชัย']),''); }
// นาโพธิ์ and บ้านใหม่ไชยพจน์ are ticked with พุทไธสง
{ const pt=M.marks([{id:31,site:'พุทไธสง',status:'ชนะประมูล'}]);
  assert.equal(M.state(pt.m['บุรีรัมย์/นาโพธิ์']),'won');
  assert.equal(M.state(pt.m['บุรีรัมย์/บ้านใหม่ไชยพจน์']),'won'); }
// ชุมพลบุรี is ticked with ท่าตูม
assert.equal(M.state(M.marks([{id:85,site:'ท่าตูม',status:'ชนะประมูล'}]).m['สุรินทร์/ชุมพลบุรี']),'won');
// แคนดง is ticked with สตึก
assert.equal(M.state(M.marks([{id:5,site:'สตึก',status:'ชนะประมูล'}]).m['บุรีรัมย์/แคนดง']),'won');
// ห้วยแถลง is ticked with พิมาย
assert.equal(M.state(M.marks([{id:47,site:'พิมาย',status:'ชนะประมูล'}]).m['นครราชสีมา/ห้วยแถลง']),'won');
// ละหานทราย, โนนดินแดง, เฉลิมพระเกียรติ (บุรีรัมย์, not the one in นครราชสีมา) with นางรอง or ประโคนชัย
for (const site of ['นางรอง','ประโคนชัย']) {
  const mm=M.marks([{id:2,site,status:'ชนะประมูล'}]).m;
  for (const k of ['บุรีรัมย์/ละหานทราย','บุรีรัมย์/โนนดินแดง','บุรีรัมย์/เฉลิมพระเกียรติ']) assert.equal(M.state(mm[k]),'won',site+' '+k);
  assert.equal(M.state(mm['นครราชสีมา/เฉลิมพระเกียรติ']),'');
  assert.equal(M.state(mm['บุรีรัมย์/ชำนิ']),site==='นางรอง'?'won':'');
}
{ const mm=M.marks([{id:73,site:'บัวใหญ่',status:'ชนะประมูล'}]).m;
  for (const k of ['บัวลาย','สีดา','แก้งสนามนาง']) assert.equal(M.state(mm['นครราชสีมา/'+k]),'won',k); }
console.log('notice-map branches: ok');
// a province's name badge never covers a 🏆 (user, 27 พ.ย. 69: "ชื่อจังหวัดบังถ้วยรางวัล"): every won site of the table today
{ const won=['ปักธงชัย','บ้านฝาง','ชุมแพ','ภูเวียง','พิมาย','มัญจาคีรี','พล','จักราช','ขอนแก่น','กระนวน','หนองสองห้อง','พุทไธสง','บัวใหญ่','สตึก','นางรอง','ประโคนชัย','บ้านไผ่','สูงเนิน','ครบุรี','หนองเรือ','ท่าตูม','โชคชัย','ปากช่อง','ชัยภูมิ','หนองบุญมาก','เมืองนครราชสีมา 3','บ้านกรวด','ละหานทราย','อุบลราชธานี','ยโสธร','อำนาจเจริญ'].map((site,i)=>({id:i+1,site,status:'ชนะประมูล'}));
  // อำนาจเจริญ's quotation names every office of the province, so all 7 districts get a 🏆 (user's map, 2 ธ.ค. 69)
  M.setBranches({[won.find(r=>r.site==='อำนาจเจริญ').id]:['เมืองอำนาจเจริญ','ชานุมาน','ปทุมราชวงศา','พนา','เสนางคนิคม','หัวตะพาน','ลืออำนาจ']});
  const svg=M.html(won);
  M.setBranches({});
  const cups=[...svg.matchAll(/class="nm-ck" transform="translate\(([\d.-]+) ([\d.-]+)\)/g)].map(m=>[+m[1],+m[2]]);
  const pbs=[...svg.matchAll(/<g class="nm-pb"><rect x="([\d.-]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m=>[+m[1],+m[2],+m[1]+ +m[3],+m[2]+ +m[4]]);
  assert.equal(pbs.length,12); assert.ok(cups.length>40);
  for (const [x,y] of cups) for (const b of pbs) assert.ok(x+9<b[0]||x-9>b[2]||y+9<b[1]||y-9>b[3],'badge over trophy at '+x+','+y); }
// กฟจ.ยโสธร covers only the offices staff listed (E031xx + มหาชนะชัย, ค้อวัง), even if its quotation names others (user, 8 ธ.ค. 69)
{ M.setBranches({92:['เลิงนกทา','มหาชนะชัย']});
  const my=M.marks([{id:92,site:'ยโสธร',status:'ชนะประมูล'}]), s=k=>M.state(my.m[k]);
  ['เมืองยโสธร','กุดชุม','คำเขื่อนแก้ว','ป่าติ้ว','ทรายมูล','ไทยเจริญ','มหาชนะชัย','ค้อวัง'].forEach(n=>assert.equal(s('ยโสธร/'+n),'won',n));
  ['เลิงนกทา'].forEach(n=>assert.equal(s('ยโสธร/'+n),'',n));
  // เลิงนกทา goes with อำนาจเจริญ
  const ma=M.marks([{id:96,site:'อำนาจเจริญ',status:'ชนะประมูล'}]);
  assert.equal(M.state(ma.m['ยโสธร/เลิงนกทา']),'won'); assert.ok(ma.m['ยโสธร/เลิงนกทา'].cover.includes('อำนาจเจริญ'));
  M.setBranches({});
  Object.keys(M.OFFICES).forEach(k=>M.OFFICES[k].forEach(c=>assert.ok(of(c.split('/')[1]).includes(c),c))); }
console.log('notice-map badges: ok');
