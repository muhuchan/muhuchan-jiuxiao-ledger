/**
 * 更新包自动同步：打包 → 归档到发布目录 → 改写四份说明。
 *
 * 用法：
 *   npm run release        ← 先打包，再同步（以后每次发版就跑这一条）
 *   npm run sync           ← 只同步，不重新打包（包已经在 build/out 里）
 *   node build/sync-archive.js --notes build/release/2026-1214.md
 *   node build/sync-archive.js --dry-run          ← 只打印要做什么，不动文件
 *
 * 它做什么：
 *   1. 读 build/release/<年-月日>.md 这份「更新说明」（摘要 / 要点 / 正文三段）
 *   2. 把 build/out 里的两个 exe 复制到发布目录，文件名后面加 -<后缀>
 *   3. 上一版 exe、asar 自动挪进「旧版本-xxx / 历史版本-xxx」文件夹
 *   4. 重打源码包（文件名带年份：社区个人工作资料管理-源码包-2026-1214.zip）
 *   5. 四份说明文本里的版本号、日期、exe 名、「这一版改了什么」段落自动改写
 *   6. md5 逐个比对，复制完的副本跟 build/out 不一致就报错退出
 *
 * 发布目录默认是 E:\AI\软件设计\社区个人工作管理软件，
 * 换机器时用环境变量 LEDGER_ARCHIVE 指过去，或改 build/release/state.json。
 *
 * 以后发版的流程：写一份 build/release/<年-月日>.md（摘要/要点/正文），跑 npm run release。
 * 说明文本不用手改，脚本会把这些地方重写：版本号、日期、exe 名、★ 本次改动段、
 * 本次更新说明全文、另一台电脑的抬头与备注段、asar 说明的标题与本次改动段。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFileSync } = require('child_process');

const APP_DIR = path.resolve(__dirname, '..');
const ROOT = path.resolve(APP_DIR, '..');
const OUT_DIR = path.join(APP_DIR, 'build', 'out');
const NOTES_DIR = path.join(APP_DIR, 'build', 'release');
const STATE_FILE = path.join(NOTES_DIR, 'state.json');
const DEFAULT_ARCHIVE = 'E:\\AI\\软件设计\\社区个人工作管理软件';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const opt = (name) => {
  const i = argv.indexOf(name);
  return i > -1 ? argv[i + 1] : undefined;
};
const DRY = has('--dry-run');
const NO_BUILD = has('--no-build');

const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const VER = pkg.version;

/* ---------------- 基础工具 ---------------- */

const style = {
  ok: (s) => console.log('  \u2713 ' + s),
  info: (s) => console.log('    ' + s),
  warn: (s) => console.log('  ! ' + s),
  step: (s) => console.log('\n\u25b6 ' + s),
};
function die(msg) {
  console.error('\n\u2717 ' + msg);
  process.exit(1);
}
function md5(file) {
  return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex');
}
function sizeOf(file) {
  return fs.statSync(file).size;
}
function mb(file) {
  return Math.round(sizeOf(file) / 1048576);
}
function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}
function move(from, to, label) {
  if (DRY) {
    style.info('[dry] 移动 ' + path.basename(from) + ' → ' + path.relative(ARCHIVE, to));
    return;
  }
  ensureDir(path.dirname(to));
  if (fs.existsSync(to)) die('目标已存在，不敢覆盖：' + to);
  fs.renameSync(from, to);
  style.info('归档 ' + (label || path.basename(from)) + ' → ' + path.relative(ARCHIVE, to));
}
function copy(from, to) {
  if (DRY) {
    style.info('[dry] 复制 → ' + path.relative(ARCHIVE, to));
    return;
  }
  ensureDir(path.dirname(to));
  fs.copyFileSync(from, to);
  style.info('写入 ' + path.relative(ARCHIVE, to) + '  (' + sizeOf(to) + ' 字节)');
}

