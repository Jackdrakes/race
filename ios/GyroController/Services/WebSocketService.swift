import Foundation

enum ControllerInputCadence {
    static func nextDeadline(_ deadline: ContinuousClock.Instant, now: ContinuousClock.Instant,
                             interval: Duration) -> ContinuousClock.Instant {
        let next = deadline.advanced(by: interval)
        return next > now ? next : now.advanced(by: interval)
    }
}

@MainActor
final class WebSocketService {
    enum Status: Equatable {
        case disconnected, connecting, reconnecting, waitingForGame, connected

        var label: String {
            switch self {
            case .disconnected: "Disconnected"
            case .connecting: "Connecting"
            case .reconnecting: "Reconnecting"
            case .waitingForGame: "Waiting for game"
            case .connected: "Connected"
            }
        }
    }

    var onStatus: ((Status) -> Void)?
    var onError: ((String?) -> Void)?
    var onState: ((WireProtocol.State?) -> Void)?
    var onHaptic: ((WireProtocol.Haptic) -> Void)?
    var readInput: () -> WireProtocol.Input = { .neutral }
    var frequency = 45.0
    private lazy var rtc: RTCInput = {
        let transport = RTCInput()
        transport.signal = { [weak self] signal in
            guard let self, let socket = self.socket else { return }
            Task {
                guard self.socket === socket else { return }
                try? await self.send(.init(.rtcSignal, signal), on: socket)
            }
        }
        return transport
    }()

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 12
        return URLSession(configuration: configuration)
    }()
    private(set) var status: Status = .disconnected { didSet { onStatus?(status) } }
    private var pairing: Pairing?
    private var game: WireProtocol.GameMode = .maze
    private var socket: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var sendMotionTask: Task<Void, Never>?
    private var inputWrite: Task<Void, Never>?
    private var inputSequence: UInt64 = 0
    private var pendingPedalChange = false
    private var watchdog: Task<Void, Never>?
    private var retryTask: Task<Void, Never>?
    private var tries = 0
    private var active = true
    private var lastMessage = 0.0

    func connect(_ pairing: Pairing) {
        closeTasks()
        guard pairing.url != nil else {
            self.pairing = nil
            status = .disconnected
            onError?("Enter a valid server address and 12-character session code.")
            return
        }
        self.pairing = pairing
        tries = 0
        onError?(nil)
        if active { open() }
    }

    func selectGame(_ game: WireProtocol.GameMode) {
        guard game != self.game else { return }
        self.game = game
        if let pairing { connect(pairing) }
    }

    func disconnect() {
        pairing = nil
        closeTasks()
        status = .disconnected
        onError?(nil)
    }

    func setActive(_ active: Bool) {
        guard active != self.active else { return }
        self.active = active
        if active, pairing != nil {
            open()
        } else if !active {
            closeTasks()
            status = pairing == nil ? .disconnected : .reconnecting
        }
    }

    func resetGame() {
        guard status == .connected, let socket else { return }
        Task {
            do { try await send(.init(.command, WireProtocol.Command(action: .reset)), on: socket) }
            catch { recover(socket) }
        }
    }

    private func open() {
        guard let pairing, let url = pairing.url else { return }
        retryTask = nil
        status = tries == 0 ? .connecting : .reconnecting
        let socket = session.webSocketTask(with: url)
        socket.maximumMessageSize = 16_384
        self.socket = socket
        lastMessage = ProcessInfo.processInfo.systemUptime
        let game = game
        socket.resume()

        receiveTask = Task { [weak self] in
            await self?.receive(on: socket, pairing: pairing, game: game)
        }
        watchdog = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self, self.socket === socket else { return }
                if ProcessInfo.processInfo.systemUptime - self.lastMessage > 16 {
                    self.recover(socket)
                    return
                }
            }
        }
    }

    private func receive(on socket: URLSessionWebSocketTask, pairing: Pairing, game: WireProtocol.GameMode) async {
        do {
            try await send(.init(.join, WireProtocol.Join(role: .controller, sessionId: pairing.sessionId,
                game: game, rtc: game == .race ? true : nil)), on: socket)
            while !Task.isCancelled {
                let frame = try await socket.receive()
                guard self.socket === socket, !Task.isCancelled else { return }
                guard case .string(let text) = frame, let message = WireProtocol.incoming(text) else { continue }
                lastMessage = ProcessInfo.processInfo.systemUptime
                switch message {
                case .ready(let peer):
                    tries = 0
                    onError?(nil)
                    setPeer(peer)
                    startSending(on: socket)
                case .peer(let peer):
                    setPeer(peer)
                case .state(let state):
                    if status == .connected { onState?(state) }
                case .haptic(let haptic):
                    if status == .connected { onHaptic?(haptic) }
                case .rtcSignal(let signal):
                    if game == .race && status == .connected { rtc.receive(signal) }
                case .rtcProbe(let probe):
                    if game == .race && status == .connected && !probe.echo {
                        try await send(.init(.rtcProbe, WireProtocol.Probe(sequence: probe.sequence, echo: true)), on: socket)
                    }
                case .ping: break
                case .error(let code):
                    if code == .roleBusy {
                        recover(socket, message: "Another controller is paired. Retrying…")
                    } else {
                        disconnect()
                        onError?(code == .invalidSession ? "Pairing code expired. Scan the current code on your Mac."
                            : "The relay rejected the connection.")
                    }
                    return
                }
            }
        } catch {
            recover(socket)
        }
    }

    private func setPeer(_ connected: Bool) {
        status = connected ? .connected : .waitingForGame
        if !connected {
            rtc.close()
            onState?(nil)
        }
    }

    private var inputInterval: Double { 1 / max(15, min(game == .race ? 120 : 60, frequency)) }

    func sendPedalChange() {
        guard status == .connected else { return }
        pendingPedalChange = true
        sendLatestInput()
    }

    private func sendLatestInput() {
        guard status == .connected, let socket, inputWrite == nil else { return }
        let sequence = inputSequence
        if game == .race, rtc.isOpen {
            switch rtc.sendInput(.init(.input, readInput(), sequence: sequence)) {
            case .sent:
                inputSequence += 1
                pendingPedalChange = false
                return
            case .congested: return
            case .unavailable: break
            }
        }

        inputSequence += 1
        pendingPedalChange = false
        inputWrite = Task { [weak self] in
            guard let self, self.socket === socket, !Task.isCancelled else { return }
            do {
                try await self.send(.init(.input, self.readInput(), sequence: sequence), on: socket)
            } catch {
                self.recover(socket)
                return
            }
            guard self.socket === socket, !Task.isCancelled else { return }
            self.inputWrite = nil
            if self.pendingPedalChange { self.sendLatestInput() }
        }
    }

    private func startSending(on socket: URLSessionWebSocketTask) {
        sendMotionTask?.cancel()
        sendMotionTask = Task { [weak self] in
            let clock = ContinuousClock()
            var deadline = clock.now
            while !Task.isCancelled {
                guard let self, self.socket === socket else { return }
                self.sendLatestInput()
                deadline = ControllerInputCadence.nextDeadline(deadline, now: clock.now,
                                                              interval: .seconds(self.inputInterval))
                try? await clock.sleep(until: deadline)
            }
        }
    }

    private func send<T: Codable>(_ message: WireProtocol.Envelope<T>, on socket: URLSessionWebSocketTask) async throws {
        let data = try JSONEncoder().encode(message)
        try await socket.send(.string(String(decoding: data, as: UTF8.self)))
    }

    private func recover(_ socket: URLSessionWebSocketTask, message: String = "Connection interrupted. Retrying…") {
        guard self.socket === socket else { return }
        closeTasks()
        guard active, pairing != nil else { return }
        status = .reconnecting
        onError?(message)
        let delay = min(8, 0.4 * pow(2, Double(min(tries, 5))))
        tries += 1
        retryTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            if !Task.isCancelled { self?.open() }
        }
    }

    private func closeTasks() {
        rtc.close()
        let previous = socket
        socket = nil
        receiveTask?.cancel()
        sendMotionTask?.cancel()
        inputWrite?.cancel()
        watchdog?.cancel()
        retryTask?.cancel()
        receiveTask = nil
        sendMotionTask = nil
        inputWrite = nil
        inputSequence = 0
        pendingPedalChange = false
        watchdog = nil
        retryTask = nil
        previous?.cancel(with: .goingAway, reason: nil)
        onState?(nil)
    }
}
