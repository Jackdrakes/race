import CoreMotion
import Foundation
import simd

enum LandscapeSide {
    case bottomOnLeft, bottomOnRight
}

struct MotionReading {
    var pitchDegrees = 0.0
    var rollDegrees = 0.0
    var input = WireProtocol.Input.neutral
}

struct MotionFilter {
    var sensitivity = 1.0
    var deadZone = 0.08
    var raceSteering = false
    private(set) var reading = MotionReading()
    private var neutral: simd_quatd?
    private var latest: simd_quatd?
    private var neutralGravity = SIMD3<Double>.zero
    private var latestGravity = SIMD3<Double>.zero
    private var side: LandscapeSide?

    mutating func calibrate() {
        neutral = latest
        neutralGravity = latestGravity
        reading = MotionReading()
    }

    mutating func clear() {
        neutral = nil
        latest = nil
        neutralGravity = .zero
        latestGravity = .zero
        side = nil
        reading = MotionReading()
    }

    mutating func process(_ quaternion: simd_quatd, gravity: SIMD3<Double>, side: LandscapeSide, dt: Double) -> MotionReading {
        latest = quaternion
        latestGravity = gravity
        if neutral == nil || side != self.side { calibrate() }
        self.side = side
        guard let neutral else { return reading }
        // Core Motion attitude maps reference axes into device axes.
        let relative = simd_normalize(quaternion * neutral.inverse)
        let worldDown = SIMD3<Double>(0, 0, -1)
        let down = relative.act(worldDown)
        // With the phone’s bottom edge on the right, device +X points up the screen.
        let sign = side == .bottomOnRight ? 1.0 : -1.0
        // Map the relative rotation to steering toward the lowered screen edge.
        let pitch = atan2(-sign * down.x, hypot(down.y, down.z)) * 180 / .pi
        let roll: Double
        if raceSteering {
            // Positive input means gravity points farther toward the right edge of the screen.
            let currentRoll = atan2(-sign * gravity.y, hypot(gravity.x, gravity.z))
            let neutralRoll = atan2(-sign * neutralGravity.y, hypot(neutralGravity.x, neutralGravity.z))
            roll = (currentRoll - neutralRoll) * 180 / .pi
        } else {
            roll = atan2(sign * down.y, hypot(down.x, down.z)) * 180 / .pi
        }
        let interval = min(0.1, max(0, dt))
        let blend = 1 - exp(-interval * 18)
        let rollRate = raceSteering ? min(110, 37 + abs(roll - reading.rollDegrees) * 5) : 18
        let rollBlend = 1 - exp(-interval * rollRate)
        reading.pitchDegrees += (pitch - reading.pitchDegrees) * blend
        reading.rollDegrees += (roll - reading.rollDegrees) * rollBlend
        reading.input = .init(pitch: normalized(reading.pitchDegrees), roll: normalized(reading.rollDegrees, fullTilt: raceSteering ? 24 : 25))
        return reading
    }

    private func normalized(_ degrees: Double, fullTilt: Double = 25) -> Double {
        let scaled = degrees * min(2.5, max(0.5, sensitivity)) / fullTilt
        let threshold = min(0.3, max(0, deadZone))
        let amplitude = WireProtocol.unit((abs(scaled) - threshold) / (1 - threshold))
        return scaled < 0 ? -amplitude : amplitude
    }
}

enum RaceMotionRate: Int, CaseIterable {
    case standard = 60
    case high = 120
}

struct MotionRateSample {
    let hertz: Double
    let p95GapMilliseconds: Double
}

struct MotionRateMeter {
    private var previous: TimeInterval?
    private var gaps: [TimeInterval] = []
    private var duration: TimeInterval = 0

