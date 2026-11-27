import AVFoundation

struct AudioFrame {
    let bytes: Data
    let volume: Double
}

final class Microphone {
    private var engine: AVAudioEngine?
    private var continuation: AsyncThrowingStream<AudioFrame, Error>.Continuation?

    func start(onOverflow: @escaping @Sendable () -> Void) throws -> AsyncThrowingStream<AudioFrame, Error> {
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth])
        try session.setActive(true)
        let next = AVAudioEngine()
        let input = next.inputNode
        let source = input.outputFormat(forBus: 0)
        guard source.sampleRate > 0, source.channelCount > 0,
              let target = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
              let converter = AVAudioConverter(from: source, to: target) else { throw DriverError(message: "麦克风格式不可用") }
        let frames = AsyncThrowingStream<AudioFrame, Error>.makeStream(bufferingPolicy: .bufferingOldest(30))
        continuation = frames.continuation
        let sink = frames.continuation
        input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(source.sampleRate / 10), format: source) { buffer, _ in
            let capacity = AVAudioFrameCount(ceil(Double(buffer.frameLength) * 16000 / source.sampleRate)) + 32
            guard let output = AVAudioPCMBuffer(pcmFormat: target, frameCapacity: capacity) else { return }
            var supplied = false
            var error: NSError?
            let result = converter.convert(to: output, error: &error) { _, status in
                if supplied { status.pointee = .noDataNow; return nil }
                supplied = true
                status.pointee = .haveData
                return buffer
            }
            if result == .error {
                sink.finish(throwing: error ?? NSError(domain: "DriverAudio", code: 1))
                return
            }
            let count = Int(output.frameLength)
            guard count > 0, let samples = output.int16ChannelData?[0] else { return }
            let energy = UnsafeBufferPointer(start: samples, count: count).reduce(0.0) { $0 + Double($1) * Double($1) }
            let frame = AudioFrame(bytes: Data(bytes: samples, count: count * 2),
                                   volume: min(1, sqrt(energy / Double(count)) / 8000))
            if case .dropped = sink.yield(frame) {
                sink.finish()
                onOverflow()
            }
        }
        engine = next
        next.prepare()
        do { try next.start() } catch { stop(); throw error }
        return frames.stream
    }

    func stop() {
        if let engine {
            engine.stop()
            engine.inputNode.removeTap(onBus: 0)
            self.engine = nil
        }
        continuation?.finish()
        continuation = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