/* 读文档时记住有没有 BOM、用的是 CRLF 还是 LF，写回时原样保留 */
function loadDoc(file) {
  if (!fs.existsSync(file)) die('找不到要改写的文档：' + file);
  let s = fs.readFileSync(file, 'utf8');
  const bom = s.charCodeAt(0) === 0xfeff;
  if (bom) s = s.slice(1);
  const eol = s.includes('\r\n') ? '\r\n' : '\n';
  return { file, bom, eol, text: s.replace(/\r\n/g, '\n'), original: s.replace(/\r\n/g, '\n') };
}
function saveDoc(doc) {
  if (doc.text === doc.original) {
    style.info('未变 ' + path.basename(doc.file));
    return;
  }
  if (DRY) {
    style.info('[dry] 会改写 ' + path.basename(doc.file));
    return;
  }
  fs.writeFileSync(doc.file, (doc.bom ? '\uFEFF' : '') + doc.text.replace(/\n/g, doc.eol), 'utf8');
  style.ok('改写 ' + path.basename(doc.file));
}
/* 把 from 到 to（不含 to）之间换掉；两处锚点都必须恰好命中一次 */
function splice(doc, fromRe, toRe, repl, label) {
  const s = doc.text;
  const a = s.search(fromRe);
  if (a < 0) die('[' + label + '] 找不到起点：' + fromRe);
  const rest = s.slice(a + 1);
  const b = rest.search(toRe);
  if (b < 0) die('[' + label + '] 找不到终点：' + toRe);
  const end = a + 1 + b;
  doc.text = s.slice(0, a) + repl + s.slice(end);
  style.info('更新「' + label + '」');
}
function sub(doc, re, repl, label, expect) {
  const hits = (doc.text.match(re) || []).length;
  if (expect !== undefined && hits !== expect) die('[' + label + '] 命中 ' + hits + ' 处，期望 ' + expect + ' 处');
  if (!hits) die('[' + label + '] 一处都没匹配上：' + re);
  doc.text = doc.text.replace(re, typeof repl === 'function' ? repl : () => repl);
  style.info('更新「' + label + '」×' + hits);
}

/* 中文按字数折行，续行缩进对齐 */
function wrap(text, indent, width, rest) {
  const chars = Array.from(text);
  const ascii = (c) => /^[\x00-\x7f]$/.test(c || '');
  const lines = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    cur += chars[i];
    if (cur.length < width) continue;
    // 已经在英文/数字/邮箱中间的话，继续吃到它结束，别劈开
    let j = i + 1;
    while (j < chars.length && ascii(chars[j]) && ascii(chars[j - 1]) && cur.length < width + 16) {
      cur += chars[j];
      i = j;
      j++;
    }
    lines.push(cur);
    cur = '';
  }
  if (cur) lines.push(cur);
  return lines.map((l, i) => (i === 0 ? indent : (rest === undefined ? indent : rest)) + l).join('\n');
}

/* ---------------- 读更新说明 ---------------- */

function parseNotes(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const first = raw.split('\n')[0].trim();
  const m = /^#\s*(\d{4})-(\d{2})-(\d{2})\s*(?:[-\u2014\uff0d]\s*(\d{4}[a-z]?))?\s*$/.exec(first);
  if (!m) die('更新说明第一行要写成「# 2026-12-14 -1214」，现在是：' + first);
  const year = m[1];
  const date = m[1] + '-' + m[2] + '-' + m[3];
  const suffix = m[4] || (m[2] + m[3]);
  const secs = {};
  let cur = null;
  for (const ln of raw.split('\n')) {
    const h = /^##\s*(\S+)\s*$/.exec(ln);
    if (h) {
      cur = h[1];
      secs[cur] = [];
      continue;
    }
    if (cur) secs[cur].push(ln);
  }
  const get = (name) => (secs[name] || []).join('\n').trim();
  const points = get('要点')
    .split('\n')
    .filter((l) => /^[-·]\s*/.test(l.trim()))
    .map((l) => l.trim().replace(/^[-·]\s*/, ''));
  const body = get('正文');
  const summary = get('摘要').replace(/\n/g, '');
  if (!summary) die('更新说明缺「## 摘要」（一句话概括这一版）');
  if (!points.length) die('更新说明缺「## 要点」（列出改动，一行一条）');
  if (!body) die('更新说明缺「## 正文」（本次更新说明.txt 的全文）');
  return { year, suffix, date, summary, points, body };
}

/* ---------------- 定位发布目录 ---------------- */

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (e) {
    return {};
  }
}
const state = readState();
const ARCHIVE = process.env.LEDGER_ARCHIVE || state.archive || DEFAULT_ARCHIVE;

/* ---------------- 主流程 ---------------- */

