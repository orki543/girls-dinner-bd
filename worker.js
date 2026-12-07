// Girls Dinner BD - generated file. Do not edit by hand (built from functions/ and src/).
// ---------------- shared helpers ----------------
// Shared helpers used by every API file. Runs on Cloudflare Workers (Pages Functions).

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

const fail = (message, status = 400) => json({ error: message }, status);

// Read a JSON body. Requiring application/json also blocks cross-site <form> posts (basic CSRF protection).
async function readJson(request) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) throw new HttpError('Content-Type must be application/json', 415);
  try {
    return await request.json();
  } catch {
    throw new HttpError('Invalid JSON', 400);
  }
}

class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// Wrap a handler so thrown HttpErrors become clean JSON responses.
function handler(fn) {
  return async (context) => {
    try {
      if (!context.env.DB) throw new HttpError('Database is not connected (missing D1 binding named DB)', 500);
      return await fn(context);
    } catch (e) {
      if (e instanceof HttpError) return fail(e.message, e.status);
      console.error(e);
      return fail('Something went wrong. Please try again.', 500);
    }
  };
}

// ---------- settings ----------
async function getSettings(DB) {
  const { results } = await DB.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of results) out[r.key] = r.value;
  return out;
}

// Settings that are safe to show to every visitor.
const PUBLIC_KEYS = [
  'brand_name', 'tagline', 'home_title', 'shelf1_title', 'shelf2_title', 'story_text', 'story_photo',
  'facebook_url', 'instagram_url', 'support_phone', 'support_email', 'whatsapp_number',
  'ship_dhaka', 'ship_outside', 'free_ship_over', 'bkash_number', 'nagad_number', 'currency',
];
function publicSettings(all) {
  const out = {};
  for (const k of PUBLIC_KEYS) out[k] = all[k] ?? '';
  return out;
}

// ---------- validation ----------
const clean = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

function normalizePhone(raw) {
  const digits = String(raw ?? '').replace(/[\s\-()]/g, '');
  const m = digits.match(/^(?:\+?88)?(01[3-9]\d{8})$/);
  return m ? m[1] : null; // returns 01XXXXXXXXX
}

const isEmail = (v) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(v) && v.length <= 254;

// Only allow photo values that are local paths or http(s) links (blocks javascript: etc.)
function safePhoto(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (/^\/[^/\\]/.test(s) || /^https:\/\//i.test(s)) return s;
  return '';
}

// ---------- passwords & sessions ----------
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/.{2}/g).map((h) => parseInt(h, 16)));

// Cloudflare's FREE plan allows only ~10 ms of CPU per request, and 100,000 rounds takes ~13 ms,
// so we use 30,000 rounds (~4 ms). The round count is stored inside each saved hash
// ("pbkdf2$30000$<hash>"), so it can be raised later (e.g. on a paid plan) without breaking old accounts.
const PBKDF2_ROUNDS = 30000;

async function hashPassword(password, saltHex, rounds = PBKDF2_ROUNDS) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' }, key, 256);
  return { hash: `pbkdf2$${rounds}$${toHex(bits)}`, salt: toHex(salt) };
}

