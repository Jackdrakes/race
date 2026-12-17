import Foundation
import SwiftUI

@MainActor
final class ControllerModel: ObservableObject {
    @Published private(set) var game: WireProtocol.GameMode = .maze
    @Published private(set) var throttle = false
    @Published private(set) var brake = false
    @Published var address = ""
    @Published var sessionId = ""
    @Published private(set) var connection: WebSocketService.Status = .disconnected
    @Published private(set) var connectionError: String?
    @Published private(set) var motionError: String?
    @Published private(set) var state: WireProtocol.State?
    @Published private(set) var reading = MotionReading()
    @Published var sensitivity = 1.0 { didSet { motion.sensitivity = sensitivity } }
    @Published var raceSensitivity = RaceSensitivity.standard { didSet { motion.raceSensitivity = raceSensitivity } }
    @Published var deadZone = 0.08 { didSet { motion.deadZone = deadZone } }
    @Published var frequency = 45.0 {
        didSet { if game == .maze { network.frequency = frequency } }
    }
    @Published var raceRate: RaceMotionRate = .standard {
        didSet { if game == .race { applyMotionRate() } }
    }
    @Published var raceSendLimit = 0 {
        didSet { if game == .race { applyMotionRate() } }
    }
    @Published private(set) var measuredMotionRate: MotionRateSample?
    @Published var hapticsEnabled = true { didSet { haptics.enabled = hapticsEnabled } }
    @Published var hapticsIntensity = 0.8 { didSet { haptics.intensity = hapticsIntensity } }

    private let motion = MotionService()
    private let haptics = HapticService()
    private let network = WebSocketService()
    private var needsInitialCalibration = false
    var motionAvailable: Bool { motion.isAvailable }
    var hapticsAvailable: Bool { haptics.supported }

    init() {
        motion.onRate = { [weak self] in self?.measuredMotionRate = $0 }
        motion.onReading = { [weak self] in self?.reading = $0 }
        motion.onError = { [weak self] in self?.motionError = $0 }
        network.readInput = { [weak self] in
            guard let self else { return .neutral }
            var input = self.motion.currentInput
            if self.game == .race {
                input.throttle = self.throttle
                input.brake = self.brake
            }
            return input
        }
        network.onStatus = { [weak self] status in
            guard let self else { return }
            if status == .connected && self.needsInitialCalibration {
                self.calibrate()
                self.needsInitialCalibration = false
            }
            self.connection = status
            if status != .connected { self.releasePedals() }
        }
        network.onError = { [weak self] in self?.connectionError = $0 }
        network.onState = { [weak self] in self?.state = $0 }
        network.onHaptic = { [weak self] in self?.haptics.play($0) }
    }

    func selectGame(_ game: WireProtocol.GameMode) {
        guard self.game != game else { return }
        releasePedals()
        self.game = game
        motion.raceSteering = game == .race
        applyMotionRate()
        needsInitialCalibration = true
        network.selectGame(game)
    }

    private func applyMotionRate() {
        let rate = game == .race ? raceRate : .standard
        let sendRate = raceSendLimit == 0 ? rate.rawValue : min(rate.rawValue, raceSendLimit)
        network.frequency = game == .race ? Double(sendRate) : frequency
        motion.setSamplingRate(rate)
    }

    func setThrottle(_ held: Bool) {
        let next = held && connection == .connected && game == .race
        guard next != throttle else { return }
        throttle = next
        network.sendPedalChange()
    }

    func setBrake(_ held: Bool) {
        let next = held && connection == .connected && game == .race
        guard next != brake else { return }
        brake = next
        network.sendPedalChange()
    }

    func releasePedals() {
        guard throttle || brake else { return }
        throttle = false
        brake = false
        network.sendPedalChange()
    }

    func connect() {
        needsInitialCalibration = true
        network.connect(Pairing(address: address, sessionId: sessionId))
    }
    func disconnect() { network.disconnect() }
    func resetGame() { network.resetGame() }
    func calibrate() { motion.calibrate() }
    func testHaptics() { haptics.test() }
    func setSide(_ side: LandscapeSide) { motion.side = side }

    func scan(_ text: String) {
        guard let pairing = try? JSONDecoder().decode(Pairing.self, from: Data(text.utf8)),
              pairing.url != nil else {
            connectionError = "This QR code is not a supported Gyro pairing code."
            return
        }
        address = pairing.address
        sessionId = pairing.sessionId
        needsInitialCalibration = true
        network.connect(pairing)
    }

    func setActive(_ phase: ScenePhase) {
        if phase != .active { releasePedals() }
        if phase == .active {
            motionError = nil
            motion.start()
            haptics.resume()
            network.setActive(true)
        } else if phase == .background {
            network.setActive(false)
            motion.stop()
            haptics.suspend()
        }
    }
}
