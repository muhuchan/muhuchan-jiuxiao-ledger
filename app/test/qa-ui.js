/**
 * QA 独立验收 —— 界面与口径一致性（真实 Electron 窗口）
 *
 * 夹具是自己造的 8 家场所，覆盖：逾期 / 7 天内 / 今天到期 / 正常 / 未巡查 / 不提醒 /
 * 无 cycle 老数据 / cycle 为字符串。期望值全部手算，不引用工程师的测试。
 * 「今天」用 dueTodayOverride 钉在 2026-05-20，保证与运行日期无关。
 *
 * 用法：node test/qa-ui.js
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-qa-ui-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

/* ---------- 夹具：今天固定为 2026-05-20 ---------- */

const PLACES = [
  { id: 'pA', name: 'A逾期店', address: '测试路 1 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pB', name: 'B七天店', address: '测试路 2 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pC', name: 'C今天到期店', address: '测试路 3 号', cycle: 1, createdAt: '2025-01-01T00:00' },
  { id: 'pD', name: 'D正常店', address: '测试路 4 号', cycle: 3, createdAt: '2025-01-01T00:00' },
  { id: 'pE', name: 'E未巡查店', address: '测试路 5 号', cycle: 3, createdAt: '2026-05-01T00:00' },
  { id: 'pF', name: 'F不提醒店', address: '测试路 6 号', cycle: 0, createdAt: '2025-01-01T00:00' },
  // 老数据：完全没有 cycle 字段 → 按 3（每季度）
  { id: 'pG', name: 'G老数据店', address: '测试路 7 号', createdAt: '2025-06-01T00:00' },
  // 脏数据：cycle 是字符串 "1" → 按 1（每月）
  { id: 'pH', name: 'H字符串周期店', address: '测试路 8 号', cycle: '1', createdAt: '2025-01-01T00:00' }
];

const RECORDS = [
  // A: 2/10 + 3 月 = 5/10，今天 5/20 → 逾期 10 天
  { id: 'rA', placeId: 'pA', placeName: 'A逾期店', time: '2026-02-10T09:00' },
  // B: 2/25 + 3 月 = 5/25 → 还有 5 天
  { id: 'rB', placeId: 'pB', placeName: 'B七天店', time: '2026-02-25T09:00' },
  // C: 4/20 + 1 月 = 5/20 → 今天到期
  { id: 'rC', placeId: 'pC', placeName: 'C今天到期店', time: '2026-04-20T14:00' },
  // D: 3/20 + 3 月 = 6/20 → 31 天后，正常
  { id: 'rD', placeId: 'pD', placeName: 'D正常店', time: '2026-03-20T09:00' },
  // F: 周期 0，有记录也不提醒
  { id: 'rF', placeId: 'pF', placeName: 'F不提醒店', time: '2026-02-10T09:00' },
  // G: 老数据按季度 = 5/10 → 逾期 10 天
  { id: 'rG', placeId: 'pG', placeName: 'G老数据店', time: '2026-02-10T09:00' },
  // H: 周期 "1" → 4/10 + 1 = 5/10 → 逾期 10 天
  { id: 'rH', placeId: 'pH', placeName: 'H字符串周期店', time: '2026-04-10T09:00' }
];

fs.writeFileSync(
  path.join(DATA, 'data.json'),
  JSON.stringify({ version: 2, createdAt: '2025-01-01T00:00:00.000Z', places: PLACES, records: RECORDS }, null, 2),
  'utf8'
);
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({}), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

const before = crypto.createHash('sha1').update(fs.readFileSync(path.join(DATA, 'data.json'))).digest('hex');

/* ---------- 注入脚本 ---------- */

