'use strict';
// Простой тест разбора афиши: node test/parser.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const P = require('../parser');
const html = fs.readFileSync(path.join(__dirname, 'afisha.sample.html'), 'utf8');
const text = P.htmlToText(html);
const ev = P.parseAfisha(text, P.extractYear(html, text));
const by = t => ev.find(e => e.t.includes(t));
assert.strictEqual(by('Северное').s, '2026-12-04');
assert.strictEqual(by('Северное').e, '2026-12-31');
assert.strictEqual(by('Северное').time, '14:00–22:00');
assert.strictEqual(by('Новогодняя').e, '2027-01-03');           // переход через Новый год
assert.ok(!ev.some(e => /Постоянные/.test(e.t)));               // постоянные выставки не нужны
assert.ok(!ev.some(e => /Не должно/.test(e.t)));                // после «Материалы по теме» не читаем
assert.strictEqual(P.discoverLinks('<a href="https://evil.com/x">Афиша Бишкека</a>', 'https://24.kg/', ['24.kg']).length, 0);
console.log('OK: ' + ev.length + ' событий разобрано');
