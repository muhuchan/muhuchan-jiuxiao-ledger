/**
 * 隐患闭环的界面层验收脚本（启动真实 Electron 窗口，做完事自动退出）
 *
 * 用法：node test/fix.test.js
 * 覆盖：问题→待整改→已整改→已复查 三级状态、整改期限与逾期判断、
 *       老数据（没有 fixState 字段）的兼容推断、场所台账徽标、巡查记录页筛选与快捷按钮、
 *       统计页隐患台账排序、表单读写、CSV 新增的四列。
 *
 * 全程在系统临时目录里跑，不碰 D:\社区台账 的真实数据。
 *
 * 关键点：脚本把 dueTodayOverride 固定成 2026-11-24，
 * 所以「逾期 4 天」这类文案是写死的常量，跑到哪天结果都一样。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TODAY = '2026-11-24';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-fix-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

/* ---------- 夹具 ---------- */
/*
 * 今天 = 2026-11-24。四家场所、七条巡查记录：
 *   p1 消防通道堵的超市：r1 逾期未改（期限 11-20，逾期 4 天）、r2 已整改、r6 老数据待整改 → 未闭环 2
 *   p2 灭火器过期的餐馆：r3 待整改（没设期限）、r7 老数据已整改（rectify 有字）→ 未闭环 1
 *   p3 一切正常的旅馆：r4 无问题 → 不是隐患
 *   p4 复查完的网吧：r5 已复查 → 闭环，台账显示绿徽标
 *
 * 全库隐患 6 条：待整改 3（其中逾期 1）｜已整改 2｜已复查 1
 */