    mutating func record(_ timestamp: TimeInterval) -> MotionRateSample? {
        guard timestamp.isFinite else { return nil }
        guard let previous else {
            self.previous = timestamp
            return nil
        }
        let gap = timestamp - previous
        guard gap > 0 else { return nil }
        self.previous = timestamp
        gaps.append(gap)
        duration += gap
        guard duration >= 1 else { return nil }
        let ordered = gaps.sorted()
        let p95 = ordered[Int(ceil(Double(ordered.count) * 0.95)) - 1]
        let reading = MotionRateSample(hertz: Double(gaps.count) / duration, p95GapMilliseconds: p95 * 1000)
        gaps.removeAll(keepingCapacity: true)
        duration = 0
        return reading
    }
}

@MainActor
final class MotionService {
    private let manager = CMMotionManager()
    private var filter = MotionFilter()
    private(set) var sampleTimestamp: TimeInterval?
    private var rateMeter = MotionRateMeter()
    private var streamID = 0
    private var samplingRate = RaceMotionRate.standard
    private var receivedAt: TimeInterval?
    private var lastDisplayAt = -Double.infinity
    private(set) var reading = MotionReading()
    var side: LandscapeSide = .bottomOnLeft
    var onRate: ((MotionRateSample?) -> Void)?
    var onSample: (() -> Void)?
    var onReading: ((MotionReading) -> Void)?
    var onError: ((String) -> Void)?
    var isAvailable: Bool { manager.isDeviceMotionAvailable }
    var sensitivity: Double {
        get { filter.sensitivity }
        set { filter.sensitivity = newValue }
    }
    var deadZone: Double {
        get { filter.deadZone }
        set { filter.deadZone = newValue }
    }

    var raceSteering: Bool {
        get { filter.raceSteering }
        set { filter.raceSteering = newValue }
    }

    var currentInput: WireProtocol.Input {
        let timeout = raceSteering ? 0.10 : 0.25
        guard let receivedAt, ProcessInfo.processInfo.systemUptime - receivedAt < timeout else { return .neutral }
        return reading.input
    }

    func setSamplingRate(_ rate: RaceMotionRate) {
        guard rate != samplingRate else { return }
        samplingRate = rate
        guard manager.isDeviceMotionActive else { return }
        stopSampling()
        start()
    }

    func start() {
        guard isAvailable, !manager.isDeviceMotionActive else { return }
        streamID += 1
        let currentStream = streamID
        manager.deviceMotionUpdateInterval = 1 / Double(samplingRate.rawValue)
        manager.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: .main) { [weak self] motion, error in
            MainActor.assumeIsolated {
                guard let self, self.streamID == currentStream, self.manager.isDeviceMotionActive else { return }
                guard let motion else {
                    if let error { self.onError?(error.localizedDescription) }
                    return
                }
                let timestamp = motion.timestamp
                guard timestamp.isFinite, timestamp > (self.sampleTimestamp ?? -.infinity) else { return }
                let measurement = self.rateMeter.record(timestamp)
                let attitude = motion.attitude.quaternion
                let quaternion = simd_quatd(ix: attitude.x, iy: attitude.y, iz: attitude.z, r: attitude.w)
                let gravity = SIMD3(motion.gravity.x, motion.gravity.y, motion.gravity.z)
                let dt = self.sampleTimestamp.map { timestamp - $0 } ?? self.manager.deviceMotionUpdateInterval
                self.sampleTimestamp = timestamp
                let now = ProcessInfo.processInfo.systemUptime
                self.receivedAt = now
                self.reading = self.filter.process(quaternion, gravity: gravity, side: self.side, dt: dt)
                self.onSample?()
                if let measurement { self.onRate?(measurement) }
                if now - self.lastDisplayAt >= 1.0 / 20.0 {
                    self.lastDisplayAt = now
                    self.onReading?(self.reading)
                }
            }
        }
    }

    func calibrate() {
        filter.calibrate()
        reading = MotionReading()
        onReading?(reading)
    }

    func stop() {
        stopSampling()
        filter.clear()
        reading = MotionReading()
        onReading?(reading)
    }

    private func stopSampling() {
        streamID += 1
        manager.stopDeviceMotionUpdates()
        sampleTimestamp = nil
        receivedAt = nil
        rateMeter = MotionRateMeter()
        lastDisplayAt = -Double.infinity
        onRate?(nil)
    }
}
