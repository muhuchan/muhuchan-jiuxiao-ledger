/**
 * 真实数据回归脚本
 *
 * 用法：node test/realdata.js
 * 作用：把 D:\社区台账 的数据复制到临时目录，用新版程序打开，
 *      验证迁移（结构升级 + 照片落盘）不改动任何一条业务数据。
 *
 * 只读真实目录，绝不在 D:\社区台账 里写任何东西。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
const ELECTRON = path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const SRC = 'D:\\社区台账';

if (!fs.existsSync(SRC)) {
  console.log('跳过：没找到 ' + SRC);
  process.exit(0);
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-real-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

// 复制数据文件（不含 backups，省时间；也不含 .bak）
const copied = [];
fs.readdirSync(SRC).forEach((f) => {
  if (!/\.json$/.test(f)) return;
  fs.copyFileSync(path.join(SRC, f), path.join(DATA, f));
  copied.push(f);
});
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

function readTables(dir) {
  const out = {};
  ['data.json', 'population.json', 'worklogs.json', 'todos.json'].forEach((f) => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) return;
    out[f] = JSON.parse(fs.readFileSync(p, 'utf8'));
  });
  return out;
}

const before = readTables(DATA);

const INJECT = `
(async function () {
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  await sleep(700);
  var out = {
    places: (typeof places !== 'undefined') ? places.length : -1,
    records: (typeof records !== 'undefined') ? records.length : -1,
    people: (typeof people !== 'undefined') ? people.length : -1,
    logs: (typeof worklogs !== 'undefined') ? worklogs.length : -1,
    todos: (typeof todos !== 'undefined') ? todos.length : -1,
    viewHtmlLen: (document.getElementById('view').innerHTML || '').length,
    hasLock: !!document.getElementById('lockScreen'),
    banner: (document.getElementById('roBanner') || {}).style ? document.getElementById('roBanner').style.display : '?'
  };
  console.error('RESULTS::' + JSON.stringify(out));
  return 'done';
})()
`;
fs.writeFileSync(path.join(TMP, 'inject.js'), INJECT, 'utf8');

const env = Object.assign({}, process.env);
delete env.ELECTRON_RUN_AS_NODE;
env.LEDGER_USER_DATA = CFG;
env.SHOT_PATH = path.join(TMP, 'shot.png');
env.SHOT_JS_FILE = path.join(TMP, 'inject.js');

console.log('临时副本：' + TMP);
console.log('复制的文件：' + copied.join(', '));
console.log('迁移前计数：' + JSON.stringify({
  places: (before['data.json'] || {}).places ? before['data.json'].places.length : 0,
  records: (before['data.json'] || {}).records ? before['data.json'].records.length : 0,
  people: (before['population.json'] || {}).people ? before['population.json'].people.length : 0,
  logs: (before['worklogs.json'] || {}).logs ? before['worklogs.json'].logs.length : 0,
  todos: (before['todos.json'] || {}).todos ? before['todos.json'].todos.length : 0
}));

const child = spawn(ELECTRON, [APP_DIR, '--no-sandbox', '--disable-gpu', '--in-process-gpu'], {
  env,
  stdio: ['ignore', 'pipe', 'pipe']
});
let buf = '';
child.stdout.on('data', (d) => (buf += d.toString()));
child.stderr.on('data', (d) => (buf += d.toString()));
const killer = setTimeout(() => {
  try {
    child.kill();
  } catch (e) {
    /* 忽略 */
  }
}, 60000);

