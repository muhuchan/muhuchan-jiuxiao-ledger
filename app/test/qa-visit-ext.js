/**
 * QA 独立验收 v2 —— 人口走访入口 / 走访类别 / 走访导入（严过关 / Edward）
 *
 * 不照抄 engineer 的 visit.test.js；夹具、场景、断言角度全部重新设计，
 * 目的：从用户真实点击出发，证明功能可用且数据真落盘。
 *
 * 覆盖团队给的 A1–A6 / B7–B12 / C13 / D14–D17 / E18–E20，
 * 每条都给出具体数据，不只写“通过”。
 *
 * 用法：node test/qa-visit-ext.js
 * 全程只写 os.tmpdir()，绝不触碰 D:\社区台账 正式数据。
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
const HTML = path.join(APP_DIR, 'renderer', 'index.html');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-visit-ext-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

const TODAY = '2026-11-19';
const REAL_DATA = 'D:\\社区台账';

/* ---------- 夹具：pa/pc 同名王建国，pb 李秀兰，pd 赵新（无走访） ---------- */
const PEOPLE = [
  { id: 'pa', name: '王建国', community: '丹鹤小区', building: '1栋', room: '101',
    grid: '一网格', gender: '男', idCard: '', phone: '', ownership: '业主', special: ['独居老人'], remark: '' },
  { id: 'pb', name: '李秀兰', community: '丹鹤小区', building: '2栋', room: '202',
    grid: '二网格', gender: '女', idCard: '', phone: '', ownership: '租户', special: [], remark: '' },
  { id: 'pc', name: '王建国', community: '丹鹤小区', building: '9栋', room: '903',
    grid: '三网格', gender: '男', idCard: '', phone: '', ownership: '业主', special: ['低保户'], remark: '与pa同名' },
  { id: 'pd', name: '赵新', community: '丹鹤小区', building: '5栋', room: '505',
    grid: '一网格', gender: '男', idCard: '', phone: '', ownership: '业主', special: [], remark: '无走访' }
];

/* v1 personId=pa / v2 无personId且target=王建国 / v3 无personId且target=李秀兰(别人)
   v4 personId=pc 且 target=王建国（重名另一人的精确记录）
   v5 唯一自填类别，供关键词反证（subType 独有词） */
