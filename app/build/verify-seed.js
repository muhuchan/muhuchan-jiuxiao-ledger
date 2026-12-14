/**
 * 示例数据验收脚本（一次性工具，不随程序发布）
 *
 * 启动真实 Electron 窗口，加载指向示例数据的临时配置，检查：
 *   条数、身份证校验位、到期提醒五种状态、隐患三种状态、走访分类统计、
 *   各页面能否正常渲染，并顺手截一张指定页面的图。
 *
 * 用法：node build/verify-seed.js <数据目录> <要截图的视图> <截图输出路径>
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

const DATA = process.argv[2];
const VIEW = process.argv[3] || 'places';
const SHOT = process.argv[4] || path.join(DATA, '_shot.png');

const TMP = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ledger-verify-'));
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(CFG, { recursive: true });
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

const INJECT = `
(async function () {
  await new Promise(function (r) { setTimeout(r, 900); });
  var out = [];
  function ok(name, cond, extra) { out.push({ name: name, pass: !!cond, extra: extra === undefined ? '' : String(extra) }); }

  // 1. 条数
  ok('places=5', places.length === 5, places.length);
  ok('records=5', records.length === 5, records.length);
  ok('people=5', people.length === 5, people.length);
  ok('worklogs=5', worklogs.length === 5, worklogs.length);
  ok('todos=5', todos.length === 5, todos.length);
  ok('visits=5', visits.length === 5, visits.length);

  // 2. 身份证：校验位、性别、年龄
  var badId = people.filter(function (p) { return !idInfo(p.idCard).valid; });
  ok('身份证全部校验通过', badId.length === 0, badId.map(function (p) { return p.name; }).join(','));
  var genderOk = people.every(function (p) { return idInfo(p.idCard).gender === p.gender; });
  ok('性别与身份证一致', genderOk, people.map(function (p) { return p.name + ':' + idInfo(p.idCard).age; }).join(' '));

  // 3. 到期提醒：五种状态各一家
  var states = places.map(function (p) { return p.name + '=' + dueInfo(p).state + '(' + dueInfo(p).label + ')'; });
  var cnt = {};
  places.forEach(function (p) { cnt[dueInfo(p).state] = (cnt[dueInfo(p).state] || 0) + 1; });
  ok('到期状态覆盖 正常/逾期/即将到期/未巡查/不提醒',
     cnt.ok === 1 && cnt.overdue === 1 && cnt.soon === 1 && cnt.none === 1 && cnt.off === 1, states.join(' | '));

  // 4. 隐患：待整改逾期 / 已整改 / 已复查
  var fx = records.filter(function (r) { return fixInfo(r).has; });
  var fc = {};
  fx.forEach(function (r) { fc[fixInfo(r).state] = (fc[fixInfo(r).state] || 0) + 1; });
  ok('隐患 3 条且三种状态齐全', fx.length === 3 && fc.pending === 1 && fc.done === 1 && fc.recheck === 1,
     fx.map(function (r) { return r.placeName + '=' + fixInfo(r).state + (fixInfo(r).over ? '(逾期' + fixInfo(r).overDays + '天)' : ''); }).join(' | '));

  // 5. 走访：分类、类别、待跟进
  var sc = visits.filter(function (v) { return visitCategory(v) === 'special'; }).length;
  var cc = visits.filter(function (v) { return visitCategory(v) === 'company'; }).length;
  var ff = visits.filter(visitNeedFollowup).length;
  var subs = visitSubOptions().map(function (o) { return o.text; });
  ok('走访 特殊3/企业2/待跟进4', sc === 3 && cc === 2 && ff === 4, sc + '/' + cc + '/' + ff);
  ok('走访类别 5 种去重', subs.length === 5, subs.join('、'));

  // 6. 人口与走访关联
  var linked = people.map(function (p) { return p.name + '=' + visitsOfPerson(p).length; });
  ok('人口走访关联 3 人有记录', people.filter(function (p) { return visitsOfPerson(p).length > 0; }).length === 3, linked.join(' '));

  // 7. 待办
  ok('待办 1 条已完成', todos.filter(function (t) { return t.done; }).length === 1,
     todos.filter(function (t) { return t.done; }).map(function (t) { return t.title; }).join(','));

  // 8. 各视图渲染不抛错
  var views = ['ledger', 'records', 'population', 'visits', 'worklog', 'todos', 'stats', 'backup', 'about'];
  var errs = [];
  views.forEach(function (v) {
    try { view = v; render(); } catch (e) { errs.push(v + ':' + e.message); }
  });
  ok('9 个视图全部渲染无异常', errs.length === 0, errs.join(' | '));

  // 9. 页面可见文本抽查
  try {
    view = 'ledger'; render();
    var t1 = document.getElementById('view').textContent;
    ok('场所页显示逾期与未巡查', t1.indexOf('逾期') > -1 && t1.indexOf('未巡查') > -1, '');
  } catch (e) { ok('场所页文本', false, e.message); }

  try {
    view = 'visits'; render();
    var t2 = document.getElementById('view').textContent;
    ok('走访页显示类别与待跟进', t2.indexOf('独居老人') > -1 && t2.indexOf('待跟进') > -1, '');
  } catch (e) { ok('走访页文本', false, e.message); }

  // 10. 切到目标视图供截图
  try { view = '${VIEW}'; render(); } catch (e) { out.push({ name: '切换视图', pass: false, extra: e.message }); }

  console.error('RESULTS::' + JSON.stringify(out));
})()
`;

fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.LEDGER_USER_DATA = CFG;
env.SHOT_PATH = SHOT;
env.SHOT_JS_FILE = path.join(TMP, 'inject.js');

const args = IS_PACKAGED
  ? ['--no-sandbox', '--disable-gpu', '--in-process-gpu']
  : [APP_DIR, '--no-sandbox', '--disable-gpu', '--in-process-gpu'];

const child = spawn(ELECTRON, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', (d) => (log += d.toString()));
child.stderr.on('data', (d) => (log += d.toString()));
const timer = setTimeout(() => { try { child.kill(); } catch (e) {} }, 60000);

child.on('exit', () => {
  clearTimeout(timer);
  const logPath = path.join(CFG, 'startup.log');
  let text = log;
  if (fs.existsSync(logPath)) text += fs.readFileSync(logPath, 'utf8');
  const m = /RESULTS::(\[[\s\S]*?\]) @/.exec(text) || /RESULTS::(\[[\s\S]*?\])/.exec(text);
  if (!m) {
    console.log('未取到结果。输出片段：\n' + text.slice(0, 2000));
    process.exit(2);
  }
  const res = JSON.parse(m[1]);
  let pass = 0, fail = 0;
  res.forEach((r) => {
    if (r.pass) pass += 1;
    else fail += 1;
    console.log((r.pass ? '  PASS ' : '  FAIL ') + r.name + (r.extra ? '  → ' + r.extra : ''));
  });
  console.log('\n' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
});
