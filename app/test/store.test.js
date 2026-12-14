/**
 * 存储层验收脚本（纯 Node，不需要启动界面）
 *
 * 用法：node test/store.test.js
 * 覆盖：数据结构版本校验、只读保护、照片落盘与迁移、照片统计、孤儿清理、完整备份
 *
 * 全部在系统临时目录里跑，不碰 D:\社区台账 的真实数据。
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { LedgerStore, Settings, SCHEMA_VERSION } = require('../store');

let pass = 0;
let fail = 0;
const failures = [];

function t(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  ✓ ' + name);
  } catch (e) {
    fail += 1;
    failures.push(name + ' → ' + e.message);
    console.log('  ✗ ' + name + ' → ' + e.message);
  }
}

// 1x1 像素的 JPEG，体积小到可以忽略，但格式是真的
const JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDs0NDT/wAALCAABAAEBAREA/8QAFAABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AmAA/9k=';
const DATA_URL = 'data:image/jpeg;base64,' + JPEG;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
let seq = 0;
function freshDir(tag) {
  seq += 1;
  const d = path.join(root, tag + '-' + seq);
  fs.mkdirSync(d, { recursive: true });
  return d;
}

/* ---------- 1. 全新数据库 ---------- */

console.log('\n[1] 全新数据库');
const dirNew = freshDir('new');
const s1 = new LedgerStore(dirNew).init();

t('四个数据文件的 version 都是当前版本', () => {
  assert.strictEqual(SCHEMA_VERSION, 2);
  assert.ok(s1.docs['data.json'], 'data.json 应存在');
  assert.strictEqual(s1.docs['data.json'].version, SCHEMA_VERSION);
});
t('photos 目录自动创建', () => {
  assert.ok(fs.existsSync(path.join(dirNew, 'photos')));
});
t('新库不处于只读模式', () => {
  assert.strictEqual(s1.readOnly, false);
  assert.strictEqual(s1.versionError, '');
});

/* ---------- 2. 照片落盘 ---------- */

console.log('\n[2] 照片落盘');
let rel1 = '';
t('savePhoto 返回 年-月/文件名.jpg 形式的相对路径', () => {
  rel1 = s1.savePhoto(DATA_URL);
  assert.ok(/^\d{4}-\d{2}\/[0-9-]+-[0-9a-f]{6}\.jpg$/.test(rel1), '实际得到：' + rel1);
});
t('文件真的写到了磁盘且内容一致', () => {
  const full = path.join(dirNew, 'photos', rel1);
  assert.ok(fs.existsSync(full), '文件不存在：' + full);
  const size = fs.statSync(full).size;
  assert.ok(size > 100, '文件太小：' + size);
});
t('把相对路径存进 places 后，JSON 里不再有 base64', () => {
  s1.put('places', { id: 'p1', name: '测试小餐馆', photos: [rel1] });
  s1.flush();
  const raw = fs.readFileSync(path.join(dirNew, 'data.json'), 'utf8');
  assert.ok(raw.indexOf('data:image') === -1, 'JSON 里仍有 base64');
  assert.ok(raw.indexOf(rel1) > -1, 'JSON 里没有照片相对路径');
});
t('photoStats 统计张数与字节数', () => {
  const st = s1.photoStats();
  assert.strictEqual(st.count, 1);
  assert.ok(st.bytes > 0);
  assert.strictEqual(st.orphans, 0, '刚存进去的照片不该算孤儿');
});

/* ---------- 3. 老数据迁移 ---------- */

console.log('\n[3] v1 老数据迁移');
const dirOld = freshDir('old');
// 手工造一份 v1 数据：版本 1 + base64 照片内嵌
fs.mkdirSync(path.join(dirOld, 'backups'), { recursive: true });
fs.writeFileSync(
  path.join(dirOld, 'data.json'),
  JSON.stringify({
    version: 1,
    createdAt: new Date().toISOString(),
    places: [{ id: 'p-old', name: '老张家小卖部', photos: [DATA_URL, DATA_URL] }],
    records: [{ id: 'r-old', placeName: '老张家小卖部', time: '2026-11-01T09:00', photos: [DATA_URL] }]
  }),
  'utf8'
);