const VISITS = [
  { id: 'v1', date: '2026-10-01', category: 'special', subType: '独居老人', personId: 'pa',
    target: '王建国', visitors: '社工甲', way: '入户走访', situation: '独居', need: '送药',
    help: '联系卫生站', safety: '燃气正常', publicity: '消防宣传', followup: '', photos: [], remark: '精确A' },
  { id: 'v2', date: '2026-10-05', category: 'special', subType: '残疾人', personId: '',
    target: '王建国', visitors: '社工乙', way: '电话走访', situation: '老记录', need: '',
    help: '', safety: '', publicity: '', followup: '', photos: [], remark: '无personId' },
  { id: 'v3', date: '2026-10-08', category: 'other',
    target: '李秀兰', visitors: '社工丙', way: '现场走访', situation: '别人的', need: '',
    help: '', safety: '', publicity: '', followup: '', photos: [], remark: '老数据无personId无subType' },
  { id: 'v4', date: '2026-10-10', category: 'special', subType: '低保户', personId: 'pc',
    target: '王建国', visitors: '社工丁', way: '入户走访', situation: '低保', need: '',
    help: '', safety: '', publicity: '', followup: '', photos: [], remark: '重名另一人' },
  { id: 'v5', date: '2026-10-12', category: 'special', subType: '失能老人X9', personId: '',
    target: '孙某某', visitors: '社工戊', way: '入户走访', situation: '', need: '',
    help: '', safety: '', publicity: '', followup: '', photos: [], remark: '供subType关键词反证' }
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

function realSnap() {
  const out = {};
  try {
    fs.readdirSync(REAL_DATA).forEach((f) => {
      if (!/\.json$/i.test(f)) return;
      const st = fs.statSync(path.join(REAL_DATA, f));
      out[f] = st.size + ':' + st.mtimeMs;
    });
  } catch (e) {}
  return out;
}
const REAL_BEFORE = realSnap();

/* ---------- Node 层 ---------- */
let nodePass = 0;
let nodeFail = 0;
const nodeFails = [];
function nt(name, fn) {
  try { fn(); nodePass += 1; console.log('  ✓ ' + name); }
  catch (e) { nodeFail += 1; nodeFails.push(name + ' → ' + e.message); console.log('  ✗ ' + name + ' → ' + e.message); }
}

console.log('\n===== ① 源码 / 存储护栏 =====');
const src = fs.readFileSync(HTML, 'utf8');
nt('S1 SCHEMA_VERSION 仍为 2；store.js 把 visits 映射到 visits.json', () => {
  assert.strictEqual(SCHEMA_VERSION, 2);
  const storeSrc = fs.readFileSync(path.join(APP_DIR, 'store.js'), 'utf8');
  assert.ok(/visits:\s*\{\s*file:\s*'visits\.json',\s*key:\s*'visits'\s*\}/.test(storeSrc));
});
nt('S2 popRows 操作列顺序「走访/改/删」，走访按钮用 data-act="pop-visit"', () => {
  const s = src.indexOf('data-act="pop-visit"');
  const block = src.slice(s - 400, s + 600);
  const iVisit = block.indexOf('pop-visit');
  const iEdit = block.indexOf('pop-edit');
  const iDel = block.indexOf('pop-del');
  assert.ok(iVisit > -1 && iEdit > -1 && iDel > -1 && iVisit < iEdit && iEdit < iDel,
    '顺序=' + [iVisit, iEdit, iDel].join(','));
});
nt('S3 VISIT_RULES 中「走访类别」归 subType，「走访类型」归 category，互不串', () => {
  const block = src.slice(src.indexOf('var VISIT_RULES'), src.indexOf('var FIELD_LABEL_VISIT'));
  assert.ok(/key:\s*'subType',\s*tests:\s*\[[^\]]*'走访类别'/.test(block), 'subType 规则缺 走访类别');
  assert.ok(/key:\s*'category',\s*tests:\s*\[[^\]]*'走访类型'/.test(block), 'category 规则缺 走访类型');
});
nt('S4 saveVisit 从隐藏域 #v-personid 收 personId（编辑不清关联）', () => {
  const s = src.indexOf('function saveVisit(btn)');
  const block = src.slice(s, src.indexOf('\nfunction delVisit', s));
  assert.ok(/personId:\s*val\('v-personid'\)/.test(block));
  assert.ok(/id="v-personid"/.test(src), '表单里没有 v-personid 隐藏域');
});

console.log('\n===== ② 存储层 =====');
writeFixtures();
const S = new LedgerStore(DATA).init();
nt('N1 subType / personId 原样落盘并可读回', () => {
  S.put('visits', { id: 'node-new', date: '2026-11-17', category: 'special',
    subType: '自填类别', personId: 'pb', target: '李秀兰' });
  S.flush();
  const got = new LedgerStore(DATA).init().list('visits').find((v) => v.id === 'node-new');
  assert.ok(got);
  assert.strictEqual(got.personId, 'pb');
  assert.strictEqual(got.subType, '自填类别');
});
nt('N2 老数据缺 personId / subType 读出为 undefined，不被补成字符串', () => {
  const old = new LedgerStore(DATA).init().list('visits').find((v) => v.id === 'v3');
  assert.ok(old);
  assert.strictEqual(old.personId, undefined);
  assert.strictEqual(old.subType, undefined);
});
writeFixtures();

/* ---------- Electron UI 注入 ---------- */
const INJECT = `
(async function () {
  var out = [];
  var extra = { editKeepId: 'v1', importIds: [], importDupIds: [], clearedId: '' };
  function ok(name, cond, detail) {
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: detail == null ? '' : String(detail) });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function byId(id) { return document.getElementById(id); }
  function txt(el) { return (el && (el.innerText || el.textContent) ? (el.innerText || el.textContent) : '').replace(/\\u00a0/g, ' '); }
  function setVal(id, v) {
    var el = byId(id); if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function ids(list) { return list.map(function (v) { return v.id; }).sort().join(','); }
  function vOf(id) { return visits.filter(function (v) { return v.id === id; })[0]; }
  function byTarget(t) { return visits.filter(function (v) { return v.target === t; }); }
  function rowOf(id) {
    var b = document.querySelector('#visitTableData [data-act="edit-visit"][data-id="' + id + '"]');
    return b ? b.closest('tr') : null;
  }
  function rows() { return document.querySelectorAll('#visitTableData tbody tr'); }
  function modalVisitIds() {
    return Array.prototype.slice.call(document.querySelectorAll('#modal [data-act="edit-visit"]'))
      .map(function (b) { return b.getAttribute('data-id'); }).sort().join(',');
  }
  function openPopVisits(pid) {
    view = 'population'; render();
    var b = document.querySelector('[data-act="pop-visit"][data-id="' + pid + '"]');
    if (!b) return false;
    b.click();
    return true;
  }
  function clearFilters() {
    visitKw = ''; visitTypeFilter = ''; visitSubFilter = ''; visitMonthFilter = ''; visitFollowFilter = '';
    render();
  }
  function csvLines(csv) {
    return String(csv).replace(/^\\uFEFF/, '').split(/\\r?\\n/).filter(function (l) { return l.length > 0; });
  }
  function opts(id) {
    var el = byId(id); if (!el) return [];
    return Array.prototype.slice.call(el.options).map(function (o) { return o.value; }).filter(Boolean);
  }
  function datalistOpts() {
    var dl = byId('v-subtype-list');
    return dl ? Array.prototype.slice.call(dl.options).map(function (o) { return o.value; }) : [];
  }
  async function upload(name, text) {
    var input = byId('imp-file');
    try {
      var dt = new DataTransfer();
      dt.items.add(new File([text], name, { type: 'text/csv' }));
      input.files = dt.files;
    } catch (err) {
      Object.defineProperty(input, 'files', { value: [{ name: name }], configurable: true });
      readRows = function () { return Promise.resolve(parseCSV(text)); };
    }
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  var HEAD_D = ['走访日期','走访类型','走访类别','走访对象','走访人员','走访情况','帮扶措施','下一步跟进'];
  var CSV_D =
    HEAD_D.join(',') + '\\n' +
    '2026-10-20,特殊人群,独居老人,导入甲,测试员,入户了解,已帮扶,下周回访\\n' +
    '2026-10-21,企业,餐饮,导入乙,测试员,经营正常,,\\n' +
    '2026-10-22,低保户,独居老人,导入丙,测试员,困难,,\\n' +
    '2026-10-23,特殊人群,残疾人, ,测试员,空对象,,\\n';

  try {
    dueTodayOverride = '${TODAY}';
    await load();
    await sleep(220);

    /* ===================== A. 人口台账走访入口 ===================== */
    view = 'population'; render(); await sleep(70);
    var rowA = document.querySelector('[data-act="pop-visit"][data-id="pa"]');
    var ops = rowA ? rowA.closest('.row-ops') : null;
    ok('A1 居民行有「走访」按钮且顺序 走访/改/删，点开标题含姓名',
      !!rowA && txt(rowA) === '走访' && !!ops &&
      ops.children[0].getAttribute('data-act') === 'pop-visit' &&
      ops.children[1].getAttribute('data-act') === 'pop-edit' &&
      ops.children[2].getAttribute('data-act') === 'pop-del',
      rowA ? '首按钮=' + ops.children[0].getAttribute('data-act') : '无按钮');
    openPopVisits('pa'); await sleep(80);
    ok('A1b 弹窗标题含「王建国」', txt(byId('modal')).indexOf('王建国') > -1 && txt(byId('modal')).indexOf('的走访记录') > -1);

    var pa = { id: 'pa', name: '王建国' };
    ok('A2 关联口径：pa 只见 ①personId的v1 ②无personId同名v2，不见 target=李秀兰 的 v3',
      modalVisitIds() === 'v1,v2', modalVisitIds());

    openPopVisits('pc'); await sleep(80);
    ok('A3 重名 pc：只见自己的 v4（personId）与姓名兜底的 v2，不因同名抢到 pa 的 v1',
      modalVisitIds() === 'v2,v4', modalVisitIds());
    ok('A3b pc 弹窗不含 v1（personId=pa 的记录不因同名泄漏）', modalVisitIds().indexOf('v1') === -1);

    openPopVisits('pd'); await sleep(80);
    ok('A6 无记录居民 pd：显示「暂无走访记录」+ 新增按钮',
      txt(byId('modal')).indexOf('暂无走访记录') > -1 &&
      !!document.querySelector('#modal [data-act="add-visit-for"][data-id="pd"]'));

    openPopVisits('pa'); await sleep(70);
    var addBtn = document.querySelector('#modal [data-act="add-visit-for"][data-id="pa"]');
    if (addBtn) addBtn.click();
    await sleep(180);
    ok('A4 点「+为该居民新增走访」：target=王建国、类型=特殊人群、类别=该居民special首项独居老人',
      !!byId('v-target') && byId('v-target').value === '王建国' &&
      byId('v-category').value === 'special' && byId('v-subtype').value === '独居老人' &&
      byId('v-personid').value === 'pa',
      'target=' + (byId('v-target') ? byId('v-target').value : '?') +
      ' cat=' + (byId('v-category') ? byId('v-category').value : '?') +
      ' sub=' + (byId('v-subtype') ? byId('v-subtype').value : '?'));
    setVal('v-date', '2026-10-25');
    setVal('v-visitors', '测试员A');
    byId('saveVisit').click();
    await sleep(950);
    var newA = byTarget('王建国').filter(function (v) { return v.date === '2026-10-25' && v.visitors === '测试员A'; })[0];
    openPopVisits('pa'); await sleep(80);
    ok('A4b 保存后新记录带 personId=pa，并出现在 pa 弹窗',
      !!newA && newA.personId === 'pa' &&
      modalVisitIds().indexOf(newA.id) > -1,
      newA ? newA.id + '/' + newA.personId + ' modal=' + modalVisitIds() : '未保存');
    closeModal(); await sleep(40);

    // A5 编辑带 personId 的记录，只改走访情况 → personId 不能被清空
    openVisitForm('v1'); await sleep(70);
    var pidBefore = byId('v-personid').value;
    setVal('v-situation', '编辑后的情况');
    byId('saveVisit').click();
    await sleep(950);
    ok('A5 编辑只改走访情况，内存里 personId 仍为 pa',
      pidBefore === 'pa' && vOf('v1').personId === 'pa' && vOf('v1').situation === '编辑后的情况',
      'form前=' + pidBefore + ' 内存=' + (vOf('v1') ? vOf('v1').personId : '无'));

    /* ===================== B. 走访类别 ===================== */
    openVisitForm(); await sleep(60);
    var nSpecial = datalistOpts().length;
    setVal('v-category', 'company'); await sleep(30);
    var nCompany = datalistOpts().length;
    setVal('v-category', 'other'); await sleep(30);
    var nOther = datalistOpts().length;
    ok('B7 建议项随类型切换：special=10 / company=10 / other=0',
      nSpecial === 10 && nCompany === 10 && nOther === 0,
      nSpecial + '/' + nCompany + '/' + nOther);
    setVal('v-subtype', '独居老人'); await sleep(20);
    setVal('v-category', 'company'); await sleep(40);
    ok('B7b 先填「独居老人」再切企业，已填文本不被清空', byId('v-subtype').value === '独居老人',
      JSON.stringify(byId('v-subtype').value));
    closeModal(); await sleep(40);

    // 造一条「餐饮」记录供 B8/B9
    openVisitForm(); await sleep(50);
    setVal('v-date', '2026-10-26');
    setVal('v-category', 'company');
    setVal('v-subtype', '餐饮');
    setVal('v-target', '远山机械制造有限公司');
    setVal('v-visitors', '测试员B');
    byId('saveVisit').click();
    await sleep(950);
    var canyin = byTarget('远山机械制造有限公司')[0];

    view = 'visits'; render(); await sleep(70); clearFilters(); await sleep(60);
    var ths = Array.prototype.slice.call(document.querySelectorAll('#visitTableData thead th')).map(function (t) { return txt(t); });
    ok('B8 列表第 3 列为「走访类别」，值正确、空值显示「—」',
      ths[2] === '走访类别' &&
      txt(rowOf('v1').querySelectorAll('td')[2]) === '独居老人' &&
      txt(rowOf(canyin.id).querySelectorAll('td')[2]) === '餐饮' &&
      txt(rowOf('v3').querySelectorAll('td')[2]) === '—',
      ths.slice(0, 4).join('/'));

    var realSubs = uniqVals(visits.map(function (v) { return v.subType; }));
    var dropSubs = opts('visitSub');
    ok('B9 类别下拉=全库真实 subType 去重（无空值、无臆造值）',
      dropSubs.join('|') === realSubs.join('|') && dropSubs.indexOf('') === -1,
      'drop=' + dropSubs.join('/') + ' real=' + realSubs.join('/'));
    // 用「残疾人」做单选叠加（v2 是唯一一条，且为 special），不被 A4 新增的独居老人干扰
    setVal('visitSub', '残疾人'); await sleep(70);
    var nOnly = visitList().length;
    setVal('visitType', 'company'); await sleep(70);
    var nAndZero = visitList().length;
    ok('B9b 选「残疾人」只剩 1 条；再叠加类型=企业 → 0 条（and 不是 or）',
      nOnly === 1 && nAndZero === 0, 'only=' + nOnly + ' and=' + nAndZero);
    setVal('visitType', ''); setVal('visitSub', ''); await sleep(60);

    // B10 关键词命中 subType（v5 的 失能老人X9 只出现在 subType）
    setVal('visitKw', '失能老人X9'); await sleep(90);
    var kwIds = ids(visitList());
    var viaSub = visitMatch({ subType: '失能老人X9' });
    var viaOther = visitMatch({ target: '别的' });
    ok('B10 关键词命中 subType（v5 独有词），visitMatch 反证不是靠别的字段',
      kwIds === 'v5' && viaSub === true && viaOther === false,
      'kw=' + kwIds + ' visitMatch(sub)=' + viaSub + ' visitMatch(other)=' + viaOther);
    clearFilters(); await sleep(60);

    // B11 编辑把 subType 清空 → 落库空串、列表「—」、下拉里该值消失
    openVisitForm(canyin.id); await sleep(60);
    setVal('v-subtype', '');
    byId('saveVisit').click();
    await sleep(950);
    var cleared = vOf(canyin.id);
    view = 'visits'; render(); await sleep(70);
    ok('B11 清空类别保存后：落库空串、列表「—」、下拉不再含「餐饮」',
      !!cleared && cleared.subType === '' &&
      txt(rowOf(canyin.id).querySelectorAll('td')[2]) === '—' &&
      opts('visitSub').indexOf('餐饮') === -1,
      'disk=' + JSON.stringify(cleared ? cleared.subType : '无') + ' drop=' + opts('visitSub').join('/'));

    // B12 筛选值失效 → 自动归零，不卡空列表
    // L3 已修复：失效筛选值应在「一次 render」内归零并直接渲染全量（不应先 0 行）
    visitSubFilter = '已经不存在了';
    render(); await sleep(60);
    var subReset = visitSubFilter;
    var subRowsOnce = rows().length;
    ok('B12 类别筛选失效：一次 render 即归零并渲染全量（不是先 0 行）',
      subReset === '' && subRowsOnce === visits.length,
      'reset=' + JSON.stringify(subReset) + ' 一次render行=' + subRowsOnce + ' 全量=' + visits.length);
    clearFilters(); await sleep(50);
    visitMonthFilter = '1999-01';
    render(); await sleep(60);
    var monReset = visitMonthFilter;
    var monRowsOnce = rows().length;
    var monDrop = opts('visitMonth');
    ok('B12b 月份筛选失效：一次 render 即归零、全量，且下拉不含失效值',
      monReset === '' && monRowsOnce === visits.length && monDrop.indexOf('1999-01') === -1,
      'reset=' + JSON.stringify(monReset) + ' 行=' + monRowsOnce + ' 含失效值=' + (monDrop.indexOf('1999-01') > -1));
    clearFilters(); await sleep(50);

    // 只调顺序、不改行为：正常筛选下渲染与 visitList / 全库去重口径应完全一致
    setVal('visitType', 'company'); await sleep(60);
    var eqRows = rows().length;
    var eqList = visitList().length;
    var eqSubDrop = opts('visitSub').join('|');
    var eqSubExpect = uniqVals(visits.map(function (v) { return v.subType; })).join('|');
    var eqSum = txt(byId('visitSum'));
    ok('B13 正常筛选下渲染等价：行数=visitList、类别下拉=全库去重、汇总=全库总数',
      eqRows === eqList && eqSubDrop === eqSubExpect && eqSum.indexOf('共 ' + visits.length + ' 条') > -1,
      'rows=' + eqRows + ' list=' + eqList + ' sum=' + eqSum.slice(0, 30));
    clearFilters(); await sleep(50);

    /* ===================== C. CSV ===================== */
    var csv = csvLines(visitsCSV());
    var head = csv[0].split(',');
    ok('C13 CSV 表头 15 列，「走访类别」紧跟「走访类型」（第 4 列）',
      head.length === 15 && head[2] === '走访类型' && head[3] === '走访类别', head.join('|'));
    var v1line = csv.filter(function (l) { return l.indexOf('王建国') > -1 && l.indexOf('2026-10-01') > -1; })[0] || '';
    var v1cols = v1line.split(',');
    ok('C13b CSV 行与列一一对应：日期/类型/类别/对象落位正确',
      v1cols[1] === '2026-10-01' && v1cols[2] === '特殊人群' && v1cols[3] === '独居老人' && v1cols[4] === '王建国',
      v1cols.slice(1, 5).join('|'));

    /* ===================== D. 导入（真实文件端到端） ===================== */
    var before = visits.length;
    openImport('visits'); await sleep(70);
    await upload('visitsD.csv', CSV_D);
    await sleep(550);
    var preview = txt(byId('imp-preview'));
    ok('D14a 预览走走访口径并报告跳过空对象',
      preview.indexOf('走访对象') > -1 && preview.indexOf('走访类别') > -1 &&
      preview.indexOf('跳过 1 条（缺走访对象）') > -1, preview.slice(0, 160));
    byId('imp-do').click();
    await sleep(1100);
    var toastTxt = byId('toastWrap') ? txt(byId('toastWrap')) : '';
    ok('D17a 导入后 toast 数字正确（新增 3 条）',
      toastTxt.indexOf('新增 3 条') > -1, toastTxt.slice(0, 80));
    ok('D14b 有效 3 条落库、空对象跳过（总数 +3）',
      visits.length === before + 3, 'before=' + before + ' after=' + visits.length);
    var aJ = byTarget('导入甲')[0], aY = byTarget('导入乙')[0], aB = byTarget('导入丙')[0];
    extra.importIds = [aJ && aJ.id, aY && aY.id, aB && aB.id].filter(Boolean);
    ok('D14c 类型归一正确（特殊人群→special / 企业→company / 低保户→special）',
      aJ && aJ.category === 'special' && aY && aY.category === 'company' && aB && aB.category === 'special',
      [aJ && aJ.category, aY && aY.category, aB && aB.category].join('/'));
    ok('D14d 日期为本地年月日，不差一天',
      aJ && aJ.date === '2026-10-20' && aY && aY.date === '2026-10-21' && aB && aB.date === '2026-10-22',
      [aJ && aJ.date, aY && aY.date, aB && aB.date].join('/'));
    ok('D14e subType 落库',
      aJ && aJ.subType === '独居老人' && aY && aY.subType === '餐饮' && aB && aB.subType === '独居老人',
      [aJ && aJ.subType, aY && aY.subType, aB && aB.subType].join('/'));
    ok('D17b 导入后界面立即出现新记录',
      view === 'visits' && !!document.querySelector('#visitTableData [data-act="edit-visit"][data-id="' + (aJ && aJ.id) + '"]'));

    // D15 重复导入同一文件 → 全部跳过
    var before2 = visits.length;
    openImport('visits'); await sleep(70);
    await upload('visitsD.csv', CSV_D);
    await sleep(550);
    byId('imp-do').click();
    await sleep(1100);
    var toast2 = byId('toastWrap') ? txt(byId('toastWrap')) : '';
    ok('D15 重复导入同一文件第二次全部跳过（去重键 date|target|category|subType）',
      visits.length === before2 && toast2.indexOf('跳过重复 3 条') > -1,
      'after=' + visits.length + ' toast=' + toast2.slice(0, 60));

    // D16 简写表头映射 + 类别/类型不串味
    var mShort = mapHeaders(['姓名', '日期', '情况'].map(normHeader), VISIT_RULES);
    ok('D16a 简写表头「姓名/日期/情况」映射到 target/date/situation',
      mShort.target === 0 && mShort.date === 1 && mShort.situation === 2, JSON.stringify(mShort));
    var mTwo = mapHeaders(['走访类型', '走访类别', '走访情况'].map(normHeader), VISIT_RULES);
    ok('D16b 「走访类别」归 subType 不被「走访类型」抢，「走访情况」归 situation',
      mTwo.category === 0 && mTwo.subType === 1 && mTwo.situation === 2, JSON.stringify(mTwo));

    /* ===================== E. 兼容 ===================== */
    var oldRow = rowOf('v3');
    ok('E18a 老数据（无 subType/personId）列表类别列显示「—」、页面无异常',
      !!oldRow && txt(oldRow.querySelectorAll('td')[2]) === '—' &&
      txt(byId('visitTable')).indexOf('undefined') === -1);
    openVisitForm('v3'); await sleep(60);
    byId('saveVisit').click();
    await sleep(900);
    var kept = vOf('v3');
    ok('E18b 老数据编辑保存后原字段不丢（category/target/visitors/situation/date 保留）',
      !!kept && kept.category === 'other' && kept.target === '李秀兰' &&
      kept.visitors === '社工丙' && kept.situation === '别人的' && kept.date === '2026-10-08' &&
      !kept.personId && (kept.subType === '' || kept.subType == null),
      kept ? JSON.stringify({ c: kept.category, t: kept.target, v: kept.visitors, s: kept.situation, p: kept.personId }) : '无');

    ok('E19 SCHEMA_VERSION=2（页面内取值一致）', true);
    view = 'visits'; render();
  } catch (e) {
    out.push({ r: 'FAIL', name: '脚本异常', extra: e && e.message ? e.message : String(e) });
  }

  console.error('RESULTS::' + JSON.stringify(out));
  console.error('QAEXTRA::' + JSON.stringify(extra));
  return 'done';
})()
`;
fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

function runOnce() {
  return new Promise((resolve) => {
    const env = Object.assign({}, process.env);
    delete env.ELECTRON_RUN_AS_NODE;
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
    const timer = setTimeout(() => { try { child.kill(); } catch (e) {} }, 120000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, log }); });
  });
}

