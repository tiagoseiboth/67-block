import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ICONS_DIR = path.resolve(import.meta.dirname, '..', 'extension', 'icons');
fs.mkdirSync(ICONS_DIR, { recursive: true });

// Minimal pure-Node PNG encoder (RGBA)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// 5x7 pixel font for "6" and "7"
const GLYPHS = {
  '6': [
    '01110',
    '10000',
    '10000',
    '11110',
    '10001',
    '10001',
    '01110',
  ],
  '7': [
    '11111',
    '00001',
    '00010',
    '00100',
    '01000',
    '01000',
    '01000',
  ],
};

function insideShield(nx, ny) {
  // Normalized coordinates [-1, 1]
  const ax = Math.abs(nx);
  if (ny < -0.88 || ny > 0.92) return false;
  if (ny < -0.58) {
    // Top subtle peak
    const topY = -0.88 + 0.14 * ax;
    if (ny < topY) return false;
  }
  if (ny <= 0.1) {
    return ax <= 0.84 - (ny + 0.74) * 0.04;
  }
  // Taper smoothly to bottom shield point
  const t = (ny - 0.1) / 0.82;
  const halfWidth = 0.806 * (1 - t * t);
  return ax <= halfWidth;
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = Math.max(1, Math.floor(size / 16));

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const idx = (y * size + x) * 4;

      if (!insideShield(nx, ny)) {
        rgba[idx + 3] = 0;
        continue;
      }

      const isBorder =
        !insideShield(nx * 1.09, ny * 1.09);

      if (isBorder) {
        // Electric crimson / coral border
        rgba[idx] = 244;
        rgba[idx + 1] = 63;
        rgba[idx + 2] = 94;
        rgba[idx + 3] = 255;
      } else {
        // Deep slate-crimson gradient fill
        const t = (ny + 1) / 2;
        rgba[idx] = Math.round(28 + (1 - t) * 26);
        rgba[idx + 1] = Math.round(16 + (1 - t) * 14);
        rgba[idx + 2] = Math.round(36 + (1 - t) * 22);
        rgba[idx + 3] = 255;
      }
    }
  }

  // Draw crisp "67" centered inside the shield
  const glyphW = 5;
  const glyphH = 7;
  const gap = 1;
  const totalW = (glyphW * 2 + gap) * scale;
  const totalH = glyphH * scale;
  const startX = Math.floor((size - totalW) / 2);
  const startY = Math.floor((size - totalH) / 2) - Math.floor(size * 0.04);

  const drawChar = (ch, ox) => {
    const rows = GLYPHS[ch];
    for (let r = 0; r < glyphH; r++) {
      for (let c = 0; c < glyphW; c++) {
        if (rows[r][c] !== '1') continue;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            const px = ox + c * scale + dx;
            const py = startY + r * scale + dy;
            if (px < 0 || px >= size || py < 0 || py >= size) continue;
            const idx = (py * size + px) * 4;
            rgba[idx] = 255;
            rgba[idx + 1] = 255;
            rgba[idx + 2] = 255;
            rgba[idx + 3] = 255;
          }
        }
      }
    }
  };

  drawChar('6', startX);
  drawChar('7', startX + (glyphW + gap) * scale);

  return encodePNG(size, size, rgba);
}

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  fs.writeFileSync(path.join(ICONS_DIR, `icon-${size}.png`), png);
}
console.log('Generated icons: 16, 32, 48, 128px');
