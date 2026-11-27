import CoreLocation
import Combine

@MainActor
final class DriverLocation: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published private(set) var active = false
    @Published private(set) var fix: CLLocation?
    @Published private(set) var lastUpload: Date?
    @Published private(set) var status = "位置共享已停止"
    private let manager = CLLocationManager()
    private let api: DriverAPI
    private var roomID: String?
    private var loop: Task<Void, Never>?
    var invalidRoom: ((DriverError) -> Void)?

    init(api: DriverAPI) {
        self.api = api
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.activityType = .otherNavigation
        manager.pausesLocationUpdatesAutomatically = false
        manager.showsBackgroundLocationIndicator = true
    }

    func start(_ roomID: String) {
        guard self.roomID == nil else { return }
        self.roomID = roomID
        active = true
        status = "等待精确定位授权"
        if manager.authorizationStatus == .notDetermined { manager.requestWhenInUseAuthorization() }
        else { authorize() }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) { authorize() }

    private func authorize() {
        guard let roomID, manager.authorizationStatus != .notDetermined else { return }
        guard [.authorizedWhenInUse, .authorizedAlways].contains(manager.authorizationStatus),
              manager.accuracyAuthorization == .fullAccuracy else {
            requestStop(message: "请在系统设置中允许精确定位")
            return
        }
        guard loop == nil else { return }
        manager.allowsBackgroundLocationUpdates = true
        manager.startUpdatingLocation()
        status = "等待有效定位"
        loop = Task { await uploadLoop(roomID) }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard active, let next = locations.last, usable(next),
              next.timestamp > (fix?.timestamp ?? .distantPast) else { return }
        fix = next
    }

    private func usable(_ point: CLLocation) -> Bool {
        let age = -point.timestamp.timeIntervalSinceNow
        return (-30...120).contains(age) && point.horizontalAccuracy > 0 && point.horizontalAccuracy <= 500
            && CLLocationCoordinate2DIsValid(point.coordinate) && point.sourceInformation?.isSimulatedBySoftware != true
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard active else { return }
        if (error as? CLError)?.code == .denied { requestStop(message: "定位权限已撤销") }
        else { status = "暂时无法定位，等待新坐标" }
    }

    private func requestStop(message: String) {
        let wasRunning = loop != nil
        let room = roomID
        reset()
        status = message
        if wasRunning, let room {
            Task { _ = try? await api.call("/DriverLocations/" + room + "/stop", "POST", [:]) }
        }
    }

    private func uploadLoop(_ id: String) async {
        let stamp = ISO8601DateFormatter()
        stamp.formatOptions.insert(.withFractionalSeconds)
        var uploaded = Date.distantPast
        var heartbeat = Date.distantPast
        let path = "/DriverLocations/" + id
        while !Task.isCancelled && roomID == id {
            do {
                if let point = fix, usable(point), point.timestamp > uploaded {
                    let coordinate = CoordinateConversion.wgs84ToGCJ02(point.coordinate)
                    _ = try await api.call(path, "POST", ["longitude": coordinate.longitude, "latitude": coordinate.latitude,
                        "coordinateSystem": "GCJ-02", "accuracy": point.horizontalAccuracy, "sampledAt": stamp.string(from: point.timestamp)])
                    try Task.checkCancellation()
                    uploaded = point.timestamp
                    heartbeat = Date()
                    lastUpload = heartbeat
                    status = "位置共享中"
                } else if Date().timeIntervalSince(heartbeat) >= 10 {
                    _ = try await api.call(path + "/heartbeat", "POST", [:])
                    try Task.checkCancellation()
                    heartbeat = Date()
                    status = "等待新坐标"
                }
            } catch {
                guard !Task.isCancelled, roomID == id else { return }
                status = error.localizedDescription
                if let failure = error as? DriverError, failure.terminal {
                    reset()
                    status = failure.message
                    invalidRoom?(failure)
                    return
                }
            }
            try? await Task.sleep(for: .milliseconds(1500))
        }
    }

    func stop() async throws {
        let id = roomID
        let pending = loop
        reset()
        await pending?.value
        if let id { _ = try await api.call("/DriverLocations/" + id + "/stop", "POST", [:]) }
    }

    func reset() {
        roomID = nil
        loop?.cancel()
        loop = nil
        manager.stopUpdatingLocation()
        manager.allowsBackgroundLocationUpdates = false
        active = false
        fix = nil
        lastUpload = nil
        status = "位置共享已停止"
    }
}
