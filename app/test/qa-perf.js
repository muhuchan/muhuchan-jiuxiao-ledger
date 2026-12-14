/**
 * QA 独立验收 —— 性能（800 家场所 + 2400 条巡查记录）
 *
 * 测三处：
 *   1. 进入「场所台账」的渲染耗时（构建 HTML + innerHTML + 强制布局）
 *   2. 搜索框每敲一个字符后的刷新耗时（连敲 5 个字符，逐个计时）
 *   3. 汇总条统计的耗时（placeSumHtml 单独计时）
 * 另外给一条「到期筛选」的耗时，因为 matchDue 会为每家重新扫一遍全部记录。
 * 单次超过 300ms 视为卡顿。
 *
 * 用法：node test/qa-perf.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-perf-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

const N_PLACES = 800;
const PER_PLACE = 3; // 2400 条记录

const CYCLES = [3, 3, 1, 2, 6, 0];
const places = [];
const records = [];
for (let i = 0; i < N_PLACES; i += 1) {
  const id = 'p' + i;
  places.push({
    id,
    name: '测试场所' + i + '号店',
    address: '测试路 ' + i + ' 号',
    licenseName: '执照名' + i,
    licenseAddress: '注册地' + i,
    legalPerson: '法人' + i,
    phone: '1380000' + String(1000 + i).slice(-4),
    type: '小餐饮',
    cycle: CYCLES[i % CYCLES.length],
    createdAt: '2024-01-01T00:00',
    remark: '备注' + i,
    photos: []
  });
  for (let k = 0; k < PER_PLACE; k += 1) {
    // 每家的最后一次巡查日期从 2026-05-20 往前推 (i*3) 天，状态分布均匀
    const d = new Date(2026, 4, 20);
    d.setDate(d.getDate() - (i * 3) % 400 - k);
    const p2 = (n) => String(n).padStart(2, '0');
    const t = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T09:00';
    records.push({ id: id + '-r' + k, placeId: id, placeName: places[i].name, time: t, inspector: '巡查员', content: '消防设施完好', photos: [] });
  }
}

fs.writeFileSync(path.join(DATA, 'data.json'), JSON.stringify({
  version: 2, createdAt: '2024-01-01T00:00:00.000Z', places, records
}), 'utf8');
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({}), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

const INJECT = `
(async function () {
  var out = [];
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function ms(n) { return Math.round(n * 10) / 10; }
  function time(fn) { var t0 = performance.now(); var r = fn(); document.body.offsetHeight; return { ms: ms(performance.now() - t0), val: r }; }
  try {
    await sleep(400);
    dueTodayOverride = '2026-05-20';
    keyword = '';
    dueFilter = '';
    placeSel = {};
    view = 'ledger';

    var nav = performance.getEntriesByType('navigation')[0] || {};
    out.push({ k: '数据规模', v: places.length + ' 家场所 / ' + records.length + ' 条记录' });
    out.push({ k: '整页启动（navigationStart → loadEventEnd）', v: ms(nav.loadEventEnd || 0) + ' ms' });

    // 1. 首屏：进入台账视图
    var first = time(function () { render(); return document.querySelectorAll('#ledgerTable tbody tr').length; });
    out.push({ k: '首屏渲染（构建 HTML + innerHTML + 强制布局）', v: first.ms + ' ms', rows: first.val });
    await sleep(50);

    // 1b. 首屏耗时拆解：字符串构建 / innerHTML 解析 / 浏览器布局 各占多少
    var onlyHtml = time(function () { return ledgerRows().length; });
    out.push({ k: '  └ 仅 ledgerRows() 拼字符串', v: onlyHtml.ms + ' ms（' + onlyHtml.val + ' 字符）' });
    var box = document.getElementById('ledgerTable');
    var t0 = performance.now();
    box.innerHTML = ledgerRows();
    out.push({ k: '  └ innerHTML 赋值（解析 HTML）', v: ms(performance.now() - t0) + ' ms' });
    t0 = performance.now();
    document.body.offsetHeight;
    out.push({ k: '  └ 强制布局 800 行', v: ms(performance.now() - t0) + ' ms' });
    var onlyFilter = time(function () { return places.filter(matchPlace).filter(matchDue).length; });
    out.push({ k: '  └ 仅 filter(matchPlace)+filter(matchDue)', v: onlyFilter.ms + ' ms（' + onlyFilter.val + ' 家）' });

    // 2. 汇总统计单独计时
    var s1 = time(function () { return placeSumHtml(places); });
    out.push({ k: '汇总条统计 placeSumHtml（全量 800 家）', v: s1.ms + ' ms' });

    // 3. 搜索框连敲 5 个字符，逐键计时
    var kwEl = document.getElementById('kw');
    var per = [];
    var text = '测试场所12';
    for (var i = 1; i <= 5; i += 1) {
      var ch = text.charAt(i - 1);
      var t0 = performance.now();
      kwEl.value = text.slice(0, i);
      kwEl.dispatchEvent(new Event('input', { bubbles: true }));
      document.body.offsetHeight;
      per.push(ms(performance.now() - t0));
      await sleep(30);
    }
    out.push({ k: '搜索每键刷新（5 次，毫秒）', v: per.join(' / '), max: Math.max.apply(null, per) });
    var afterKw = document.querySelectorAll('#ledgerTable tbody tr').length;
    out.push({ k: '敲完「' + text + '」后命中的行数', v: afterKw });

    // 3b. 一次按键刷新的成本拆解（在命中行数最多的「测试场所1」上测）
    keyword = '测试场所1';
    var kRows = time(function () { return ledgerRows().length; });
    var kSum = time(function () { return placeSumHtml(places.filter(matchPlace).filter(matchDue)).length; });
    var kSel = time(function () { syncPlaceSelAll(); return 1; });
    out.push({ k: '  └ 按键刷新拆解：ledgerRows()', v: kRows.ms + ' ms' });
    out.push({ k: '  └ 按键刷新拆解：placeSumHtml()', v: kSum.ms + ' ms' });
    out.push({ k: '  └ 按键刷新拆解：syncPlaceSelAll()', v: kSel.ms + ' ms' });

    keyword = '';
    render();
    await sleep(30);

    // 4. 到期筛选：matchDue 会为每家重扫全部记录
    var t0 = performance.now();
    dueFilter = 'overdue';
    refreshPlaceTable();
    document.body.offsetHeight;
    out.push({ k: '切到「仅逾期」筛选（refreshPlaceTable）', v: ms(performance.now() - t0) + ' ms', rows: document.querySelectorAll('#ledgerTable tbody tr').length });

    // 5. 全选 800 家
    t0 = performance.now();
    var all = document.getElementById('placeSelAll');
    if (all) { all.checked = true; togglePlaceSelAll(); }
    document.body.offsetHeight;
    out.push({ k: '全选当前列表（' + document.querySelectorAll('#ledgerTable tbody tr').length + ' 家）', v: ms(performance.now() - t0) + ' ms' });

    // 6. 导出 CSV
    dueFilter = ''; render();
    await sleep(30);
    t0 = performance.now();
    var csv = placesCSV();
    out.push({ k: '导出 CSV（800 家）', v: ms(performance.now() - t0) + ' ms', len: csv.length });

    // 7. 单次 statsOf 的成本（O(记录数) 扫描的基准线）
    t0 = performance.now();
    for (var j = 0; j < 100; j += 1) statsOf('p' + j);
    out.push({ k: 'statsOf × 100 次', v: ms(performance.now() - t0) + ' ms' });

    // 8. 本次新增逻辑（到期列）单独跑一遍全表，看它自己占多少
    t0 = performance.now();
    places.forEach(function (p) { var s = statsOf(p.id); dueCellHtml(dueInfo(p, s)); });
    out.push({ k: '新增逻辑单独跑：statsOf+dueInfo+dueCellHtml × 800 家', v: ms(performance.now() - t0) + ' ms' });
  } catch (e) {
    out.push({ k: '脚本异常', v: e && e.message ? e.message : String(e) });
  }
  console.error('PERF::' + JSON.stringify(out));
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
    let stderr = '';
    child.stdout.on('data', (d) => (stderr += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* 忽略 */ } }, 120000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
  });
}

