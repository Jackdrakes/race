import SwiftUI
import UIKit

private let accent = Color(red: 0.81, green: 0.95, blue: 0.64)
private let panel = Color(red: 0.115, green: 0.135, blue: 0.115)

struct ConnectionView: View {
    @StateObject private var model = ControllerModel()
    @Environment(\.scenePhase) private var phase
    @State private var scanning = false
    @State private var cameraError: String?
    @State private var showingSettings = false
    @FocusState private var editing: Bool

    var body: some View {
        VStack(spacing: 10) {
            header
            Picker("Game", selection: Binding(get: { model.game }, set: model.selectGame)) {
                Text("Maze").tag(WireProtocol.GameMode.maze)
                Text("Race").tag(WireProtocol.GameMode.race)
            }
            .pickerStyle(.segmented)
            .accessibilityIdentifier("game-tabs")
            if model.connection != .disconnected && model.game == .race {
                raceController
                Spacer(minLength: 0)
            } else {
                ScrollView {
                    if model.connection == .disconnected { pairing }
                    else { controller }
                }
                .scrollIndicators(.hidden)
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .background {
            Color(red: 0.07, green: 0.085, blue: 0.073).ignoresSafeArea()
            LandscapeReader(onChange: model.setSide).allowsHitTesting(false)
        }
        .tint(accent)
        .onChange(of: phase, initial: true) { _, next in model.setActive(next) }
        .onChange(of: phase == .active && model.connection == .connected, initial: true) { _, keepAwake in
            UIApplication.shared.isIdleTimerDisabled = keepAwake
        }
        .onDisappear {
            model.releasePedals()
            UIApplication.shared.isIdleTimerDisabled = false
        }
        .sheet(isPresented: $scanning) { scanner }
        .sheet(isPresented: $showingSettings) { settingsSheet }
        .alert("Camera unavailable", isPresented: Binding(get: { cameraError != nil }, set: { if !$0 { cameraError = nil } })) {
            Button("OK", role: .cancel) { cameraError = nil }
        } message: { Text(cameraError ?? "") }
    }

    private var header: some View {
        HStack(spacing: 9) {
            Image(systemName: "gyroscope")
                .font(.title3.weight(.medium))
                .foregroundStyle(accent)
                .padding(7)
                .background(accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 9))
            Text("GYRO").font(.headline.monospaced().weight(.bold)).tracking(3)
            Text("Controller").font(.subheadline).foregroundStyle(.secondary)
            Spacer(minLength: 6)
            Label(model.connection.label, systemImage: "circle.fill")
                .font(.caption.weight(.semibold))
                .foregroundStyle(model.connection == .connected ? accent : Color.secondary)
                .accessibilityIdentifier("connection-status")
            if model.connection != .disconnected {
                Button("Disconnect", action: model.disconnect)
                    .buttonStyle(.bordered)
            }
        }
    }

    private var pairing: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 9) {
                Text("Pair your iPhone").font(.title2.weight(.bold))
                Text(model.game == .maze ? "Open Marble Maze on your Mac and join the same Wi-Fi network." : "Open Race Lab on your Mac. Scan its Controller QR on the same Wi-Fi network.")
                    .font(.subheadline).foregroundStyle(.secondary)
                Button { scanning = true } label: {
                    Label("Scan QR code", systemImage: "qrcode.viewfinder")
                }
                .buttonStyle(.borderedProminent)
                .foregroundStyle(.black)
                Button("Test haptics", action: model.testHaptics)
                    .buttonStyle(.bordered)
                    .disabled(!model.hapticsAvailable || !model.hapticsEnabled)
                if !model.hapticsAvailable {
                    Text("Haptics unavailable on this device").font(.caption).foregroundStyle(.secondary)
                }
            }
            .card()
            VStack(alignment: .leading, spacing: 8) {
                Text("Manual pairing").font(.headline)
                TextField("Server address", text: $model.address, prompt: Text("ws://192.168.1.10:8787/socket"))
                    .keyboardType(.URL)
                    .accessibilityIdentifier("server-address")
                TextField("Session code", text: $model.sessionId)
                    .accessibilityIdentifier("session-code")
                Button("Connect") { editing = false; model.connect() }
                    .buttonStyle(.borderedProminent)
                    .foregroundStyle(.black)
                if let error = model.connectionError {
                    Text(error).font(.caption).foregroundStyle(.orange)
                }
            }
            .textFieldStyle(.roundedBorder)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .focused($editing)
            .onSubmit { editing = false; model.connect() }
            .card()
        }
        .padding(.bottom, 4)
    }

    private var controller: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text("Board orientation").font(.headline)
                    Spacer()
                    Button("Calibrate", action: model.calibrate)
                        .buttonStyle(.bordered)
                        .disabled(!model.motionAvailable)
                }
                BoardIndicator(reading: model.reading)
                    .frame(height: 108)
                HStack {
                    reading("Pitch", degrees: model.reading.pitchDegrees)
                    Spacer()
                    reading("Roll", degrees: model.reading.rollDegrees)
                }
                if !model.motionAvailable || model.motionError != nil {
                    Text(model.motionError ?? "Motion sensors unavailable")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            .card()
            VStack(alignment: .leading, spacing: 9) {
                HStack {
                    Text(gameLabel).font(.headline)
                    Spacer()
                    Text(gameTime).font(.title3.monospacedDigit().weight(.semibold))
                        .foregroundStyle(accent)
                        .accessibilityLabel(model.state == nil ? "Elapsed game time unavailable" : "Elapsed game time " + gameTime)
                }
                if let error = model.connectionError {
                    Text(error).font(.caption).foregroundStyle(.orange)
                }
                slider("Sensitivity", value: $model.sensitivity, range: 0.5...2.5, display: String(format: "%.1f×", model.sensitivity))
                HStack {
                    Button("Reset game", action: model.resetGame)
                        .buttonStyle(.bordered)
                        .disabled(model.connection != .connected)
                    Spacer(minLength: 3)
                    Button { showingSettings = true } label: {
                        Label("Settings", systemImage: "slider.horizontal.3")
                    }
                    .buttonStyle(.bordered)
                }
            }
            .card()
        }
        .padding(.bottom, 4)
    }

    private var raceController: some View {
        HStack(alignment: .center, spacing: 12) {
            pedal("Brake / Reverse", icon: "arrow.down", color: .orange, held: model.brake, update: model.setBrake)
                .frame(minWidth: 95, idealWidth: 130, maxWidth: 165)

            VStack(alignment: .leading, spacing: 7) {
                HStack {
                    Text(gameLabel).font(.headline)
                    Spacer()
                    Text(gameTime).font(.body.monospacedDigit())
                }
                BoardIndicator(reading: model.reading)
                    .frame(height: 49)
                HStack(spacing: 5) {
                    Button("Calibrate", action: model.calibrate)
                        .disabled(!model.motionAvailable)
                    Spacer(minLength: 3)
                    Button("Restart", action: model.resetGame)
                        .disabled(model.connection != .connected)
                    Button { showingSettings = true } label: {
                        Image(systemName: "gearshape")
                    }
                    .accessibilityLabel("Settings")
                }
                .buttonStyle(.bordered)
                Text(model.connectionError ?? model.motionError
                     ?? (model.motionAvailable ? "Tilt to steer. Hold brake at a stop to reverse." : "Motion sensors unavailable"))
                    .font(.caption)
                    .foregroundStyle(model.connectionError == nil ? Color.secondary : Color.orange)
            }
            .card()

            pedal("Accelerate", icon: "arrow.up", color: accent, held: model.throttle, update: model.setThrottle)
                .frame(minWidth: 95, idealWidth: 130, maxWidth: 165)
        }
        .onDisappear { model.releasePedals() }
    }

    private func pedal(_ name: String, icon: String, color: Color, held: Bool, update: @escaping (Bool) -> Void) -> some View {
        Button {} label: {
            VStack(spacing: 5) {
                Image(systemName: icon).font(.headline)
                Text(name).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center)
            }
            .foregroundStyle(held ? Color.black : color)
            .frame(maxWidth: .infinity, minHeight: 110)
            .background(held ? color : color.opacity(0.15), in: RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(PedalStyle(update: update))
        .disabled(model.connection != .connected || phase != .active)
        .accessibilityHint("Press and hold")
    }

    private var gameLabel: String {
        switch model.state?.status {
        case .ready: "Ready"
        case .playing: "In play"
        case .completed: model.game == .race ? "Race complete" : "Maze cleared"
        case nil:
            switch model.connection {
            case .connected: "Syncing game…"
            case .waitingForGame: "Waiting for game"
            case .connecting, .reconnecting, .disconnected: "Game unavailable"
            }
        }
    }

    private var gameTime: String {
        guard let state = model.state else { return "––:––.–" }
        let tenths = Int(state.elapsedTime * 10)
        return String(format: "%02d:%02d.%d", tenths / 600, tenths / 10 % 60, tenths % 10)
    }

    private func reading(_ name: String, degrees: Double) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(name).font(.caption).foregroundStyle(.secondary)
            Text(degrees, format: .number.precision(.fractionLength(1)).sign(strategy: .always()))
                .font(.body.monospacedDigit()) + Text("°").font(.caption)
        }
        .accessibilityElement(children: .combine)
    }

    private func slider(_ name: String, value: Binding<Double>, range: ClosedRange<Double>, display: String,
                        step: Double? = nil) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            HStack {
                Text(name)
                Spacer()
                Text(display).monospacedDigit().foregroundStyle(accent)
            }
            .font(.caption.weight(.semibold))
            if let step {
                Slider(value: value, in: range, step: step) { Text(name) }
            } else {
                Slider(value: value, in: range) { Text(name) }
            }
        }
    }

    private var settingsSheet: some View {
        NavigationStack {
            ScrollView {
                HStack(alignment: .top, spacing: 14) {
                    VStack(alignment: .leading, spacing: 10) {
                        if model.game == .race {
                            slider("Sensitivity", value: $model.raceSensitivity, range: RaceSensitivity.range,
                                   display: String(Int(model.raceSensitivity)), step: 1)
                        } else {
                            slider("Sensitivity", value: $model.sensitivity, range: 0.5...2.5,
                                   display: String(format: "%.1f×", model.sensitivity))
                        }
                        slider("Dead zone", value: $model.deadZone, range: 0...0.3, display: "\(Int(model.deadZone * 100))%")
                        if model.game == .race {
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Race motion rate").font(.caption.weight(.semibold))
                                Picker("Race motion rate", selection: $model.raceRate) {
                                    ForEach(RaceMotionRate.allCases, id: \.self) { rate in
                                        Text("\(rate.rawValue) Hz").tag(rate)
                                    }
                                }
                                .pickerStyle(.segmented)
                                Picker("Send limit", selection: $model.raceSendLimit) {
                                    Text("Match sensor").tag(0)
                                    Text("60 Hz").tag(60)
                                    Text("100 Hz").tag(100)
                                }
                                if !model.motionAvailable {
                                    Text("Motion sensors unavailable")
                                } else if let rate = model.measuredMotionRate {
                                    Text("Sensor: \(rate.hertz, format: .number.precision(.fractionLength(1))) Hz")
                                    Text("95th percentile gap: \(rate.p95GapMilliseconds, format: .number.precision(.fractionLength(1))) ms")
                                } else {
                                    Text("Measuring sensor rate…")
                                }
                            }
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        } else {
                            slider("Send rate", value: $model.frequency, range: 15...60, display: "\(Int(model.frequency)) Hz")
                        }
                    }.card()
                    VStack(alignment: .leading, spacing: 8) {
                        Toggle("Haptics", isOn: $model.hapticsEnabled).disabled(!model.hapticsAvailable)
                        slider("Intensity", value: $model.hapticsIntensity, range: 0...1,
                               display: "\(Int(model.hapticsIntensity * 100))%")
                            .disabled(!model.hapticsAvailable || !model.hapticsEnabled)
                        Button("Test haptics", action: model.testHaptics)
                            .buttonStyle(.bordered)
                            .disabled(!model.hapticsAvailable || !model.hapticsEnabled)
                        if !model.hapticsAvailable {
                            Text("Native haptics require compatible hardware.").font(.caption).foregroundStyle(.secondary)
                        }
                    }.card()
                }
                .padding()
            }
            .navigationTitle("Controller settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showingSettings = false } } }
        }
    }

    private var scanner: some View {
        ZStack(alignment: .topLeading) {
            QRScanner { code in
                scanning = false
                model.scan(code)
            } onFailure: { error in
                scanning = false
                cameraError = error
            }
            .ignoresSafeArea()
            VStack {
                Button("Cancel") { scanning = false }
                    .buttonStyle(.borderedProminent)
                    .foregroundStyle(.black)
                Spacer()
            }
            .padding()
            RoundedRectangle(cornerRadius: 13)
                .strokeBorder(accent, lineWidth: 2)
                .frame(width: 146, height: 146)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }
}

