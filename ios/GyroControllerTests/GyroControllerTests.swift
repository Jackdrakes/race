import simd
import XCTest
@testable import GyroController

final class GyroControllerTests: XCTestCase {
    func testInputCadenceKeepsItsPhaseAndSkipsMissedTicks() {
        let deadline = ContinuousClock().now
        let interval = Duration.milliseconds(16)
        let slightlyLate = deadline.advanced(by: .milliseconds(3))
        XCTAssertEqual(ControllerInputCadence.nextDeadline(deadline, now: slightlyLate, interval: interval),
                       deadline.advanced(by: interval))
        let stalled = deadline.advanced(by: .milliseconds(140))
        XCTAssertEqual(ControllerInputCadence.nextDeadline(deadline, now: stalled, interval: interval),
                       stalled.advanced(by: interval))
    }

    func testRaceSensitivityKeepsTheDefaultAndIncreasesResponseAcrossTheScale() {
        let attitude = simd_quatd(real: 1, imag: .zero)
        let neutral = SIMD3<Double>(0, 0, -1)
        let angle = Double.pi / 15
        func roll(_ setting: Double, tilt: Double) -> Double {
            var filter = MotionFilter()
            filter.raceSteering = true
            filter.raceSensitivity = setting
            filter.sensitivity = 2.5
            _ = filter.process(attitude, gravity: neutral, side: .bottomOnRight, dt: 0.1)
            let gravity = SIMD3(0, -sin(tilt), -cos(tilt))
            return filter.process(attitude, gravity: gravity, side: .bottomOnRight, dt: 0.1).input.roll
        }

        let standard = roll(15, tilt: angle)
        let previous = (12 * (1 - exp(-0.1 * 97)) / 24 - 0.08) / 0.92
        XCTAssertEqual(standard, previous, accuracy: 0.0001)
        XCTAssertLessThan(roll(10, tilt: angle), standard)
        XCTAssertGreaterThan(roll(20, tilt: angle), standard)
        XCTAssertEqual(roll(20, tilt: -angle), -roll(20, tilt: angle), accuracy: 0.0001)
    }

    func testPairingValidatesAndNormalizesManualAddress() {
        let pairing = Pairing(address: " 192.168.1.8:8787 ", sessionId: "ABCDEF123456 ")
        XCTAssertEqual(pairing.url?.absoluteString, "ws://192.168.1.8:8787/socket")
        XCTAssertEqual(pairing.sessionId, "abcdef123456")
        XCTAssertNil(Pairing(address: "https://example.com", sessionId: pairing.sessionId).url)
        XCTAssertNil(Pairing(address: "ws://host:8787/wrong", sessionId: pairing.sessionId).url)
        XCTAssertNil(Pairing(address: "ws://host:8787", sessionId: "not-a-code").url)
    }

    func testProtocolRejectsUnknownVersionAndClampsEffects() {
        let bad = #"{"version":2,"type":"session.ready","payload":{"peerConnected":true}}"#
        XCTAssertNil(WireProtocol.incoming(bad))
        let invalidEffect = #"{"version":1,"type":"haptic.play","payload":{"effect":"invalid","intensity":1,"sharpness":1}}"#
        XCTAssertNil(WireProtocol.incoming(invalidEffect))
        let raw = #"{"version":1,"type":"haptic.play","payload":{"effect":"collision","intensity":8,"sharpness":-2}}"#
        guard case .haptic(let haptic) = WireProtocol.incoming(raw) else { return XCTFail("Missing haptic") }
        XCTAssertEqual(haptic, .init(effect: .collision, intensity: 1, sharpness: 0))
    }

    func testLandscapeCalibrationAndDirection() {
        let identity = simd_quatd(real: 1, imag: .zero)
        let angle = Double.pi / 9
        for (side, direction) in [(LandscapeSide.bottomOnRight, 1.0), (.bottomOnLeft, -1.0)] {
            let forward = simd_quatd(angle: direction * angle, axis: SIMD3(0, 1, 0))
            let right = simd_quatd(angle: direction * angle, axis: SIMD3(1, 0, 0))
            var filter = MotionFilter()

            for (rotation, expectedPitch, expectedRoll) in [
                (forward, 1.0, 0.0), (forward.inverse, -1.0, 0.0),
                (right, 0.0, 1.0), (right.inverse, 0.0, -1.0)
            ] {
                filter.clear()
                XCTAssertEqual(filter.process(identity, gravity: SIMD3(0, 0, -1), side: side, dt: 0.1).input, .neutral)
                let reading = filter.process(rotation, gravity: SIMD3(0, 0, -1), side: side, dt: 0.1)
                XCTAssertEqual(reading.input.pitch, expectedPitch * 0.64, accuracy: 0.02)
                XCTAssertEqual(reading.input.roll, expectedRoll * 0.64, accuracy: 0.02)
                XCTAssertEqual(reading.pitchDegrees, expectedPitch * 16.7, accuracy: 0.1)
                XCTAssertEqual(reading.rollDegrees, expectedRoll * 16.7, accuracy: 0.1)
                filter.calibrate()
                XCTAssertEqual(filter.process(rotation, gravity: SIMD3(0, 0, -1), side: side, dt: 0.1).input, .neutral)
            }
        }
    }

