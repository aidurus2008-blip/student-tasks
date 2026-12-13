'use strict';
// Мини-сервер «Студент.Задачи»: собирает афишу Бишкека и раздаёт её приложению.
// Без внешних библиотек, нужен только Node.js 18+.
//   node server.js            -> http://localhost:3000
//   PORT=8080 node server.js
//   REFRESH_TOKEN=секрет node server.js   (включает POST /api/refresh)

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { htmlToText, extractYear, parseAfisha, mergeEvents, discoverLinks } = require('./parser');

const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const REFRESH_TOKEN = process.env.REFRESH_TOKEN || '';
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const CACHE_FILE = path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'events.json');
const CONFIG = JSON.parse(fs.readFileSync(process.env.CONFIG_FILE || path.join(ROOT, 'config.json'), 'utf8'));
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const REFRESH_MS = (CONFIG.refreshHours || 6) * 3600 * 1000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const KEEP_PAST_DAYS = 0;

let state = { updatedAt: null, source: 'seed', events: [], lastError: null, sources: [] };
let refreshing = null;

// ---------- загрузка страниц ----------
function fetchText(url, left) {
  left = left === undefined ? MAX_REDIRECTS : left;
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('плохой адрес')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('только http/https'));
    if (!CONFIG.allowedHosts.includes(u.hostname)) return reject(new Error('домен не разрешён: ' + u.hostname));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.get(u, { headers: { 'user-agent': CONFIG.userAgent || 'Mozilla/5.0 StudentTasksBot', 'accept': 'text/html', 'accept-language': 'ru' }, timeout: 15000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (left <= 0) return reject(new Error('слишком много перенаправлений'));
        return resolve(fetchText(new URL(res.headers.location, u).href, left - 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = []; let size = 0;
      res.on('data', c => { size += c.length; if (size > MAX_BYTES) { req.destroy(new Error('страница слишком большая')); } else chunks.push(c); });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('таймаут')));
    req.on('error', reject);
  });
}

const today = () => { const d = new Date(Date.now() + 6 * 3600 * 1000); return d.toISOString().slice(0, 10); }; // Бишкек UTC+6

function isoMinusDays(n) { const d = new Date(Date.now() + 6 * 3600 * 1000 - n * 864e5); return d.toISOString().slice(0, 10); }

// ---------- обновление ----------
async function collect() {
  const report = [];
  let urls = [...(CONFIG.articleUrls || [])];
  for (const listUrl of CONFIG.listPages || []) {
    try {
      const html = await fetchText(listUrl);
      const links = discoverLinks(html, listUrl, CONFIG.allowedHosts).slice(0, CONFIG.maxArticlesPerList || 4);
      report.push({ url: listUrl, ok: true, note: 'найдено афиш: ' + links.length });
      urls.push(...links);
    } catch (e) { report.push({ url: listUrl, ok: false, note: e.message }); }
  }
  urls = [...new Set(urls)].slice(0, CONFIG.maxArticles || 8);
  const all = [];
  for (const url of urls) {
    try {
      const html = await fetchText(url);
      const text = htmlToText(html);
      const ref = extractYear(html, text);
      const evs = parseAfisha(text, ref);
      report.push({ url, ok: true, note: 'событий: ' + evs.length });
      all.push(...evs);
    } catch (e) { report.push({ url, ok: false, note: e.message }); }
  }
  return { events: all, report };
}

function loadJson(file, fallback) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; } }
function saveCache() {
  try { fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true }); fs.writeFileSync(CACHE_FILE, JSON.stringify(state, null, 2)); }
  catch (e) { console.error('не удалось сохранить кэш:', e.message); }
}

function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const { events, report } = await collect();
    state.sources = report;
    const fresh = mergeEvents(events).filter(e => e.e >= isoMinusDays(KEEP_PAST_DAYS));
    if (fresh.length) {
      // старые события из кэша, которые ещё идут, не теряем (если афиша их больше не упоминает)
      const keep = state.events.filter(o => o.e >= today() && !fresh.some(n => n.t.toLowerCase() === o.t.toLowerCase()));
      state.events = [...fresh, ...keep].sort((a, b) => a.e.localeCompare(b.e));
      state.source = 'live';
      state.updatedAt = new Date().toISOString();
      state.lastError = null;
      console.log('[' + new Date().toISOString() + '] обновлено событий: ' + state.events.length);
    } else {
      state.lastError = 'не удалось получить события, оставлен прошлый список';
      console.warn('[' + new Date().toISOString() + '] ' + state.lastError, JSON.stringify(report));
    }
    saveCache();
  })().catch(e => { state.lastError = e.message; console.error('ошибка обновления:', e); }).finally(() => { refreshing = null; });
  return refreshing;
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const SEC = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };

function sendJson(res, code, obj, extra) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' }, SEC, extra));
  res.end(body);
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST', 'access-control-allow-headers': 'authorization,content-type' });
    return res.end();
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    const t = today();
    const events = state.events.filter(e => e.e >= t);
    return sendJson(res, 200, { updatedAt: state.updatedAt, source: state.source, count: events.length, events });
  }
  if (url.pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, source: state.source, updatedAt: state.updatedAt, events: state.events.length, lastError: state.lastError, sources: state.sources });
  }
  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    if (!REFRESH_TOKEN) return sendJson(res, 403, { error: 'ручное обновление выключено (не задан REFRESH_TOKEN)' });
    if ((req.headers.authorization || '') !== 'Bearer ' + REFRESH_TOKEN) return sendJson(res, 401, { error: 'нужен токен' });
    refresh().then(() => sendJson(res, 200, { ok: true, source: state.source, events: state.events.length, sources: state.sources }));
    return;
  }

  // статические файлы приложения
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Не найдено'); }
    res.writeHead(200, Object.assign({ 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }, SEC));
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

// ---------- старт ----------
function init() {
  const cached = loadJson(CACHE_FILE, null);
  const seed = loadJson(path.join(ROOT, 'data', 'events.seed.json'), { events: [] });
  if (cached && Array.isArray(cached.events) && cached.events.length) state = Object.assign(state, cached);
  else state.events = seed.events;
  server.listen(PORT, HOST, () => console.log('Сервер запущен: http://localhost:' + PORT + '  (обновление афиши каждые ' + (REFRESH_MS / 3600000) + ' ч)'));
  refresh();
  setInterval(refresh, REFRESH_MS).unref();
}

module.exports = { server, refresh, state: () => state };
if (require.main === module) init();
