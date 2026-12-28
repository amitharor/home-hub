import Foundation

struct Sample: Codable, Hashable { var date: Date; var level: Int }

/// Everything we remember about one battery. HomeKit supplies the reading, we keep the history.
struct Battery: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var room = ""
    var maker = ""
    var model = ""
    var firmware = ""
    var level: Int?
    var lowFlag = false
    var charging = false
    var rechargeable = false
    var answering = true
    var lastRead: Date?
    var history: [Sample] = []
    var replaced: [Date] = []
    var cell = ""          // "CR2032", "AA" and so on. HomeKit does not report this.
    var count = 1

    /// Adds a reading. A big jump upward means a new battery or a finished charge.
    mutating func record(_ newLevel: Int, at date: Date) {
        if let last = history.last {
            if newLevel - last.level >= 30 {
                replaced.append(date)
                history = []
            } else if last.level == newLevel, date.timeIntervalSince(last.date) < 86_400 {
                level = newLevel; lastRead = date
                return
            }
        }
        history.append(Sample(date: date, level: newLevel))
        if history.count > 400 { history.removeFirst(history.count - 400) }
        level = newLevel
        lastRead = date
    }

    /// Percent lost per day, fitted to the readings. Nil until there is enough to go on.
    var drainPerDay: Double? {
        guard let first = history.first, let last = history.last,
              history.count >= 3, last.date.timeIntervalSince(first.date) >= 3 * 86_400,
              first.level - last.level >= 3 else { return nil }
        let points = history.map { (x: $0.date.timeIntervalSince(first.date) / 86_400, y: Double($0.level)) }
        let n = Double(points.count)
        let meanX = points.reduce(0) { $0 + $1.x } / n
        let meanY = points.reduce(0) { $0 + $1.y } / n
        let top = points.reduce(0) { $0 + ($1.x - meanX) * ($1.y - meanY) }
        let bottom = points.reduce(0) { $0 + ($1.x - meanX) * ($1.x - meanX) }
        guard bottom > 0 else { return nil }
        let slope = top / bottom
        return slope < 0 ? -slope : nil
    }

    /// The day the level is expected to reach the threshold.
    func dueDate(threshold: Int) -> Date? {
        guard !charging, let level, level > threshold, let rate = drainPerDay, let lastRead else { return nil }
        return lastRead.addingTimeInterval(Double(level - threshold) / rate * 86_400)
    }

    func isLow(threshold: Int) -> Bool { !charging && (lowFlag || (level.map { $0 <= threshold } ?? false)) }

    func needsAttention(threshold: Int) -> Bool { !answering || isLow(threshold: threshold) }

    func dueSoon(threshold: Int, now: Date) -> Bool {
        isLow(threshold: threshold) || (dueDate(threshold: threshold).map { $0.timeIntervalSince(now) < 30 * 86_400 } ?? false)
    }
}

enum Cells {
    static let all = ["CR2032", "CR2450", "CR2477", "CR123A", "CR1632", "CR2", "AA", "AAA", "ER14250", "9V", "Rechargeable", "Built in"]

    /// A guess from the maker and model. The person confirms it in the app.
    static func guess(maker: String, model: String, name: String) -> (String, Int)? {
        let text = "\(maker) \(model) \(name)".lowercased()
        if text.contains("pico") || text.contains("pj2") { return ("CR2032", 1) }
        if text.contains("eve door") { return ("ER14250", 1) }
        if text.contains("hue") && text.contains("motion") { return ("AAA", 2) }
        return nil
    }
}

/// A name for every battery that tells it apart. Accessories often share one, such as "Shade".
func labels(_ batteries: [Battery]) -> [String: String] {
    let shared = Dictionary(grouping: batteries, by: { $0.name.lowercased() }).filter { $0.value.count > 1 }
    var used = Set<String>()
    var result: [String: String] = [:]
    for battery in batteries.sorted(by: { $0.id < $1.id }) {
        var base = battery.name.replacingOccurrences(of: "\n", with: " ")
        if shared[battery.name.lowercased()] != nil, !battery.room.isEmpty { base = "\(battery.room) \(base)" }
        var label = base
        var number = 2
        while used.contains(label.lowercased()) { label = "\(base) \(number)"; number += 1 }
        used.insert(label.lowercased())
        result[battery.id] = label
    }
    return result
}

/// Lines such as "Back Door: 9%", which is what the hub accepts.
func hubReport(_ batteries: [Battery]) -> String {
    let names = labels(batteries)
    return batteries.compactMap { battery in
        guard battery.answering, let level = battery.level else { return nil }
        return "\(names[battery.id] ?? battery.name): \(level)%"
    }.joined(separator: "\n")
}
