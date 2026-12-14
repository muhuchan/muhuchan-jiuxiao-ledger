/**
 * QA 独立验收 —— 走访记录（严过关 / Edward）
 *
 * 不复用 visit.test.js 的夹具与断言，全部重新设计：
 *   ① 源码静态检查：SCHEMA_VERSION、导航 9 项、关于页 8 模块、
 *      #modal click 分支里的 visit-save、走访显示无 file://。
 *   ② 存储层：老数据目录无 visits.json → 自动补建 v2 空表、不只读；
 *      照片相对路径、备份 / 完整备份 / 清空 / counts。
 *   ③ 真实 Electron UI（两套临时数据目录）：
 *      A. 老数据空表启动 → 必填校验 → 实际点 #modal 保存按钮新增两条。
 *      B. 6 条跨月夹具 → 四类筛选叠加、待跟进口径统一、CSV、照片、
 *         日期、统计页、编辑/删除与汇总同步。
 *
 * 用法：node test/qa-visit.js
 * 只在 os.tmpdir() 下写文件，绝不触碰 D:\社区台账 正式数据目录。
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const { spawn } = require('child_process');
const { LedgerStore, SCHEMA_VERSION } = require('../store');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;
const HTML = path.join(APP_DIR, 'renderer', 'index.html');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-visit-'));
const TODAY = '2026-11-19';

let nodePass = 0;
let nodeFail = 0;
const nodeFailures = [];

function nt(name, fn) {
  try {
    fn();
    nodePass += 1;
    console.log('  ✓ ' + name);
  } catch (e) {
    nodeFail += 1;
    nodeFailures.push(name + ' → ' + e.message);
    console.log('  ✗ ' + name + ' → ' + e.message);
  }
}

/* ================================================================
 * ① 源码静态检查
 * ================================================================ */
const src = fs.readFileSync(HTML, 'utf8');