    func testMotionRateMeterMeasuresDeliveredSamplesAndIgnoresDuplicates() {
        for rate in [60.0, 100.0, 120.0] {
            var meter = MotionRateMeter()
            var measurement: MotionRateSample?
            for index in 0...Int(rate * 1.2) {
                let timestamp = Double(index) / rate
                if let result = meter.record(timestamp) { measurement = result }
                XCTAssertNil(meter.record(timestamp))
                XCTAssertNil(meter.record(timestamp - 0.001))
            }
            XCTAssertEqual(measurement?.hertz ?? 0, rate, accuracy: 0.1)
            XCTAssertEqual(measurement?.p95GapMilliseconds ?? 0, 1000 / rate, accuracy: 0.1)
        }
    }

    func testMotionRateMeterIncludesSensorStalls() {
        var meter = MotionRateMeter()
        XCTAssertNil(meter.record(0))
        for index in 1...5 { XCTAssertNil(meter.record(Double(index) / 10)) }
        let result = meter.record(1.1)
        XCTAssertEqual(result?.hertz ?? 0, 6.0 / 1.1, accuracy: 0.01)
        XCTAssertEqual(result?.p95GapMilliseconds ?? 0, 600, accuracy: 0.01)
    }

    func testRaceRollRespondsToBothTiltDirectionsOnTheFirstSample() {
        let identity = simd_quatd(real: 1, imag: .zero)
        let tilt = simd_quatd(angle: .pi / 12, axis: SIMD3(1, 0, 0))
        var maze = MotionFilter()
        var race = MotionFilter()
        race.raceSteering = true

        _ = maze.process(identity, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 1 / 60)
        _ = race.process(identity, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 1 / 60)
        let mazeTurn = maze.process(tilt, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 1 / 60)
        let raceTurn = race.process(identity, gravity: tilt.act(SIMD3(0, 0, -1)), side: .bottomOnRight, dt: 1 / 60)
        XCTAssertLessThan(raceTurn.input.roll, -max(0.43, 2 * mazeTurn.input.roll))
        XCTAssertGreaterThan(race.process(identity, gravity: tilt.inverse.act(SIMD3(0, 0, -1)), side: .bottomOnRight, dt: 1 / 60).input.roll, 0.35)
    }

    func testRaceSteersTowardTheLoweredEdgeWithTheScreenUpright() {
        for (side, sign) in [(LandscapeSide.bottomOnRight, 1.0), (.bottomOnLeft, -1.0)] {
            let attitude = simd_quatd(real: 1, imag: .zero)
            let neutral = SIMD3(-sign, 0, 0)
            let right = SIMD3(-sign * cos(.pi / 12), -sign * sin(.pi / 12), 0)
            let left = SIMD3(right.x, -right.y, 0)
            var race = MotionFilter()
            race.raceSteering = true
            XCTAssertEqual(race.process(attitude, gravity: neutral, side: side, dt: 1 / 60).input, .neutral)
            XCTAssertGreaterThan(race.process(attitude, gravity: right, side: side, dt: 1 / 60).input.roll, 0.43)
            XCTAssertLessThan(race.process(attitude, gravity: left, side: side, dt: 1 / 60).input.roll, -0.35)
        }
    }

    func testDeadZoneAndSensitivityStayBounded() {
        var filter = MotionFilter()
        let identity = simd_quatd(real: 1, imag: .zero)
        _ = filter.process(identity, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 0.1)
        let roll = simd_quatd(angle: .pi / 180, axis: SIMD3(1, 0, 0))
        XCTAssertEqual(filter.process(roll, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 0.1).input, .neutral)
        filter.sensitivity = 2.5
        let largerRoll = simd_quatd(angle: .pi / 3, axis: SIMD3(1, 0, 0))
        XCTAssertEqual(filter.process(largerRoll, gravity: SIMD3(0, 0, -1), side: .bottomOnRight, dt: 0.1).input.roll, 1)
    }
}
