import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrarySearch as search, loadAliases, parseAliases, searchDocument as doc } from '../ui/search.js';

test('RU ↔ EN including mixed words and physical punctuation keys', () => {
  for (const [q, title] of [['ghbdtn', 'Привет'], ['РУДДЩ', 'Hello'], ['ghbdtn world', 'Привет world'],
    ['руддщ vbh', 'hello мир'], ['ghbвет', 'привет'], ['helдщ', 'hello'], ['[jhjij', 'хорошо'],
    ['солнце цщкдв', 'солнце world'], ['north vbh south', 'north мир south']]) {
    assert.equal(search(q)(title), true, q);
  }
});

test('Unicode NFKC, combining letters, whitespace, numbers, Cyrillic ё and literal syntax', () => {
  for (const [q, title] of [['ＣＡＦＥ\u0301', 'café'], ['  Hello   мира ', 'hello\tмира'],
    ['０９', '09'], ['Ёж', 'ёж'], ['.*[', 'A.*[Z'], ['🥁', '🥁'], ['  ', 'Any']]) {
    assert.equal(search(q)(title), true, q);
  }
  assert.ok(search('')());
});

test('punctuation and single letters do not generate spurious layout corrections', () => {
  for (const [q, title] of [['.', 'ю'], ['a', 'фф'], ['[', 'х'], ['.*', 'any'], [',', 'б'], ['юю', '..'],
    ['a1', 'ф1'], ['й', 'q'], ['Hello Mars', 'Hello Venus']]) assert.equal(search(q)(title), false, q);
});

test('explicit built-in alias is not a substring rewrite or free translation', () => {
  assert.ok(search('Кессоку Бандо')('結束バンド'));
  assert.ok(search('Кэссоку Банд')('Other', 'Kessoku Band'));
  assert.equal(search('Кессоку Бандо')('別結束バンド外'), false);
  assert.equal(search('Starry Sky')('星空'), false);
  assert.equal(search('Starry Sky').rank(doc(['星空'], [], ['Starry Sky'])), 4);
  assert.equal(search('Star').rank(doc(['星空'], [], ['Starry Sky'])), Infinity);
});

test('equivalent aliases deduplicate by normalized value and remain scoped to their ID', () => {
  assert.deepEqual(parseAliases('  Test \nＴＥＳＴ\r\nТест\n\nтест\n別'), ['Test', 'Тест', '別']);
  const saved = loadAliases(JSON.stringify([['track:1', ['Twin', 'TWIN']], ['artist:1', ['Test']],
    ['album:3', ['Not supported']], [23, ['No']], ['track:2', [false]], null]));
  assert.deepEqual([...saved], [['track:1', ['Twin']], ['artist:1', ['Test']]]);
  assert.equal(loadAliases('invalid').size, 0);
  assert.equal(loadAliases(null).size, 0);
});

test('stable ranking preserves chosen order within a tier and emits each document once', () => {
  const data = [
    doc(['東'], [], [], new Map([['東', ['ghbdtn']]])),
    doc(['Another'], ['ghbdtn'], ['ghbdtn', 'привет']),
    doc(['A Привет']), doc(['Привет']), doc(['A ghbdtn']), doc(['ghbdtn']), doc(['ghbdtn']), doc(['none']),
  ];
  const ids = data.map((_, id) => id);
  assert.deepEqual(search('ghbdtn').ranked(ids, id => data[id]), [5, 6, 4, 3, 2, 1, 0]);
  assert.deepEqual(search('ghbdtn').ranked(ids, id => data[id], items => items.reverse()), [6, 5, 4, 3, 2, 1, 0]);
  assert.equal(search('привет').rank(data[1]), 4);
});

test('existing local translation map stays a fallback, tags and cross-field matches remain searchable', () => {
  const translations = new Map([['東', ['East Wind']]]);
  assert.ok(search('eastwind', translations)('東'));
  assert.ok(search('Привет world')('Привет', 'World', 'Album', 'Mood'));
  assert.ok(search('mood')('Привет', 'World', 'Album', 'Mood'));
  assert.equal(search('north', translations)('東'), false);
});
