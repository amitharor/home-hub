import HomeKit

/// Apple Home automations that fire on a battery level. They run on the HomePod or Apple TV,
/// so they work with this app closed and the phone away.
extension HomeReader {
    static let prefix = "Hub battery "

    var sceneNames: [String] {
        let scenes = manager?.homes.flatMap(\.actionSets) ?? []
        let usable = scenes.filter { !$0.actions.isEmpty && $0.actionSetType != HMActionSetTypeTriggerOwned }
        return Set(usable.map(\.name)).sorted()
    }

    var watching: Int {
        manager?.homes.flatMap(\.triggers).filter { $0.name.hasPrefix(Self.prefix) }.count ?? 0
    }

    func stopWatching() async throws {
        for home in manager?.homes ?? [] {
            for trigger in home.triggers where trigger.name.hasPrefix(Self.prefix) {
                try await home.removeTrigger(trigger)
            }
        }
    }

    /// Makes one automation per battery that runs the chosen scene at or below the threshold.
    /// Returns how many were made and which accessories could not be watched.
    func watch(running sceneName: String, below threshold: Int) async throws -> (made: Int, skipped: [String]) {
        try await stopWatching()
        var made = 0
        var skipped: [String] = []
        var used = Set<String>()

        for home in manager?.homes ?? [] {
            guard let scene = home.actionSets.first(where: { $0.name == sceneName }) else { continue }
            for accessory in home.accessories {
                let characteristics = accessory.services.flatMap(\.characteristics)
                let level = characteristics.first { $0.characteristicType == HMCharacteristicTypeBatteryLevel }
                let low = characteristics.first { $0.characteristicType == HMCharacteristicTypeStatusLowBattery }
                guard level != nil || low != nil else { continue }

                let canNotify = { (item: HMCharacteristic) in
                    item.properties.contains(HMCharacteristicPropertySupportsEventNotification)
                }
                let event: HMEvent
                if let level, canNotify(level) {
                    event = HMCharacteristicThresholdRangeEvent(
                        characteristic: level, thresholdRange: HMNumberRange(maxValue: NSNumber(value: threshold)))
                } else if let low, canNotify(low) {
                    event = HMCharacteristicEvent(characteristic: low, triggerValue: NSNumber(value: 1))
                } else {
                    skipped.append(accessory.name)
                    continue
                }

                // HomeKit wants unique names made of letters, numbers and spaces.
                let clean = accessory.name.map { $0.isLetter || $0.isNumber ? String($0) : " " }.joined()
                    .split(separator: " ").joined(separator: " ")
                var name = Self.prefix + clean
                var number = 2
                while used.contains(name) { name = "\(Self.prefix)\(clean) \(number)"; number += 1 }
                used.insert(name)

                let trigger = HMEventTrigger(name: name, events: [event], predicate: nil)
                do {
                    try await home.addTrigger(trigger)
                    try await trigger.addActionSet(scene)
                    try await trigger.enable(true)
                    made += 1
                } catch {
                    try? await home.removeTrigger(trigger)
                    skipped.append(accessory.name)
                }
            }
        }
        return (made, skipped)
    }
}
