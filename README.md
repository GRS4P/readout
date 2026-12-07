# Readout

**Live demo: https://grs4p.github.io/readout/** (invented sample data, runs entirely in your browser)

A personal dashboard for the Oura Ring. It reads your own data through the Oura API and shows everything the API shares: every score, every contributor behind it, the night in detail, the day so far, and the trends. Each screen opens on one measuring instrument: a colour field, a dot-matrix readout, and a scale drawn from your own last 30 nights.

It runs on your own computer. Your Oura token never leaves it.

<p>
  <img src="docs/demo.gif" width="300" alt="Screen recording: scrubbing the 30-night scale changes the readiness score and colour, then a tour of the five screens and three palettes">
</p>

<p>
  <img src="docs/screenshots/today.png" width="19%" alt="Today screen: readiness 71, rest mode on">
  <img src="docs/screenshots/readiness.png" width="19%" alt="Readiness screen with contributors">
  <img src="docs/screenshots/sleep.png" width="19%" alt="Sleep screen with hypnogram">
  <img src="docs/screenshots/activity.png" width="19%" alt="Activity screen with the daily movement chart">
  <img src="docs/screenshots/health.png" width="19%" alt="Health screen with blood oxygen and resilience">
</p>

The recording, the screenshots and the demo use the built-in sample: an invented wearer, labelled as sample data on every screen.

## What it does

- **Today.** Readiness and sleep scores, a one-line verdict for the day, rest mode, a symptom radar, last night's sleep, the activity goal, heart rate through the day, stress and resilience.
- **Readiness.** All nine contributors with Oura's band and the raw reading behind each. HRV, resting heart rate, skin temperature and its trend, overnight heart rate and HRV curves.
- **Sleep.** Hypnogram, all seven contributors, every stage, timing, latency, efficiency, movement, blood oxygen, naps and whether they count, bedtime advice, sleep balance, regularity and a sleep debt estimate.
- **Activity.** The day's movement in five-minute steps, all six contributors, burn, walking equivalent, inactive time, training load, workouts and heart rate zones.
- **Health.** Resilience, daytime stress, breathing, cardiovascular age, rest mode history, tags, sessions, ring and battery.

Details that matter:

- **The scale is a control.** Hover over the ruler under the big number, or drag along it on a phone, and the readout, comparison and colour change to that night. Arrow keys step a night at a time.
- **Verdicts, not titles.** Each screen opens with a sentence computed from the data, such as "Lights out came late", with the cause traced from the readiness score down to the raw value behind it.
- **Your own baseline.** "Usual" always means your own median over the last 30 readings, never a population average.
- **Three card palettes.** Night (default), Graphite and Field, switched at the bottom of the Health screen.
- **Honest gaps.** Things Oura keeps out of its API are listed in the app with the reason, and estimates are labelled as estimates.

<p>
  <img src="docs/screenshots/palette-graphite.png" width="19%" alt="Sleep screen in the Graphite palette">
  <img src="docs/screenshots/palette-field.png" width="19%" alt="Readiness screen in the Field palette">
</p>

## Tech stack

- **Server:** Node, standard library only. One file, [server.mjs](server.mjs), plus [lib/](lib). No dependencies, no build step.
- **Client:** plain HTML, CSS and JavaScript modules in [public/](public). Every chart is hand-drawn SVG. No framework.
- **Mac app:** a small Swift shell ([mac/main.swift](mac/main.swift), AppKit and WebKit) that starts the server and shows it in a native window.
- **Tests:** Node's built-in test runner, 21 tests over the code that turns Oura data into what the screens show and the server's own guards.
- **Demo:** the same summary code running in the browser on sample data, built and deployed to GitHub Pages by a GitHub Actions workflow.

The server pulls from Oura and computes one summary. The client only draws it. That split keeps the token on the server and makes the whole interpretation layer testable without a browser.

## Setup

