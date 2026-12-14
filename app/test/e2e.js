/**
 * 界面层验收脚本（启动真实 Electron 窗口，做完事自动退出）
 *
 * 用法：node test/e2e.js
 * 覆盖：老数据自动迁移、照片落盘、界面能不能真的显示出照片、新增照片流程、备份页统计
 *
 * 全程在系统临时目录里跑，不碰 D:\社区台账 的真实数据。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const APP_DIR = path.resolve(__dirname, '..');
// 默认用开发版 electron；设了 LEDGER_BIN 就跑打包后的 exe
const ELECTRON = process.env.LEDGER_BIN || path.join(APP_DIR, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_PACKAGED = !!process.env.LEDGER_BIN;

// 用项目自带的真实 PNG 做素材。
// 注意：网上抄来的"1x1 最小 JPEG"很多是残缺的，能被当文件存下来但解码不出来，
// 会让人误以为是协议有问题。素材必须是真正能解码的图片。
const PNG_B64 = fs.readFileSync(path.join(APP_DIR, 'build', 'icon.png')).toString('base64');
const DATA_URL = 'data:image/png;base64,' + PNG_B64;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-e2e-'));
const DATA = path.join(TMP, 'data');
const CFG = path.join(TMP, 'cfg');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(CFG, { recursive: true });

// 造一份 v1 老数据：两张场所照片、一张巡查照片，全是内嵌 base64
fs.writeFileSync(
  path.join(DATA, 'data.json'),
  JSON.stringify(
    {
      version: 1,
      createdAt: new Date().toISOString(),
      places: [
        { id: 'p-old1', name: '老数据带照片的店', address: '测试路 1 号', photos: [DATA_URL, DATA_URL] },
        { id: 'p-old2', name: '没有照片的店', address: '测试路 2 号', photos: [] }
      ],
      records: [
        {
          id: 'r-old1',
          placeId: 'p-old1',
          placeName: '老数据带照片的店',
          time: '2026-11-01T09:00',
          inspector: '木狐禅',
          content: '消防设施完好',
          photos: [DATA_URL]
        }
      ]
    },
    null,
    2
  ),
  'utf8'
);
fs.writeFileSync(path.join(DATA, 'population.json'), JSON.stringify({ version: 1, people: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'worklogs.json'), JSON.stringify({ version: 1, logs: [] }), 'utf8');
fs.writeFileSync(path.join(DATA, 'todos.json'), JSON.stringify({ version: 1, todos: [] }), 'utf8');
fs.writeFileSync(path.join(CFG, 'config.json'), JSON.stringify({ dataDir: DATA }), 'utf8');
fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }), 'utf8');

/* ---------- 注入到页面里跑的断言 ---------- */

