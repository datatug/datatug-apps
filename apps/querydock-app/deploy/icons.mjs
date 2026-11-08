/** Raster export of QueryDock's existing public/mark.svg geometry; no font or network dependency. */
import { deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function chunk(type, data) {
  const tag = Buffer.from(type),
    body = Buffer.concat([tag, data]);
  let crc = 0xffffffff;
  for (const byte of body) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  const head = Buffer.alloc(4),
    tail = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([head, body, tail]);
}
function distance(x, y, a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    t = Math.max(
      0,
      Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)),
    );
  return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
function dockLines() {
  const lines = [
    [
      [8, 30],
      [40, 30],
    ],
    [
      [13, 30],
      [13, 12],
    ],
    [
      [13, 12],
      [35, 12],
    ],
    [
      [35, 12],
      [35, 30],
    ],
    [
      [21, 12],
      [21, 30],
    ],
    [
      [29, 12],
      [29, 30],
    ],
  ];
  for (const points of [
    [
      [5, 37],
      [10, 32],
      [14, 42],
      [19, 37],
    ],
    [
      [19, 37],
      [24, 32],
      [28, 42],
      [33, 37],
    ],
    [
      [33, 37],
      [38, 32],
      [40, 37],
      [43, 37],
    ],
  ]) {
    let prior = points[0];
    for (let i = 1; i <= 20; i++) {
      const t = i / 20,
        q = 1 - t,
        next = [0, 1].map(
          (axis) =>
            q ** 3 * points[0][axis] +
            3 * q ** 2 * t * points[1][axis] +
            3 * q * t ** 2 * points[2][axis] +
            t ** 3 * points[3][axis],
        );
      lines.push([prior, next]);
      prior = next;
    }
  }
  return lines;
}
function encodePng(width, height, data) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
export function dockIcon(size) {
  const lines = dockLines();
  const data = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let hits = 0;
      for (const [sx, sy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const px = ((x + sx) / size - 0.2) * 80,
          py = ((y + sy) / size - 0.2) * 80;
        if (lines.some(([a, b]) => distance(px, py, a, b) <= 1.5)) hits++;
      }
      const at = y * (1 + size * 3) + 1 + x * 3;
      [23, 62, 73].forEach((background, i) => {
        data[at + i] = Math.round(
          background + (([232, 185, 67][i] - background) * hits) / 4,
        );
      });
    }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(data)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const GLYPH = {
  ' ': '00000 00000 00000 00000 00000 00000 00000',
  A: '01110 10001 10001 11111 10001 10001 10001',
  B: '11110 10001 10001 11110 10001 10001 11110',
  D: '11110 10001 10001 10001 10001 10001 11110',
  E: '11111 10000 10000 11110 10000 10000 11111',
  F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01110 10001 10000 10111 10001 10001 01111',
  I: '11111 00100 00100 00100 00100 00100 11111',
  L: '10000 10000 10000 10000 10000 10000 11111',
  P: '11110 10001 10001 11110 10000 10000 10000',
  Q: '01110 10001 10001 10001 10101 10010 01101',
  R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110',
  T: '11111 00100 00100 00100 00100 00100 00100',
  U: '10001 10001 10001 10001 10001 10001 01110',
  a: '00000 00000 01110 00001 01111 10001 01111',
  c: '00000 00000 01111 10000 10000 10000 01111',
  d: '00001 00001 01111 10001 10001 10001 01111',
  e: '00000 00000 01110 10001 11111 10000 01110',
  g: '00000 00000 01111 10001 01111 00001 01110',
  i: '00100 00000 01100 00100 00100 00100 01110',
  k: '10000 10000 10010 10100 11000 10100 10010',
  l: '01100 00100 00100 00100 00100 00100 01110',
  n: '00000 00000 10110 11001 10001 10001 10001',
  o: '00000 00000 01110 10001 10001 10001 01110',
  p: '00000 00000 11110 10001 11110 10000 10000',
  r: '00000 00000 10110 11001 10000 10000 10000',
  s: '00000 00000 01111 10000 01110 00001 11110',
  t: '00100 00100 11111 00100 00100 00100 00011',
  u: '00000 00000 10001 10001 10001 10011 01101',
  y: '00000 00000 10001 10001 01111 00001 01110',
};
function stamp(data, width, text, x, y, scale, color) {
  let cursor = x;
  for (const char of text) {
    const rows = GLYPH[char]?.split(' ');
    if (!rows) throw new Error(`Missing social glyph: ${char}`);
    for (let row = 0; row < rows.length; row++)
      for (let col = 0; col < rows[row].length; col++) {
        if (rows[row][col] !== '1') continue;
        for (let sy = 0; sy < scale; sy++)
          for (let sx = 0; sx < scale; sx++) {
            const at =
              (y + row * scale + sy) * (1 + width * 3) +
              1 +
              (cursor + col * scale + sx) * 3;
            data[at] = color[0];
            data[at + 1] = color[1];
            data[at + 2] = color[2];
          }
      }
    cursor += 6 * scale;
  }
}
/** 1200×630 card from the existing dock mark and brand colours. No font file. */
export function socialImage() {
  const width = 1200,
    height = 630,
    background = [23, 62, 73],
    gold = [232, 185, 67],
    paper = [244, 248, 241];
  const data = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * (1 + width * 3) + 1 + x * 3;
      data[at] = background[0];
      data[at + 1] = background[1];
      data[at + 2] = background[2];
    }
  const lines = dockLines();
  const box = 360,
    originX = 84,
    originY = Math.round((height - box) / 2);
  for (let y = 0; y < box; y++)
    for (let x = 0; x < box; x++) {
      let hits = 0;
      for (const [sx, sy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const px = ((x + sx) / box - 0.2) * 80,
          py = ((y + sy) / box - 0.2) * 80;
        if (lines.some(([a, b]) => distance(px, py, a, b) <= 1.5)) hits++;
      }
      if (!hits) continue;
      const at = (originY + y) * (1 + width * 3) + 1 + (originX + x) * 3;
      for (let i = 0; i < 3; i++)
        data[at + i] = Math.round(
          background[i] + ((gold[i] - background[i]) * hits) / 4,
        );
    }
  stamp(data, width, 'QueryDock', 500, 200, 8, gold);
  stamp(data, width, 'Free SQL playground', 500, 292, 4, paper);
  stamp(data, width, 'PostgreSQL   SQLite   DuckDB', 490, 356, 4, paper);
  return encodePng(width, height, data);
}
export async function prepareIcons(output) {
  await mkdir(output, { recursive: true });
  for (const size of [180, 192, 512])
    await writeFile(resolve(output, `icon-${size}.png`), dockIcon(size));
  await writeFile(resolve(output, 'icon-maskable-512.png'), dockIcon(512));
  await writeFile(resolve(output, 'og.png'), socialImage());
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await prepareIcons(process.argv[2] ?? 'dist/querydock-pwa-icons');