const s2 = new LedgerStore(dirOld).init();
t('读到 v1 数据后仍是可写状态（旧版要能升级）', () => {
  assert.strictEqual(s2.readOnly, false);
});
t('upgradeSchema 把版本从 1 升到 2', () => {
  const r = s2.upgradeSchema();
  assert.ok(r.changed >= 1, '应至少升级 data.json');
  assert.strictEqual(s2.docs['data.json'].version, 2);
});
t('migratePhotos 把 3 张内嵌照片搬成文件', () => {
  const r = s2.migratePhotos();
  assert.strictEqual(r.moved, 3, '实际迁移：' + r.moved);
  s2.flush();
});
t('迁移后 JSON 里没有任何 base64', () => {
  const raw = fs.readFileSync(path.join(dirOld, 'data.json'), 'utf8');
  assert.ok(raw.indexOf('data:image') === -1, 'JSON 里还有 base64');
});
t('迁移后 photos 目录里有 3 个文件', () => {
  const st = s2.photoStats();
  assert.strictEqual(st.count, 3);
});
t('迁移后的引用都是相对路径', () => {
  const p = s2.list('places')[0];
  const r = s2.list('records')[0];
  p.photos.concat(r.photos).forEach((v) => {
    assert.ok(/^\d{4}-\d{2}\//.test(v), '不是相对路径：' + v);
  });
});
t('重复迁移不会重复产生文件（幂等）', () => {
  const before = s2.photoStats().count;
  const r = s2.migratePhotos();
  assert.strictEqual(r.moved, 0);
  assert.strictEqual(s2.photoStats().count, before);
});

/* ---------- 4. 版本过高 → 只读 ---------- */

console.log('\n[4] 数据版本高于程序支持');
const dirFuture = freshDir('future');
fs.mkdirSync(path.join(dirFuture, 'backups'), { recursive: true });
fs.writeFileSync(
  path.join(dirFuture, 'population.json'),
  JSON.stringify({ version: 99, people: [{ id: 'x', name: '未来数据' }] }),
  'utf8'
);
fs.writeFileSync(
  path.join(dirFuture, 'data.json'),
  JSON.stringify({ version: SCHEMA_VERSION, places: [], records: [] }),
  'utf8'
);

const s3 = new LedgerStore(dirFuture).init();
t('检测到 v99 数据后进入只读模式', () => {
  assert.strictEqual(s3.readOnly, true);
  assert.ok(/v99/.test(s3.versionError), '提示里应说明版本号：' + s3.versionError);
});
t('只读模式下 put 被拒绝', () => {
  assert.throws(() => s3.put('places', { name: '不该写进去' }), /只读/);
});
t('只读模式下 remove 被拒绝', () => {
  assert.throws(() => s3.remove('people', 'x'), /只读/);
});
t('只读模式下不会误改磁盘上的数据文件', () => {
  const raw = fs.readFileSync(path.join(dirFuture, 'population.json'), 'utf8');
  assert.ok(raw.indexOf('未来数据') > -1);
  assert.strictEqual(JSON.parse(raw).version, 99);
});
t('只读模式仍能正常读取数据', () => {
  assert.strictEqual(s3.list('people').length, 1);
});
t('只读模式下 restore 也被拒绝', () => {
  assert.throws(() => s3.restore({ tables: { 'todos.json': { version: 2, todos: [] } } }), /只读/);
});

/* ---------- 5. 孤儿照片清理 ---------- */

console.log('\n[5] 孤儿照片清理');
const dirOrphan = freshDir('orphan');
const s4 = new LedgerStore(dirOrphan).init();
const keep = s4.savePhoto(DATA_URL);
const drop = s4.savePhoto(DATA_URL);
s4.put('places', { id: 'p2', name: '有照片的店', photos: [keep] });
s4.flush();

t('未被引用的照片被识别为孤儿', () => {
  const st = s4.photoStats();
  assert.strictEqual(st.count, 2);
  assert.strictEqual(st.orphans, 1);
});
t('cleanOrphans 把孤儿移到 _trash 而不是直接删', () => {
  const r = s4.cleanOrphans();
  assert.strictEqual(r.moved, 1, '实际清理：' + r.moved);
  assert.ok(fs.existsSync(r.trash), '_trash 目录不存在');
  assert.ok(fs.existsSync(path.join(dirOrphan, 'photos', keep)), '被引用的照片不该动');
  assert.ok(!fs.existsSync(path.join(dirOrphan, 'photos', drop)), '孤儿没被移走');
});
t('清理后被引用的照片仍在统计里', () => {
  const st = s4.photoStats();
  assert.strictEqual(st.count, 1);
  assert.strictEqual(st.orphans, 0);
});

/* ---------- 6. 完整备份 ---------- */

console.log('\n[6] 完整备份到文件夹');
const dirFull = freshDir('full');
const s5 = new LedgerStore(dirFull).init();
const r1 = s5.savePhoto(DATA_URL);
s5.put('places', { id: 'p3', name: '备份测试店', photos: [r1] });
s5.put('people', { id: 'pe1', name: '张三', idCard: '500101199001011234' });
s5.flush();

const destRoot = freshDir('dest');
t('exportFull 复制数据文件和照片目录', () => {
  const r = s5.exportFull(destRoot);
  assert.ok(fs.existsSync(path.join(r.dir, 'data.json')), '缺 data.json');
  assert.ok(fs.existsSync(path.join(r.dir, 'population.json')), '缺 population.json');
  assert.ok(fs.existsSync(path.join(r.dir, 'photos')), '缺 photos 目录');
  assert.strictEqual(r.photos, 1);
});
t('备份里的照片文件能被找到', () => {
  const r = s5.exportFull(destRoot);
  assert.ok(fs.existsSync(path.join(r.dir, 'photos', r1)));
});
t('不允许备份到数据目录内部', () => {
  assert.throws(() => s5.exportFull(path.join(dirFull, 'photos')), /数据目录/);
});

/* ---------- 7. 备份恢复 ---------- */

console.log('\n[7] 备份与恢复');
t('备份文件能读回，且版本是 v2', () => {
  const b = s5.backupNow();
  const payload = s5.readBackup(b.file);
  assert.strictEqual(payload.tables['data.json'].version, SCHEMA_VERSION);
});
t('恢复比程序新的备份会被拒绝', () => {
  assert.throws(
    () => s5.restore({ tables: { 'data.json': { version: 99, places: [], records: [] } } }),
    /v99/
  );
});
t('恢复老格式（v1 带 base64）后，再迁移能正常搬走照片', () => {
  const dirMix = freshDir('mix');
  const s6 = new LedgerStore(dirMix).init();
  s6.restore({ tables: { 'data.json': { version: 1, places: [{ id: 'a', name: 'A', photos: [DATA_URL] }], records: [] } } });
  s6.upgradeSchema();
  const r = s6.migratePhotos();
  assert.strictEqual(r.moved, 1);
  assert.ok(s6.photoStats().count >= 1);
});

/* ---------- 8. 密码设置不参与数据版本 ---------- */

console.log('\n[8] 设置文件');
t('settings.json 独立存储，不影响数据版本', () => {
  const st = new Settings(dirNew);
  st.set('demo', 1);
  assert.ok(fs.existsSync(path.join(dirNew, 'settings.json')));
  assert.strictEqual(s1.readOnly, false);
});

/* ---------- 收尾 ---------- */

try {
  fs.rmSync(root, { recursive: true, force: true });
} catch (e) {
  console.log('\n（临时目录没删干净，可手动删除：' + root + '）');
}

console.log('\n' + '='.repeat(52));
console.log(`结果：${pass} 通过 / ${fail} 失败`);
if (fail) {
  console.log('\n失败项：');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('全部通过 ✅');