child.on('exit', () => {
  clearTimeout(killer);

  const log = fs.readFileSync(path.join(CFG, 'startup.log'), 'utf8');
  const m = /RESULTS::(\{[^}]*\})/.exec(log);
  if (!m) {
    console.log('\n没拿到界面结果，日志：\n' + log.slice(-2000));
    process.exit(1);
  }
  const after = JSON.parse(m[1]);
  const now = readTables(DATA);

  let pass = 0;
  let fail = 0;
  function check(name, cond, extra) {
    if (cond) {
      pass += 1;
      console.log('  ✓ ' + name + (extra ? ' → ' + extra : ''));
    } else {
      fail += 1;
      console.log('  ✗ ' + name + (extra ? ' → ' + extra : ''));
    }
  }

  const bPlaces = (before['data.json'] || {}).places || [];
  const bRecords = (before['data.json'] || {}).records || [];
  const bPeople = (before['population.json'] || {}).people || [];
  const bLogs = (before['worklogs.json'] || {}).logs || [];
  const bTodos = (before['todos.json'] || {}).todos || [];

  console.log('\n===== 迁移结果 =====');
  check('界面读到的场所数与磁盘一致', after.places === bPlaces.length, after.places + ' / ' + bPlaces.length);
  check('巡查记录数一致', after.records === bRecords.length, after.records + ' / ' + bRecords.length);
  check('人口数一致', after.people === bPeople.length, after.people + ' / ' + bPeople.length);
  check('工作记录数一致', after.logs === bLogs.length, after.logs + ' / ' + bLogs.length);
  check('待办数一致', after.todos === bTodos.length, after.todos + ' / ' + bTodos.length);
  check('没有卡在锁屏', after.hasLock === false);
  check('没有进入只读模式', after.banner === 'none', 'banner=' + after.banner);
  check('界面正常渲染出内容', after.viewHtmlLen > 500, 'html 长度 ' + after.viewHtmlLen);

  console.log('\n===== 数据内容逐条比对 =====');
  const nPlaces = (now['data.json'] || {}).places || [];
  const nRecords = (now['data.json'] || {}).records || [];
  const nPeople = (now['population.json'] || {}).people || [];
  const nLogs = (now['worklogs.json'] || {}).logs || [];
  const nTodos = (now['todos.json'] || {}).todos || [];

  function sameFields(a, b, skip) {
    const ka = Object.keys(a).filter((k) => skip.indexOf(k) === -1).sort();
    const kb = Object.keys(b).filter((k) => skip.indexOf(k) === -1).sort();
    if (JSON.stringify(ka) !== JSON.stringify(kb)) return false;
    return ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
  }
  const SKIP = ['version', 'updatedAt', 'photos'];

  check('场所字段逐条未变（忽略版本/时间/照片）',
    bPlaces.length === nPlaces.length && bPlaces.every((p, i) => sameFields(p, nPlaces[i], SKIP)));
  check('巡查记录逐条未变',
    bRecords.length === nRecords.length && bRecords.every((r, i) => sameFields(r, nRecords[i], SKIP)));
  check('人口记录逐条未变',
    bPeople.length === nPeople.length && bPeople.every((p, i) => sameFields(p, nPeople[i], SKIP)));
  check('工作记录逐条未变',
    bLogs.length === nLogs.length && bLogs.every((p, i) => sameFields(p, nLogs[i], SKIP)));
  check('待办逐条未变',
    bTodos.length === nTodos.length && bTodos.every((p, i) => sameFields(p, nTodos[i], SKIP)));
  check('身份证明文没被改动', JSON.stringify(bPeople.map((p) => p.idCard)) === JSON.stringify(nPeople.map((p) => p.idCard)));
  check('data.json 版本升到 2', (now['data.json'] || {}).version === 2);
  check('迁移前快照已备份', fs.existsSync(path.join(DATA, 'backups')) &&
    fs.readdirSync(path.join(DATA, 'backups')).some((f) => f.endsWith('.json.gz')));

  console.log('\n' + '='.repeat(52));
  console.log(`结果：${pass} 通过 / ${fail} 失败`);
  if (fs.existsSync(path.join(TMP, 'shot.png'))) console.log('截图：' + path.join(TMP, 'shot.png'));
  if (fail) process.exit(1);
  console.log('全部通过 ✅（真实数据副本可安全迁移）');
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch (e) {
    /* 忽略 */
  }
});
