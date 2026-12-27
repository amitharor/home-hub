import Foundation

/// Invented devices, used only when launched with -demo for screenshots.
enum Demo {
    static var batteries: [Battery] {
        func make(_ name: String, _ room: String, _ level: Int, _ drop: Double, _ cell: String, answering: Bool = true) -> Battery {
            var battery = Battery(id: name, name: name, room: room)
            for week in stride(from: 8, through: 0, by: -1) {
                battery.record(min(100, level + Int(Double(week) * drop)), at: .now.addingTimeInterval(Double(-week) * 604_800))
            }
            battery.cell = cell
            battery.answering = answering
            return battery
        }
        return [
            make("Back Door Sensor", "Kitchen", 9, 4, "CR1632"),
            make("Hallway Motion", "Upstairs", 17, 3, "CR2450"),
            make("Garage Leak Sensor", "Garage", 74, 0.5, "CR2032", answering: false),
            make("Office Remote", "Office", 34, 2.5, "CR2032"),
            make("Nursery Climate", "Nursery", 58, 2, "CR2032"),
            make("Front Door Lock", "Foyer", 66, 3, "AA"),
            make("Patio Motion", "Backyard", 83, 1, "AAA"),
            make("Living Room Blind", "Living Room", 92, 0.8, "Built in"),
        ]
    }
}
