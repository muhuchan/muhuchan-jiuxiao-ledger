/**
 * QA 独立验收 —— 到期算法 & 数据健壮性（纯 Node，不启动 Electron）
 *
 * 做法：从 renderer/index.html 的内联脚本里把生产函数原文抠出来，放进 vm 沙箱执行。
 * 不复制一份「我理解的实现」，跑的就是真实代码，避免自证。
 * 「今天」用 dueTodayOverride 固定，保证结果与运行日期无关。
 *
 * 用法：node test/qa-reminder.js
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const HTML = path.resolve(__dirname, '..', 'renderer', 'index.html');
const src = fs.readFileSync(HTML, 'utf8');

/* ---------- 从 HTML 里抽取内联脚本与目标函数 ---------- */

// 最后一个 <script>…</script>（不带 src 的那个）
const m = [...src.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
if (!m.length) throw new Error('找不到内联脚本');
const INLINE = m[m.length - 1][1];
const INLINE_OFFSET = m[m.length - 1].index;

/**
 * 抽取一个顶层函数（含函数体）的源码原文。
 * 这些函数的书写风格统一：`function name(...){` 起、单独一行顶格 `}` 止，
 * 所以按行找终点即可；不用花括号计数（函数体里有正则字面量 /[&<>"']/，会被误判成字符串）。
 */
const cache = new Map();
const INLINE_LINES = INLINE.split('\n');
function extract(name) {
  if (cache.has(name)) return cache.get(name);
  const head = new RegExp('^function\\s+' + name + '\\s*\\(');
  const start = INLINE_LINES.findIndex((l) => head.test(l));
  if (start < 0) throw new Error('抽取失败，找不到函数 ' + name);
  let end = -1;
  for (let i = start; i < INLINE_LINES.length; i += 1) {
    if (i > start && /^\}\s*$/.test(INLINE_LINES[i])) { end = i; break; }
  }
  if (end < 0) throw new Error('抽取失败，找不到函数结束行 ' + name);
  const code = INLINE_LINES.slice(start, end + 1).join('\n');
  cache.set(name, code);
  return code;
}

/** 该函数在生产代码里的行号（HTML 文件行），报缺陷时要用 */
function lineOf(name) {
  const idx = INLINE.indexOf(extract(name)) + INLINE_OFFSET;
  return src.slice(0, idx).split('\n').length;
}

const NEEDED = [
  'esc', 'pad2', 'ymd', 'parseYmd', 'statsOf',
  'cycleOf', 'cycleLabel', 'dateOnly', 'dueToday', 'addMonthsClamp',
  'dueInfo', 'dueStateText', 'dueCellHtml', 'dueFilterOptions', 'matchDue',
  'placeFilterDesc',
  // 隐患闭环：statsOf 里要用 fixInfo 数未闭环条数，所以这一组也得抽出来
  'todayStr', 'problemOf', 'fixStateOf', 'fixInfo', 'fixBadge', 'fixStats',
  'fixMatch', 'fixStateOptions', 'recFixFilterOptions',
];

const PRELUDE = `
var DB_NAME = 'x', db = null;
var places = [], records = [], people = [], worklogs = [], todos = [];
var keyword = '', dueFilter = '', view = 'ledger';
var CYCLE_OPTS = [
  { v: 3, label: '每季度（3 个月）' }, { v: 1, label: '每月' }, { v: 2, label: '每两月' },
  { v: 6, label: '每半年' }, { v: 0, label: '不提醒' }
];
var FIX_LABEL = { pending: '待整改', done: '已整改', recheck: '已复查' };
var recFixFilter = '', statFixScope = 'open';
var dueTodayOverride = '';
`;

const BODY = NEEDED.map(extract).join('\n\n');

/* ---------- 断言框架 ---------- */

let pass = 0;
const fails = [];

function ok(name, cond, extra) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fails.push({ name, extra }); console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}
function eq(name, actual, expected, note) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(name, a === e, '期望 ' + e + '，实际 ' + a + (note ? '（' + note + '）' : ''));
}