const notesFile = opt('--notes')
  ? path.resolve(opt('--notes'))
  : (() => {
      const list = fs.existsSync(NOTES_DIR)
        ? fs.readdirSync(NOTES_DIR).filter((f) => /^\d{4}-\d{4}[a-z]?\.md$/.test(f)).sort()
        : [];
      if (!list.length) die('build/release/ 里没有更新说明（形如 2026-1214.md）');
      return path.join(NOTES_DIR, list[list.length - 1]);
    })();

const notes = parseNotes(notesFile);
const SUF = notes.suffix;
const [, YYYY, MM, DD] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(notes.date);
const dateCN = YYYY + ' 年 ' + Number(MM) + ' 月 ' + Number(DD) + ' 日';
const shortCN = (() => {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(notes.date);
  return Number(m) + ' 月 ' + Number(d) + ' 日';
})();
const dateCompact = notes.date.replace(/-/g, '');
const th = String.fromCharCode(0x2501).repeat(6);

console.log('更新说明：' + path.relative(ROOT, notesFile));
console.log('发布目录：' + ARCHIVE);
console.log('版本 ' + VER + '  后缀 -' + SUF + '  日期 ' + notes.date);
if (DRY) console.log('（--dry-run：只打印，不动文件）');

if (!fs.existsSync(ARCHIVE)) {
  style.warn('发布目录不存在，跳过同步（程序已打包，包在 build/out）');
  process.exit(0);
}

/* 1. 打包 */
if (!NO_BUILD) {
  style.step('打包');
  execFileSync(process.execPath, [path.join(__dirname, 'pack.js'), '--win'], {
    cwd: APP_DIR,
    stdio: 'inherit',
  });
} else {
  style.step('跳过打包（--no-build）');
}

const EXE_INST = path.join(OUT_DIR, '社区个人工作资料管理-安装版-' + VER + '.exe');
const EXE_PORT = path.join(OUT_DIR, '社区个人工作资料管理-免安装版-' + VER + '.exe');
const ASAR = path.join(OUT_DIR, 'win-unpacked', 'resources', 'app.asar');
[EXE_INST, EXE_PORT, ASAR].forEach((f) => {
  if (!fs.existsSync(f)) die('找不到打包产物：' + f + '\n先跑 npm run dist');
});

/* 2. 发布目录里的三个位置 */
const DIR_PKG = path.join(ARCHIVE, '社区个人工作资料管理（安装包）');
const DIR_UPG = path.join(ARCHIVE, '换电脑升级用-最新版');
const DIR_ASAR = path.join(DIR_UPG, '单独替换用-app.asar');
if (!fs.existsSync(DIR_PKG) || !fs.existsSync(DIR_UPG)) die('发布目录结构变了，找不到安装包/换电脑文件夹：' + ARCHIVE);

/* 3. 认上一版后缀 */
const exeRe = new RegExp('-1\\.0\\.0-(\\d{4}[a-z]?)\\.exe$');
function prevSuffix() {
  const cands = [];
  for (const dir of [DIR_PKG, DIR_UPG]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const m = exeRe.exec(f);
      if (m && m[1] !== SUF) cands.push({ suf: m[1], t: fs.statSync(path.join(dir, f)).mtimeMs });
    }
  }
  if (!cands.length) {
    // 目录里只剩本版时，从归档子文件夹名里认上一版
    for (const dir of [DIR_PKG, DIR_UPG]) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        const m = /^(?:旧版本|历史版本)-(\d{4}[a-z]?)$/.exec(f);
        if (m && m[1] !== SUF) cands.push({ suf: m[1], t: fs.statSync(path.join(dir, f)).mtimeMs });
      }
    }
  }
  cands.sort((a, b) => b.t - a.t);
  return cands.length ? cands[0].suf : null;
}
const PREV = prevSuffix();
const RERUN = state.suffix === SUF;   // 同一版重复同步：不重复归档旧文件
if (RERUN) style.info('这一版已经同步过，按覆盖处理（不再归档）');

