// Run with: node --test tools/
// All people here are made up.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalize, score } = require('./match.js');

const base = {
  subject: 'Gemara — bekius', days: 'Sunday, Monday, Tuesday', times: 'Evening',
  length: '1 hour', per_week: '2', level: 'Can prepare on my own', pace: 'Balanced',
  style: 'Back and forth debate', intensity: 'Relaxed but consistent', languages: 'English',
};
const person = (name, background, extra = {}) => normalize({ ...base, name, background, ...extra }, 0);
const pair = (a, b) => score(a, b);
const trackFlag = r => r.flags.some(f => f.startsWith('different background tracks'));

test('men pair with men', () => {
  const r = pair(person('Reuven', 'Beis medrash / yeshiva gedola'), person('Shimon', 'Beis medrash / yeshiva gedola'));
  assert.strictEqual(r.tier, 'Strong');
  assert.ok(r.reasons.includes('same background level'));
});

test('women pair with women', () => {
  const r = pair(person('Rivka', 'Seminary'), person('Leah', 'Seminary'));
  assert.strictEqual(r.tier, 'Strong');
});

test("men's and women's backgrounds never pair", () => {
  const r = pair(person('Levi', 'Beis medrash / yeshiva gedola'), person('Dina', 'Seminary'));
  assert.strictEqual(r.tier, 'Weak');
  assert.ok(trackFlag(r));
});

test('day school pairs only with day school', () => {
  const ds1 = person('Yonah', 'Jewish day school', { learn_with: 'Men' });
  const ds2 = person('Tamar', 'Jewish day school', { learn_with: 'Women' });
  assert.ok(trackFlag(pair(ds1, person('Gad', 'Mesivta (yeshiva high school)'))));
  assert.ok(trackFlag(pair(ds2, person('Miriam', 'Seminary'))));
});

test('day school pairs who want to learn with the same group can be Strong', () => {
  const r = pair(person('Yonah', 'Jewish day school', { learn_with: 'Men' }),
                 person('Eli', 'Jewish day school', { learn_with: 'Men' }));
  assert.strictEqual(r.tier, 'Strong');
  assert.ok(!r.ask.some(q => q.includes('day school can be coed')));
});

test('day school pairs who want to learn with different groups never pair', () => {
  const r = pair(person('Yonah', 'Jewish day school', { learn_with: 'Men' }),
                 person('Tamar', 'Little formal learning yet', { learn_with: 'Women' }));
  assert.strictEqual(r.tier, 'Weak');
  assert.ok(r.flags.some(f => f.startsWith('want to learn with different groups')));
});

test('day school pairs missing the men/women answer are asked about and never Strong', () => {
  const r = pair(person('Yonah', 'Jewish day school'), person('Eli', 'Jewish day school', { learn_with: 'Men' }));
  assert.notStrictEqual(r.tier, 'Weak');
  assert.notStrictEqual(r.tier, 'Strong');
  assert.ok(r.ask.some(q => q.includes('day school can be coed')));
});

test('one background level apart still fits, with fewer points', () => {
  const r = pair(person('Asher', 'Mesivta (yeshiva high school)'), person('Naftali', 'Beis medrash / yeshiva gedola'));
  assert.strictEqual(r.flags.length, 0);
  assert.ok(r.reasons.includes('backgrounds one level apart'));
});

test('two background levels apart is flagged unless one leads and one follows', () => {
  const r = pair(person('Yissachar', 'Mesivta (yeshiva high school)'), person('Zevulun', 'Kollel or semicha'));
  assert.ok(r.flags.some(f => f.startsWith('background gap')));
  const led = pair(
    person('Yosef', 'Mesivta (yeshiva high school)', { style: "I'd like a stronger partner to lead" }),
    person('Binyamin', 'Kollel or semicha', { style: "I'm happy to lead or teach" }));
  assert.ok(!led.flags.some(f => f.startsWith('background gap')));
});

test('older sign-ups with no background are asked about and never Strong', () => {
  const r = pair(person('Ephraim', undefined), person('Menashe', 'Beis medrash / yeshiva gedola'));
  assert.ok(!trackFlag(r));
  assert.notStrictEqual(r.tier, 'Strong');
  assert.ok(r.ask.some(q => q.startsWith('Ephraim: learning background')));
});
