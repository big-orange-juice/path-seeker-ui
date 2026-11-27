import AVFoundation
import Combine

@MainActor
final class Commentary: ObservableObject {
    enum Phase { case idle, connecting, starting, live, pausing, paused }
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var status = "麦克风已关闭"
    @Published private(set) var transcript = ""
    @Published private(set) var level = 0.0
    let questions = Questions()
    var membersChanged: ((Int) -> Void)?
    var invalidRoom: ((DriverError) -> Void)?
    private let api: DriverAPI
    private let mic = Microphone()
    private var roomID = ""
    private var socket: URLSessionWebSocketTask?
    private var connection: Task<Void, Never>?
    private var upload: Task<Void, Never>?
    private var heartbeat: Task<Void, Never>?
    private var deadline: Task<Void, Never>?
    private var generation = UUID()
    private var retries = 0
    private var liveSince: Date?
    private var wantsInput = false
    private var playOnPause = false
    private var subscriptions = Set<AnyCancellable>()

    init(api: DriverAPI) {
        self.api = api
        let center = NotificationCenter.default
        center.publisher(for: AVAudioSession.interruptionNotification)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] note in
                if (note.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue == AVAudioSession.InterruptionType.began.rawValue {
                    self?.interrupted()
                }
            }.store(in: &subscriptions)
        center.publisher(for: .AVAudioEngineConfigurationChange)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in if self?.phase == .live { self?.interrupted() } }
            .store(in: &subscriptions)
    }

    private func interrupted() {
        guard phase != .idle || questions.playing else { return }
        disconnect("音频已中断，请手动继续讲解")
    }

    func start(_ id: String) {
        guard phase == .idle || phase == .paused else { return }
        questions.stop()
        roomID = id
        wantsInput = true
        if phase == .paused, let socket {
            beginInput(socket)
            return
        }
        phase = .connecting
        status = "等待麦克风授权"
        let ticket = generation
        AVAudioSession.sharedInstance().requestRecordPermission { allowed in
            Task { @MainActor in
                guard self.generation == ticket else { return }
                if allowed { self.connect() }
                else { self.disconnect("请在系统设置中允许使用麦克风") }
            }
        }
    }

    private func connect() {
        let ticket = generation
        phase = .connecting
        status = retries == 0 ? "正在连接讲解房间" : "讲解连接中断，正在重连（\(retries)/3）"
        connection = Task {
            do {
                if retries > 0 { try await Task.sleep(for: .seconds(Int(1) << (retries - 1))) }
                let data = try await api.call("/TranslationRooms/" + roomID)
                let room = try DriverRoom(data)
                try Task.checkCancellation()
                guard generation == ticket, room.id == roomID else { return }
                let channel = try api.socket(roomID: roomID)
                socket = channel
                channel.maximumMessageSize = 9 * 1024 * 1024
                channel.resume()
                armDeadline(15, message: "讲解连接超时", retry: true)
                heartbeat = Task {
                    while !Task.isCancelled {
                        do {
                            try await Task.sleep(for: .seconds(15))
                            try await channel.send(.string(#"{"type":"ping"}"#))
                            questions.prune()
                        } catch {
                            if socket === channel { failed(error.localizedDescription, retry: true) }
                            return
                        }
                    }
                }
                while !Task.isCancelled && generation == ticket {
                    let packet = try await channel.receive()
                    guard socket === channel else { return }
                    if case .string(let text) = packet { try event(text, channel) }
                }
            } catch {
                guard generation == ticket, !Task.isCancelled else { return }
                if let failure = error as? DriverError, failure.terminal {
                    disconnect(failure.message)
                    invalidRoom?(failure)
                } else {
                    let retry = socket?.closeCode != .policyViolation && phase != .pausing
                    failed(error.localizedDescription, retry: retry)
                }
            }
        }
    }

    private func send(_ type: String, over channel: URLSessionWebSocketTask) {
        Task {
            do { try await channel.send(.string("{\"type\":\"" + type + "\"}")) }
            catch { if channel === socket { failed(error.localizedDescription, retry: false) } }
        }
    }

    private func beginInput(_ channel: URLSessionWebSocketTask) {
        phase = .starting
        status = "正在开启麦克风"
        armDeadline(15, message: "讲解启动超时", retry: true)
        send("input.start", over: channel)
    }

    private func armDeadline(_ seconds: Int, message: String, retry: Bool) {
        deadline?.cancel()
        deadline = Task {
            do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
            failed(message, retry: retry)
        }
    }

    private func event(_ text: String, _ channel: URLSessionWebSocketTask) throws {
        guard let event = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { return }
        let payload = event["payload"] as? [String: Any] ?? [:]
        switch event["type"] as? String {
        case "room.snapshot", "room.members.changed":
            guard payload["roomId"] as? String == roomID else { return }
            if let count = payload["listenerCount"] as? Int { membersChanged?(count) }
            if event["type"] as? String == "room.snapshot", phase == .connecting {
                deadline?.cancel()
                if wantsInput { beginInput(channel) }
                else { phase = .paused; status = "麦克风已暂停" }
            }
        case "room.started":
            guard phase == .starting, wantsInput else { return }
            deadline?.cancel()
            do { try startCapture(channel) } catch { disconnect(error.localizedDescription) }
        case "room.paused":
            if phase == .live || phase == .starting {
                wantsInput = false
                stopCapture()
                phase = .pausing
                status = "正在完成剩余识别"
                armDeadline(45, message: "暂停确认超时，请重新连接", retry: false)
            }
        case "input.paused":
            deadline?.cancel()
            wantsInput = false
            stopCapture()
            phase = .paused
            status = "麦克风已暂停"
            if playOnPause { playOnPause = false; questions.play() }
        case "transcript.final", "translation.committed":
            if let text = payload["text"] as? String, !text.isEmpty { transcript = text }
        case "question.updated": questions.accept(payload)
        case "room.closed", "room.draining":
            disconnect("房间已结束")
            invalidRoom?(DriverError(message: "房间已结束", status: 410))
        case "segment.error", "language.error", "audio.error":
            if payload["code"] as? String == "asr_capacity_exceeded", phase == .live { pause() }
            status = payload["message"] as? String ?? "本段翻译暂不可用"
        default: break
        }
    }

    private func startCapture(_ channel: URLSessionWebSocketTask) throws {
        let frames = try mic.start { [weak self] in
            Task { @MainActor in
                guard let self, self.phase == .live, self.socket === channel else { return }
                self.disconnect("音频上传积压，请检查网络后重试")
            }
        }
        phase = .live
        liveSince = Date()
        status = "正在收音"
        upload = Task {
            do {
                for try await frame in frames {
                    guard !Task.isCancelled, phase == .live, channel === socket else { return }
                    level = frame.volume
                    try await channel.send(.data(frame.bytes))
                }
            } catch {
                if !Task.isCancelled, channel === socket {
                    failed(error.localizedDescription, retry: !(error is DriverError))
                }
            }
        }
    }

    func pause(listen: Bool = false) {
        guard let channel = socket else { return }
        if phase == .paused { if listen { questions.play() }; return }
        guard phase == .live else { return }
        wantsInput = false
        playOnPause = listen
        stopCapture()
        phase = .pausing
        status = "正在完成剩余识别"
        armDeadline(45, message: "暂停确认超时，请重新连接", retry: false)
        send("input.pause", over: channel)
    }

    private func stopCapture() {
        upload?.cancel()
        upload = nil
        mic.stop()
        level = 0
    }

    private func failed(_ message: String, retry: Bool) {
        if let liveSince, Date().timeIntervalSince(liveSince) >= 30 { retries = 0 }
        liveSince = nil
        closeTransport()
        if retry && retries < 3 { retries += 1; connect() }
        else { disconnect(message) }
    }

    private func closeTransport() {
        generation = UUID()
        connection?.cancel()
        heartbeat?.cancel()
        deadline?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        stopCapture()
        playOnPause = false
        questions.clear()
    }

    func disconnect(_ message: String = "讲解连接已关闭") {
        closeTransport()
        phase = .idle
        wantsInput = false
        liveSince = nil
        retries = 0
        status = message
    }

    func reset() { disconnect(); transcript = ""; questions.clear() }
}
