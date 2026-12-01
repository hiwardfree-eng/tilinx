# tilinX license server + Discord bot

Backend for the `tilinX` iOS app. Issues **Ed25519-signed** license tokens and
manages keys through the Discord bot **tilinXruzzos**.

## Why a cracked build can't unlock it

- The app ships only the **public** key (`LicenseConfig.swift`).
- Every valid license is a token: `base64(payload) + "." + base64(signature)`.
- The app verifies the signature with the public key **before** `isActive`
  becomes true, and re-verifies on every launch/foreground.
- Flipping `isActive = true` in a hex editor does nothing useful: the token is
  still required, still signature-checked, still device-bound and expiry-bound.
- Patching out the signature check leaves `isActive` false because the token
  never decodes.

## Setup

1. Create the Discord application + bot named **tilinXruzzos** at
   <https://discord.com/developers/applications>.
2. Bot tab → copy the **token**; enable **Message Content Intent**.
3. Invite the bot to your server with `bot` + `applications.commands` scopes.
4. Fill `.env` (copy from `.env.example`): `DISCORD_TOKEN`, `ADMIN_DISCORD_ID`.
5. Install and run:

```bash
npm install
npm start
```

The HTTP API listens on `PORT` (default `8787`); the bot logs in at the same time.

## Endpoints

```
GET  /health
POST /verify   { "key": "TILIN-....", "device": "<sha256 of IDFV>" }
     -> { "ok": true, "token": "...", "plan": "lifetime", "expiresAt": 0 }
```

Deploy behind HTTPS (nginx/Caddy) and point
`LicenseConfig.serverURL` in the iOS app at your domain.

## Bot commands (DM or any channel, admin only)

```
!gen [days] [plan]   mint a key (0 days = lifetime)
!revoke <key>        disable a key
!unrevoke <key>      re-enable
!unbind <key>        release the device lock
!info <key>          show status
!list                first 40 keys
```

## Files

- `server.js` — HTTP API + bot
- `config.js` — keys, port, Ed25519 material
- `keys.json` — key database (created/updated at runtime)
- `verify.log` — append-only verification log (IP-free, key + device hash)
