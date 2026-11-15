# Squish & Squeak

Play it at **[squish-and-squeak.adedigba.online](https://squish-and-squeak.adedigba.online)**.

A racing game you play with your voice. A car races toward brick walls, and your voice changes its shape:

- **Low voice (squish):** the car goes flat and wide, so it slides under low bridges.
- **High voice (squeak):** the car goes tall and thin, so it squeezes through narrow gaps.
- **Silence:** the car returns to normal, which fits through neither.

Three crashes and you're out. The game only uses the microphone, and no audio is recorded or sent anywhere.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
npm run dev:phone    # HTTPS on your network, so a phone can use the mic
```

Phones only allow the microphone on HTTPS. With `dev:phone`, open the `https://192.168.x.x:5173` address it prints and accept the self-signed certificate warning.

Pause any time with the pause button, **Esc** or **P**. Switching tabs or locking the phone also pauses.

**Difficulty** (Easy, Normal, Hard) is picked on the menu and remembered. It changes speed, how fast it ramps up, spacing between walls, how forgiving the fit is, and lives (Easy gets 5). Tune the numbers in `DIFFICULTY` in [src/game.ts](src/game.ts).

**Keyboard controls** are off. To turn them on, set `KEYBOARD_CONTROLS = true` in [src/config.ts](src/config.ts): on a computer, hold **↓** to squish and **↑** to squeak. In dev you can also add `?keys` to the URL.

**How to play** on the menu opens a modal with the demo video (`public/video/how-to-play.mp4`) and the rules. The video only downloads when someone opens it.

**Tune to my voice** on the menu records a low sound and a high sound and puts the bass/treble split between them. The default split is 320 Hz.

## Deploy and analytics (Vercel)

1. Import this repo at vercel.com/new. Vercel detects Vite, so no settings are needed.
2. In the project, open **Analytics** and click **Enable**.
3. Redeploy. Page views start showing up within a few minutes.

Custom events are sent from [src/analytics.ts](src/analytics.ts) and show under Analytics → Events:

| Event | Properties |
| --- | --- |
| `game_start` | `input` (mic/keyboard), `difficulty`, `tuned` |
| `game_over` | `score`, `seconds`, `input`, `difficulty`, `bridge_crashes`, `gap_crashes` |
| `paused` | `difficulty` |
| `share` | `network` (x/threads/facebook/copy), `score`, `difficulty` |
| `how_to_play` | none |
| `calibrated` | `low_hz`, `high_hz`, `split_hz` |
| `mic_denied` | `reason` |

Custom events need a Vercel plan that includes them (Pro or above). Page views work on every plan. In local dev the analytics script runs in debug mode and only logs to the console.

## Sharing scores

The game-over card has share buttons for X, Threads and Facebook, plus Copy (text and link, for WhatsApp, Instagram and the rest). Logic is in [src/share.ts](src/share.ts).

- The shared link is read from the page's `og:url` tag, which is filled in from `SITE_URL` at build time. Shares from a preview deploy or localhost still point at the live site.
- X gets the brag text plus the link. Threads gets the text with the link inside it. Facebook only accepts a link, so its post shows the share image and title instead of the text.
- Each click is tracked as a `share` event with `network`, `score` and `difficulty`.

## Share image

`public/og.png` is the link preview. The share tags in `index.html` use `%SITE_URL%`, which is filled in at build time from Vercel's production domain. To use a custom domain, set a `SITE_URL` environment variable in Vercel (here: `https://squish-and-squeak.adedigba.online`).

## Performance

Built to run on low-end phones: cheap lighting, merged meshes (about 8 draw calls), render resolution capped at 1.5× and lowered automatically if frames drop, no rendering while menus are idle, and pitch detection downsampled to ~16 kHz and run 25 times a second.

## Code

- [src/voice.ts](src/voice.ts): microphone input and pitch detection (McLeod pitch method)
- [src/game.ts](src/game.ts): three.js scene, walls, collisions, lives
- [src/car.ts](src/car.ts): the car model
- [src/main.ts](src/main.ts): menus, HUD, calibration, keyboard controls
