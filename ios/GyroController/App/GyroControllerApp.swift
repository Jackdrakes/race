import SwiftUI

@main
struct GyroControllerApp: App {
    var body: some Scene {
        WindowGroup { ConnectionView().preferredColorScheme(.dark) }
    }
}
