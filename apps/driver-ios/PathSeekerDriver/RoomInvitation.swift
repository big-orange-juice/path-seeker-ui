import CoreImage.CIFilterBuiltins
import UIKit

enum RoomInvitation {
    static let routeCode = "OUT-610000000000000001-20261030102158"

    static func url(appID: String, code: String) -> URL? {
        guard appID.range(of: "^[0-9]{16}$", options: .regularExpression) != nil,
              code.range(of: "^[0-9]{8}$", options: .regularExpression) != nil else { return nil }
        var components = URLComponents(string: "alipays://platformapi/startapp")
        components?.queryItems = [
            URLQueryItem(name: "appId", value: appID),
            URLQueryItem(name: "page", value: "pages/translation-room/index"),
            URLQueryItem(name: "query", value: "roomCode=\(code)&autoJoin=1&routeCode=\(routeCode)")
        ]
        guard let scheme = components?.url?.absoluteString,
              var wrapper = URLComponents(string: "https://ds.alipay.com/") else { return nil }
        wrapper.queryItems = [URLQueryItem(name: "scheme", value: scheme)]
        return wrapper.url
    }

    static func image(appID: String, code: String) -> UIImage? {
        guard let value = url(appID: appID, code: code)?.absoluteString,
              let data = value.data(using: .utf8) else { return nil }
        let filter = CIFilter.qrCodeGenerator()
        filter.message = data
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        guard let bitmap = CIContext().createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: bitmap)
    }
}
