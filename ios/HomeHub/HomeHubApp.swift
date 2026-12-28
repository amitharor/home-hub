import SwiftUI
import UserNotifications
import BackgroundTasks
import AppIntents

@main
struct HomeHubApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate
    var body: some Scene {
        WindowGroup { RootView() }
            .backgroundTask(.appRefresh(BackgroundRefresh.id)) {
                BackgroundRefresh.schedule()
                await Store.shared.backgroundRefresh()
            }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    // Show alerts even while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}

/// Asks iOS to wake the app now and then. iOS decides when that actually happens.
enum BackgroundRefresh {
    static let id = "world.amits.homehub.refresh"

    static func schedule() {
        let request = BGAppRefreshTaskRequest(identifier: id)
        request.earliestBeginDate = .now.addingTimeInterval(3600)
        try? BGTaskScheduler.shared.submit(request)
    }
}

/// One Shortcuts action for every battery, for people who want to pick the times.
struct RefreshBatteries: AppIntent {
    static let title: LocalizedStringResource = "Refresh batteries"

    @MainActor
    func perform() async throws -> some IntentResult {
        await Store.shared.backgroundRefresh()
        return .result()
    }
}
