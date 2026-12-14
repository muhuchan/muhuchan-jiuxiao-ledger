/**
 * 绿色版打包：把 app 目录装进本地 electron 运行时，产出可直接双击的目录
 * 用法：node build/make-portable.js [输出目录]
 */
const fs = require('fs');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..');
const OUT = path.resolve(process.argv[2] || 'D:/社区个人工作资料管理');
const EXE_NAME = '社区个人工作资料管理.exe';
const ELECTRON_DIST = path.join(APP_DIR, 'node_modules', 'electron', 'dist');

if (!fs.existsSync(path.join(ELECTRON_DIST, 'electron.exe'))) {
  console.error('找不到 electron 运行时：' + ELECTRON_DIST);
  process.exit(1);
}

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}
function copyDir(src, dst, filter) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name), d = path.join(dst, name);
    const st = fs.statSync(s);
    if (filter && !filter(s, name, st)) continue;
    if (st.isDirectory()) copyDir(s, d, filter);
    else fs.copyFileSync(s, d);
  }
}

console.log('输出目录：' + OUT);
fs.mkdirSync(OUT, { recursive: true });

/* 1. electron 运行时（已存在且完好则跳过，避免每次重复复制 269MB） */
const exePath = path.join(OUT, EXE_NAME);
const haveRuntime = fs.existsSync(exePath) && fs.existsSync(path.join(OUT, 'icudtl.dat'));
if (haveRuntime) {
  console.log('运行时已存在，跳过复制');
} else {
  console.log('复制运行时...');
  rmrf(OUT);
  fs.mkdirSync(OUT, { recursive: true });
  copyDir(ELECTRON_DIST, OUT, (s, name) => {
    if (name === 'default_app.asar') return false;   // 用我们自己的 app
    return true;
  });
  /* 2. 改名主程序 */
  console.log('写入主程序...');
  fs.renameSync(path.join(OUT, 'electron.exe'), exePath);
  fs.rmSync(path.join(OUT, 'resources', 'app'), { recursive: true, force: true });
}

/* 3. 应用代码放进 resources/app */
console.log('复制应用代码...');
const appOut = path.join(OUT, 'resources', 'app');
rmrf(appOut);
fs.mkdirSync(appOut, { recursive: true });
const KEEP = ['main.js', 'preload.js', 'store.js', 'package.json', 'renderer', 'vendor'];
for (const k of KEEP) {
  const s = path.join(APP_DIR, k);
  if (!fs.existsSync(s)) continue;
  const d = path.join(appOut, k);
  if (fs.statSync(s).isDirectory()) copyDir(s, d);
  else fs.copyFileSync(s, d);
}
// 应用内的 package.json 精简：去掉 devDependencies / 打包脚本，避免 Electron 误判
const pkg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'package.json'), 'utf8'));
const slim = {
  name: pkg.name,
  productName: '社区个人工作资料管理',
  version: pkg.version,
  description: pkg.description,
  main: 'main.js',
  author: pkg.author,
  license: pkg.license,
  private: true,
};
fs.writeFileSync(path.join(appOut, 'package.json'), JSON.stringify(slim, null, 2), 'utf8');

/* 4. 图标随包带一份，便于以后换图标 */
const ico = path.join(APP_DIR, 'build', 'icon.ico');
if (fs.existsSync(ico)) fs.copyFileSync(ico, path.join(OUT, 'app.ico'));

/* 5. 极简启动器（万一 exe 被误改名） */
fs.writeFileSync(path.join(OUT, '启动.bat'),
  '@echo off\r\nstart "" "%~dp0' + EXE_NAME + '"\r\n', 'latin1');

/* 统计 */
let total = 0, files = 0;
(function walk(p) {
  for (const n of fs.readdirSync(p)) {
    const f = path.join(p, n), st = fs.statSync(f);
    if (st.isDirectory()) walk(f);
    else { total += st.size; files++; }
  }
})(OUT);
console.log('完成：' + files + ' 个文件，' + (total / 1024 / 1024).toFixed(1) + ' MB');
console.log('主程序：' + path.join(OUT, EXE_NAME));
