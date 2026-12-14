/**
 * 「增量合并」独立验收脚本（启动真实 Electron 窗口，做完事自动退出）
 *
 * 用法：node test/merge.test.js   /   npm run test:merge
 *
 * 覆盖 UPGRADE-README 第四节的 4 个新功能 + 2 个旧功能回归：
 *   A 顶部导航 9 项（含走访记录）/ 关于软件页文案与 mailto
 *   B 待办勾选完成 → 自动生成工作记录（内容、日期、隐藏字段、幂等、取消不删）
 *   C 场所台账三个新筛选 + 既有 keyword / dueFilter 叠加、placeSel 清空
 *   D 巡查记录关键词 / 场所 / 隐患筛选叠加、逐字输入不丢焦点、导出跟随筛选
 *   E 旧功能回归：到期提醒、隐患闭环、CSV 列、SCHEMA_VERSION
 *   F 升级包「问题状态」5 项对照（含「有问题（不分状态）」是否可一键筛出）
 *
 * 全程在系统临时目录里跑，数据目录用 LEDGER_USER_DATA 指向临时 CFG，
 * 绝不碰 D:\社区台账 的真实数据。
 *
 * 关键点：dueTodayOverride 固定成 2026-11-24，所有「本月 / 近 3 个月 / 逾期」
 * 的期望值都是写死常量，跑到哪天结果都一样。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const TODAY = '2026-11-24';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-merge-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

/* ---------- 夹具 ---------- */
/*
 * 今天 = 2026-11-24。7 家场所、10 条巡查记录、3 条待办、0 条工作记录。
 *
 * 场所（cycle = 巡查周期月数，0 = 不提醒）：
 *   p1 兴隆超市   小商店 cycle1 最近 11-20 → 到期 12-20（正常/ok）
 *   p2 好味餐馆   小餐饮 cycle3 最近 09-15 → 到期 12-15（正常/ok）
 *   p3 安捷旅馆   小旅馆 cycle3 从未巡查 → none
 *   p4 星网网吧   小网吧 cycle3 最近 02-01 → 到期 05-01（逾期/overdue）
 *   p5 便民小卖部 小商店 cycle0 最近 11-10 → 不提醒/off
 *   p6 快客快餐   小餐饮 cycle1 最近 11-23 → 到期 12-23（正常/ok）
 *   p7 星光网吧   小网吧 cycle1 最近 10-28 → 到期 11-28（7 天内/soon）
 *
 * 巡查记录（时间倒序）：
 *   r1  p1 11-20 待整改·逾期4天（fixDue 11-20）   ← 隐患
 *   r2  p1 11-02 无问题
 *   r3  p2 09-15 已整改（灭火器）                 ← 隐患
 *   r4  p2 08-01 待整改（老数据，无 fixState）     ← 隐患
 *   r5  p4 02-01 已复查（电线裸露）               ← 隐患
 *   r6  p5 11-10 无问题
 *   r7  p6 10-28 待整改（灭火器过期，无期限）      ← 隐患
 *   r8  p6 11-23 无问题（p6 最近一条，整店仍有未闭环）
 *   r9  p7 10-28 无问题
 *   r10 临时巡查 11-19 无问题（关联场所已不在）
 *
 * 全库隐患 5 条：待整改 3（逾期 1）｜已整改 1｜已复查 1；无问题 5 条。
 */