/* 4. 归档旧 exe / 旧 asar，放新 exe */
style.step('同步可执行文件');
for (const [dir, sub] of RERUN ? [] : [[DIR_PKG, '旧版本-'], [DIR_UPG, '历史版本-']]) {
  const fresh = new Set([md5(EXE_INST), md5(EXE_PORT)]);
  const old = fs.readdirSync(dir).filter((f) => {
    const m = exeRe.exec(f);
    return m && m[1] !== SUF && !fresh.has(md5(path.join(dir, f)));
  });
  for (const f of old) {
    move(path.join(dir, f), path.join(dir, sub + (PREV || 'old'), f));
  }
}
if (PREV && !RERUN) {
  const oldAsar = path.join(DIR_ASAR, 'app.asar');
  if (fs.existsSync(oldAsar) && md5(oldAsar) === md5(ASAR)) {
    style.info('asar 已经是最新的，跳过归档');
  } else if (fs.existsSync(oldAsar)) {
    move(oldAsar, path.join(DIR_UPG, '历史版本-' + PREV, 'app-' + PREV + '.asar'), 'app.asar(' + PREV + ')');
  }
  style.info('上一版：-' + PREV);
} else {
  style.info('没找到上一版（首次同步）');
}

copy(EXE_INST, path.join(DIR_PKG, '社区个人工作资料管理-安装版-' + VER + '-' + SUF + '.exe'));
copy(EXE_PORT, path.join(DIR_PKG, '社区个人工作资料管理-免安装版-' + VER + '-' + SUF + '.exe'));
copy(EXE_INST, path.join(DIR_UPG, '社区个人工作资料管理-安装版-' + VER + '-' + SUF + '.exe'));
copy(EXE_PORT, path.join(DIR_UPG, '社区个人工作资料管理-免安装版-' + VER + '-' + SUF + '.exe'));
copy(ASAR, path.join(DIR_ASAR, 'app.asar'));

/* 5. 使用说明跟着源码走 */
const GUIDE = path.join(ROOT, '台账客户端_使用说明.md');
if (fs.existsSync(GUIDE)) copy(GUIDE, path.join(DIR_PKG, '台账客户端_使用说明.md'));

/* 6. 重打源码包 */
style.step('源码包');
const ZIP7 = [
  path.join(APP_DIR, 'node_modules', '7zip-bin', 'win', 'x64', '7za.exe'),
  'C:\\Program Files\\7-Zip\\7z.exe',
].find((p) => fs.existsSync(p));
const zipName = '社区个人工作资料管理-源码包-' + notes.year + '-' + SUF + '.zip';
const ZIP_OUT = path.join(ARCHIVE, zipName);

function packSource() {
  if (!ZIP7) {
    style.warn('没找到 7za/7z，跳过源码包');
    return;
  }
  const stg = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-src-'));
  const inner = '社区个人工作资料管理-源码包-' + notes.year + '-' + SUF;
  /* 自己递归复制（fs.cpSync 在 Windows + 中文路径下会崩，别用） */
  const copyTree = (from, to) => {
    const st = fs.statSync(from);
    if (st.isDirectory()) {
      ensureDir(to);
      for (const name of fs.readdirSync(from)) copyTree(path.join(from, name), path.join(to, name));
    } else {
      ensureDir(path.dirname(to));
      fs.copyFileSync(from, to);
    }
  };
  const put = (from, to) => {
    if (!fs.existsSync(from)) return;
    copyTree(from, path.join(stg, inner, to));
  };
  const files = ['README.md', 'LICENSE', '.gitignore', '.gitattributes', '台账客户端_使用说明.md', '启动台账.bat'];
  files.forEach((f) => put(path.join(ROOT, f), f));
  ['main.js', 'preload.js', 'store.js', 'package.json', 'package-lock.json'].forEach((f) =>
    put(path.join(APP_DIR, f), 'app/' + f)
  );
  put(path.join(APP_DIR, 'renderer', 'index.html'), 'app/renderer/index.html');
  put(path.join(APP_DIR, 'vendor'), 'app/vendor');
  ['gen-icon.js', 'make-portable.js', 'pack.js', 'seed-demo.js', 'verify-seed.js', 'icon.ico', 'icon.png'].forEach((f) =>
    put(path.join(APP_DIR, 'build', f), 'app/build/' + f)
  );
  put(path.join(APP_DIR, 'test'), 'app/test');
  put(path.join(ROOT, 'docs', 'screenshots'), 'docs/screenshots');

  if (DRY) {
    style.info('[dry] 会重打源码包 ' + zipName);
    return;
  }
  if (fs.existsSync(ZIP_OUT)) fs.rmSync(ZIP_OUT);
  execFileSync(ZIP7, ['a', '-tzip', '-mx=9', ZIP_OUT, inner], { cwd: stg, stdio: 'ignore' });
  fs.rmSync(stg, { recursive: true, force: true });
  style.ok('源码包 ' + zipName + '  (' + sizeOf(ZIP_OUT) + ' 字节)');
}
/* 以前那个没带版本号的源码包，顺手改成带版本的名字 */
const legacyZip = path.join(ARCHIVE, '社区个人工作资料管理-源码包.zip');
if (fs.existsSync(legacyZip) && PREV) {
  move(legacyZip, path.join(ARCHIVE, '社区个人工作资料管理-源码包-' + notes.year + '-' + PREV + '.zip'), '老源码包');
}
packSource();

