#!/usr/bin/env node
/**
 * tilinX license backend
 * ----------------------
 * One process that does two jobs:
 *
 *   1. HTTP API  ->  POST /verify  { key, device, platform }
 *                    issues an Ed25519-signed license token
 *   2. Discord bot "tilinXruzzos" -> admin commands to mint / revoke keys
 *
 * The iOS app verifies the token with the embedded public key, so a cracked
 * binary cannot mint its own token: without the private key the signature
 * check fails and the app stays locked.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const cfg = require('./config');

/* ------------------------------------------------------------------ crypto */

const privateKey = crypto.createPrivateKey({
  key: Buffer.from(cfg.signingPrivateKeyBase64, 'base64'),
  format: 'der',
  type: 'pkcs8'
});

const publicKey = crypto.createPublicKey({
  key: Buffer.from(cfg.signingPrivateKeyBase64, 'base64'),
  format: 'der',
  type: 'pkcs8'
});

const pubRaw = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
if (pubRaw !== cfg.signingPublicKeyRawBase64) {
  console.warn('[warn] public key does not match config.signingPublicKeyRawBase64');
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const sig = crypto.sign(null, body, privateKey);
  return `${body.toString('base64')}.${sig.toString('base64')}`;
}

/* ------------------------------------------------------------------- store */

function loadKeys() {
  try {
    return JSON.parse(fs.readFileSync(cfg.keysFile, 'utf8'));
  } catch {
    return {};
  }
}

let keys = loadKeys();

function saveKeys() {
  const tmp = cfg.keysFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2));
  fs.renameSync(tmp, cfg.keysFile);
}

function logLine(obj) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...obj });
  fs.appendFile(cfg.logFile, line + '\n', () => {});
}

function now() {
  return Math.floor(Date.now() / 1000);
}

/** TILIN-XXXX-XXXX-XXXX */
function newKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from({ length: 4 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');
  return `TILIN-${block()}-${block()}-${block()}`;
}

function createKey({ plan = cfg.defaultPlan, days = cfg.defaultDays } = {}) {
  let key;
  do { key = newKey(); } while (keys[key]);
  const expiresAt = days > 0 ? now() + days * 86400 : 0;
  keys[key] = {
    plan,
    expiresAt,
    device: null,
    revoked: false,
    createdAt: now()
  };
  saveKeys();
  return key;
}

/* -------------------------------------------------------------------- API */

function json(res, code, body) {
  const data = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(data),
    'Access-Control-Allow-Origin': '*'
  });
  res.end(data);
}

function handleVerify(req, res, body) {
  let input;
  try {
    input = JSON.parse(body || '{}');
  } catch {
    return json(res, 400, { ok: false, reason: 'Bad JSON' });
  }

  const key = String(input.key || '').trim().toUpperCase();
  const device = String(input.device || '').trim();
  if (!key || !device) {
    return json(res, 400, { ok: false, reason: 'Missing key or device' });
  }

  const rec = keys[key];
  if (!rec) {
    logLine({ key, device, ok: false, reason: 'unknown' });
    return json(res, 403, { ok: false, reason: 'Invalid key' });
  }
  if (rec.revoked) {
    logLine({ key, device, ok: false, reason: 'revoked' });
    return json(res, 403, { ok: false, reason: 'Key revoked' });
  }
  if (rec.expiresAt && now() >= rec.expiresAt) {
    logLine({ key, device, ok: false, reason: 'expired' });
    return json(res, 403, { ok: false, reason: 'Key expired' });
  }
  if (rec.device && rec.device !== device) {
    logLine({ key, device, ok: false, reason: 'device-locked' });
    return json(res, 403, { ok: false, reason: 'Key locked to another device' });
  }

  // First successful use binds the key to this device.
  if (!rec.device) {
    rec.device = device;
    saveKeys();
  }

  const payload = {
    key,
    device,
    plan: rec.plan,
    issuedAt: now(),
    expiresAt: rec.expiresAt || 0
  };
  const token = signToken(payload);
  logLine({ key, device, ok: true, plan: rec.plan });
  return json(res, 200, {
    ok: true,
    token,
    plan: rec.plan,
    expiresAt: rec.expiresAt || 0
  });
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return json(res, 200, { ok: true, service: 'tilinx-license', keys: Object.keys(keys).length });
  }
  if (req.method === 'POST' && req.url === '/verify') {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > 4096) { req.destroy(); }
    });
    req.on('end', () => handleVerify(req, res, body));
    return;
  }
  json(res, 404, { ok: false, reason: 'Not found' });
});