You need [Node](https://nodejs.org) 18 or newer. Reading settings from a `.env` file needs Node 20.12 or newer.

```bash
git clone https://github.com/GRS4P/readout.git
```

```bash
cd readout
```

```bash
node server.mjs
```

Open http://localhost:8765. With no Oura credentials it runs on the sample data and says so on every screen. On a desktop browser the app sits in a phone frame; on a phone it fills the screen.

### Connect your ring

Oura retired personal access tokens in December 2025. The only way in now is OAuth, which takes about two minutes to set up:

1. Sign in at https://cloud.ouraring.com/oauth/applications and create a new application.
2. Add `http://localhost:8765/callback` as a redirect URI.
3. Copy the example settings file and paste in the application's client ID and client secret:

   ```bash
   cp .env.example .env
   ```

4. Start the server and open http://localhost:8765/auth/start. Approve the scopes on Oura's page.

Oura sends you back to the app, now showing your own ring. The token pair is stored in `oura/tokens.json`, readable only by you, and is refreshed automatically. Both `.env` and `oura/` are ignored by git.

Other ways to supply credentials:

- Set `OURA_ACCESS_TOKEN` to an OAuth access token you already hold. The app will use it and never refresh it.
- Put an existing `tokens.json` in `oura/`. The app reads `access_token` from it and will not spend a refresh token it did not obtain itself, because Oura's refresh tokens are single-use.
- Set `OURA_DIR` to keep credentials in another folder.

### Mac app

```bash
mac/build.sh --install
```

Builds `dist/Readout.app` and copies it to Applications. It needs the Xcode Command Line Tools for `swiftc`, not full Xcode, and Node at run time.

The app starts its own copy of the server on 127.0.0.1, port 8766, and stops it when the window closes, including after a force quit. Cmd R reads the ring again. It reads credentials from `~/Library/Application Support/Readout/oura/` and logs to `~/Library/Logs/Readout/server.log`. Nothing secret is inside the bundle. It is signed for the Mac that built it and is not notarised.

To connect your ring from the Mac app:

1. Add `http://localhost:8766/callback` as a second redirect URI on your Oura application.
2. Save the client ID and client secret as two plain files named `client_id` and `client_secret` in `~/Library/Application Support/Readout/oura/`.
3. Open Readout, choose the sample data notice, then Connect Oura. The sign-in opens in your browser. When it says it is connected, go back to Readout and press Cmd R.

If port 8766 is taken the app moves to the next free port, and sign-in will not match the redirect URI until 8766 is free again.

### On a phone

```bash
HOST=0.0.0.0 node server.mjs
```

Open `http://<your-computer-name>.local:8765` on the same network and add it to the home screen. Binding to 0.0.0.0 exposes your summary to that network, so use one you trust.

### Tests and demo build

```bash
node --test
```

```bash
node scripts/build-demo.mjs
```

The second command writes the static demo to `dist/demo`.

## How it reads the data

One batched pull per load, cached for five minutes, 90 days back, across 20 Oura feeds: daily readiness, sleep, activity, SpO2, stress, resilience, cardiovascular age, VO2 max, sleep time, sleep sessions with overnight heart rate, HRV and movement, workouts, heart rate samples, tags, sessions, rest mode, ring configuration and battery.

Rules worth knowing:

- "Usual" is your own median over up to 30 earlier readings. Under three readings the app says it is still learning. A night read back on the scale is compared with the readings before that night.
- The main night is the longest `long_sleep`. Short sleeps count toward the total only at 15 minutes and 50% efficiency or better.
- The readiness cause is the lowest contributor under 80. If that is last night's sleep, it is traced on to the lowest sleep contributor and its raw value.
- Today's activity is partial and labelled "so far".
- The Today verdict follows the readiness band, but rest mode and the radar outrank it: rest mode reads "Rest today", major signs read "Rest and recover", and minor signs cap a good score at "Train easy today".
- Metrics Oura returns as null are listed once with the reason, not shown as empty tiles.

Three things are estimated here, because the API shares the inputs but not Oura's result. Each is labelled as an estimate in the app.

- **Symptom radar.** Skin temperature, resting heart rate, HRV and breathing rate are each compared with your last 30 nights. A reading one robust deviation to the strained side scores 1, two or more scores 2. A total of 2 or 3 reads "Minor signs", 4 or more "Major signs". Oura's own model uses more inputs, so its level can differ. It is not a diagnosis.
- **Sleep debt.** Your last 14 nights against a sleep need taken as your median night, recent nights weighted more.
- **Heart rate zones.** The samples recorded during a workout against an estimated maximum of 220 minus age.

Not possible, because Oura keeps them out of its API: its own symptom radar result, the daytime stress timeline, cumulative stress, chronotype, the newer readiness scores, My Health ratings, live heart rate, Advisor, meals, glucose, reports, and cycle insights. The API is read only, so rest mode and tags cannot be changed from here.

## Design

Concept: the reading. A ring gives you numbers. An instrument gives you a reading, which is a number placed on a scale you trust. Every screen is one instrument with three parts. The field shows state before you read anything: green, amber, orange or red by score band, blue-violet for neutral body signals. The readout is a dot-matrix numeral. The scale is a ruler of your last 30 nights, one tick per night, with a needle on the night being read.

The school is Ulm functionalism, the Braun instrument faces of Rams and Lubs: marks exist only where they measure something.

Three directions were drawn from the concept with the same data. With the server running they are at `/design/directions.html`.

- **A. Thermal plate.** Colour field, dot-matrix readout, straight ruler. Chosen.
- **B. Chart recorder.** Paper ground and a strip-chart trace. Best hierarchy, but state has to be read rather than seen. Its rule was kept: every mark in a card is a data point.
- **C. Dial.** Dark radial gauge. Rejected as the default wearable image and a poor use of phone width.

The chosen direction was then criticised twice and changed each time.

Against generic interface habits:

- One gradient per screen, and its hue is data. Below it, colour appears only on data marks: green on target, coral off target.
- No identical tiles. Each card's glyph is a different drawing of that metric's real data: hypnogram, 14-night scatter, overnight curve, target range.
- Four levels of type only: readout, verdict, value, caption.

Against classical principles, checked at 393 x 852:

- **Alignment.** Captions are capped at 22 characters so values share a baseline across a row. A test enforces it.
- **Contrast.** White type on the first amber field was too faint, so the fields were deepened and caption grey darkened.
- **Proximity.** Sleep stage names sit on their own levels beside the hypnogram instead of in a legend.
- **Balance.** A half-width card left alone on a row takes the full row.

The first cards were white and navy with an orange mark. Three replacements were built and compared side by side (`/design/sheet.html`), and Night was chosen as the default: the colour field becomes the only bright surface on the screen, so it carries the hierarchy.

## Privacy

- The Oura token is read by the server only. The browser receives the computed summary and nothing else.
- The server binds to 127.0.0.1 unless you set `HOST`, and answers only to `localhost` or an IP address, so another site cannot read it through your browser. With `HOST` set it also answers to this computer's own name.
- Nothing is sent anywhere except Oura's API.
- The sample data is invented. The demo makes no network requests beyond loading its own files.

## Licence

[MIT](LICENSE).

Readout is a personal project. It is not affiliated with or endorsed by Oura. "Oura" is a trademark of Oura Health Oy.