console.log('\n===== ① 源码静态检查 =====');
nt('S1 SCHEMA_VERSION 仍为 2（新增 visits 表没有悄悄升版）', () => {
  assert.strictEqual(SCHEMA_VERSION, 2);
});
nt('S2 store.js 把 visits 映射到独立 visits.json', () => {
  const storeSrc = fs.readFileSync(path.join(APP_DIR, 'store.js'), 'utf8');
  assert.ok(/visits:\s*\{\s*file:\s*'visits\.json',\s*key:\s*'visits'\s*\}/.test(storeSrc));
});
nt('S3 顶部导航恰好 9 个按钮，走访记录排在巡查与统计之间', () => {
  const nav = src.slice(src.indexOf('<div class="nav">'), src.indexOf('</div>', src.indexOf('<div class="nav">')));
  const views = [];
  const re = /data-view="([^"]+)"/g;
  let m;
  while ((m = re.exec(nav))) views.push(m[1]);
  assert.strictEqual(views.length, 9, '实际导航：' + views.join('/'));
  assert.strictEqual(views[5], 'visits', '实际导航：' + views.join('/'));
  assert.strictEqual(views[4], 'records');
  assert.strictEqual(views[6], 'stats');
});
nt('S4 data-act="visit-save" 出现在 #modal 的 click 处理器分支里', () => {
  const modalClick = src.indexOf("document.getElementById('modal').addEventListener('click'");
  const keydown = src.indexOf("document.getElementById('modal').addEventListener('keydown'");
  assert.ok(modalClick > -1 && keydown > modalClick, '找不到 #modal 的 click 处理器');
  const block = src.slice(modalClick, keydown);
  assert.ok(/if \(act === 'visit-save'\) return saveVisit\(b\);/.test(block),
    '#modal click 分支里没有 visit-save → saveVisit');
  assert.ok(block.indexOf("act === 'visit-save'") < block.indexOf("act === 'todo-save'"));
});
nt('S5 走访表单的保存按钮确实带 data-act="visit-save"', () => {
  const formStart = src.indexOf('function openVisitForm(id,');
  const formEnd = src.indexOf('\nfunction saveVisit(btn)', formStart);
  const form = src.slice(formStart, formEnd);
  assert.ok(/id="saveVisit" data-act="visit-save"/.test(form));
});
nt('S6 走访相关显示没有 file://（排除注释后全文搜索）', () => {
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((line) => !/^\s*(\/\/|\*)/.test(line)).join('\n');
  assert.strictEqual(code.indexOf('file://'), -1, '可执行代码里仍有 file://');
  const rowsStart = src.indexOf('function visitRows(list)');
  const rows = src.slice(rowsStart, src.indexOf('\nfunction viewVisits()', rowsStart));
  assert.ok(rows.indexOf('photoSrc(') > -1 && rows.indexOf('file://') === -1);
});
nt('S7 关于软件页恰好 8 个模块说明行（含走访记录）', () => {
  const s = src.indexOf('function viewAbout()');
  const body = src.slice(s, src.indexOf('\nfunction ', s + 10));
  const rows = body.match(/row\('[^']+',/g) || [];
  assert.strictEqual(rows.length, 8, '实际模块数：' + rows.length);
  assert.ok(/row\('走访记录',/.test(body));
});
nt('S8 统计页有走访概览（本月/累计/待跟进）', () => {
  const s = src.indexOf('function viewStats()');
  const body = src.slice(s, src.indexOf('\nfunction ', s + 10));
  ['本月走访', '累计走访', '走访待跟进'].forEach((k) => assert.ok(body.indexOf(k) > -1, '缺 ' + k));
});
nt('S9 备份页有走访 CSV 按钮与条数提示', () => {
  const s = src.indexOf('function viewBackup()');
  const body = src.slice(s, src.indexOf('\nfunction ', s + 10));
  assert.ok(/data-act="export-visits"/.test(body));
  assert.ok(body.indexOf('visits.json') > -1);
  assert.ok(src.indexOf("clearStore('visits')") > -1, 'clear-all 没有清 visits');
});

/* ================================================================
 * ② 存储层：老数据兼容 / 备份 / 照片
 * ================================================================ */
console.log('\n===== ② 存储层（老数据兼容 / 备份 / 照片） =====');
const OLD = path.join(TMP, 'legacy-store');
fs.mkdirSync(OLD, { recursive: true });
fs.writeFileSync(path.join(OLD, 'data.json'),
  JSON.stringify({ version: 2, places: [{ id: 'old-p', name: '老场所' }], records: [] }), 'utf8');
fs.writeFileSync(path.join(OLD, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
fs.writeFileSync(path.join(OLD, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
fs.writeFileSync(path.join(OLD, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');

let oldStore = null;
nt('S10 没有 visits.json 的老目录 init() 不抛错、不只读', () => {
  assert.strictEqual(fs.existsSync(path.join(OLD, 'visits.json')), false, '夹具里不该有 visits.json');
  oldStore = new LedgerStore(OLD).init();
  assert.strictEqual(oldStore.readOnly, false);
  assert.ok(!/走访/.test(oldStore.lastError || ''), '不应有走访文件错误：' + oldStore.lastError);
});
nt('S11 init() 自动补建 visits.json：version=2、visits=[]', () => {
  const raw = fs.readFileSync(path.join(OLD, 'visits.json'), 'utf8');
  const doc = JSON.parse(raw);
  assert.strictEqual(doc.version, 2);
  assert.deepStrictEqual(doc.visits, []);
});
nt('S12 旧版兼容视角：version=2 不会被当成更高版本而只读', () => {
  // 模拟只认到 v2 的旧程序重新打开同一个目录
  const legacyProgram = new LedgerStore(OLD).init();
  legacyProgram.checkVersion('visits.json', JSON.parse(fs.readFileSync(path.join(OLD, 'visits.json'), 'utf8')));
  assert.strictEqual(legacyProgram.readOnly, false);
  legacyProgram.put('visits', { id: 'probe', target: '旧版可写探测' });
  assert.strictEqual(legacyProgram.list('visits').length, 1);
  legacyProgram.clear('visits');
  oldStore.flush();
});
nt('S13 counts() 含 visits 且数字正确', () => {
  assert.strictEqual(typeof oldStore.counts().visits, 'number');
  assert.strictEqual(oldStore.counts().visits, 0);
  oldStore.put('visits', { id: 'sv-a', target: '计数测试' });
  assert.strictEqual(oldStore.counts().visits, 1);
});
nt('S14 clear("visits") 只清走访，不碰其他表', () => {
  oldStore.clear('visits');
  oldStore.flush();
  assert.strictEqual(oldStore.counts().visits, 0);
  assert.strictEqual(oldStore.counts().places, 1);
});
nt('S15 backupNow() 的 gz 备份包含 visits.json', () => {
  const b = oldStore.backupNow();
  const payload = oldStore.readBackup(b.file);
  assert.ok(payload.tables['visits.json'], '备份缺 visits.json');
});
nt('S16 exportFull() 把 visits.json 复制进完整备份', () => {
  const r = oldStore.exportFull(path.join(TMP, 'full-dest'));
  const copied = path.join(r.dir, 'visits.json');
  assert.ok(fs.existsSync(copied));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(copied, 'utf8')).visits, []);
});
const JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAA/9k=';
let visitRel = '';
nt('S17 走访照片落盘为相对路径，且不被当孤儿清理', () => {
  visitRel = oldStore.savePhoto('data:image/jpeg;base64,' + JPEG);
  assert.ok(/^\d{4}-\d{2}\/[0-9-]+-[0-9a-f]{6}\.jpg$/.test(visitRel), '实际：' + visitRel);
  assert.ok(!/^file:/i.test(visitRel));
  oldStore.put('visits', { id: 'sv-photo', target: '带照片', photos: [visitRel] });
  oldStore.flush();
  assert.ok(oldStore.referencedPhotos().has(visitRel));
  assert.strictEqual(oldStore.photoStats().orphans, 0);
});

/* ================================================================
 * ③ UI 夹具
 * ================================================================ */
const FIXTURES = [
  { id: 'b1', date: '2026-11-17', category: 'special', target: '独居老人赵阿姨',
    visitors: '网格员甲', way: '入户走访', situation: '独居体弱', need: '代办医保报销',
    help: '已联系社区医院', safety: '燃气软管老化', publicity: '防火宣传单',
    followup: '周五回访', photos: ['2026-11/legacy-a.jpg'], remark: '一格',
    createdAt: '2026-11-17T10:00:00.000Z', updatedAt: '2026-11-17T10:00:00.000Z' },
  { id: 'b2', date: '2026-10-09', category: 'company', target: '远山机械制造有限公司',
    visitors: '网格员乙', way: '现场走访', situation: '订单稳定', need: '用工政策咨询',
    help: '已送政策汇编', safety: '消防通道被占用', publicity: '安全生产法宣讲',
    followup: '', photos: [], remark: '二格',
    createdAt: '2026-10-09T10:00:00.000Z', updatedAt: '2026-10-09T10:00:00.000Z' },
  { id: 'b3', date: '2026-11-03', category: 'other', target: '便民理发店',
    visitors: '网格员丙', way: '电话走访', situation: '证照到期', need: '',
    help: '告知延期流程', safety: '', publicity: '',
    followup: '   ', photos: [], remark: '', createdAt: '2026-11-03T10:00:00.000Z' },
  { id: 'b4', date: '2026-09-21', category: 'company', target: '临江物业公司',
    visitors: '网格员丁', way: '现场走访', situation: '小区消防台账缺失', need: '协调停车位',
    help: '已转交城管', safety: '充电桩私拉电线', publicity: '消防安全培训',
    followup: '\t  ', photos: [], remark: '重点', createdAt: '2026-09-21T10:00:00.000Z' },
  { id: 'b5', date: '2026-11-19', category: 'special', target: '残疾居民孙师傅',
    visitors: '网格员甲、戊', way: '入户走访', situation: '行动不便', need: '需要辅具申请',
    help: '已联系残联', safety: '用电检查正常', publicity: '惠残政策讲解',
    followup: '本周上门', photos: [], remark: '', createdAt: '2026-11-19T10:00:00.000Z' },
  { id: 'b6', date: '2026-10-28', category: 'vip', target: '新业态骑手服务站',
    visitors: '网格员己', way: '其他', situation: '歇脚点缺饮水机', need: '饮水机',
    help: '协调街道配置', safety: '', publicity: '',
    followup: '', photos: [], remark: '', createdAt: '2026-10-28T10:00:00.000Z' }
];

function writeCommon(DATA, CFG, visits) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(CFG, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'data.json'), JSON.stringify({
    version: 2, places: [{ id: 'p-x', name: '别模块场所哨兵XYZ', records: [] }], records: []
  }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({
    version: 2, people: [{ id: 'pe-x', name: '别模块人口哨兵XYZ', idCard: '500101199001011234' }]
  }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
  if (visits !== null) {
    fs.writeFileSync(path.join(DATA, 'visits.json'), JSON.stringify({ version: 2, visits }), 'utf8');
  }
  fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
  fs.writeFileSync(path.join(CFG, 'settings.json'),
    JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');
}

/* ================================================================
 * ④ 注入脚本公共片段
 * ================================================================ */
const HELPERS = `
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
  function byTarget(t) {
    for (var i = 0; i < visits.length; i++) if (visits[i].target === t) return visits[i];
    return null;
  }
  function rows() { return document.querySelectorAll('#visitTableData tbody tr'); }
  function rowOf(id) {
    var b = document.querySelector('#visitTableData [data-act="edit-visit"][data-id="' + id + '"]');
    return b ? b.closest('tr') : null;
  }
  function clearFilters() {
    visitKw = ''; visitTypeFilter = ''; visitSubFilter = ''; visitMonthFilter = ''; visitFollowFilter = '';
    render();
  }
  function csvLines(csv) { return String(csv).replace(/^\\uFEFF/, '').split('\\r\\n'); }
  function idsOf() { return visitList().map(function (v) { return v.id; }).sort().join(','); }
`;

const LEGACY_INJECT = `(async function () {
${HELPERS}
  try {
    dueTodayOverride = '${TODAY}';
    await load();
    await sleep(220);
    ok('A1 老数据（无 visits.json）启动后 visits 为空且界面无加载失败',
       visits.length === 0 && txt(byId('view')).indexOf('数据加载失败') === -1 &&
       !(APP_INFO && APP_INFO.bootError), 'n=' + visits.length);
    ok('A2 存储层 getAll(visits) 返回空数组', (await getAll('visits')).length === 0);

    view = 'visits'; render(); await sleep(50);
    ok('A3 空列表明确提示并提供两处新增入口',
       txt(byId('visitTable')).indexOf('还没有走访记录') > -1 &&
       !!document.querySelector('#visitTable [data-act="add-visit"]') &&
       !!document.querySelector('.toolbar [data-act="add-visit"]'));
    var pageErr = '';
    try { view = 'stats'; render(); view = 'about'; render(); view = 'backup'; render(); }
    catch (e) { pageErr = e && e.message ? e.message : String(e); }
    ok('A4 空数据下统计 / 关于 / 备份页都能渲染', pageErr === '', pageErr || '正常');

    view = 'visits'; render();
    openVisitForm(); await sleep(50);
    ok('A5 新增表单默认日期 = todayStr() = 本地今天 ${TODAY}',
       byId('v-date').value === '${TODAY}' && todayStr() === '${TODAY}', byId('v-date').value);
    ok('A6 保存按钮真实存在于 #modal 且带 data-act=visit-save',
       !!document.querySelector('#modal #saveVisit[data-act="visit-save"]'));
    setVal('v-target', '');
    byId('saveVisit').click(); await sleep(180);
    ok('A7 必填项 target 为空时点保存不落库',
       visits.length === 0 && (await getAll('visits')).length === 0, 'n=' + visits.length);

    setVal('v-date', '${TODAY}');
    setVal('v-category', 'special');
    setVal('v-target', '首条特殊人群走访');
    setVal('v-visitors', '网格员甲');
    setVal('v-way', '入户走访');
    setVal('v-situation', '独居，需要日常关心');
    setVal('v-need', '需要代买药品');
    setVal('v-help', '已联系卫生站');
    setVal('v-safety', '检查燃气无隐患');
    setVal('v-publicity', '防火宣传');
    setVal('v-followup', '下周回访');
    setVal('v-remark', 'QA首条');
    byId('saveVisit').click(); await sleep(800);
    var first = byTarget('首条特殊人群走访');
    ok('A8 实际点击 #modal 保存按钮新增 special 记录且字段齐全',
       !!first && visits.length === 1 && first.date === '${TODAY}' &&
       first.category === 'special' && first.visitors === '网格员甲' &&
       first.way === '入户走访' && first.situation === '独居，需要日常关心' &&
       first.need === '需要代买药品' && first.help === '已联系卫生站' &&
       first.safety === '检查燃气无隐患' && first.publicity === '防火宣传' &&
       first.followup === '下周回访' && first.remark === 'QA首条',
       first ? JSON.stringify({ date: first.date, cat: first.category }) : '没找到');
    ok('A9 createdAt 取本地日期串、updatedAt 由存储层写 ISO 时间戳',
       !!first && first.createdAt === '${TODAY}' && /^\\d{4}-\\d{2}-\\d{2}T/.test(first.updatedAt),
       first ? first.createdAt + ' / ' + first.updatedAt : '无');

    openVisitForm(); await sleep(50);
    setVal('v-date', '${TODAY}');
    setVal('v-category', 'company');
    setVal('v-target', '首条企业走访');
    setVal('v-visitors', '网格员乙');
    setVal('v-way', '现场走访');
    setVal('v-situation', '生产正常');
    setVal('v-need', '政策咨询');
    setVal('v-help', '已送达资料');
    setVal('v-safety', '消防检查通过');
    setVal('v-publicity', '惠企政策讲解');
    setVal('v-followup', '');
    setVal('v-remark', 'QA第二条');
    byId('saveVisit').click(); await sleep(800);
    var second = byTarget('首条企业走访');
    ok('A10 新增第二条 company 记录，两类不同类别都保存成功',
       !!second && visits.length === 2 && second.category === 'company' &&
       second.help === '已送达资料' && second.safety === '消防检查通过' &&
       second.publicity === '惠企政策讲解' && second.followup === '',
       'n=' + visits.length);
    ok('A11 两条新记录都写入磁盘（getAll 可见）',
       (await getAll('visits')).length === 2);
    ok('A12 新增记录 photos 为空数组，没有 base64 / file: 路径',
       [first, second].every(function (v) {
         return v && Array.isArray(v.photos) && v.photos.length === 0 &&
                JSON.stringify(v).indexOf('data:image') === -1 &&
                JSON.stringify(v).indexOf('file://') === -1;
       }));
    ok('A13 保存后列表 2 行、汇总同步为共 2 条',
       rows().length === 2 && txt(byId('visitSum')).indexOf('共 2 条') > -1,
       txt(byId('visitSum')));
    view = 'visits'; render();
  } catch (e) {
    ok('脚本异常', false, e && e.message ? e.message : String(e));
  }
  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;

const FULL_INJECT = `(async function () {
${HELPERS}
  try {
    dueTodayOverride = '${TODAY}';
    await load();
    await sleep(220);
    view = 'visits'; render(); await sleep(60);

    /* ---- B. 页面骨架与全库汇总 ---- */
    var navBtns = document.querySelectorAll('.nav button');
    var navViews = Array.prototype.slice.call(navBtns).map(function (b) { return b.dataset.view; });
    ok('B1 导航 9 项且走访记录夹在巡查与统计之间',
       navViews.length === 9 && navViews[5] === 'visits' &&
       navViews[4] === 'records' && navViews[6] === 'stats', navViews.join('/'));
    ok('B2 夹具 6 条全部显示（跨 3 个月 / 3 类）',
       visits.length === 6 && rows().length === 6, 'n=' + visits.length);
    var ths = Array.prototype.slice.call(document.querySelectorAll('#visitTableData thead th'))
      .map(function (t) { return txt(t); });
    ok('B3 列表 15 列，含走访类别 / 安全检查 / 宣传内容 / 下一步跟进 / 照片',
       ths.length === 15 && ths[2] === '走访类别' && ths.indexOf('安全检查') > -1 &&
       ths.indexOf('宣传内容') > -1 && ths.indexOf('下一步跟进') > -1 &&
       ths.indexOf('照片') > -1, ths.join('|'));
    ok('B4 未知 category=vip 兜底为「其他」',
       visitCategory(vOf('b6')) === 'other' && visitCatLabel(vOf('b6')) === '其他');
    var s0 = visitStats();
    ok('B5 全库汇总：共6 / 本月3 / 特殊2 / 企业2 / 其他2 / 待跟进2',
       s0.total === 6 && s0.month === 3 && s0.special === 2 &&
       s0.company === 2 && s0.other === 2 && s0.follow === 2, JSON.stringify(s0));
    ok('B6 汇总文案与 visitStats 一致',
       txt(byId('visitSum')).indexOf('共 6 条') > -1 &&
       txt(byId('visitSum')).indexOf('本月 3') > -1 &&
       txt(byId('visitSum')).indexOf('待跟进 2') > -1 &&
       txt(byId('visitSum')).indexOf('无需跟进 4') > -1, txt(byId('visitSum')));

    /* ---- C. 四类筛选（关键词分别命中 target/situation/need/visitors） ---- */
    setVal('visitKw', '远山'); await sleep(70);
    ok('C1 关键词命中 target → 只剩 b2', idsOf() === 'b2' && rows().length === 1, idsOf());
    setVal('visitKw', '消防台账'); await sleep(70);
    ok('C2 关键词命中 situation → 只剩 b4', idsOf() === 'b4', idsOf());
    setVal('visitKw', '辅具'); await sleep(70);
    ok('C3 关键词命中 need → 只剩 b5', idsOf() === 'b5', idsOf());
    setVal('visitKw', '网格员己'); await sleep(70);
    ok('C4 关键词命中 visitors → 只剩 b6', idsOf() === 'b6', idsOf());
    setVal('visitKw', '燃气软管'); await sleep(70);
    ok('C5 关键词命中 safety → 只剩 b1', idsOf() === 'b1', idsOf());
    clearFilters(); await sleep(50);

    setVal('visitType', 'special'); await sleep(70);
    ok('C6 类型筛特殊人群 → b1,b5', idsOf() === 'b1,b5', idsOf());
    setVal('visitType', 'company'); await sleep(70);
    ok('C7 类型筛企业 → b2,b4', idsOf() === 'b2,b4', idsOf());
    setVal('visitType', 'other'); await sleep(70);
    ok('C8 类型筛其他 → b3,b6（含未知类型兜底）', idsOf() === 'b3,b6', idsOf());
    setVal('visitType', ''); await sleep(50);

    setVal('visitMonth', '2026-10'); await sleep(70);
    ok('C9 月份筛 2026-10 → b2,b6', idsOf() === 'b2,b6', idsOf());
    setVal('visitMonth', '2026-09'); await sleep(70);
    ok('C10 跨月数据筛 2026-09 → b4', idsOf() === 'b4', idsOf());
    setVal('visitMonth', '2026-11'); await sleep(70);
    ok('C11 月份筛 2026-11 → b1,b3,b5', idsOf() === 'b1,b3,b5', idsOf());
    setVal('visitMonth', ''); await sleep(50);

    setVal('visitFollow', 'yes'); await sleep(70);
    ok('C12 待跟进筛 → b1,b5（纯空白不算）', idsOf() === 'b1,b5', idsOf());
    setVal('visitFollow', 'no'); await sleep(70);
    ok('C13 无需跟进筛 → b2,b3,b4,b6（含纯空白 b3/b4）',
       idsOf() === 'b2,b3,b4,b6', idsOf());
    clearFilters(); await sleep(50);

    /* ---- D. 四类叠加（≥3 组）：行数 / DOM / 汇总当前显示三者一致 ---- */
    async function stack(name, kw, type, month, follow, expect) {
      setVal('visitKw', kw);
      setVal('visitType', type);
      setVal('visitMonth', month);
      setVal('visitFollow', follow);
      await sleep(90);
      var ids = idsOf();
      var sum = txt(byId('visitSum'));
      ok(name + '：筛选行数 = DOM 行数 = 汇总「当前显示」',
         ids === expect.sort().join(',') && rows().length === expect.length &&
         sum.indexOf('当前显示 ' + expect.length + ' 条') > -1,
         'ids=' + ids + ' dom=' + rows().length + ' sum=' + sum);
      ok(name + '：全库汇总数字不随筛选缩水（共6 / 待跟进2）',
         sum.indexOf('共 6 条') > -1 && sum.indexOf('待跟进 2') > -1, sum);
      clearFilters(); await sleep(50);
    }
    await stack('D1', '政策', 'company', '2026-10', 'no', ['b2']);
    await stack('D2', '', 'special', '2026-11', 'yes', ['b1', 'b5']);
    await stack('D3', '', 'other', '2026-10', 'no', ['b6']);
    await stack('D4', '网格员甲', 'special', '2026-11', 'yes', ['b1', 'b5']);
    await stack('D5', '消防', 'company', '', 'no', ['b2', 'b4']);

    /* ---- E. 待跟进口径统一 ---- */
    ok('E1 待跟进唯一口径：trim 后非空（b1/b5 是，b3/b4 空白否）',
       visitNeedFollowup(vOf('b1')) && visitNeedFollowup(vOf('b5')) &&
       !visitNeedFollowup(vOf('b2')) && !visitNeedFollowup(vOf('b3')) &&
       !visitNeedFollowup(vOf('b4')) && !visitNeedFollowup(vOf('b6')));
    var r1 = rowOf('b1'), r3 = rowOf('b3'), r4 = rowOf('b4');
    ok('E2 列表徽标：有跟进显示「待跟进」，纯空白显示「—」',
       !!r1 && r1.innerHTML.indexOf('badge red') > -1 && r1.innerHTML.indexOf('待跟进') > -1 &&
       !!r3 && r3.innerHTML.indexOf('badge red') === -1 && r3.innerHTML.indexOf('—') > -1 &&
       !!r4 && r4.innerHTML.indexOf('badge red') === -1, 'b1/b3/b4');
    var linkYes = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="yes"]');
    var linkNo = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="no"]');
    ok('E3 汇总一键筛选链接存在且数字为 2 / 4',
       !!linkYes && !!linkNo && txt(linkYes).indexOf('2') > -1 &&
       txt(linkNo).indexOf('4') > -1, txt(byId('visitSum')));
    if (linkYes) linkYes.click(); await sleep(80);
    ok('E4 点汇总「待跟进 2」筛出 2 条', visitFollowFilter === 'yes' && visitList().length === 2);
    var linkYes2 = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="yes"]');
    if (linkYes2) linkYes2.click(); await sleep(80);
    ok('E5 再点一次取消筛选', visitFollowFilter === '' && visitList().length === 6);
    var linkNo2 = document.querySelector('#visitSum [data-act="visit-follow-filter"][data-follow="no"]');
    if (linkNo2) linkNo2.click(); await sleep(80);
    ok('E6 点汇总「无需跟进 4」筛出 4 条（含空白 followup）',
       visitFollowFilter === 'no' && idsOf() === 'b2,b3,b4,b6', idsOf());
    clearFilters(); await sleep(50);
    view = 'stats'; render(); await sleep(60);
    var statTxt = txt(byId('view'));
    var st = visitStats();
    ok('E7 统计页待跟进 2 / 累计 6 / 本月 3 与汇总、visitStats 一致',
       /走访待跟进\\s*2/.test(statTxt) && /累计走访\\s*6/.test(statTxt) &&
       /本月走访\\s*3/.test(statTxt) && st.follow === 2 && st.total === 6,
       statTxt.slice(0, 220));
    view = 'visits'; render(); await sleep(50);

    /* ---- F. CSV 跟随筛选 / 列 / 不串数据 ---- */
    var csvAll = csvLines(visitsCSV());
    var head = csvAll[0].split(',');
    ok('F1 CSV 表头 15 列，走访类别紧跟在走访类型后',
       head.join('|') === '序号|走访日期|走访类型|走访类别|走访对象|走访人员|走访方式|走访情况|需求/诉求|帮扶措施|安全检查|宣传内容|下一步跟进|照片数|备注',
       head.join('|'));
    ok('F2 全量 CSV 数据行 6 行', csvAll.length === 7, 'lines=' + csvAll.length);
    ok('F3 CSV 不带入其他模块数据（场所/人口哨兵、身份证列都不出现）',
       csvAll.join('').indexOf('别模块场所哨兵XYZ') === -1 &&
       csvAll.join('').indexOf('别模块人口哨兵XYZ') === -1 &&
       csvAll.join('').indexOf('身份证') === -1);
    visitFollowFilter = 'no';
    var csvNo = csvLines(visitsCSV());
    var followIdx = head.indexOf('下一步跟进');
    var noRows = csvNo.slice(1).filter(function (l) { return l !== ''; });
    ok('F4 CSV 跟随「无需跟进」筛选：4 行且跟进列 trim 后全空',
       noRows.length === 4 &&
       noRows.every(function (l) { return l.split(',')[followIdx].trim() === ''; }) &&
       visitsCSV().indexOf('便民理发店') > -1 && visitsCSV().indexOf('临江物业公司') > -1,
       'rows=' + noRows.length);
    visitFollowFilter = 'yes';
    var yesRows = csvLines(visitsCSV()).slice(1).filter(function (l) { return l !== ''; });
    ok('F5 CSV 跟随「待跟进」筛选：2 行且跟进列非空',
       yesRows.length === 2 && yesRows.every(function (l) {
         return l.split(',')[followIdx].trim() !== '';
       }), 'rows=' + yesRows.length);
    clearFilters(); await sleep(50);
    visitTypeFilter = 'company'; visitMonthFilter = '2026-10';
    var stackCsv = csvLines(visitsCSV()).slice(1).filter(function (l) { return l !== ''; });
    ok('F6 CSV 跟随类型+月份叠加筛选：行数 = 当前列表行数（company+2026-10 只有 b2）',
       stackCsv.length === visitList().length && stackCsv.length === 1 &&
       csvLines(visitsCSV())[1].indexOf('远山机械制造有限公司') > -1,
       'csv=' + stackCsv.length + ' list=' + visitList().length + ' ids=' + idsOf());
    clearFilters(); await sleep(50);
    var captured = { name: '', body: '' };
    var origDownload = download;
    download = function (content, filename) { captured.name = filename; captured.body = content; };
    try { exportVisits(); } catch (e) { captured.name = 'ERR:' + e.message; }
    download = origDownload;
    ok('F7 exportVisits 调用 download 且文件名以「走访记录_」开头',
       captured.name.indexOf('走访记录_') === 0 && /\\.csv$/.test(captured.name), captured.name);

    /* ---- G. 照片相对路径 / 协议 ---- */
    var src1 = photoSrc(vOf('b1').photos[0]);
    ok('G1 photos 存相对路径，photoSrc 生成 ledger-photo:// 协议且不含 file:',
       vOf('b1').photos[0] === '2026-11/legacy-a.jpg' &&
       src1.indexOf('ledger-photo://p/') === 0 && src1.indexOf('file:') === -1, src1);
    var html = byId('visitTable').innerHTML;
    ok('G2 列表照片 img src 走协议，data-src 仍是相对路径，无 file://',
       html.indexOf('ledger-photo://p/') > -1 &&
       html.indexOf('data-src="2026-11/legacy-a.jpg"') > -1 &&
       html.indexOf('file://') === -1);
    ok('G3 visitRows 生成的 HTML 里没有 file://',
       visitRows([vOf('b1')]).indexOf('file://') === -1);

    /* ---- H. 日期本地口径 ---- */
    ok('H1 固定日期下 todayStr() = ${TODAY}', todayStr() === '${TODAY}', todayStr());
    var realToday = '';
    dueTodayOverride = '';
    realToday = todayStr();
    dueTodayOverride = '${TODAY}';
    ok('H2 取消固定后 todayStr() 取本地年月日（不是 UTC 串前 10 位）',
       realToday === ymd(new Date()) && /^\\d{4}-\\d{2}-\\d{2}$/.test(realToday),
       realToday + ' / ymd(new Date())=' + ymd(new Date()));
    ok('H3 月份只按本地日期串归月，跨月不错位',
       visitMonthOf(vOf('b1')) === '2026-11' && visitMonthOf(vOf('b4')) === '2026-09' &&
       ymd(dateOnly('2026-09-21')) === '2026-09-21');
    var mOpts = visitMonthOptions();
    ok('H4 月份下拉含数据里的三个月',
       ['2026-09', '2026-10', '2026-11'].every(function (m) { return mOpts.indexOf(m) > -1; }),
       mOpts.join('/'));

    /* ---- I. 编辑 / 必填 / 删除与汇总同步 ---- */
    openVisitForm('b2'); await sleep(60);
    ok('I1 编辑表单回填全部字段（含空 followup 与备注）',
       byId('v-date').value === '2026-10-09' && byId('v-category').value === 'company' &&
       byId('v-target').value === '远山机械制造有限公司' &&
       byId('v-help').value === '已送政策汇编' && byId('v-safety').value === '消防通道被占用' &&
       byId('v-publicity').value === '安全生产法宣讲' && byId('v-followup').value === '');
    setVal('v-category', 'special');
    setVal('v-followup', '月底复查隐患');
    byId('saveVisit').click(); await sleep(800);
    var edited = vOf('b2');
    ok('I2 编辑保存后 category 与 followup 更新生效',
       !!edited && edited.category === 'special' &&
       edited.followup === '月底复查隐患' && visitNeedFollowup(edited),
       edited ? edited.category + '/' + edited.followup : '无');
    ok('I3 createdAt 保持不变、updatedAt 被刷新为新的 ISO 时间戳',
       !!edited && edited.createdAt === '2026-10-09T10:00:00.000Z' &&
       /^\\d{4}-\\d{2}-\\d{2}T/.test(edited.updatedAt) &&
       edited.updatedAt !== '2026-10-09T10:00:00.000Z',
       edited ? edited.createdAt + ' / ' + edited.updatedAt : '无');
    var s1 = visitStats();
    ok('I4 编辑后汇总同步：特殊3 / 企业1 / 待跟进3',
       s1.special === 3 && s1.company === 1 && s1.follow === 3, JSON.stringify(s1));

    var beforeB3 = JSON.parse(JSON.stringify(vOf('b3')));
    openVisitForm('b3'); await sleep(60);
    setVal('v-target', '');
    byId('saveVisit').click(); await sleep(180);
    var storedB3 = (await getAll('visits')).filter(function (v) { return v.id === 'b3'; })[0];
    ok('I5 编辑时清空必填 target 不写库（存储层仍是原值）',
       visits.length === 6 && !!storedB3 && storedB3.target === '便民理发店',
       '存储层=' + (storedB3 ? storedB3.target : '无') +
       ' / 内存=' + (vOf('b3') ? JSON.stringify(vOf('b3').target) : '无'));
    ok('I5-QA1 OBS-1 复验：校验失败后内存对象逐字段与打开表单前完全一致',
       JSON.stringify(vOf('b3')) === JSON.stringify(beforeB3),
       '当前=' + JSON.stringify(vOf('b3')) + ' / 原值=' + JSON.stringify(beforeB3));
    ok('I5-QA2 OBS-1 复验：store.getAll 读回逐字段与打开表单前一致',
       !!storedB3 && JSON.stringify(storedB3) === JSON.stringify(beforeB3),
       storedB3 ? JSON.stringify(storedB3) : '无');
    closeModal(); await sleep(40);
    var b3row = rowOf('b3');
    var b3cell = b3row ? b3row.querySelectorAll('td')[3] : null;
    ok('I5-QA3 OBS-1 复验：列表该行「走访对象」列仍显示原值',
       !!b3cell && txt(b3cell) === '便民理发店', b3cell ? txt(b3cell) : '无单元格');

    window.confirm = function () { return true; };
    var delBtn = document.querySelector('#visitTableData [data-act="del-visit"][data-id="b4"]');
    ok('I6 每行删除按钮带正确 id', !!delBtn);
    if (delBtn) delBtn.click();
    await sleep(800);
    ok('I7 删除后内存 / 表格 / 磁盘都少一条',
       visits.length === 5 && !vOf('b4') && rows().length === 5 &&
       (await getAll('visits')).length === 5, 'n=' + visits.length);
    ok('I8 删除后汇总与统计页同步为 5 条',
       visitStats().total === 5 && txt(byId('visitSum')).indexOf('共 5 条') > -1,
       txt(byId('visitSum')));
    view = 'visits'; render();
  } catch (e) {
    ok('脚本异常', false, e && e.message ? e.message : String(e));
  }
  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;

/* ================================================================
 * ⑤ Electron 启动与结果读取
 * ================================================================ */
function runOnce(CFG, injectFile, shot) {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE; // 铁律：启动 Electron 前必须清掉
    env.LEDGER_USER_DATA = CFG;
    env.SHOT_PATH = shot;
    env.SHOT_JS_FILE = injectFile;
    const args = IS_PACKAGED
      ? ['--no-sandbox', '--disable-gpu', '--in-process-gpu']
      : [APP_DIR, '--no-sandbox', '--disable-gpu', '--in-process-gpu'];
    const child = spawn(ELECTRON, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    child.stdout.on('data', (d) => (log += d.toString()));
    child.stderr.on('data', (d) => (log += d.toString()));
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* 忽略 */ } }, 90000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, log }); });
  });
}

