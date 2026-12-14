#!/usr/bin/env node
// Chavrusa matcher: scores every pair of sign-ups and flags weak fits.
//
// Usage:
//   node tools/match.js signups.json        (array of Formspree submissions)
//   node tools/match.js signups.csv         (Formspree CSV export)
//   node tools/match.js signups.json --all  (also list weak pairs)
//
// Keep sign-up files OUT of this repository: it is public.
//
// How it works:
//   1. Hard checks. Any failure marks the pair Weak and says why. This
//      includes learning background: men's and women's backgrounds never
//      pair with each other, and day school only pairs with day school.
//   2. A 0-100 score across schedule, frequency, length, level, background,
//      pace, style and intensity, with a one-line reason for each part.
//   3. Tier: Strong (75+, no flags, both frequencies known), Possible
//      (55-74, or Strong with a frequency unknown), Alt subject (a 70+ fit
//      blocked only by subject), Weak.
// Older sign-ups that lack the newer fields are scored on what they have,
// and the missing answers are listed as questions to ask before pairing.

'use strict';
const fs = require('fs');

// ---------- parsing ----------

function parseCSV(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift().map(h => h.trim());
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

function load(path) {
  const text = fs.readFileSync(path, 'utf8');
  return path.endsWith('.csv') ? parseCSV(text) : JSON.parse(text);
}

const list = v => String(v || '').split(',').map(s => s.trim()).filter(Boolean);

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Motzei Shabbos'];
const LENGTH_MIN = { '30 minutes': 30, '45 minutes': 45, '1 hour': 60, '1.5 hours': 90, '2 hours': 120 };
const FREQ = { '1': 1, '2': 2, '3': 3, '4-5': 4.5, '6+': 6 };
const LEVEL = { 'Beginner': 0, 'Can follow with some help': 1, 'Can prepare on my own': 2, 'Advanced': 3 };
const PACE = { 'Deep and slow': 0, 'Balanced': 1, 'Fast and broad': 2 };
const INTENSITY = { 'Flexible': 0, 'Relaxed but consistent': 1, 'Serious and focused': 2 };
// Learning background. The track keeps men and women apart: men's
// backgrounds only pair with men's, women's only with women's, and the
// "open" track (day school, little formal learning) only with itself.
// Rank is a rough learning level within the track (higher = more).
const BACKGROUND = {
  'Mesivta (yeshiva high school)':     { track: 'men', rank: 1 },
  'Beis medrash / yeshiva gedola':     { track: 'men', rank: 2 },
  'Kollel or semicha':                 { track: 'men', rank: 3 },
  'Baal teshuva yeshiva':              { track: 'men', rank: 1 },
  "Bais Yaakov or girls' high school": { track: 'women', rank: 1 },
  'Seminary':                          { track: 'women', rank: 2 },
  'Post-seminary learning':            { track: 'women', rank: 3 },
  "Women's baal teshuva program":      { track: 'women', rank: 1 },
  'Jewish day school':                 { track: 'open', rank: 1 },
  'Little formal learning yet':        { track: 'open', rank: 0 },
};
const TZ_OFFSET = { 'America/Los_Angeles': -8, 'America/Denver': -7, 'America/Chicago': -6,
  'America/New_York': -5, 'Europe/London': 0, 'Asia/Jerusalem': 2 };

function normalize(s, i) {
  const p = {
    id: s.email || s.name || 'signup-' + i,
    name: s.name || '(no name)',
    subject: s.subject || '',
    topic: s.topic || '',
    days: list(s.days).filter(d => DAYS.includes(d)),
    times: list(s.times),
    minutes: LENGTH_MIN[s.length] || null,
    perWeek: FREQ[s.per_week] || null,
    level: s.level in LEVEL ? LEVEL[s.level] : null,
    background: BACKGROUND[s.background] ? s.background : '',
    track: BACKGROUND[s.background] ? BACKGROUND[s.background].track : null,
    bgRank: BACKGROUND[s.background] ? BACKGROUND[s.background].rank : null,
    // Asked only for day school and little formal learning.
    learnWith: ['Men', 'Women'].includes(s.learn_with) ? s.learn_with : '',
    pace: s.pace in PACE ? PACE[s.pace] : null,
    style: s.style || '',
    intensity: s.intensity in INTENSITY ? INTENSITY[s.intensity] : null,
    languages: list(s.languages),
    openSubject: s.open_to_other_subject === 'yes',
    tz: s.timezone || '',
    format: s.format || '',
    city: (s.city || '').toLowerCase(),
    missing: [],
  };
  // Older sign-ups never said how often they want to learn. For Daf Yomi
  // (a daily cycle) take the number of days they chose as the best guess,
  // and say it was a guess.
  if (p.perWeek === null && p.subject === 'Daf Yomi' && p.days.length) {
    p.perWeek = Math.min(6, p.days.length); p.assumedFreq = true;
  }
  if (p.perWeek === null) p.missing.push('how many times a week');
  if (p.minutes === null) p.missing.push('session length');
  if (p.level === null) p.missing.push('level');
  if (p.track === null) p.missing.push('learning background (men\'s or women\'s track)');
  if (!p.times.length) p.missing.push('time of day');
  if (p.pace === null) p.missing.push('pace');
  if (!p.style) p.missing.push('style');
  if (p.intensity === null) p.missing.push('intensity');
  return p;
}

// ---------- scoring ----------

function styleFit(a, b) {
  const lead = "I'm happy to lead or teach", follow = "I'd like a stronger partner to lead";
  const legacy = 'One leads, one follows';
  if ((a === lead && b === follow) || (a === follow && b === lead)) return [10, 'one wants to lead and the other wants to be led'];
  if ((a === lead && b === lead)) return [6, 'both happy to lead'];
  if ((a === follow && b === follow)) return [0, 'both want the other to lead'];
  if (a === legacy || b === legacy) return [5, 'one leads, one follows: check who leads'];
  if (a === b) return [10, 'same style: ' + a.toLowerCase()];
  return [5, 'different styles'];
}

function score(a, b) {
  const flags = [], reasons = [], ask = [];
  let pts = 0, max = 0;
  const add = (got, of, why) => { pts += got; max += of; reasons.push(why); };

  // Hard checks
  const sameSubject = a.subject === b.subject;
  if (!sameSubject && !(a.openSubject && b.openSubject)) {
    flags.push(`different subjects (${a.subject} / ${b.subject})`);
  }
  if (a.languages.length && b.languages.length && !a.languages.some(l => b.languages.includes(l))) {
    flags.push('no shared language');
  }
  // Learning background: men with men, women with women, day school with
  // day school. A different track always blocks the pair.
  if (a.track && b.track && a.track !== b.track) {
    flags.push(`different background tracks (${a.background} / ${b.background})`);
  }
  // Day school is often coed, so those sign-ups say who they want to
  // learn with. Different answers block the pair; a missing answer
  // (older sign-ups) is a question to ask first.
  if (a.track === 'open' && b.track === 'open') {
    if (a.learnWith && b.learnWith && a.learnWith !== b.learnWith) {
      flags.push(`want to learn with different groups (${a.learnWith.toLowerCase()} / ${b.learnWith.toLowerCase()})`);
    } else if (!a.learnWith || !b.learnWith) {
      ask.push('day school can be coed: confirm both are men or both are women');
    }
  }

  const remoteOk = f => f !== 'In person';
  if (a.format === 'In person' && b.format === 'In person' && a.city && b.city && a.city !== b.city) {
    flags.push('both want in person but name different places');
  } else if ((a.format === 'In person' && b.format && remoteOk(b.format) && b.format !== 'Either') ||
             (b.format === 'In person' && a.format && remoteOk(a.format) && a.format !== 'Either')) {
    flags.push('one wants in person, the other remote only');
  }

  const sharedDays = a.days.filter(d => b.days.includes(d));
  const need = Math.min(a.perWeek || 1, b.perWeek || 1);
  if (sharedDays.length === 0) flags.push('no shared days');
  else if (sharedDays.length < Math.floor(need)) flags.push(`only ${sharedDays.length} shared day(s) for ${need}x a week`);

  if (a.perWeek && b.perWeek) {
    const ratio = Math.max(a.perWeek, b.perWeek) / Math.min(a.perWeek, b.perWeek);
    if (ratio >= 2) flags.push(`frequency gap (${a.perWeek}x vs ${b.perWeek}x a week)`);
  }
  if ((a.subject === 'Daf Yomi' || b.subject === 'Daf Yomi') && sameSubject) {
    const low = [a, b].find(p => p.perWeek && p.perWeek < 5);
    if (low) flags.push(`${low.name} can't keep the daily Daf Yomi pace`);
  }

  // Time zones and time of day
  const offA = TZ_OFFSET[a.tz], offB = TZ_OFFSET[b.tz];
  const tzGap = offA !== undefined && offB !== undefined ? Math.abs(offA - offB) : 0;
  if (tzGap >= 3) flags.push(`${tzGap}-hour time zone gap: check real clock times`);
  const sharedTimes = a.times.filter(t => b.times.includes(t));

  // Soft score
  const slotFit = sharedDays.length ? Math.min(1, sharedDays.length / Math.max(1, need)) : 0;
  const timeFit = !a.times.length || !b.times.length ? 0.5 : sharedTimes.length ? 1 : 0;
  if (!a.times.length || !b.times.length) ask.push('time of day');
  else if (!sharedTimes.length) flags.push('no shared time of day');
  add(Math.round(30 * slotFit * (0.5 + 0.5 * timeFit)), 30,
    `${sharedDays.length} shared day(s)${sharedTimes.length ? ', ' + sharedTimes.join('/').toLowerCase() : ''}`);

  if (a.perWeek && b.perWeek) {
    const r = Math.min(a.perWeek, b.perWeek) / Math.max(a.perWeek, b.perWeek);
    add(Math.round(15 * r), 15, `${a.perWeek}x vs ${b.perWeek}x a week`);
  }
  if (a.minutes && b.minutes) {
    const r = Math.min(a.minutes, b.minutes) / Math.max(a.minutes, b.minutes);
    add(Math.round(10 * r), 10, `${a.minutes} vs ${b.minutes} min`);
    if (r <= 0.5) flags.push(`session length gap (${a.minutes} vs ${b.minutes} min)`);
  }
  if (a.level !== null && b.level !== null) {
    const gap = Math.abs(a.level - b.level);
    const leaderPair = styleFit(a.style, b.style)[0] === 10 && a.style !== b.style;
    add(gap === 0 ? 15 : gap === 1 ? (leaderPair ? 15 : 10) : leaderPair ? 8 : 0, 15,
      gap === 0 ? 'same level' : `levels ${gap} apart`);
  }
  if (a.track && a.track === b.track) {
    const gap = Math.abs(a.bgRank - b.bgRank);
    const leaderPair = styleFit(a.style, b.style)[0] === 10 && a.style !== b.style;
    add(gap === 0 ? 10 : gap === 1 ? 7 : leaderPair ? 5 : 0, 10,
      gap === 0 ? 'same background level' : gap === 1 ? 'backgrounds one level apart' : `backgrounds ${gap} levels apart`);
    if (gap >= 2 && !leaderPair) flags.push(`background gap (${a.background} / ${b.background})`);
  }
  if (a.pace !== null && b.pace !== null) {
    const gap = Math.abs(a.pace - b.pace);
    add(gap === 0 ? 10 : gap === 1 ? 5 : 0, 10, gap === 0 ? 'same pace' : gap === 2 ? 'opposite paces' : 'nearby paces');
    if (gap === 2) flags.push('opposite paces');
  }
  if (a.style && b.style) { const [s, why] = styleFit(a.style, b.style); add(s, 10, why); }
  if (a.intensity !== null && b.intensity !== null) {
    const gap = Math.abs(a.intensity - b.intensity);
    add(gap === 0 ? 10 : gap === 1 ? 6 : 2, 10, gap === 0 ? 'same intensity' : 'different intensity');
  }

  const pct = max ? Math.round((100 * pts) / max) : 0;
  let tier = flags.length ? 'Weak' : pct >= 75 ? 'Strong' : pct >= 55 ? 'Possible' : 'Weak';
  // Without both frequencies we can't call a fit strong.
  if (tier === 'Strong' && (!a.perWeek || !b.perWeek)) tier = 'Possible';
  // Without both backgrounds we can't confirm men with men, women with
  // women, so never call such a pair strong. The same goes for a
  // day-school pair where either didn't say who they want to learn with.
  const unconfirmedOpen = a.track === 'open' && (!a.learnWith || !b.learnWith);
  if (tier === 'Strong' && (!a.track || !b.track || unconfirmedOpen)) tier = 'Possible';
  // A good fit held back only by subject: worth offering a different subject.
  if (tier === 'Weak' && pct >= 70 && flags.length === 1 && flags[0].startsWith('different subjects')) tier = 'Alt subject';
  for (const p of [a, b]) for (const m of p.missing) ask.push(`${p.name}: ${m}`);
  return { a: a.name, b: b.name, score: pct, tier, flags, reasons, ask: [...new Set(ask)],
    assumed: [a, b].filter(p => p.assumedFreq).map(p => `${p.name}: ${p.perWeek}x a week, guessed from days chosen`) };
}

function matchAll(signups) {
  const people = signups.map(normalize);
  const pairs = [];
  for (let i = 0; i < people.length; i++)
    for (let j = i + 1; j < people.length; j++) pairs.push(score(people[i], people[j]));
  const order = { Strong: 0, Possible: 1, 'Alt subject': 2, Weak: 3 };
  return pairs.sort((x, y) => order[x.tier] - order[y.tier] || y.score - x.score);
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Usage: node tools/match.js <signups.json|csv> [--all]'); process.exit(1); }
  const showAll = process.argv.includes('--all');
  for (const p of matchAll(load(file))) {
    if (p.tier === 'Weak' && !showAll) continue;
    console.log(`${p.tier.padEnd(11)} ${String(p.score).padStart(3)}  ${p.a} + ${p.b}`);
    console.log(`             ${p.reasons.join('; ')}`);
    if (p.flags.length) console.log(`             flags: ${p.flags.join('; ')}`);
    if (p.assumed.length) console.log(`             assumed: ${p.assumed.join('; ')}`);
    if (p.ask.length) console.log(`             ask first: ${p.ask.join('; ')}`);
  }
}

module.exports = { matchAll, normalize, score, parseCSV };
