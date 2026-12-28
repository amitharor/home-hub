import SwiftUI

extension Color {
    private static func pair(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255,
                           blue: CGFloat(hex & 255) / 255, alpha: 1)
        })
    }
    static let paper = pair(0xF4F0E8, 0x100E0C)
    static let ink = pair(0x17130F, 0xF4F0E8)
    static let soft = pair(0x625A50, 0xACA295)
    static let empty = pair(0xFF5A36, 0xFF6A45)
    static let fading = pair(0xF2B705, 0xF2B705)
    static let full = pair(0x12A37F, 0x1FC39A)
}

extension Font {
    static func wide(_ size: CGFloat) -> Font { .system(size: size, weight: .heavy).width(.expanded) }
}

extension Battery {
    func tint(threshold: Int) -> Color {
        if needsAttention(threshold: threshold) { return .empty }
        return (level ?? 100) <= threshold * 2 ? .fading : .full
    }

    func outlook(threshold: Int) -> String {
        if !answering { return "Not answering. It may already be dead." }
        if charging { return "Charging" }
        if level == nil && !lowFlag { return "Reports no level. Only says when it is low." }
        if isLow(threshold: threshold) { return rechargeable || cell == "Rechargeable" ? "Charge it now" : "Replace it now" }
        if let due = dueDate(threshold: threshold) {
            let days = max(0, Int(due.timeIntervalSinceNow / 86_400))
            return days > 60 ? "About \(days / 30) months left" : "About \(days) days left"
        }
        return "Learning how fast it drains"
    }
}
