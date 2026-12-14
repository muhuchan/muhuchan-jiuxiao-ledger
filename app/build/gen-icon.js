/**
 * 生成应用图标 app.ico / app.png（纯 Node，无第三方依赖）
 * 画法：深蓝圆角底 + 白色台账本 + 绿色对勾
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const S = 256;
const buf = Buffer.alloc(S * S * 4, 0); // RGBA

function px(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= S || y >= S) return;
  const i = (y * S + x) * 4;
  const na = a / 255;
  const oa = buf[i + 3] / 255;
  const outA = na + oa * (1 - na);
  if (outA <= 0) return;
  buf[i]     = Math.round((r * na + buf[i]     * oa * (1 - na)) / outA);
  buf[i + 1] = Math.round((g * na + buf[i + 1] * oa * (1 - na)) / outA);
  buf[i + 2] = Math.round((b * na + buf[i + 2] * oa * (1 - na)) / outA);
  buf[i + 3] = Math.round(outA * 255);
}

// 圆角矩形（带 1px 抗锯齿）
function roundRect(x0, y0, x1, y1, rad, color, alpha) {
  for (let y = Math.floor(y0) - 1; y <= Math.ceil(y1) + 1; y++) {
    for (let x = Math.floor(x0) - 1; x <= Math.ceil(x1) + 1; x++) {
      const cx = Math.min(Math.max(x + 0.5, x0 + rad), x1 - rad);
      const cy = Math.min(Math.max(y + 0.5, y0 + rad), y1 - rad);
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy) - rad;
      const cov = Math.max(0, Math.min(1, 0.5 - d)); // 向内 1px 过渡
      if (cov > 0) {
        const a = alpha === undefined ? 255 : alpha;
        px(x, y, color[0], color[1], color[2], a * cov);
      }
    }
  }
}

/* 1. 底：竖向渐变深蓝 */
for (let y = 0; y < S; y++) {
  const t = y / (S - 1);
  const r = Math.round(24 + (15 - 24) * t);
  const g = Math.round(90 + (55 - 90) * t);
  const b = Math.round(160 + (110 - 160) * t);
  for (let x = 0; x < S; x++) px(x, y, r, g, b, 255);
}
/* 把渐变裁成圆角：用圆角矩形遮罩 —— 重画一遍，外部清零 */
const mask = Buffer.alloc(S * S, 0);
(function buildMask() {
  const x0 = 8, y0 = 8, x1 = S - 8, y1 = S - 8, rad = 52;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const cx = Math.min(Math.max(x + 0.5, x0 + rad), x1 - rad);
      const cy = Math.min(Math.max(y + 0.5, y0 + rad), y1 - rad);
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = Math.sqrt(dx * dx + dy * dy) - rad;
      mask[y * S + x] = Math.round(Math.max(0, Math.min(1, 0.5 - d)) * 255);
    }
  }
})();
for (let i = 0; i < S * S; i++) buf[i * 4 + 3] = Math.min(buf[i * 4 + 3], mask[i]);

/* 2. 白色台账本（略倾斜的卡片 + 左侧装订条） */
const WHITE = [255, 255, 255];
roundRect(56, 46, 206, 214, 16, WHITE, 250);          // 纸张
roundRect(56, 46, 82, 214, 16, [235, 243, 252], 255); // 左侧装订区

/* 3. 表头色条 */
roundRect(96, 66, 190, 90, 8, [24, 95, 165], 255);

/* 4. 三行表格线 */
const LINE = [176, 199, 222];
for (let i = 0; i < 3; i++) {
  const y = 112 + i * 30;
  roundRect(96, y, 190, y + 7, 3, LINE, 255);
}

/* 5. 右下绿色对勾圆 */
const CCX = 186, CCY = 182, CR = 42;
for (let y = Math.floor(CCY - CR - 2); y <= Math.ceil(CCY + CR + 2); y++) {
  for (let x = Math.floor(CCX - CR - 2); x <= Math.ceil(CCX + CR + 2); x++) {
    const d = Math.sqrt((x + 0.5 - CCX) ** 2 + (y + 0.5 - CCY) ** 2) - CR;
    const cov = Math.max(0, Math.min(1, 0.5 - d));
    if (cov > 0) px(x, y, 12, 141, 90, 255 * cov);
  }
}
// 对勾（粗线段）
function thickLine(x0, y0, x1, y1, w, color) {
  const dx = x1 - x0, dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const nx = -dy / len, ny = dx / len;
  const minX = Math.floor(Math.min(x0, x1) - w), maxX = Math.ceil(Math.max(x0, x1) + w);
  const minY = Math.floor(Math.min(y0, y1) - w), maxY = Math.ceil(Math.max(y0, y1) + w);
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const pxx = x + 0.5 - x0, pyy = y + 0.5 - y0;
      const t = (pxx * dx + pyy * dy) / (len * len);
      let d;
      if (t < 0) d = Math.hypot(pxx, pyy);
      else if (t > 1) d = Math.hypot(x + 0.5 - x1, y + 0.5 - y1);
      else d = Math.abs(pxx * nx + pyy * ny);
      const cov = Math.max(0, Math.min(1, w / 2 + 0.5 - d));
      if (cov > 0) px(x, y, color[0], color[1], color[2], 255 * cov);
    }
  }
}
thickLine(168, 184, 180, 196, 9, [255, 255, 255]);
thickLine(180, 196, 204, 170, 9, [255, 255, 255]);

/* ---------- PNG 编码 ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(b) {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}
function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* 缩放（双线性 + 预乘，够用） */
function resize(src, sw, sh, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = (y + 0.5) * sh / dh - 0.5;
    const y0 = Math.max(0, Math.floor(sy)), y1 = Math.min(sh - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);
    for (let x = 0; x < dw; x++) {
      const sx = (x + 0.5) * sw / dw - 0.5;
      const x0 = Math.max(0, Math.floor(sx)), x1 = Math.min(sw - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);
      const idx = [((y0 * sw) + x0) * 4, ((y0 * sw) + x1) * 4, ((y1 * sw) + x0) * 4, ((y1 * sw) + x1) * 4];
      const w = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < 4; k++) {
        const al = src[idx[k] + 3];
        r += src[idx[k]] * al * w[k];
        g += src[idx[k] + 1] * al * w[k];
        b += src[idx[k] + 2] * al * w[k];
        a += al * w[k];
      }
      const o = (y * dw + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round(a);
    }
  }
  return out;
}

const outDir = __dirname;
const png256 = encodePNG(S, S, buf);
fs.writeFileSync(path.join(outDir, 'icon.png'), png256);

/* ICO：多尺寸内嵌 PNG */
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngs = sizes.map(sz => (sz === S ? png256 : encodePNG(sz, sz, resize(buf, S, S, sz, sz))));
const head = Buffer.alloc(6);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(sizes.length, 4);
const entries = [];
let offset = 6 + 16 * sizes.length;
sizes.forEach((sz, i) => {
  const e = Buffer.alloc(16);
  e[0] = sz >= 256 ? 0 : sz;
  e[1] = sz >= 256 ? 0 : sz;
  e[2] = 0; e[3] = 0;
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(pngs[i].length, 8);
  e.writeUInt32LE(offset, 12);
  offset += pngs[i].length;
  entries.push(e);
});
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([head].concat(entries).concat(pngs)));

console.log('已生成 icon.png (' + png256.length + ' 字节) 与 icon.ico (' + (offset) + ' 字节)');