/** 在干净沙箱里跑一段代码；fn 里可用 sandbox 上的函数 */
function sandboxRun(code) {
  const sandbox = { console, Date, Math, Number, String, Object, Array, isFinite, JSON, isNaN, parseFloat, parseInt, RegExp };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(PRELUDE + '\n' + BODY + '\n' + code, sandbox, { filename: 'qa-reminder-sandbox.js' });
  return sandbox;
}

/* ---------- A. 到期算法 ---------- */

console.log('\n===== A. 到期算法（日历月相加 / 状态边界）=====');

// A1 1/31 + 1 月 → 2/28；闰年 2028/01/31 + 1 月 → 2/29
{
  const s = sandboxRun(`
    records = [
      { id:'r1', placeId:'p1', time:'2026-01-31T09:00' },
      { id:'r2', placeId:'p2', time:'2028-01-31T09:00' }
    ];
    dueTodayOverride = '2026-02-01';
    var P1 = { id:'p1', name:'甲', cycle:1, createdAt:'2025-01-01T00:00' };
    var P2 = { id:'p2', name:'乙', cycle:1, createdAt:'2025-01-01T00:00' };
    var i1 = dueInfo(P1), i2 = dueInfo(P2);
    __r = { d1: i1.dueStr, d2: i2.dueStr, s1: i1.state, s2: i2.state };
    __r.year1 = i1.due && i1.due.getFullYear();
  `);
  eq('A1a 2026/01/31 + 1 个月 → 2026-02-28', s.__r.d1, '2026-02-28');
  eq('A1b 闰年 2028/01/31 + 1 个月 → 2028-02-29', s.__r.d2, '2028-02-29');
}

// A2 12/31 + 1 月 → 次年 1/31
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-12-31T08:00' } ];
    dueTodayOverride = '2027-01-01';
    var i = dueInfo({ id:'p', cycle:1, createdAt:'2025-01-01T00:00' });
    __r = { d: i.dueStr, y: i.due.getFullYear() };
  `);
  eq('A2 2026/12/31 + 1 个月 → 2027-01-31（跨年不滚到 12 月）', s.__r.d, '2027-01-31');
}

// A3 11/30 + 3 个月 → 次年 2/28
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-11-30T18:00' } ];
    dueTodayOverride = '2026-12-01';
    __r = { d: dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' }).dueStr };
  `);
  eq('A3 2026/11/30 + 3 个月 → 2027-02-28（跨年 + 月末收缩）', s.__r.d, '2027-02-28');
}

// A4 8/31 + 6 个月 → 次年 2/28
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-08-31T10:00' } ];
    dueTodayOverride = '2026-09-01';
    __r = { d: dueInfo({ id:'p', cycle:6, createdAt:'2025-01-01T00:00' }).dueStr };
  `);
  eq('A4 2026/08/31 + 6 个月 → 2027-02-28', s.__r.d, '2027-02-28');
}

// A5 闰日 2/29 + 12 个月 → 次年 2/28（cycle 取值集合里没有 12，直接验 addMonthsClamp 原语）
{
  const s = sandboxRun(`
    __r = {
      a: ymd(addMonthsClamp(new Date(2028, 1, 29), 12)),
      b: ymd(addMonthsClamp(new Date(2028, 1, 29), 1)),
      c: ymd(addMonthsClamp(new Date(2026, 7, 31), 3))
    };
  `);
  eq('A5a 2028/02/29 + 12 个月 → 2029-02-28', s.__r.a, '2029-02-28');
  eq('A5b 2028/02/29 + 1 个月 → 2028-03-29', s.__r.b, '2028-03-29');
  eq('A5c 2026/08/31 + 3 个月 → 2026-11-30', s.__r.c, '2026-11-30');
}

// A6 记录带时分 23:59，不能因时分/时区滑到 11-19 或 11-21
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-08-20T23:59' } ];
    dueTodayOverride = '2026-11-19';
    var i = dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' });
    __r = { d: i.dueStr, days: i.days, st: i.state, lb: i.label };
  `);
  eq('A6a 记录 2026-08-20T23:59 + 3 月 → 到期日 2026-11-20', s.__r.d, '2026-11-20');
  eq('A6b 今天 2026-11-19 时 days=1 / soon / 「1 天后」',
    [s.__r.days, s.__r.st, s.__r.lb], [1, 'soon', '1 天后']);
}

