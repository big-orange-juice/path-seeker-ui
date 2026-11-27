import Foundation
import Security

struct DriverError: LocalizedError {
    let message: String
    var status = 0
    var errorDescription: String? { message }
    var terminal: Bool { [400, 401, 403, 404, 410].contains(status) }
}

private struct Credentials: Codable {
    let accessToken: String
    let refreshToken: String
}

private struct SessionKeychain {
    let base: String
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "com.pathseeker.driver.session",
         kSecAttrAccount as String: base]
    }
    func read() -> Credentials? {
        var search = query
        search[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(search as CFDictionary, &value) == errSecSuccess,
              let data = value as? Data else { return nil }
        return try? JSONDecoder().decode(Credentials.self, from: data)
    }
    func write(_ session: Credentials) throws {
        let fields: [String: Any] = [kSecValueData as String: try JSONEncoder().encode(session),
                                     kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary, fields as CFDictionary)
        if status == errSecItemNotFound {
            status = SecItemAdd(query.merging(fields) { _, new in new } as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw DriverError(message: "无法保存登录凭据") }
    }
    func clear() { SecItemDelete(query as CFDictionary) }
}

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

@MainActor
final class DriverAPI {
    static let production = "https://www.omahaaigc.com/path-seeker/api"
    private(set) var base: String
    private var credentials: Credentials?
    private var epoch = UUID()
    private var refreshing: Task<Void, Error>?
    let session = URLSession(configuration: .ephemeral, delegate: NoRedirect(), delegateQueue: nil)
    var authenticated: Bool { credentials != nil }

    init() {
        let address = UserDefaults.standard.string(forKey: "apiBase") ?? Self.production
        base = address
        credentials = SessionKeychain(base: address).read()
    }

    func changeBase(_ value: String) throws {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let parts = URLComponents(string: trimmed), parts.scheme == "https",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil else { throw DriverError(message: "请输入有效的 HTTPS 后台地址") }
        let normalized = trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        guard normalized != base else { return }
        clear()
        base = normalized
        SessionKeychain(base: base).clear()
        UserDefaults.standard.set(base, forKey: "apiBase")
    }

    func clear() {
        epoch = UUID()
        refreshing?.cancel()
        refreshing = nil
        credentials = nil
        SessionKeychain(base: base).clear()
    }

    func login(_ account: String, password: String) async throws {
        let result = try await send("/AppUser/Login", "POST", [
            "account": account, "password": password, "platform": 1, "device": "iPhone", "langCode": "zh-CN"
        ], nil)
        credentials = try parseCredentials(result)
        do {
            let permission = try await call("/TranslationRooms/host-permission")
            guard permission["canHost"] as? Bool == true else { throw DriverError(message: "当前账号没有车夫权限，请联系管理员授权") }
            guard let credentials else { throw DriverError(message: "请重新登录", status: 401) }
            try SessionKeychain(base: base).write(credentials)
        } catch {
            clear()
            throw error
        }
    }

    private func parseCredentials(_ result: [String: Any]) throws -> Credentials {
        guard let access = result["accessToken"] as? String, !access.isEmpty,
              let refresh = result["refreshToken"] as? String, !refresh.isEmpty else {
            throw DriverError(message: "后台未返回有效的登录凭据")
        }
        return Credentials(accessToken: access, refreshToken: refresh)
    }

    func call(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> [String: Any] {
        guard let first = credentials else { throw DriverError(message: "请重新登录", status: 401) }
        let generation = epoch
        do { return try await send(path, method, body, first.accessToken) }
        catch let error as DriverError where error.status == 401 {
            guard generation == epoch else { throw CancellationError() }
            if credentials?.accessToken == first.accessToken {
                if let refreshing { try await refreshing.value }
                else {
                    let task = Task {
                        defer { if generation == epoch { refreshing = nil } }
                        let result = try await send("/AppUser/RefreshToken", "POST", ["refreshToken": first.refreshToken], nil)
                        guard generation == epoch else { throw CancellationError() }
                        let next = try parseCredentials(result)
                        try SessionKeychain(base: base).write(next)
                        credentials = next
                    }
                    refreshing = task
                    try await task.value
                }
            }
            try Task.checkCancellation()
            guard generation == epoch, let current = credentials else { throw CancellationError() }
            return try await send(path, method, body, current.accessToken)
        }
    }

    func socket(roomID: String) throws -> URLSessionWebSocketTask {
        guard let token = credentials?.accessToken,
              var parts = URLComponents(string: base + "/TranslationRooms/" + roomID + "/events") else {
            throw DriverError(message: "请重新登录", status: 401)
        }
        parts.scheme = "wss"
        guard let url = parts.url else { throw DriverError(message: "无效的房间地址") }
        var request = URLRequest(url: url)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.setValue("translation", forHTTPHeaderField: "Sec-WebSocket-Protocol")
        return session.webSocketTask(with: request)
    }

    private func send(_ path: String, _ method: String, _ body: [String: Any]?, _ token: String?) async throws -> [String: Any] {
        guard let url = URL(string: base + path), url.scheme == "https", url.host != nil else {
            throw DriverError(message: "后台地址无效")
        }
        var request = URLRequest(url: url, timeoutInterval: 12)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        let envelope = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = envelope?["code"] as? Int
        guard (200..<300).contains(status), code == 0 else {
            let reason = code == 10002 ? 401 : ((200..<300).contains(status) && code != nil ? 400 : status)
            throw DriverError(message: envelope?["message"] as? String ?? "服务响应异常（\(status)）", status: reason)
        }
        return envelope?["data"] as? [String: Any] ?? [:]
    }
}
