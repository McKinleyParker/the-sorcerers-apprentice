# anagram drift — v1

Glass bubbles drifting on a near-black starfield. Each bubble carries one anagram result,
spawns at a random spot with a random heading, lives 15–20 s, blinks slowly and fades out.
Trails are particle embers. Click a bubble to pin it (it stops, brightens and stops ageing);
click it again — or click empty space — to release it with 8 s of grace.

## Run

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

Any static host works, including GitHub Pages — all asset paths are relative.

## Files

| file | role |
|---|---|
| `index.html` | markup + HUD |
| `css/style.css` | stage, glass HUD, loader |
| `js/app.js` | physics, bubbles, particles, interaction |
| `data/names.json` | the 10,000-name pool |
| `fonts/` | Philosopher 400/700 (self-hosted, 22 KB each) |
| `tools/build_pool.py` | regenerates the pool from `anagram_results.csv` |

No dependencies — canvas 2D only. The type is **Philosopher** (Google Fonts, OFL),
bundled locally as woff2 so the page never calls fonts.googleapis.com — relevant because
Google Fonts is blocked on mainland connections.

## The pool

10,000 names sampled (seed 42) from 12,876 readable candidates: the 50 curated highlights
plus every exact phrase whose words all score zipf ≥ 4.0 (real English use), 3–4 words
long. To widen or tighten:

```bash
# in tools/build_pool.py: MIN_ZIPF
python tools/build_pool.py
```

## Knobs (top of `js/app.js`)

| knob | default | effect |
|---|---|---|
| `areaPerBubble` | 43200 px² | count = viewport area / this (1440×900 → 30, 1920×1080 → 48) |
| `maxBubbles` / `minBubbles` | 90 / 8 | clamps for very large or tiny windows |
| `maxSpeed` | 60 px/s | readability ceiling |
| `gravity` | 30000 | pairwise pull (capped by `maxAccel`) |
| `maxAccel` | 8 px/s² | cap on summed acceleration — stops clumping |
| `maxTextWidth` | 150 px | wrap point; text gets up to 3 lines |
| `repelRadius` / `repelForce` | 190 / 11 | soft anti-crowding band |
| `particleRate` | 32/s | trail density per bubble |
| `particleLife` | [2.0, 3.8] s | ember lifetime (plus 16% "haze" embers at 3.4–5.4 s) |
| `trailSpread` | 0.40 rad | angular fan behind the bubble |
| `life` | [15, 20] | seconds before unspawn |
| `gap` | 16 px | minimum spacing between pills |

Tunable live from the console: `__drift.CFG.maxSpeed = 18` (new bubbles pick it up).

## How bubbles are shaped

Text is wrapped to the line count that yields the roundest bubble (up to 3 lines) inside a
superellipse (n = 3) rather than a pill. Typical result: aspect ratio ≈ 1.6 instead of ≈ 2.8.
Single long words shrink the font (16 → 10 px) rather than overflow.

## Verifying the physics

```bash
node tools/simcheck.mjs --frames=900          # normal run
node tools/simcheck.mjs --gravity=0           # gravity disabled, for comparison
node tools/simcheck.mjs --w=1920 --h=1080     # count scales with viewport area
```

Reported: mean acceleration per frame, peak, speed quantiles, spawn quadrant spread, whether
any ember was born inside a bubble (must be 0), and layout aspect ratios.

## v1 known limits

- Trails are particles, not a persistent smeared surface (the pygame trick); cheap and
  resize-safe, but the arc is softer than gravityship's.
- No device throttling: 30 bubbles is fine on desktop, unverified on phones.
- `prefers-reduced-motion` halves speed but doesn't stop the blink.
