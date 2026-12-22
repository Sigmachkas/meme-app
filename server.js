// ============================================================
// BrosMemos — СВОЙ СЕРВЕР ОПЛАТ (Telegram Stars)
// Запуск: node server.js   (нужен Node.js >= 18, зависимости: pg — см. package.json)
//
// Что умеет:
//   POST /webhook  — Telegram присылает сюда сообщение об оплате
//                    (successful_payment). Сервер записывает покупку в базу.
//   POST /pending  — игра спрашивает: «что купил этот игрок?»
//                    Проверяет подпись Telegram (initData) и отдаёт
//                    список покупок игрока. Игра сама начисляет гемы
//                    и приколюхи (рамки/темы/фоны/VIP).
//   POST /invoice  — игра просит создать инвойс для пака.
//                    Сервер вызывает Bot API createInvoiceLink
//                    и возвращает slug для tg.openInvoice().
//   GET  /         — проверка «сервер жив» (+ сколько покупок в базе).
//
// Переменные окружения:
//   BOT_TOKEN      — токен бота от @BotFather (ТОЛЬКО на сервере!)
//   WEBHOOK_SECRET — длинная случайная строка для проверки вебхука
//   DATABASE_URL   — строка подключения к PostgreSQL (рекомендуется Neon)
//   PORT           — порт (на Render задаётся автоматически)
// Без DATABASE_URL сервер работает на локальном файле brosmemos-data.json
// (удобно для проверки; на Render файл эфемерен — для продакшена нужна база).
//
// Подключение вебхука (один раз):
//   https://api.telegram.org/bot<ТОКЕН>/setWebhook?url=https://ТВОЙ-СЕРВЕР/webhook&secret_token=<WEBHOOK_SECRET>&allowed_updates=["message"]
// В BrosMemos.html впиши:  const BM_PENDING_URL = 'https://ТВОЙ-СЕРВЕР/pending';
// ============================================================

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
const DATABASE_URL = process.env.DATABASE_URL || '';
const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'brosmemos-data.json');

if (!BOT_TOKEN) {
  console.error('ОШИБКА: не задан BOT_TOKEN в переменных окружения. Сервер без токена не запустится.');
  process.exit(1);
}

// ---------- Паки и цены в звёздах (совпадают с STAR_PACKS в игре) ----------
const PACKS = {
  pack400:   { stars: 10,   title: '400 гемов BrosMemos 💎' },
  pack2500:  { stars: 50,   title: '2 100 гемов + рамка «Донат-звезда» ⭐' },
  pack8000:  { stars: 150,  title: '8 500 гемов + эксклюзивы доната ⭐' },
  premium:   { stars: 199,  title: 'VIP+ BrosMemos 👑' },
  pack26000: { stars: 500,  title: '26 666 гемов + эксклюзивы доната ⭐' },
  pack60000: { stars: 1000, title: '60 000 гемов + VIP + эксклюзивы доната ⭐' }
};
function packStars(packId) {
  if (PACKS[packId]) return PACKS[packId].stars;
  if (typeof packId === 'string' && packId.indexOf('custom_') === 0) {
    const n = parseInt(packId.slice(7), 10);
    if (!isNaN(n)) return Math.max(1, Math.min(10000, n));
  }
  return 0;
}

// ============================================================
// БАЗА ДАННЫХ: PostgreSQL (DATABASE_URL) или локальный файл
// Таблица: purchases(charge PK, pack, user_id, ts)
// ============================================================
let pool = null;
let jsonDb = { purchases: [] };

function loadJsonDb() {
  try {
    if (fs.existsSync(DATA_FILE)) jsonDb = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (!Array.isArray(jsonDb.purchases)) jsonDb = { purchases: [] };
  } catch (e) { console.error('Не удалось прочитать файл базы, начинаю с пустой:', e.message); jsonDb = { purchases: [] }; }
}
function saveJsonDb() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(jsonDb)); }
  catch (e) { console.error('Не удалось сохранить файл базы:', e.message); }
}

