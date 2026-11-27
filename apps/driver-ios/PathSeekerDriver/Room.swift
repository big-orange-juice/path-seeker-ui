import Foundation

struct DriverRoom {
    let id: String
    let code: String
    let language: String
    let expires: Date
    var listeners: Int

    init(_ data: [String: Any]) throws {
        guard let id = data["roomId"] as? String, id.range(of: "^[0-9]+$", options: .regularExpression) != nil,
              let code = data["code"] as? String, code.range(of: "^[0-9]{8}$", options: .regularExpression) != nil,
              let stamp = data["expiresAt"] as? String else { throw DriverError(message: "房间信息不完整") }
        let format = ISO8601DateFormatter()
        format.formatOptions.insert(.withFractionalSeconds)
        guard let end = format.date(from: stamp) ?? ISO8601DateFormatter().date(from: stamp) else {
            throw DriverError(message: "房间有效期无效")
        }
        guard end > Date(), data["isHost"] as? Bool != false,
              !["closed", "draining"].contains(data["status"] as? String ?? "") else {
            throw DriverError(message: "房间已结束或房主权限已失效", status: 410)
        }
        self.id = id
        self.code = code
        expires = end
        listeners = data["listenerCount"] as? Int ?? 0
        language = data["sourceLanguage"] as? String ?? "zh-CN"
    }

    static let languages = [
        ("zh-CN", "中文"), ("en", "English"), ("ru", "Русский"), ("es", "Español"),
        ("fr", "Français"), ("ja", "日本語"), ("ko", "한국어"), ("yue", "粤语")
    ]
}
