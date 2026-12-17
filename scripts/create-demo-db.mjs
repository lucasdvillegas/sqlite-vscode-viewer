import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outFile = path.join(rootDir, 'samples', 'demo.sqlite');
const wasmDir = path.join(rootDir, 'node_modules', 'sql.js', 'dist');

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const random = mulberry32(20261216);
const pick = (items) => items[Math.floor(random() * items.length)];
const int = (min, max) => min + Math.floor(random() * (max - min + 1));

function dateString(minDays, maxDays) {
  const base = Date.UTC(2025, 0, 1);
  const millis = base + int(minDays, maxDays) * 86_400_000 + int(0, 86_399) * 1000;
  return new Date(millis).toISOString().slice(0, 19).replace('T', ' ');
}

const SQL = await initSqlJs({
  locateFile: (file) => path.join(wasmDir, file),
});

const db = new SQL.Database();
db.run('PRAGMA foreign_keys = ON;');

db.run(`
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    age INTEGER,
    active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
    bio TEXT,
    avatar BLOB,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    price REAL NOT NULL CHECK (price >= 0),
    stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0)
  );

  CREATE TABLE orders (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'shipped', 'cancelled')),
    total REAL NOT NULL DEFAULT 0,
    notes TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE order_items (
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL REFERENCES products(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price REAL NOT NULL CHECK (unit_price >= 0),
    PRIMARY KEY (order_id, product_id)
  );

  CREATE TABLE "order details" (
    id INTEGER PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    note TEXT
  );

  CREATE TABLE product_tags (
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (product_id, tag)
  ) WITHOUT ROWID;

  CREATE VIEW active_users AS
    SELECT id, name, email, age
    FROM users
    WHERE active = 1;

  CREATE VIEW order_summary AS
    SELECT
      o.id AS order_id,
      u.name AS customer,
      o.status,
      o.total,
      COUNT(oi.product_id) AS line_count
    FROM orders AS o
    JOIN users AS u ON u.id = o.user_id
    LEFT JOIN order_items AS oi ON oi.order_id = o.id
    GROUP BY o.id;
`);

const firstNames = [
  'Ana', 'Luis', 'María', 'Carlos', 'Sofía', 'Diego', 'Valentina', 'Jorge',
  'Camila', 'Andrés', 'Lucía', 'Miguel', 'Elena', 'Raúl', 'Paula', 'Iván',
  'Marta', 'Hugo', 'Nora', 'Pablo', 'Sara', 'Tomás', 'Irene', 'Bruno',
];
const lastNames = [
  'García', 'Martínez', 'López', 'Sánchez', 'Pérez', 'Gómez', 'Fernández', 'Ruiz',
  'Díaz', 'Torres', 'Vázquez', 'Ramírez', 'Moreno', 'Jiménez', 'Álvarez', 'Romero',
];
const bios = [
  'Cliente habitual desde 2025.',
  'Prefiere entregas por la mañana.',
  'Cuenta creada desde la web.',
  'Solicitó facturación electrónica.',
];
const longBio = Array.from(
  { length: 45 },
  (_, index) => `Párrafo ${index + 1}: historial de compras y preferencias del cliente.`,
).join(' ');

