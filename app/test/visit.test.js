/**
 * 「走访记录」模块独立验收脚本
 *
 * 用法：node test/visit.test.js（也可 npm run test:visit）
 * 分两段：
 *   ① 纯 Node 存储层：老数据没有 visits.json 的兼容、新表落盘、照片相对路径、
 *      备份/完整备份包含 visits.json、SCHEMA_VERSION 未改。
 *   ② 启动真实 Electron 窗口注入 UI 断言：新增/编辑/删除、四类筛选、汇总、
 *      CSV、照片显示、日期不差一天、统计页与关于页文案。
 *
 * 全程只用系统临时目录，绝不触碰 D:\社区台账 正式数据。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { LedgerStore, SCHEMA_VERSION } = require('../store');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-visit-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

const TODAY = '2026-11-19';
const JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAA/9k=';

/* ---------- 夹具：覆盖特殊人群 / 企业 / 其他，含照片与有/无跟进 ---------- */
/* 人口夹具：pp1/pp2 用于 personId 精确关联与老数据姓名兜底；pp3/pp4 同名用于重名优先级 */
const PEOPLE = [
  { id: 'pp1', name: '独居老人李阿姨', community: '丹鹤小区', building: '1栋', room: '101',
    grid: '一网格', gender: '女', idCard: '', phone: '', ownership: '业主',
    special: ['独居老人'], remark: '' },
  { id: 'pp2', name: '星辰科技有限公司', community: '', building: '', room: '',
    grid: '', gender: '', idCard: '', phone: '', ownership: '', special: [], remark: '' },
  { id: 'pp3', name: '重名测试', community: '', building: '', room: '',
    grid: '', gender: '', idCard: '', phone: '', ownership: '', special: [], remark: '' },
  { id: 'pp4', name: '重名测试', community: '', building: '', room: '',
    grid: '', gender: '', idCard: '', phone: '', ownership: '', special: [], remark: '' }
];

const VISITS = [
  {
    id: 'v1', date: '2026-11-02', category: 'special', subType: '独居老人',
    personId: 'pp1', target: '独居老人李阿姨',
    visitors: '小王、小张', way: '入户走访', situation: '独居，身体状况一般',
    need: '需要定期送药', help: '已联系社区卫生站', safety: '检查燃气阀门，已更换软管',
    publicity: '消防安全宣传', followup: '下周回访确认购药情况',
    photos: ['2026-11/visit-a.jpg'], remark: '网格一格', createdAt: '2026-11-02T09:00'
  },
  {
    id: 'v2', date: '2026-10-15', category: 'company', subType: '加工制造', target: '星辰科技有限公司',
    visitors: '陈主任', way: '现场走访', situation: '生产经营正常，员工32人',
    need: '希望协调园区停车位', help: '已转交园区管委会',
    safety: '检查消防设施，发现2处隐患', publicity: '安全生产法政策宣讲',
    followup: '', photos: [], remark: '企业走访', createdAt: '2026-10-15T09:00'
  },
  {
    id: 'v3', date: '2026-11-18', category: 'other', target: '沿街商户王师傅',
    visitors: '小李', way: '电话走访', situation: '咨询证照办理', need: '',
    help: '告知办理流程', safety: '', publicity: '政策宣传单已发送',
    followup: '   ', photos: [], remark: '', createdAt: '2026-11-18T09:00'
  }
];

function writeFixtures() {
  fs.writeFileSync(path.join(DATA, 'data.json'),
    JSON.stringify({ version: 2, createdAt: '2026-01-01T08:00', places: [], records: [] }, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: PEOPLE }, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'visits.json'), JSON.stringify({ version: 2, visits: VISITS }, null, 2), 'utf8');
  fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
  fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');
}

/* ---------- ① 纯 Node 存储层断言 ---------- */
let nodePass = 0;
let nodeFail = 0;
function nt(name, fn) {
  try {
    fn();
    nodePass += 1;
    console.log('  ✓ ' + name);
  } catch (e) {
    nodeFail += 1;
    console.log('  ✗ ' + name + ' → ' + e.message);
  }
}

console.log('\n===== 存储层（老数据兼容 / 备份） =====');
const oldDir = path.join(TMP, 'store-old');
fs.mkdirSync(oldDir, { recursive: true });
fs.writeFileSync(path.join(oldDir, 'data.json'),
  JSON.stringify({ version: 2, places: [], records: [] }), 'utf8');
const oldStore = new LedgerStore(oldDir).init();

