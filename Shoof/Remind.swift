import UIKit
import UserNotifications

/// Programme reminders: the phone rings when a programme in the guide starts, even with the app closed.
/// Tapping the notification plays the channel.
enum Remind {
    private static let key = "reminders"
    private static var all: [String: [String: Any]] {
        get { UserDefaults.standard.dictionary(forKey: key) as? [String: [String: Any]] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: key) }
    }
    private static func id(_ ch: Item, _ s: Double) -> String { "rem|" + ch.id + "|" + String(Int64(s)) }

    static func isSet(_ ch: Item, _ s: Double) -> Bool {
        let now = Date().timeIntervalSince1970 * 1000
        all = all.filter { (($0.value["s"] as? NSNumber)?.doubleValue ?? 0) > now }
        return all[id(ch, s)] != nil
    }

    /// turns the reminder on or off; tells back whether it is now on
    static func toggle(_ ch: Item, start s: Double, title: String, done: @escaping (Bool) -> Void) {
        let k = id(ch, s)
        let c = UNUserNotificationCenter.current()
        if all[k] != nil {
            c.removePendingNotificationRequests(withIdentifiers: [k])
            var a = all; a[k] = nil; all = a
            done(false); return
        }
        c.requestAuthorization(options: [.alert, .sound]) { ok, _ in
            DispatchQueue.main.async {
                guard ok else { Toast.show(L.t("rem_denied")); done(false); return }
                let n = UNMutableNotificationContent()
                n.title = title
                n.body = L.t("rem_now", ["c": ch.n])
                n.sound = .default
                n.userInfo = ["ch": ch.dict]
                let when = Date(timeIntervalSince1970: s / 1000)
                let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: when)
                let req = UNNotificationRequest(identifier: k, content: n, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false))
                c.add(req) { err in
                    DispatchQueue.main.async {
                        if err != nil { done(false); return }
                        var a = all; a[k] = ["s": s, "t": title]; all = a
                        done(true)
                    }
                }
            }
        }
    }
    static func timeOf(_ s: Double) -> String {
        let f = DateFormatter(); f.dateFormat = "HH:mm"; f.locale = Locale(identifier: L.lang)
        return f.string(from: Date(timeIntervalSince1970: s / 1000))
    }
}

/// shows the reminder while the app is open, and plays the channel when it is tapped
final class RemindDelegate: NSObject, UNUserNotificationCenterDelegate {
    static let shared = RemindDelegate()
    func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification, withCompletionHandler h: @escaping (UNNotificationPresentationOptions) -> Void) {
        h([.banner, .sound])
    }
    func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse, withCompletionHandler h: @escaping () -> Void) {
        defer { h() }
        guard let d = r.notification.request.content.userInfo["ch"] as? [String: Any], let ch = Item(d, type: "live") else { return }
        // give the app a moment to come up (and to log in) before playing
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { if !Accounts.list.isEmpty { Play.live([ch], index: 0) } }
    }
}
