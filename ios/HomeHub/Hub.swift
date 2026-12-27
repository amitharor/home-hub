import Foundation
import Security

/// The connection to the home hub on the NAS. The key can only add battery readings.
enum Hub {
    static var address: URL? {
        get { UserDefaults.standard.url(forKey: "hubAddress") }
        set { UserDefaults.standard.set(newValue, forKey: "hubAddress") }
    }

    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "homehub.key"]
    }

    static var key: String? {
        var request = query
        request[kSecReturnData as String] = true
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func save(address: URL, key: String) {
        Hub.address = address
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = Data(key.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    static func forget() {
        address = nil
        SecItemDelete(query as CFDictionary)
    }

    /// Reads "homehub://pair?hub=https://...&key=..." from the dashboard.
    static func parse(_ url: URL) -> (URL, String)? {
        guard url.scheme == "homehub", url.host == "pair",
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let hub = items.first(where: { $0.name == "hub" })?.value.flatMap({ URL(string: $0) }),
              hub.scheme == "https",
              let key = items.first(where: { $0.name == "key" })?.value, !key.isEmpty else { return nil }
        return (hub, key)
    }

    static func send(_ report: String) async -> Bool {
        guard let address, let key, !report.isEmpty else { return false }
        var request = URLRequest(url: address.appendingPathComponent("api/batteries"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        request.httpBody = Data(report.utf8)
        guard let (_, response) = try? await URLSession.shared.data(for: request) else { return false }
        return (response as? HTTPURLResponse)?.statusCode == 200
    }
}
