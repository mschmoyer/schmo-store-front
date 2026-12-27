import AuthenticationServices
import Capacitor
import Security

/// Signing in, and keeping the session.
///
/// Google refuses to sign anyone in inside an app's own web view, so this opens the system's sign-in
/// sheet on the website's ordinary login page. It shares Safari's cookies, so someone already signed
/// in to Google there is not asked again.
@objc(AuthPlugin)
public class AuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "AuthPlugin"
    public let jsName = "Auth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeToken", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "pushEnvironment", returnType: CAPPluginReturnPromise)
    ]

    /// Must match `src/lib/auth/mobile.ts` on the server.
    private static let callbackScheme = "rebelshops"
    private static let installedKey = "rebelshops.installed"

    /// Held here because the sheet closes itself if nothing keeps its session alive.
    private var session: ASWebAuthenticationSession?

    override public func load() {
        // The Keychain outlives the app. Without this, deleting the app and installing it again,
        // perhaps on a phone that changed hands, would open straight into the old account.
        if !UserDefaults.standard.bool(forKey: Self.installedKey) {
            SecItemDelete(Self.item as CFDictionary)
            UserDefaults.standard.set(true, forKey: Self.installedKey)
        }
    }

    @objc func signIn(_ call: CAPPluginCall) {
        guard let address = call.getString("url"), let url = URL(string: address), url.scheme == "https" else {
            call.reject("Sign-in needs an https address.")
            return
        }
        DispatchQueue.main.async {
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: Self.callbackScheme) { [weak self] callback, error in
                self?.session = nil
                if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("Sign-in was closed.", "CANCELLED")
                    return
                }
                guard let callback = callback,
                      let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems,
                      let code = items.first(where: { $0.name == "code" })?.value else {
                    call.reject("Sign-in didn’t finish. Try again.")
                    return
                }
                call.resolve(["code": code])
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("The sign-in page couldn’t open.")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        return bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }

    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.rebelshops.admin",
        kSecAttrAccount as String: "session"
    ]

    @objc func getToken(_ call: CAPPluginCall) {
        var query = Self.item
        query[kSecReturnData as String] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &found)
        if status == errSecSuccess, let data = found as? Data, let token = String(data: data, encoding: .utf8) {
            call.resolve(["token": token])
        } else {
            call.resolve(["token": NSNull()])
        }
    }

    @objc func setToken(_ call: CAPPluginCall) {
        guard let token = call.getString("token"), let data = token.data(using: .utf8) else {
            call.reject("No session to save.")
            return
        }
        SecItemDelete(Self.item as CFDictionary)
        var entry = Self.item
        entry[kSecValueData as String] = data
        // This phone only: never copied to another through a backup.
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        if SecItemAdd(entry as CFDictionary, nil) == errSecSuccess {
            call.resolve()
        } else {
            call.reject("The session couldn’t be saved on this phone.")
        }
    }

    @objc func removeToken(_ call: CAPPluginCall) {
        SecItemDelete(Self.item as CFDictionary)
        call.resolve()
    }

    /// Apple runs two push services, and a token from one is refused by the other. Builds run from
    /// Xcode carry a development profile. TestFlight and App Store builds use production.
    @objc func pushEnvironment(_ call: CAPPluginCall) {
        var environment = "production"
        if let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
           let data = FileManager.default.contents(atPath: path),
           // The profile is a signed wrapper around a plist, readable as text in the middle.
           let text = String(data: data, encoding: .isoLatin1),
           text.range(of: "<key>aps-environment</key>\\s*<string>development</string>", options: .regularExpression) != nil {
            environment = "sandbox"
        }
        call.resolve(["environment": environment])
    }
}
