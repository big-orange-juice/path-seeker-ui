import SwiftUI

enum DriverTheme {
    static let deep = Color(red: 0.035, green: 0.18, blue: 0.19)
    static let teal = Color(red: 0.02, green: 0.56, blue: 0.52)
    static let soft = Color(red: 0.91, green: 0.96, blue: 0.94)
}

struct DriverCard<Content: View>: View {
    let content: Content

    init(@ViewBuilder content: () -> Content) {
        self.content = content()
    }

    var body: some View {
        content
            .padding(16)
            .background(.background, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .shadow(color: .black.opacity(0.06), radius: 12, y: 4)
    }
}