nt('S1 SCHEMA_VERSION 仍为 2（没有因为新增走访而升级）', () => {
  assert.strictEqual(SCHEMA_VERSION, 2);
});
nt('S2 老数据目录没有 visits.json 时 init 后内存为空数组', () => {
  assert.strictEqual(oldStore.list('visits').length, 0);
});
nt('S3 首次加载自动补建 visits.json，且未把旧文件改成只读', () => {
  assert.ok(fs.existsSync(path.join(oldDir, 'visits.json')));
  assert.strictEqual(oldStore.readOnly, false);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(oldDir, 'visits.json'), 'utf8')).visits.length, 0);
});
nt('S4 counts() 含 visits 字段', () => {
  assert.strictEqual(oldStore.counts().visits, 0);
});
nt('S5 老目录可以直接新增走访记录并落盘', () => {
  oldStore.put('visits', { id: 'sv1', date: TODAY, category: 'special', target: '测试对象', followup: '' });
  oldStore.flush();
  assert.strictEqual(oldStore.list('visits').length, 1);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(oldDir, 'visits.json'), 'utf8')).visits[0].target, '测试对象');
});
nt('S6 走访照片存相对路径，不算孤儿', () => {
  const rel = oldStore.savePhoto('data:image/jpeg;base64,' + JPEG);
  assert.ok(/^\d{4}-\d{2}\//.test(rel), '实际：' + rel);
  assert.ok(!/^file:/i.test(rel));
  oldStore.put('visits', { id: 'sv2', date: TODAY, target: '带照片的对象', photos: [rel] });
  oldStore.flush();
  assert.ok(oldStore.referencedPhotos().has(rel));
  assert.strictEqual(oldStore.photoStats().orphans, 0);
});
nt('S7 backupNow() 的 gz 里包含 visits.json 与两条走访', () => {
  const b = oldStore.backupNow();
  const payload = oldStore.readBackup(b.file);
  assert.ok(payload.tables['visits.json'], '备份缺 visits.json');
  assert.strictEqual(payload.tables['visits.json'].visits.length, 2);
});
nt('S8 exportFull() 把 visits.json 复制进完整备份文件夹', () => {
  const dest = path.join(TMP, 'store-full-dest');
  const r = oldStore.exportFull(dest);
  const copied = path.join(r.dir, 'visits.json');
  assert.ok(fs.existsSync(copied), '完整备份缺 visits.json');
  assert.strictEqual(JSON.parse(fs.readFileSync(copied, 'utf8')).visits.length, 2);
});
nt('S9 走访里若残留 base64 照片，迁移也能搬成相对路径', () => {
  const dir = path.join(TMP, 'store-inline');
  const s = new LedgerStore(dir).init();
  s.put('visits', { id: 'sv3', photos: ['data:image/jpeg;base64,' + JPEG] });
  const r = s.migratePhotos();
  assert.strictEqual(r.moved, 1);
  assert.ok(/^\d{4}-\d{2}\//.test(s.list('visits')[0].photos[0]));
});

writeFixtures();

/* ---------- ② 注入到页面里的 UI 断言 ---------- */
const INJECT = `
(async function () {
  var out = [];
  function ok(name, cond, extra) {
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: extra == null ? '' : String(extra) });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function txt(el) { return (el && el.innerText ? el.innerText : '').replace(/\\u00a0/g, ' '); }
  function byId(id) { return document.getElementById(id); }
  function setVal(id, v) {
    var el = byId(id);
    if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function vOf(id) {
    for (var i = 0; i < visits.length; i++) if (visits[i].id === id) return visits[i];
    return null;
  }
  function rows() { return document.querySelectorAll('#visitTableData tbody tr'); }
  function rowOf(id) {
    var b = document.querySelector('#visitTableData [data-act="edit-visit"][data-id="' + id + '"]');
    return b ? b.closest('tr') : null;
  }
  function cellOf(id, i) {
    var tr = rowOf(id);
    if (!tr) return '∅';
    var tds = tr.querySelectorAll('td');
    return tds[i] ? txt(tds[i]) : '∅';
  }
  function personOf(id) {
    for (var i = 0; i < people.length; i++) if (people[i].id === id) return people[i];
    return null;
  }
  function clearFilters() {
    visitKw = ''; visitTypeFilter = ''; visitSubFilter = ''; visitMonthFilter = ''; visitFollowFilter = '';
    render();
  }
  function csvLines(csv) { return String(csv).replace(/^\\uFEFF/, '').split('\\r\\n'); }

  try {
    dueTodayOverride = '${TODAY}';
    await load();
    await sleep(220);

    /* ========== A. 导航 / 页面骨架 ========== */
    var navBtn = document.querySelector('.nav button[data-view="visits"]');
    ok('A1 顶部导航有第 9 项「走访记录」且在巡查与统计之间',
       !!navBtn && txt(navBtn).replace(/\\s/g, '') === '走访记录' &&
       navBtn.nextElementSibling && navBtn.nextElementSibling.dataset.view === 'stats',
       navBtn ? txt(navBtn) : '无');
    if (navBtn) navBtn.click();
    await sleep(80);
    ok('A2 点导航后 view 切到 visits 且按钮高亮',
       view === 'visits' && !!navBtn && navBtn.classList.contains('active'), view);
    ok('A3 页面有关键词框与四个下拉（类型 / 走访类别 / 月份 / 跟进）',
       !!byId('visitKw') && !!byId('visitType') && !!byId('visitSub') &&
       !!byId('visitMonth') && !!byId('visitFollow'));
    ok('A4 夹具 3 条走访记录（特殊人群/企业/其他）', visits.length === 3, 'n=' + visits.length);
    var ths = document.querySelectorAll('#visitTableData thead th');
    var thText = Array.prototype.slice.call(ths).map(function (t) { return txt(t); });
    ok('A5 表格 15 列且含走访类别/安全检查/宣传内容/跟进',
       ths.length === 15 && thText.indexOf('走访类别') > -1 && thText.indexOf('安全检查') > -1 &&
       thText.indexOf('宣传内容') > -1 && thText.indexOf('下一步跟进') > -1, 'n=' + ths.length);
    ok('A6 默认列出 3 行', rows().length === 3, 'n=' + rows().length);
    ok('A7 汇总显示总数 3 / 特殊人群 1 / 企业 1',
       txt(byId('visitSum')).indexOf('共 3 条') > -1 &&
       txt(byId('visitSum')).indexOf('特殊人群 1') > -1 &&
       txt(byId('visitSum')).indexOf('企业 1') > -1, txt(byId('visitSum')));

    /* ========== B. 新增 / 编辑 / 校验 ========== */
    openVisitForm('v1');
    await sleep(60);
    ok('B1 编辑 v1 表单字段回填正确（日期/类型/对象/跟进）',
       byId('v-date').value === '2026-11-02' && byId('v-category').value === 'special' &&
       byId('v-target').value === '独居老人李阿姨' &&
       byId('v-followup').value === '下周回访确认购药情况',
       byId('v-date').value + '/' + byId('v-category').value + '/' + byId('v-target').value);
    ok('B2 编辑 v1 回填帮扶/安全检查/宣传内容',
       byId('v-help').value === '已联系社区卫生站' &&
       byId('v-safety').value === '检查燃气阀门，已更换软管' &&
       byId('v-publicity').value === '消防安全宣传');
    ok('B3 类型下拉恰好 3 项：特殊人群/企业/其他',
       byId('v-category').options.length === 3 &&
       Array.prototype.slice.call(byId('v-category').options).map(function (o) { return o.value; }).join('/') === 'special/company/other');
    closeModal(); await sleep(40);

    openVisitForm();
    await sleep(60);
    ok('B4 新增表单日期默认今天 ${TODAY}（本地日期，不差一天）',
       byId('v-date').value === '${TODAY}' && todayStr() === '${TODAY}', byId('v-date').value);
    ok('B5 新增表单对象为空、默认类型特殊人群',
       byId('v-target').value === '' && byId('v-category').value === 'special');
    ok('B6 保存按钮带 data-act=visit-save（走 #modal 事件处理器）',
       byId('saveVisit').getAttribute('data-act') === 'visit-save');
    setVal('v-target', '');
    byId('saveVisit').click();
    await sleep(120);
    ok('B7 走访对象为空时不保存', visits.length === 3, 'n=' + visits.length);
    setVal('v-date', '${TODAY}');
    setVal('v-category', 'company');
    setVal('v-subtype', '培训机构');
    setVal('v-target', '新企业测试公司');
    setVal('v-visitors', '赵网格员');
    setVal('v-way', '现场走访');
    setVal('v-situation', '企业正常生产');
    setVal('v-need', '需要政策解读');
    setVal('v-help', '已上门送达资料');
    setVal('v-safety', '检查用电安全');
    setVal('v-publicity', '宣讲惠企政策');
    setVal('v-followup', '月底回访');
    setVal('v-remark', 'UI新增');
    byId('saveVisit').click();
    await sleep(750);
    var nv = (function () {
      for (var i = 0; i < visits.length; i++) if (visits[i].target === '新企业测试公司') return visits[i];
      return null;
    })();
    ok('B8 点保存后内存新增 1 条，且全部字段落对',
       !!nv && visits.length === 4 && nv.date === '${TODAY}' && nv.category === 'company' &&
       nv.subType === '培训机构' &&
       nv.visitors === '赵网格员' && nv.way === '现场走访' && nv.situation === '企业正常生产' &&
       nv.need === '需要政策解读' && nv.help === '已上门送达资料' && nv.safety === '检查用电安全' &&
       nv.publicity === '宣讲惠企政策' && nv.followup === '月底回访' && nv.remark === 'UI新增',
       nv ? JSON.stringify({ date: nv.date, cat: nv.category, sub: nv.subType }) : '没找到新记录');
    ok('B9 新记录已真正写进 visits.json（getAll 读回）',
       (await getAll('visits')).filter(function (v) { return v.target === '新企业测试公司'; }).length === 1);
    ok('B10 新记录 photos 是空数组，没有写入 base64/dataURL',
       !!nv && Array.isArray(nv.photos) && nv.photos.length === 0);
    closeModal(); await sleep(40);

    openVisitForm('v2');
    await sleep(60);
    ok('B11 编辑老企业记录时空的跟进字段显示为空串',
       byId('v-followup').value === '' && byId('v-remark').value === '企业走访');
    setVal('v-followup', '月底复查隐患');
    byId('saveVisit').click();
    await sleep(700);
    ok('B12 编辑保存后 followup 更新且被判为待跟进',
       !!vOf('v2') && vOf('v2').followup === '月底复查隐患' && visitNeedFollowup(vOf('v2')) === true,
       vOf('v2') ? vOf('v2').followup : '无');
    ok('B13 v3 的纯空白 followup 不算待跟进',
       visitNeedFollowup(vOf('v3')) === false);

    // 回归：编辑时清空必填项点保存，不能污染内存中的真实记录（OBS-1）
    openVisitForm('v1');
    await sleep(60);
    var beforeBad = JSON.stringify(vOf('v1'));
    setVal('v-target', '');
    setVal('v-safety', '不该被保存的安全检查内容');
    byId('saveVisit').click();
    await sleep(120);
    ok('B14 校验失败后内存 visits[i] 逐字段与打开弹窗前完全一致',
       JSON.stringify(vOf('v1')) === beforeBad, JSON.stringify(vOf('v1')));
    var diskV1 = (await getAll('visits')).filter(function (v) { return v.id === 'v1'; })[0];
    ok('B15 校验失败后存储层读回的走访对象/安全检查未被改写',
       !!diskV1 && diskV1.target === '独居老人李阿姨' &&
       diskV1.safety === '检查燃气阀门，已更换软管',
       diskV1 ? diskV1.target + '/' + diskV1.safety : '无');
    closeModal(); await sleep(40);
    clearFilters(); await sleep(60);

    /* ========== B2. 走访类别（subType）新增 / 编辑 / 清空 ========== */
    openVisitForm('v3');
    await sleep(60);
    ok('B16 编辑没有走访类别的老记录，输入框回填空串而不是 undefined',
       byId('v-subtype').value === '' && byId('v-subtype').getAttribute('list') === 'v-subtype-list',
       byId('v-subtype').value);
    setVal('v-subtype', '低保户');
    byId('saveVisit').click();
    await sleep(750);
    var diskV3 = (await getAll('visits')).filter(function (v) { return v.id === 'v3'; })[0];
    ok('B17 走访类别能新增并落库（内存 + 磁盘 + 列表列）',
       !!vOf('v3') && vOf('v3').subType === '低保户' && !!diskV3 && diskV3.subType === '低保户' &&
       cellOf('v3', 2) === '低保户',
       (vOf('v3') ? vOf('v3').subType : '无') + '/' + cellOf('v3', 2));

    openVisitForm('v3');
    await sleep(60);
    ok('B18 再次打开时走访类别回填已保存的值',
       byId('v-subtype').value === '低保户', byId('v-subtype').value);
    setVal('v-subtype', '');
    byId('saveVisit').click();
    await sleep(750);
    var diskV3b = (await getAll('visits')).filter(function (v) { return v.id === 'v3'; })[0];
    ok('B19 走访类别可清空，清空后落库为空串、列表显示破折号',
       !!vOf('v3') && vOf('v3').subType === '' && !!diskV3b && diskV3b.subType === '' &&
       cellOf('v3', 2) === '—',
       JSON.stringify(vOf('v3') ? vOf('v3').subType : '无') + '/' + cellOf('v3', 2));

    openVisitForm();
    await sleep(60);
    var dlSpecial = byId('v-subtype-list') ? byId('v-subtype-list').options.length : -1;
    var subEmpty = byId('v-subtype').value;
    setVal('v-category', 'company');
    await sleep(50);
    var dlCompany = byId('v-subtype-list') ? byId('v-subtype-list').options.length : -1;
    setVal('v-subtype', '自己填的类别');
    setVal('v-category', 'other');
    await sleep(50);
    var dlOther = byId('v-subtype-list') ? byId('v-subtype-list').options.length : -1;
    ok('B20 走访类别建议随类型切换（特殊 10 / 企业 10 / 其他 0），切换类型不覆盖已填文本',
       dlSpecial === 10 && dlCompany === 10 && dlOther === 0 &&
       byId('v-subtype').value === '自己填的类别' && subEmpty === '',
       dlSpecial + '/' + dlCompany + '/' + dlOther + '/' + byId('v-subtype').value);
    closeModal(); await sleep(50);
    clearFilters(); await sleep(60);

    /* ========== C. 类型 / 月份 / 关键词 / 待跟进筛选 ========== */
    setVal('visitType', 'company');
    await sleep(80);
    ok('C1 类型筛企业只剩 2 条（原 v2 + 新增），DOM 同步',
       visitList().length === 2 && rows().length === 2 &&
       visitList().every(function (v) { return visitCategory(v) === 'company'; }),
       'n=' + visitList().length);
    ok('C2 类型筛选状态存在内存变量里', visitTypeFilter === 'company');
    clearFilters(); await sleep(60);

    setVal('visitMonth', '2026-10');
    await sleep(80);
    ok('C3 月份筛 2026-10 只剩 v2 一条',
       visitList().length === 1 && visitList()[0].id === 'v2', 'n=' + visitList().length);
    ok('C4 月份从本地日期串取，v1 归到 2026-11',
       visitMonthOf(vOf('v1')) === '2026-11' && visitMonthOf(vOf('v2')) === '2026-10');
    setVal('visitMonth', '');
    await sleep(80);
    ok('C5 月份回到全部后恢复 4 条', visitList().length === 4, 'n=' + visitList().length);

    setVal('visitKw', '星辰');
    await sleep(100);
    ok('C6 关键词命中走访对象，只出 v2',
       visitList().length === 1 && visitList()[0].id === 'v2' && rows().length === 1);
    setVal('visitKw', '燃气');
    await sleep(100);
    ok('C7 关键词能命中安全检查字段（v1）',
       visitList().length === 1 && visitList()[0].id === 'v1');
    setVal('visitKw', '政策');
    await sleep(100);
    ok('C8 关键词能命中宣传内容字段（v2、v3 与新增企业共 3 条）',
       visitList().length === 3, 'n=' + visitList().length);
    setVal('visitKw', '完全不存在的词xyz');
    await sleep(100);
    ok('C9 无命中时列表显示空态且仍有新增按钮',
       rows().length === 0 && txt(byId('visitTable')).indexOf('没有符合条件的走访记录') > -1 &&
       !!document.querySelector('#visitTable [data-act="add-visit"]'));
    clearFilters(); await sleep(60);

    setVal('visitFollow', 'yes');
    await sleep(80);
    ok('C10 待跟进筛选命中 v1、编辑后的 v2 与新增记录，共 3 条',
       visitList().length === 3 &&
       visitList().some(function (v) { return v.id === 'v1'; }) &&
       visitList().some(function (v) { return v.id === 'v2'; }) &&
       visitList().some(function (v) { return v.target === '新企业测试公司'; }),
       visitList().map(function (v) { return v.target; }).join('/'));
    setVal('visitFollow', 'no');
    await sleep(80);
    ok('C11 无需跟进筛选只剩空白跟进的 v3 一条',
       visitList().length === 1 && visitList()[0].id === 'v3',
       visitList().map(function (v) { return v.id; }).join('/'));
    clearFilters(); await sleep(60);

    var linkYes = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="yes"]');
    if (linkYes) linkYes.click();
    await sleep(80);
    ok('C12 点汇总里的「待跟进 N」能一键筛选', visitFollowFilter === 'yes' && visitList().length === 3,
       visitFollowFilter);
    // 刷新后汇总条被重建，必须重新取节点（旧节点已脱离 DOM，点击不会冒泡到 #view）
    var linkYes2 = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="yes"]');
    if (linkYes2) linkYes2.click();
    await sleep(80);
    ok('C13 再点一次取消筛选', visitFollowFilter === '' && visitList().length === 4,
       visitFollowFilter + '/' + visitList().length);
    setVal('visitKw', '星辰'); setVal('visitType', 'company');
    await sleep(80);
    var clearBtn = document.querySelector('#visitSum [data-act="visit-clear"]');
    if (clearBtn) clearBtn.click();
    await sleep(80);
    ok('C14 清除筛选把五个条件一次清空（含走访类别）',
       visitKw === '' && visitTypeFilter === '' && visitSubFilter === '' &&
       visitMonthFilter === '' && visitFollowFilter === '' && rows().length === 4);

    /* ========== C2. 走访类别筛选（单独 / 与类型叠加 / 关键词命中） ========== */
    var subSel = byId('visitSub');
    var subOpts = subSel ? Array.prototype.slice.call(subSel.options).map(function (o) { return o.value; }) : [];
    ok('C15 类别下拉第一项是「全部类别」，其余是数据里真实出现过的走访类别',
       !!subSel && txt(subSel.options[0]) === '全部类别' && subOpts[0] === '' &&
       subOpts.indexOf('独居老人') > -1 && subOpts.indexOf('加工制造') > -1 &&
       subOpts.indexOf('低保户') === -1, subOpts.join('/'));

    setVal('visitSub', '加工制造');
    await sleep(90);
    ok('C16 按走访类别筛选只剩 v2（类别只存在内存变量里）',
       visitSubFilter === '加工制造' && visitList().length === 1 &&
       visitList()[0].id === 'v2' && rows().length === 1, 'n=' + visitList().length);

    setVal('visitType', 'company');
    await sleep(90);
    ok('C17 类别与类型是叠加关系：企业 + 加工制造 = 1 条',
       visitTypeFilter === 'company' && visitSubFilter === '加工制造' && visitList().length === 1,
       'n=' + visitList().length);

    setVal('visitType', 'special');
    await sleep(90);
    ok('C18 类型对不上时叠加后为空，不是并集',
       visitList().length === 0 && rows().length === 0, 'n=' + visitList().length);
    clearFilters(); await sleep(70);

    setVal('visitKw', '加工制造');
    await sleep(110);
    ok('C19 关键词能命中走访类别字段（v2 只有类别里有这四个字）',
       visitList().length === 1 && visitList()[0].id === 'v2' &&
       visitMatch({ id: 'kw1', date: '2026-11-05', category: 'company', subType: '加工制造', target: '别的对象' }) === true &&
       visitMatch({ id: 'kw2', date: '2026-11-05', category: 'company', target: '别的对象' }) === false,
       visitList().map(function (v) { return v.target; }).join('/'));
    clearFilters(); await sleep(70);
    visitSubFilter = '这个类别不存在';
    var optsAfter = visitSubOptions();
    ok('C20 类别筛选值在数据里消失后自动回到「全部」',
       visitSubFilter === '' && optsAfter.map(function (o) { return o.value; }).indexOf('这个类别不存在') === -1);
    clearFilters(); await sleep(70);

    /* ========== D. CSV 导出（表头 / 行数 / 跟随筛选） ========== */
    var csv = visitsCSV();
    var lines = csvLines(csv);
    var head = lines[0].split(',');
    ok('D1 CSV 表头 15 列且走访类别紧跟在走访类型后',
       head.length === 15 && head.join('|') ===
       '序号|走访日期|走访类型|走访类别|走访对象|走访人员|走访方式|走访情况|需求/诉求|帮扶措施|安全检查|宣传内容|下一步跟进|照片数|备注',
       head.join('|'));
    ok('D2 CSV 数据行 4 行 = 表头 1 + 记录 4', lines.length === 5, 'lines=' + lines.length);
    ok('D3 CSV 值含走访对象、安全检查、政策宣传与跟进内容',
       csv.indexOf('独居老人李阿姨') > -1 && csv.indexOf('检查燃气阀门') > -1 &&
       csv.indexOf('月底复查隐患') > -1 && csv.indexOf('安全生产法政策宣讲') > -1);
    var capturedName = '';
    var origDownload = download;
    download = function (content, filename) { capturedName = filename; };
    try { exportVisits(); } catch (e) { capturedName = 'ERR:' + e.message; }
    download = origDownload;
    ok('D4 exportVisits 走 download，文件名以「走访记录_」开头',
       capturedName.indexOf('走访记录_') === 0 && /\\.csv$/.test(capturedName), capturedName);
    visitTypeFilter = 'company';
    ok('D5 CSV 导出跟随筛选（企业 2 条 → 共 3 行）',
       csvLines(visitsCSV()).length === 3, 'lines=' + csvLines(visitsCSV()).length);
    visitTypeFilter = '';
    var csv2 = visitsCSV();
    ok('D6 CSV 的「走访类别」列有值（独居老人 / 加工制造 / 培训机构）',
       csv2.indexOf('独居老人') > -1 && csv2.indexOf('加工制造') > -1 && csv2.indexOf('培训机构') > -1);
    var lineV1 = csvLines(csv2).filter(function (l) { return l.indexOf('独居老人李阿姨') > -1; })[0] || '';
    var cV1 = lineV1.split(',');
    ok('D7 CSV 列序：第 3 列走访类型、第 4 列走访类别，值一一对应',
       cV1[2] === '特殊人群' && cV1[3] === '独居老人', cV1.slice(0, 5).join('|'));
    clearFilters(); await sleep(60);

    /* ========== E. 照片相对路径与显示 ========== */
    ok('E1 夹具照片存的是相对路径，不是 file:// / data:',
       vOf('v1').photos[0] === '2026-11/visit-a.jpg' && !/^file:/i.test(vOf('v1').photos[0]));
    var src = photoSrc(vOf('v1').photos[0]);
    ok('E2 photoSrc 拼成自定义协议地址且保留相对路径',
       src.indexOf('ledger-photo://p/') === 0 && src.indexOf('visit-a.jpg') > -1 &&
       src.indexOf('file:') === -1, src);
    var html = byId('visitTable').innerHTML;
    ok('E3 列表照片 img 走 photoSrc，data-src 仍是相对路径',
       html.indexOf('ledger-photo://p/') > -1 && html.indexOf('data-src="2026-11/visit-a.jpg"') > -1 &&
       html.indexOf('file://') === -1);
    ok('E4 走访照片被 referencedPhotos 认领，不会被当孤儿清理',
       (await getAll('visits')).length === 4);

    /* ========== F. 日期与工具函数 ========== */
    ok('F1 todayStr() 用 dueToday() 的本地日期', todayStr() === '${TODAY}', todayStr());
    var dv = dateOnly(vOf('v1').date);
    ok('F2 dateOnly 解析本地日期串不偏移',
       !!dv && ymd(dv) === '2026-11-02' && visitMonthOf(vOf('v1')) === '2026-11',
       dv ? ymd(dv) : '无');
    ok('F3 月份下拉含数据里的 2026-10 与 2026-11',
       visitMonthOptions().indexOf('2026-10') > -1 && visitMonthOptions().indexOf('2026-11') > -1);
    ok('F4 未知类型兜底为「其他」', visitCategory({ category: '奇怪的值' }) === 'other' &&
       visitCatLabel({ category: '奇怪的值' }) === '其他');

    /* ========== G. 统计页 / 关于页文案 ========== */
    var statsHtml = viewStats();
    ok('G1 统计页有走访概览三块文案',
       statsHtml.indexOf('本月走访') > -1 && statsHtml.indexOf('累计走访') > -1 &&
       statsHtml.indexOf('走访待跟进') > -1);
    var s = visitStats();
    ok('G2 走访统计口径正确：本月 3 / 累计 4 / 待跟进 3 / 特殊 1 / 企业 2',
       s.month === 3 && s.total === 4 && s.follow === 3 && s.special === 1 && s.company === 2,
       JSON.stringify(s));
    view = 'stats'; render();
    await sleep(60);
    ok('G3 统计页渲染不报错且显示走访概览',
       txt(byId('view')).indexOf('本月走访') > -1 && txt(byId('view')).indexOf('走访待跟进') > -1);
    var aboutHtml = viewAbout();
    ok('G4 关于页新增「走访记录」模块说明，含两类场景措辞',
       aboutHtml.indexOf('走访记录') > -1 && aboutHtml.indexOf('特殊人群') > -1 &&
       aboutHtml.indexOf('企业') > -1 && aboutHtml.indexOf('安全检查') > -1 &&
       aboutHtml.indexOf('政策宣传') > -1);
    view = 'about'; render();
    await sleep(60);
    ok('G5 关于页渲染包含「功能使用说明」', txt(byId('view')).indexOf('功能使用说明') > -1);

    /* ========== H. 老数据（无 visits.json）：页面空列表可新增 ========== */
    var saved = visits;
    visits = [];
    var hErr = '';
    try {
      view = 'visits'; render();
      view = 'stats'; render();
      view = 'about'; render();
    } catch (e) { hErr = e && e.message ? e.message : String(e); }
    ok('H1 visits 为空数组时三个页面渲染都不抛异常', hErr === '', hErr || '正常');
    view = 'visits'; render();
    await sleep(60);
    ok('H2 空列表给出明确提示并提供新增入口',
       txt(byId('visitTable')).indexOf('还没有走访记录') > -1 &&
       !!document.querySelector('#visitTable [data-act="add-visit"]') &&
       !!document.querySelector('.toolbar [data-act="add-visit"]'));
    ok('H3 空数据下汇总全是 0，不出现 undefined',
       txt(byId('visitSum')).indexOf('共 0 条') > -1 &&
       txt(byId('visitSum')).indexOf('undefined') === -1);
    visits = saved;
    clearFilters(); await sleep(60);

    /* ========== I. 删除（点列表按钮，验证事件绑定） ========== */
    window.confirm = function () { return true; };
    var delBtn = document.querySelector('#visitTableData [data-act="del-visit"][data-id="v3"]');
    ok('I1 每行有删除按钮并带正确 id', !!delBtn);
    if (delBtn) delBtn.click();
    await sleep(700);
    ok('I2 点击删除后内存与存储层都少一条',
       visits.length === 3 && !vOf('v3') &&
       (await getAll('visits')).filter(function (v) { return v.id === 'v3'; }).length === 0,
       'n=' + visits.length);
    ok('I3 删除后列表同步为 3 行', rows().length === 3, 'n=' + rows().length);

    /* ========== J. 人口台账「走访」入口与居民走访弹窗 ========== */
    view = 'population'; render();
    await sleep(90);
    var visBtn = document.querySelector('#popTable [data-act="pop-visit"]');
    ok('J1 人口台账操作列有「走访」按钮且带 data-id',
       !!visBtn && txt(visBtn).replace(/\\s/g, '') === '走访' && !!visBtn.dataset.id &&
       !!personOf(visBtn.dataset.id), visBtn ? visBtn.dataset.id : '无');
    var opsRow = visBtn ? visBtn.closest('tr') : null;
    var opsBtns = opsRow ? opsRow.querySelectorAll('.row-ops .btn') : [];
    var opsText = Array.prototype.slice.call(opsBtns).map(function (b) { return txt(b).replace(/\\s/g, ''); }).join('/');
    var lastTd = opsRow ? opsRow.querySelector('td:last-child') : null;
    ok('J2 操作列三个按钮顺序是 走访/改/删，且这一列不换行',
       opsBtns.length === 3 && opsText === '走访/改/删' &&
       !!lastTd && getComputedStyle(lastTd).whiteSpace === 'nowrap', opsText);

    var hitP1 = visitsOfPerson(personOf('pp1'));
    ok('J3 关联口径一：带 personId 的记录精确归到本人（pp1 只有 v1）',
       hitP1.length === 1 && hitP1[0].id === 'v1', 'n=' + hitP1.length);
    var hitP2 = visitsOfPerson(personOf('pp2'));
    ok('J4 关联口径二：老记录没有 personId 时按走访对象姓名兜底（pp2 命中 v2）',
       hitP2.length === 1 && hitP2[0].id === 'v2', 'n=' + hitP2.length);

    visits.push({ id: 'vdup', date: '2026-11-10', category: 'other', personId: 'pp3',
      target: '重名测试', visitors: '', situation: '', help: '', followup: '', photos: [] });
    ok('J5 重名时 personId 优先，另一个同名居民不会把这条串过去',
       visitsOfPerson(personOf('pp3')).length === 1 && visitsOfPerson(personOf('pp4')).length === 0,
       visitsOfPerson(personOf('pp3')).length + '/' + visitsOfPerson(personOf('pp4')).length);

    openPersonVisits('pp1');
    await sleep(90);
    var modalTxt = txt(byId('modal'));
    ok('J6 弹窗标题是「姓名 的走访记录」，顶部有共 N 条与最近一次',
       modalTxt.indexOf('独居老人李阿姨 的走访记录') > -1 && modalTxt.indexOf('共 1 条') > -1 &&
       modalTxt.indexOf('最近一次：2026-11-02') > -1,
       modalTxt.replace(/\\s+/g, ' ').slice(0, 80));
    var mThs = Array.prototype.slice.call(document.querySelectorAll('#modal table thead th')).map(function (t) { return txt(t); });
    ok('J7 弹窗列是 日期/类型/走访类别/走访人员/走访情况/帮扶措施/跟进/操作 共 8 列',
       mThs.length === 8 && mThs.join('/') === '日期/类型/走访类别/走访人员/走访情况/帮扶措施/跟进/操作',
       mThs.join('/'));
    var mRow = document.querySelector('#modal table tbody tr');
    ok('J8 弹窗行里有类型徽标、类别值与待跟进徽标',
       !!mRow && !!mRow.querySelector('.badge') && txt(mRow).indexOf('独居老人') > -1 &&
       txt(mRow).indexOf('待跟进') > -1, mRow ? txt(mRow).replace(/\\s+/g, ' ').slice(0, 60) : '无');
    closeModal(); await sleep(50);

    var longTxt = '这是一段很长的走访情况描述用于验证截断';
    visits.push({ id: 'vlong', date: '2026-11-12', category: 'special', personId: 'pp1',
      target: '独居老人李阿姨', visitors: '小周',
      situation: new Array(9).join(longTxt), help: new Array(9).join(longTxt),
      followup: '', photos: [] });
    openPersonVisits('pp1');
    await sleep(90);
    var longRow = document.querySelector('#modal table tbody tr');
    var longTds = longRow ? Array.prototype.slice.call(longRow.querySelectorAll('td')) : [];
    ok('J9 走访情况/帮扶措施超过 60 字按 60 字截断加省略号',
       longTds.length === 8 && txt(longTds[4]).length === 61 && txt(longTds[4]).slice(-1) === '…' &&
       txt(longTds[5]).length === 61 && txt(longTds[5]).slice(-1) === '…' &&
       txt(byId('modal')).indexOf('共 2 条') > -1,
       longTds[4] ? txt(longTds[4]).length + '/' + txt(longTds[5]).length : '无');

    var addForBtn = document.querySelector('#modal [data-act="add-visit-for"]');
    ok('J10 弹窗底部有「+ 为该居民新增走访」按钮且带 data-id',
       !!addForBtn && addForBtn.dataset.id === 'pp1', addForBtn ? addForBtn.dataset.id : '无');
    if (addForBtn) addForBtn.click();
    await sleep(220);
    ok('J11 为该居民新增时预填对象 / 关联居民 / 类型 / 走访类别',
       !!byId('v-target') && byId('v-target').value === '独居老人李阿姨' &&
       byId('v-personid').value === 'pp1' && byId('v-category').value === 'special' &&
       byId('v-subtype').value === '独居老人' &&
       txt(byId('modal')).indexOf('新增走访记录') > -1,
       (byId('v-target') ? byId('v-target').value : '无') + '/' +
       (byId('v-personid') ? byId('v-personid').value : '无') + '/' +
       (byId('v-subtype') ? byId('v-subtype').value : '无'));
    closeModal(); await sleep(50);

    openPersonVisits('pp1');
    await sleep(90);
    var mEditBtn = document.querySelector('#modal [data-act="edit-visit"]');
    ok('J12 弹窗每行有「编辑」按钮并带 data-id', !!mEditBtn && !!mEditBtn.dataset.id);
    if (mEditBtn) mEditBtn.click();
    await sleep(220);
    ok('J13 点弹窗里的编辑能打开该条走访的编辑表单（走 #modal 处理器）',
       !!byId('v-target') && byId('v-target').value === '独居老人李阿姨' &&
       txt(byId('modal')).indexOf('编辑走访记录') > -1);
    closeModal(); await sleep(50);

    openVisitForm('v1');
    await sleep(60);
    ok('J14 编辑走访时隐藏域把原关联居民 id 原样带回', byId('v-personid').value === 'pp1',
       byId('v-personid').value);
    byId('saveVisit').click();
    await sleep(800);
    var diskV1b = (await getAll('visits')).filter(function (v) { return v.id === 'v1'; })[0];
    ok('J15 保存一次不会把关联居民清掉（内存与磁盘都还是 pp1）',
       !!vOf('v1') && vOf('v1').personId === 'pp1' && !!diskV1b && diskV1b.personId === 'pp1',
       (vOf('v1') ? vOf('v1').personId : '无') + '/' + (diskV1b ? diskV1b.personId : '无'));

    /* ========== K. 走访记录导入（类型归一 / 日期 / 跳过 / 落库 / 去重） ========== */
    var catCases = [['特殊人群', 'special'], ['低保户', 'special'], ['残疾人', 'special'],
                    ['企业', 'company'], ['沿街商户', 'company'], ['个体工商户', 'company'],
                    ['其他', 'other'], ['', 'other']];
    var catBad = catCases.filter(function (c) { return normVisitCat(c[0], '') !== c[1]; })
      .map(function (c) { return c[0] + '→' + normVisitCat(c[0], ''); });
    ok('K1 中文走访类型归一：特殊/低保/残疾→special，企业/商户/个体→company，其余→other',
       catBad.length === 0, catBad.join('，') || catCases.length + ' 例全对');
    ok('K2 类型读不出来时看走访类别兜底：命中特殊人群建议词归 special',
       normVisitCat('', '残疾人') === 'special' && normVisitCat('', '餐饮') === 'other');
    ok('K3 英文三值直认（special / company / other，带空格也行）',
       normVisitCat('special') === 'special' && normVisitCat(' company ') === 'company' &&
       normVisitCat('other') === 'other');
    var ruleKeys = VISIT_RULES.map(function (r) { return r.key; });
    ok('K4 VISIT_RULES 顺序 date→category→subType→…，共 13 个字段',
       ruleKeys[0] === 'date' && ruleKeys[1] === 'category' && ruleKeys[2] === 'subType' &&
       ruleKeys.length === 13, ruleKeys.join('>'));
    var mm = mapHeaders(['走访日期', '走访类型', '走访类别', '走访对象', '走访人员'].map(normHeader), VISIT_RULES);
    ok('K5 表头映射不串味：「走访类型」→category、「走访类别」→subType',
       mm.date === 0 && mm.category === 1 && mm.subType === 2 && mm.target === 3 && mm.visitors === 4,
       JSON.stringify(mm));

    var impCsv =
      '走访日期,走访类型,走访类别,走访对象,走访人员,走访情况,帮扶措施\\n' +
      '2026/11/20,企业,餐饮,导入小馆,小陈,证照齐全,已告知办理流程\\n' +
      '2026-11-21,低保户,,,小张,走访未见人,无\\n' +
      ',其他,,导入无日期商户,小李,电话联系,无\\n' +
      '2026-11-22,特殊人群,残疾人,导入重残居民,小王,行动不便,已送辅具\\n';
    var parsed = buildImport(parseCSV(impCsv), 'visits');
    ok('K6 中文类型 + 斜杠日期都能导入：3 条有效，缺对象跳过 1 条，缺日期 1 条',
       parsed.items.length === 3 && parsed.bad === 1 && parsed.noTime === 1,
       'items=' + parsed.items.length + ' bad=' + parsed.bad + ' noTime=' + parsed.noTime);
    var it1 = parsed.items[0];
    ok('K7 导入项字段归一：类型映射、类别落库、日期取本地日、照片空、时间戳齐全',
       it1.category === 'company' && it1.subType === '餐饮' && it1.target === '导入小馆' &&
       it1.date === '2026-11-20' && Array.isArray(it1.photos) && it1.photos.length === 0 &&
       it1.createdAt === todayStr() && String(it1.updatedAt).indexOf('T') > 0 && !!it1.id,
       JSON.stringify({ d: it1.date, c: it1.category, s: it1.subType, ca: it1.createdAt }));
    var itNoDate = parsed.items.filter(function (o) { return o.target === '导入无日期商户'; })[0];
    ok('K8 缺走访日期的那条自动填今天（本地日期，不差一天）',
       !!itNoDate && itNoDate.date === todayStr() && itNoDate.category === 'other',
       itNoDate ? itNoDate.date : '无');

    view = 'visits'; render();
    await sleep(80);
    openImport('visits');
    await sleep(90);
    var impSel = byId('imp-target');
    ok('K9 「导入表格」默认导入到「走访记录」，下拉里有该选项',
       !!impSel && impSel.value === 'visits' &&
       Array.prototype.slice.call(impSel.options).map(function (o) { return o.value; }).indexOf('visits') > -1,
       impSel ? impSel.value : '无');

    var beforeImp = (await getAll('visits')).length;
    var fileErr = '';
    try {
      var impText =
        '走访日期,走访类型,走访类别,走访对象,走访人员,走访情况,帮扶措施\\n' +
        '2026-11-02,特殊人群,独居老人,独居老人李阿姨,小王,这条应被判重复,无\\n' +
        '2026-11-25,企业,餐饮,导入测试小馆,小陈,证照齐全,已告知政策\\n' +
        '2026-11-26,其他,,,小赵,电话未接通,无\\n' +
        ',其他,,导入无日期商户2,小李,电话联系,无\\n';
      var dt = new DataTransfer();
      dt.items.add(new File([impText], 'visit-import.csv', { type: 'text/csv' }));
      var fi = byId('imp-file');
      fi.files = dt.files;
      fi.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) { fileErr = e && e.message ? e.message : String(e); }
    await sleep(700);
    var pvTxt = txt(byId('imp-preview'));
    ok('K10 预览显示表头行 / 有效 3 条 / 跳过 1 条（缺走访对象）/ 1 条缺日期已填今天',
       fileErr === '' && pvTxt.indexOf('表头定位在第 1 行') > -1 &&
       pvTxt.indexOf('有效数据 3 条') > -1 && pvTxt.indexOf('跳过 1 条（缺走访对象）') > -1 &&
       pvTxt.indexOf('缺走访日期已填今天') > -1,
       fileErr || pvTxt.replace(/\\s+/g, ' ').slice(0, 100));

    var doBtn = byId('imp-do');
    if (doBtn && !doBtn.disabled) doBtn.click();
    await sleep(1400);
    var afterImp = (await getAll('visits')).length;
    ok('K11 点确认导入真的写库：新增 2 条，重复那条被跳过',
       afterImp === beforeImp + 2, beforeImp + '→' + afterImp);
    var imp1 = (await getAll('visits')).filter(function (v) { return v.target === '导入测试小馆'; })[0];
    ok('K12 导入记录落库字段齐全（类别 / 类型 / 日期 / 照片 / 时间戳）',
       !!imp1 && imp1.subType === '餐饮' && imp1.category === 'company' &&
       imp1.date === '2026-11-25' && Array.isArray(imp1.photos) && imp1.photos.length === 0 &&
       !!imp1.createdAt && !!imp1.updatedAt,
       imp1 ? JSON.stringify({ s: imp1.subType, c: imp1.category, d: imp1.date }) : '无');
    var dupCount = (await getAll('visits')).filter(function (v) {
      return v.date === '2026-11-02' && v.target === '独居老人李阿姨';
    }).length;
    ok('K13 去重键 date|target|category|subType 生效：同人同日同类型同类别只留一条',
       dupCount === 1, 'n=' + dupCount);
    var imp2 = (await getAll('visits')).filter(function (v) { return v.target === '导入无日期商户2'; })[0];
    ok('K14 缺日期的那条按今天入库', !!imp2 && imp2.date === todayStr(), imp2 ? imp2.date : '无');
    clearFilters(); await sleep(70);
    var subVals = Array.prototype.slice.call(byId('visitSub').options).map(function (o) { return o.value; });
    ok('K15 导入后界面同步：列表行数等于记录数，类别下拉出现导入进来的新类别',
       rows().length === visits.length && subVals.indexOf('餐饮') > -1 &&
       subVals.indexOf('独居老人') > -1 && subVals.indexOf('加工制造') > -1,
       'rows=' + rows().length + ' visits=' + visits.length + ' / ' + subVals.join('/'));

    /* ========== L. 失效筛选的首次渲染（选项先算、列表后算） ========== */
    clearFilters(); await sleep(70);
    visitSubFilter = '这个类别不存在';
    var htmlOnce = viewVisits();
    var nOnce = (htmlOnce.match(/data-act="edit-visit"/g) || []).length;
    ok('L1 类别筛选值失效时，一次 viewVisits() 就渲染全量行数（不是先 0 行）',
       visitSubFilter === '' && nOnce === visits.length,
       'n=' + nOnce + ' / visits=' + visits.length + ' / filter=' + JSON.stringify(visitSubFilter));

    clearFilters(); await sleep(70);
    visitMonthFilter = '1999-01';
    var htmlMonth = viewVisits();
    var nMonth = (htmlMonth.match(/data-act="edit-visit"/g) || []).length;
    ok('L2 月份筛选值失效时同样一次渲染全量，下拉回到「全部月份」',
       visitMonthFilter === '' && nMonth === visits.length &&
       htmlMonth.indexOf('value="1999-01"') === -1,
       'n=' + nMonth + ' / filter=' + JSON.stringify(visitMonthFilter));
    clearFilters(); await sleep(70);

    view = 'visits'; render();
  } catch (e) {
    out.push({ r: 'FAIL', name: '脚本异常', extra: e && e.message ? e.message : String(e) });
  }

  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;

fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

function runOnce() {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;   // 铁律：启动 Electron 前必须清掉这个变量
    env.LEDGER_USER_DATA = CFG;
    env.SHOT_PATH = path.join(TMP, 'shot.png');
    env.SHOT_JS_FILE = path.join(TMP, 'inject.js');
    const args = IS_PACKAGED
      ? ['--no-sandbox', '--disable-gpu', '--in-process-gpu']
      : [APP_DIR, '--no-sandbox', '--disable-gpu', '--in-process-gpu'];
    const child = spawn(ELECTRON, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => (log += d.toString()));
    child.stderr.on('data', (d) => (log += d.toString()));
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} }, 90000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, log }); });
  });
}

function readResults() {
  const logPath = path.join(CFG, 'startup.log');
  if (!fs.existsSync(logPath)) return null;
  const text = fs.readFileSync(logPath, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

(async function main() {
  console.log('\n===== 走访记录 UI 验收 =====');
  console.log('临时目录：' + TMP);
  let results = null;
  let lastLog = '';
  for (let attempt = 1; attempt <= 3 && !results; attempt += 1) {
    console.log('\n第 ' + attempt + ' 次启动窗口…');
    writeFixtures();
    const r = await runOnce();
    lastLog = r.log;
    results = readResults();
  }
  if (!results) {
    console.log('没有拿到结果，进程输出：');
    console.log(lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-4000));
    process.exit(1);
  }
  let pass = 0;
  let fail = 0;
  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1; else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });
  console.log('\n' + '='.repeat(52));
  console.log('存储层：' + nodePass + ' 通过 / ' + nodeFail + ' 失败');
  console.log('界面层：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('总计：' + (nodePass + pass) + ' 通过 / ' + (nodeFail + fail) + ' 失败');
  if (fail || nodeFail) {
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
})();
