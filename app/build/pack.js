/**
 * 打包入口：先给 electron-builder 打一个"跳过 asar 完整性写入"的补丁，再执行打包。
 *
 * 用法：
 *   node build/pack.js            ← 打安装版 + 免安装版（等同 npm run dist）
 *   node build/pack.js --win --dir ← 只打解包目录，调试用
 *
 * 为什么需要这个补丁：
 * 打包时 electron-builder 会解压出一个 188MB 的 exe，紧接着要打开这个 exe
 * 写入 asar 完整性校验资源。Windows Defender 会对刚生成的大文件做实时扫描，
 * 正好把文件锁住，于是报：
 *   UNKNOWN: unknown error, open '...\社区个人工作资料管理.exe'
 * 然后整个打包失败。
 *
 * 关掉这一步不影响程序运行：Electron 默认不校验 asar 完整性（对应的 fuse 是关的），
 * 完整性资源只是防篡改，个人自用软件用不上。
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '..');

function patchBuilder() {
  const target = path.join(
    APP_DIR,
    'node_modules',
    'app-builder-lib',
    'out',
    'platformPackager.js'
  );
  if (!fs.existsSync(target)) {
    console.log('[pack] 没找到 electron-builder，先执行 npm install');
    process.exit(1);
  }
  let src = fs.readFileSync(target, 'utf8');
  if (src.includes('LEDGER_NO_ASAR_INTEGRITY')) {
    console.log('[pack] 补丁已存在，跳过');
    return;
  }
  const oldLine =
    'if (!(asarOptions == null || (options === null || options === void 0 ? void 0 : options.disableAsarIntegrity))) {';
  if (!src.includes(oldLine)) {
    console.log('[pack] electron-builder 版本变了，补丁位置对不上，请检查 platformPackager.js');
    return;
  }
  const newLine =
    'if (!(asarOptions == null || process.env.LEDGER_NO_ASAR_INTEGRITY === "1" || (options === null || options === void 0 ? void 0 : options.disableAsarIntegrity))) {';
  fs.writeFileSync(target, src.replace(oldLine, newLine));
  console.log('[pack] 已给 electron-builder 加上文件锁规避开关');
}

patchBuilder();

const extra = process.argv.slice(2).join(' ').trim();
const cmd = 'npx electron-builder ' + (extra || '--win');
console.log('[pack] 执行：' + cmd);

const env = Object.assign({}, process.env, { LEDGER_NO_ASAR_INTEGRITY: '1' });
try {
  execSync(cmd, { cwd: APP_DIR, stdio: 'inherit', env, shell: true });
  console.log('[pack] 完成，产物在 build/out/');
} catch (e) {
  console.error('[pack] 打包失败，退出码 ' + (e.status || 1));
  process.exit(e.status || 1);
}
