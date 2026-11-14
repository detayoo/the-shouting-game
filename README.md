# The Shouting Game

Shout to drive. A car races toward brick walls, and your voice changes its shape:

- **Deep voice (bass):** the car goes flat and wide, so it slides under low bridges.
- **High voice (treble):** the car goes tall and thin, so it squeezes through narrow gaps.
- **Silence:** the car returns to normal, which fits through neither.

Three crashes and you're out. Turn on the camera option to have your face behind the road.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
npm run dev:phone    # HTTPS on your network, so a phone can use the mic
```

Phones only allow the microphone on HTTPS. With `dev:phone`, open the `https://192.168.x.x:5173` address it prints and accept the self-signed certificate warning.

No mic? Hold **↓** for flat and **↑** for thin.

**Tune to my voice** on the menu records a low sound and a high sound and puts the bass/treble split between them. The default split is 320 Hz.

## Deploy and analytics (Vercel)

1. Import this repo at vercel.com/new. Vercel detects Vite, so no settings are needed.
2. In the project, open **Analytics** and click **Enable**.
3. Redeploy. Page views start showing up within a few minutes.

Custom events are sent from [src/analytics.ts](src/analytics.ts) and show under Analytics → Events:

| Event | Properties |
| --- | --- |
| `game_start` | `input` (mic/keyboard), `selfie`, `tuned` |
| `game_over` | `score`, `seconds`, `input`, `bridge_crashes`, `gap_crashes` |
| `calibrated` | `low_hz`, `high_hz`, `split_hz` |
| `mic_denied` / `camera_denied` | `reason` |

Custom events need a Vercel plan that includes them (Pro or above). Page views work on every plan. In local dev the analytics script runs in debug mode and only logs to the console.

## Code

- [src/voice.ts](src/voice.ts): microphone input and pitch detection (McLeod pitch method)
- [src/game.ts](src/game.ts): three.js scene, walls, collisions, lives
- [src/car.ts](src/car.ts): the car model
- [src/main.ts](src/main.ts): menus, HUD, calibration, keyboard controls
