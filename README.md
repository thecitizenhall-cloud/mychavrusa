# mychavrusa

thechavrusaplatform.com: a static intake form that posts sign-ups to Formspree.

## Matching sign-ups

`tools/match.js` scores every pair of sign-ups and flags weak fits.

1. Export submissions from Formspree as CSV (or save them as a JSON array).
2. Keep that file outside this repository, since the repository is public.
3. Run `node tools/match.js path/to/signups.csv` (add `--all` to also list weak pairs).

Each pair gets a tier with reasons:

- **Strong:** 75+ out of 100, no flags, and both said how often they want to learn.
- **Possible:** 55 to 74, or strong but missing a frequency.
- **Alt subject:** a good fit held back only by different subjects; worth asking if either would switch.
- **Weak:** any hard conflict, such as no shared days, a 2x frequency gap, opposite paces, someone who can't keep the daily Daf Yomi pace, or a session length gap of 2x or more.

The score weighs schedule overlap (30), how often each wants to learn (15), level (15), session length (10), pace (10), style (10) and intensity (10). Older sign-ups that predate the newer questions are scored on what they answered, and the gaps are listed as questions to ask before pairing.