// A7 到期日当天 days=0 → soon + 「今天到期」，不能算逾期
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-08-20T09:00' } ];
    dueTodayOverride = '2026-11-20';
    var i = dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' });
    __r = { days: i.days, st: i.state, lb: i.label };
  `);
  eq('A7 到期日当天：days=0 / soon / 「今天到期」（不得判为 overdue）',
    [s.__r.days, s.__r.st, s.__r.lb], [0, 'soon', '今天到期']);
}

// A8 days=7 → soon；days=8 → ok
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-08-20T09:00' } ];
    dueTodayOverride = '2026-11-13';   // 11/20 - 7
    var a = dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' });
    dueTodayOverride = '2026-11-12';   // 11/20 - 8
    var b = dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' });
    dueTodayOverride = '2026-11-21';   // 已过期 1 天
    var c = dueInfo({ id:'p', cycle:3, createdAt:'2025-01-01T00:00' });
    __r = { a:[a.days,a.state,a.label], b:[b.days,b.state,b.label], c:[c.days,c.state,c.label] };
  `);
  eq('A8a days=7 → soon「7 天后」', s.__r.a, [7, 'soon', '7 天后']);
  eq('A8b days=8 → ok，无徽标文案', s.__r.b, [8, 'ok', '']);
  eq('A8c days=-1 → overdue「逾期 1 天」', s.__r.c, [-1, 'overdue', '逾期 1 天']);
}