db.run('BEGIN TRANSACTION;');
try {
  const insertUser = db.prepare(`
    INSERT INTO users (name, email, age, active, bio, avatar, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (let index = 1; index <= 42; index += 1) {
    const firstName = pick(firstNames);
    const lastName = pick(lastNames);
    const name = `${firstName} ${lastName} ${index}`;
    const email = `${firstName.toLowerCase()}.${lastName.toLowerCase()}.${index}@example.com`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const age = index % 11 === 0 ? null : int(18, 72);
    const active = index % 7 === 0 ? 0 : 1;

    let bio = null;
    let avatar = null;
    if (index === 3) {
      bio = longBio;
    } else if (index % 3 === 0) {
      bio = '';
    } else if (index % 3 === 1) {
      bio = pick(bios);
    }
    if (index % 4 === 0) {
      avatar = Uint8Array.from({ length: 8 + (index % 9) }, (_, byteIndex) => (index * 31 + byteIndex * 17) % 256);
    }

    insertUser.run([name, email, age, active, bio, avatar, dateString(0, 180)]);
  }
  insertUser.free();

  const productNames = [
    ['Teclado mecánico', 'Periféricos', 89.9],
    ['Ratón inalámbrico', 'Periféricos', 34.5],
    ['Monitor 27"', 'Pantallas', 249.0],
    ['Monitor 32" 4K', 'Pantallas', 429.99],
    ['Silla ergonómica', 'Mobiliario', 319.0],
    ['Escritorio elevable', 'Mobiliario', 499.0],
    ['Lámpara de escritorio', 'Mobiliario', 28.75],
    ['Webcam Full HD', 'Periféricos', 59.9],
    ['Auriculares USB', 'Audio', 65.0],
    ['Altavoces estéreo', 'Audio', 119.9],
    ['Micrófono USB', 'Audio', 94.0],
    ['Hub USB-C', 'Accesorios', 39.99],
    ['Cable HDMI 2 m', 'Accesorios', 12.5],
    ['Alfombrilla XL', 'Accesorios', 19.95],
    ['Disco SSD 1 TB', 'Almacenamiento', 104.0],
    ['Disco SSD 2 TB', 'Almacenamiento', 179.0],
    ['Tableta gráfica', 'Periféricos', 139.0],
    ['Soporte para portátil', 'Accesorios', 44.9],
  ];
  const insertProduct = db.prepare(`
    INSERT INTO products (id, name, category, price, stock)
    VALUES (?, ?, ?, ?, ?)
  `);
  productNames.forEach(([name, category, price], index) => {
    insertProduct.run([index + 1, name, category, price, int(0, 140)]);
  });
  insertProduct.free();

  const tags = ['novedad', 'oferta', 'envío-gratis', 'eco', 'premium', 'últimas-unidades', 'regalo'];
  const insertTag = db.prepare('INSERT INTO product_tags (product_id, tag) VALUES (?, ?)');
  for (let productId = 1; productId <= productNames.length; productId += 1) {
    const count = int(1, 3);
    const used = new Set();
    for (let attempt = 0; attempt < count * 2 && used.size < count; attempt += 1) {
      const tag = pick(tags);
      if (!used.has(tag)) {
        used.add(tag);
        insertTag.run([productId, tag]);
      }
    }
  }
  insertTag.free();

  const insertOrder = db.prepare(`
    INSERT INTO orders (id, user_id, status, total, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertOrderItem = db.prepare(`
    INSERT INTO order_items (order_id, product_id, quantity, unit_price)
    VALUES (?, ?, ?, ?)
  `);
  const statuses = ['pending', 'paid', 'shipped', 'cancelled'];
  const orderNotes = [
    null,
    'Entregar por la tarde.',
    'Llamar antes de subir.\nPortal azul.',
    'Regalo: no incluir factura.',
    'Cliente recurrente — gracias.',
  ];

  for (let orderId = 1; orderId <= 140; orderId += 1) {
    const userId = int(1, 42);
    const status = statuses[(orderId + int(0, 2)) % statuses.length];
    const lineCount = int(1, 4);
    const chosen = new Set();
    const lines = [];
    let total = 0;

    for (let attempt = 0; attempt < lineCount * 3 && chosen.size < lineCount; attempt += 1) {
      const productId = int(1, productNames.length);
      if (chosen.has(productId)) {
        continue;
      }
      chosen.add(productId);
      const unitPrice = productNames[productId - 1][2];
      const quantity = int(1, 3);
      lines.push({ productId, quantity, unitPrice });
      total += Math.round(quantity * unitPrice * 100) / 100;
    }

    insertOrder.run([
      orderId,
      userId,
      status,
      Math.round(total * 100) / 100,
      orderId % 9 === 0 ? pick(orderNotes) : orderId % 2 === 0 ? null : pick(orderNotes),
      dateString(60, 360),
    ]);
    for (const line of lines) {
      insertOrderItem.run([orderId, line.productId, line.quantity, line.unitPrice]);
    }
  }
  insertOrder.free();
  insertOrderItem.free();

  const insertDetail = db.prepare('INSERT INTO "order details" (order_id, note) VALUES (?, ?)');
  for (let index = 1; index <= 30; index += 1) {
    insertDetail.run([index * 4, `Detalle ${index}: revisar dirección de entrega.`]);
  }
  insertDetail.free();

  db.run('COMMIT;');
} catch (error) {
  db.run('ROLLBACK;');
  db.close();
  throw error;
}

const bytes = db.export();
db.close();

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, Buffer.from(bytes));

const summary = new SQL.Database(bytes);
const tables = summary.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0].values.flat();
const views = summary.exec("SELECT name FROM sqlite_master WHERE type = 'view' ORDER BY name")[0].values.flat();
summary.close();

console.log(`Base de datos de ejemplo creada: ${outFile}`);
console.log(`Tamaño: ${(bytes.length / 1024).toFixed(1)} KB`);
console.log(`Tablas (${tables.length}): ${tables.join(', ')}`);
console.log(`Vistas (${views.length}): ${views.join(', ')}`);
