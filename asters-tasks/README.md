# ASTER Tasks

A tiny Reminders-style list for ASTER. Write a task, put the detailed prompt in
its description, then **swipe it right** to hand it to ASTER. Swipe left to
delete, tap the circle to tick it off, tap the gear for settings and themes
(Pearl, Chrome, Iris, Slate — the same four as the desktop app).

## Run it on your phone (first time with Expo, Windows)

1. Install the **Expo Go** app on your phone (App Store / Play Store).
2. In a terminal on your computer:

   ```bash
   cd asters-tasks
   npm install
   npx expo start
   ```

3. Put the phone on the **same Wi‑Fi** as the computer, then scan the QR code
   in the terminal:
   - **iPhone:** open the Camera app and point it at the QR code.
   - **Android:** open Expo Go and tap "Scan QR code".
4. The app opens. Save a file on the computer and the phone reloads by itself.

If the phone can't connect (different networks, a university/office Wi‑Fi
that blocks devices from seeing each other, or Windows Firewall), start it with
a tunnel instead:

```bash
npx expo start --tunnel
```

Press `r` in the terminal to reload, `j` to open the debugger.

## Connect it to ASTER

Swiping sends the task to an ASTER **webhook**, which starts a run on one bot:

1. In the ASTER desktop app, open **Routines**, create one with the
   **Webhook** trigger and point it at the bot that should run your tasks.
2. Copy its URL. It looks like `http://127.0.0.1:8800/hooks/wh_…/<secret>`.
3. That `127.0.0.1` address only works on the computer itself — the webhook
   receiver listens on loopback. Make it reachable from the phone with a
   tunnel to that port, for example:

   ```bash
   cloudflared tunnel --url http://127.0.0.1:8800
   ```

   then swap the start of the URL for the tunnel's `https://….trycloudflare.com`
   address, keeping `/hooks/wh_…/<secret>`. (Set `ASTER_WEBHOOK_PUBLIC_URL` to
   that address and ASTER will show you the full public URL directly.)
4. In ASTER Tasks, tap the gear and paste the URL.

The URL contains the webhook's secret — treat it like a password.

Each swipe POSTs `{ title, prompt, taskId, source: "aster-tasks" }` with an
`Idempotency-Key` header. The network code lives in `src/lib/aster.ts`.

## Layout

```
src/app/_layout.tsx       providers, navigator, status bar
src/app/index.tsx         the one screen
src/components/           glass, backdrop, row, sheets, mascot
src/constants/theme.ts    the four themes
src/state/                tasks + settings (AsyncStorage)
src/lib/aster.ts          talking to ASTER
```

## Checks

```bash
npx tsc --noEmit
npx expo lint
npx expo-doctor
```

## After you swipe

- The row shows a spinner while ASTER works on the task. The app checks on it every few seconds while it's open.
- When the run finishes, the task is ticked off and you get a notification. Tap the notification, or the crossed-out task, to see ASTER's report of what it did.
- If ASTER stops to ask for an approval, you get a "needs you" notification. Answer it in ASTER on your computer.
- To see the full run (every step and tool call), open ASTER on your computer and go to **Automations → Run logs**, then open the run.

Notifications are local: the phone posts them itself when it sees the run finish. It can only check while the app is open or was just backgrounded. If the app is closed, you'll see the result the next time you open it. Getting notified with the app fully closed needs a server-sent push, which is a later step that goes with device pairing.

This needs the ASTER desktop to be on a build that includes run lookup (`GET <webhook URL>/runs/<id>`). On an older build, tasks still send but stay at "Sent".