async function initDb() {
  if (DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: DATABASE_URL, ssl: { rejectUnauthorized: false } });
    pool.on('error', function (e) { console.error('Ошибка пула Postgres:', e.message); });
    await pool.query('CREATE TABLE IF NOT EXISTS purchases (charge TEXT PRIMARY KEY, pack TEXT NOT NULL DEFAULT \'\', user_id BIGINT NOT NULL, ts BIGINT NOT NULL)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_purchases_user ON purchases(user_id)');
    const n = await countPurchases();
    console.log('PostgreSQL подключён. Покупок в базе:', n);
  } else {
    loadJsonDb();
    console.log('DATABASE_URL не задан — работаю на локальном файле базы (для продакшена подключи Postgres). Покупок в базе:', jsonDb.purchases.length);
  }
}

async function addPurchase(charge, pack, userId) {
  if (!charge) return false;
  charge = String(charge); pack = String(pack || ''); userId = Number(userId || 0);
  if (pool) {
    const r = await pool.query(
      'INSERT INTO purchases (charge, pack, user_id, ts) VALUES ($1,$2,$3,$4) ON CONFLICT (charge) DO NOTHING',
      [charge, pack, userId, Date.now()]
    );
    if (r.rowCount > 0) console.log('Новая покупка:', pack, 'user', userId, 'charge', charge);
    return r.rowCount > 0;
  }
  if (jsonDb.purchases.some(function (p) { return p.charge === charge; })) return false;
  jsonDb.purchases.push({ charge: charge, pack: pack, userId: userId, ts: Date.now() });
  saveJsonDb();
  console.log('Новая покупка:', pack, 'user', userId, 'charge', charge);
  return true;
}

async function getPurchases(userId) {
  if (pool) {
    const r = await pool.query('SELECT charge, pack FROM purchases WHERE user_id = $1 ORDER BY ts', [Number(userId)]);
    return r.rows.map(function (row) { return { charge: row.charge, pack: row.pack }; });
  }
  return jsonDb.purchases
    .filter(function (p) { return p.userId === Number(userId); })
    .map(function (p) { return { charge: p.charge, pack: p.pack }; });
}

async function countPurchases() {
  if (pool) {
    const r = await pool.query('SELECT COUNT(*)::int AS n FROM purchases');
    return r.rows[0].n;
  }
  return jsonDb.purchases.length;
}

// ---------- Проверка initData от Telegram (HMAC) ----------
function verifyInitData(initDataStr) {
  try {
    const params = new URLSearchParams(initDataStr || '');
    const hash = params.get('hash');
    if (!hash) return null;
    const entries = [];
    params.forEach(function (v, k) { if (k !== 'hash') entries.push([k, v]); });
    entries.sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
    const checkString = entries.map(function (e) { return e[0] + '=' + e[1]; }).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const computed = crypto.createHmac('sha256', secret).update(checkString).digest('hex');
    const a = Buffer.from(computed);
    const b = Buffer.from(hash);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const user = JSON.parse(params.get('user') || '{}');
    if (!user || !user.id) return null;
    return user;
  } catch (e) {
    return null;
  }
}

// ---------- Безопасность: сравнение секрета и лимит запросов ----------
function safeEq(a, b) {
  try {
    const ba = Buffer.from(String(a || ''));
    const bb = Buffer.from(String(b || ''));
    if (ba.length !== bb.length) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch (e) { return false; }
}
const rateMap = new Map();
function rateOk(key, max, windowMs) {
  const now = Date.now();
  const arr = (rateMap.get(key) || []).filter(function (t) { return now - t < windowMs; });
  if (arr.length >= max) { rateMap.set(key, arr); return false; }
  arr.push(now);
  rateMap.set(key, arr);
  return true;
}
function clientIp(req) { return (req.socket && req.socket.remoteAddress) || 'unknown'; }

// ---------- HTTP helpers ----------
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' });
  res.end(body);
}
function readBody(req) {
  return new Promise(function (resolve) {
    let data = '';
    req.on('data', function (c) { data += c; if (data.length > 1048576) req.destroy(); });
    req.on('end', function () {
      try { resolve(JSON.parse(data || '{}')); } catch (e) { resolve({}); }
    });
    req.on('error', function () { resolve({}); });
  });
}