/* 7. 改写四份说明 */
style.step('改写说明文本');

const sizeInst = sizeOf(EXE_INST);
const sizePort = sizeOf(EXE_PORT);

/* 7a. 安装前请先看这个.txt */
{
  const d = loadDoc(path.join(DIR_PKG, '安装前请先看这个.txt'));
  sub(
    d,
    /^版本 [\d.]+（.*?）｜ 文件名带 -\S+ 的是最新版\n（.*）$/m,
    '版本 ' + VER + '（' + dateCN + '构建）｜ 文件名带 -' + SUF + ' 的是最新版\n（' + notes.summary + '）',
    '抬头',
    1
  );
  sub(d, /-1\.0\.0-\d{4}[a-z]?\.exe/g, '-' + VER + '-' + SUF + '.exe', 'exe 文件名');
  sub(d, /约 \d+MB/g, '约 ' + mb(EXE_INST) + 'MB', '体积');
  sub(d, /^「旧版本-[^\n]*」文件夹里是前几天的版本/m, (all) => {
    if (all.includes('旧版本-' + PREV + '」')) return all;
    return (PREV ? '「旧版本-' + PREV + '」' : '') + all;
  }, '旧版本列表');

  const star = notes.points
    .map((p, i) => '\u2460\u2461\u2462\u2463\u2464\u2465\u2466\u2467\u2468'[i] + ' ' + p)
    .map((line) => wrap(line, '  ', 44, '     '))
    .join('\n');
  splice(
    d,
    /^★ /m,
    /\n\n\n\u2501{6} 这个软件能做什么/,
    '★ 这一版改了什么（详细说明见同文件夹「本次更新说明.txt」）：\n' +
      star +
      '\n  数据格式仍是 v2，老数据打开就是对的；功能与上一版一致，原有数据一条都不会少。',
    '本次改动段'
  );
  saveDoc(d);
}

/* 7b. 本次更新说明.txt —— 正文整篇来自更新说明 */
{
  const doc = loadDoc(path.join(DIR_PKG, '本次更新说明.txt'));
  doc.text =
    notes.body.trim() +
    '\n\n\n\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014\n' +
    '本次归档（脚本自动写入，不用手改）\n' +
    '· 安装版 ' + sizeInst + ' 字节、免安装版 ' + sizePort + ' 字节；' +
    'md5 ' + md5(EXE_INST).slice(0, 8) + ' / ' + md5(EXE_PORT).slice(0, 8) + '\n' +
    '· 上一版 -' + (PREV || '无') + ' 已移入「' + (PREV ? '旧版本-' + PREV : '（首次同步）') + '」文件夹\n' +
    '· 源码包：社区个人工作资料管理-源码包-' + notes.year + '-' + SUF + '.zip\n';
  saveDoc(doc);
}

