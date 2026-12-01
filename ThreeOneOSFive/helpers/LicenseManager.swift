import Combine
import CryptoKit
import Foundation
import Security
import UIKit

/// Verified license payload issued (and signed) by the Discord-bot backend.
/// The client only ever holds the public key, so a patched binary cannot
/// fabricate one of these: without the Ed25519 signature it is rejected.
struct LicenseToken: Codable {
    let key: String
    let device: String
    let plan: String
    let issuedAt: Int
    let expiresAt: Int      // 0 == lifetime

    var isExpired: Bool {
        guard expiresAt > 0 else { return false }
        return Int(Date().timeIntervalSince1970) >= expiresAt
    }
}

@MainActor
final class LicenseManager: ObservableObject {
    @Published private(set) var expirationDate: Date?
    @Published private(set) var isActive = false
    @Published private(set) var isBusy = false
    @Published private(set) var message: String?
    @Published private(set) var contactOwner: String? = LicenseConfig.contactWhatsApp
    @Published private(set) var plan: String?
    @Published var rememberKey = true

    private var token: LicenseToken?
    private var lastAttemptAt: Date?

    init() {
        restoreSession()
    }

    // MARK: - Session

    /// Called on every foreground. Re-validates the stored signed token,
    /// then quietly refreshes it from the server in the background.
    func beginLaunchSession() {
        restoreSession()
        if token != nil {
            Task { await refreshFromServer() }
        }
    }

    private func restoreSession() {
        guard let raw = loadTokenString(),
              let parsed = Self.verify(token: raw),
              parsed.device == Self.deviceID,
              !parsed.isExpired else {
            clearState()
            return
        }
        token = parsed
        plan = parsed.plan
        expirationDate = parsed.expiresAt > 0
            ? Date(timeIntervalSince1970: TimeInterval(parsed.expiresAt))
            : nil
        isActive = true
        message = nil
    }

    // MARK: - Activation

    func activate(key: String) {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard !trimmed.isEmpty, !isBusy else { return }
        if let lastAttemptAt, Date().timeIntervalSince(lastAttemptAt) < 1.5 {
            message = "Please wait a moment before trying again"
            return
        }
        lastAttemptAt = Date()
        isBusy = true
        message = "Checking access key…"

        Task {
            do {
                let raw = try await Self.requestToken(key: trimmed,
                                                      device: Self.deviceID)
                guard let parsed = Self.verify(token: raw) else {
                    await MainActor.run {
                        self.isBusy = false
                        self.message = "Invalid server response (signature mismatch)"
                    }
                    return
                }
                guard parsed.device == Self.deviceID else {
                    await MainActor.run {
                        self.isBusy = false
                        self.message = "This key is locked to another device"
                    }
                    return
                }
                guard !parsed.isExpired else {
                    await MainActor.run {
                        self.isBusy = false
                        self.message = "This key has expired"
                    }
                    return
                }
                await MainActor.run {
                    self.token = parsed
                    self.plan = parsed.plan
                    self.expirationDate = parsed.expiresAt > 0
                        ? Date(timeIntervalSince1970: TimeInterval(parsed.expiresAt))
                        : nil
                    if self.rememberKey { self.saveToken(raw) }
                    self.isActive = true
                    self.isBusy = false
                    self.message = "Activated successfully"
                }
            } catch let error as LicenseError {
                await MainActor.run {
                    self.isBusy = false
                    self.message = error.message
                }
            } catch {
                await MainActor.run {
                    self.isBusy = false
                    self.message = "Server unreachable. Try again."
                }
            }
        }
    }

    func refresh() {
        restoreSession()
    }

    func deactivate() {
        deleteToken()
        clearState()
        message = "Activation removed from this device"
    }

    private func refreshFromServer() async {
        guard let current = token else { return }
        do {
            let raw = try await Self.requestToken(key: current.key,
                                                  device: Self.deviceID)
            guard let parsed = Self.verify(token: raw),
                  parsed.device == Self.deviceID,
                  !parsed.isExpired else {
                await MainActor.run { self.clearState() }
                return
            }
            await MainActor.run {
                self.token = parsed
                self.plan = parsed.plan
                self.expirationDate = parsed.expiresAt > 0
                    ? Date(timeIntervalSince1970: TimeInterval(parsed.expiresAt))
                    : nil
                if self.rememberKey { self.saveToken(raw) }
                self.isActive = true
            }
        } catch {
            // Offline: keep the still-valid local token until it expires.
        }
    }

    private func clearState() {
        token = nil
        plan = nil
        expirationDate = nil
        isActive = false
        if message == nil { message = "Key required — enter your access key" }
    }

    // MARK: - Token verification (Ed25519, public key only)

    private static func verify(token: String) -> LicenseToken? {
        let parts = token.split(separator: ".")
        guard parts.count == 2,
              let payloadData = Data(base64Encoded: String(parts[0])),
              let signature = Data(base64Encoded: String(parts[1])),
              let pubRaw = Data(base64Encoded: LicenseConfig.signingPublicKeyBase64),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: pubRaw)
        else { return nil }

        // Signature is over the exact payload bytes the server produced.
        guard publicKey.isValidSignature(signature, for: payloadData) else { return nil }
        return try? JSONDecoder().decode(LicenseToken.self, from: payloadData)
    }

    // MARK: - Networking

    private static func requestToken(key: String, device: String) async throws -> String {
        var request = URLRequest(url: LicenseConfig.serverURL
            .appendingPathComponent(String(LicenseConfig.verifyPath.dropFirst())))
        request.httpMethod = "POST"
        request.timeoutInterval = LicenseConfig.verifyTimeout
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("tilinX/1.1.1", forHTTPHeaderField: "User-Agent")
        request.httpBody = try JSONSerialization.data(withJSONObject: [
            "key": key,
            "device": device,
            "platform": "ios"
        ])

        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else {
            throw LicenseError.message("Bad server response")
        }
        let decoded = try? JSONDecoder().decode(VerifyResponse.self, from: data)
        guard http.statusCode == 200, let decoded, decoded.ok, let t = decoded.token else {
            throw LicenseError.message(decoded?.reason ?? "Key rejected")
        }
        return t
    }

    private struct VerifyResponse: Decodable {
        let ok: Bool
        let token: String?
        let reason: String?
    }

    enum LicenseError: Error {
        case message(String)
        var message: String {
            switch self { case .message(let m): return m }
        }
    }

    // MARK: - Device identity

    /// Stable per-install identifier, hashed so the raw IDFV is never stored
    /// on the server in the clear.
    static var deviceID: String {
        let base = UIDevice.current.identifierForVendor?.uuidString ?? "unknown"
        let digest = SHA256.hash(data: Data(base.utf8))
        return digest.map { String(format: "%02x", $0) }.joined()
    }

    // MARK: - Keychain

    private func keychainQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: LicenseConfig.keychainService,
            kSecAttrAccount as String: LicenseConfig.keychainAccount
        ]
    }

    private func loadTokenString() -> String? {
        var query = keychainQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func saveToken(_ value: String) {
        SecItemDelete(keychainQuery() as CFDictionary)
        var item = keychainQuery()
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private func deleteToken() {
        SecItemDelete(keychainQuery() as CFDictionary)
    }
}