// ---------- Сервер ----------
const server = http.createServer(async function (req, res) {
  const url = (req.url || '/').split('?')[0];

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS' });
    return res.end();
  }

  if (req.method === 'GET' && url === '/') {
    const n = await countPurchases().catch(function () { return -1; });
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('BrosMemos server OK. Покупок в базе: ' + n);
  }

  // --- Webhook от Telegram: сюда приходит successful_payment ---
  if (req.method === 'POST' && url === '/webhook') {
    if (WEBHOOK_SECRET && !safeEq(req.headers['x-telegram-bot-api-secret-token'], WEBHOOK_SECRET)) {
      return sendJson(res, 401, { ok: false, error: 'bad secret' });
    }
    const update = await readBody(req);
    const msg = update && update.message;
    const sp = msg && msg.successful_payment;
    if (sp) {
      try { await addPurchase(sp.telegram_payment_charge_id, sp.invoice_payload, msg.from && msg.from.id); }
      catch (e) { console.error('Ошибка записи покупки:', e.message); }
    }
    return sendJson(res, 200, { ok: true });
  }

  // --- Игра спрашивает покупки игрока ---
  if (req.method === 'POST' && url === '/pending') {
    if (!rateOk('ip:' + clientIp(req), 300, 60000)) return sendJson(res, 429, { purchases: [], error: 'too many requests' });
    const body = await readBody(req);
    const user = verifyInitData(body.initData);
    if (!user) { console.log('/pending: НЕВЕРНАЯ подпись initData (токен бота на сервере не совпадает с ботом игры?)'); return sendJson(res, 401, { purchases: [], error: 'bad initData' }); }
    const list = await getPurchases(user.id).catch(function (e) { console.error('Ошибка /pending:', e.message); return []; });
    console.log('/pending: user', user.id, 'покупок:', list.length);
    return sendJson(res, 200, { purchases: list });
  }

  // --- Игра просит создать инвойс для пака ---
  if (req.method === 'POST' && url === '/invoice') {
    if (!rateOk('ip:' + clientIp(req), 300, 60000)) return sendJson(res, 429, { error: 'too many requests' });
    const body = await readBody(req);
    const user = verifyInitData(body.initData);
    if (!user) { console.log('/invoice: НЕВЕРНАЯ подпись initData (токен бота на сервере не совпадает с ботом игры?)'); return sendJson(res, 401, { error: 'bad initData' }); }
    console.log('/invoice: user', user.id, 'pack', body.pack);
    if (!rateOk('inv:' + user.id, 10, 60000)) return sendJson(res, 429, { error: 'too many requests' });
    const packId = String(body.pack || '');
    const stars = packStars(packId);
    if (!stars) return sendJson(res, 400, { error: 'unknown pack' });
    const title = (PACKS[packId] && PACKS[packId].title) || ('BrosMemos 💎 за ' + stars + ' ⭐');
    try {
      const r = await fetch('https://api.telegram.org/bot' + BOT_TOKEN + '/createInvoiceLink', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title,
          description: 'BrosMemos: гемы и эксклюзивы за донат',
          payload: packId,
          currency: 'XTR',
          prices: [{ label: title, amount: stars }]
        })
      });
      const data = await r.json();
      if (!data.ok || !data.result) { console.log('/invoice: Telegram отклонил createInvoiceLink:', data.description || JSON.stringify(data)); return sendJson(res, 502, { error: 'telegram error', detail: data.description || '' }); }
      console.log('/invoice: slug создан для user', user.id, 'pack', packId);
      const link = String(data.result);
      const slug = link.indexOf('$') >= 0 ? link.slice(link.indexOf('$') + 1) : link.split('/').pop();
      return sendJson(res, 200, { invoiceSlug: slug, url: link });
    } catch (e) {
      console.log('/invoice: сетевой сбой к Telegram:', String(e && e.message || e));
      return sendJson(res, 502, { error: 'network', detail: String(e && e.message || e) });
    }
  }

  return sendJson(res, 404, { error: 'not found' });
});

initDb()
  .then(function () {
    server.listen(PORT, function () {
      console.log('BrosMemos server слушает порт ' + PORT);
    });
  })
  .catch(function (e) {
    console.error('ОШИБКА подключения к базе (DATABASE_URL):', e.message);
    console.error('Проверь строку подключения Neon и что переменная DATABASE_URL задана в Environment на Render.');
    process.exit(1);
  });
