import Combine
import Foundation

@MainActor
final class DriverAppState: ObservableObject {
    let api: DriverAPI
    let location: DriverLocation
    let commentary: Commentary
    @Published private(set) var isLoggedIn: Bool
    @Published private(set) var room: DriverRoom?
    @Published private(set) var busy = false
    @Published private(set) var savedRoom: String?
    @Published var message = ""
    @Published var language: String {
        didSet { UserDefaults.standard.set(language, forKey: "language") }
    }
    @Published var showInvitation = false
    private var checking = false
    private let defaults = UserDefaults.standard

    init() {
        let api = DriverAPI()
        self.api = api
        location = DriverLocation(api: api)
        commentary = Commentary(api: api)
        isLoggedIn = api.authenticated
        language = defaults.string(forKey: "language") ?? "zh-CN"
        savedRoom = api.authenticated ? defaults.string(forKey: "roomID") : nil
        location.invalidRoom = { [weak self] failure in self?.invalidate(failure) }
        commentary.invalidRoom = { [weak self] failure in self?.invalidate(failure) }
        commentary.membersChanged = { [weak self] count in self?.room?.listeners = count }
    }

    private func invalidate(_ failure: DriverError) {
        clearRoom()
        if failure.status == 401 { signOut() }
        message = failure.message
    }

    func run(_ work: @escaping @MainActor () async throws -> Void) {
        guard !busy else { return }
        busy = true
        message = ""
        Task {
            defer { busy = false }
            do { try await work() }
            catch let failure as DriverError where failure.status == 401 { invalidate(failure) }
            catch { message = error.localizedDescription }
        }
    }

    func login(_ account: String, password: String) {
        run {
            try await self.api.login(account, password: password)
            self.defaults.set(account, forKey: "lastAccount")
            self.defaults.set(true, forKey: "privacyAccepted")
            self.clearRoom()
            self.isLoggedIn = true
        }
    }

    func configure(_ value: String) throws {
        guard savedRoom == nil, !busy else { throw DriverError(message: "请先结束当前行程") }
        let previous = api.base
        try api.changeBase(value)
        if previous != api.base { clearRoom(); isLoggedIn = false }
        message = "连接设置已保存"
    }

    func createRoom() {
        guard savedRoom == nil else { return }
        run {
            let result = try await self.api.call("/TranslationRooms", "POST", ["sourceLanguage": self.language])
            let room = try DriverRoom(result)
            self.savedRoom = room.id
            self.defaults.set(room.id, forKey: "roomID")
            self.room = room
            self.showInvitation = true
            self.location.start(room.id)
        }
    }

    func refresh() async {
        guard !busy, !checking, let id = savedRoom else { return }
        if let room, room.expires <= Date() { invalidate(DriverError(message: "房间已到期", status: 410)); return }
        checking = true
        defer { checking = false }
        do {
            let snapshot = try await api.call("/TranslationRooms/" + id)
            guard savedRoom == id else { return }
            let restored = try DriverRoom(snapshot)
            guard restored.id == id else { throw DriverError(message: "后台返回了其他房间") }
            room = restored
            language = restored.language
        } catch {
            guard savedRoom == id, !Task.isCancelled else { return }
            if let failure = error as? DriverError, failure.terminal { invalidate(failure) }
            else if room == nil { message = "恢复房间失败，可重试。\(error.localizedDescription)" }
        }
    }

    func closeRoom() {
        guard let id = savedRoom else { return }
        run {
            do { _ = try await self.api.call("/TranslationRooms/" + id + "/close", "POST", [:]) }
            catch let failure as DriverError where failure.terminal { self.invalidate(failure); return }
            self.clearRoom()
            self.message = "房间已结束"
        }
    }

    private func clearRoom() {
        location.reset()
        commentary.reset()
        showInvitation = false
        room = nil
        savedRoom = nil
        defaults.removeObject(forKey: "roomID")
    }

    func signOut() {
        clearRoom()
        api.clear()
        isLoggedIn = false
        message = ""
    }
}