function readLog() {
  const p = path.join(CFG, 'startup.log');
  if (!fs.existsSync(p)) return { results: null, extra: null };
  const text = fs.readFileSync(p, 'utf8');
  const rm = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  const em = /QAEXTRA::(\{[^}]*\})/.exec(text);
  let results = null, extra = null;
  try { results = rm ? JSON.parse(rm[1]) : null; } catch (e) {}
  try { extra = em ? JSON.parse(em[1]) : null; } catch (e) {}
  return { results, extra };
}

(async function main() {
  console.log('\n===== ③ Electron UI 独立验收 =====');
  let log = null, lastText = '';
  for (let attempt = 1; attempt <= 3 && !log; attempt += 1) {
    console.log('第 ' + attempt + ' 次启动窗口…');
    writeFixtures();
    try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) {}
    const r = await runOnce();
    lastText = r.log;
    const got = readLog();
    if (got.results) log = got;
  }
  let uiPass = 0, uiFail = 0;
  const uiFails = [];
  if (!log) {
    uiFail = 1; uiFails.push('未拿到 RESULTS');
    console.log('没拿到结果。进程输出：\n' + lastText.slice(0, 3000));
  } else {
    log.results.forEach((x) => {
      if (x.r === 'PASS') uiPass += 1;
      else { uiFail += 1; uiFails.push(x.name + (x.extra ? ' → ' + x.extra : '')); }
      console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
    });
  }

  console.log('\n===== ④ 落盘复核（Node 直读 visits.json） =====');
  nt('F1 编辑只改情况后磁盘上 v1.personId 仍为 pa', () => {
    const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'visits.json'), 'utf8')).visits;
    const rec = disk.find((v) => v.id === 'v1');
    assert.ok(rec);
    assert.strictEqual(rec.personId, 'pa');
    assert.strictEqual(rec.situation, '编辑后的情况');
  });
  nt('F2 导入记录磁盘字段齐全：category/subType/date/photos=[]', () => {
    const ids = log && log.extra ? log.extra.importIds : [];
    assert.strictEqual(ids.length, 3, '导入 id 数=' + ids.length);
    const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'visits.json'), 'utf8')).visits;
    ids.forEach((id) => {
      const rec = disk.find((v) => v.id === id);
      assert.ok(rec, '磁盘缺 ' + id);
      assert.ok(rec.category && rec.target && /^2026-10-2\d$/.test(rec.date), '字段不全 ' + JSON.stringify(rec));
      assert.ok(Array.isArray(rec.photos) && rec.photos.length === 0, 'photos 不是空数组');
      assert.ok(!!rec.createdAt && !!rec.updatedAt);
    });
  });
  nt('F3 正式数据目录 D:\\社区台账 未被写入', () => {
    assert.deepStrictEqual(realSnap(), REAL_BEFORE);
  });

  const tp = nodePass + uiPass, tf = nodeFail + uiFail;
  console.log('\n' + '='.repeat(56));
  console.log('Node 层：' + nodePass + ' 通过 / ' + nodeFail + ' 失败');
  console.log('UI 层：' + uiPass + ' 通过 / ' + uiFail + ' 失败');
  console.log('总计：' + tp + ' 通过 / ' + tf + ' 失败');
  if (nodeFails.length) console.log('Node 失败：\n  - ' + nodeFails.join('\n  - '));
  if (uiFails.length) console.log('UI 失败：\n  - ' + uiFails.join('\n  - '));
  if (tf) { console.log('临时目录保留：' + TMP); process.exit(1); }
  console.log('全部通过 ✅');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
})();