// Rounds used by a stored hash (falls back to the default for unknown formats)
function roundsOf(stored) {
  const n = parseInt(String(stored || '').split('$')[1], 10);
  return Number.isInteger(n) && n >= 1000 && n <= 100000 ? n : PBKDF2_ROUNDS;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sha256Hex(text) {
  return toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

const SESSION_DAYS = 30;
const COOKIE = 'gd_session';

async function createSession(DB, userId, request) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const expires = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  await DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256Hex(token), userId, expires).run();
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

function clearCookie(request) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

async function getUser(DB, request) {
  const token = readCookie(request, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const row = await DB.prepare(
    `SELECT u.id, u.name, u.email, u.phone FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`
  ).bind(await sha256Hex(token), Math.floor(Date.now() / 1000)).first();
  return row || null;
}

async function destroySession(DB, request) {
  const token = readCookie(request, COOKIE);
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    await DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  }
}

function makeOrderNo() {
  const d = new Date();
  const ymd = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  const rand = String(crypto.getRandomValues(new Uint32Array(1))[0] % 100000).padStart(5, '0');
  return `GD${ymd}-${rand}`;
}

// ---- functions/api/auth/login.js ----
const route0 = (() => {

const onRequestPost = handler(async ({ env, request }) => {
  const b = await readJson(request);
  const email = clean(b.email, 254).toLowerCase();
  const password = String(b.password ?? '').slice(0, 100);
  if (!email || !password) return fail('Please enter your email and password');

  const u = await env.DB.prepare('SELECT id, name, email, phone, password_hash, salt FROM users WHERE email = ?').bind(email).first();
  // Always run the hash so a wrong email takes as long as a wrong password.
  const { hash } = await hashPassword(password, u ? u.salt : '00'.repeat(16), u ? roundsOf(u.password_hash) : undefined);
  if (!u || !timingSafeEqual(hash, u.password_hash)) return fail('Wrong email or password', 401);

  const cookie = await createSession(env.DB, u.id, request);
  return json({ user: { id: u.id, name: u.name, email: u.email, phone: u.phone } }, 200, { 'set-cookie': cookie });
});

return { POST: onRequestPost };
})();
// ---- functions/api/auth/logout.js ----
const route1 = (() => {

const onRequestPost = handler(async ({ env, request }) => {
  await destroySession(env.DB, request);
  return json({ ok: true }, 200, { 'set-cookie': clearCookie(request) });
});

return { POST: onRequestPost };
})();
// ---- functions/api/auth/me.js ----
const route2 = (() => {

const onRequestGet = handler(async ({ env, request }) => {
  return json({ user: await getUser(env.DB, request) });
});

return { GET: onRequestGet };
})();
// ---- functions/api/auth/register.js ----
const route3 = (() => {

const onRequestPost = handler(async ({ env, request }) => {
  const b = await readJson(request);
  const name = clean(b.name, 60);
  const email = clean(b.email, 254).toLowerCase();
  const password = String(b.password ?? '');
  const phoneRaw = clean(b.phone, 20);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : '';

  if (name.length < 2) return fail('Please enter your name');
  if (!isEmail(email)) return fail('Please enter a valid email address');
  if (phoneRaw && !phone) return fail('Phone number should look like 01XXXXXXXXX');
  if (password.length < 8) return fail('Password must be at least 8 characters');
  if (password.length > 100) return fail('Password is too long');

  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (exists) return fail('An account with this email already exists. Try logging in.', 409);

  const { hash, salt } = await hashPassword(password);
  let userId;
  try {
    const r = await env.DB.prepare('INSERT INTO users (name, email, phone, password_hash, salt) VALUES (?, ?, ?, ?, ?)')
      .bind(name, email, phone || '', hash, salt).run();
    userId = r.meta.last_row_id;
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return fail('An account with this email already exists. Try logging in.', 409);
    throw e;
  }
  const cookie = await createSession(env.DB, userId, request);
  return json({ user: { id: userId, name, email, phone: phone || '' } }, 201, { 'set-cookie': cookie });
});

return { POST: onRequestPost };
})();
// ---- functions/api/categories.js ----
const route4 = (() => {

const onRequestGet = handler(async ({ env }) => {
  const { results } = await env.DB
    .prepare('SELECT id, name, photo FROM categories WHERE active = 1 ORDER BY sort, id')
    .all();
  return json({ categories: results });
});

return { GET: onRequestGet };
})();
// ---- functions/api/home.js ----
const route5 = (() => {

const PRODUCT_COLS = `p.id, p.name, p.price, p.old_price, p.photo, p.stock`;

const onRequestGet = handler(async ({ env }) => {
  const DB = env.DB;
  const [settings, cats, fresh, best] = await Promise.all([
    getSettings(DB),
    DB.prepare('SELECT id, name, photo FROM categories WHERE active = 1 AND show_home = 1 ORDER BY sort, id LIMIT 4').all(),
    DB.prepare(`SELECT ${PRODUCT_COLS} FROM products p WHERE p.active = 1 AND p.is_new = 1 ORDER BY p.id DESC LIMIT 12`).all(),
    DB.prepare(`SELECT ${PRODUCT_COLS} FROM products p WHERE p.active = 1 AND p.featured = 1 ORDER BY p.id DESC LIMIT 12`).all(),
  ]);
  return json({
    settings: publicSettings(settings),
    categories: cats.results,
    shelf1: fresh.results,
    shelf2: best.results,
  });
});

return { GET: onRequestGet };
})();
// ---- functions/api/orders/index.js ----
const route6 = (() => {

const METHODS = ['cod', 'bkash', 'nagad'];

// ---- my orders (logged-in customers) ----
const onRequestGet = handler(async ({ env, request }) => {
  const user = await getUser(env.DB, request);
  if (!user) return fail('Please log in', 401);
  const { results: orders } = await env.DB.prepare(
    `SELECT order_no, status, payment_method, subtotal, shipping, total, created_at
     FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50`
  ).bind(user.id).all();
  if (orders.length) {
    const marks = orders.map(() => '?').join(',');
    const { results: items } = await env.DB.prepare(
      `SELECT o.order_no, i.name, i.price, i.qty FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.order_no IN (${marks})`
    ).bind(...orders.map((o) => o.order_no)).all();
    for (const o of orders) o.items = items.filter((i) => i.order_no === o.order_no).map(({ name, price, qty }) => ({ name, price, qty }));
  }
  return json({ orders });
});

// ---- place an order (guests and customers) ----
const onRequestPost = handler(async ({ env, request }) => {
  const b = await readJson(request);

  const name = clean(b.name, 80);
  const phone = normalizePhone(b.phone);
  const address = clean(b.address, 300);
  const area = b.area === 'outside' ? 'outside' : 'dhaka';
  const notes = clean(b.notes, 300);
  const method = METHODS.includes(b.payment_method) ? b.payment_method : null;
  const trx = clean(b.trx_id, 40);

  if (name.length < 2) return fail('Please enter your name');
  if (!phone) return fail('Please enter a valid mobile number, like 01XXXXXXXXX');
  if (address.length < 8) return fail('Please enter your full delivery address');
  if (!method) return fail('Please choose a payment method');
  if (method !== 'cod' && trx.length < 4) return fail('Please enter the transaction ID of your payment');

  // Items: merge duplicates, keep only sane whole numbers.
  if (!Array.isArray(b.items) || b.items.length === 0) return fail('Your cart is empty');
  if (b.items.length > 40) return fail('Too many items in one order');
  const want = new Map();
  for (const it of b.items) {
    const id = Number(it?.id), qty = Number(it?.qty);
    if (!Number.isInteger(id) || id < 1 || !Number.isInteger(qty) || qty < 1 || qty > 20) return fail('Invalid cart item');
    want.set(id, Math.min((want.get(id) || 0) + qty, 20));
  }

  const ids = [...want.keys()];
  const { results: rows } = await env.DB.prepare(
    `SELECT id, name, price, stock FROM products WHERE active = 1 AND id IN (${ids.map(() => '?').join(',')})`
  ).bind(...ids).all();
  if (rows.length !== ids.length) return fail('Some items in your cart are no longer available. Please check your cart.', 409);

  let subtotal = 0;
  for (const r of rows) {
    const qty = want.get(r.id);
    if (r.stock < qty) {
      return fail(r.stock > 0 ? `Only ${r.stock} left of "${r.name}"` : `"${r.name}" is out of stock`, 409);
    }
    subtotal += r.price * qty;
  }

  const s = await getSettings(env.DB);
  const freeOver = parseInt(s.free_ship_over || '0', 10) || 0;
  let shipping = parseInt(area === 'dhaka' ? s.ship_dhaka : s.ship_outside, 10) || 0;
  if (freeOver > 0 && subtotal >= freeOver) shipping = 0;
  const total = subtotal + shipping;

  const user = await getUser(env.DB, request);

  // One atomic batch: if stock would go below 0 (CHECK constraint) the whole order is rolled back.
  for (let attempt = 0; attempt < 5; attempt++) {
    const orderNo = makeOrderNo();
    const stmts = [
      env.DB.prepare(
        `INSERT INTO orders (order_no, user_id, name, phone, address, area, notes, payment_method, trx_id, subtotal, shipping, total)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(orderNo, user ? user.id : null, name, phone, address, area, notes, method, method === 'cod' ? '' : trx, subtotal, shipping, total),
    ];
    for (const r of rows) {
      const qty = want.get(r.id);
      stmts.push(
        env.DB.prepare(
          `INSERT INTO order_items (order_id, product_id, name, price, qty)
           SELECT id, ?, ?, ?, ? FROM orders WHERE order_no = ?`
        ).bind(r.id, r.name, r.price, qty, orderNo),
        env.DB.prepare('UPDATE products SET stock = stock - ? WHERE id = ?').bind(qty, r.id)
      );
    }
    try {
      await env.DB.batch(stmts);
      return json({ order_no: orderNo, subtotal, shipping, total, payment_method: method }, 201);
    } catch (e) {
      const msg = String(e.message || e);
      if (msg.includes('CHECK')) return fail('Sorry, someone just bought the last items. Please review your cart.', 409);
      if (msg.includes('UNIQUE') && msg.includes('order_no')) continue; // random number clash: try again
      throw e;
    }
  }
  return fail('Could not create the order. Please try again.', 500);
});

return { GET: onRequestGet, POST: onRequestPost };
})();
// ---- functions/api/products/index.js ----
const route7 = (() => {

const COLS = `p.id, p.name, p.price, p.old_price, p.photo, p.stock, p.category_id`;

const onRequestGet = handler(async ({ env, request }) => {
  const url = new URL(request.url);
  const where = ['p.active = 1'];
  const args = [];

  const category = parseInt(url.searchParams.get('category') || '', 10);
  if (Number.isInteger(category) && category > 0) { where.push('p.category_id = ?'); args.push(category); }

  // ids=1,2,3 : used by the cart page to get fresh prices and stock
  const idsParam = url.searchParams.get('ids');
  if (idsParam) {
    const ids = [...new Set(idsParam.split(',').map((x) => parseInt(x, 10)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 40);
    if (ids.length === 0) return json({ products: [], category_name: null });
    where.push(`p.id IN (${ids.map(() => '?').join(',')})`);
    args.push(...ids);
  }

  const q = (url.searchParams.get('q') || '').trim().slice(0, 60);
  if (q) {
    const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    where.push("(p.name LIKE ? ESCAPE '\\' OR p.description LIKE ? ESCAPE '\\')");
    args.push(like, like);
  }

  const filter = url.searchParams.get('filter');
  if (filter === 'new') where.push('p.is_new = 1');
  if (filter === 'featured') where.push('p.featured = 1');

  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') || '60', 10) || 60, 1), 100);
  const offset = Math.max(parseInt(url.searchParams.get('offset') || '0', 10) || 0, 0);

  const { results } = await env.DB
    .prepare(`SELECT ${COLS} FROM products p WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT ? OFFSET ?`)
    .bind(...args, limit, offset).all();

  // Title of the category (for the page heading)
  let category_name = null;
  if (Number.isInteger(category) && category > 0) {
    const c = await env.DB.prepare('SELECT name FROM categories WHERE id = ? AND active = 1').bind(category).first();
    category_name = c ? c.name : null;
  }
  return json({ products: results, category_name });
});

return { GET: onRequestGet };
})();
// ---- functions/api/settings.js ----
const route8 = (() => {

const onRequestGet = handler(async ({ env }) => {
  return json({ settings: publicSettings(await getSettings(env.DB)) });
});

return { GET: onRequestGet };
})();
// ---- functions/api/products/[id].js ----
const route9 = (() => {

const onRequestGet = handler(async ({ env, params }) => {
  const id = parseInt(params.id, 10);
  if (!Number.isInteger(id) || id < 1) return fail('Product not found', 404);
  const p = await env.DB.prepare(
    `SELECT p.id, p.name, p.description, p.price, p.old_price, p.photo, p.stock, p.category_id, c.name AS category_name
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ? AND p.active = 1`
  ).bind(id).first();
  if (!p) return fail('Product not found', 404);
  return json({ product: p });
});

return { GET: onRequestGet };
})();
const ROUTES = [
  [new RegExp('^/api/auth/login/?$'), [], route0],
  [new RegExp('^/api/auth/logout/?$'), [], route1],
  [new RegExp('^/api/auth/me/?$'), [], route2],
  [new RegExp('^/api/auth/register/?$'), [], route3],
  [new RegExp('^/api/categories/?$'), [], route4],
  [new RegExp('^/api/home/?$'), [], route5],
  [new RegExp('^/api/orders/?$'), [], route6],
  [new RegExp('^/api/products/?$'), [], route7],
  [new RegExp('^/api/settings/?$'), [], route8],
  [new RegExp('^/api/products/([^/]+)/?$'), ['id'], route9],
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    for (const [re, names, mod] of ROUTES) {
      const m = url.pathname.match(re);
      if (!m) continue;
      const fn = mod[request.method === 'HEAD' ? 'GET' : request.method];
      if (!fn) return json({ error: 'Method not allowed' }, 405);
      const params = {};
      names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
      return fn({ request, env, params });
    }
    return json({ error: 'Not found' }, 404);
  },
};
