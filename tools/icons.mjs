// Bespoke minimalist delayed-mirror icon (rounded glass plate + delayed echo frame).
import { deflateSync, crc32 } from 'node:zlib';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';

function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function chunk(type, data) {
  const input = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([number(data.length), input, number(crc32(input))]);
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - hw + r;
  const dy = Math.abs(py - cy) - hh + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function blend(dst, src, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  return [
    dst[0] * (1 - a) + src[0] * a,
    dst[1] * (1 - a) + src[1] * a,
    dst[2] * (1 - a) + src[2] * a
  ];
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function lineDist(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq ? clamp01(((px - x1) * vx + (py - y1) * vy) / lenSq) : 0;
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

const bg = [0x2d, 0x5a, 0x4c];         // optical bottle-green
const cream = [0xf2, 0xf0, 0xea];      // warm porcelain
const glass = [0x1c, 0x26, 0x22];      // dark optical mirror face
const softEcho = [0xcf, 0xdc, 0xd6];   // delayed ghost panel

mkdirSync('icons', { recursive: true });
for (const n of [180, 192, 512]) {
  const out = 'icons/app-' + n + '.png';
  if (existsSync(out) && process.argv[2] !== '--force') continue;
  const data = Buffer.alloc((n * 3 + 1) * n);
  const stroke = 0.042;
  const aa = 1.5 / n;

  for (let y = 0; y < n; y++) {
    const py = (y + 0.5) / n;
    const row = y * (n * 3 + 1);
    data[row] = 0;
    for (let x = 0; x < n; x++) {
      const px = (x + 0.5) / n;
      let col = bg;

      // Soft subtle diagonal backdrop sheen
      const sheen = clamp01((1.2 - px - py * 0.7) * 0.14);
      col = blend(col, [0x45, 0x7b, 0x69], sheen);

      // Delayed echo mirror frame behind (shifted left)
      const echoD = roundedRectSdf(px, py, 0.40, 0.50, 0.21, 0.30, 0.085);
      const echoBorder = clamp01((0.022 - Math.abs(echoD)) / aa + 0.5);
      col = blend(col, softEcho, echoBorder * 0.52);

      // Foreground main mirror frame + glass fill
      const mainD = roundedRectSdf(px, py, 0.56, 0.50, 0.22, 0.31, 0.088);
      const inside = clamp01(-mainD / aa + 0.5);
      col = blend(col, glass, inside * 0.92);

      // Glass diagonal reflection streaks
      if (inside > 0.01) {
        const s1 = lineDist(px, py, 0.42, 0.40, 0.56, 0.28);
        const s2 = lineDist(px, py, 0.43, 0.55, 0.64, 0.36);
        const glint1 = clamp01((0.018 - s1) / aa + 0.5) * inside * 0.34;
        const glint2 = clamp01((0.012 - s2) / aa + 0.5) * inside * 0.24;
        col = blend(col, cream, glint1);
        col = blend(col, cream, glint2);
      }

      // Crisp porcelain outer bezel
      const bezel = clamp01((stroke * 0.5 - Math.abs(mainD)) / aa + 0.5);
      col = blend(col, cream, bezel);

      // Small delay indicator arc/dot at bottom-right corner of glass
      const dotD = Math.hypot(px - 0.67, py - 0.69) - 0.026;
      const dot = clamp01(-dotD / aa + 0.5);
      col = blend(col, [0xe3, 0xb3, 0x58], dot);

      const idx = row + 1 + x * 3;
      data[idx] = Math.round(col[0]);
      data[idx + 1] = Math.round(col[1]);
      data[idx + 2] = Math.round(col[2]);
    }
  }

  const png = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([number(n), number(n), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0))
  ]);
  writeFileSync(out, png);
}
