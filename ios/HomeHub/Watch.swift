import HomeKit

/// Apple Home automations that fire on a battery level. They run on the HomePod or Apple TV,
/// so they work with this app closed and the phone away.
extension HomeReader {
    static let prefix = "Hub battery "
    static let watchName = "Hub battery watch"

    var sceneNames: [String] {
        let scenes = manager?.homes.flatMap(\.actionSets) ?? []
        let usable = scenes.filter { !$0.actions.isEmpty && $0.actionSetType != HMActionSetTypeTriggerOwned }
        return Set(usable.map(\.name)).sorted()
    }

    var watching: Int {
        let triggers = manager?.homes.flatMap(\.triggers).filter { $0.name.hasPrefix(Self.prefix) } ?? []
        return triggers.compactMap { ($0 as? HMEventTrigger)?.events.count }.reduce(0, +)
    }

    func stopWatching() async throws {
        for home in manager?.homes ?? [] {
            for trigger in home.triggers where trigger.name.hasPrefix(Self.prefix) {
                try await home.removeTrigger(trigger)
            }
        }
    }

    /// Makes a single automation per home that runs the scene when any battery reaches the threshold.
    /// Returns how many batteries it covers and which accessories could not be watched.
    func watch(running sceneName: String, below threshold: Int) async throws -> (made: Int, skipped: [String]) {
        try await stopWatching()
        var made = 0
        var skipped: [String] = []

        for home in manager?.homes ?? [] {
            guard let scene = home.actionSets.first(where: { $0.name == sceneName }) else { continue }
            var events: [HMEvent] = []
            for accessory in home.accessories {
                let characteristics = accessory.services.flatMap(\.characteristics)
                let level = characteristics.first { $0.characteristicType == HMCharacteristicTypeBatteryLevel }
                let low = characteristics.first { $0.characteristicType == HMCharacteristicTypeStatusLowBattery }
                guard level != nil || low != nil else { continue }

                let canNotify = { (item: HMCharacteristic) in
                    item.properties.contains(HMCharacteristicPropertySupportsEventNotification)
                }
                if let level, canNotify(level) {
                    events.append(HMCharacteristicThresholdRangeEvent(
                        characteristic: level, thresholdRange: HMNumberRange(maxValue: NSNumber(value: threshold))))
                } else if let low, canNotify(low) {
                    events.append(HMCharacteristicEvent(characteristic: low, triggerValue: NSNumber(value: 1)))
                } else {
                    skipped.append(accessory.name)
                }
            }
            guard !events.isEmpty else { continue }

            let trigger = HMEventTrigger(name: Self.watchName, events: events, predicate: nil)
            do {
                try await home.addTrigger(trigger)
                try await trigger.addActionSet(scene)
                try await trigger.enable(true)
                made += events.count
            } catch {
                try? await home.removeTrigger(trigger)
                throw error
            }
        }
        return (made, skipped)
    }
}