server.listen(cfg.httpPort, () => {
  console.log(`[tilinX] license API on :${cfg.httpPort}`);
});

/* ------------------------------------------------------------------ Discord */

let bot = null;
if (cfg.discordToken && !cfg.discordToken.startsWith('PUT_')) {
  const { Client, GatewayIntentBits, PermissionsBitField } = require('discord.js');
  bot = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages
    ]
  });

  bot.once('ready', () => {
    console.log(`[tilinX] bot online as ${bot.user.tag}`);
  });

  bot.on('messageCreate', async (msg) => {
    try {
      if (msg.author.bot) return;
      if (msg.author.id !== cfg.adminDiscordId) return;
      const text = (msg.content || '').trim();
      if (!text.startsWith('!')) return;
      const [cmd, ...args] = text.slice(1).split(/\s+/);

      switch (cmd.toLowerCase()) {
        case 'gen': {
          const days = parseInt(args[0] || '0', 10) || 0;
          const plan = args[1] || (days > 0 ? 'trial' : 'lifetime');
          const key = createKey({ plan, days });
          return msg.reply(`\`\`\`${key}\`\`\`plan: **${plan}**${days ? ` · ${days}d` : ' · lifetime'}`);
        }
        case 'revoke': {
          const k = (args[0] || '').toUpperCase();
          if (!keys[k]) return msg.reply('Unknown key');
          keys[k].revoked = true;
          saveKeys();
          return msg.reply(`Revoked \`${k}\``);
        }
        case 'unrevoke': {
          const k = (args[0] || '').toUpperCase();
          if (!keys[k]) return msg.reply('Unknown key');
          keys[k].revoked = false;
          saveKeys();
          return msg.reply(`Un-revoked \`${k}\``);
        }
        case 'unbind': {
          const k = (args[0] || '').toUpperCase();
          if (!keys[k]) return msg.reply('Unknown key');
          keys[k].device = null;
          saveKeys();
          return msg.reply(`Unbound \`${k}\` (can activate on a new device)`);
        }
        case 'info': {
          const k = (args[0] || '').toUpperCase();
          const r = keys[k];
          if (!r) return msg.reply('Unknown key');
          return msg.reply(
            `**${k}**\nplan: ${r.plan}\nrevoked: ${r.revoked}\n` +
            `device: ${r.device || '—'}\n` +
            `expires: ${r.expiresAt ? new Date(r.expiresAt * 1000).toISOString() : 'lifetime'}`
          );
        }
        case 'list': {
          const lines = Object.keys(keys).slice(0, 40).map((k) => {
            const r = keys[k];
            return `${r.revoked ? '✖' : '✔'} ${k} ${r.plan}${r.device ? ' [bound]' : ''}`;
          });
          return msg.reply(lines.length ? '```' + lines.join('\n') + '```' : 'No keys');
        }
        default:
          return msg.reply('Commands: !gen [days] [plan] · !revoke · !unrevoke · !unbind · !info · !list');
      }
    } catch (e) {
      console.error(e);
      msg.reply('error: ' + e.message).catch(() => {});
    }
  });

  bot.login(cfg.discordToken).catch((e) => {
    console.error('[tilinX] bot login failed:', e.message);
  });
} else {
  console.warn('[tilinX] DISCORD_TOKEN not set — HTTP API running without the bot');
}

/* ------------------------------------------------------------------ shutdown */

function shutdown() {
  console.log('[tilinX] shutting down');
  try { if (bot) bot.destroy(); } catch {}
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
