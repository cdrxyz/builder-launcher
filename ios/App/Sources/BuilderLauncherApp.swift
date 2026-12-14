import SwiftUI

@main
struct BuilderLauncherApp: App {
    @StateObject private var store = AppStore()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView(store: store, media: store.media)
                .environment(\.builderTheme, store.theme)
                .preferredColorScheme(store.theme.colorScheme)
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active && store.session?.isSignedIn == true {
                        Task {
                            await store.pullVault(quiet: true)
                        }
                    } else if phase == .inactive || phase == .background {
                        store.flushPendingSave()
                        if phase == .background {
                            store.flushPendingSync()
                        }
                    }
                }
        }
    }
}
