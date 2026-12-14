#!/usr/bin/env node
/*
 * 校验 GitHub Release 是否发好了：附件齐不齐、链接通不通、大小对不对。
 *
 *   node build/check-release.js            # 校验 package.json 里版本对应的 tag
 *   node build/check-release.js v1.0.0     # 指定 tag
 *
 * 退出码 0 = 全通过，1 = 有问题（便于接在发版流程末尾）。
 */
const fs = require('fs');
const path = require('path');

const REPO = 'muhuchan/muhuchan-jiuxiao-ledger';
const OUT = path.join(__dirname, 'out');
const UA = { 'User-Agent': 'ledger-check' };

const argvTag = process.argv[2];
const tag = argvTag || 'v' + require('../package.json').version;

let fails = 0;
const ok = (s) => console.log('  \u2713 ' + s);
const bad = (s) => {
  console.log('  \u2717 ' + s);
  fails++;
};
const note = (s) => console.log('    ' + s);
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';

/* HEAD 有时被对象存储拒，退化成只取第一个字节 */
async function probe(url) {
  try {
    const h = await fetch(url, { method: 'HEAD', redirect: 'follow', headers: UA });
    if (h.ok) return { code: h.status, len: Number(h.headers.get('content-length')) || 0 };
  } catch (e) {
    /* 继续试 GET */
  }
  try {
    const g = await fetch(url, { headers: { ...UA, Range: 'bytes=0-0' }, redirect: 'follow' });
    const cr = g.headers.get('content-range'); // bytes 0-0/81951577
    const total = cr && cr.includes('/') ? Number(cr.split('/')[1]) : 0;
    return { code: g.status, len: total };
  } catch (e) {
    return { code: 0, len: 0, err: e.message };
  }
}

(async () => {
  console.log('仓库 : ' + REPO);
  console.log('标签 : ' + tag);
  console.log('');

  const api = `https://api.github.com/repos/${REPO}/releases/tags/${tag}`;
  const r = await fetch(api, { headers: UA });

  if (r.status === 404) {
    console.log('\u2717 这个标签还没有 Release。到网页上建一个：');
    console.log('  https://github.com/' + REPO + '/releases/new');
    process.exit(1);
  }
  if (r.status === 403) {
    console.log('\u2717 GitHub API 限流（未登录每小时 60 次），过一会儿再跑');
    process.exit(1);
  }
  if (!r.ok) {
    console.log('\u2717 GitHub API 返回 ' + r.status);
    process.exit(1);
  }

  const rel = await r.json();
  console.log('标题 : ' + (rel.name || '（未填）'));
  console.log('发布 : ' + (rel.published_at || '（null）'));
  console.log('状态 : ' + (rel.draft ? '草稿（外人看不到）' : '已发布') +
    (rel.prerelease ? ' / pre-release（不会标 Latest）' : ' / 正式版'));
  console.log('');

  if (rel.draft) bad('这是草稿，点 Publish release 才对外可见');
  if (!rel.name) note('提示：Release 标题空着，网页上会显示成标签名');

  /* 本地 exe，用来比大小 */
  const localExe = fs.existsSync(OUT)
    ? fs.readdirSync(OUT).filter((f) => f.toLowerCase().endsWith('.exe'))
    : [];
  /* 远程是英文名副本、本地是中文名，同名找不到就按字节数认 */
  const matchLocal = (asset) => {
    if (localExe.includes(asset.name)) {
      return { name: asset.name, size: fs.statSync(path.join(OUT, asset.name)).size, bySize: false };
    }
    for (const f of localExe) {
      const s = fs.statSync(path.join(OUT, f)).size;
      if (s === asset.size) return { name: f, size: s, bySize: true };
    }
    return null;
  };

  const assets = rel.assets || [];
  console.log('附件 ' + assets.length + ' 个：');
  if (!assets.length) bad('一个附件都没有，exe 还没传');

  for (const a of assets) {
    console.log('  · ' + a.name);
    note(mb(a.size) + '  ·  下载 ' + a.download_count + ' 次');

    const p = await probe(a.browser_download_url);
    if (p.code === 200 || p.code === 206) {
      ok('下载链接可用（HTTP ' + p.code + '）');
    } else {
      bad('下载链接异常（HTTP ' + p.code + (p.err ? ' ' + p.err : '') + '）');
    }

    if (p.len && p.len !== a.size) {
      bad('实际字节 ' + p.len + ' 与 API 记录 ' + a.size + ' 不一致');
    }

    const hit = matchLocal(a);
    if (!hit) {
      note('本地 build/out 里没有能对上的 exe，跳过比对');
    } else if (hit.size === a.size) {
      ok('大小与本地一致（' + hit.size + ' 字节' + (hit.bySize ? '，对应 ' + hit.name : '') + '）');
    } else {
      bad('大小不一致：本地 ' + hit.size + ' 字节，远程 ' + a.size + ' 字节');
    }
  }

  /* 本地每个 exe 都该在远程有对应字节数的附件 */
  for (const f of localExe) {
    const s = fs.statSync(path.join(OUT, f)).size;
    if (!assets.some((a) => a.size === s)) {
      bad('本地有 ' + f + '（' + s + ' 字节），远程没有对应附件：要么没传，要么传坏了');
    }
  }

  console.log('');
  if (fails === 0) {
    console.log('结果：全部通过 \u2713');
    console.log('');
    console.log('还差的最后一件事只能人来点：下载一份，双击看能不能打开。');
    console.log('  https://github.com/' + REPO + '/releases/tag/' + tag);
    process.exit(0);
  } else {
    console.log('结果：' + fails + ' 项有问题 \u2717');
    process.exit(1);
  }
})().catch((e) => {
  console.log('\u2717 出错了：' + e.message);
  process.exit(1);
});
