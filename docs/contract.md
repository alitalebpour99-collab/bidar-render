# The contract between the site and the renderer

Bidar's Reels are planned, written and posted by the site
(<https://bidar.ahura.cloud>). This repository only draws them. The two talk
over HTTP, exactly as Divan's site and `divan-render` do; only the names
changed (`DIVAN_*` became `BIDAR_*`). This file is the whole contract: a site
that follows it can be served by this renderer, and nothing else is assumed.

## Who calls whom

The renderer calls the site. The site never calls the renderer; at most it
starts the GitHub workflow `render.yml` of this repository (a
`workflow_dispatch` with a fine-grained token for this repository only), the
way Divan's site does when something waits.

```
GitHub Actions (render.yml, every 15 min)        bidar.ahura.cloud
  worker.mjs ── GET  /api/social/work?peek=1&can=…   ──▶  {ok, waiting}
             ── GET  /api/social/work?max=1&can=…    ──▶  {ok, jobs:[RenderJob]}   (claims them)
             ── POST /api/social/work?id=7&file=video   (MP4)
             ── POST /api/social/work?id=7&file=cover   (JPEG)
             ── POST /api/social/work?id=7&done=1       {"seconds": 34.2}
          or ── POST /api/social/work?id=7&failed=1     {"error": "…"}
```

## Authentication

Every call carries `Authorization: Bearer <BIDAR_RENDER_SECRET>`.

- The site keeps the secret in its environment (Coolify, app `bidar`) as
  `BIDAR_RENDER_SECRET`, 24 characters or more, and compares it in constant
  time. A missing or short secret on the site refuses every call.
- This repository keeps the same value as the Actions secret
  `BIDAR_RENDER_SECRET`. It is public: the secret is never in a file.
- Wrong or missing secret: `403 {"ok": false, "error": "forbidden"}`.

The renderer does not retry a 4xx answer (it will not change by asking again);
it retries a network error or a 5xx answer twice, after 4 and 8 seconds.

## `GET /api/social/work?peek=1&can=<list>`

A cheap look; claims nothing.

```json
{ "ok": true, "waiting": 2 }
```

`waiting` counts the Reels whose status is `wanted` (or `rendering` but claimed
more than 90 minutes ago) and whose hour is less than 40 hours away, and which
this renderer can draw (see `can`).

## `GET /api/social/work?max=1&can=<list>`

Claims up to `max` jobs (1 to 3, default 3; the worker asks for 1) and returns them.
Claiming sets the row to `rendering` with the time, so a second renderer does
not take it; a claim older than 90 minutes is given out again.

```json
{ "ok": true, "jobs": [RenderJob] }
```

### `can`

The comma-separated list of the optional compositions this bundle holds,
beyond the Reels: `story`, `cards`, `loop`. **This renderer sends `can=story,cards,loop`**
(since 6 November 2026, `loop` since 20 November; `RENDER_CAN` overrides it), and the workflow's cheap
look asks the same: it draws the Story that follows a Reel (`src/Story.tsx`,
1080 × 1920, 9.5 s, a video like a Reel with its bed and no narrator) and the
carousel (`src/Cards.tsx`, one JPEG of 1080 × 1350 per card, handed back as
`slide1` … `slideN`, the first card again as `cover`, then `done` with
`{"pictures": N}`). Both are ported from Divan's renderer and wear the colours
of the series named in `of` (`src/looks.ts`). A site must never hand a Story
or a carousel to a renderer that has not said it can (it keeps the last `can`
it saw).

### RenderJob

```ts
type RenderJob = {
  id: number;            // the post's row id
  format: string;        // the composition: "borders" | "myth" | "word" | "book" | "quote" | "figure" | "quiz" | "flag" | "treaty" | "city" | "truefalse" | "five" | "sweep" | "belief" | "frontier"
  name: string;          // a file-safe name, e.g. "reel-7"
  props: object;         // the composition's props (below), built by the site from its own data
  cover: CoverProps;     // the still tile for the profile grid
  voice?: VoiceLine[] | null; // the narrator; null or absent = a silent Reel (still made); always null for "book"
};

type VoiceLine = {
  cue: string;           // "all" (one take for the whole Reel) or a beat id
  text: string;          // exactly the text sent to ElevenLabs
  b64: string;           // the MP3, base64
  seconds: number;       // its length: the last character's end time
  // Bidar's one addition to Divan's line: ElevenLabs' character alignment,
  // passed through unchanged from POST /v1/text-to-speech/{voice}/with-timestamps.
  // Optional; without it the captions are spread over the line by characters.
  alignment?: {
    characters: string[];
    character_start_times_seconds: number[];
    character_end_times_seconds: number[];
  };
  // Until 1 Jan 2027 (owner, 19 Dec 2026: Google instead of ElevenLabs) the site's
  // narrator is Gemini TTS «Algieba»: `b64` is then a 24 kHz mono WAV (re-encoded to
  // MP3 here), the alignment is built by the site from the take's pauses, and
  // `tempo` gives the range the take may be sped by ([1, 1.12]; default for
  // Shahram [1.12, 1.22]).
  tempo?: [number, number];
};
```

**The recommended voice is one take per Reel** (`cue: "all"`), because
`eleven_v3` changes its tone between separate calls: `text` is the beats'
`say` joined with `"\n"` in order (`props.beats.map(b => b.say).join("\n")`).
The renderer finds every beat's `say` in that text and starts the beat's
picture where its first character is said, so the picture follows the voice.
The captions are burned in from the same alignment, word by word.

The site sends the take as ElevenLabs returns it. The renderer shortens its
pauses and, by at most 15 % of tempo (pitch kept), brings it toward its
series' length (`VOICE_TARGET` in `voice.mjs`: borders 36 s, myth 32 s, word
36 s of voice), and moves the alignment with it; Shahram's raw takes of
about 500 characters run 45 s.

