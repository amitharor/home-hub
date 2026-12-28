import UserNotifications

/// Reading needs the app open, so alerts are also booked ahead from each battery's drain rate.
enum Alerts {
    static func schedule(_ batteries: [Battery], threshold: Int, now: Date = .now) async {
        let center = UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) == true else { return }
        center.removeAllPendingNotificationRequests()

        func book(_ id: String, _ title: String, _ body: String, after seconds: TimeInterval) async {
            let content = UNMutableNotificationContent()
            content.title = title
            content.body = body
            content.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(seconds, 1), repeats: false)
            try? await center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
        }

        let names = labels(batteries)
        var told = Set(UserDefaults.standard.stringArray(forKey: "told") ?? [])
        var stillLow = Set<String>()
        for battery in batteries where battery.isLow(threshold: threshold) {
            stillLow.insert(battery.id)
            if !told.contains(battery.id) {
                let level = battery.level.map { "\($0)%" } ?? "Low"
                await book("low-\(battery.id)", "\(names[battery.id] ?? battery.name) needs a battery", "\(level) \(battery.cell)", after: 1)
            }
        }
        told = stillLow
        UserDefaults.standard.set(Array(told), forKey: "told")

        // iOS keeps at most 64 booked notifications, so take the soonest.
        let upcoming = batteries.compactMap { battery in battery.dueDate(threshold: threshold).map { (battery, $0) } }
            .sorted { $0.1 < $1.1 }.prefix(50)
        for (battery, date) in upcoming {
            await book("due-\(battery.id)", "\(names[battery.id] ?? battery.name) should be running low",
                       "Estimated from how fast it drains. Open to check. \(battery.cell)", after: date.timeIntervalSince(now))
        }
        await book("stale", "Time to check your batteries", "It has been a week since the last reading.", after: 7 * 86_400)
    }
}