const PLACES = [
  { id: 'p1', name: '兴隆超市', address: '测试路 1 号', licenseName: '畅通超市', licenseAddress: '测试路 1 号',
    legalPerson: '赵一', phone: '13900000001', type: '小商店', remark: '', photos: [], cycle: 1, createdAt: '2026-01-05T09:00' },
  { id: 'p2', name: '好味餐馆', address: '测试路 2 号', licenseName: '好味餐馆', licenseAddress: '测试路 2 号',
    legalPerson: '钱二', phone: '13900000002', type: '小餐饮', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' },
  { id: 'p3', name: '安捷旅馆', address: '测试路 3 号', licenseName: '安捷旅馆', licenseAddress: '测试路 3 号',
    legalPerson: '孙三', phone: '13900000003', type: '小旅馆', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' },
  { id: 'p4', name: '星网网吧', address: '测试路 4 号', licenseName: '星网网吧', licenseAddress: '测试路 4 号',
    legalPerson: '李四', phone: '13900000004', type: '小网吧', remark: '', photos: [], cycle: 3, createdAt: '2026-01-05T09:00' },
  { id: 'p5', name: '便民小卖部', address: '测试路 5 号', licenseName: '便民小卖部', licenseAddress: '测试路 5 号',
    legalPerson: '周五', phone: '13900000005', type: '小商店', remark: '', photos: [], cycle: 0, createdAt: '2026-01-05T09:00' },
  { id: 'p6', name: '快客快餐', address: '测试路 6 号', licenseName: '快客快餐', licenseAddress: '测试路 6 号',
    legalPerson: '吴六', phone: '13900000006', type: '小餐饮', remark: '', photos: [], cycle: 1, createdAt: '2026-01-05T09:00' },
  { id: 'p7', name: '星光网吧', address: '测试路 7 号', licenseName: '星光网吧', licenseAddress: '测试路 7 号',
    legalPerson: '郑七', phone: '13900000007', type: '小网吧', remark: '', photos: [], cycle: 1, createdAt: '2026-01-05T09:00' }
];

const RECORDS = [
  { id: 'r1', placeId: 'p1', placeName: '兴隆超市', address: '测试路 1 号', time: '2026-11-20T09:00',
    inspector: '张三', content: '消防设施完好', problem: '疏散通道堆货', rectify: '',
    fixState: 'pending', fixDue: '2026-11-20', photos: [] },
  { id: 'r2', placeId: 'p1', placeName: '兴隆超市', address: '测试路 1 号', time: '2026-11-02T10:00',
    inspector: '李四', content: '证照齐全有效', problem: '', rectify: '', photos: [] },
  { id: 'r3', placeId: 'p2', placeName: '好味餐馆', address: '测试路 2 号', time: '2026-09-15T09:00',
    inspector: '张三', content: '用电用气安全', problem: '灭火器压力不足', rectify: '已更换两个灭火器',
    fixState: 'done', fixDue: '2026-09-30', fixAt: '2026-09-20', photos: [] },
  { id: 'r4', placeId: 'p2', placeName: '好味餐馆', address: '测试路 2 号', time: '2026-08-01T10:00',
    inspector: '王五', content: '消防设施完好', problem: '应急灯不亮', rectify: '', photos: [] },
  { id: 'r5', placeId: 'p4', placeName: '星网网吧', address: '测试路 4 号', time: '2026-02-01T09:00',
    inspector: '张三', content: '用电用气安全', problem: '电线裸露', rectify: '已穿管整改',
    fixState: 'recheck', fixAt: '2026-10-05', recheckAt: '2026-10-12', photos: [] },
  { id: 'r6', placeId: 'p5', placeName: '便民小卖部', address: '测试路 5 号', time: '2026-11-10T09:00',
    inspector: '李四', content: '证照齐全有效', problem: '', rectify: '', photos: [] },
  { id: 'r7', placeId: 'p6', placeName: '快客快餐', address: '测试路 6 号', time: '2026-10-28T09:00',
    inspector: '赵六', content: '消防设施完好', problem: '灭火器过期', rectify: '',
    fixState: 'pending', fixDue: '', photos: [] },
  { id: 'r8', placeId: 'p6', placeName: '快客快餐', address: '测试路 6 号', time: '2026-11-23T09:00',
    inspector: '李四', content: '证照齐全有效', problem: '', rectify: '', photos: [] },
  { id: 'r9', placeId: 'p7', placeName: '星光网吧', address: '测试路 7 号', time: '2026-10-28T15:00',
    inspector: '王五', content: '用电用气安全', problem: '', rectify: '', photos: [] },
  { id: 'r10', placeId: 'zz-gone', placeName: '临时巡查', address: '', time: '2026-11-19T09:00',
    inspector: '张三', content: '巡查内容临时', problem: '', rectify: '', photos: [] }
];

const TODOS = [
  { id: 't1', title: '走访独居老人', note: '带慰问品', dueDate: '2026-11-24', priority: 'high',
    done: false, doneAt: '', createdAt: '2026-11-01T08:00' },
  { id: 't2', title: '整理巡查台账', note: '', dueDate: '', priority: 'normal',
    done: false, doneAt: '', createdAt: '2026-11-02T08:00' },
  { id: 't3', title: '上周已办的事', note: '旧备注', dueDate: '2026-11-01', priority: 'low',
    done: true, doneAt: '2026-11-01T10:00', createdAt: '2026-10-30T08:00' }
];

function writeFixtures() {
  fs.writeFileSync(
    path.join(DATA, 'data.json'),
    JSON.stringify({ version: 2, createdAt: '2026-01-05T08:00', places: PLACES, records: RECORDS }, null, 2),
    'utf8'
  );
  fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 2, people: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 2, logs: [] }), 'utf8');
  fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 2, todos: TODOS }), 'utf8');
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
  function html(id) { var el = document.getElementById(id); return el ? el.innerHTML : ''; }
  function sum(id) { return flat(txt(document.getElementById(id))); }
  function rows() { return document.querySelectorAll('#ledgerTable tbody tr').length; }
  function cards() { return document.querySelectorAll('#recList .rec').length; }
  function ledgerText() { return txt(document.getElementById('ledgerTable')); }
  function recText() { return txt(document.getElementById('recList')); }
  function setSel(id, v) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function setInput(id, v) {
    var el = document.getElementById(id);
    if (!el) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  function clearPlace() {
    keyword = ''; dueFilter = ''; placeTypeFilter = ''; placePatrolFilter = '';
    placeRecentFilter = ''; placeSel = {}; view = 'ledger'; render();
  }
  function clearRec() {
    recKw = ''; recPlaceFilter = ''; recFixFilter = ''; view = 'records'; render();
  }
  function todoOf(id) {
    for (var i = 0; i < todos.length; i++) if (todos[i].id === id) return todos[i];
    return null;
  }
  function logOf(id) {
    for (var i = 0; i < worklogs.length; i++) if (worklogs[i] && worklogs[i].todoId === id) return worklogs[i];
    return null;
  }
  function clickTodo(id) {
    var cb = document.querySelector('#view [data-act="todo-toggle"][data-id="' + id + '"]');
    if (cb) cb.click();
    return !!cb;
  }
  function csvRows(csv) {
    var lines = csv.replace(/^\\uFEFF/, '').split('\\r\\n');
    return lines.length - 1;
  }

  try {
    dueTodayOverride = '${TODAY}';
    await refreshInfo();
    await load();
    await sleep(250);

    /* ================= A. 顶部导航 + 关于软件 ================= */
    var navBtns = Array.prototype.slice.call(document.querySelectorAll('.nav button'));
    ok('A1 顶部导航共 9 个按钮（含走访记录）', navBtns.length === 9, 'n=' + navBtns.length);
    var labels = navBtns.map(function (b) { return txt(b).replace(/\\s/g, ''); }).join('/');
    ok('A2 9 项名称与顺序完全符合验收清单（含「走访记录」「关于软件」）',
       labels === '待办事项/工作记录/场所台账/人口台账/巡查记录/走访记录/统计/备份/关于软件', labels);
    var aboutBtn = document.querySelector('.nav button[data-view="about"]');
    ok('A3 导航里存在 data-view="about" 的按钮', !!aboutBtn);
    if (aboutBtn) aboutBtn.click();
    await sleep(80);
    ok('A4 点「关于软件」后 view 切到 about', view === 'about', view);
    ok('A5 点完该按钮高亮（.active）', !!(aboutBtn && aboutBtn.classList.contains('active')));
    var about = txt(document.getElementById('view'));
    ok('A6 关于页渲染出「作者自述」', about.indexOf('作者自述') > -1, about.slice(0, 60));
    ok('A7 作者自述写明署名「木狐禅」和制作者身份',
       about.indexOf('木狐禅') > -1 && about.indexOf('这款软件的制作者') > -1);
    ok('A8 措辞为「可以直接向我提出来」', about.indexOf('可以直接向我提出来') > -1);
    ok('A9 不再出现错句「可以向直接我提出来」', about.indexOf('可以向直接我提出来') === -1);
    var mailA = document.querySelector('#view a[href^="mailto:"]');
    // 开源版把真实邮箱换成了占位地址，断言不写死具体地址（免得把个人信息钉进测试），
    // 只校验「是合法 mailto、且链接文字与地址一致」这个用户可见的行为。
    var mailHref = mailA ? String(mailA.getAttribute('href') || '') : '';
    ok('A10 邮箱是 mailto 可点链接', !!mailA && /^mailto:[^@\s]+@[^@\s]+$/.test(mailHref), mailHref || '没找到 mailto 链接');
    var mailAddr = mailHref.replace(/^mailto:/, '');
    ok('A11 mailto 链接文字就是邮箱本身',
       !!mailA && mailAddr.length > 0 && txt(mailA).indexOf(mailAddr) > -1, mailA ? txt(mailA) : '');
    ok('A12 「功能使用说明」8 个模块标题齐全（含走访记录）',
       about.indexOf('功能使用说明') > -1 &&
       ['待办事项','工作记录','场所台账','巡查记录','走访记录','人口台账','统计','备份']
         .every(function (t) { return about.indexOf(t) > -1; }));
    ok('A13 自述完整（目的 / 共同完善 / 版本行）',
       about.indexOf('提升工作效率') > -1 && about.indexOf('让我们共同来完善这款软件') > -1 &&
       about.indexOf('版本') > -1);

    /* ================= B. 待办勾选 → 自动生成工作记录 ================= */
    view = 'todos'; todoFilter = 'done'; render();
    await sleep(80);
    ok('B1 夹具初始 3 条待办、0 条工作记录', todos.length === 3 && worklogs.length === 0,
       'todos=' + todos.length + ' logs=' + worklogs.length);
    ok('B2 生成前 todoLogOf("t1") 为空', todoLogOf('t1') === null);
    ok('B3 待办 t1 的勾选框点得到', clickTodo('t1'));
    await sleep(650);
    ok('B4 勾选后 t1.done 变成 true', !!todoOf('t1') && todoOf('t1').done === true,
       todoOf('t1') ? JSON.stringify(todoOf('t1').done) : '记录没了');
    ok('B5 恰好生成 1 条工作记录（不多不少）', worklogs.length === 1, 'logs=' + worklogs.length);
    var l1 = logOf('t1');
    ok('B6 生成的记录带隐藏字段 todoId=t1', !!l1 && l1.todoId === 't1', JSON.stringify(l1 || {}));
    ok('B7 记录 id 由 todoId 派生（并发重复触发也只覆盖不新增）',
       !!l1 && l1.id === 'todo-log-t1', l1 ? l1.id : '');
    ok('B8 日期=完成当天 ${TODAY}', !!l1 && l1.date === '${TODAY}', l1 ? l1.date : '');
    var savedOverride = dueTodayOverride;
    dueTodayOverride = '2026-01-09';
    var todayProbe = todayStr();
    dueTodayOverride = savedOverride;
    ok('B9 todayStr() 走 dueToday() 统一「今天」入口（改 override 立刻跟着变）',
       todayProbe === '2026-01-09' && todayStr() === '${TODAY}', todayProbe + ' / ' + todayStr());
    ok('B10 内容以「【待办完成】」开头', !!l1 && String(l1.content).indexOf('【待办完成】') === 0,
       l1 ? l1.content : '');
    ok('B11 内容含标题与备注，格式为「【待办完成】标题：备注」',
       !!l1 && l1.content === '【待办完成】走访独居老人：带慰问品', l1 ? l1.content : '');
    ok('B12 其余字段齐全（thought 空、createdAt/updatedAt 有值）',
       !!l1 && l1.thought === '' && !!l1.createdAt && !!l1.updatedAt);
    var persisted = await getAll('logs');
    ok('B13 记录真的落盘（重新读存储仍在，且 todoId 在）',
       persisted.length === 1 && persisted[0].todoId === 't1', JSON.stringify(persisted));
    logRange = 'day'; logAnchor = '${TODAY}'; view = 'worklog'; render();
    await sleep(80);
    ok('B14 工作记录页能看到这条「【待办完成】」', txt(document.getElementById('view')).indexOf('【待办完成】') > -1);
    view = 'todos'; todoFilter = 'done'; render();
    await sleep(80);

    ok('B15 再点一次（取消勾选）找得到勾选框', clickTodo('t1'));
    await sleep(650);
    ok('B16 取消勾选不删已生成的记录（仍在 1 条）', worklogs.length === 1, 'logs=' + worklogs.length);
    ok('B17 取消后 t1.done 回到 false', !!todoOf('t1') && todoOf('t1').done === false);
    ok('B18 再勾一次（false→true）不产生第二条（幂等）', clickTodo('t1'));
    await sleep(650);
    ok('B19 重复触发后工作记录仍只有 1 条', worklogs.length === 1 && !!logOf('t1'),
       'logs=' + worklogs.length);
    ok('B20 老数据里本来就是已完成的 t3，true→false 不生成记录', clickTodo('t3'));
    await sleep(650);
    ok('B21 t3 取消后工作记录数量不变（仍是 1 条）', worklogs.length === 1, 'logs=' + worklogs.length);
    ok('B22 无备注的 t2 也能生成记录', clickTodo('t2'));
    await sleep(650);
    var l2 = logOf('t2');
    ok('B23 无备注记录内容不带冒号：精确等于「【待办完成】整理巡查台账」',
       !!l2 && l2.content === '【待办完成】整理巡查台账', l2 ? l2.content : '');
    ok('B24 两条记录各带各自的 todoId，日期都是完成当天',
       worklogs.length === 2 && !!logOf('t1') && !!logOf('t2') &&
       logOf('t1').date === '${TODAY}' && logOf('t2').date === '${TODAY}',
       JSON.stringify(worklogs.map(function (x) { return [x.todoId, x.date]; })));

    /* ================= C. 场所台账三筛选 + 到期筛选叠加 ================= */
    clearPlace();
    await sleep(80);
    ok('C1 搜索框下新增一行三个下拉：placeType / placePatrol / placeRecent',
       !!document.getElementById('placeType') && !!document.getElementById('placePatrol') &&
       !!document.getElementById('placeRecent'));
    ok('C2 类型下拉 = 全部 + 4 种去重类型（共 5 项）',
       document.querySelectorAll('#placeType option').length === 5,
       'n=' + document.querySelectorAll('#placeType option').length);
    ok('C3 巡查状态下拉 = 全部 + 未巡查/已巡查/有未整改问题（共 4 项）',
       document.querySelectorAll('#placePatrol option').length === 4,
       'n=' + document.querySelectorAll('#placePatrol option').length);
    ok('C4 最近巡查时间下拉 = 不限 + 4 档（共 5 项）',
       document.querySelectorAll('#placeRecent option').length === 5,
       'n=' + document.querySelectorAll('#placeRecent option').length);
    ok('C5 汇总条出现「共 7 家 ｜ 当前显示 7 家」',
       sum('placeSum').indexOf('共7家') > -1 && sum('placeSum').indexOf('当前显示7家') > -1, sum('placeSum'));

    setSel('placeType', '小商店'); await sleep(60);
    ok('C6 只看「小商店」→ 2 家（p1、p5）', rows() === 2, 'rows=' + rows());
    ok('C7 汇总条「当前显示」跟着变成 2 家', sum('placeSum').indexOf('当前显示2家') > -1, sum('placeSum'));
    setSel('placeType', '小餐饮'); await sleep(60);
    ok('C8 只看「小餐饮」→ 2 家', rows() === 2, 'rows=' + rows());
    setSel('placeType', '小网吧'); await sleep(60);
    ok('C9 只看「小网吧」→ 2 家', rows() === 2, 'rows=' + rows());
    setSel('placeType', ''); await sleep(60);

    setSel('placePatrol', 'none'); await sleep(60);
    ok('C10 巡查状态「未巡查」→ 1 家（只有从未巡查的 p3）', rows() === 1, 'rows=' + rows());
    setSel('placePatrol', 'done'); await sleep(60);
    ok('C11 巡查状态「已巡查」→ 6 家（除 p3 外都有记录）', rows() === 6, 'rows=' + rows());
    setSel('placePatrol', 'pending'); await sleep(60);
    ok('C12 巡查状态「有未整改问题」→ 3 家（p1 最近一条待整改 / p2、p6 整店有未闭环）',
       rows() === 3, 'rows=' + rows());
    ok('C13 pending 口径用 fixInfo+s.open：已复查的 p4 不被误判、p5/p3 不出现',
       ledgerText().indexOf('星网网吧') === -1 && ledgerText().indexOf('便民小卖部') === -1 &&
       ledgerText().indexOf('安捷旅馆') === -1, ledgerText().slice(0, 120));
    setSel('placePatrol', ''); await sleep(60);

    setSel('placeRecent', 'month'); await sleep(60);
    ok('C14 最近巡查「本月」→ 3 家（11 月巡查过的 p1/p5/p6）', rows() === 3, 'rows=' + rows());
    setSel('placeRecent', '3m'); await sleep(60);
    ok('C15 「近 3 个月」→ 5 家（8/1 起：p1/p2/p5/p6/p7）', rows() === 5, 'rows=' + rows());
    setSel('placeRecent', '6m'); await sleep(60);
    ok('C16 「半年内」→ 5 家', rows() === 5, 'rows=' + rows());
    setSel('placeRecent', 'over'); await sleep(60);
    ok('C17 「超半年未查」→ 2 家（含从未巡查过的 p3）', rows() === 2, 'rows=' + rows());
    setSel('placeRecent', ''); await sleep(60);

    setInput('kw', '兴隆'); await sleep(60);
    ok('C18 既有 keyword 仍生效：「兴隆」→ 1 家', rows() === 1, 'rows=' + rows());
    setInput('kw', ''); await sleep(60);

    setSel('dueFilter', 'overdue'); await sleep(60);
    ok('C19 既有到期筛选「仅逾期」→ 1 家（p4）', rows() === 1, 'rows=' + rows());
    setSel('dueFilter', 'soon'); await sleep(60);
    ok('C20 既有到期筛选「仅 7 天内到期」→ 1 家（p7）', rows() === 1, 'rows=' + rows());
    setSel('dueFilter', 'none'); await sleep(60);
    ok('C21 既有到期筛选「仅未巡查」→ 1 家（p3）', rows() === 1, 'rows=' + rows());
    setSel('dueFilter', 'ok'); await sleep(60);
    ok('C22 既有到期筛选「仅正常」→ 3 家', rows() === 3, 'rows=' + rows());
    setSel('dueFilter', ''); await sleep(60);

    setSel('placeType', '小网吧'); setSel('dueFilter', 'overdue'); await sleep(60);
    ok('C23 新「类型」× 旧「到期」叠加 → 只剩 p4（1 家）', rows() === 1 && ledgerText().indexOf('星网网吧') > -1,
       'rows=' + rows());
    setSel('placeType', ''); setSel('dueFilter', '');
    setInput('kw', '网吧'); setSel('placeRecent', 'over'); await sleep(60);
    ok('C24 旧「keyword」× 新「最近巡查时间」叠加 → 只剩 p4（1 家）',
       rows() === 1 && ledgerText().indexOf('星网网吧') > -1, 'rows=' + rows());
    setInput('kw', ''); setSel('placeRecent', '');
    setSel('placePatrol', 'pending'); setSel('placeRecent', 'month'); await sleep(60);
    ok('C25 新「巡查状态」× 新「最近巡查时间」叠加 → 2 家（p1、p6）', rows() === 2, 'rows=' + rows());
    setSel('placePatrol', ''); setSel('placeRecent', '');
    setInput('kw', '星网'); setSel('placeType', '小网吧'); setSel('placePatrol', 'done');
    setSel('placeRecent', 'over'); setSel('dueFilter', 'overdue'); await sleep(60);
    ok('C26 五个条件全叠加（keyword+类型+巡查状态+时间+到期）→ 1 家 p4',
       rows() === 1 && ledgerText().indexOf('星网网吧') > -1, 'rows=' + rows());
    setInput('kw', ''); setSel('placeType', ''); setSel('placePatrol', '');
    setSel('placeRecent', ''); setSel('dueFilter', ''); await sleep(60);

    setSel('placeType', '小商店'); await sleep(60);
    var cb1 = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cb1) cb1.click();
    await sleep(60);
    var selBefore = selectedPlaces().length;
    setSel('placeType', '小餐饮'); await sleep(60);
    ok('C27 切换「类型」筛选会清空 placeSel（防误删，勾选前确实有勾选）',
       selBefore > 0 && Object.keys(placeSel).length === 0 && selectedPlaces().length === 0,
       '勾选前=' + selBefore + ' 勾选后=' + selectedPlaces().length);
    var cb2 = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cb2) cb2.click();
    await sleep(60);
    setSel('dueFilter', 'soon'); await sleep(60);
    ok('C28 切换既有「到期」下拉也会清空 placeSel', Object.keys(placeSel).length === 0,
       'keys=' + Object.keys(placeSel).length);
    var cb3 = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cb3) cb3.click();
    await sleep(60);
    var dueLink = document.querySelector('#placeSum [data-act="due-filter"][data-due="overdue"]');
    if (dueLink) dueLink.click();
    await sleep(60);
    ok('C29 点汇总条「逾期 N 家」同样清空 placeSel', Object.keys(placeSel).length === 0,
       'keys=' + Object.keys(placeSel).length);
    clearPlace();
    setInput('kw', '不存在的店'); setSel('placeType', '小商店'); setSel('placePatrol', 'pending');
    setSel('placeRecent', 'month'); setSel('dueFilter', 'overdue'); await sleep(60);
    var emptyTxt = txt(document.getElementById('ledgerTable'));
    ok('C30 筛空时说明里列全 5 个生效条件（不是笼统「没有符合条件的场所」）',
       rows() === 0 && emptyTxt.indexOf('关键词') > -1 && emptyTxt.indexOf('类型') > -1 &&
       emptyTxt.indexOf('有未整改问题') > -1 && emptyTxt.indexOf('本月巡查') > -1 &&
       emptyTxt.indexOf('仅逾期') > -1, emptyTxt.slice(0, 160));

    clearPlace(); await sleep(60);
    setSel('placePatrol', 'none'); await sleep(60);
    var cbP = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cbP) cbP.click();
    await sleep(60);
    var selP = selectedPlaces().length;
    setSel('placePatrol', 'done'); await sleep(60);
    ok('C31 切换「巡查状态」筛选同样清空 placeSel',
       selP > 0 && Object.keys(placeSel).length === 0,
       '切换前勾选=' + selP + ' 切换后=' + selectedPlaces().length);

    clearPlace(); await sleep(60);
    setSel('placeRecent', 'over'); await sleep(60);
    var cbR = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cbR) cbR.click();
    await sleep(60);
    var selR = selectedPlaces().length;
    setSel('placeRecent', 'month'); await sleep(60);
    ok('C32 切换「最近巡查时间」筛选同样清空 placeSel',
       selR > 0 && Object.keys(placeSel).length === 0,
       '切换前勾选=' + selR + ' 切换后=' + selectedPlaces().length);

    clearPlace(); await sleep(60);
    setInput('kw', '兴隆'); setSel('placeType', '小商店'); setSel('placePatrol', 'done');
    setSel('placeRecent', 'month'); setSel('dueFilter', 'ok'); await sleep(60);
    var cbC = document.querySelector('#ledgerTable [data-act="place-sel"]');
    if (cbC) cbC.click();
    await sleep(60);
    var clrLink = document.querySelector('#placeSum [data-act="place-clear-filter"]');
    ok('C33 五个筛选都生效时汇总条出现「清除筛选」', !!clrLink);
    if (clrLink) clrLink.click();
    await sleep(80);
    ok('C34 点「清除筛选」一次清掉 5 个筛选与 placeSel，恢复 7 家',
       keyword === '' && dueFilter === '' && placeTypeFilter === '' &&
       placePatrolFilter === '' && placeRecentFilter === '' &&
       Object.keys(placeSel).length === 0 && rows() === 7,
       'kw=' + keyword + ' due=' + dueFilter + ' rows=' + rows());

    setSel('placeType', '小商店'); await sleep(60);
    openBulkDelete('places'); await sleep(100);
    var bulkTxt = txt(document.getElementById('modal'));
    ok('C35 批量删除弹窗的「当前筛选结果」说明也带上新的类型筛选（防止删多）',
       bulkTxt.indexOf('类型「小商店」') > -1 && bulkTxt.indexOf('当前筛选结果 2 家') > -1,
       bulkTxt.slice(0, 180));
    closeModal(); await sleep(60);

    clearPlace();
    placeTypeFilter = '已经不存在的类型';   // 模拟「该类型的数据被删光」时残留的筛选值
    view = 'ledger'; render(); await sleep(80);
    ok('C36 【边界】类型筛选自动失效回「全部类型」后，汇总条与表格行数必须一致',
       placeTypeFilter === '' && sum('placeSum').indexOf('当前显示7家') > -1 && rows() === 7,
       'filter=' + placeTypeFilter + ' sum=' + sum('placeSum') + ' rows=' + rows());
    clearPlace(); await sleep(60);

    /* ================= D. 巡查记录筛选 ================= */
    clearRec(); await sleep(80);
    ok('D1 搜索框下新增一行：recKw 输入框 + recPlace + recFixFilter 两个下拉',
       !!document.getElementById('recKw') && !!document.getElementById('recPlace') &&
       !!document.getElementById('recFixFilter'));
    ok('D2 场所下拉 = 全部 + 7 家 + 临时巡查（共 9 项）',
       document.querySelectorAll('#recPlace option').length === 9,
       'n=' + document.querySelectorAll('#recPlace option').length);
    ok('D3 隐患下拉 = 全部 + 6 个状态（共 7 项，含「有问题」）',
       document.querySelectorAll('#recFixFilter option').length === 7,
       'n=' + document.querySelectorAll('#recFixFilter option').length);
    ok('D4 汇总条出现「共 10 条 ｜ 当前显示 10 条」',
       sum('recSum').indexOf('共10条') > -1 && sum('recSum').indexOf('当前显示10条') > -1, sum('recSum'));
    var fixLinks = Array.prototype.slice.call(document.querySelectorAll('#view [data-act="rec-fix-filter"]'));
    ok('D5 旧隐患四段汇总链接仍在（待整改 3 / 其中逾期 1 / 已整改 1 / 已复查 1）',
       fixLinks.length === 4 && flat(txt(document.querySelector('#view .toolbar'))).indexOf('待整改3') > -1 &&
       flat(txt(document.querySelector('#view .toolbar'))).indexOf('其中逾期1') > -1 &&
       flat(txt(document.querySelector('#view .toolbar'))).indexOf('已整改1') > -1 &&
       flat(txt(document.querySelector('#view .toolbar'))).indexOf('已复查1') > -1,
       flat(txt(document.querySelector('#view .toolbar'))).slice(0, 120));

    setInput('recKw', '灭火器'); await sleep(60);
    ok('D6 关键词「灭火器」→ 2 条（r3、r7）', cards() === 2, 'cards=' + cards());
    ok('D7 汇总条「当前显示」跟着变成 2 条', sum('recSum').indexOf('当前显示2条') > -1, sum('recSum'));
    setInput('recKw', '兴隆'); await sleep(60);
    ok('D8 关键词命中场所名「兴隆」→ 2 条（r1、r2）', cards() === 2, 'cards=' + cards());
    setInput('recKw', ''); await sleep(60);

    setSel('recPlace', 'p1'); await sleep(60);
    ok('D9 按场所 p1 筛 → 2 条', cards() === 2, 'cards=' + cards());
    setSel('recPlace', '__temp__'); await sleep(60);
    ok('D10 「临时巡查」选项能筛出关联场所已不在的记录 → 1 条', cards() === 1, 'cards=' + cards());
    setSel('recPlace', ''); await sleep(60);

    setSel('recFixFilter', 'none'); await sleep(60);
    ok('D11 「仅无问题」→ 5 条', cards() === 5, 'cards=' + cards());
    ok('D12 「仅无问题」筛出的确实都是无隐患记录',
       recordList().every(function (r) { return !fixInfo(r).has; }));
    setSel('recFixFilter', 'open'); await sleep(60);
    ok('D13 「仅待整改」→ 3 条', cards() === 3, 'cards=' + cards());
    setSel('recFixFilter', 'over'); await sleep(60);
    ok('D14 「仅逾期未改」→ 1 条', cards() === 1, 'cards=' + cards());
    setSel('recFixFilter', 'done'); await sleep(60);
    ok('D15 「仅已整改」→ 1 条', cards() === 1, 'cards=' + cards());
    setSel('recFixFilter', 'recheck'); await sleep(60);
    ok('D16 「仅已复查」→ 1 条', cards() === 1, 'cards=' + cards());
    setSel('recFixFilter', ''); await sleep(60);

    setInput('recKw', '灭火器'); setSel('recFixFilter', 'open'); await sleep(60);
    ok('D17 关键词 × 隐患下拉叠加 → 1 条（r7 灭火器过期·待整改）', cards() === 1, 'cards=' + cards());
    setSel('recFixFilter', 'done'); await sleep(60);
    ok('D18 换个隐患状态，叠加结果跟着变 → 1 条（r3 已整改）', cards() === 1, 'cards=' + cards());
    setInput('recKw', ''); setSel('recFixFilter', '');
    setSel('recPlace', 'p1'); setSel('recFixFilter', 'none'); await sleep(60);
    ok('D19 场所 × 隐患下拉叠加 → 1 条（p1 的无问题那条 r2）', cards() === 1, 'cards=' + cards());
    setSel('recPlace', 'p2'); setSel('recFixFilter', 'open'); await sleep(60);
    ok('D20 场所 × 隐患下拉叠加不打架 → 1 条（p2 的待整改 r4）', cards() === 1, 'cards=' + cards());
    setSel('recPlace', ''); setSel('recFixFilter', '');
    setInput('recKw', '兴隆'); setSel('recPlace', 'p1'); setSel('recFixFilter', 'open'); await sleep(60);
    ok('D21 关键词 + 场所 + 隐患三层同时叠加 → 1 条（r1）', cards() === 1, 'cards=' + cards());

    /* 逐字输入不丢焦点、不重建输入框 */
    clearRec(); await sleep(60);
    var kwEl = document.getElementById('recKw');
    kwEl.focus();
    var nodeId = kwEl;
    var focusOk = true, valueOk = true;
    ['灭', '灭火', '灭火器'].forEach(function (v) {
      setInput('recKw', v);
      if (document.activeElement !== kwEl) focusOk = false;
      if (document.getElementById('recKw') !== nodeId) focusOk = false;
      if (kwEl.value !== v) valueOk = false;
    });
    ok('D22 输入框逐字输入：焦点不丢、DOM 节点没有被重建', focusOk, 'activeElement=' + (document.activeElement && document.activeElement.id));
    ok('D23 逐字输入值逐字保留，最终值 = 灭火器', valueOk && kwEl.value === '灭火器', kwEl.value);
    ok('D24 逐字输入后列表按最终关键词过滤（2 条）', cards() === 2, 'cards=' + cards());
    setInput('recKw', '不存在的词'); await sleep(60);
    ok('D25 筛空时空状态说清是「关键词」筛空的',
       cards() === 0 && recText().indexOf('关键词「不存在的词」') > -1, recText().slice(0, 120));
    var clearLink = document.querySelector('#recSum [data-act="rec-clear"]');
    ok('D26 汇总条有「清除筛选」链接', !!clearLink);
    if (clearLink) clearLink.click();
    await sleep(80);
    ok('D27 点「清除筛选」把关键词/场所/隐患三项一起清干净 → 恢复 10 条',
       recKw === '' && recPlaceFilter === '' && recFixFilter === '' && cards() === 10,
       'kw=' + recKw + ' place=' + recPlaceFilter + ' fix=' + recFixFilter + ' cards=' + cards());

    /* 导出跟随当前筛选 */
    clearRec();
    var csvAll = recordsCSV();
    ok('D28 无筛选时导出全部 10 条（表头 + 10 行）', csvRows(csvAll) === 10, 'rows=' + csvRows(csvAll));
    setInput('recKw', '灭火器'); setSel('recFixFilter', 'open'); await sleep(60);
    var csvF = recordsCSV();
    ok('D29 关键词+隐患筛选后 CSV 只导 1 行（跟随屏幕结果）', csvRows(csvF) === 1, 'rows=' + csvRows(csvF));
    ok('D30 导出的那一行确实是「快客快餐 / 灭火器过期」',
       csvF.indexOf('快客快餐') > -1 && csvF.indexOf('灭火器过期') > -1 && csvF.indexOf('好味餐馆') === -1,
       csvF.replace(/^\\uFEFF/, '').split('\\r\\n').slice(0, 2).join(' | '));
    setInput('recKw', ''); setSel('recFixFilter', 'none'); await sleep(60);
    ok('D31 换成「仅无问题」再导出 → 5 行', csvRows(recordsCSV()) === 5, 'rows=' + csvRows(recordsCSV()));
    clearRec(); await sleep(60);

    /* ================= E. 两个旧功能回归 ================= */
    clearPlace(); await sleep(80);
    ok('E1 台账表头仍是 13 列（新筛选没往表格里塞列）',
       document.querySelectorAll('#ledgerTable thead th').length === 13,
       'th=' + document.querySelectorAll('#ledgerTable thead th').length);
    ok('E2 「下次应巡查」列还在', txt(document.querySelector('#ledgerTable thead')).indexOf('下次应巡查') > -1);
    ok('E3 逾期红 / 7 天内黄 / 未巡查灰 三色徽标都渲染出来',
       !!document.querySelector('#ledgerTable .badge.red') &&
       !!document.querySelector('#ledgerTable .badge.warn') &&
       !!document.querySelector('#ledgerTable .badge.gray'),
       html('ledgerTable').slice(0, 160));
    ok('E4 汇总条三个可点数字（逾期 1 / 7 天内 1 / 未巡查 1）仍在',
       !!document.querySelector('#placeSum [data-act="due-filter"][data-due="overdue"]') &&
       !!document.querySelector('#placeSum [data-act="due-filter"][data-due="soon"]') &&
       !!document.querySelector('#placeSum [data-act="due-filter"][data-due="none"]') &&
       sum('placeSum').indexOf('逾期1家') > -1 && sum('placeSum').indexOf('7天内1家') > -1,
       sum('placeSum'));
    var pCols = placesCSV().replace(/^\\uFEFF/, '').split('\\r\\n')[0].split(',');
    ok('E5 场所 CSV 末尾 3 列仍是 巡查周期 / 下次应巡查 / 巡查状态',
       pCols.slice(-3).join(',') === '巡查周期,下次应巡查,巡查状态', pCols.slice(-3).join(','));
    var rCols = recordsCSV().replace(/^\\uFEFF/, '').split('\\r\\n')[0].split(',');
    ok('E6 巡查 CSV 13 列且末尾 4 列仍是 隐患状态 / 整改期限 / 整改完成日 / 复查日',
       rCols.length === 13 && rCols.slice(-4).join(',') === '隐患状态,整改期限,整改完成日,复查日',
       rCols.join(','));
    clearRec(); await sleep(80);
    ok('E7 卡片「标记已整改」按钮仍在（逾期那条 r1）',
       !!document.querySelector('#recList [data-act="fix-mark"][data-id="r1"][data-state="done"]'));
    ok('E8 卡片「标记已复查」按钮仍在（已整改那条 r3）',
       !!document.querySelector('#recList [data-act="fix-mark"][data-id="r3"][data-state="recheck"]'));
    statFixScope = 'all'; view = 'stats'; render(); await sleep(80);
    var stRows = document.querySelectorAll('#view table tbody tr');
    ok('E9 统计页隐患台账仍是逾期优先排序（第一行是逾期 4 天的「疏散通道堆货」）',
       stRows.length === 5 && txt(stRows[0]).indexOf('疏散通道堆货') > -1,
       'rows=' + stRows.length + ' first=' + (stRows[0] ? txt(stRows[0]).slice(0, 50) : ''));
    ok('E10 数据结构仍是 SCHEMA_VERSION = 2（APP_INFO.schemaVersion）',
       !!(APP_INFO && APP_INFO.schemaVersion === 2), APP_INFO ? JSON.stringify(APP_INFO.schemaVersion) : 'APP_INFO 空');

    /* ================= F. 升级包「问题状态」5 项对照 ================= */
    clearRec(); await sleep(60);
    var optLabels = Array.prototype.slice.call(document.querySelectorAll('#recFixFilter option'))
      .map(function (o) { return txt(o); }).join('/');
    ok('F1 下拉里确实有「仅无问题」这一类（能筛出无问题记录）',
       optLabels.indexOf('仅无问题') > -1, optLabels);
    ok('F2 「仅无问题」筛出的 5 条与全库无隐患记录集合完全一致',
       (function () {
         recFixFilter = 'none';
         var got = recordList().map(function (r) { return r.id; }).sort().join(',');
         var want = records.filter(function (r) { return !fixInfo(r).has; })
           .map(function (r) { return r.id; }).sort().join(',');
         recFixFilter = '';
         return got === want && want.length > 0;
       })(), 'got=' + (function () { recFixFilter = 'none'; var g = recordList().length; recFixFilter = ''; return g; })());
    ok('F3 两个筛选不会互相打架：只保留一个隐患下拉 recFixFilter，没有 recProblem 第二套下拉',
       !document.getElementById('recProblem') && document.querySelectorAll('#view select#recFixFilter').length === 1);
    var hazardIds = records.filter(function (r) { return fixInfo(r).has; })
      .map(function (r) { return r.id; }).sort().join(',');
    var tried = [];
    var canProblem = Array.prototype.slice.call(document.querySelectorAll('#recFixFilter option'))
      .some(function (o) {
        recKw = ''; recPlaceFilter = ''; recFixFilter = o.value;
        var ids = recordList().map(function (r) { return r.id; }).sort().join(',');
        tried.push(o.value + ':' + recordList().length);
        return ids === hazardIds;
      });
    recFixFilter = '';
    // 升级包原文的「问题状态」有 5 项：全部 / 有问题 / 待整改 / 已整改 / 无问题。
    // 合并实现把「问题状态」并入 recFixFilter（单下拉）；本断言守住「有问题」这一项必须还在，
    // 防止以后合并/重构时又被漏掉（第 1 轮曾因此报 F4 红，工程师已补齐）。
    ok('F4 【需求对照】应能一键筛出「有问题（不分状态）」的全部 5 条隐患记录',
       canProblem,
       '全库隐患=' + hazardIds + '；逐项试选=' + tried.join(' '));

    // 修复后补的端到端断言：新「有问题」选项要能真正用、且与另外两个筛选叠加
    clearRec(); await sleep(60);
    var problemOpt = document.querySelector('#recFixFilter option[value="problem"]');
    ok('F5 下拉里存在 value="problem" 的「有问题」选项', !!problemOpt,
       problemOpt ? txt(problemOpt) : '不存在');
    setSel('recFixFilter', 'problem'); await sleep(60);
    ok('F6 选「有问题」→ 5 条，且全部是记了问题的记录',
       cards() === 5 && recordList().every(function (r) { return fixInfo(r).has; }),
       'cards=' + cards());
    ok('F7 汇总条「当前显示 5 条」跟着变', sum('recSum').indexOf('当前显示5条') > -1, sum('recSum'));
    ok('F8 筛空说明 / 筛选明细里带上「有问题」文案', recFilterDesc().indexOf('有问题') > -1,
       recFilterDesc());
    ok('F9 导出 CSV 跟随「有问题」筛选 → 5 行', csvRows(recordsCSV()) === 5,
       'rows=' + csvRows(recordsCSV()));
    setInput('recKw', '灭火器'); await sleep(60);
    ok('F10 「有问题」× 关键词叠加 → 2 条（两条灭火器记录都是隐患）',
       cards() === 2, 'cards=' + cards());
    setInput('recKw', ''); setSel('recPlace', 'p1'); await sleep(60);
    ok('F11 「有问题」× 场所叠加 → 1 条（p1 只有 r1 有问题）',
       cards() === 1 && recText().indexOf('疏散通道堆货') > -1, 'cards=' + cards());
    clearRec(); await sleep(60);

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
      try { child.kill(); } catch (e) { /* 忽略 */ }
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
    lastLog = r.stderr;
    results = readResults();
  }

  console.log('\n===== 增量合并验收断言 =====');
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
  console.log(`结果：${pass} 通过 / ${fail} 失败 / 共 ${results.length} 条`);
  if (fdExists(path.join(TMP, 'shot.png'))) console.log('截图：' + path.join(TMP, 'shot.png'));

  if (fail) {
    console.log('临时目录保留以便排查：' + TMP);
    process.exit(1);
  }
  console.log('全部通过 ✅');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
})();

function fdExists(p) {
  try { return fs.existsSync(p); } catch (e) { return false; }
}