const INJECT = `
(async function () {
  var out = [];
  function ok(name, cond, extra) {
    out.push({ r: cond ? 'PASS' : 'FAIL', name: name, extra: extra || '' });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  try {
    await sleep(500);
    ok('页面加载后数据已就绪', typeof places !== 'undefined' && places.length === 2,
       'places=' + (typeof places !== 'undefined' ? places.length : '?'));

    // 迁移后 places 里的照片应是相对路径，不是 data:
    var all = [];
    places.forEach(function (p) { (p.photos || []).forEach(function (v) { all.push(v); }); });
    records.forEach(function (r) { (r.photos || []).forEach(function (v) { all.push(v); }); });
    ok('迁移后照片引用变成相对路径', all.length === 3 && all.every(function (v) {
      return /^\\d{4}-\\d{2}\\//.test(v);
    }), '实际：' + JSON.stringify(all));

    // 关键一条：自定义协议地址能不能真的显示出来
    var url = photoSrc(all[0]);
    ok('photoSrc 拼出照片协议地址', /^ledger-photo:\\/\\//.test(url), url);

    var probe = new Image();
    var loaded = await new Promise(function (res) {
      probe.onload = function () { res(probe.naturalWidth > 0); };
      probe.onerror = function (ev) { res(false); };
      probe.src = url;
      setTimeout(function () { res(false); }, 4000);
    });
    ok('照片在界面上能真正显示（自定义协议可访问）', loaded, 'src=' + url);

    // 诊断：直接 fetch 看协议返回了什么
    try {
      var resp = await fetch(url);
      var blob = await resp.blob();
      ok('fetch 能拿到照片', resp.status === 200 && blob.size > 0,
         'status=' + resp.status + ' size=' + blob.size + ' type=' + blob.type);
    } catch (e) {
      ok('fetch 能拿到照片', false, '异常：' + e.message);
    }

    // 走一遍真实交互：打开场所详情，场所自身 2 张 + 巡查记录 1 张
    openDetail('p-old1');
    await sleep(300);
    var thumbs = document.querySelectorAll('#modal .thumb img');
    ok('场所详情里渲染出缩略图', thumbs.length >= 3, '数量=' + thumbs.length);
    var first = thumbs[0];
    var thumbLoaded = await new Promise(function (res) {
      if (first.complete) return res(first.naturalWidth > 0);
      first.onload = function () { res(first.naturalWidth > 0); };
      first.onerror = function () { res(false); };
      setTimeout(function () { res(false); }, 4000);
    });
    ok('缩略图实际加载成功', thumbLoaded, 'naturalWidth=' + (first ? first.naturalWidth : '?'));
    closeModal();

    // 新增照片：走一遍真实落盘流程
    var saved = await API.photoSave('${DATA_URL}');
    ok('photoSave 返回相对路径', /^\\d{4}-\\d{2}\\//.test(saved.rel || ''), JSON.stringify(saved));

    await API.put('places', {
      id: 'p-new-photo', name: '新拍照片的店', address: '测试路 3 号', photos: [saved.rel]
    });
    await load();
    render();
    await sleep(200);
    var p2 = places.filter(function (x) { return x.id === 'p-new-photo'; })[0];
    ok('新场所已写入并带照片', !!p2 && (p2.photos || []).length === 1,
       p2 ? JSON.stringify(p2.photos) : '没找到记录');
    ok('新场所照片引用是相对路径', !!p2 && /^\\d{4}-\\d{2}\\//.test(p2.photos[0]));

    // 完整用户流程：canvas 压缩 → addPhotos → 落盘 → 弹窗里能看见
    var cv = document.createElement('canvas');
    cv.width = 60; cv.height = 45;
    var g = cv.getContext('2d');
    g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, 60, 45);
    g.fillStyle = '#ffffff'; g.fillRect(10, 10, 20, 12);
    var realJpeg = cv.toDataURL('image/jpeg', 0.8);

    var blob = await (await fetch(realJpeg)).blob();
    var fakeFile = new File([blob], 'test.jpg', { type: 'image/jpeg' });
    editPlace(null);
    await sleep(120);
    addPhotos([fakeFile]);
    await waitPhotos();
    ok('addPhotos 走完落盘，tempPhotos 里只存相对路径',
       tempPhotos.length === 1 && /^\\d{4}-\\d{2}\\//.test(tempPhotos[0]),
       JSON.stringify(tempPhotos));
    var tImg = document.querySelector('#thumbs img');
    var tOk = await new Promise(function (res) {
      if (!tImg) return res(false);
      if (tImg.complete) return res(tImg.naturalWidth > 0);
      tImg.onload = function () { res(tImg.naturalWidth > 0); };
      tImg.onerror = function () { res(false); };
      setTimeout(function () { res(false); }, 4000);
    });
    ok('弹窗里刚加的照片能显示出来', tOk,
       tImg ? ('w=' + tImg.naturalWidth + ' src=' + tImg.getAttribute('src')) : '没有 img');
    closeModal();
    await sleep(100);

    // 备份页：照片统计要能出来
    view = 'backup';
    render();
    await sleep(300);
    var body = document.getElementById('view').innerText || '';
    ok('备份页显示照片张数', body.indexOf('照片文件') > -1 && /共\\s*[1-9]\\d*\\s*张/.test(body.replace(/\\n/g, ' ')),
       body.replace(/\\n/g, ' ').slice(0, 200));
    ok('备份页有完整备份入口', body.indexOf('完整备份到文件夹') > -1);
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
    const child = spawn(ELECTRON, args, {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stderr = '';
    child.stdout.on('data', (d) => (stderr += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));

    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch (e) {
        /* 忽略 */
      }
    }, 60000);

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
    const r = await runOnce();
    lastLog = r.stderr;
    results = readResults();
    if (!results) {
      // 每次重试换一份干净配置，避免上次的半成品状态干扰
      fs.writeFileSync(path.join(CFG, 'settings.json'), JSON.stringify({ passwordSalt: '', passwordHash: '' }));
    }
  }

  console.log('\n===== 界面断言 =====');
  let pass = 0;
  let fail = 0;
  if (!results) {
    console.log('没有拿到结果，进程输出：');
    console.log(lastLog.slice(0, 3000));
    console.log('\n启动日志：');
    const p = path.join(CFG, 'startup.log');
    if (fs.existsSync(p)) console.log(fs.readFileSync(p, 'utf8').slice(-3000));
    process.exit(1);
  }
  results.forEach((x) => {
    if (x.r === 'PASS') pass += 1;
    else fail += 1;
    console.log('  ' + (x.r === 'PASS' ? '✓' : '✗') + ' ' + x.name + (x.extra ? ' → ' + x.extra : ''));
  });

  console.log('\n===== 磁盘断言 =====');
  function check(name, fn) {
    try {
      fn();
      pass += 1;
      console.log('  ✓ ' + name);
    } catch (e) {
      fail += 1;
      console.log('  ✗ ' + name + ' → ' + e.message);
    }
  }
  const assert = require('assert');

  check('data.json 里已经没有 base64', () => {
    const raw = fs.readFileSync(path.join(DATA, 'data.json'), 'utf8');
    assert.ok(raw.indexOf('data:image') === -1, '仍含 data:image');
  });
  check('数据结构版本升到 2', () => {
    const d = JSON.parse(fs.readFileSync(path.join(DATA, 'data.json'), 'utf8'));
    assert.strictEqual(d.version, 2);
  });
  check('photos 目录里落了 5 个文件（3 迁移 + 1 直接存 + 1 走上传流程）', () => {
    const walk = (dir) =>
      fs.readdirSync(dir, { withFileTypes: true }).reduce((n, d) => {
        if (d.isDirectory()) return n + walk(path.join(dir, d.name));
        return n + 1;
      }, 0);
    const n = walk(path.join(DATA, 'photos'));
    assert.strictEqual(n, 5, '实际 ' + n + ' 个');
  });
  check('迁移前的快照备份存在', () => {
    const bak = path.join(DATA, 'backups');
    const files = fs.existsSync(bak) ? fs.readdirSync(bak).filter((f) => f.endsWith('.json.gz')) : [];
    assert.ok(files.length >= 1, 'backups 里没有 .gz 文件');
  });

  console.log('\n' + '='.repeat(52));
  console.log(`结果：${pass} 通过 / ${fail} 失败`);

  const logPath2 = path.join(CFG, 'startup.log');
  if (fs.existsSync(logPath2)) {
    const lines = fs
      .readFileSync(logPath2, 'utf8')
      .split('\n')
      .filter((l) => /\[(photo|migrate|boot)\]/.test(l));
    if (lines.length) {
      console.log('\n===== 启动日志 =====');
      lines.slice(-16).forEach((l) => console.log('  ' + l));
    }
  }

  if (fs.existsSync(path.join(TMP, 'shot.png'))) {
    console.log('\n截图：' + path.join(TMP, 'shot.png'));
  }
  if (fail) process.exit(1);
  console.log('全部通过 ✅');
  try {
    fs.rmSync(TMP, { recursive: true, force: true });
  } catch (e) {
    /* 忽略 */
  }
})();
