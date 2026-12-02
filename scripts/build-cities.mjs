// Builds shared/data/cities.json from GeoNames' cities15000 (cities with 15,000+ people), and
// shared/data/worlddots.json, the dot-matrix world map of the installer (a cell is "land"
// when a city lies in it).
//   node scripts/build-cities.mjs
// Data © GeoNames (https://www.geonames.org), CC BY 4.0 — credited in Settings → About.
// Each row: [name, asciiName or "", countryCode, timeZone, population, latitude, longitude].
import { inflateRawSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const SOURCE = 'https://download.geonames.org/export/dump/cities15000.zip';
const OUT = new URL('../shared/data/cities.json', import.meta.url);
const DOTS = new URL('../shared/data/worlddots.json', import.meta.url);
/** Map grid: 2 degrees per cell (180 x 90), latitudes 84N..60S drawn. */
const CELL = 2;

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`download failed: ${res.status}`);
const zip = Buffer.from(await res.arrayBuffer());

// The zip holds one file: read its local header and inflate it.
if (zip.readUInt32LE(0) !== 0x04034b50) throw new Error('not a zip file');
const method = zip.readUInt16LE(8);
const nameLen = zip.readUInt16LE(26);
const extraLen = zip.readUInt16LE(28);
// sizes may be in the data descriptor: use the central directory instead
const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
const cdOffset = zip.readUInt32LE(eocd + 16);
const compSize = zip.readUInt32LE(cdOffset + 20);
const start = 30 + nameLen + extraLen;
const raw = zip.subarray(start, start + compSize);
const text = (method === 8 ? inflateRawSync(raw) : raw).toString('utf8');

const rows = [];
for (const line of text.split('\n')) {
  const f = line.split('\t');
  if (f.length < 18) continue;
  const [, name, ascii, , lat, lon, , , country, , , , , , population, , , timezone] = f;
  if (!name || !timezone) continue;
  const r1 = (v) => Math.round(Number(v) * 10) / 10;
  rows.push([name, ascii && ascii !== name ? ascii : '', country, timezone, Number(population) || 0, r1(lat), r1(lon)]);
}
rows.sort((a, b) => b[4] - a[4]); // biggest first: best matches come first
mkdirSync(new URL('.', OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(rows));
console.log(`${rows.length} cities -> shared/data/cities.json`);

// dots: [column, row] of every cell with a city (x from 180W, y from 90N)
const cells = new Set();
for (const r of rows) {
  const x = Math.floor((r[6] + 180) / CELL);
  const y = Math.floor((90 - r[5]) / CELL);
  cells.add(`${x},${y}`);
}
const dots = [...cells].map((c) => c.split(',').map(Number)).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
writeFileSync(DOTS, JSON.stringify({ cell: CELL, cols: 360 / CELL, rows: 180 / CELL, dots }));
console.log(`${dots.length} map dots -> shared/data/worlddots.json`);
