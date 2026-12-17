import Foundation
import XCTest
@testable import GyroController

final class RelayIntegrationTests: XCTestCase {
    @MainActor
    func testControllerExchangesInputResetStateAndHaptics() async throws {
        try await exchange(gameMode: .maze, tilt: .init(pitch: 0.25, roll: -0.42))
    }

    @MainActor
    func testRaceControllerSendsSteeringAndPedals() async throws {
        try await exchange(gameMode: .race, tilt: .init(pitch: 0, roll: 0.7, throttle: true, brake: false))
    }

    @MainActor
    private func exchange(gameMode: WireProtocol.GameMode, tilt: WireProtocol.Input) async throws {
        guard let webOrigin = ProcessInfo.processInfo.environment["GYRO_TEST_WEB_ORIGIN"],
              let endpoint = URL(string: webOrigin + "/api/pairing") else {
            throw XCTSkip("Set TEST_RUNNER_GYRO_TEST_WEB_ORIGIN to a running game server with no game tab open.")
        }

        struct PairingResponse: Decodable {
            let address: String?
            let gameAddress: String
            let sessionId: String
        }

        let (data, _) = try await URLSession.shared.data(from: endpoint)
        let info = try JSONDecoder().decode(PairingResponse.self, from: data)
        let pairing = Pairing(address: info.address ?? info.gameAddress, sessionId: info.sessionId)
        let gamePairing = Pairing(address: info.gameAddress, sessionId: info.sessionId)
        let url = try XCTUnwrap(gamePairing.url)
        let controller = WebSocketService()
        controller.selectGame(gameMode)
        if gameMode == .race { controller.frequency = 120 }
        let game = URLSession.shared.webSocketTask(with: url)
        let stateReceived = expectation(description: "Controller received state")
        let hapticReceived = expectation(description: "Controller received haptic event")
        let motionReceived = expectation(description: "Game received native controller input")
        let resetReceived = expectation(description: "Game received native controller reset")
        let peerLost = expectation(description: "Controller cleared state after game disconnected")

        let state = WireProtocol.State(status: .playing, elapsedTime: 12.4)
        let haptic = WireProtocol.Haptic(effect: gameMode == .race ? .offTrack : .collision, intensity: 0.65, sharpness: 0.5)
        let brakeFeedback = WireProtocol.Haptic(effect: .brake, intensity: 0.4, sharpness: 0.35)
        let brakeReceived = gameMode == .race ? expectation(description: "Controller received brake feedback") : nil
        var didReceiveHaptic = false
        var currentInput = tilt
        controller.readInput = { currentInput }
        controller.onState = { value in
            if value == state { stateReceived.fulfill() }
        }
        controller.onHaptic = { value in
            if value == brakeFeedback {
                brakeReceived?.fulfill()
                return
            }
            XCTAssertEqual(value, haptic)
            didReceiveHaptic = true
            hapticReceived.fulfill()
            controller.resetGame()
        }
        controller.onStatus = { status in
            if status == .waitingForGame && didReceiveHaptic { peerLost.fulfill() }
        }

        func send<T: Codable>(_ message: WireProtocol.Envelope<T>) async throws {
            let data = try JSONEncoder().encode(message)
            try await game.send(.string(String(decoding: data, as: UTF8.self)))
        }

        game.resume()
        let gameTask = Task {
            do {
                try await send(.init(.join, WireProtocol.Join(role: .game, sessionId: pairing.sessionId, game: gameMode)))
                var motionSeen = false
                var awaitingRelease = false
                while !Task.isCancelled {
                    guard case .string(let frame) = try await game.receive() else { continue }
                    let data = Data(frame.utf8)
                    let header = try JSONDecoder().decode(WireProtocol.Header.self, from: data)
                    switch header.type {
                    case .ready:
                        try await send(.init(.state, state))
                        controller.connect(pairing)
                    case .input where !motionSeen:
                        motionSeen = true
                        let message = try JSONDecoder().decode(WireProtocol.Envelope<WireProtocol.Input>.self, from: data)
                        XCTAssertEqual(message.payload, tilt)
                        XCTAssertEqual(message.sequence, 0)
                        motionReceived.fulfill()
                        if gameMode == .race {
                            currentInput.throttle = false
                            awaitingRelease = true
                            controller.sendPedalChange()
                        } else {
                            try await send(.init(.haptic, haptic))
                        }
                    case .input where awaitingRelease:
                        let message = try JSONDecoder().decode(WireProtocol.Envelope<WireProtocol.Input>.self, from: data)
                        guard message.payload.throttle == false else { continue }
                        XCTAssertEqual(message.payload.roll, tilt.roll)
                        awaitingRelease = false
                        try await send(.init(.haptic, brakeFeedback))
                        try await send(.init(.haptic, haptic))
                    case .command:
                        let message = try JSONDecoder().decode(WireProtocol.Envelope<WireProtocol.Command>.self, from: data)
                        XCTAssertEqual(message.payload.action, .reset)
                        resetReceived.fulfill()
                        game.cancel(with: .goingAway, reason: nil)
                        return
                    default: break
                    }
                }
            } catch {
                if !Task.isCancelled { XCTFail("Relay fixture error: \(error)") }
            }
        }
        defer {
            controller.onStatus = nil
            controller.disconnect()
            gameTask.cancel()
            game.cancel(with: .goingAway, reason: nil)
        }
        await fulfillment(of: [stateReceived, hapticReceived, motionReceived, resetReceived, peerLost] + [brakeReceived].compactMap { $0 }, timeout: 10)
    }
}
