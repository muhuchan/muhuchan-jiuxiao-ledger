/**
 * 「人口台账新增户籍地址字段」独立验收脚本（启动真实 Electron 窗口，做完自动退出）
 *
 * 用法：node test/hukou.test.js
 * 全程在系统临时目录里跑，数据目录用 LEDGER_USER_DATA 指向临时 CFG，
 * 绝不触碰 D:\社区台账 的真实数据。
 *
 * 覆盖：编辑/新增表单、落盘与重开、列表表头相邻与老数据兜底、搜索命中、
 *       Excel/CSV 导出列序与值、导入映射不误吃其他地址列、popAddr 语义未变、
 *       关于软件说明。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-hukou-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

/* ---------- 夹具 ---------- */
// p1：有户籍地址；p2：老数据（故意没有 hukouAddr 字段）；p3：另一户籍地址
const PEOPLE = [
  { id: 'p1', grid: '一格', community: '丹鹤小区', building: '3栋', room: '502',
    hukouAddr: '重庆市渝中区XX街道XX号', name: '张三', gender: '男', ethnicity: '汉族',
    idCard: '', phone: '13900000001', ownership: '业主', special: [], remark: '有户籍', createdAt: '2026-01-01T00:00' },
  { id: 'p2', grid: '二格', community: '丹鹤小区', building: '5栋', room: '801',
    name: '李四', gender: '女', ethnicity: '汉族',
    idCard: '', phone: '13900000002', ownership: '租户', special: [], remark: '老数据无户籍', createdAt: '2026-01-02T00:00' },
  { id: 'p3', grid: '一格', community: '花园小区', building: '1栋', room: '101',
    hukouAddr: '四川省成都市武侯区某路88号', name: '王五', gender: '男', ethnicity: '汉族',
    idCard: '', phone: '13900000003', ownership: '业主', special: [], remark: '', createdAt: '2026-01-03T00:00' }
];

function writeFixtures() {
  fs.writeFileSync(path.join(DATA, 'data.json'),
    JSON.stringify({ version: 2, createdAt: '2026-01-01T08:00', places: [], records: [] }, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: PEOPLE }, null, 2), 'utf8');
  fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
  fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
  fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');
}
writeFixtures();