const PLACES = [
  { id: 'p1', name: '消防通道堵的超市', address: '测试路 1 号', licenseName: '畅通超市', licenseAddress: '测试路 1 号',
    legalPerson: '赵一', phone: '13900000001', type: '小商店', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' },
  { id: 'p2', name: '灭火器过期的餐馆', address: '测试路 2 号', licenseName: '好味餐馆', licenseAddress: '测试路 2 号',
    legalPerson: '钱二', phone: '13900000002', type: '小餐饮', remark: '', photos: [], cycle: 1, createdAt: '2026-01-05T09:00' },
  { id: 'p3', name: '一切正常的旅馆', address: '测试路 3 号', licenseName: '安捷旅馆', licenseAddress: '测试路 3 号',
    legalPerson: '孙三', phone: '13900000003', type: '小旅馆', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' },
  { id: 'p4', name: '复查完的网吧', address: '测试路 4 号', licenseName: '星网网吧', licenseAddress: '测试路 4 号',
    legalPerson: '李四', phone: '13900000004', type: '小网吧', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' }
];

const RECORDS = [
  // 逾期未改：期限 11-20，今天 11-24
  { id: 'r1', placeId: 'p1', placeName: '消防通道堵的超市', address: '测试路 1 号', time: '2026-11-10T09:00',
    inspector: '张三', content: '疏散通道畅通', problem: '疏散通道堆货', rectify: '',
    fixState: 'pending', fixDue: '2026-11-20', photos: [] },
  // 已整改（新字段）
  { id: 'r2', placeId: 'p1', placeName: '消防通道堵的超市', address: '测试路 1 号', time: '2026-09-15T09:00',
    inspector: '张三', content: '消防设施完好', problem: '灭火器压力不足', rectify: '已更换两个灭火器',
    fixState: 'done', fixDue: '2026-09-30', fixAt: '2026-09-20', photos: [] },
  // 待整改，没设期限 → 不逾期
  { id: 'r3', placeId: 'p2', placeName: '灭火器过期的餐馆', address: '测试路 2 号', time: '2026-11-18T10:00',
    inspector: '李四', content: '消防设施完好', problem: '灭火器过期', rectify: '',
    fixState: 'pending', fixDue: '', photos: [] },
  // 无问题 → 不是隐患
  { id: 'r4', placeId: 'p3', placeName: '一切正常的旅馆', address: '测试路 3 号', time: '2026-11-19T15:00',
    inspector: '王五', content: '证照齐全有效', problem: '', rectify: '', photos: [] },
  // 已复查（全流程走完）
  { id: 'r5', placeId: 'p4', placeName: '复查完的网吧', address: '测试路 4 号', time: '2026-10-01T09:00',
    inspector: '张三', content: '用电用气安全', problem: '电线裸露', rectify: '已穿管整改',
    fixState: 'recheck', fixAt: '2026-10-05', recheckAt: '2026-10-12', photos: [] },
  // 老数据：没有 fixState、整改情况为空 → 推断待整改
  { id: 'r6', placeId: 'p1', placeName: '消防通道堵的超市', address: '测试路 1 号', time: '2026-08-01T09:00',
    inspector: '张三', content: '消防设施完好', problem: '应急灯不亮', rectify: '', photos: [] },
  // 老数据：没有 fixState，但整改情况写了字 → 推断已整改
  { id: 'r7', placeId: 'p2', placeName: '灭火器过期的餐馆', address: '测试路 2 号', time: '2026-08-01T10:00',
    inspector: '李四', content: '食品卫生达标', problem: '后厨卫生差', rectify: '已清扫并整改', photos: [] }
];

function writeFixtures() {
  fs.writeFileSync(
    path.join(DATA, 'data.json'),
    JSON.stringify({ version: 2, createdAt: '2026-01-05T08:00', places: PLACES, records: RECORDS }, null, 2),
    'utf8'
  );
  fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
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
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: extra || '' });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function txt(el) { return (el && el.innerText ? el.innerText : '').replace(/\\u00a0/g, ' '); }
  function flat(s) { return String(s || '').replace(/\\s+/g, ''); }
  function recOf(id) {
    for (var i = 0; i < records.length; i++) if (records[i].id === id) return records[i];
    return null;
  }
  function rowOf(name) {
    var trs = document.querySelectorAll('#ledgerTable tbody tr');
    for (var i = 0; i < trs.length; i++) {
      if (txt(trs[i]).indexOf(name) > -1) return trs[i];
    }
    return null;
  }
  // 场所台账「最近巡查」是第 10 列（0 是勾选框）
  function lastCell(name) {
    var tr = rowOf(name);
    return tr ? tr.querySelectorAll('td')[10] : null;
  }
  function cards() { return Array.prototype.slice.call(document.querySelectorAll('#view .rec')); }
  function cardOf(name) {
    var list = cards();
    for (var i = 0; i < list.length; i++) {
      if (txt(list[i]).indexOf(name) > -1) return list[i];
    }
    return null;
  }

  try {
    dueTodayOverride = '${TODAY}';
    await load();
    await sleep(200);

    /* ================= A. 纯逻辑 ================= */
    var p1 = { id: 'p1', name: 'a' };

    var f0 = fixInfo({ problem: '', rectify: '' });
    ok('A1 「问题描述」为空 → 不是隐患', f0.has === false && f0.state === '', JSON.stringify(f0));

    var f1 = fixInfo({ problem: '灯不亮', rectify: '' });
    ok('A2 老数据没有 fixState、整改情况为空 → 推断为待整改',
       f1.has === true && f1.state === 'pending' && f1.label === '待整改', JSON.stringify(f1));

    var f2 = fixInfo({ problem: '灯不亮', rectify: '已换灯管' });
    ok('A3 老数据整改情况有字 → 推断为已整改',
       f2.has === true && f2.state === 'done' && f2.label === '已整改', JSON.stringify(f2));

    var f3 = fixInfo({ problem: '灯不亮', rectify: '', fixState: 'recheck' });
    ok('A4 fixState=recheck → 已复查', f3.state === 'recheck' && f3.label === '已复查', JSON.stringify(f3));

    var f4 = fixInfo({ problem: '灯不亮', fixState: 'pending', fixDue: '2026-11-20' });
    ok('A5 期限 11-20、今天 11-24 → 逾期 4 天', f4.over === true && f4.overDays === 4, JSON.stringify(f4));

    var f5 = fixInfo({ problem: '灯不亮', fixState: 'pending', fixDue: '2026-11-24' });
    ok('A6 期限就是今天 → 不算逾期', f5.over === false && f5.overDays === 0, JSON.stringify(f5));

    var f6 = fixInfo({ problem: '灯不亮', fixState: 'pending', fixDue: '2026-11-25' });
    ok('A7 期限明天 → 不算逾期', f6.over === false, JSON.stringify(f6));

    var f7 = fixInfo({ problem: '灯不亮', fixState: 'done', fixDue: '2026-11-01' });
    ok('A8 已整改的记录即使过了期限也不算逾期（不然历史问题一直挂在逾期里）',
       f7.state === 'done' && f7.over === false && f7.open === false, JSON.stringify(f7));

    var f8 = fixInfo({ problem: '灯不亮', fixState: 'pending', fixDue: '乱七八糟' });
    ok('A9 期限是脏值时当作没填，不崩、不误判逾期',
       f8.dueStr === '' && f8.over === false, JSON.stringify(f8));

    var f9 = fixInfo({ problem: '   ', rectify: '' });
    ok('A10 问题描述只有空格 → 不算隐患', f9.has === false, JSON.stringify(f9));

    var f10 = fixInfo({ problem: '灯不亮', rectify: '', fixState: '瞎写的值' });
    ok('A11 fixState 是脏值 → 退回按整改情况推断', f10.state === 'pending', JSON.stringify(f10));

    var f11 = fixInfo({ problem: '灯不亮', fixState: 'pending', fixDue: '2026-11-20T00:00:00.000Z' });
    ok('A12 期限带时区的 ISO 串也能解析（按本地日期，不差一天）',
       f11.dueStr === '2026-11-20', f11.dueStr);

    var fs1 = fixStats();
    ok('A13 全库隐患统计：共 6 条', fs1.total === 6, JSON.stringify(fs1));
    ok('A14 全库隐患统计：待整改 3 / 逾期 1', fs1.open === 3 && fs1.over === 1, JSON.stringify(fs1));
    ok('A15 全库隐患统计：已整改 2 / 已复查 1', fs1.done === 2 && fs1.recheck === 1, JSON.stringify(fs1));

    /* ================= B. 场所台账徽标 ================= */
    view = 'ledger';
    render();
    await sleep(400);

    var headN = document.querySelectorAll('#ledgerTable thead th').length;
    ok('B1 台账仍然是 13 列（没有偷偷加列把布局撑爆）', headN === 13, 'th=' + headN);

    var c1 = lastCell('消防通道堵的超市');
    ok('B2 有 2 条未闭环隐患 → 显示「待整改 2 条」',
       !!c1 && flat(txt(c1)).indexOf('待整改2条') > -1, c1 ? txt(c1) : '没找到这一行');
    ok('B3 待整改徽标是红色', !!(c1 && c1.querySelector('.badge.red')), c1 ? c1.innerHTML : '');

    var c2 = lastCell('灭火器过期的餐馆');
    ok('B4 只有 1 条未闭环 → 显示「待整改」不带条数',
       !!c2 && flat(txt(c2)).indexOf('待整改') > -1 && flat(txt(c2)).indexOf('待整改1条') === -1,
       c2 ? txt(c2) : '没找到这一行');

    var c3 = lastCell('一切正常的旅馆');
    ok('B5 没有隐患的场所不挂任何徽标', !!c3 && !c3.querySelector('.badge'), c3 ? c3.innerHTML : '');

    var c4 = lastCell('复查完的网吧');
    ok('B6 隐患已复查 → 显示蓝色「已复查」徽标',
       !!(c4 && c4.querySelector('.badge')) && !c4.querySelector('.badge.red') &&
       flat(txt(c4)).indexOf('已复查') > -1,
       c4 ? c4.innerHTML : '');

    var allLedger = txt(document.getElementById('ledgerTable'));
    ok('B7 旧文案「有问题」已经不再出现', allLedger.indexOf('有问题') === -1, allLedger.slice(0, 80));

    /* ================= C. 巡查记录页：筛选 + 汇总 ================= */
    view = 'records';
    recFixFilter = '';
    render();
    await sleep(350);

    ok('C1 记录页有隐患筛选下拉', !!document.getElementById('recFixFilter'));
    // 合并验收补上了「有问题（不分状态）」这一项，选项数从 6 变 7（旧数据口径不变）
    ok('C2 下拉有 7 个选项（含「有问题」）', document.querySelectorAll('#recFixFilter option').length === 7,
       'n=' + document.querySelectorAll('#recFixFilter option').length);
    ok('C3 默认显示 7 条记录', cards().length === 7, 'n=' + cards().length);

    var sumTxt = flat(txt(document.querySelector('#view .toolbar')));
    ok('C4 汇总显示待整改 3', sumTxt.indexOf('待整改3') > -1, sumTxt);
    ok('C5 汇总显示其中逾期 1', sumTxt.indexOf('其中逾期1') > -1, sumTxt);
    ok('C6 汇总显示已整改 2', sumTxt.indexOf('已整改2') > -1, sumTxt);
    ok('C7 汇总显示已复查 1', sumTxt.indexOf('已复查1') > -1, sumTxt);

    var cOver = cardOf('疏散通道堆货');
    ok('C8 逾期卡片的徽标写「待整改 · 逾期 4 天」',
       !!cOver && flat(txt(cOver)).indexOf('待整改·逾期4天') > -1, cOver ? txt(cOver).slice(0, 60) : '没找到');
    ok('C9 逾期卡片显示整改期限 2026-11-20 并标红',
       !!(cOver && cOver.innerHTML.indexOf('2026-11-20') > -1),
       cOver ? cOver.innerHTML.slice(0, 200) : '');
    ok('C10 逾期卡片有「标记已整改」按钮',
       !!(cOver && cOver.querySelector('[data-act="fix-mark"][data-state="done"]')));

    var cDone = cardOf('灭火器压力不足');
    ok('C11 已整改卡片有「标记已复查」按钮',
       !!(cDone && cDone.querySelector('[data-act="fix-mark"][data-state="recheck"]')));
    ok('C12 已整改卡片没有「标记已整改」按钮',
       !!(cDone && !cDone.querySelector('[data-act="fix-mark"][data-state="done"]')));

    var cRe = cardOf('电线裸露');
    ok('C13 已复查卡片两个快捷按钮都不出现',
       !!(cRe && !cRe.querySelector('[data-act="fix-mark"]')), cRe ? cRe.innerHTML.slice(-260) : '');

    var cNone = cardOf('证照齐全有效');
    ok('C14 无问题的卡片不挂隐患徽标',
       !!(cNone && !cNone.querySelector('.badge')), cNone ? cNone.innerHTML.slice(0, 200) : '');

    /* --- 筛选 --- */
    async function pickFix(v) {
      var sel = document.getElementById('recFixFilter');
      sel.value = v;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(300);
    }
    await pickFix('open');
    ok('C15 筛「仅待整改」→ 3 条', cards().length === 3, 'n=' + cards().length);
    await pickFix('over');
    ok('C16 筛「仅逾期未改」→ 1 条', cards().length === 1, 'n=' + cards().length);
    ok('C17 剩下的就是逾期那条', cards().length === 1 && txt(cards()[0]).indexOf('疏散通道堆货') > -1,
       cards().length ? txt(cards()[0]).slice(0, 40) : '');
    await pickFix('done');
    ok('C18 筛「仅已整改」→ 2 条（含老数据推断的那条）', cards().length === 2, 'n=' + cards().length);
    await pickFix('recheck');
    ok('C19 筛「仅已复查」→ 1 条', cards().length === 1, 'n=' + cards().length);
    await pickFix('none');
    ok('C20 筛「仅无问题」→ 1 条', cards().length === 1, 'n=' + cards().length);
    await pickFix('');

    /* --- 点汇总里的链接也能筛，再点一次取消 --- */
    var linkOpen = document.querySelector('#view [data-act="rec-fix-filter"][data-fix="open"]');
    ok('C21 汇总里的「待整改」是可点的链接', !!linkOpen);
    if (linkOpen) {
      linkOpen.click();
      await sleep(300);
      ok('C22 点链接后只剩 3 条待整改', cards().length === 3, 'n=' + cards().length);
      var again = document.querySelector('#view [data-act="rec-fix-filter"][data-fix="open"]');
      if (again) again.click();
      await sleep(300);
      ok('C23 再点一次取消筛选，恢复 7 条', cards().length === 7, 'n=' + cards().length);
    }

    /* ================= D. 快捷闭环操作 ================= */
    var btnDone = document.querySelector('#view [data-act="fix-mark"][data-id="r1"]');
    ok('D1 逾期那条的「标记已整改」按钮找得到', !!btnDone);
    if (btnDone) {
      btnDone.click();
      await sleep(600);

      var r1 = recOf('r1');
      ok('D2 点完 fixState 变成 done', !!r1 && r1.fixState === 'done', r1 ? r1.fixState : '记录没了');
      ok('D3 完成日自动记成今天 2026-11-24', !!r1 && r1.fixAt === '${TODAY}', r1 ? r1.fixAt : '');

      var persisted = await getAll('records');
      var pr1 = persisted.filter(function (x) { return x.id === 'r1'; })[0];
      ok('D4 新字段真的写进存储了（重新读一遍还在）', !!pr1 && pr1.fixState === 'done', JSON.stringify(pr1 || {}));

      ok('D5 原来填的整改期限没被冲掉', !!r1 && r1.fixDue === '2026-11-20', r1 ? r1.fixDue : '');
      ok('D6 照片等其它字段也没被动', !!r1 && Array.isArray(r1.photos) && r1.inspector === '张三',
         r1 ? r1.inspector : '');

      var cAfter = cardOf('疏散通道堆货');
      ok('D7 列表里这条立刻变成绿色「已整改」',
         !!(cAfter && cAfter.querySelector('.badge.ok')), cAfter ? cAfter.innerHTML.slice(0, 160) : '没找到');

      var fs2 = fixStats();
      ok('D8 待整改数从 3 降到 2', fs2.open === 2, JSON.stringify(fs2));
      ok('D9 逾期数从 1 降到 0', fs2.over === 0, JSON.stringify(fs2));
    }

    // 台账徽标跟着更新：p1 原来两条未闭环，现在剩一条
    view = 'ledger';
    render();
    await sleep(300);
    var c1b = lastCell('消防通道堵的超市');
    ok('D10 台账徽标从「待整改 2 条」变成「待整改」',
       !!c1b && flat(txt(c1b)).indexOf('待整改') > -1 && flat(txt(c1b)).indexOf('待整改2条') === -1,
       c1b ? txt(c1b) : '');

    /* --- 已整改 → 已复查 --- */
    view = 'records';
    recFixFilter = '';
    render();
    await sleep(300);
    var btnRe = document.querySelector('#view [data-act="fix-mark"][data-id="r2"]');
    ok('D11 已整改那条有「标记已复查」按钮', !!btnRe);
    if (btnRe) {
      btnRe.click();
      await sleep(600);
      var r2 = recOf('r2');
      ok('D12 fixState 变成 recheck', !!r2 && r2.fixState === 'recheck', r2 ? r2.fixState : '');
      ok('D13 原有的完成日 2026-09-20 不被覆盖', !!r2 && r2.fixAt === '2026-09-20', r2 ? r2.fixAt : '');
      ok('D14 复查日自动补成今天', !!r2 && r2.recheckAt === '${TODAY}', r2 ? r2.recheckAt : '');
      var fs3 = fixStats();
      ok('D15 已复查数从 1 增到 2', fs3.recheck === 2, JSON.stringify(fs3));
    }

    /* ================= E. 统计页 ================= */
    statFixScope = 'open';
    view = 'stats';
    render();
    await sleep(400);

    var cards2 = document.querySelectorAll('.stat-grid .stat');
    var warnCard = null;
    for (var i = 0; i < cards2.length; i++) {
      if (txt(cards2[i]).indexOf('待整改隐患') > -1) warnCard = cards2[i];
    }
    ok('E1 统计卡片改名为「待整改隐患」', !!warnCard, txt(document.querySelector('.stat-grid')).slice(0, 120));
    ok('E2 卡片数字是 2（第 D 步刚改掉一条）',
       !!warnCard && txt(warnCard).indexOf('2') > -1, warnCard ? txt(warnCard) : '');

    var stTxt = txt(document.querySelector('#view .card'));
    ok('E3 隐患台账标题存在', stTxt.indexOf('隐患台账') > -1, stTxt.slice(0, 80));
    ok('E4 说明里写清共 6 条隐患', flat(stTxt).indexOf('共6条隐患') > -1, flat(stTxt).slice(0, 120));
    ok('E5 说明里标出逾期数已归零（刚改完）', flat(stTxt).indexOf('其中逾期') === -1, flat(stTxt).slice(0, 120));

    var stRows = document.querySelectorAll('#view table tbody tr');
    ok('E6 「未闭环」范围下只剩 2 行待整改', stRows.length === 2, 'rows=' + stRows.length);

    var scopeAll = document.querySelector('[data-act="stat-fix-scope"][data-scope="all"]');
    ok('E7 有「全部隐患」切换按钮', !!scopeAll);
    if (scopeAll) {
      scopeAll.click();
      await sleep(350);
      var stRows2 = document.querySelectorAll('#view table tbody tr');
      ok('E8 切到「全部隐患」→ 6 行', stRows2.length === 6, 'rows=' + stRows2.length);
      // 排序规则：逾期 > 待整改 > 已闭环。走到这里逾期那条已经在 D 步改完了，
      // 所以前两行应该是剩下的两条待整改，已闭环的排到最后。
      var firstRow = stRows2[0] ? txt(stRows2[0]) : '';
      var lastRow = stRows2[stRows2.length - 1] ? txt(stRows2[stRows2.length - 1]) : '';
      ok('E9 未闭环的排最前面（第一行是待整改）', firstRow.indexOf('待整改') > -1, firstRow.slice(0, 60));
      ok('E10 已闭环的排最后面', /已整改|已复查/.test(lastRow), lastRow.slice(0, 60));
      ok('E11 统计表单有 6 列（时间/场所/问题/期限/状态/操作）',
         document.querySelectorAll('#view table thead th').length === 6,
         'th=' + document.querySelectorAll('#view table thead th').length);
      var headTxt = txt(document.querySelector('#view table thead'));
      ok('E12 表头有「整改期限」和「状态」',
         headTxt.indexOf('整改期限') > -1 && headTxt.indexOf('状态') > -1, headTxt);
      ok('E13 每行都有状态徽标',
         document.querySelectorAll('#view table tbody .badge').length === 6,
         'n=' + document.querySelectorAll('#view table tbody .badge').length);
    }

    /* ================= F. 表单读写 ================= */
    view = 'records';
    render();
    await sleep(250);
    openRecordForm('r3');
    await sleep(300);

    ok('F1 表单里有整改状态下拉', !!document.getElementById('f-fixstate'));
    ok('F2 表单里有整改期限输入框', !!document.getElementById('f-fixdue'));
    ok('F3 打开待整改的记录，下拉默认选中 pending',
       !!document.getElementById('f-fixstate') && document.getElementById('f-fixstate').value === 'pending',
       document.getElementById('f-fixstate') ? document.getElementById('f-fixstate').value : '没找到');
    ok('F4 状态下拉只有三个选项（待整改/已整改/已复查）',
       document.querySelectorAll('#f-fixstate option').length === 3,
       'n=' + document.querySelectorAll('#f-fixstate option').length);

    // 填一个期限，选「已整改」，保存
    document.getElementById('f-fixdue').value = '2026-11-28';
    document.getElementById('f-fixstate').value = 'done';
    document.getElementById('saveRecord').click();
    await sleep(800);

    var r3 = recOf('r3');
    ok('F5 保存后状态下拉的值落盘（done）', !!r3 && r3.fixState === 'done', r3 ? r3.fixState : '');
    ok('F6 整改期限落盘 2026-11-28', !!r3 && r3.fixDue === '2026-11-28', r3 ? r3.fixDue : '');
    ok('F7 选「已整改」自动补完成日', !!r3 && r3.fixAt === '${TODAY}', r3 ? r3.fixAt : '');
    ok('F8 弹窗保存后自动关闭', document.getElementById('modal').style.display !== 'block',
       document.getElementById('modal').style.display);

    // 打开一条老数据（无 fixState），默认值应该按整改情况推断成 done
    openRecordForm('r7');
    await sleep(300);
    ok('F9 老数据（整改情况有字）打开表单默认选中「已整改」',
       document.getElementById('f-fixstate').value === 'done',
       document.getElementById('f-fixstate').value);
    // 把问题清空再保存，隐患字段应该被一起清掉
    document.getElementById('f-problem').value = '';
    document.getElementById('saveRecord').click();
    await sleep(800);

    var r7 = recOf('r7');
    ok('F10 把问题清空保存后，fixState 一起清空', !!r7 && !r7.fixState, r7 ? JSON.stringify(r7.fixState) : '');
    ok('F11 整改期限也清空', !!r7 && !r7.fixDue, r7 ? JSON.stringify(r7.fixDue) : '');
    ok('F12 整改完成日也清空', !!r7 && !r7.fixAt, r7 ? JSON.stringify(r7.fixAt) : '');
    ok('F13 这条记录不再算隐患（总数从 6 降 5）', fixStats().total === 5, JSON.stringify(fixStats()));

    /* ================= G. 场所详情弹窗 ================= */
    openDetail('p1');
    await sleep(350);
    var modalTxt = txt(document.getElementById('modal'));
    ok('G1 详情弹窗里有「待整改」徽标', modalTxt.indexOf('待整改') > -1, modalTxt.slice(0, 100));
    ok('G2 详情里每条隐患记录都有状态徽标',
       document.querySelectorAll('#modal .badge.ok, #modal .badge.red').length >= 2,
       'n=' + document.querySelectorAll('#modal .badge.ok, #modal .badge.red').length);

    var detailBtn = document.querySelector('#modal [data-act="fix-mark"][data-id="r6"]');
    ok('G3 详情里未闭环的记录有「标记已整改」按钮', !!detailBtn);
    if (detailBtn) {
      detailBtn.click();
      await sleep(800);
      var r6 = recOf('r6');
      ok('G4 详情弹窗里点标记也能生效', !!r6 && r6.fixState === 'done', r6 ? r6.fixState : '');
      var modalTxt2 = txt(document.getElementById('modal'));
      ok('G5 点完弹窗自动重开，状态已经变了（绿色已整改）',
         !!(document.querySelector('#modal .badge.ok')), modalTxt2.slice(0, 100));
    }
    closeModal();
    await sleep(200);

    /* ================= H. CSV 导出 ================= */
    var csv = recordsCSV();
    var headLine = csv.split('\\r\\n')[0].replace(/^\\uFEFF/, '');
    var cols = headLine.split(',');
    ok('H1 CSV 表头末尾追加了「隐患状态」', cols[cols.length - 4] === '隐患状态', headLine);
    ok('H2 后面依次是整改期限/整改完成日/复查日',
       cols[cols.length - 3] === '整改期限' && cols[cols.length - 2] === '整改完成日' &&
       cols[cols.length - 1] === '复查日', headLine);
    ok('H3 原有前 9 列表头没动',
       cols.slice(0, 9).join(',') === '序号,场所,地点,巡查时间,巡查人,巡查内容,问题描述,整改情况,照片数',
       cols.slice(0, 9).join(','));
    ok('H4 CSV 共 13 列', cols.length === 13, 'n=' + cols.length);
    ok('H5 已闭环的记录在 CSV 里能查到状态文字', csv.indexOf('已整改') > -1 || csv.indexOf('已复查') > -1,
       csv.slice(0, 200));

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

    let stderr = '';
    child.stdout.on('data', (d) => (stderr += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch (e) {
        /* 忽略 */
      }
    }, 90000);

    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

function readResults() {
  const logPath = path.join(CFG, 'startup.log');
  if (!fs.existsSync(logPath)) return null;
  const text = fs.readFileSync(logPath, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) return null;
  try {
    return JSON.parse(m[1]);
  } catch (e) {
    return null;
  }
}

(async function main() {
  console.log('临时目录：' + TMP);
  let results = null;
  let lastLog = '';

  for (let attempt = 1; attempt <= 3 && !results; attempt += 1) {
    console.log('\n第 ' + attempt + ' 次启动窗口…');
    writeFixtures();
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
  }

  console.log('\n===== 隐患闭环断言 =====');
  let pass = 0;
  let fail = 0;
  if (!results) {
    console.log('没有拿到结果，进程输出：');
    console.log(lastLog.slice(0, 3000));
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log('\n启动日志：\n' + fs.readFileSync(p, 'utf8').slice(-3000));
    process.exit(1);
  }

  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1;
    else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });

  console.log('\n' + '='.repeat(52));
  console.log(`结果：${pass} 通过 / ${fail} 失败`);

  if (fdExists(path.join(TMP, 'shot.png'))) {
    console.log('截图：' + path.join(TMP, 'shot.png'));
  }

  if (fail) {
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch (e) {
    /* 忽略 */
  }
})();

function fdExists(p) {
  try {
    return fs.existsSync(p);
  } catch (e) {
    return false;
  }
}
