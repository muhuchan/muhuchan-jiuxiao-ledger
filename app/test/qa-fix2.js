/**
 * QA 第二轮定向复验 —— 三处修复的界面行为
 *
 * 只验这次改动会碰到的东西，不复验全量：
 *   1. 删除弹窗的筛选说明：dueFilter 四种取值 + 有无关键词 + 都没筛选
 *   2. 关键词里的 <span> & " 被转义后弹窗结构不被撑坏
 *   3. 勾选生命周期：点汇总链接换筛选要清勾选；**keyword 搜索必须保留勾选**（既有手感不能被顺手改掉）
 *   4. 「已勾选」被清后，批量删除弹窗里的数量也必须是 0 且该范围不可点（内部状态真的清了）
 *
 * 夹具与 qa-ui.js 同构但独立一份，期望值都是自己手算的。
 * 今天钉 2026-05-20。用法：node test/qa-fix2.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-fix2-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

const PLACES = [
  { id: 'pA', name: 'A逾期店', address: '测试路 1 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pB', name: 'B七天店', address: '测试路 2 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pC', name: 'C今天到期店', address: '测试路 3 号', cycle: 1, createdAt: '2025-01-01T00:00' },
  { id: 'pD', name: 'D正常店', address: '测试路 4 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pE', name: 'E未巡查店', address: '测试路 5 号', cycle: 3, createdAt: '2026-05-01T00:00' },
  { id: 'pF', name: 'F不提醒店', address: '测试路 6 号', cycle: 0, createdAt: '2025-01-01T00:00' },
  { id: 'pG', name: 'G老数据店', address: '测试路 7 号', createdAt: '2025-06-01T00:00' },
  { id: 'pH', name: 'H字符串周期店', address: '测试路 8 号', cycle: '1', createdAt: '2025-01-01T00:00' }
];
const RECORDS = [
  { id: 'rA', placeId: 'pA', time: '2026-02-10T09:00' }, // +3 → 5/10 逾期
  { id: 'rB', placeId: 'pB', time: '2026-02-25T09:00' }, // +3 → 5/25 还有 5 天
  { id: 'rC', placeId: 'pC', time: '2026-04-20T14:00' }, // +1 → 5/20 今天到期
  { id: 'rD', placeId: 'pD', time: '2026-03-20T09:00' }, // +3 → 6/20 正常
  { id: 'rF', placeId: 'pF', time: '2026-02-10T09:00' }, // 周期 0
  { id: 'rG', placeId: 'pG', time: '2026-02-10T09:00' }, // 老数据按季度 → 5/10 逾期
  { id: 'rH', placeId: 'pH', time: '2026-04-10T09:00' }  // 周期 1 → 5/10 逾期
];
// 今天 2026-05-20：逾期 3（pA/pG/pH）、7 天内 2（pB/pC）、未巡查 1（pE）、正常 1（pD）、不提醒 1（pF）

fs.writeFileSync(path.join(DATA, 'data.json'), JSON.stringify({
  version: 2, createdAt: '2025-01-01T00:00:00.000Z', places: PLACES, records: RECORDS
}, null, 2), 'utf8');
// 人口表放 1 个人，好让「批量修改」「统计报表」这两条路径真的渲染出内容
const PEOPLE = [{ id: 'pe1', name: '张三', community: '丹鹤小区', building: '1栋', room: '101' }];
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: PEOPLE }), 'utf8');
fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({}), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

const INJECT = [
  '(async function () {',
  '  var out = [];',
  '  function ok(name, cond, extra) { out.push({ r: cond ? "PASS" : "FAIL", name: name, extra: extra === undefined ? "" : String(extra) }); }',
  '  function eq(name, a, e) { var x = JSON.stringify(a), y = JSON.stringify(e); out.push({ r: x === y ? "PASS" : "FAIL", name: name, extra: x === y ? "" : ("期望 " + y + "，实际 " + x) }); }',
  '  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }',
  '  function rows() { return Array.prototype.slice.call(document.querySelectorAll("#ledgerTable tbody tr")); }',
  '  function sumText() { var el = document.getElementById("placeSum"); return el ? el.innerText.replace(/\\s+/g, " ") : ""; }',
  '  function scopeLabels() {',
  '    return Array.prototype.map.call(document.querySelectorAll("#modal .batch-scope label"), function (l) {',
  '      return l.innerText.replace(/\\s+/g, " ").trim();',
  '    });',
  '  }',
  '  function filterScopeLine() {',
  '    var ls = scopeLabels();',
  '    return ls.filter(function (t) { return t.indexOf("当前筛选结果") === 0; })[0] || "（没有这一行）";',
  '  }',
  '  function selCount() { return Object.keys(placeSel).length; }',
  '  function reset() { keyword = ""; dueFilter = ""; placeSel = {}; view = "ledger"; render(); }',
  '',
  '  try {',
  '    await sleep(700);',
  '    dueTodayOverride = "2026-05-20";',
  '    reset();',
  '    await sleep(150);',
  '    eq("初始 8 行（筛选全部）", rows().length, 8);',
  '',
  '    /* ========== 一、删除弹窗的筛选说明 ========== */',
  '    var cases = [',
  '      { f: "",        kw: "",   want: "当前筛选结果 8 家 未筛选" },',
  '      { f: "overdue", kw: "",   want: "当前筛选结果 3 家 仅逾期" },',
  '      { f: "soon",    kw: "",   want: "当前筛选结果 2 家 仅 7 天内" },',
  '      { f: "none",    kw: "",   want: "当前筛选结果 1 家 未巡查" },',
  '      { f: "ok",      kw: "",   want: "当前筛选结果 1 家 正常" },',
  '      { f: "overdue", kw: "店", want: "当前筛选结果 3 家 关键词「店」+仅逾期" },',
  '      { f: "",        kw: "店", want: "当前筛选结果 8 家 关键词「店」" }',
  '    ];',
  '    for (var i = 0; i < cases.length; i += 1) {',
  '      var c = cases[i];',
  '      keyword = c.kw; dueFilter = c.f; render();',
  '      await sleep(90);',
  '      openBulkDelete("places");',
  '      await sleep(120);',
  '      var line = filterScopeLine();',
  '      eq("说明文案｜到期筛选=" + (c.f || "全部") + " 关键词=" + (c.kw || "无"), line, c.want);',
  '      closeModal();',
  '      await sleep(60);',
  '    }',
  '',
  '    /* ========== 二、关键词里的 HTML 必须被转义 ========== */',
  '    var danger = "<b>x</b>&\\"y\\"<img src=1>";',
  '    keyword = danger; dueFilter = "overdue";',
  '    render();',
  '    await sleep(120);',
  '    openBulkDelete("places");',
  '    await sleep(150);',
  '    ok("危险关键词不会在弹窗里生成 <b>/<img> 元素",',
  '      document.querySelectorAll("#modal .batch-scope b, #modal .batch-scope img").length === 0,',
  '      "b=" + document.querySelectorAll("#modal .batch-scope b").length + " img=" + document.querySelectorAll("#modal .batch-scope img").length);',
  '    ok("弹窗结构没被撑坏：三个范围单选都在、当前筛选结果那行还在",',
  '      document.querySelectorAll("#modal input[name=\\"dScope\\"]").length === 3 && filterScopeLine().indexOf("当前筛选结果") === 0,',
  '      filterScopeLine());',
  '    ok("关键词按字面显示（尖括号被当文本，不是标签）",',
  '      filterScopeLine().indexOf("<b>x</b>") > -1 && filterScopeLine().indexOf("&\\"y\\"") > -1,',
  '      filterScopeLine());',
  '    closeModal();',
  '    await sleep(80);',
  '',
  '    /* ========== 三、勾选生命周期 ========== */',
  '    // 3.1 点汇总里的「逾期」链接换筛选 → 勾选要清空',
  '    reset();',
  '    await sleep(120);',
  '    document.getElementById("placeSelAll").click();',
  '    await sleep(120);',
  '    eq("① 先在全部里全选：8 家都勾上", selCount(), 8);',
  '    ok("① 汇总显示已勾选 8 家", /已勾选\\s*8\\s*家/.test(sumText()), sumText());',
  '    var link = document.querySelector("#placeSum [data-due=\\"overdue\\"]");',
  '    link.click();',
  '    await sleep(180);',
  '    eq("② 点「逾期」链接后：筛选生效、表格 3 行", [dueFilter, rows().length], ["overdue", 3]);',
  '    eq("② 点汇总链接换筛选后 placeSel 被清空（内部状态）", selCount(), 0);',
  '    ok("② 汇总里不再出现「已勾选」", sumText().indexOf("已勾选") === -1, sumText());',
  '    openBulkDelete("places");',
  '    await sleep(120);',
  '    var selLine = scopeLabels().filter(function (t) { return t.indexOf("已勾选的") === 0; })[0] || "";',
  '    var selRadio = document.querySelector("#modal input[name=\\"dScope\\"][value=\\"sel\\"]");',
  '    ok("② 弹窗里「已勾选的 0 家」且该范围不可点",',
  '      /已勾选的 0 家/.test(selLine) && !!selRadio && selRadio.disabled === true, selLine);',
  '    ok("② 此时默认范围自动落到「当前筛选结果 3 家」",',
  '      (function () { var r = document.querySelector("#modal input[name=\\"dScope\\"]:checked"); return !!r && r.value === "filter"; })(),',
  '      (function () { var r = document.querySelector("#modal input[name=\\"dScope\\"]:checked"); return r ? r.value : "无"; })());',
  '    closeModal();',
  '    await sleep(80);',
  '',
  '    // 3.2 再点一次同一条链接（取消筛选）也不能留下脏勾选',
  '    rows().length;',
  '    document.getElementById("placeSelAll").click();',
  '    await sleep(120);',
  '    eq("③ 在逾期视图里全选 3 家", selCount(), 3);',
  '    document.querySelector("#placeSum [data-due=\\"overdue\\"]").click();',
  '    await sleep(180);',
  '    eq("③ 再点一次取消筛选：dueFilter 清空、表格 8 行、勾选清空",',
  '      [dueFilter, rows().length, selCount()], ["", 8, 0]);',
  '',
  '    // 3.3 「未巡查」链接同样要清勾选',
  '    reset();',
  '    await sleep(100);',
  '    document.getElementById("placeSelAll").click();',
  '    await sleep(100);',
  '    document.querySelector("#placeSum [data-due=\\"none\\"]").click();',
  '    await sleep(180);',
  '    eq("④ 点「未巡查」链接：1 行、勾选清空", [dueFilter, rows().length, selCount()], ["none", 1, 0]);',
  '',
  '    // 3.4 ★ keyword 搜索必须保留勾选（既有手感，不能被顺手改掉）',
  '    reset();',
  '    await sleep(100);',
  '    // 每点一次表格都会重绘，节点会失效，所以每次都要重新查',
  '    document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]")[0].click();',
  '    await sleep(100);',
  '    document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]")[1].click();',
  '    await sleep(120);',
  '    eq("⑤ 先勾 2 家", selCount(), 2);',
  '    var kwEl = document.getElementById("kw");',
  '    kwEl.value = "店";',
  '    kwEl.dispatchEvent(new Event("input", { bubbles: true }));',
  '    await sleep(150);',
  '    eq("⑤ 输入关键词后勾选仍然保留（keyword 分支不许动）", selCount(), 2);',
  '    ok("⑤ 汇总仍显示已勾选 2 家", /已勾选\\s*2\\s*家/.test(sumText()), sumText());',
  '    eq("⑤ 搜索后表格仍 8 行、勾选框仍勾着 2 个（可见范围内不丢）",',
  '      [rows().length, document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]:checked").length], [8, 2]);',
  '    kwEl.value = "";',
  '    kwEl.dispatchEvent(new Event("input", { bubbles: true }));',
  '    await sleep(120);',
  '    eq("⑥ 清空搜索后勾选也还在", selCount(), 2);',
  '',
  '    // 3.5 下拉切换要清勾选，且清完之后全选框状态正确',
  '    var selEl = document.getElementById("dueFilter");',
  '    selEl.value = "soon";',
  '    selEl.dispatchEvent(new Event("change", { bubbles: true }));',
  '    await sleep(150);',
  '    eq("⑦ 下拉切到「仅 7 天内」：2 行、勾选清空", [rows().length, selCount()], [2, 0]);',
  '    var allBox = document.getElementById("placeSelAll");',
  '    ok("⑦ 全选框回到未勾选、非半选", allBox.checked === false && allBox.indeterminate === false,',
  '      "checked=" + allBox.checked + " indeterminate=" + allBox.indeterminate);',
  '',
  '    // 3.6 清勾选不能影响「正常勾选后再批量删」的老流程',
  '    reset();',
  '    await sleep(120);',
  '    document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]")[2].click();',
  '    await sleep(120);',
  '    eq("⑧ 不换筛选、只勾 1 家：勾选保留", selCount(), 1);',
  '    openBulkDelete("places");',
  '    await sleep(120);',
  '    ok("⑧ 弹窗「已勾选的 1 家」且默认范围是已勾选",',
  '      /已勾选的 1 家/.test(scopeLabels().join(" ")) &&',
  '        (function () { var r = document.querySelector("#modal input[name=\\"dScope\\"]:checked"); return !!r && r.value === "sel"; })(),',
  '      scopeLabels().join(" || "));',
  '    closeModal();',
  '    await sleep(80);',
  '',
  '    // 3.7 「取消勾选」按钮仍然好用（placeSel 被重新赋值后不能失效）',
  '    reset();',
  '    await sleep(100);',
  '    document.getElementById("placeSelAll").click();',
  '    await sleep(120);',
  '    eq("⑨ 全选 8 家", selCount(), 8);',
  '    document.querySelector("#placeSum [data-act=\\"place-sel-clear\\"]").click();',
  '    await sleep(120);',
  '    eq("⑨ 点「取消勾选」后内部状态清空", selCount(), 0);',
  '    ok("⑨ 汇总里没有已勾选、勾选框全部取消",',
  '      sumText().indexOf("已勾选") === -1 &&',
  '        document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]:checked").length === 0, sumText());',
  '  } catch (e) {',
  '    out.push({ r: "FAIL", name: "脚本异常", extra: e && e.message ? e.message : String(e) });',
  '  }',
  '  /* ===== 附带探针：人口台账的批量删除弹窗（同类函数，本次没改）=====',
  '     不参与通过/失败计数，只报告实测，供 team-lead 决定是否另开单子 */',
  '  try {',
  '    var popDanger = "<img src=x onerror=\\"window.__xss2=1\\">";',
  '    popKw = popDanger;',
  '    openBulkDelete("people");',
  '    await sleep(150);',
  '    var inj = document.querySelectorAll("#modal .batch-scope img").length;',
  '    var line2 = (Array.prototype.map.call(document.querySelectorAll("#modal .batch-scope label"), function (l) {',
  '      return l.innerText.replace(/\\s+/g, " ").trim();',
  '    }).filter(function (t) { return t.indexOf("当前筛选结果") === 0; })[0]) || "";',
  '    out.push({ r: "NOTE", name: "人口台账的弹窗说明（popFilterDesc）是否也转义",',
  '      extra: "生成的 img 元素=" + inj + "；文案=" + line2 });',
  '    closeModal();',
  '    popKw = "";',
  '  } catch (e2) {',
  '    out.push({ r: "NOTE", name: "人口弹窗探针异常", extra: e2 && e2.message ? e2.message : String(e2) });',
  '  }',
  '  /* ===== 附带探针 2：把 popFilterDesc 的三条调用点测成一张矩阵 =====',
  '     1564 openBulkDelete 人口分支 / 1795 openPopBatch / 2060 统计报表',
  '     两条入口各用不同的注入源：关键词、筛选下拉里的脏小区名 */',
  '  try {',
  '    var payload = "<img src=x onerror=\\"window.__xss3=1\\">";',
  '    function probe(name, fn) {',
  '      var imgs = fn();',
  '      out.push({ r: "NOTE", name: name, extra: imgs });',
  '    }',
  '    // 1564：关键词路径（已在上一条探针验过，这里换脏小区名再验一次）',
  '    popKw = "";',
  '    popFilter = { grid: "", community: payload, building: "" };',
  '    openBulkDelete("people");',
  '    await sleep(150);',
  '    out.push({ r: "NOTE", name: "1564 openBulkDelete 人口分支（scopeRow 不转义 sub）",',
  '      extra: "img=" + document.querySelectorAll("#modal .batch-scope img").length +',
  '        " 字面显示=" + (document.getElementById("modal").innerText.indexOf("<img") > -1) });',
  '    closeModal();',
  '    await sleep(60);',
  '    // 1795：批量修改（它自己的 scopeRow 里已经 esc(sub)）',
  '    openPopBatch();',
  '    await sleep(150);',
  '    var m2 = document.getElementById("modal");',
  '    out.push({ r: "NOTE", name: "1795 openPopBatch（scopeRow 内部已 esc(sub)）",',
  '      extra: "弹窗打开=" + !!document.querySelector("#modal input[name=\\"bScope\\"]") +',
  '        " img=" + document.querySelectorAll("#modal .batch-scope img").length +',
  '        " 字面显示=" + (m2 ? m2.innerText.indexOf("<img") > -1 : "?") +',
  '        " 双重转义=" + (m2 ? m2.innerHTML.indexOf("&amp;lt;") > -1 : "?") });',
  '    closeModal();',
  '    await sleep(60);',
  '    // 2060：统计报表范围那行（显式 esc 包了一层）',
  '    if (people.length) people[0].community = payload;   // 模拟 Excel 导入的脏小区名（只改内存，不落盘）',
  '    popFilter = { grid: "", community: people.length ? payload : "", building: "" };',
  '    popReport = { by: "building", scope: "filter" };',
  '    openPopReport();',
  '    await sleep(250);',
  '    var vw = document.getElementById("modal");',
  '    var metaEl = vw.querySelector(".rep-meta");',
  '    out.push({ r: "NOTE", name: "2060 统计报表「范围」行（显式 esc 一层）",',
  '      extra: "rep-meta 存在=" + !!metaEl +',
  '        " img=" + document.querySelectorAll("#modal .rep-meta img").length +',
  '        " HTML里有&lt;img（转义一次）=" + (vw.innerHTML.indexOf("&lt;img") > -1) +',
  '        " HTML里有&amp;lt;（双重转义）=" + (vw.innerHTML.indexOf("&amp;lt;") > -1) +',
  '        " 文案=" + (metaEl ? metaEl.innerText.replace(/\\s+/g, " ").trim().slice(0, 60) : "无") });',
  '    closeModal();',
  '    popReport = { by: "building", scope: "all" };',
  '    popFilter = { grid: "", community: "", building: "" };',
  '    popKw = "";',
  '    view = "ledger";',
  '    render();',
  '    await sleep(100);',
  '  } catch (e3) {',
  '    out.push({ r: "NOTE", name: "三条调用点探针异常", extra: e3 && e3.message ? e3.message : String(e3) });',
  '  }',
  '  console.error("RESULTS::" + JSON.stringify(out));',
  '  return "done";',
  '})()'
].join('\n');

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
  let results = null;
  let lastLog = '';
  for (let attempt = 1; attempt <= 4 && !results; attempt += 1) {
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
    if (!results) { try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) { /* 忽略 */ } }
  }
  if (!results) {
    console.log('没拿到结果。输出：\n' + lastLog.slice(0, 2500));
    process.exit(1);
  }
  let pass = 0;
  const fails = [];
  console.log('\n===== 第二轮定向复验：筛选说明 / 转义 / 勾选生命周期 =====');
  results.forEach((x) => {
    if (x.r === 'PASS') { pass += 1; console.log('  ✓ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
    else if (x.r === 'NOTE') { console.log('  ！[探针·不计分] ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
    else { fails.push(x); console.log('  ✗ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
  });
  console.log('\n' + '='.repeat(52));
  console.log('定向复验：' + pass + ' 通过 / ' + fails.length + ' 失败');
  if (fails.length) process.exit(1);
  console.log('全部通过');
})().catch((e) => { console.error(e); process.exit(1); });