/* ---------- 注入到页面里跑的断言 ---------- */
const INJECT = `
(async function () {
  var out = [];
  function ok(name, cond, extra) {
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: extra == null ? '' : String(extra) });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function txt(el) { return (el && el.innerText ? el.innerText : '').replace(/\\u00a0/g, ' '); }
  function personOf(id) {
    for (var i = 0; i < people.length; i++) if (people[i].id === id) return people[i];
    return null;
  }
  function rowOf(name) {
    var trs = document.querySelectorAll('#popTable tbody tr');
    for (var i = 0; i < trs.length; i++) {
      if (txt(trs[i]).indexOf(name) > -1) return trs[i];
    }
    return null;
  }
  function setVal(id, v) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  try {
    await load();
    await sleep(200);

    /* ========== A. 编辑 / 新增表单 ========== */
    view = 'population'; popKw = ''; popFilter = { grid: '', community: '', building: '' }; popSpecialOnly = ''; render();
    await sleep(80);

    openPersonForm();
    await sleep(60);
    var fNew = document.getElementById('p-hukou');
    ok('A1 新增表单存在 #p-hukou 输入框', !!fNew);
    ok('A2 新增表单 #p-hukou 初始为空', !!fNew && fNew.value === '', fNew ? fNew.value : '无');
    ok('A3 新增表单 label 文案为「户籍地址」',
       (function () {
         var lab = document.querySelector('label[for="p-hukou"]') ||
                   (fNew && fNew.parentNode && fNew.parentNode.querySelector('label'));
         return !!(lab && txt(lab).indexOf('户籍地址') > -1);
       })());
    closeModal(); await sleep(40);

    openPersonForm('p1');
    await sleep(60);
    var fEdit = document.getElementById('p-hukou');
    ok('A4 编辑已有户籍的人，#p-hukou 回填正确',
       !!fEdit && fEdit.value === '重庆市渝中区XX街道XX号', fEdit ? fEdit.value : '无');
    closeModal(); await sleep(40);

    openPersonForm('p2');
    await sleep(60);
    var fOld = document.getElementById('p-hukou');
    ok('A5 编辑无 hukouAddr 的老数据，#p-hukou 显示空且不报错',
       !!fOld && fOld.value === '', fOld ? fOld.value : '无');
    closeModal(); await sleep(40);

    openPersonForm('p1');
    await sleep(40);
    ok('A6 户籍地址是自由文本输入（无 maxlength 限制）',
       (function () { var e = document.getElementById('p-hukou'); return !!e && (!e.maxLength || e.maxLength < 0); })());
    closeModal(); await sleep(40);

    /* ========== B. 保存落盘与重开 ========== */
    openPersonForm('p1');
    await sleep(40);
    setVal('p-hukou', '重庆市渝中区测试新地址100号');
    document.getElementById('pSave').click();
    await sleep(700);
    ok('B1 编辑保存后 people 内存对象 hukouAddr 已更新',
       !!personOf('p1') && personOf('p1').hukouAddr === '重庆市渝中区测试新地址100号',
       personOf('p1') ? personOf('p1').hukouAddr : '无');
    var persisted = await getAll('people');
    var pDisk = persisted.filter(function (p) { return p.id === 'p1'; })[0];
    ok('B2 getAll(\\'people\\') 落盘值正确', !!pDisk && pDisk.hukouAddr === '重庆市渝中区测试新地址100号',
       pDisk ? pDisk.hukouAddr : '无');
    openPersonForm('p1');
    await sleep(60);
    ok('B3 重开编辑弹窗仍能看到刚保存的户籍地址',
       (function () { var e = document.getElementById('p-hukou'); return !!e && e.value === '重庆市渝中区测试新地址100号'; })());
    closeModal(); await sleep(40);

    // 新增一条带户籍地址的居民
    openPersonForm();
    await sleep(40);
    setVal('p-name', '赵六');
    setVal('p-hukou', '江苏省南京市鼓楼区测试路9号');
    document.getElementById('pSave').click();
    await sleep(700);
    var afterAdd = await getAll('people');
    var zhao = afterAdd.filter(function (p) { return p.name === '赵六'; })[0];
    ok('B4 新增居民时户籍地址随保存落盘', !!zhao && zhao.hukouAddr === '江苏省南京市鼓楼区测试路9号',
       zhao ? zhao.hukouAddr : '未找到赵六');
    ok('B5 新增后人数 +1（4 人），结构未被破坏', afterAdd.length === 4, 'n=' + afterAdd.length);

    /* ========== C. 列表表头 / 行 ========== */
    view = 'population'; popKw = ''; render();
    await sleep(100);
    var ths = Array.prototype.slice.call(document.querySelectorAll('#popTable thead th'));
    var thTexts = ths.map(function (t) { return txt(t).replace(/\\s/g, ''); });
    var iHouse = thTexts.indexOf('住址');
    var iHukou = thTexts.indexOf('户籍地址');
    ok('C1 表头含「户籍地址」列', iHukou > -1, 'idx=' + iHukou);
    ok('C2 「户籍地址」紧跟在「住址」后面（两列相邻）', iHouse > -1 && iHukou === iHouse + 1,
       '住址@' + iHouse + ' 户籍@' + iHukou);
    ok('C3 表头共 15 列（勾选 + 14 字段），未多列少列', ths.length === 15, 'n=' + ths.length);
    var r1 = rowOf('张三');
    var td1 = r1 ? r1.querySelectorAll('td') : [];
    ok('C4 数据行也是 15 列，与表头对齐', td1.length === 15, 'n=' + td1.length);
    ok('C5 有户籍地址的人，列表第 9 列（户籍地址）显示正确值',
       td1.length === 15 && txt(td1[8]).indexOf('重庆市渝中区测试新地址100号') > -1,
       td1[8] ? txt(td1[8]) : '无');
    var r2 = rowOf('李四');
    var td2 = r2 ? r2.querySelectorAll('td') : [];
    ok('C6 无 hukouAddr 的老数据，户籍地址列显示「—」',
       td2.length === 15 && txt(td2[8]).replace(/\\s/g, '') === '—', td2[8] ? txt(td2[8]) : '无');
    ok('C7 老数据「住址」列仍显示 popAddr 拼出的值，未受户籍地址影响',
       td2.length === 15 && txt(td2[7]).indexOf('丹鹤小区') > -1 && txt(td2[7]).indexOf('801') > -1,
       td2[7] ? txt(td2[7]) : '无');
    var r3 = rowOf('王五');
    var td3 = r3 ? r3.querySelectorAll('td') : [];
    ok('C8 另一人的户籍地址值与本人一致，不串行',
       td3.length === 15 && txt(td3[8]).indexOf('四川省成都市武侯区某路88号') > -1,
       td3[8] ? txt(td3[8]) : '无');

    /* ========== D. 搜索命中户籍地址 ========== */
    ok('D1 搜索框 placeholder 含「户籍地址」',
       (function () { var e = document.getElementById('popKw'); return !!e && e.placeholder.indexOf('户籍地址') > -1; })());
    popKw = '渝中区'; // "渝中区"只可能出现在户籍地址里，其他字段都不含，能严格证明是户籍字段命中
    ok('D2 popMatch 能按户籍地址片段命中（渝中区）',
       popMatch(personOf('p1')) === true && popMatch(personOf('p3')) === false,
       'p1=' + popMatch(personOf('p1')) + ' p3=' + popMatch(personOf('p3')));
    popKw = '';
    var kwInput = document.getElementById('popKw');
    setVal('popKw', '武侯区');
    await sleep(120);
    var rowsAfter = document.querySelectorAll('#popTable tbody tr');
    ok('D3 输入户籍片段「武侯区」筛出对应人（王五），行数收敛',
       rowsAfter.length === 1 && txt(rowsAfter[0]).indexOf('王五') > -1, 'rows=' + rowsAfter.length);
    setVal('popKw', '完全不存在的户籍地xyz');
    await sleep(120);
    ok('D4 输入不存在的户籍片段筛不出人（空态）',
       txt(document.getElementById('popTable')).indexOf('没有匹配的居民') > -1);
    setVal('popKw', '');
    await sleep(100);

    /* ========== E. Excel / CSV 导出列序与值 ========== */
    var captured = null;
    var origAoa = XLSX.utils.aoa_to_sheet;
    var origSave = saveB64;
    XLSX.utils.aoa_to_sheet = function (aoa) { captured = aoa; return origAoa.apply(this, arguments); };
    saveB64 = function () { return Promise.resolve({ canceled: true }); };
    try { exportPeople(); } catch (e) { captured = null; }
    XLSX.utils.aoa_to_sheet = origAoa;
    saveB64 = origSave;
    await sleep(60);
    ok('E1 exportPeople 走 aoa_to_sheet 生成数据，捕获成功', !!captured && captured.length >= 2,
       captured ? 'rows=' + captured.length : '无');
    var head = captured ? captured[0] : [];
    ok('E2 导出列名「户籍地址」在末尾（最后一列）',
       head.length > 0 && head[head.length - 1] === '户籍地址',
       head.length ? head[head.length - 1] : '无');
    ok('E3 导出列序：备注在倒数第二、户籍在最后（刻意区别于列表顺序）',
       head.length >= 2 && head[head.length - 2] === '备注' && head[head.length - 1] === '户籍地址',
       head.slice(-2).join('/'));
    ok('E4 导出共 14 列，与列表顺序不同（列表在住址后、导出在末尾）', head.length === 14, 'n=' + head.length);
    var expRow1 = captured ? captured.filter(function (r) { return r[5] === '张三'; })[0] : null;
    ok('E5 导出数据行末列值 = 户籍地址实际值',
       !!expRow1 && expRow1[expRow1.length - 1] === '重庆市渝中区测试新地址100号',
       expRow1 ? expRow1[expRow1.length - 1] : '无');
    var expRow2 = captured ? captured.filter(function (r) { return r[5] === '李四'; })[0] : null;
    ok('E6 老数据导出户籍地址列为空串（不是 —、不报错）',
       !!expRow2 && expRow2[expRow2.length - 1] === '',
       expRow2 ? JSON.stringify(expRow2[expRow2.length - 1]) : '无');

    /* ========== F. 导入映射 ========== */
    ok('F1 PEOPLE_RULES 能把「户籍地址」列映射到 hukouAddr',
       mapHeaders(['姓名', '户籍地址'], PEOPLE_RULES).hukouAddr === 1);
    ok('F2 户籍地址别名（户籍所在地/户口地址/户籍）均可映射',
       ['户籍所在地', '户口地址', '户籍'].every(function (h) {
         return mapHeaders([h], PEOPLE_RULES).hukouAddr === 0;
       }));
    ok('F3 不含「户籍」的普通地址词不误映射为 hukouAddr',
       (function () {
         var m = mapHeaders(['实际住址', '现住址', '详细地址'], PEOPLE_RULES);
         return m.hukouAddr === undefined;
       })());
    ok('F4 现有地址列（小区/楼栋/房号）映射不被户籍规则抢走',
       (function () {
         var m = mapHeaders(['所属小区', '楼栋', '房号', '户籍地址'], PEOPLE_RULES);
         return m.community === 0 && m.building === 1 && m.room === 2 && m.hukouAddr === 3;
       })());
    ok('F5 FIELD_LABEL_PERSON / labelOf 里户籍地址列名为「户籍地址」',
       FIELD_LABEL_PERSON.hukouAddr === '户籍地址' && labelOf('hukouAddr', 'people') === '户籍地址');

    /* ========== G. 老数据兜底（删字段后各页面不报错） ========== */
    var backup = personOf('p1').hukouAddr;
    delete personOf('p1').hukouAddr;
    var gErr = '';
    try {
      view = 'population'; render();
      view = 'about'; render();
      view = 'population'; render();
      var f = people.filter(popMatch);
      if (!f.length) gErr = 'filter 结果为空';
    } catch (e) { gErr = e && e.message ? e.message : String(e); }
    ok('G1 删除 hukouAddr 字段后人口/关于页渲染不抛异常', gErr === '', gErr || '正常');
    var r1again = rowOf('张三');
    var td1again = r1again ? r1again.querySelectorAll('td') : [];
    ok('G2 删除字段后户籍地址列显示「—」而非 undefined',
       td1again.length === 15 && txt(td1again[8]).replace(/\\s/g, '') === '—',
       td1again[8] ? txt(td1again[8]) : '无');
    personOf('p1').hukouAddr = backup;

    /* ========== H. popAddr 既有语义未变 ========== */
    ok('H1 popAddr 仍是 小区+楼栋+房号 用空格拼接',
       popAddr({ community: '丹鹤小区', building: '3栋', room: '502' }) === '丹鹤小区 3栋 502',
       popAddr({ community: '丹鹤小区', building: '3栋', room: '502' }));
    ok('H2 popAddr 缺字段时空返回「—」', popAddr({}) === '—', popAddr({}));
    ok('H3 popAddr 与 hukouAddr 无关（有户籍也不改变住址）',
       popAddr({ community: 'A', building: 'B', room: 'C', hukouAddr: '重庆某路' }) === 'A B C');

    /* ========== I. 关于软件说明 ========== */
    view = 'about'; render();
    await sleep(60);
    var aboutText = txt(document.getElementById('view'));
    ok('I1 关于软件页人口台账说明含「户籍地址」', aboutText.indexOf('户籍地址') > -1);
    ok('I2 关于页「人口台账」模块说明段落含户籍地址',
       (function () { var v = viewAbout(); return v.indexOf('人口台账') > -1 && v.indexOf('户籍地址') > -1; })());

    view = 'population'; render();
  } catch (e) {
    out.push({ r: 'FAIL', name: '脚本异常', extra: e && e.message ? e.message : String(e) });
  }

  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;

fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

/* ---------- 启动 Electron ---------- */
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
  console.log('\n===== 户籍地址字段验收断言 =====');
  let pass = 0, fail = 0;
  if (!results) {
    console.log('没有拿到结果，进程输出：');
    console.log(lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-4000));
    process.exit(1);
  }
  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1; else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });
  console.log('\n' + '='.repeat(52));
  console.log('结果：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) {
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
})();
