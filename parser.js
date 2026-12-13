'use strict';
// Разбор афиши в события. Чистые функции без сети: их легко тестировать.
// Ожидаемый формат статьи (так оформляет афишу 24.kg):
//   «7 декабря. Название события»      <- заголовок с датой
//   абзац с описанием
//   «Место, 16.00.»                    <- необязательная строка с местом и временем

const MONTHS = {
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6,
  июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12
};
const ENTITIES = { nbsp: ' ', amp: '&', quot: '"', lt: '<', gt: '>', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', apos: "'" };

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
    .replace(/&([a-z]+);/gi, (m, n) => (ENTITIES[n.toLowerCase()] !== undefined ? ENTITIES[n.toLowerCase()] : m));
}

// HTML -> простой текст, где каждый блок на своей строке
function htmlToText(html) {
  const withBreaks = String(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(withBreaks)
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n');
}

// Год публикации статьи: из метаданных или из строки «19:00, 06 декабря 2026, Бишкек»
function extractYear(html, text) {
  const meta = /(?:published_time|datePublished)["']?\s*[:=]?\s*["']?(20\d{2})-\d{2}-\d{2}/i.exec(html || '');
  if (meta) {
    const m = /(?:published_time|datePublished)["']?\s*[:=]?\s*["']?(20\d{2})-(\d{2})/i.exec(html);
    return { year: +m[1], month: +m[2] };
  }
  const re = /(\d{1,2})\s+([а-яё]+)\s+(20\d{2})/i;
  const t = re.exec((text || '').slice(0, 4000));
  if (t && MONTHS[t[2].toLowerCase()]) return { year: +t[3], month: MONTHS[t[2].toLowerCase()] };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

const pad = n => String(n).padStart(2, '0');
const iso = (y, m, d) => y + '-' + pad(m) + '-' + pad(d);

const HEAD_CROSS = /^(\d{1,2})\s+([а-яё]+)\s*[-–—]\s*(\d{1,2})\s+([а-яё]+)\s*\.\s*(.+)$/i;
const HEAD_SAME = /^(\d{1,2}(?:\s*[-–—,]\s*\d{1,2})*)\s+([а-яё]+)\s*\.\s*(.+)$/i;
const VENUE_RE = /^(.{3,160}?),\s*(\d{1,2}[.:]\d{2}(?:\s*[-–—]\s*\d{1,2}[.:]\d{2})?(?:\s*,\s*\d{1,2}[.:]\d{2})*)\s*\.?$/;
const STOP_RE = /^(Материалы по теме|Популярные новости|Читайте также|Теги|Поделиться)/i;
const NOISE_RE = /(\.(jpe?g|png|webp|gif)$)|^(Программа|Подробнее|Фото)\b/i;
const EXCLUDE_TITLE = /постоянн(?:ые|ая)\s+выставк|кинопремьер/i;

function parseHeader(line, ref) {
  let m = HEAD_CROSS.exec(line);
  if (m) {
    const m1 = MONTHS[m[2].toLowerCase()], m2 = MONTHS[m[4].toLowerCase()];
    if (!m1 || !m2) return null;
    let y1 = ref.year;
    if (m1 < ref.month - 6) y1 += 1;
    const y2 = m2 < m1 ? y1 + 1 : y1;
    return { s: iso(y1, m1, +m[1]), e: iso(y2, m2, +m[3]), title: m[5].trim() };
  }
  m = HEAD_SAME.exec(line);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (!mon) return null;
    const days = m[1].match(/\d{1,2}/g).map(Number);
    if (days.some(d => d < 1 || d > 31)) return null;
    let y = ref.year;
    if (mon < ref.month - 6) y += 1;
    return { s: iso(y, mon, Math.min(...days)), e: iso(y, mon, Math.max(...days)), title: m[3].trim() };
  }
  return null;
}

function cleanTime(t) {
  return t.replace(/\./g, ':').replace(/\s*[-–—]\s*/g, '–').replace(/\s*,\s*/g, ', ');
}
function shorten(s, n) {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const dot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return (dot > n * 0.5 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, '') + '…');
}

function parseAfisha(text, ref) {
  ref = ref || extractYear('', text);
  let lines = String(text).split('\n').map(l => l.trim()).filter(Boolean);
  // всё после «Материалы по теме» и похожих блоков уже не афиша (боковые колонки, ссылки на другие статьи)
  const firstHead = lines.findIndex(l => parseHeader(l, ref));
  if (firstHead >= 0) {
    const stop = lines.findIndex((l, i) => i > firstHead && STOP_RE.test(l));
    if (stop > 0) lines = lines.slice(0, stop);
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const h = parseHeader(lines[i], ref);
    if (!h) continue;
    let title = h.title.replace(/\s+/g, ' ');
    let desc = '';
    if (title.length > 110) {            // заголовок и описание склеены в одну строку
      const first = title.split(/(?<=[.!?])\s+/)[0];
      desc = title.slice(first.length).trim();
      title = first.replace(/\.$/, '');
    }
    let place = '', time = '';
    for (let j = i + 1; j < lines.length && j <= i + 6; j++) {
      const l = lines[j];
      if (parseHeader(l, ref) || STOP_RE.test(l)) break;
      if (NOISE_RE.test(l) || l.length < 3) continue;
      const v = VENUE_RE.exec(l);
      if (v && !place) { place = v[1].trim(); time = cleanTime(v[2]); continue; }
      if (!desc) desc = l;
    }
    if (EXCLUDE_TITLE.test(title)) continue;
    out.push({ t: title, s: h.s, e: h.e, place, time, d: shorten(desc, 240) });
  }
  return out;
}

const keyOf = t => t.toLowerCase().replace(/[«»"'.,]/g, '').replace(/\s+/g, ' ').trim();

// Склеивает дубликаты из разных выпусков афиши: берёт самый широкий диапазон дат
function mergeEvents(list) {
  const map = new Map();
  for (const ev of list) {
    const k = keyOf(ev.t);
    const old = map.get(k);
    if (!old) { map.set(k, { ...ev }); continue; }
    if (ev.s < old.s) old.s = ev.s;
    if (ev.e > old.e) old.e = ev.e;
    if (!old.place && ev.place) { old.place = ev.place; old.time = ev.time; }
    if ((ev.d || '').length > (old.d || '').length) old.d = ev.d;
  }
  return [...map.values()];
}

// Ссылки на свежие афиши со страницы-списка (только разрешённые домены)
function discoverLinks(html, baseUrl, allowHosts) {
  const found = [];
  const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    const text = htmlToText(m[2]).replace(/\s+/g, ' ').trim();
    if (!/афиша\s+бишкека/i.test(text)) continue;
    try {
      const u = new URL(decodeEntities(m[1]), baseUrl);
      if (!/^https?:$/.test(u.protocol)) continue;
      if (!allowHosts.includes(u.hostname)) continue;
      u.hash = '';
      if (!found.includes(u.href)) found.push(u.href);
    } catch (e) { /* пропускаем кривые ссылки */ }
  }
  return found;
}

module.exports = { htmlToText, extractYear, parseAfisha, mergeEvents, discoverLinks, decodeEntities };
