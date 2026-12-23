import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMessage, buildSystemPrompt, cutAtSentence, finalize, stripRepeat, stripTail, SYSTEM_PROMPT, tailOf, TAIL_MAX } from '../src/prompt';

test('tailOf: 最後の文末より後ろを返す', () => {
  assert.equal(tailOf('お世話になっております。\nご要望の三点について、'), 'ご要望の三点について、');
  assert.equal(tailOf('前の文です。次の文の途中'), '次の文の途中');
  assert.equal(tailOf('段落の終わり。\n\n'), '');
  assert.equal(tailOf('完結した文。'), '');
});

test('tailOf: 長い書きかけは末尾 TAIL_MAX 字', () => {
  const long = 'あ'.repeat(50) + 'いう';
  const t = tailOf(long);
  assert.equal(t.length, TAIL_MAX);
  assert.ok(long.endsWith(t));
});

test('stripTail: 書き写しを取り除く', () => {
  assert.deepEqual(stripTail('三点について、', '三点'), { kind: 'pending' });
  assert.deepEqual(stripTail('三点について、', '三点について、以下'), { kind: 'ok', body: '以下' });
  assert.deepEqual(stripTail('三点について、', '以下のとおり'), { kind: 'mismatch' });
  assert.deepEqual(stripTail('', '続き'), { kind: 'ok', body: '続き' });
});

test('cutAtSentence: 上限以内の最後の文末で切る', () => {
  assert.equal(cutAtSentence('短い。', 80), '短い。');
  assert.equal(cutAtSentence('一つ目です。二つ目です。三つ目', 10), '一つ目です。');
  assert.equal(cutAtSentence('一行目\n二行目の長い文章', 8), '一行目\n');
  assert.equal(cutAtSentence('句点のない長い文章です', 5), '句点のない');
});

test('finalize: 末尾の空白と after との重なりを落とす', () => {
  assert.equal(finalize('続きです。\n\n', ''), '続きです。');
  assert.equal(finalize('続きです。\n\nよろしくお願い', '\n\nよろしくお願いいたします。'), '続きです。');
});

test('stripRepeat: カーソル前の本文の繰り返しを削る', () => {
  const before = '田中様\n\nお世話になっております。\n';
  assert.equal(stripRepeat(before, '田中様\n\nお世話になっております。\nご提示の件、'), 'ご提示の件、');
  assert.equal(stripRepeat(before, 'お世話になっております。\n先日は'), '先日は');
  assert.equal(stripRepeat(before, '先日はありがとうございました。'), '先日はありがとうございました。');
  assert.equal(stripRepeat('了解です。', '。ほか'), '。ほか');
});

test('buildSystemPrompt / buildMessage', () => {
  assert.equal(buildSystemPrompt('  '), SYSTEM_PROMPT);
  assert.ok(buildSystemPrompt('会話').endsWith('<context>\n会話\n</context>\n'));
  const m = buildMessage('丁寧に', '前の文。書きかけ', '後ろ');
  assert.ok(m.includes('<tail>書きかけ</tail>'));
  assert.ok(m.includes('<after>後ろ</after>'));
});