/* 7c. 另一台电脑怎么升级.txt */
{
  const d = loadDoc(path.join(DIR_UPG, '另一台电脑怎么升级.txt'));
  sub(d, /^（把旧版升到 .*?，两个新包都在本文件夹里）$/m, '（把旧版升到 ' + dateCN + '这版 -' + SUF + '，两个新包都在本文件夹里）', '抬头', 1);
  sub(d, /-1\.0\.0-\d{4}[a-z]?\.exe/g, '-' + VER + '-' + SUF + '.exe', 'exe 文件名');
  splice(
    d,
    /^这一版/m,
    /\n\n\n〇、先认清哪个是新包/,
    wrap('这一版' + notes.summary + '。', '', 43, '') + '\n' +
      '之前的功能（走访记录三项扩展、关于软件页、待办完成自动记工作记录、场所和巡查记录筛选、\n' +
      '巡查到期提醒、隐患闭环、户籍地址）一个都没丢，数据格式仍是 v2。',
    '这一版说明'
  );
  splice(
    d,
    /^本文件夹里的两个 exe 名字后面带/m,
    /\n\n\n一、升级步骤/,
    '本文件夹里的两个 exe 名字后面带「-' + SUF + '」，就是最新那版。\n' +
      '只从本文件夹拷，别去别处找同名文件。更早的版本收在「历史版本-xxx」文件夹里，\n' +
      '数据相通、能互相打开，但界面和署名不是最新的。',
    '认包提示'
  );

  /* 备注里的版本块：同名块先删掉，再插到最前面（幂等，重复跑不会叠） */
  const head = '【' + shortCN + '这版 -' + SUF + '】';
  const block =
    head + '\n' +
    notes.points
      .map((p) => '· ' + p)
      .map((l) => wrap(l, '', 58, '  '))
      .join('\n') + '\n';
  const mark = '备注：这次升级真正变了什么\n\n';
  const at = d.text.indexOf(mark);
  if (at < 0) die('[备注段] 找不到「备注：这次升级真正变了什么」');
  const bodyStart = at + mark.length;
  let tail = d.text.slice(bodyStart);
  const firstLine = tail.slice(0, tail.indexOf('\n') < 0 ? tail.length : tail.indexOf('\n'));
  if (firstLine.startsWith('\u3010') && firstLine.includes('-' + SUF)) {
    const nextBlock = tail.indexOf('\n\u3010');
    tail = nextBlock >= 0 ? tail.slice(nextBlock + 1) : '';
  }
  d.text = d.text.slice(0, bodyStart) + block + '\n' + tail;
  style.info('更新「备注里的本版块」');
  saveDoc(d);
}

/* 7d. 单独替换用 app.asar / 这个怎么用.txt */
{
  const f = path.join(DIR_ASAR, '这个怎么用.txt');
  if (fs.existsSync(f)) {
    const d = loadDoc(f);
    sub(d, /^这个 app\.asar 怎么用（.*?）$/m, '这个 app.asar 怎么用（' + dateCN + '版 -' + SUF + '）', '标题', 1);
    sub(d, /^已经打包好的完整程序代码，跟 -\S+ 的 exe 是同一份：$/m, '已经打包好的完整程序代码，跟 -' + SUF + ' 的 exe 是同一份：', '同一份说明');
    splice(
      d,
      /^  本次改动：/m,
      /^  功能已有：/m,
      '  本次改动：\n' +
        notes.points.map((p) => wrap('· ' + p, '    ', 34, '      ')).join('\n') + '\n',
      '本次改动'
    );
    sub(d, /-1\.0\.0-\d{4}[a-z]?\.exe/g, '-' + VER + '-' + SUF + '.exe', 'exe 文件名');
    sub(d, /app\.asar\.bak-\d{8}/g, 'app.asar.bak-' + dateCompact, '回退备份名');
    saveDoc(d);
  }
}

/* 8. 校验 */
style.step('校验');
if (!DRY) {
  const pairs = [
    [EXE_INST, path.join(DIR_PKG, '社区个人工作资料管理-安装版-' + VER + '-' + SUF + '.exe')],
    [EXE_PORT, path.join(DIR_PKG, '社区个人工作资料管理-免安装版-' + VER + '-' + SUF + '.exe')],
    [EXE_INST, path.join(DIR_UPG, '社区个人工作资料管理-安装版-' + VER + '-' + SUF + '.exe')],
    [EXE_PORT, path.join(DIR_UPG, '社区个人工作资料管理-免安装版-' + VER + '-' + SUF + '.exe')],
    [ASAR, path.join(DIR_ASAR, 'app.asar')],
  ];
  for (const [a, b] of pairs) {
    if (md5(a) !== md5(b)) die('md5 不一致：' + b);
  }
  style.ok(pairs.length + ' 个文件 md5 一致');
} else {
  style.info('[dry] 跳过 md5 校验');
}

/* 9. 记住这次的状态，下次用来认「上一版」 */
if (!DRY) {
  ensureDir(NOTES_DIR);
  fs.writeFileSync(
    STATE_FILE,
    JSON.stringify({ archive: ARCHIVE, version: VER, suffix: SUF, date: notes.date }, null, 2) + '\n',
    'utf8'
  );
  style.ok('已记录 build/release/state.json（后缀 -' + SUF + '）');
}

console.log('\n\u2714 同步完成：-' + SUF + ' 已进发布目录');
if (PREV) console.log('  上一版 -' + PREV + ' 已归档到「旧版本-' + PREV + '」「历史版本-' + PREV + '」');
