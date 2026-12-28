import SwiftUI

@MainActor
final class Store: ObservableObject {
    static let shared = Store()
    @Published private(set) var batteries: [Battery] = []
    @Published private(set) var reading = false
    @Published private(set) var denied = false
    @Published private(set) var lastRead: Date?
    @Published var sentToHub: Bool?
    @Published private(set) var scenes: [String] = []
    @Published private(set) var watching = 0
    @Published private(set) var watchNote = ""
    @Published private(set) var settingUp = false
    @AppStorage("threshold") var threshold = 20
    @AppStorage("scene") var scene = ""
    @AppStorage("stayAwake") var stayAwake = false

    let demo = ProcessInfo.processInfo.arguments.contains("-demo")
    private let home = HomeReader()
    private let file = URL.applicationSupportDirectory.appending(path: "batteries.json")

    init() {
        if demo { batteries = Demo.batteries; lastRead = .now; scenes = ["Low battery light"]; return }
        if let data = try? Data(contentsOf: file), let saved = try? JSONDecoder().decode([Battery].self, from: data) {
            batteries = saved
        }
        home.onHomes = { [weak self] in Task { await self?.refresh() } }
    }

    var sorted: [Battery] {
        batteries.sorted {
            if $0.needsAttention(threshold: threshold) != $1.needsAttention(threshold: threshold) {
                return $0.needsAttention(threshold: threshold)
            }
            return ($0.level ?? 101, $0.name) < ($1.level ?? 101, $1.name)
        }
    }

    func start() async {
        guard !demo else { return }
        home.start()
        if home.ready { await refresh() }
    }

    func refresh() async {
        guard !demo, home.ready, !reading else { denied = home.denied; return }
        reading = true
        defer { reading = false }
        denied = home.denied
        let now = Date.now
        let background = UIApplication.shared.applicationState == .background
        let found = await home.read(background: background)
        scenes = home.sceneNames
        watching = home.watching
        guard !found.isEmpty else { return }
        let old = Dictionary(batteries.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        batteries = found.map { item in
            var battery = old[item.id] ?? Battery(id: item.id, name: item.name)
            battery.name = item.name; battery.room = item.room; battery.maker = item.maker
            battery.model = item.model; battery.firmware = item.firmware
            battery.lowFlag = item.lowFlag; battery.charging = item.charging
            battery.rechargeable = item.rechargeable; battery.answering = item.answering
            if battery.cell.isEmpty, let guess = Cells.guess(maker: item.maker, model: item.model, name: item.name) {
                (battery.cell, battery.count) = guess
            }
            // Record real reads, and in the background any change HomeKit has noticed.
            if let level = item.level, item.fresh || (background && level != battery.level) { battery.record(level, at: now) }
            else if battery.level == nil { battery.level = item.level }
            return battery
        }
        lastRead = now
        save()
        await Alerts.schedule(batteries, threshold: threshold, now: now)
        if Hub.key != nil { sentToHub = await Hub.send(hubReport(batteries)) }
    }

    /// Run by iOS from time to time, or by a Shortcuts automation. HomeKit may only give its last known values.
    func backgroundRefresh() async {
        guard !demo else { return }
        home.start()
        for _ in 0..<40 where !home.ready { try? await Task.sleep(for: .milliseconds(250)) }
        while reading { try? await Task.sleep(for: .milliseconds(250)) }
        await refresh()
    }

    func watch() async {
        guard !demo, !scene.isEmpty, !settingUp else { return }
        settingUp = true
        defer { settingUp = false }
        do {
            let result = try await home.watch(running: scene, below: threshold)
            watchNote = result.skipped.isEmpty ? "Your home is now watching."
                : "Could not watch: \(result.skipped.joined(separator: ", "))"
        } catch { watchNote = error.localizedDescription }
        watching = home.watching
    }

    func stopWatching() async {
        guard !demo else { return }
        do { try await home.stopWatching(); watchNote = "Stopped." }
        catch { watchNote = error.localizedDescription }
        watching = home.watching
    }

    func update(_ battery: Battery) {
        guard let index = batteries.firstIndex(where: { $0.id == battery.id }) else { return }
        batteries[index] = battery
        save()
    }

    private func save() {
        guard !demo else { return }
        try? FileManager.default.createDirectory(at: .applicationSupportDirectory, withIntermediateDirectories: true)
        try? JSONEncoder().encode(batteries).write(to: file, options: .atomic)
    }
}