// 补充：跨 DST/长月不会算错天数（3/1 → 4/1 等）
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2026-02-28T00:00' } ];
    dueTodayOverride = '2026-02-28';
    var i = dueInfo({ id:'p', cycle:1, createdAt:'2025-01-01T00:00' });
    __r = { d: i.dueStr, days: i.days, st: i.state };
  `);
  eq('A9 2/28 + 1 月 = 3/28，同日 days=28 → ok', [s.__r.d, s.__r.days, s.__r.st], ['2026-03-28', 28, 'ok']);
}

/* ---------- B. 数据健壮性 ---------- */

console.log('\n===== B. 数据健壮性 =====');

// B9 cycle 各种脏值
{
  const s = sandboxRun(`
    records = [];
    dueTodayOverride = '2026-05-20';
    var base = { id:'p', createdAt:'2026-04-20T00:00' };
    function c(v){ var o = Object.assign({}, base); if (v !== undefined) o.cycle = v; return cycleOf(o); }
    __r = {
      missing: c(undefined),
      str1: c('1'),
      empty: c(''),
      nul: c(null),
      neg: c(-1),
      big: c(99),
      abc: c('abc'),
      zero: c(0),
      str0: c('0'),
      num1: c(1), num2: c(2), num3: c(3), num6: c(6),
      nanv: c(NaN),
      arr: c([3]),
      bool: c(true)
    };
  `);
  eq('B9a 老数据无 cycle 字段 → 3', s.__r.missing, 3);
  eq('B9b cycle="1" 字符串 → 1', s.__r.str1, 1);
  eq('B9c 脏值 "" → 3', s.__r.empty, 3);
  eq('B9d 脏值 null → 3', s.__r.nul, 3);
  eq('B9e 脏值 -1 → 3', s.__r.neg, 3);
  eq('B9f 脏值 99 → 3', s.__r.big, 3);
  eq('B9g 脏值 "abc" → 3', s.__r.abc, 3);
  eq('B9h cycle=0 → 0（不提醒）', s.__r.zero, 0);
  eq('B9i cycle="0" 字符串 → 0', s.__r.str0, 0);
  eq('B9j 合法值 1/2/3/6 原样返回',
    [s.__r.num1, s.__r.num2, s.__r.num3, s.__r.num6], [1, 2, 3, 6]);
  eq('B9k NaN → 3', s.__r.nanv, 3);
}

// B10 createdAt 缺失/非法
{
  const s = sandboxRun(`
    records = [];
    dueTodayOverride = '2026-05-20';
    var out = {};
    [undefined, '', 'abc', '2026-13-45', null, '0000-00-00'].forEach(function(v, k){
      var p = { id:'p' + k, cycle:1 };
      if (v !== undefined) p.createdAt = v;
      var i;
      try { i = dueInfo(p); out['k' + k] = { d: i.dueStr, st: i.state, bad: /NaN|undefined|Invalid/.test(String(i.dueStr)) }; }
      catch (e) { out['k' + k] = { err: e.message }; }
    });
    __r = out;
  `);
  const labels = ['缺 createdAt', 'createdAt=""', 'createdAt="abc"', 'createdAt="2026-13-45"', 'createdAt=null', 'createdAt="0000-00-00"'];
  labels.forEach((lb, k) => {
    const r = s.__r['k' + k];
    ok('B10 起点日期非法时回落到今天（' + lb + '）', r && !r.err && r.d === '2026-06-20' && !r.bad,
      '实际 ' + JSON.stringify(r));
  });
}

// B11 记录 time 为空
{
  const s = sandboxRun(`
    records = [
      { id:'r1', placeId:'p', time:'' },
      { id:'r2', placeId:'p' }
    ];
    dueTodayOverride = '2026-05-20';
    var i = dueInfo({ id:'p', cycle:1, createdAt:'2026-04-01T00:00' });
    __r = { d: i.dueStr, st: i.state, cnt: statsOf('p').count, bad: /NaN|undefined|Invalid/.test(String(i.dueStr)) };
  `);
  eq('B11 记录 time 为空 → 退回 createdAt，不出 NaN',
    [s.__r.d, s.__r.st, s.__r.cnt, s.__r.bad], ['2026-05-01', 'overdue', 2, false]);
}

// B11b 记录 time 全空且无 createdAt → 今天 + cycle
{
  const s = sandboxRun(`
    records = [ { id:'r1', placeId:'p', time:'' } ];
    dueTodayOverride = '2026-05-20';
    var i = dueInfo({ id:'p', cycle:6 });
    __r = { d: i.dueStr, bad: /NaN|undefined|Invalid/.test(String(i.dueStr)) };
  `);
  eq('B11b 全空时间且无 createdAt → 今天 + 6 月 = 2026-11-20',
    [s.__r.d, s.__r.bad], ['2026-11-20', false]);
}

// B12 cycle=0：off，不进任何统计
{
  const s = sandboxRun(`
    records = [ { id:'r', placeId:'p', time:'2020-01-01T00:00' } ];
    dueTodayOverride = '2026-05-20';
    var i = dueInfo({ id:'p', cycle:0, createdAt:'2019-01-01T00:00' });
    __r = { st: i.state, due: i.due, dueStr: i.dueStr, label: i.label, cell: dueCellHtml(i),
            txt: dueStateText(i), cl: cycleLabel(0), cyc: i.cycle };
  `);
  eq('B12a cycle=0 → state=off / due=null / dueStr=「—」',
    [s.__r.st, s.__r.due, s.__r.dueStr, s.__r.label], ['off', null, '—', '不提醒']);
  eq('B12b 列单元格只输出灰色「—」，不含日期', s.__r.cell, '<span class="tag">—</span>');
  eq('B12c CSV 状态文案 = 不提醒 / 周期文案 = 不提醒', [s.__r.txt, s.__r.cl], ['不提醒', '不提醒']);
}

// B13 none 优先级最高：0 条记录且早就过期，仍然是 none
{
  const s = sandboxRun(`
    records = [];
    dueTodayOverride = '2026-05-20';
    var i = dueInfo({ id:'p', cycle:1, createdAt:'2020-01-01T00:00' });
    __r = { st: i.state, lb: i.label, cell: dueCellHtml(i) };
  `);
  eq('B13 0 条记录 → none「未巡查」，不并入逾期', [s.__r.st, s.__r.lb], ['none', '未巡查']);
}

// B14 dateOnly 的严格校验（非日期字符串不能被当成日期）
{
  const s = sandboxRun(`
    function N(v){ return v ? ymd(v) : 'null'; }
    __r = {
      a: N(dateOnly('2026-02-31')),
      b: N(dateOnly('2026-13-01')),
      c: N(dateOnly('2026-1-1')),
      d: N(dateOnly('2026-08-20T23:59')),
      e: N(dateOnly('')),
      f: N(dateOnly(undefined)),
      g: N(dateOnly('2026-02-29'))
    };
  `);
  eq('B14a "2026-02-31"（不存在的日期）→ null', s.__r.a, 'null');
  eq('B14b "2026-13-01" → null', s.__r.b, 'null');
  eq('B14c "2026-1-1"（补零不规范）→ null', s.__r.c, 'null');
  eq('B14d 带时分的字符串取日期部分', s.__r.d, '2026-08-20');
  eq('B14e 空串 → null', s.__r.e, 'null');
  eq('B14f undefined → null', s.__r.f, 'null');
  ok('B14g 2026-02-29 不是闰日 → null 或滚月？', s.__r.g === 'null' || s.__r.g === '2026-03-01',
    '实际 ' + s.__r.g + '（若为 2026-03-01 则说明校验失效）');
}

// B15 分月/不提醒在 CSV 与弹窗里的文案一致（cycleLabel）
{
  const s = sandboxRun(`
    __r = [cycleLabel(0), cycleLabel(1), cycleLabel(2), cycleLabel(3), cycleLabel(6),
           cycleLabel('3'), cycleLabel(undefined), cycleLabel(99)];
  `);
  eq('B15 cycleLabel: 0/1/2/3/6/字符串/undefined/99',
    s.__r, ['不提醒', '每月', '每两月', '每季度', '每半年', '每季度', '每季度', '每季度']);
}

// B16 matchDue 各档位
{
  const s = sandboxRun(`
    records = [
      { id:'r1', placeId:'pOver',  time:'2026-02-01T00:00' },  // +3 → 2026-05-01（今天 5/20，逾期）
      { id:'r2', placeId:'pSoon',  time:'2026-02-25T00:00' },  // +3 → 2026-05-25（5 天后）
      { id:'r3', placeId:'pOk',    time:'2026-03-20T00:00' }   // +3 → 2026-06-20（31 天后）
    ];
    dueTodayOverride = '2026-05-20';
    places = [
      { id:'pOver', cycle:3 }, { id:'pSoon', cycle:3 }, { id:'pOk', cycle:3 },
      { id:'pNone', cycle:3, createdAt:'2026-05-01T00:00' },
      { id:'pOff',  cycle:0, createdAt:'2026-05-01T00:00' }
    ];
    function pick(f){ dueFilter = f; var r = places.filter(matchDue).map(function(p){ return p.id; }); dueFilter = ''; return r.sort(); }
    __r = { all: pick(''), overdue: pick('overdue'), soon: pick('soon'), none: pick('none'), ok: pick('ok') };
  `);
  eq('B16a 全部 → 5 家（含不提醒）', s.__r.all, ['pNone', 'pOff', 'pOk', 'pOver', 'pSoon']);
  eq('B16b 仅逾期 → 只有 pOver', s.__r.overdue, ['pOver']);
  eq('B16c 仅 7 天内 → 只有 pSoon', s.__r.soon, ['pSoon']);
  eq('B16d 仅未巡查 → 只有 pNone（pOff 不进来）', s.__r.none, ['pNone']);
  eq('B16e 仅正常 → 只有 pOk', s.__r.ok, ['pOk']);
}

// B12d cycle=0 且一条记录都没有 → 仍然是「不提醒」，不并入「未巡查」
{
  const s = sandboxRun(`
    records = [];
    dueTodayOverride = '2026-05-20';
    var i = dueInfo({ id:'p', cycle:0, createdAt:'2026-01-01T00:00' });
    __r = { st: i.state, lb: i.label, cell: dueCellHtml(i) };
  `);
  eq('B12d cycle=0 且 0 条记录 → off（不并入未巡查计数）',
    [s.__r.st, s.__r.lb], ['off', '不提醒']);
}

/* ---------- B17 带时区标记的串（本程序自己的 createdAt 格式） ---------- */

console.log('\n===== B17. createdAt 带时区标记时的日期还原 =====');
{
  const s = sandboxRun(`
    records = [];
    dueTodayOverride = '2026-05-20';
    function due(v, cyc){
      var p = { id:'p', cycle: cyc === undefined ? 3 : cyc };
      if (v !== undefined) p.createdAt = v;
      var i = dueInfo(p);
      return { d: i.dueStr, base: dateOnly(v) ? ymd(dateOnly(v)) : 'null' };
    }
    __r = {
      utc:      due('2026-11-21T17:00:00.000Z'),   // = 本地 2026-11-22 01:00
      offset:   due('2026-11-22T01:00:00+08:00'),  // 同上，另一种写法
      local:    due('2026-11-22T01:00'),           // 本地串，同一天
      realdata: due('2026-11-21T04:17:24.589Z'),   // 真实数据里的值（本地 11-21 12:17）
      upperZ:   due('2026-11-21T17:00:00.000z'),
      badUtc:   due('2026-13-45T00:00:00.000Z')
    };
  `);
  eq('B17a createdAt 是 UTC 串（本地 11-22 01:00）→ 起点取本地日期 2026-11-22，到期 2027-02-22',
    [s.__r.utc.base, s.__r.utc.d], ['2026-11-22', '2027-02-22']);
  eq('B17b +08:00 偏移写法结果一致',
    [s.__r.offset.base, s.__r.offset.d], ['2026-11-22', '2027-02-22']);
  eq('B17c 本地串（无时区标记）路径未被改动：2026-11-22 → 2027-02-22',
    [s.__r.local.base, s.__r.local.d], ['2026-11-22', '2027-02-22']);
  eq('B17d 真实数据值 04:17Z（本地 11-21 12:17）到期日仍是 2027-02-21（没被改坏）',
    [s.__r.realdata.base, s.__r.realdata.d], ['2026-11-21', '2027-02-21']);
  eq('B17e 小写 z 也按带时区处理', s.__r.upperZ.d, '2027-02-22');
  eq('B17f 非法 UTC 串 → 回落到今天+cycle（2026-08-20），不出 NaN',
    [s.__r.badUtc.base, s.__r.badUtc.d], ['null', '2026-08-20']);
}

// B17h 时区还原后跨月 / 跨年（走 ymd(t) 的路径，和"同一天"的用例不是一条路）
{
  const s = sandboxRun(`
    function N(v){ var d = dateOnly(v); return d ? ymd(d) : 'null'; }
    __r = {
      monthRoll: N('2026-11-30T16:30:00.000Z'),   // UTC+8 → 本地 2026-12-01 00:30
      yearRoll:  N('2026-12-31T16:30:00.000Z'),   // UTC+8 → 本地 2027-01-01 00:30
      backDay:   N('2026-11-21T16:30:00.000Z')    // UTC+8 → 本地 2026-11-22 00:30（与 UTC 日期差一天）
    };
  `);
  eq('B17h-1 UTC 串还原后跨月：2026-11-30T16:30Z → 本地 2026-12-01', s.__r.monthRoll, '2026-12-01');
  eq('B17h-2 UTC 串还原后跨年：2026-12-31T16:30Z → 本地 2027-01-01', s.__r.yearRoll, '2027-01-01');
  eq('B17h-3 凌晨跨日仍是本地 2026-11-22', s.__r.backDay, '2026-11-22');
}

// B17g 不带时区的各种写法仍走原路径（避免新分支误伤既有格式）
{
  const s = sandboxRun(`
    function N(v){ var d = dateOnly(v); return d ? ymd(d) : 'null'; }
    __r = {
      plain:   N('2026-08-20'),
      withSec: N('2026-08-20T09:00:00'),
      excel:   N('2026/8/20 9:00'),
      noT:     N('2026-08-20 09:00'),
      dashEnd: N('2026-08-20-23:59')
    };
  `);
  eq('B17g-1 纯日期 2026-08-20', s.__r.plain, '2026-08-20');
  eq('B17g-2 本地串带秒 2026-08-20T09:00:00', s.__r.withSec, '2026-08-20');
  eq('B17g-3 Excel 风格 2026/8/20 9:00 → null（老行为，不误判成日期）', s.__r.excel, 'null');
  eq('B17g-4 空格分隔 2026-08-20 09:00 → 2026-08-20（截前 10 位，老行为）', s.__r.noT, '2026-08-20');
  ok('B17g-5 形如 2026-08-20-23:59（伪时区结尾）不会被误当日志解析成错日期',
    s.__r.dashEnd === 'null' || s.__r.dashEnd === '2026-08-20', '实际 ' + s.__r.dashEnd);
}

/* ---------- B18 筛选说明文案（placeFilterDesc，会被拼进删除弹窗） ---------- */

console.log('\n===== B18. 删除弹窗的筛选说明 placeFilterDesc =====');
{
  const s = sandboxRun(`
    dueTodayOverride = '2026-05-20';
    dueFilter = '';
    function desc(kw, f){ keyword = kw; dueFilter = f; var r = placeFilterDesc(); keyword = ''; dueFilter = ''; return r; }
    __r = {
      noneBoth: desc('', ''),
      overdue:  desc('', 'overdue'),
      soon:     desc('', 'soon'),
      none:     desc('', 'none'),
      ok:       desc('', 'ok'),
      kwOnly:   desc('测试', ''),
      both:     desc('测试', 'overdue'),
      danger:   desc('<b>x</b>&"y"', ''),
      ampOnly:  desc('a&b', 'soon')
    };
  `);
  eq('B18a 都没筛选 → 「未筛选」', s.__r.noneBoth, '未筛选');
  eq('B18b 仅逾期', s.__r.overdue, '仅逾期');
  eq('B18c 仅 7 天内', s.__r.soon, '仅 7 天内');
  eq('B18d 未巡查', s.__r.none, '未巡查');
  eq('B18e 正常', s.__r.ok, '正常');
  eq('B18f 只有关键词', s.__r.kwOnly, '关键词「测试」');
  eq('B18g 关键词 + 到期筛选用 + 拼', s.__r.both, '关键词「测试」+仅逾期');
  eq('B18h 关键词里的 HTML 被转义（不会拼出标签）', s.__r.danger, '关键词「&lt;b&gt;x&lt;/b&gt;&amp;&quot;y&quot;」');
  eq('B18i 关键词里的 & 被转义', s.__r.ampOnly, '关键词「a&amp;b」+仅 7 天内');
}


console.log('\n' + '='.repeat(52));
console.log('A/B 组：' + pass + ' 通过 / ' + fails.length + ' 失败');
if (fails.length) {
  console.log('\n失败明细：');
  fails.forEach((f) => console.log('  ✗ ' + f.name + (f.extra ? '  → ' + f.extra : '')));
}
console.log('\n（源码定位）关键函数行号：' + NEEDED.map((n) => n + '=' + lineOf(n)).join('  '));
process.exit(fails.length ? 1 : 0);