private struct PedalStyle: ButtonStyle {
    let update: (Bool) -> Void

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .onChange(of: configuration.isPressed) { _, held in update(held) }
            .onDisappear { update(false) }
    }
}

private struct BoardIndicator: View {
    let reading: MotionReading

    var body: some View {
        GeometryReader { geometry in
            let x = reading.input.roll * Double(geometry.size.width) * 0.30
            let y = -reading.input.pitch * Double(geometry.size.height) * 0.32
            ZStack {
                RoundedRectangle(cornerRadius: 15).fill(Color.black.opacity(0.25))
                RoundedRectangle(cornerRadius: 15).strokeBorder(accent.opacity(0.25))
                Path { path in
                    let center = CGPoint(x: geometry.size.width / 2, y: geometry.size.height / 2)
                    path.move(to: CGPoint(x: 14, y: center.y))
                    path.addLine(to: CGPoint(x: geometry.size.width - 14, y: center.y))
                    path.move(to: CGPoint(x: center.x, y: 11))
                    path.addLine(to: CGPoint(x: center.x, y: geometry.size.height - 11))
                }.stroke(accent.opacity(0.2), style: StrokeStyle(lineWidth: 1, dash: [4, 5]))
                Circle().fill(accent)
                    .frame(width: 14, height: 14)
                    .shadow(color: accent.opacity(0.4), radius: 7)
                    .offset(x: x, y: y)
            }
        }
        .accessibilityHidden(true)
    }
}

private extension View {
    func card() -> some View {
        padding(12)
            .frame(maxWidth: .infinity, alignment: .topLeading)
            .background(panel, in: RoundedRectangle(cornerRadius: 15))
            .overlay { RoundedRectangle(cornerRadius: 15).strokeBorder(Color.white.opacity(0.08)) }
    }
}
