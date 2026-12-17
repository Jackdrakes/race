import Foundation

enum WireProtocol {
    static let version = 1

    enum Role: String, Codable { case game, controller }
    enum GameMode: String, Codable { case maze, race }
    enum MessageType: String, Codable {
        case join = "session.join", ready = "session.ready", peer = "session.peer"
        case error = "session.error", ping = "session.ping"
        case input = "controller.input", command = "game.command", state = "game.state"
        case haptic = "haptic.play"
        case rtcSignal = "rtc.signal", rtcProbe = "rtc.probe"
    }

    struct Envelope<Payload: Codable>: Codable {
        let version: Int
        let type: MessageType
        var sequence: UInt64?
        let payload: Payload

        init(_ type: MessageType, _ payload: Payload, sequence: UInt64? = nil) {
            self.version = WireProtocol.version
            self.type = type
            self.payload = payload
            self.sequence = sequence
        }
    }

    struct Header: Decodable {
        let version: Int
        let type: MessageType
    }

    struct Join: Codable {
        let role: Role
        let sessionId: String
        var game: GameMode? = nil
        var rtc: Bool? = nil
    }

    struct ICE: Codable {
        let urls: [String]
        let username: String?
        let credential: String?
    }

    struct RTCSignal: Codable {
        enum Kind: String, Codable { case offer, answer, stop }
        let id: String
        let kind: Kind
        var sdp: String? = nil
        var iceServers: [ICE]? = nil
    }

    struct Probe: Codable {
        let sequence: UInt64
        let echo: Bool
    }

    struct Input: Codable, Equatable {
        let pitch: Double
        let roll: Double
        var throttle: Bool? = nil
        var brake: Bool? = nil
        static let neutral = Self(pitch: 0, roll: 0)
    }

    struct Command: Codable {
        enum Action: String, Codable { case reset }
        let action: Action
    }

    struct Peer: Codable { let peerConnected: Bool }
    struct Empty: Decodable {
        private enum Key: CodingKey {}
        init(from decoder: Decoder) throws { _ = try decoder.container(keyedBy: Key.self) }
    }

    struct RelayError: Codable {
        enum Code: String, Codable {
            case invalidSession = "invalid_session", roleBusy = "role_busy"
            case invalidMessage = "invalid_message", forbidden
        }
        let code: Code
    }

    struct State: Codable, Equatable {
        enum Status: String, Codable { case ready, playing, completed }
        let status: Status
        let elapsedTime: Double
    }

    struct Haptic: Codable, Equatable {
        enum Effect: String, Codable { case collision, brake, exit, reset, offTrack = "off_track" }
        let effect: Effect
        let intensity: Double
        let sharpness: Double
    }

    enum Incoming {
        case ready(Bool), peer(Bool), ping, error(RelayError.Code), state(State), haptic(Haptic)
        case rtcSignal(RTCSignal), rtcProbe(Probe)
    }

    static func incoming(_ text: String) -> Incoming? {
        guard text.utf8.count <= 16_384 else { return nil }
        let data = Data(text.utf8)
        let decoder = JSONDecoder()
        guard let header = try? decoder.decode(Header.self, from: data), header.version == version else { return nil }
        guard header.type == .rtcSignal || data.count <= 2048 else { return nil }
        func payload<T: Codable>(_ type: T.Type) -> T? {
            (try? decoder.decode(Envelope<T>.self, from: data))?.payload
        }
        switch header.type {
        case .ready: return payload(Peer.self).map { .ready($0.peerConnected) }
        case .peer: return payload(Peer.self).map { .peer($0.peerConnected) }
        case .error: return payload(RelayError.self).map { .error($0.code) }
        case .ping:
            struct Heartbeat: Decodable { let payload: Empty }
            return (try? decoder.decode(Heartbeat.self, from: data)).map { _ in .ping }
        case .state:
            guard let state = payload(State.self), state.elapsedTime.isFinite else { return nil }
            return .state(.init(status: state.status, elapsedTime: min(86_400, max(0, state.elapsedTime))))
        case .haptic:
            guard let haptic = payload(Haptic.self), haptic.intensity.isFinite, haptic.sharpness.isFinite else { return nil }
            return .haptic(.init(effect: haptic.effect, intensity: unit(haptic.intensity), sharpness: unit(haptic.sharpness)))
        case .rtcSignal:
            guard let signal = payload(RTCSignal.self), UUID(uuidString: signal.id) != nil,
                  (signal.iceServers?.count ?? 0) <= 4 else { return nil }
            if signal.kind != .stop {
                guard let sdp = signal.sdp, sdp.hasPrefix("v=0"), sdp.utf8.count <= 12_000 else { return nil }
                let media = sdp.split(whereSeparator: \.isNewline).filter { $0.hasPrefix("m=") }
                guard !media.isEmpty, media.allSatisfy({ $0.hasPrefix("m=application ") }) else { return nil }
            }
            return .rtcSignal(signal)
        case .rtcProbe:
            return payload(Probe.self).map(Incoming.rtcProbe)
        case .join, .input, .command: return nil
        }
    }

    static func unit(_ value: Double) -> Double { min(1, max(0, value)) }
}

struct Pairing: Decodable, Equatable {
    let version: Int
    let address: String
    let sessionId: String

    init(address: String, sessionId: String) {
        self.version = WireProtocol.version
        let trimmed = address.trimmingCharacters(in: .whitespacesAndNewlines)
        self.address = trimmed.contains("://") ? trimmed : "ws://" + trimmed
        self.sessionId = sessionId.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    var url: URL? {
        guard version == WireProtocol.version,
              sessionId.range(of: #"^[a-f0-9]{12}$"#, options: .regularExpression) != nil,
              var components = URLComponents(string: address),
              let scheme = components.scheme, ["ws", "wss"].contains(scheme),
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil,
              components.path.isEmpty || components.path == "/socket",
              (1...65535).contains(components.port ?? (scheme == "ws" ? 80 : 443))
        else { return nil }
        components.path = "/socket"
        return components.url
    }
}
