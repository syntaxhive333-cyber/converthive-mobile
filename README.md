# ConvertHive Mobile (Android + iOS)

Universal document & file converter by **Syntax Hive** — React Native + Expo (JavaScript).
Web version: https://converthive-web.vercel.app/

**Offline-first:** every Offline tool runs 100% on the phone. No internet, no upload,
files never leave the device. **OTA updates:** new JS/asset versions install inside the
app via EAS Update — Settings → App updates (OTA) → Check for updates.

## Run on Android

```bash
npm install
npx expo start          # scan the QR code with Expo Go (quick preview)
```

Note: OTA updates and some native behaviour only activate in a real build
(development/preview/production), not in Expo Go. The app explains this in Settings.

Development build (full native features + OTA):

```bash
npx eas-cli@latest login
npx eas-cli@latest init            # one-time: creates the EAS project (see OTA below)
npx eas-cli@latest build --profile development --platform android
```

## Build APK / AAB with EAS

```bash
# Installable APK for testing/sharing (preview channel):
npx eas-cli@latest build --profile preview --platform android

# Play Store bundle (production channel):
npx eas-cli@latest build --profile production --platform android
```

Profiles and channels are defined in `eas.json` (development / preview / production).

## OTA updates (EAS Update)

One-time setup:

```bash
npx eas-cli@latest login
npx eas-cli@latest init
```

`eas init` writes the real `extra.eas.projectId` and `updates.url` into `app.json`,
replacing the `REPLACE_WITH_EAS_PROJECT_ID` placeholders. Then build once
(preview or production profile above) and install that build on phones.

Publish an update to everyone on the production channel:

```bash
npx eas-cli@latest update --channel production --message "What changed"
```

What users see:

- The app checks automatically on launch (`checkAutomatically: ON_LOAD`) and shows
  an "Update available" banner.
- Or manually: **Settings → App updates (OTA) → Check for updates → Download update →
  Restart to install update.**
- Current app version, runtime version, channel and update ID are shown in Settings.

Rules: OTA covers JavaScript, styles and assets. Native changes (new native modules,
permissions, SDK upgrades, app version/runtime change) need a new store build.
`runtimeVersion` uses the `appVersion` policy, so bumping `version` in `app.json`
starts a new OTA lane — only compatible builds receive each update.

## How offline works

- Conversion engine (`lib/engine.js`, `lib/pure.js`, `lib/docx.js`, `lib/pdf.js`)
  contains **no network calls**. Images use `expo-image-manipulator`, PDFs use
  `pdf-lib`, DOCX is unzipped/parsed with `jszip`, spreadsheets use SheetJS (`xlsx`).
- The Online/Offline badge (expo-network) is informational only — it never blocks
  an offline conversion.
- Results save to the app documents folder (`ConvertHive/`) and are listed in
  History (AsyncStorage), shareable any time via the system share sheet.
- Batch queue: pick multiple files, choose output per file, Convert all,
  share everything as one ZIP. Multiple PDFs can also be merged in one tap.

### Works fully offline

- Images: JPG/PNG/WebP conversion, compress (quality), resize, rotate, image → PDF
- Documents: DOCX → PDF/TXT/HTML, TXT/MD/HTML → PDF, MD → HTML/TXT, HTML → TXT/MD
- PDF tools: merge, split to per-page ZIP, rotate, extract page range, PDF info
- Excel & data: XLSX/XLS → CSV/JSON/TXT, CSV → JSON/XLSX/HTML/PDF,
  JSON → CSV/XML/TXT, XML → JSON/TXT

### Online Pro engine (honestly labelled in-app)

Exact-layout Office rendering (PPTX/DOC/ODT/XLSX → PDF, PDF → DOCX), PDF compress,
PDF → JPG/PNG rendering, HEIC/SVG, background removal, OCR/AI, audio/video.
These call `https://converthive-web.vercel.app/api/convert`, which currently returns
a clear "coming in the backend phase" message (501) — the app shows that message
and never fakes a conversion. Offline, they show "needs internet + Pro engine".

## Formatting fidelity

- DOCX → PDF/HTML preserves heading levels, bold/italic runs, bullet lists and
  table rows (first row bold), with measured text wrapping and pagination.
- Markdown/HTML → PDF preserves headings, lists and emphasis structure.
- This is *content-faithful*, not pixel-identical Office layout: exact fonts,
  page layout, images inside DOCX, and complex tables need the online Pro
  server engine (LibreOffice worker). The UI labels that clearly.
- PDF merge/split/rotate/extract copy original pages untouched — zero quality loss.
- Image conversion keeps full resolution unless you choose resize/quality.

## Tests & verification

```bash
node tests/convert.test.js     # CSV/JSON, MD/HTML, XML, DOCX parsing, PDF tools
npx expo-doctor                # dependency/config health
npx expo export --platform android   # production JS bundle check
```

## iOS next steps

Same codebase. After the Android build is verified:

```bash
npx eas-cli@latest build --profile preview --platform ios     # needs Apple Developer account
npx eas-cli@latest build --profile production --platform ios
npx eas-cli@latest submit --platform ios
```

Bundle ID is already set (`site.syntaxhive.converthive`), photo permission text is
in `app.json`, and OTA channels work identically on iOS.

## Project layout

- `App.js` — tabs (Home, Tools, History, Pro, Settings), convert queue modal
- `lib/catalogue.js` — tool list with OFFLINE / ONLINE PRO badges
- `lib/engine.js` — on-device conversion router + file saving/sharing helpers
- `lib/pure.js`, `lib/docx.js`, `lib/pdf.js` — pure-JS converters (unit-tested)
- `lib/updates.js` — OTA check/download/restart logic
- `app.json` / `eas.json` — Expo + EAS config (replace the projectId placeholder)