const INJECT = [
  '(async function () {',
  '  var out = [];',
  '  function ok(name, cond, extra) { out.push({ r: cond ? "PASS" : "FAIL", name: name, extra: extra === undefined ? "" : String(extra) }); }',
  '  function eq(name, actual, expected) {',
  '    var a = JSON.stringify(actual), e = JSON.stringify(expected);',
  '    out.push({ r: a === e ? "PASS" : "FAIL", name: name, extra: a === e ? "" : ("期望 " + e + "，实际 " + a) });',
  '  }',
  '  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }',
  '  function rows() { return Array.prototype.slice.call(document.querySelectorAll("#ledgerTable tbody tr")); }',
  '  function rowOf(name) {',
  '    return rows().filter(function (tr) {',
  '      var b = tr.querySelector("td b");',
  '      return b && b.textContent === name;',
  '    })[0] || null;',
  '  }',
  '  // 「下次应巡查」是第 12 列（1 勾选 2 序号 3 招牌名 4 地址 5 执照名 6 执照地 7 法人 8 电话 9 类型 10 巡查次数 11 最近巡查 12 下次应巡查）',
  '  function dueCell(name) {',
  '    var tr = rowOf(name);',
  '    if (!tr) return null;',
  '    return tr.children[11];',
  '  }',
  '  function sumText() {',
  '    var el = document.getElementById("placeSum");',
  '    return el ? el.innerText.replace(/\\s+/g, " ") : "";',
  '  }',
  '  function clickSel(sel) {',
  '    var el = document.querySelector(sel);',
  '    if (!el) return false;',
  '    el.click();',
  '    return true;',
  '  }',
  '  try {',
  '    await sleep(600);',
  '    ok("数据已加载（8 家场所 / 7 条记录）", places.length === 8 && records.length === 7,',
  '      "places=" + places.length + " records=" + records.length);',
  '',
  '    // 固定「今天」，让所有期望值可手算',
  '    dueTodayOverride = "2026-05-20";',
  '    view = "ledger";',
  '    dueFilter = "";',
  '    keyword = "";',
  '    placeSel = {};',
  '    render();',
  '    await sleep(150);',
  '',
  '    /* ---- 第一组：无 override 时也不会出 NaN ---- */',
  '    (function () {',
  '      var saved = dueTodayOverride;',
  '      dueTodayOverride = "";',
  '      var bad = [];',
  '      places.forEach(function (p) {',
  '        var i = dueInfo(p);',
  '        if (/NaN|undefined|Invalid/.test(String(i.dueStr)) || !i.dueStr) bad.push(p.name + "=" + i.dueStr);',
  '      });',
  '      dueTodayOverride = saved;',
  '      ok("真实运行日期下所有场所的到期日都合法（无 NaN/undefined）", bad.length === 0, bad.join(","));',
  '    })();',
  '',
  '    /* ---- C12/C13/C15：表格列 ---- */',
  '    eq("表格行数 = 8（筛选全部）", rows().length, 8);',
  '    var cA = dueCell("A逾期店");',
  '    eq("A 到期日 2026-05-10 且红徽标「逾期 10 天」",',
  '      cA ? [cA.innerText.replace(/\\s+/g, " ").trim(), !!cA.querySelector(".badge.red")] : null,',
  '      ["2026-05-10 逾期 10 天", true]);',
  '    var cB = dueCell("B七天店");',
  '    eq("B 到期日 2026-05-25 + 橙徽标「5 天后」",',
  '      cB ? [cB.innerText.replace(/\\s+/g, " ").trim(), !!cB.querySelector(".badge.warn")] : null,',
  '      ["2026-05-25 5 天后", true]);',
  '    var cC = dueCell("C今天到期店");',
  '    eq("C 今天到期：文案「今天到期」，不能出现「逾期」",',
  '      cC ? [cC.innerText.replace(/\\s+/g, " ").trim(), cC.innerText.indexOf("逾期") === -1] : null,',
  '      ["2026-05-20 今天到期", true]);',
  '    var cD = dueCell("D正常店");',
  '    eq("D 正常：只有日期 2026-06-20，无徽标",',
  '      cD ? [cD.innerText.trim(), cD.querySelectorAll(".badge").length] : null, ["2026-06-20", 0]);',
  '    var cE = dueCell("E未巡查店");',
  '    eq("E 未巡查：灰徽标「未巡查」，到期日 2026-08-01",',
  '      cE ? [/未巡查/.test(cE.innerText), !!cE.querySelector(".badge.gray"), cE.innerText.indexOf("2026-08-01") > -1] : null,',
  '      [true, true, true]);',
  '    var cF = dueCell("F不提醒店");',
  '    eq("F 不提醒：只显示「—」，不出现任何日期",',
  '      cF ? [cF.innerText.trim(), /\\d{4}-\\d{2}-\\d{2}/.test(cF.innerText)] : null, ["—", false]);',
  '    var cG = dueCell("G老数据店");',
  '    eq("G 无 cycle 字段按季度：5/10 逾期 10 天",',
  '      cG ? cG.innerText.replace(/\\s+/g, " ").trim() : null, "2026-05-10 逾期 10 天");',
  '    var cH = dueCell("H字符串周期店");',
  '    eq("H cycle=\\"1\\" 按每月：5/10 逾期 10 天",',
  '      cH ? cH.innerText.replace(/\\s+/g, " ").trim() : null, "2026-05-10 逾期 10 天");',
  '',
  '    /* ---- C13：汇总三个数（手算 3/2/1） ---- */',
  '    var st = sumText();',
  '    ok("汇总口径：逾期 3 家 ｜ 7 天内 2 家 ｜ 未巡查 1 家（手算）",',
  '      /逾期\\s*3\\s*家/.test(st) && /7\\s*天内\\s*2\\s*家/.test(st) && /未巡查\\s*1\\s*家/.test(st), st);',
  '    ok("汇总里三家都是可点链接（data-act=due-filter）",',
  '      document.querySelectorAll("#placeSum [data-act=\\"due-filter\\"]").length === 3,',
  '      document.querySelectorAll("#placeSum [data-act=\\"due-filter\\"]").length);',
  '    eq("工具栏到期筛选下拉 = 5 个选项", document.querySelectorAll("#dueFilter option").length, 5);',
  '    eq("下拉选项值覆盖 overdue/soon/none/ok",',
  '      Array.prototype.map.call(document.querySelectorAll("#dueFilter option"), function (o) { return o.value; }),',
  '      ["", "overdue", "soon", "none", "ok"]);',
  '',
  '    /* ---- C12：表格 / 详情 / CSV 三处到期日字面相同 ---- */',
  '    var tableDue = cA.querySelector("span") ? cA.innerText.replace(/\\s*逾期.*$/, "").trim() : cA.innerText.trim();',
  '    openDetail("pA");',
  '    await sleep(120);',
  '    var dlg = document.getElementById("modal");',
  '    var detailText = dlg.innerText;',
  '    var mDue = /下次应巡查\\s*([0-9]{4}-[0-9]{2}-[0-9]{2})[\\s\\S]{0,20}?(逾期\\s*\\d+\\s*天|今天到期|\\d+\\s*天后|未巡查)?/.exec(detailText);',
  '    ok("详情弹窗有「巡查周期」一行且为每季度", detailText.indexOf("巡查周期") > -1 && detailText.indexOf("每季度") > -1);',
  '    eq("详情弹窗的到期日与表格一致（2026-05-10）", mDue ? mDue[1] : null, tableDue);',
  '    ok("详情弹窗的徽标文案与表格一致（逾期 10 天）", detailText.indexOf("逾期 10 天") > -1, detailText.slice(0, 200));',
  '    closeModal();',
  '',
  '    var csv = placesCSV();',
  '    var lines = csv.split("\\r\\n");',
  '    var head = lines[0].replace(/^\\uFEFF/, "").split(",");',
  '    eq("CSV 共 14 列", head.length, 14);',
  '    eq("CSV 前 11 列顺序保持原样", head.slice(0, 11),',
  '      ["序号", "店名（招牌）", "实际经营地", "店名（营业执照）", "营业执照注册地", "法人", "联系电话", "场所类型", "巡查次数", "最近巡查时间", "备注"]);',
  '    eq("CSV 末尾三列 = 巡查周期/下次应巡查/巡查状态", head.slice(11), ["巡查周期", "下次应巡查", "巡查状态"]);',
  '    var cellsA = lines.filter(function (l) { return l.indexOf("A逾期店") > -1; })[0].split(",");',
  '    eq("CSV 里 A 的三列内容", [cellsA[11], cellsA[12], cellsA[13]], ["每季度", tableDue, "逾期 10 天"]);',
  '    var cellsF = lines.filter(function (l) { return l.indexOf("F不提醒店") > -1; })[0].split(",");',
  '    eq("CSV 里 F（不提醒）的三列内容", [cellsF[11], cellsF[12], cellsF[13]], ["不提醒", "—", "不提醒"]);',
  '    var cellsG = lines.filter(function (l) { return l.indexOf("G老数据店") > -1; })[0].split(",");',
  '    eq("CSV 里 G（无 cycle）按每季度", cellsG[11], "每季度");',
  '',
  '    /* ---- C14：筛选后的三处同期一致 ---- */',
  '    var selEl = document.getElementById("dueFilter");',
  '    selEl.value = "overdue";',
  '    selEl.dispatchEvent(new Event("change", { bubbles: true }));',
  '    await sleep(120);',
  '    eq("筛选「仅逾期」后表格 3 行", rows().length, 3);',
  '    eq("筛选后仍能看到 F 吗？→ 不提醒的店不该出现在逾期里",',
  '      !!rowOf("F不提醒店"), false);',
  '    var allBox = document.getElementById("placeSelAll");',
  '    ok("全选框存在且初始未勾选", !!allBox && allBox.checked === false, allBox ? allBox.checked : "没有全选框");',
  '    allBox.click();',
  '    await sleep(120);',
  '    var boxNow = document.getElementById("placeSelAll");',
  '    var checkedCount = document.querySelectorAll("#ledgerTable tbody input[data-act=\\"place-sel\\"]:checked").length;',
  '    eq("点全选后勾选 3 行（与表格行数一致）", checkedCount, 3);',
  '    ok("全选框变为已勾选，且不是半选态", boxNow.checked === true && boxNow.indeterminate === false,',
  '      "checked=" + boxNow.checked + " indeterminate=" + boxNow.indeterminate);',
  '    ok("汇总显示已勾选 3 家", /已勾选\\s*3\\s*家/.test(sumText()), sumText());',
  '    ok("筛选状态下汇总的三个数不变（仍按全部场所统计 3/2/1）",',
  '      /逾期\\s*3\\s*家/.test(sumText()) && /7\\s*天内\\s*2\\s*家/.test(sumText()), sumText());',
  '',
  '    clickSel("#placeSum [data-act=\\"place-bulk-del\\"]");',
  '    await sleep(150);',
  '    var scopeTexts = Array.prototype.map.call(document.querySelectorAll("#modal .batch-scope label"), function (l) {',
  '      return l.innerText.replace(/\\s+/g, " ").trim();',
  '    });',
  '    ok("批量删除弹窗里「当前筛选结果」= 3 家，与表格行数一致",',
  '      scopeTexts.some(function (t) { return /当前筛选结果 3 家/.test(t); }), scopeTexts.join(" || "));',
  '    ok("批量删除弹窗里「已勾选」= 3 家，与表格勾选一致",',
  '      scopeTexts.some(function (t) { return /已勾选的 3 家/.test(t); }), scopeTexts.join(" || "));',
  '    ok("筛选说明写成「当前筛选结果 3 家 仅逾期」，不再出现「未筛选」",',
  '      /当前筛选结果 3 家 仅逾期/.test(scopeTexts.join(" ")) && scopeTexts.join(" ").indexOf("未筛选") === -1,',
  '      scopeTexts.join(" || "));',
  '    closeModal();',
  '',
  '    /* ---- 换筛选后勾选残留：全选框要按新列表重算，弹窗口径要跟着行数 ---- */',
  '    var selEl2 = document.getElementById("dueFilter");',
  '    selEl2.value = "none";',
  '    selEl2.dispatchEvent(new Event("change", { bubbles: true }));',
  '    await sleep(150);',
  '    eq("切到「仅未巡查」后表格 1 行", rows().length, 1);',
  '    var box2 = document.getElementById("placeSelAll");',
  '    ok("上一档勾的 3 家在新列表里不算勾选：全选框回到未勾选、非半选",',
  '      box2.checked === false && box2.indeterminate === false,',
  '      "checked=" + box2.checked + " indeterminate=" + box2.indeterminate);',
  '    clickSel("#placeSum [data-act=\\"place-bulk-del\\"]");',
  '    await sleep(150);',
  '    var scope2 = Array.prototype.map.call(document.querySelectorAll("#modal .batch-scope label"), function (l) {',
  '      return l.innerText.replace(/\\s+/g, " ").trim();',
  '    }).join(" || ");',
  '    ok("换筛选后弹窗「当前筛选结果」= 1 家，与表格 1 行一致", /当前筛选结果 1 家/.test(scope2), scope2);',
  '    ok("换筛选后旧勾选被清空：汇总里不再显示「已勾选」", sumText().indexOf("已勾选") === -1, sumText());',
  '    ok("换筛选后弹窗里「已勾选的 0 家」且该单选不可点（内部状态也清了，不只是文字没了）",',
  '      /已勾选的 0 家/.test(scope2) && (function () {',
  '        var r = document.querySelector("#modal input[name=\\"dScope\\"][value=\\"sel\\"]");',
  '        return !!r && r.disabled === true;',
  '      })(), scope2);',
  '    closeModal();',
  '',

  '    /* ---- 其余档位 ---- */',
  '    dueFilter = "soon"; refreshPlaceTable(); await sleep(80);',
  '    eq("筛选「仅 7 天内」→ 2 行（B、C）",',
  '      rows().map(function (tr) { return tr.querySelector("td b").textContent; }).sort(), ["B七天店", "C今天到期店"]);',
  '    dueFilter = "none"; refreshPlaceTable(); await sleep(80);',
  '    eq("筛选「仅未巡查」→ 1 行（E）",',
  '      rows().map(function (tr) { return tr.querySelector("td b").textContent; }), ["E未巡查店"]);',
  '    dueFilter = "ok"; refreshPlaceTable(); await sleep(80);',
  '    eq("筛选「仅正常」→ 1 行（D）",',
  '      rows().map(function (tr) { return tr.querySelector("td b").textContent; }), ["D正常店"]);',
  '    dueFilter = ""; refreshPlaceTable(); await sleep(80);',
  '    eq("筛选「全部」→ 8 行，不提醒的 F 仍然出现",',
  '      [rows().length, !!rowOf("F不提醒店")], [8, true]);',
  '',
  '    /* ---- 汇总链接：点一次筛选，再点取消 ---- */',
  '    var link = document.querySelector("#placeSum [data-due=\\"overdue\\"]");',
  '    ok("汇总里的「逾期」链接是 data-due=overdue", !!link);',
  '    link.click();',
  '    await sleep(150);',
  '    eq("点「逾期 3 家」后 dueFilter=overdue、表格 3 行、下拉同步选中",',
  '      [dueFilter, rows().length, document.getElementById("dueFilter").value], ["overdue", 3, "overdue"]);',
  '    var link2 = document.querySelector("#placeSum [data-due=\\"overdue\\"]");',
  '    link2.click();',
  '    await sleep(150);',
  '    eq("再点一次取消筛选：dueFilter 清空、表格 8 行、下拉回到全部",',
  '      [dueFilter, rows().length, document.getElementById("dueFilter").value], ["", 8, ""]);',
  '',
  '    /* ---- 三个数全 0 → 全部在期内 ---- */',
  '    var backupCycle = places.map(function (p) { return p.cycle; });',
  '    places.forEach(function (p) { p.cycle = 0; });',
  '    render();',
  '    await sleep(120);',
  '    var st0 = sumText();',
  '    ok("所有场所都不提醒时：显示「全部在期内」，且不出现逾期/未巡查链接",',
  '      st0.indexOf("全部在期内") > -1 && st0.indexOf("逾期") === -1 && st0.indexOf("未巡查") === -1, st0);',
  '    eq("全部不提醒时表格仍是 8 行（cycle=0 不能被藏起来）", rows().length, 8);',
  '    places.forEach(function (p, i) { p.cycle = backupCycle[i]; });',
  '    render();',
  '    await sleep(100);',
  '',
  '    /* ---- 编辑弹窗：巡查周期下拉 ---- */',
  '    editPlace("pG");',
  '    await sleep(150);',
  '    var cy = document.getElementById("f-cycle");',
  '    ok("编辑弹窗有 #f-cycle 下拉，5 个选项", !!cy && cy.options.length === 5, cy ? cy.options.length : "没有下拉");',
  '    eq("老数据（无 cycle）打开编辑弹窗时默认选中「每季度」",',
  '      cy ? cy.value : null, "3");',
  '    eq("周期选项值顺序 = 3/1/2/6/0",',
  '      cy ? Array.prototype.map.call(cy.options, function (o) { return o.value; }) : null, ["3", "1", "2", "6", "0"]);',
  '    closeModal();',
  '    await sleep(80);',
  '    editPlace("pF");',
  '    await sleep(120);',
  '    eq("不提醒的场所打开编辑弹窗时选中「不提醒」",',
  '      document.getElementById("f-cycle") ? document.getElementById("f-cycle").value : null, "0");',
  '    closeModal();',
  '',
  '    /* ---- 保存巡查周期：改完真的能落库，且到期日立刻跟着变 ---- */',
  '    editPlace("pG");',
  '    await sleep(150);',
  '    var cySel = document.getElementById("f-cycle");',
  '    cySel.value = "1";',
  '    document.getElementById("savePlace").click();',
  '    await sleep(800);',
  '    var pg = places.filter(function (p) { return p.id === "pG"; })[0];',
  '    eq("老数据把周期改成「每月」保存后 cycle = 1", pg ? pg.cycle : null, 1);',
  '    view = "ledger"; dueFilter = ""; render();',
  '    await sleep(150);',
  '    var cg2 = dueCell("G老数据店");',
  '    eq("改周期后到期日立刻变为 2026-03-10，逾期 71 天（2/10 + 1 月，今天 5/20，手算）",',
  '      cg2 ? cg2.innerText.replace(/\\s+/g, " ").trim() : null, "2026-03-10 逾期 71 天");',
  '    var csv2 = placesCSV().split("\\r\\n").filter(function (l) { return l.indexOf("G老数据店") > -1; })[0].split(",");',
  '    eq("导出 CSV 里 G 的周期同步变成「每月」", csv2[11], "每月");',
  '',

  '    var danger = "<img src=x onerror=\\"window.__xss=1\\">";',
  '    places.push({ id: "pXss", name: danger, address: danger, cycle: 3, createdAt: "2026-02-10T00:00" });',
  '    render();',
  '    await sleep(120);',
  '    ok("场所名里的 HTML 不会被执行（new 加的那行没有注入 img 元素）",',
  '      document.querySelectorAll("#ledgerTable img").length === 0 && !window.__xss);',
  '    places.pop();',
  '    render();',
  '    await sleep(80);',
  '  } catch (e) {',
  '    out.push({ r: "FAIL", name: "脚本异常", extra: e && e.message ? e.message : String(e) });',
  '  }',
  '  console.error("RESULTS::" + JSON.stringify(out));',
  '  return "done";',
  '})()'
].join('\n');


fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

/* ---------- 启动 ---------- */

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
  for (let attempt = 1; attempt <= 4 && !results; attempt += 1) {
    console.log('第 ' + attempt + ' 次启动窗口…');
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
    if (!results) {
      try { fs.unlinkSync(path.join(CFG, 'startup.log')); } catch (e) { /* 忽略 */ }
    }
  }

  let pass = 0;
  const fails = [];
  console.log('\n===== C 组：界面与口径一致性 =====');
  if (!results) {
    console.log('没有拿到结果。进程输出：\n' + lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-3000));
    process.exit(1);
  }
  results.forEach((x) => {
    if (x.r === 'PASS') { pass += 1; console.log('  ✓ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
    else { fails.push(x); console.log('  ✗ ' + x.name + (x.extra ? '  → ' + x.extra : '')); }
  });

  // 磁盘侧：除了主动改的那一家周期，其它数据必须一字未变
  const afterDoc = JSON.parse(fs.readFileSync(path.join(DATA, 'data.json'), 'utf8'));
  const stripObj = (o, keys) => {
    const c = Object.assign({}, o);
    keys.forEach((k) => delete c[k]);
    return c;
  };
  function check(name, cond, extra) {
    if (cond) { pass += 1; console.log('  ✓ ' + name); } else { fails.push({ name, extra }); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
  }
  const otherPlaces = afterDoc.places.filter((p) => p.id !== 'pG');
  const othersOk = otherPlaces.length === 7 && otherPlaces.every((p) => {
    const orig = PLACES.filter((x) => x.id === p.id)[0];
    return JSON.stringify(stripObj(p, ['updatedAt'])) === JSON.stringify(orig);
  });
  check('磁盘上其余 7 家场所一个字段都没被改动（含无 cycle 的老数据、cycle 为字符串的脏数据）',
    othersOk, 'count=' + afterDoc.places.length);

  const recordsOk = afterDoc.records.length === RECORDS.length &&
    afterDoc.records.every((r, i) => JSON.stringify(stripObj(r, ['updatedAt'])) === JSON.stringify(RECORDS[i]));
  check('磁盘上 7 条巡查记录一条都没被改动', recordsOk);

  const pgDisk = afterDoc.places.filter((p) => p.id === 'pG')[0];
  const pgOrig = PLACES.filter((p) => p.id === 'pG')[0];
  const pgKeep = !!pgDisk && Object.keys(pgOrig).every((k) => JSON.stringify(pgDisk[k]) === JSON.stringify(pgOrig[k]));
  check('磁盘上 pG 原有字段全部保留，只多了 cycle=1（编辑表单会补空串字段，无数据损失）',
    pgKeep && pgDisk.cycle === 1, pgDisk ? 'cycle=' + JSON.stringify(pgDisk.cycle) + ' 原字段保留=' + pgKeep : '没找到');
  check('数据结构版本仍是 2（这次没改 SCHEMA_VERSION，也不该触发迁移）', afterDoc.version === 2, 'version=' + afterDoc.version);

  console.log('\n' + '='.repeat(52));
  console.log('C 组：' + pass + ' 通过 / ' + fails.length + ' 失败  （截图 ' + path.join(TMP, 'shot.png') + '）');
  if (fails.length) {
    console.log('\n失败明细：');
    fails.forEach((f) => console.log('  ✗ ' + f.name + (f.extra ? '  → ' + f.extra : '')));
    process.exit(1);
  }
  console.log('全部通过');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