Lines with a beat id as cue are also accepted (one call per beat, as Divan
makes them): each beat then lasts as long as its line.

Voice settings Bidar uses for the narrated book and these Reels: model
`eleven_v3`, voice **Shahram** `rNb3hdSf0n4ROIbYC8Bl`, `language_code: "fa"`,
`output_format=mp3_44100_128`. Diacritics (ـَ ـِ ـُ) may be put into `say` where
the voice misreads a name (سِند, اَکَدی, بابِل …); the captions drop them.
`scripts/narrate.mjs` in this repository is the reference call.

### A book Reel: the book's own recording, cut here

A job of `format: "book"` («از کتاب») is a passage of about forty seconds of
the site's narrated book «روایتِ ایران». It has **no narrator** (`voice: null`):
its sound is the book's own recording of the section, which the site already
serves publicly, and the renderer cuts it (the site's server has no ffmpeg).

- `props.audioUrl` names the recording:
  `https://bidar.ahura.cloud/book/audio/fa/<chapter>-<section>.mp3` (44.1 kHz
  mono, 64 kbit/s). Only an `https` file under `/book/audio/` of the site (or
  of `BIDAR_URL`'s host) is fetched.
- `props.from` and `props.to` are the cut, in seconds of that file. `to` may
  pass the file's end (a passage that ends its section): the file's end is
  then the cut. The site has already put both in pauses (a paragraph's start,
  a sentence's end).
- `voice.mjs` `bookVoice` fetches the file, cuts it with ffmpeg (`-ss from -t
  to−from`, a 30 ms fade in and a 180 ms fade out, nothing else: **no change
  of pace and no pause taken out**, unlike a narrator's take) and writes it as
  the Reel's one voice line, cue `read`.
- **The captions follow the recorded words**: `props.words` holds every word
  of the passage as the book writes it with its start in seconds after `from`
  (from the site's `public/book/audio/fa/words.json`, the book reader's own
  timing). `bookVoice` turns them into an alignment of ElevenLabs' shape
  (every letter of a word from its start to the next word's start), so
  `src/timeline.ts` times the karaoke as it times a narrator.
- **v2 is the book's look** since the owner's yes of 2026-10-31 (the site
  sends `v2: true`; only `v2: false` draws the old one): the beats are
  `start` (silent, 1.4 s: the title page is read with the first words),
  `read` (the passage's words joined by spaces) and `end` (the close, silent,
  1.2 s), set by `src/adapt.ts` whatever the site sends; pages of about 24
  words in larger type, set right; a chime on the last card; the last frames
  go back to the title page, so the Reel loops.
- Its bed is room tone only (`music.mjs` MOODS.book, «room»), far under the
  reading: the title page and the last card are never dead silence. No music;
  a soft paper sound at each turn of the leaf.

### «درست یا غلط؟», «پنج‌تایی», «تاریخِ ایران در یک دقیقه» (2026-10-31)

Jobs of `format: "truefalse"`, `"five"` and `"sweep"` (bidar
`lib/social/round.ts`, props in its `lib/social/props.ts`) are narrated in
one take and drawn in the site's own shape (`src/TrueFalse.tsx`, `Five.tsx`,
`Sweep.tsx`). Their hook is a line (a site's `{text, figure}` is read as its
text). Every one has a bed of the «data-steady» voice (`music.mjs`), so its
silent holds are never mute and the check for holes (`finish.mjs`) holds.

- truefalse: `rounds[]` of `{n, text, verdict: "right" | "wrong" | "contested",
  label, proof, tier, topic}` and `score {q, a, next}`. Beats: `start` (the
  hook and `sub`), per sentence `s1` («جملهٔ یک: …»), `c1` (silent, 3 s: a hold
  to guess), `v1` (the label, then the proof, a dash said as a comma), …,
  `end` (the score's question). «contested» is stamped «بحث‌برانگیز» in amber.
- five: `items[]` of `{n: "۵"…"۱", icon, name, line, figure, tier}`, `close {q,
  a}`. `icon` is a drawing of the thing (yakhchal, squinch, road, windmill,
  qanat) or `star`, the girih star for people (no face); an empty `tier` draws
  no chip. Beats: `start`, `n5` … `n1` («پنج: <name>. <line>.», the last «و
  یک: …»), `end`.
- sweep: `periods[]` of `{id, name, years, start, tick, color, capitals}`,
  `close {q, a}`, `until` (where the line of time ends: 1979, or 651 for the
  periods before Islam). Beats: `start` («<hook>، <sub>.»), `p1` … («<name>،
  از <tick>.»), `end`.

### «باور یا سند؟», «مرز ایران، دوره به دوره» (2026-11-15)

The owner's two stars of 2026-11-15 (bidar `lib/social/doc.ts`, props
`BeliefProps` and `FrontierProps` in its `lib/social/props.ts`), narrated in
one take and drawn only in the set style (`src/set/doc.ts`; `BIDAR_STYLE=classic`
does not apply to them). The plan reads the site's shape as it comes.

- belief: `kicker` («باور یا سند؟», the hook), `episode` (its number in the
  series), `topic`, `claim` (word for word), `intro`, `model` and `emblem`
  (the object, `src/set/models.tsx`), `proofs[]` of `{text, src}` (one or two
  phrases of the record, each with its sources whole), `verdict {tier, stamp,
  label}` (FACT قطعی, CONTESTED مورد اختلاف, ALLEGATION محتمل), `cta {q, a}`.
  Beats: `start` («همه می‌گویند …»), `ask` («سند چه می‌گوید؟»), `q` (a hold:
  the whip down the hall), `p1`, `p2`, `verdict` («داوریِ بیدار: <stamp>»),
  `end` (the call to comment).
- frontier: `kicker`, `hook {text}` («ایران ۲۵۰۰ سال پیش تا کجا بود؟»),
  `episode`, `focus`, `frames[]` of `{id, name, years, when?, line?,
  peakLabel?, model, emblem?, geometry, peak?, capital?: [lon, lat], stamp,
  source, focus?}` (six, in the order of time), `today {label, geometry: null
  (the renderer's Natural Earth line), stamp, source}`, `cta {q, a}`. Beats:
  `start`, each period's id («<name>.») and a hold `<id>-h` after it, the
  focus `<id>` («<name>. <when>.») and `<id>-x` (its reach), `today`, `end`.

Both write each source whole on two lines of 40 px across the text column
while what it backs is on screen, and the gate fails a Reel without the
data's stamp (`stamp`), the call to comment (`cta`) or a source whole on two
lines (`source-lines`).

### «یک دوره، یک نشان», the seamless loop (2026-11-20)

A job of `format: "loop"` (bidar `lib/social/loop.ts`, props `LoopProps`) is
handed out only to a renderer that says `can=…,loop`. It has no narrator
(`voice: null`, never «made silent»): music only. Props: `kicker`, `hook
{text, figure}`, `period`, `name`, `years`, `capitals[]` (three at most),
`model`, `emblem?`, `seconds` (8 to 15), `source`, `foot`; its beats
(`start`, `turn`, `end`) are not used for timing. Drawn only in the set
(`src/set/loop.ts`): the film is one cycle of `seconds` (rounded to a
multiple of 6 frames); the period's object turns a whole number of turns in
its case, the camera goes round it and glides home in the last 19 frames, the
label and the source are on screen the whole time, the badge comes and goes
inside the second half, the dust and the glass's shine run on the cycle
(`plan.cycle`). The bed (`music.mjs` `loop`) is one cycle long, its bars
moved half a bar so the wrap is inside a held chord, and folded onto itself;
`finish.mjs` cuts the sound to the picture's length to the sample. The gate
adds `seam-video` (SSIM of the first and the last frame, 0.97 or more) and
`seam-audio` (the last and the first 50 ms within 3 dB; the step from the
last sample to the first no more than a tenth of the peak there or twice the
largest neighbouring step there; the sound as long as the picture within
50 ms). A loop that fails is a final failure, as every gate failure.

### «سخنِ ماندگار», «چهره‌ها», «حدس بزن»: the site's shape, and holds

Jobs of `format: "quote"`, `"figure"` and `"quiz"` are narrated like the
first three (one take, `cue: "all"`) and drawn in the site's own shape (bidar
`lib/social/props.ts`; `src/props.ts` QuoteProps, FigureProps, QuizProps). Their
beats are the site's (`src/adapt.ts` derives the same ones when a sample has
none):

- quote: `start` (the name and the epithet), `l1…` (each line of the saying: a
  verse's half or a sentence), `rest` (silent, 1.6 s), `seal` (the name and the
  years), `end` (silent);
- figure: `start`, `life` (silent, 2.6 s: the ruler lights the years up),
  `def`, `f1…` (the facts), `q1…` (a saying, when there is one), `end`;
- quiz: `start` (the question), `o1`–`o3` («یک: …»), `count` (silent, 5 s),
  `answer` («پاسخ: …»), `why`, `end` («تو درست زدی؟ در کامنت بنویس»).

**A hold**: a beat whose `say` is empty, with `min`, between two beats that are
said. In the narrator's one take it is an empty line; `src/timeline.ts` cuts
the take in the pause before the next said beat and plays the rest `min`
seconds later (the voice in pieces: `tl.voice[{file, from, trim, frames}]`). A
silent Reel times it like any silent beat.

A quiz of `kind: "flag"` carries `flag.svg`, the site's own drawing
(`https://bidar.ahura.cloud/flags/<name>.svg`); only such an address is drawn.
The render fetches it like a font: without it the render fails and is tried
again.

## `POST /api/social/work?id=<id>&file=video`

Body: the MP4 (`content-type: video/mp4`), at most 60 MB. The site checks
`ftyp` at byte 4. `{"ok": true}`, or `409 {"ok": false, "error": "…"}` when the
post is not `rendering` or the file is wrong.

## `POST /api/social/work?id=<id>&file=cover`

Body: the JPEG tile (`content-type: image/jpeg`), at most 6 MB, starting `FF D8`.

## `POST /api/social/work?id=<id>&done=1`

Body: `{"seconds": 34.2}`, the video's length. The site checks that the video
and the cover are both in, sets the post `ready`, and shows it to the owner.

Since 11 Dec 2026 the worker also burns the job's `designedCover` (the site's
SVG, bidar `lib/social/cover.ts`) over the first `holdMs` of the Reel (15
frames for 500 ms; `burn.mjs`, composition `designed-cover`), uploads the same
picture as `cover`, and adds `"coverAtMs": <atMs>` (250) to this body. Buffer's
`thumbnailOffset` then takes Instagram's cover from that frame instead of the
1.8 s fallback. A seamless loop, or a job without a usable design, is not burned
and sends no `coverAtMs`.

## `POST /api/social/work?id=<id>&failed=1`

Body: `{"error": "<first line of the error, at most 240 characters>"}`. The
site counts the try; after three it marks the post `failed` and tells the owner.
The renderer prints nothing of a Reel's content in its log.

`"final": true` is added when the error would come back the same however often
the Reel is made again: a check of the finished file failed (`finish.mjs`
FinalCheck, for now a hole in the sound: a mute stretch of 4 s or more after the
first 1.5 s that does not run to the end). Its `error` is then plain Persian for
the owner, with no content in it («صدای ویدیو از ثانیهٔ ۱۳ تا ۴۰ قطع است، پس
این ویدیو فرستاده نشد.»). A site that reads `final` marks the post `failed` at
once and tells the owner; one that does not counts it as a try like any other.
A failure ends the worker's pass, so a Reel is never made twice in one pass.

Since the set style (README «The set style»), a set Reel («حدس بزن»,
«درست یا غلط؟», «پنج‌تایی») that fails the gate (`gate.mjs`) is also a final
failure, its `error` the failed checks in plain Persian, with no content:
«این ویدیو از بازبینیِ پیش از ارسال رد شد: جملهٔ قلابِ اول ۸ واژه است (حداکثر ۷)؛ …».

Since 2026-12-11 («check before you make») the checks the gate judges on the
plan alone run **before the render** (`gate.mjs` `preflight`, between the
composition and `renderMedia`): a plan that fails is refused for good without a
frame drawn, with the same Persian verdict. A final failure also carries
`"ver"` (the renderer's commit, when known) and `"stage"` (`"plan"` when the
pre-flight refused it), so the site can park the episode until its input or the
renderer changes. A near-miss of the loudness alone (within 2.5 LU) is levelled
once more on the finished file and judged again; no rule is loosened.

### What the set style reads beyond the props above

- `cover.big`: three or four big words for the tile (the gate's `cover`
  check counts them; without `big` it counts `title`).
- `rounds[].src` («درست یا غلط؟») and `items[].src` («پنج‌تایی»): each
  claim's own source, drawn on its slab. Without them the close shows the whole
  source line, which must fit two lines at 29 px or the gate's `source` and
  `text-size` checks fail.
- `count` (the quiz) and the silent holds are capped at 3 s (the quiz) and
  2 s (a true-or-false pause); the site sends 3 and 2 since bidar's set-style PR.
- Hooks (the quiz's `question`, the others' `hook`) of seven words or fewer.

## `GET /api/social/busy` (public, no secret)

`{"ok": true, "busy": false}`: whether a render was claimed in the last 90
minutes. For anyone about to deploy onto the shared server. The renderer does
not call it.

## The props

Types are in `src/props.ts`; one example of each is in `samples/`. Every text a
Reel shows comes from the props: nothing is written in the compositions.

```ts
type Beat = { id: string; say: string; min?: number /* seconds, when silent */ };

type Base = {
  format: "borders" | "myth" | "word";
  series: string;      // the series' name, shown small under the mark
  episode: number;
  hook: string;        // the line on screen from the very first frame
  beats: Beat[];       // the narration in order; the first is the hook, the last the close
  source: string;      // the source line, on screen in the last seconds
  sources?: string[];  // the full references (for the caption; not drawn)
  close?: string;      // the last card's line (borders, myth; the word has `cta`)
};

// «مرزهای ایران، دوره به دوره»
type BordersProps = Base & {
  format: "borders";
  stamp: string;                    // «گسترهٔ تقریبی»
  stops: {
    at: string;                     // the beat that shows it
    era: string;                    // a key of src/data/iran-eras.json, or "today"
    name: string;                   // «هخامنشیان»
    years: string;                  // «۵۵۰ تا ۳۳۰ پیش از میلاد»
    line?: string;                  // a short line under the name
    tick: string;                   // its mark on the line of time, «۵۵۰ پ.م»
    capital?: { name: string; lonlat: [number, number] }; // marked on the map
  }[];
};

// «باور یا سند؟»
type MythProps = Base & {
  format: "myth";
  subject: string;                  // «منشورِ کوروش»
  claim: string;                    // the popular claim, drawn in quotes
  evidence: { at: string; n: string; title: string; text: string; chip?: string }[]; // three
  verdict: { at: string; level: "FACT" | "CONTESTED" | "ALLEGATION"; label: string; line: string };
};

// «سفر یک واژه»
type WordProps = Base & {
  format: "word";
  word: string;                     // «پردیس»
  hookWord?: string;                // shown big from the first frame, "paradise"
  hookAt?: [number, number];        // where the camera starts (lon, lat)
  stops: {
    at: string;
    lang: string;                   // «اوستایی»
    form: string;                   // the word in its own script
    script: "avestan" | "greek" | "latin" | "persian";
    roman?: string;                 // transliteration, e.g. "pairi-daēza"
    gloss: string;                  // what it meant there
    when: string;                   // «سدهٔ چهارم پیش از میلاد»
    place: string;                  // «آتن»
    lonlat: [number, number];
  }[];
  cta: string;                      // «برای کسی بفرست که …»
};

// «از کتاب»: a passage of the narrated book (no narrator; see above)
type BookProps = {
  format: "book";
  series: string;
  hook: { text: string; figure: string }; // the chapter's teaser, the section's heading, or a phrase of the passage in «»; «فصلِ سوم»
  source: string;                   // «منبع: از کتابِ روایتِ ایران، فصلِ سوم («…»)»
  foot: string;
  book: string;                     // «روایتِ ایران»
  chapter: { slug: string; num: string; name: string; title: string; heading: string | null };
  audioUrl: string;                 // the section's recording on the site
  from: number;                     // the cut, seconds of that file
  to: number;
  words: { w: string; t: number; p?: 1 }[]; // the passage, timed from `from`; p on a new paragraph's first word
  close: { line: string; url: string };     // «ادامه‌اش در کتاب», «bidar.ahura.cloud/book»
  beats: Beat[];                    // start, read, end
};

// The three formats drawn from the site's pictures and atlas keep the site's own
// shape (bidar lib/social/props.ts); every one carries the narrator's beats.
type SiteBase = { series: string; hook: { text: string; figure: string | null }; source: string; foot: string; beats: Beat[] };

// «پرچم‌های ایران»: built layer by layer from the site's own picture
type FlagProps = SiteBase & {
  format: "flag";
  title: string;                    // «پرچم‌های ایران»
  flag: {
    id: string; name: string; years: string;
    file: string;                   // «/flags/flag_04_safavid.svg»: its layers are in src/data/flags.json by its name
    colors: { hex: string; label: string }[];
    symbols: string;                // the emblem, in the site's words
    meaning: string[];              // 1–3 sentences, none about today
    tier: "FACT" | "CONTESTED" | "ALLEGATION"; tierLabel: string;
    approx: { stamp: string; basisLabel: string; basis: string | null } | null; // «بازسازیِ تقریبی», «منبعِ تاریخی:»
    tricolor: string | null;        // «سه‌رنگِ پیوند»
  };
  sheet: string;                    // «۴ از ۹»
  // beats: start, field, colors, emblem, m1–m3, stamp, end (silent: the flag waves)
};

// «آنچه از دست رفت»: a treaty as a document, then its places on a light map
type TreatyProps = SiteBase & {
  format: "treaty";
  title: string;                    // «آنچه از دست رفت»
  treaty: { id: string; name: string; year: string; toLabel: string; to: string; sealed: boolean; body: string[]; tier: string; tierLabel: string; note: string[] | null };
  places: { id: string; name: string; today: string; lat: number; lon: number }[];
  todayLabel: string;               // «امروز»
  reference: string;                // «مرزِ ایرانِ امروز»: the gold dashed line
  // beats: start, doc, b1–b4, today, n1–n2 or verdict, end
};

// «شهرها در گذرِ دوره‌ها»: a city on a brass astrolabe
type CityProps = SiteBase & {
  format: "city";
  city: { id: string; name: string; note: string; outside: string | null }; // «امروز بیرونِ مرزِ سیاسیِ ایران»
  periods: { id: string; name: string; years: string; held: boolean; capital: boolean }[]; // the 14 before 1979
  label: string;                    // «حاضر در دوره‌ها»
  count: string;                    // «۸ از ۱۴ دوره»
  capitalLabel: string;             // «پایتخت»
  // beats: start, one per held period (its id), note, end
};

// `episode` (2026-10-31): «قسمتِ ۳», the book's «قسمتِ ۳ از ۲۰», drawn centred above the middle square, inside the grid's 3:4
type CoverProps = { format: string; series: string; title: string; mark?: string; kicker?: string; episode?: string };
```

The flags' pictures are the renderer's copy of the site's `public/flags/` (see
below): a job whose `flag.file` is not in this bundle fails with that reason.
The treaty's map is drawn from `src/data/countries-110m.json` alone (the
countries of the region, projected once per Reel): the site sends no geometry
for it.

The confidence wording and colours of `MythProps.verdict` are Bidar's own
(`CONFIDENCE_META` in `lib/knowledge/types.ts`): FACT «واقعیت مستند» #3FBF7F,
CONTESTED «مورد مناقشه» #E8B54A, ALLEGATION «ادعای اثبات‌نشده» #E2685B.

The map data are copies of the site's `public/data/iran-eras.json` and
`public/data/countries-110m.json` (`src/data/`), and the flags of
`public/flags/flag_*.svg` split into their layers (`src/data/flags.json`, no
copy of today's flag); after they change on the site, copy them again
(`node sync-data.mjs <path to bidar>`).

## What the site's side has to hold

Mirrors Divan's (`app/api/social/work/route.ts`, `lib/social/run.ts`,
`lib/social/store.ts`): a posts table with `status`
(`wanted → rendering → ready → publishing → published`, or `failed`,
`skipped`, `uncertain`), `render_started_at`, `tries`, `props`, `cover`,
`media_key`; a media table keyed by `(key, kind)` with `kind` in
`video | cover`; and the narrator made at claim time and kept per post, so a
render tried again pays ElevenLabs nothing.
