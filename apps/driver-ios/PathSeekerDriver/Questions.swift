import AVFoundation
import Combine

struct VisitorQuestion: Identifiable {
    let id: String
    let speaker: String
    let text: String
    let expires: Date
    var audio: [String]

    init?(_ payload: [String: Any]) {
        guard let id = payload["id"] as? String, let until = payload["expiresAt"] as? NSNumber else { return nil }
        self.id = id
        expires = Date(timeIntervalSince1970: until.doubleValue / 1000)
        speaker = payload["displayName"] as? String ?? "游客"
        let translation = payload["text"] as? String ?? ""
        text = translation.isEmpty ? payload["source"] as? String ?? "" : translation
        audio = (payload["audio"] as? [[String: Any]] ?? []).compactMap {
            guard ($0["format"] as? String ?? "mp3") == "mp3", let hex = $0["hex"] as? String, !hex.isEmpty else { return nil }
            return hex
        }
    }
}

@MainActor
final class Questions: NSObject, ObservableObject, AVAudioPlayerDelegate {
    @Published private(set) var items: [VisitorQuestion] = []
    @Published private(set) var playing = false
    @Published private(set) var message = ""
    private var generation = UUID()
    private var player: AVAudioPlayer?
    private var segments: [Data] = []
    private var preparation: Task<[Data], Error>?

    func accept(_ data: [String: Any]) {
        guard var next = VisitorQuestion(data), next.expires > Date() else { return }
        prune()
        items.removeAll { $0.id == next.id }
        if items.count >= 8 { items.removeFirst() }
        let pending = items.flatMap(\.audio) + next.audio
        if pending.count > 64 || pending.reduce(0, { $0 + $1.utf8.count }) > 8 * 1024 * 1024 {
            next.audio = []
        }
        items.append(next)
    }

    func prune() { items.removeAll { $0.expires <= Date() } }

    func play() {
        stop()
        prune()
        let selected = items.filter { !$0.audio.isEmpty }
        let token = generation
        guard !selected.isEmpty else { message = "没有待收听的提问"; return }
        playing = true
        message = "正在准备提问音频"
        let task = Task.detached(priority: .userInitiated) {
            try selected.flatMap(\.audio).map { hex -> Data in
                let digits = Array(hex.utf8)
                guard digits.count.isMultiple(of: 2) else { throw DriverError(message: "提问音频格式异常") }
                func nibble(_ byte: UInt8) throws -> UInt8 {
                    switch byte {
                    case 48...57: return byte - 48
                    case 65...70: return byte - 55
                    case 97...102: return byte - 87
                    default: throw DriverError(message: "提问音频格式异常")
                    }
                }
                var decoded = Data(capacity: digits.count / 2)
                for offset in stride(from: 0, to: digits.count, by: 2) {
                    if offset.isMultiple(of: 8192) { try Task.checkCancellation() }
                    decoded.append(try nibble(digits[offset]) << 4 | nibble(digits[offset + 1]))
                }
                return decoded
            }
        }
        preparation = task
        Task {
            do {
                let audio = try await task.value
                guard generation == token else { return }
                segments = audio
                let session = AVAudioSession.sharedInstance()
                try session.setCategory(.playback, mode: .spokenAudio)
                try session.setActive(true)
                try playNext()
                for question in selected {
                    if let index = items.firstIndex(where: { $0.id == question.id && $0.audio == question.audio }) {
                        items[index].audio = []
                    }
                }
            } catch {
                guard generation == token else { return }
                stop()
                message = error.localizedDescription
            }
        }
    }

    private func playNext() throws {
        guard !segments.isEmpty else { stop(); message = "提问已播完，可手动继续讲解"; return }
        player = try AVAudioPlayer(data: segments.removeFirst())
        player?.delegate = self
        guard player?.play() == true else { throw DriverError(message: "提问音频播放失败，请查看文字") }
        message = "正在收听提问"
    }

    func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        guard player === self.player else { return }
        do {
            guard flag else { throw DriverError(message: "提问音频播放中断") }
            try playNext()
        } catch { stop(); message = error.localizedDescription }
    }

    func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        guard player === self.player else { return }
        stop()
        message = "提问音频不可用，请查看文字"
    }

    func stop() {
        generation = UUID()
        preparation?.cancel()
        preparation = nil
        player?.stop()
        player = nil
        segments.removeAll()
        if playing { try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation) }
        playing = false
        message = ""
    }

    func clear() { stop(); items = [] }
}
