import SwiftUI

@main
@MainActor
struct DriverIOSApp: App {
    @StateObject private var state = DriverAppState()

    var body: some Scene {
        WindowGroup {
            Group {
                if state.isLoggedIn { DriverConsoleView(state: state) }
                else { DriverLoginView(state: state) }
            }
            .tint(DriverTheme.teal)
            .preferredColorScheme(.light)
        }
    }
}
