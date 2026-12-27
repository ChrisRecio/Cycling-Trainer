/** Answers in place of the map, routing, search and height services, so checks never burden them. */
import http from 'node:http';
import zlib from 'node:zlib';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};
/** A 256 pixel square coloured by `at(x, y)`. */
function png(at) {
  const rows = Buffer.alloc(256 * (1 + 256 * 3));
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) rows.set(at(x, y), y * 769 + 1 + x * 3);
  const head = Buffer.from([0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

export async function mapStandIn() {
  const asked = [];
  const square = png((x, y) => (x < 2 || y < 2 ? [150, 170, 160] : (x >> 5) + (y >> 5) & 1 ? [226, 233, 224] : [236, 240, 232]));
  const server = http.createServer((req, res) => {
    asked.push({ url: req.url, agent: req.headers['user-agent'] });
    const url = new URL(req.url, 'http://map');
    const [, kind, ...rest] = url.pathname.split('/');
    if (kind === 'tile') { res.setHeader('Cache-Control', 'max-age=3600'); res.end(square); return; }
    if (kind === 'height') {
      // 100 m above sea level, rising and falling by 0.5 m for every pixel to the east.
      const tx = Number(rest[1]);
      res.end(png((x) => { const v = 32768 + 100 + Math.abs(((tx % 4) * 256 + x) - 512) * 0.5; return [Math.floor(v / 256), Math.floor(v % 256), Math.floor((v % 1) * 256)]; }));
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (kind === 'search') { res.end(JSON.stringify([{ display_name: 'Lake Placid, New York', lon: '-73.98', lat: '44.28' }])); return; }
    const [a, b] = rest[0].split(';').map((p) => p.split(',').map(Number));
    // A road that goes east first and then north.
    res.end(JSON.stringify({ routes: [{ geometry: { coordinates: [a, [b[0], a[1]], b] } }] }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { url: `http://127.0.0.1:${server.address().port}`, asked, close: () => { server.closeAllConnections(); server.close(); } };
}