function readPerf() {
  const p = path.join(CFG, 'startup.log');
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  const m = /PERF::(\[[\s\S]*?\]) @/.exec(text) || /PERF::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

(async function main() {
  console.log('临时目录：' + TMP);
  let rows = null;
  let lastLog = '';
  for (let attempt = 1; attempt <= 4 && !rows; attempt += 1) {
    console.log('第 ' + attempt + ' 次启动窗口…');
    const r = await runOnce();
    lastLog = r.stderr;
    rows = readPerf();
    if (!rows) { try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) { /* 忽略 */ } }
  }
  if (!rows) {
    console.log('没拿到性能数据。输出：\n' + lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-3000));
    process.exit(1);
  }
  console.log('\n===== E 组：性能实测（800 家 / 2400 条）=====');
  rows.forEach((r) => {
    console.log('  ' + r.k + '：' + r.v + (r.rows !== undefined ? '（行数 ' + r.rows + '）' : '') +
      (r.len !== undefined ? '（' + r.len + ' 字节）' : ''));
  });
  const slow = rows.filter((r) => {
    if (!/ms/.test(r.v) && r.max === undefined) return false;
    const n = r.k.indexOf('每键') > -1 ? (r.max || 0) : parseFloat(r.v);
    return n > 300;
  });
  console.log('\n超过 300ms 的项目：' + (slow.length ? slow.map((s) => s.k + '=' + s.v).join('；') : '无'));
  fs.writeFileSync(path.join(TMP, 'perf.json'), JSON.stringify(rows, null, 2), 'utf8');
})();
