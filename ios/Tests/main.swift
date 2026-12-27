import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String) { if !ok { failures += 1; print("FAILED: \(what)") } }

let start = Date(timeIntervalSince1970: 1_800_000_000)
func day(_ n: Int) -> Date { start.addingTimeInterval(Double(n) * 86_400) }

var battery = Battery(id: "1", name: "Back Door")
battery.record(60, at: day(0))
check(battery.drainPerDay == nil, "one reading is not enough")
battery.record(50, at: day(5))
battery.record(40, at: day(10))
check(abs((battery.drainPerDay ?? 0) - 2) < 0.001, "drains 2 a day")
check(battery.dueDate(threshold: 20) == day(20), "due in 10 more days")
check(!battery.isLow(threshold: 20), "not low yet")
check(battery.dueSoon(threshold: 20, now: day(10)), "due within a month")
battery.record(100, at: day(12))
check(battery.replaced == [day(12)] && battery.history.count == 1, "a jump means it was replaced")
battery.record(100, at: day(12).addingTimeInterval(60))
check(battery.history.count == 1, "same level on the same day is not stored twice")
battery.level = 9
check(battery.isLow(threshold: 20), "low at 9")
check(hubReport([battery]) == "Back Door: 9%", "report line")
battery.answering = false
check(hubReport([battery]) == "" && battery.needsAttention(threshold: 20), "silent devices are flagged, not reported")

print(failures == 0 ? "All checks passed" : "\(failures) failed")
exit(failures == 0 ? 0 : 1)
