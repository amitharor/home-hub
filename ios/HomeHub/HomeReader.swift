import HomeKit

/// Reads every accessory that has a battery. HomeKit only allows this while the app is open.
@MainActor
final class HomeReader: NSObject, HMHomeManagerDelegate {
    private(set) var manager: HMHomeManager?
    var onHomes: (() -> Void)?
    private(set) var ready = false

    var denied: Bool {
        guard let status = manager?.authorizationStatus else { return false }
        return status.contains(.determined) && !status.contains(.authorized)
    }

    func start() {
        guard manager == nil else { return }
        let manager = HMHomeManager()
        manager.delegate = self
        self.manager = manager
    }

    nonisolated func homeManagerDidUpdateHomes(_ manager: HMHomeManager) {
        Task { @MainActor in
            self.ready = true
            self.onHomes?()
        }
    }

    nonisolated func homeManager(_ manager: HMHomeManager, didUpdate status: HMHomeManagerAuthorizationStatus) {
        Task { @MainActor in self.onHomes?() }
    }

    struct Found {
        var id, name, room, maker, model, firmware: String
        var level: Int?
        var lowFlag, charging, rechargeable, answering: Bool
    }

    func read() async -> [Found] {
        var found: [Found] = []
        for home in manager?.homes ?? [] {
            await withTaskGroup(of: Found?.self) { group in
                for accessory in home.accessories {
                    group.addTask { @MainActor in await Self.read(accessory) }
                }
                for await item in group { if let item { found.append(item) } }
            }
        }
        return found
    }

    private static func read(_ accessory: HMAccessory) async -> Found? {
        let characteristics = accessory.services.flatMap(\.characteristics)
        func first(_ type: String) -> HMCharacteristic? { characteristics.first { $0.characteristicType == type } }
        let level = first(HMCharacteristicTypeBatteryLevel)
        let low = first(HMCharacteristicTypeStatusLowBattery)
        guard level != nil || low != nil else { return nil }
        let charging = first(HMCharacteristicTypeChargingState)

        var answering = accessory.isReachable
        for characteristic in [level, low, charging].compactMap({ $0 }) where answering {
            do { try await characteristic.readValue() } catch { answering = false }
        }
        let chargingValue = (charging?.value as? NSNumber)?.intValue
        return Found(
            id: accessory.uniqueIdentifier.uuidString,
            name: accessory.name,
            room: accessory.room?.name ?? "",
            maker: accessory.manufacturer ?? "",
            model: accessory.model ?? "",
            firmware: accessory.firmwareVersion ?? "",
            level: (level?.value as? NSNumber)?.intValue,
            lowFlag: (low?.value as? NSNumber)?.intValue == 1,
            charging: chargingValue == 1,
            rechargeable: chargingValue != nil && chargingValue != 2,   // 2 means "not chargeable"
            answering: answering)
    }
}