function readResults(CFG) {
  const p = path.join(CFG, 'startup.log');
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

async function runScenario(label, CFG, inject, prepare) {
  console.log('\n===== ' + label + ' =====');
  const injectFile = path.join(TMP, label + '-inject.js');
  fs.writeFileSync(injectFile, inject, 'utf8');
  let results = null;
  let lastLog = '';
  for (let attempt = 1; attempt <= 3 && !results; attempt += 1) {
    console.log('第 ' + attempt + ' 次启动窗口…');
    prepare();
    try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) { /* 不存在 */ }
    const r = await runOnce(CFG, injectFile, path.join(TMP, label + '-shot.png'));
    lastLog = r.log;
    results = readResults(CFG);
  }
  if (!results) {
    console.log('没拿到结果。进程输出：\n' + lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-4000));
    return { pass: 0, fail: 1, results: [{ r: 'FAIL', name: label + ' 未拿到 RESULTS', extra: '' }] };
  }
  let pass = 0;
  let fail = 0;
  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1; else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });
  console.log('  ' + label + '：' + pass + ' 通过 / ' + fail + ' 失败');
  return { pass, fail, results };
}

(async function main() {
  console.log('临时目录：' + TMP);

  /* --- A. 老数据空表 → UI 新增两条 --- */
  const A_DATA = path.join(TMP, 'legacy-ui-data');
  const A_CFG = path.join(TMP, 'legacy-ui-cfg');
  fs.mkdirSync(A_DATA, { recursive: true });
  fs.mkdirSync(A_CFG, { recursive: true });
  const prepareA = () => {
    fs.writeFileSync(path.join(A_DATA, 'data.json'),
      JSON.stringify({ version: 2, places: [], records: [] }), 'utf8');
    fs.writeFileSync(path.join(A_DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
    fs.writeFileSync(path.join(A_DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
    fs.writeFileSync(path.join(A_DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
    try { fs.unlinkSync(path.join(A_DATA, 'visits.json')); } catch (e) { /* 本来就无 */ }
    fs.writeFileSync(path.join(A_CFG, 'config.json'), JSON.stringify({ dataDir: A_DATA }), 'utf8');
    fs.writeFileSync(path.join(A_CFG, 'settings.json'),
      JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');
  };
  const a = await runScenario('A-老数据空表新增', A_CFG, LEGACY_INJECT, prepareA);

  console.log('\n===== A-落盘复查（Node 侧读磁盘） =====');
  nt('S18 UI 新增后磁盘上的 visits.json 有 2 条且 version 仍为 2', () => {
    const doc = JSON.parse(fs.readFileSync(path.join(A_DATA, 'visits.json'), 'utf8'));
    assert.strictEqual(doc.version, 2);
    assert.strictEqual(doc.visits.length, 2);
    assert.deepStrictEqual(doc.visits.map((v) => v.target).sort(),
      ['首条企业走访', '首条特殊人群走访']);
  });
  nt('S19 磁盘上的新记录字段完整、照片无 base64 / file:', () => {
    const doc = JSON.parse(fs.readFileSync(path.join(A_DATA, 'visits.json'), 'utf8'));
    doc.visits.forEach((v) => {
      ['date', 'category', 'target', 'visitors', 'way', 'situation', 'need', 'help',
        'safety', 'publicity', 'followup', 'photos', 'remark', 'createdAt', 'updatedAt']
        .forEach((k) => assert.ok(Object.prototype.hasOwnProperty.call(v, k), '缺字段 ' + k));
      assert.deepStrictEqual(v.photos, []);
      assert.ok(!/data:image|file:\/\//.test(JSON.stringify(v)));
    });
  });
  nt('S20 已写入 2 条走访的老目录重新打开仍不是只读', () => {
    const reopened = new LedgerStore(A_DATA).init();
    assert.strictEqual(reopened.readOnly, false);
    assert.strictEqual(reopened.counts().visits, 2);
  });

  /* --- B. 完整夹具 UI --- */
  const B_DATA = path.join(TMP, 'full-ui-data');
  const B_CFG = path.join(TMP, 'full-ui-cfg');
  const prepareB = () => writeCommon(B_DATA, B_CFG, FIXTURES);
  const b = await runScenario('B-走访全功能', B_CFG, FULL_INJECT, prepareB);

  /* --- 汇总 --- */
  const totalPass = nodePass + a.pass + b.pass;
  const totalFail = nodeFail + a.fail + b.fail;
  console.log('\n' + '='.repeat(56));
  console.log('静态+存储层：' + nodePass + ' 通过 / ' + nodeFail + ' 失败');
  console.log('UI A 组：' + a.pass + ' 通过 / ' + a.fail + ' 失败');
  console.log('UI B 组：' + b.pass + ' 通过 / ' + b.fail + ' 失败');
  console.log('总计：' + totalPass + ' 通过 / ' + totalFail + ' 失败');
  if (totalFail) {
    console.log('\n失败项：');
    nodeFailures.forEach((f) => console.log('  - ' + f));
    [a, b].forEach((r) => r.results.filter((x) => x.r === 'FAIL')
      .forEach((x) => console.log('  - ' + x.name + (x.extra ? ' → ' + x.extra : ''))));
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
})();
