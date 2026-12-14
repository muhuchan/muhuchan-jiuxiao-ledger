/**
 * QA 独立验收 —— 老数据（没有 cycle 字段）上的到期列
 *
 * 自己造一份「老版本目录」：8 家场所、没有 cycle 字段、没有任何巡查记录、version 1，
 * 再用真实程序打开，验证老数据能正常显示「下次应巡查」、不报错、不写坏数据。
 *
 * 注：早期版本是直接复制 D:\社区台账 的真实内容，真实数据一换（比如换成 5 家演示
 * 场所）整个脚本就崩了。测试不该依赖本机数据长什么样，所以改成自带夹具。
 *
 * 用法：node test/qa-realdata-ui.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-real-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

// 老版本的数据形状：只有 v1 那些字段，没有 cycle、没有隐患状态、没有关联。
const LEGACY_PLACES = Array.from({ length: 8 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return {
    id: 'legacy-' + n,
    name: '示例老场所 ' + n,
    address: '示例路 ' + n + ' 号',
    licenseName: '示例老场所 ' + n + '（执照名）',
    licenseAddress: '示例路 ' + n + ' 号',
    legalPerson: '负责人' + n,
    phone: '1380000' + n + '00',
    type: i % 2 ? '小食品店' : '小餐饮',
    remark: '老数据没有巡查周期字段',
    photos: [],
    createdAt: '2026-01-0' + ((i % 9) + 1) + 'T09:00:00.000Z',
    updatedAt: '2026-01-0' + ((i % 9) + 1) + 'T09:00:00.000Z'
  };
});

const legacyDoc = { version: 1, createdAt: '2026-01-01T00:00:00.000Z', places: LEGACY_PLACES, records: [] };
fs.writeFileSync(path.join(DATA, 'data.json'), JSON.stringify(legacyDoc, null, 2), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

const srcDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'data.json'), 'utf8'));

const INJECT = `
(async function () {
  var out = [];
  function ok(name, cond, extra) { out.push({ r: cond ? "PASS" : "FAIL", name: name, extra: extra === undefined ? "" : String(extra) }); }
  function eq(name, a, e) { var x = JSON.stringify(a), y = JSON.stringify(e); out.push({ r: x === y ? "PASS" : "FAIL", name: name, extra: x === y ? "" : ("期望 " + y + "，实际 " + x) }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  try {
    await sleep(700);
    view = "ledger";
    dueFilter = "";
    keyword = "";
    render();
    await sleep(200);

    var rows = Array.prototype.slice.call(document.querySelectorAll("#ledgerTable tbody tr"));
    ok("8 家老场所全部渲染出来", rows.length === 8, "行数=" + rows.length);

    var cells = rows.map(function (tr) { return tr.children[11]; });
    var bad = [];
    cells.forEach(function (c, i) {
      var t = c ? c.innerText.trim() : "";
      var name = rows[i].querySelector("td b").textContent;
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(t) && t !== "—") bad.push(name + "=「" + t + "」");
      if (/NaN|undefined|Invalid/.test(t)) bad.push(name + "=「" + t + "」（脏值）");
    });
    ok("每家都有合法的「下次应巡查」日期，没有 NaN/undefined/空白", bad.length === 0, bad.join("；"));

    var cycles = places.map(function (p) { return cycleOf(p); });
    ok("没有 cycle 字段的 8 家老数据一律按 3（每季度）", cycles.every(function (c) { return c === 3; }), cycles.join(","));

    var sum = document.getElementById("placeSum").innerText.replace(/\\s+/g, " ").trim();
    ok("汇总：逾期 0 家 ｜ 7 天内 0 家 ｜ 未巡查 8 家（这 8 家一条记录都没有）",
      sum.indexOf("逾期 0 家") > -1 && sum.indexOf("7 天内 0 家") > -1 && /未巡查\\s*8\\s*家/.test(sum), sum);

    var csv = placesCSV().split("\\r\\n");
    var head = csv[0].replace(/^\\uFEFF/, "").split(",");
    eq("CSV 表头 14 列", head.length, 14);
    var bodyRows = csv.slice(1).filter(function (l) { return l.trim(); });
    eq("CSV 数据行 = 8 行", bodyRows.length, 8);
    var badCsv = bodyRows.filter(function (l) {
      var c = l.split(",");
      return c[11] !== "每季度" || c[13] !== "未巡查" || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(c[12]);
    });
    ok("CSV 里 8 行都是「每季度 / 合法日期 / 未巡查」", badCsv.length === 0, badCsv[0] || "");

    var anyId = places.length ? places[0].id : "";
    openDetail(anyId);
    await sleep(200);
    var dlgText = document.getElementById("modal").innerText;
    ok("详情弹窗里「巡查周期 每季度」「下次应巡查 日期」都在，无 NaN",
      dlgText.indexOf("每季度") > -1 && /下次应巡查\\s*[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(dlgText) &&
        dlgText.indexOf("NaN") === -1 && dlgText.indexOf("undefined") === -1,
      dlgText.replace(/\\s+/g, " ").slice(0, 160));
    closeModal();

    editPlace(anyId);
    await sleep(200);
    var cy = document.getElementById("f-cycle");
    eq("编辑老场所时周期下拉默认「每季度」", cy ? cy.value : null, "3");
    closeModal();

    // 四个筛选档位都不能报错
    ["overdue", "soon", "none", "ok"].forEach(function (f) {
      dueFilter = f;
      refreshPlaceTable();
    });
    eq("「仅未巡查」筛出 8 家", (function () { dueFilter = "none"; refreshPlaceTable(); return document.querySelectorAll("#ledgerTable tbody tr").length; })(), 8);
    eq("「仅逾期」筛出 0 家（老数据没有一条记录，不能算逾期）", (function () { dueFilter = "overdue"; refreshPlaceTable(); return document.querySelectorAll("#ledgerTable tbody tr").length; })(), 0);
    dueFilter = "";
    render();
    await sleep(100);

    // 用真实今天算一遍是否有异常
    dueTodayOverride = "";
    var bad2 = [];
    places.forEach(function (p) {
      var i = dueInfo(p);
      if (/NaN|undefined|Invalid/.test(String(i.dueStr))) bad2.push(p.name);
    });
    ok("按本机真实日期计算也没有脏值", bad2.length === 0, bad2.join(","));
  } catch (e) {
    out.push({ r: "FAIL", name: "脚本异常", extra: e && e.message ? e.message : String(e) });
  }
  console.error("RESULTS::" + JSON.stringify(out));
  return "done";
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
    const timer = setTimeout(() => { try { child.kill(); } catch (e) { /* 忽略 */ } }, 90000);
    child.on('exit', (code) => { clearTimeout(timer); resolve({ code, stderr }); });
  });
}

