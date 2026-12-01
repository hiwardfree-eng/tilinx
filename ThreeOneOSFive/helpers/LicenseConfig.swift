import Foundation

// Central, single place for everything the license layer needs.
// Change the server URL when you deploy the Discord-bot backend.
enum LicenseConfig {
    // Backend that talks to the Discord bot "tilinXruzzos".
    // Use https:// in production. For local testing on device use your LAN IP.
    static let serverURL = URL(string: "https://license.tilinx.app")!

    static let verifyPath = "/verify"
    static let heartbeatPath = "/heartbeat"

    // Reference number shown on the activation screen and used as the
    // "Contact owner" button (WhatsApp, not Telegram).
    static let contactWhatsApp = "8294582660"

    // Ed25519 public key (raw, 32 bytes) that signs every issued license
    // token. The private key lives ONLY on the server. A cracked client
    // cannot mint a token because it never sees the private key.
    static let signingPublicKeyBase64 = "PNvzGNkkDkaM15BBxllVliCOw/VlRqW4AzVfIulCCyw="

    static let keychainService = "com.apple.mobile.MobileHouseArrest.tilinx-license"
    static let keychainAccount = "license-token"
    static let verifyTimeout: TimeInterval = 20
}
