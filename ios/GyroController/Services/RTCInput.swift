import Foundation
@preconcurrency import WebRTC

@MainActor
final class RTCInput: NSObject {
    enum SendResult { case sent, congested, unavailable }

    var signal: ((WireProtocol.RTCSignal) -> Void)?
    private lazy var factory = RTCPeerConnectionFactory()
    private let encoder = JSONEncoder()
    private var peer: RTCPeerConnection?
    private var channel: RTCDataChannel?
    private var id: String?
    private var timeout: Task<Void, Never>?
    private var awaitingICE = false
    var isOpen: Bool { channel?.readyState == .open }

    func receive(_ message: WireProtocol.RTCSignal) {
        if message.kind == .stop {
            if message.id == id { close() }
            return
        }
        guard message.kind == .offer, let sdp = message.sdp else { return }
        close()
        id = message.id
        let configuration = RTCConfiguration()
        configuration.sdpSemantics = .unifiedPlan
        configuration.iceServers = (message.iceServers ?? []).map {
            RTCIceServer(urlStrings: $0.urls, username: $0.username, credential: $0.credential)
        }
        let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
        guard let connection = factory.peerConnection(with: configuration, constraints: constraints, delegate: self) else {
            close(notify: true)
            return
        }
        peer = connection
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(12))
            guard !Task.isCancelled, let self, self.channel?.readyState != .open else { return }
            self.close(notify: true)
        }
        connection.setRemoteDescription(RTCSessionDescription(type: .offer, sdp: sdp)) { [weak self] error in
            Task { @MainActor in
                guard let self, self.peer === connection else { return }
                guard error == nil else { self.close(notify: true); return }
                self.answer(connection, constraints: constraints)
            }
        }
    }

    private func answer(_ connection: RTCPeerConnection, constraints: RTCMediaConstraints) {
        connection.answer(for: constraints) { [weak self] answer, error in
            Task { @MainActor in
                guard let self, self.peer === connection else { return }
                guard let answer, error == nil else { self.close(notify: true); return }
                connection.setLocalDescription(answer) { [weak self] error in
                    Task { @MainActor in
                        guard let self, self.peer === connection else { return }
                        guard error == nil else { self.close(notify: true); return }
                        self.awaitingICE = true
                        self.sendAnswerIfReady(connection)
                    }
                }
            }
        }
    }

    private func sendAnswerIfReady(_ connection: RTCPeerConnection) {
        guard awaitingICE, peer === connection, connection.iceGatheringState == .complete,
              let id, let description = connection.localDescription else { return }
        awaitingICE = false
        signal?(.init(id: id, kind: .answer, sdp: description.sdp))
    }

    func sendInput(_ message: WireProtocol.Envelope<WireProtocol.Input>) -> SendResult {
        send(message)
    }

    private func send<T: Codable>(_ message: WireProtocol.Envelope<T>) -> SendResult {
        guard let channel, channel.readyState == .open else { return .unavailable }
        guard channel.bufferedAmount == 0 else { return .congested }
        guard let data = try? encoder.encode(message),
              channel.sendData(RTCDataBuffer(data: data, isBinary: false)) else {
            close(notify: true)
            return .unavailable
        }
        return .sent
    }

    func close(notify: Bool = false) {
        let previousID = id
        id = nil
        let previousPeer = peer
        let previousChannel = channel
        peer = nil
        channel = nil
        awaitingICE = false
        timeout?.cancel()
        timeout = nil
        previousChannel?.delegate = nil
        previousChannel?.close()
        previousPeer?.close()
        if notify, let previousID { signal?(.init(id: previousID, kind: .stop)) }
    }
}

extension RTCInput: RTCPeerConnectionDelegate {
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        Task { @MainActor in
            guard peer === peerConnection, channel == nil, dataChannel.label == "controller-input",
                  !dataChannel.isOrdered, dataChannel.maxRetransmits == 0 else {
                dataChannel.close()
                return
            }
            channel = dataChannel
            dataChannel.delegate = self
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {
        Task { @MainActor in sendAnswerIfReady(peerConnection) }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        if newState == .failed {
            Task { @MainActor in if peer === peerConnection { close(notify: true) } }
        }
    }

    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    nonisolated func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    nonisolated func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
}

extension RTCInput: RTCDataChannelDelegate {
    nonisolated func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        Task { @MainActor in
            if channel === dataChannel && dataChannel.readyState == .closed { close(notify: true) }
        }
    }

    nonisolated func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {
        guard !buffer.isBinary, let text = String(data: buffer.data, encoding: .utf8),
              case .rtcProbe(let probe) = WireProtocol.incoming(text), !probe.echo else { return }
        Task { @MainActor in
            guard channel === dataChannel else { return }
            _ = send(.init(.rtcProbe, WireProtocol.Probe(sequence: probe.sequence, echo: true)))
        }
    }
}
