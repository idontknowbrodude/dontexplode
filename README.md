# Don't Explode!

A small, browser-based first-person hot-potato parkour game. Play solo against bots or join automatic multiplayer matchmaking; all character colors are free.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. Run `npm start`.
4. Open [http://localhost:3000](http://localhost:3000) in a modern desktop browser.

Use the **Your arena** selector to choose The Backrooms maze or Office After Hours. Create an account with an email and a password of at least eight characters to play multiplayer. Each map automatically places players into rooms of up to eight people.

## Deploy to Render

The included `render.yaml` configures a free Node web service. Use Render's Blueprint deploy flow with this repository: [Deploy Don't Explode to Render](https://render.com/deploy?repo=https://github.com/idontknowbrodude/dontexplode). After Render finishes provisioning, it will show the public game URL.

The free demo supports multiplayer while the service is running, but its local account file is not durable and may be cleared when the instance restarts or redeploys. Durable accounts require moving storage to a persistent database or paid disk.

## Controls

- **W A S D** to move, **mouse** to look, **Space** to jump, and **Shift** to sprint.
- **1** waves and **2** dances.
- **Escape** pauses the game. Click the game view to capture the mouse again.
- Pass the bomb by touching another player or bot. In solo mode, a wall hit while holding the bomb also triggers a cartoon explosion.

The optional **30-second tour** explains the basics. Beeps, flashing bomb lights, small cartoon splats, and the explosion overlay are game effects only.

## Accounts and multiplayer

Accounts are stored in `data/users.json` with bcrypt-hashed passwords; the data folder is ignored by Git. Login sessions use an HTTP-only cookie and are held in Express's in-memory session store. Multiplayer state and matchmaking are handled by Socket.IO in the running server process.

This is a playable prototype, not a production account service: it does not verify email ownership, provide password recovery, or use a shared database/session store. For durable production hosting, use HTTPS and replace the local JSON file and in-memory sessions with durable services.
