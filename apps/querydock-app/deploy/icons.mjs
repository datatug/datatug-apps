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
export function dockIcon(size) {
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
export async function prepareIcons(output) {
  await mkdir(output, { recursive: true });
  for (const size of [180, 192, 512])
    await writeFile(resolve(output, `icon-${size}.png`), dockIcon(size));
  await writeFile(resolve(output, 'icon-maskable-512.png'), dockIcon(512));
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await prepareIcons(process.argv[2] ?? 'dist/querydock-pwa-icons');
