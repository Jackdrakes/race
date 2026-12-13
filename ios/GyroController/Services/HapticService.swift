import CoreHaptics
import Foundation

@MainActor
final class HapticService {
    let supported = CHHapticEngine.capabilitiesForHardware().supportsHaptics
    var enabled = true
    var intensity = 0.8
    private var engine: CHHapticEngine?
    private var running = false
    private var active = false
    private var lastCollision = -Double.infinity
    private var lastBrake = -Double.infinity

    func resume() {
        active = true
        guard supported, enabled else { return }
        _ = try? prepare()
    }

    func suspend() {
        active = false
        running = false
        let previous = engine
        engine = nil
        previous?.stop(completionHandler: nil)
    }

    private func prepare() throws -> CHHapticEngine {
        if engine == nil {
            let created = try CHHapticEngine()
            created.playsHapticsOnly = true
            created.isAutoShutdownEnabled = true
            created.stoppedHandler = { [weak self, weak created] _ in
                Task { @MainActor in
                    if self?.engine === created { self?.running = false }
                }
            }
            created.resetHandler = { [weak self, weak created] in
                Task { @MainActor in
                    guard let self, self.engine === created else { return }
                    self.running = false
                    if self.active && self.enabled { _ = try? self.prepare() }
                }
            }
            engine = created
        }
        guard let engine else { throw CancellationError() }
        if !running {
            try engine.start()
            running = true
        }
        return engine
    }

    func play(_ event: WireProtocol.Haptic) {
        guard supported, enabled, active else { return }
        let level = WireProtocol.unit(event.intensity * intensity)
        guard level > 0 else { return }
        let sharpness = WireProtocol.unit(event.sharpness)
        let events: [CHHapticEvent]
        switch event.effect {
        case .collision:
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastCollision >= 0.12 else { return }
            lastCollision = now
            events = [pulse(level, sharpness, at: 0)]
        case .brake:
            let now = ProcessInfo.processInfo.systemUptime
            guard now - lastBrake >= 0.10 else { return }
            lastBrake = now
            events = [pulse(level, sharpness, at: 0)]
        case .offTrack:
            events = [pulse(level, sharpness, at: 0),
                      pulse(level * 0.72, sharpness, at: 0.055),
                      pulse(level * 0.48, sharpness, at: 0.11)]
        case .exit:
            events = [pulse(level * 0.55, sharpness * 0.6, at: 0),
                      pulse(level * 0.76, sharpness * 0.82, at: 0.11),
                      pulse(level, sharpness, at: 0.24)]
        case .reset:
            events = [pulse(level, sharpness, at: 0), pulse(level * 0.5, sharpness * 0.55, at: 0.085)]
        }
        do {
            let engine = try prepare()
            let pattern = try CHHapticPattern(events: events, parameters: [])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            running = false
        }
    }

    func test() {
        play(.init(effect: .collision, intensity: 0.72, sharpness: 0.62))
    }

    private func pulse(_ intensity: Double, _ sharpness: Double, at time: TimeInterval) -> CHHapticEvent {
        CHHapticEvent(eventType: .hapticTransient, parameters: [
            .init(parameterID: .hapticIntensity, value: Float(intensity)),
            .init(parameterID: .hapticSharpness, value: Float(sharpness))
        ], relativeTime: time)
    }
}
