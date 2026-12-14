#!/usr/bin/env node
/*
 * 生成给 GitHub Releases 用的副本。
 *
 * GitHub 的附件名只接受 ASCII，中文会被整个替换成 `-`，
 * `社区个人工作资料管理-安装版-1.0.0.exe` 传上去会变成 `-.-1.0.0.exe`，
 * 两个文件就分不清了。所以本地保留中文名（日常用、归档用），
 * 另外复制一份英文名的到 build/out/upload/，上传时只拖这里的文件。
 *
 *   node build/make-upload-assets.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PKG = require('../package.json');
const OUT = path.join(__dirname, 'out');
const UP = path.join(OUT, 'upload');
const VER = PKG.version;

const md5 = (p) => crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex');

/* 「免安装版」里也含「安装版」三个字，必须先判免安装 */
function kindOf(name) {
  if (/免安装|portable/i.test(name)) return 'portable';
  if (/安装|setup|install/i.test(name)) return 'setup';
  return null;
}

if (!fs.existsSync(OUT)) {
  console.log('\u2717 找不到 build/out，先跑 npm run dist');
  process.exit(1);
}

const exes = fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith('.exe'));
if (!exes.length) {
  console.log('\u2717 build/out 里没有 exe，先跑 npm run dist');
  process.exit(1);
}

fs.mkdirSync(UP, { recursive: true });

/* 清掉上一版留下的 upload 文件，免得把旧版本一起传上去 */
for (const f of fs.readdirSync(UP)) fs.rmSync(path.join(UP, f), { force: true });

const rows = [];
let bad = 0;

for (const f of exes) {
  const kind = kindOf(f);
  if (!kind) {
    console.log('  跳过（认不出是安装版还是免安装版）：' + f);
    bad++;
    continue;
  }
  const target = `community-ledger-${VER}-${kind}-x64.exe`;
  const from = path.join(OUT, f);
  const to = path.join(UP, target);
  fs.copyFileSync(from, to);

  const a = md5(from);
  const b = md5(to);
  const size = fs.statSync(to).size;
  const same = a === b && size === fs.statSync(from).size;
  if (!same) bad++;

  rows.push({ kind, target, size, md5: b, src: f, same });
}

console.log('版本 ' + VER + '，输出目录 build/out/upload/');
console.log('');
for (const r of rows) {
  console.log((r.same ? '  \u2713 ' : '  \u2717 ') + r.target);
  console.log('      ' + (r.size / 1048576).toFixed(2) + ' MB  ·  md5 ' + r.md5);
  console.log('      源文件 ' + r.src);
}

const setup = rows.find((r) => r.kind === 'setup');
const portable = rows.find((r) => r.kind === 'portable');
console.log('');
if (!setup) { console.log('\u2717 缺安装版 exe'); bad++; }
if (!portable) { console.log('\u2717 缺免安装版 exe'); bad++; }

if (bad) {
  console.log('结果：有 ' + bad + ' 项问题');
  process.exit(1);
}

console.log('结果：两个副本都生成好了 \u2713');
console.log('');
console.log('上传时只拖 build/out/upload/ 里的这两个文件。');
console.log('  安装版："' + setup.target + '"');
console.log('  免安装版："' + portable.target + '"');
