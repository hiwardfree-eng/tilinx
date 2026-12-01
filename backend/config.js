// tilinX license server configuration.
// Fill these with your own values (or use a .env file and read process.env).
try { require('dotenv').config(); } catch { /* dotenv optional */ }

module.exports = {
  // Discord bot "tilinXruzzos"
  discordToken: process.env.DISCORD_TOKEN || 'PUT_YOUR_BOT_TOKEN_HERE',
  adminDiscordId: process.env.ADMIN_DISCORD_ID || 'PUT_YOUR_DISCORD_USER_ID',

  // HTTP API the iOS app calls
  httpPort: parseInt(process.env.PORT || '8787', 10),
  // Optional shared secret; the iOS client does not send it (kept for your proxy)
  apiSecret: process.env.API_SECRET || '',

  // Ed25519 signing key. The private half NEVER ships in the app.
  // pkcs8 DER, base64:
  signingPrivateKeyBase64:
    'MC4CAQAwBQYDK2VwBCIEIDwjsoO+6QnTKIpeXV2iKSRx+ErKrCdYc9djrYtv+EBp',
  // raw public key, base64 (must match LicenseConfig.swift)
  signingPublicKeyRawBase64: 'PNvzGNkkDkaM15BBxllVliCOw/VlRqW4AzVfIulCCyw=',

  keysFile: process.env.KEYS_FILE || require('path').join(__dirname, 'keys.json'),
  logFile: process.env.LOG_FILE || require('path').join(__dirname, 'verify.log'),

  // Default plan for !gen when none is given
  defaultPlan: 'lifetime',
  defaultDays: 0 // 0 == lifetime
};