function readResults() {
  const p = path.join(CFG, 'startup.log');
  if (!fs.existsSync(p)) return null;
  const text = fs.readFileSync(p, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

(async function main() {
  console.log('夹具目录：' + TMP);
  console.log('老数据：version ' + srcDoc.version + ' / ' + srcDoc.places.length + ' 家场所 / ' + srcDoc.records.length + ' 条巡查记录（均无 cycle 字段）');
  let results = null;
  let lastLog = '';
  for (let attempt = 1; attempt <= 4 && !results; attempt += 1) {
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
    if (!results) { try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) { /* 忽略 */ } }
  }
  let pass = 0;
  const fails = [];
  console.log('\n===== 老数据（无 cycle 字段）上的到期列 =====');
  if (!results) {
    console.log('没拿到结果。输出：\n' + lastLog.slice(0, 2000));
    process.exit(1);
  }
  results.forEach((x) => {
    if (x.r === 'PASS') { pass += 1; console.log('  ✓ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
    else { fails.push(x); console.log('  ✗ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
  });

  // 打开一次老数据必然把 version 1 升到 2（上次发布就有的既有行为），
  // 所以要逐字段比对内容，而不是比哈希：不允许有任何业务字段的增删改。
  const afterDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'data.json'), 'utf8'));
  const added = new Set();
  afterDoc.places.forEach((p) => Object.keys(p).forEach((k) => added.add(k)));
  const had = new Set();
  srcDoc.places.forEach((p) => Object.keys(p).forEach((k) => had.add(k)));
  const newKeys = [...added].filter((k) => !had.has(k));
  let fieldDiff = [];
  srcDoc.places.forEach((p, i) => {
    const q = afterDoc.places[i] || {};
    Object.keys(p).forEach((k) => {
      if (k === 'updatedAt') return;
      if (JSON.stringify(p[k]) !== JSON.stringify(q[k])) fieldDiff.push(p.name + '.' + k);
    });
  });
  function check(name, cond, extra) {
    if (cond) { pass += 1; console.log('  ✓ ' + name + (extra ? '  → ' + extra : '')); }
    else { fails.push({ name, extra }); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
  }
  check('打开老数据只做了 version 1→2 升级，场所字段一个没变',
    afterDoc.version === 2 && afterDoc.places.length === srcDoc.places.length && fieldDiff.length === 0, fieldDiff.join(','));
  check('没有往老数据里塞 cycle 字段（默认值只在读取时兜底）', newKeys.length === 0, '新增字段：' + newKeys.join(','));
  check('巡查记录逐条未变', JSON.stringify(afterDoc.records) === JSON.stringify(srcDoc.records));

  // 页面里的 JS 报错（startup.log 里 [console] 开头的行）。Electron 的 CSP 安全提示是开发模式自带的，不算报错
  const logText = fs.existsSync(path.join(CFG, 'startup.log')) ? fs.readFileSync(path.join(CFG, 'startup.log'), 'utf8') : '';
  const jsErrors = logText.split('\n').filter((l) => /\[console\]/.test(l) && !/RESULTS::/.test(l) && !/Electron Security Warning/.test(l));
  if (!jsErrors.length) { pass += 1; console.log('  ✓ 渲染过程没有任何 JS 报错'); }
  else { fails.push({ name: '控制台报错' }); console.log('  ✗ 控制台报错：\n    ' + jsErrors.join('\n    ')); }

  console.log('\n' + '='.repeat(52));
  console.log('老数据夹具：' + pass + ' 通过 / ' + fails.length + ' 失败');
  if (fails.length) process.exit(1);
  console.log('全部通过');
})().catch((e) => { console.error(e); process.exit(1); });
