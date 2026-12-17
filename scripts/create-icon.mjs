/**
 * Genera media/icon.png (128×128) sin dependencias externas.
 * Dibuja un cilindro de base de datos blanco sobre un fondo azul redondeado.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const SIZE = 128;
const SCALE = 4;

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(rootDir, 'media', 'icon.png');

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Distancia con signo a un rectángulo redondeado centrado en (cx, cy).
function roundedRectDistance(x, y, cx, cy, halfWidth, halfHeight, radius) {
  const dx = Math.abs(x - cx) - (halfWidth - radius);
  const dy = Math.abs(y - cy) - (halfHeight - radius);
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - radius;
}

// Distancia aproximada a una elipse (suficiente para bordes suaves a 128 px).
function ellipseDistance(x, y, cx, cy, rx, ry) {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return (Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function background(x, y) {
  const t = clamp((x + y) / (2 * SIZE), 0, 1);
  // Azul VS Code (#1f6feb) a azul profundo (#0b3a82).
  const top = [31, 111, 235];
  const bottom = [11, 58, 130];
  return [mix(top[0], bottom[0], t), mix(top[1], bottom[1], t), mix(top[2], bottom[2], t)];
}

// Calcula el color RGB y la cobertura del icono en un punto continuo.
function shade(x, y) {
  // Fondo redondeado.
  const bgD = roundedRectDistance(x, y, 64, 64, 60, 60, 27);
  const bgCoverage = 1 - smoothstep(-0.7, 0.7, bgD);
  if (bgCoverage <= 0) {
    return [0, 0, 0, 0];
  }

  let color = background(x, y);

  // Sombra suave inferior del cilindro.
  const shadowD = ellipseDistance(x, y, 64, 98, 34, 10);
  const shadowCoverage = (1 - smoothstep(-6, 8, shadowD)) * 0.18;
  color = color.map((channel) => channel * (1 - shadowCoverage));

  // Silueta del cilindro: elipse superior + cuerpo + elipse inferior.
  const cx = 64;
  const topCy = 39;
  const bottomCy = 89;
  const rx = 31;
  const ry = 11.5;

  const topD = ellipseDistance(x, y, cx, topCy, rx, ry);
  const bottomD = ellipseDistance(x, y, cx, bottomCy, rx, ry);
  const bodyDx = Math.abs(x - cx) - rx;
  const bodyDy = Math.max(topCy - y, y - bottomCy);
  const bodyD = bodyDy > 0 ? Math.hypot(Math.max(bodyDx, 0), bodyDy) : bodyDx;
  const bodyCoverage = 1 - smoothstep(-0.7, 0.7, bodyD);
  const topCoverage = 1 - smoothstep(-0.7, 0.7, topD);
  const bottomCoverage = 1 - smoothstep(-0.7, 0.7, bottomD);

  // Unión de las tres formas.
  const silhouette = Math.max(bodyCoverage, topCoverage, bottomCoverage);

  // Color base del cilindro con un leve degradado vertical.
  const white = [248, 251, 255];
  const lightBlue = [219, 234, 254];
  const cylinderT = clamp((y - topCy) / (bottomCy - topCy), 0, 1);
  const cylinderColor = [
    mix(white[0], lightBlue[0], cylinderT * 0.7),
    mix(white[1], lightBlue[1], cylinderT * 0.7),
    mix(white[2], lightBlue[2], cylinderT * 0.7),
  ];

  color = color.map((channel, index) => mix(channel, cylinderColor[index], silhouette));

  // Corte elíptico superior (efecto de anillo).
  const innerTopD = ellipseDistance(x, y, cx, topCy, rx - 10, ry - 4.8);
  const innerTopCoverage = 1 - smoothstep(-0.6, 0.6, innerTopD);
  const innerCut = Math.max(0, innerTopCoverage) * 0.95;
  const cutColor = background(x, y).map((channel) => channel * 0.92);
  color = color.map((channel, index) => mix(channel, cutColor[index], innerCut));

  // Líneas curvas que separan los discos del cilindro.
  for (const lineCy of [56, 73]) {
    const dy = (y - lineCy) / ry;
    if (Math.abs(dy) < 1 && Math.abs(x - cx) <= rx) {
      const arcY = lineCy + ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2));
      const thickness = 1.7;
      const distanceToArc = Math.abs(y - arcY);
      const lineCoverage = (1 - smoothstep(thickness - 0.6, thickness + 0.6, distanceToArc)) * 0.9;
      color = color.map((channel, index) => mix(channel, cutColor[index], lineCoverage));
    }
  }

  return [...color, bgCoverage];
}

// Render con supersampling 4×4 y downsample premultiplicado.
function render() {
  const width = SIZE * SCALE;
  const height = SIZE * SCALE;
  const rgba = Buffer.alloc(SIZE * SIZE * 4);

  for (let py = 0; py < SIZE; py += 1) {
    for (let px = 0; px < SIZE; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < SCALE; sy += 1) {
        for (let sx = 0; sx < SCALE; sx += 1) {
          const x = px + (sx + 0.5) / SCALE;
          const y = py + (sy + 0.5) / SCALE;
          const [cr, cg, cb, ca] = shade(x, y);
          r += cr * ca;
          g += cg * ca;
          b += cb * ca;
          a += ca;
        }
      }
      const samples = SCALE * SCALE;
      const alpha = a / samples;
      const offset = (py * SIZE + px) * 4;
      if (alpha > 0) {
        rgba[offset] = Math.round(clamp(r / a, 0, 255));
        rgba[offset + 1] = Math.round(clamp(g / a, 0, 255));
        rgba[offset + 2] = Math.round(clamp(b / a, 0, 255));
        rgba[offset + 3] = Math.round(alpha * 255);
      }
    }
  }

  // Fila de filtro PNG (0 = None).
  const stride = SIZE * 4;
  const raw = Buffer.alloc((stride + 1) * SIZE);
  for (let y = 0; y < SIZE; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return { raw, width: SIZE, height: SIZE };
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

const { raw, width, height } = render();

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(width, 0);
ihdr.writeUInt32BE(height, 4);
ihdr[8] = 8; // profundidad de bits
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, png);
console.log(`Icono generado: ${outFile} (${png.length} bytes)`);
