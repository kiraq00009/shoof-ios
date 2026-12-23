import UIKit
import CryptoKit
import Security
import ImageIO

/* ═══════════ look ═══════════ */
enum Theme {
    static let bg = UIColor(red: 0.04, green: 0.04, blue: 0.043, alpha: 1)
    static let s1 = UIColor(red: 0.085, green: 0.085, blue: 0.095, alpha: 1)
    static let s2 = UIColor(red: 0.13, green: 0.13, blue: 0.145, alpha: 1)
    static let line = UIColor(white: 1, alpha: 0.08)
    static let tx = UIColor(white: 0.97, alpha: 1)
    static let tx2 = UIColor(white: 0.66, alpha: 1)
    static let tx3 = UIColor(white: 0.45, alpha: 1)
    static let acc = UIColor(red: 1.0, green: 0.541, blue: 0.071, alpha: 1)     // #FF8A12
    static let onAcc = UIColor(red: 0.08, green: 0.05, blue: 0.0, alpha: 1)
    static func font(_ s: CGFloat, _ w: UIFont.Weight = .regular) -> UIFont { UIFont.systemFont(ofSize: s, weight: w) }
}

/* ═══════════ strings: the site's own dictionaries, every language ═══════════ */
enum L {
    private static var all: [String: [String: String]] = {
        guard let u = Bundle.main.url(forResource: "strings", withExtension: "json"), let d = try? Data(contentsOf: u),
              let o = try? JSONSerialization.jsonObject(with: d) as? [String: [String: String]] else { return [:] }
        return o
    }()
    /// words only the native screens use (the rest come from the site)
    private static let extra: [String: [String: String]] = [
        "en": ["bz_sections": "Sections", "bz_tip": "Switch off any section you don't want.", "bz_show_all": "Show all", "bz_hide_all": "Hide all", "g_all": "All", "g_ar": "Arabic", "g_en": "Foreign", "g_tr": "Turkish", "g_in": "Indian", "g_as": "Asian", "g_an": "Anime", "g_kd": "Kids", "g_pf": "Platforms", "g_rm": "Ramadan", "g_gn": "Genres", "g_ot": "Other", "g_sp": "Sports", "g_nw": "News", "g_mv": "Movies & drama", "g_dc": "Documentary", "g_rl": "Religious", "g_mu": "Music", "acc_none": "Add your subscription to start", "accounts": "Accounts", "add": "Add", "more_eps": "Episodes", "no_net": "Could not load. Pull down to try again.",
               "kids_mode": "Kids mode", "kids_mode_s": "Hides adult sections and limits the daily watching time", "pin_need": "Set a PIN first",
               "all_new": "Newest", "now_on": "Now", "fav_list": "Favourites", "acc_info": "Subscription", "status": "Status", "exp_never": "No end date",
               "lang_pick": "Choose language", "merged": "Merged library", "sure_rm": "Remove this account?", "lists_upd": "Lists", "tried": "Reason",
               "rem_app": "I'll remind you at {t}", "rem_denied": "Allow notifications for Shoof in the phone settings", "sort_best": "Best match",
               "dl_none": "Nothing downloaded yet. Open a film or a show and tap «Download».", "dl_del": "Delete", "dl_retry": "Try again", "dl_q": "Waiting",
               "dl_err": "Stopped", "dl_have": "Downloaded",
               "party_t": "Watch with a friend", "party_new": "New room", "party_join": "Join", "party_code_ph": "6-digit room code",
               "party_leave": "Leave the room", "party_share": "Share the code", "party_code": "Room code", "party_people": "{n} in the room",
               "party_share_msg": "Watch with me on IPTV Easy Player Pro — room code: {c}",
               "party_intro": "Create a room and send the code to your friend, or type the code they sent you.",
               "party_hint": "Open any film, episode or channel: everyone in the room follows you, and pause or seek moves everyone together.",
               "party_foot": "Each one plays from their own subscription; the room only keeps you in sync.",
               "party_joined": "Someone joined the room", "party_synced": "Synced with the room", "party_opening": "Opening what the room is watching…",
               "party_no_room": "No room with this code", "party_full": "The room is full", "party_err": "Could not reach the room. Try again.",
               "party_gone": "The room ended", "party_left": "You left the room", "party_nf": "Couldn't find «{n}» in your account"],
        "ar": ["bz_sections": "الأقسام", "bz_tip": "طفّي أيّ قسم ما تريده.", "bz_show_all": "أظهر الكلّ", "bz_hide_all": "اخفِ الكلّ", "g_all": "الكلّ", "g_ar": "عربي", "g_en": "أجنبي", "g_tr": "تركي", "g_in": "هندي", "g_as": "آسيوي", "g_an": "أنمي", "g_kd": "أطفال", "g_pf": "المنصّات", "g_rm": "رمضان", "g_gn": "تصنيفات", "g_ot": "أخرى", "g_sp": "رياضة", "g_nw": "أخبار", "g_mv": "أفلام ودراما", "g_dc": "وثائقي", "g_rl": "ديني", "g_mu": "موسيقى", "acc_none": "ضيف اشتراكك حتى تبدي", "accounts": "الحسابات", "add": "إضافة", "more_eps": "الحلقات", "no_net": "ما انفتح. اسحب لتحت وجرّب مرّة ثانية.",
               "kids_mode": "وضع الأطفال", "kids_mode_s": "يخفي أقسام الكبار ويحدّد وقت المشاهدة باليوم", "pin_need": "عيّن رمز أوّلًا",
               "all_new": "الأحدث", "now_on": "هسّه", "fav_list": "المفضّلة", "acc_info": "الاشتراك", "status": "الحالة", "exp_never": "بلا تاريخ انتهاء",
               "lang_pick": "اختار اللغة", "merged": "مكتبة مدموجة", "sure_rm": "تشيل هذا الحساب؟", "lists_upd": "القوائم", "tried": "السبب",
               "rem_app": "راح أذكّرك الساعة {t}", "rem_denied": "اسمح بإشعارات شوف من إعدادات الموبايل", "sort_best": "الأنسب",
               "dl_none": "ما نزّلت شي بعد. افتح فلم أو مسلسل ودوس «نزّل».", "dl_del": "امسح", "dl_retry": "جرّب مرّة ثانية", "dl_q": "بالانتظار",
               "dl_err": "وكف", "dl_have": "منزّل",
               "party_t": "شاهد ويّا صديق", "party_new": "غرفة جديدة", "party_join": "انضمّ", "party_code_ph": "رمز الغرفة من ٦ أرقام",
               "party_leave": "اطلع من الغرفة", "party_share": "شارك الرمز", "party_code": "رمز الغرفة", "party_people": "{n} بالغرفة",
               "party_share_msg": "شاهد ويّايا بـ IPTV Easy Player Pro — رمز الغرفة: {c}",
               "party_intro": "سوّي غرفة ودزّ الرمز لصديقك، أو اكتب الرمز اللي دزّه إلك.",
               "party_hint": "افتح أيّ فلم أو حلقة أو قناة: كلّ اللي بالغرفة يتبعونك، والإيقاف والتقديم يمشي على الكلّ.",
               "party_foot": "كلّ واحد يشغّل من اشتراكه؛ الغرفة بس تخلّيكم متزامنين.",
               "party_joined": "واحد انضمّ للغرفة", "party_synced": "تزامنت ويّا الغرفة", "party_opening": "دا أفتح اللي تشوفه الغرفة…",
               "party_no_room": "ماكو غرفة بهذا الرمز", "party_full": "الغرفة مليانة", "party_err": "ما وصلت للغرفة. جرّب مرّة ثانية.",
               "party_gone": "انتهت الغرفة", "party_left": "طلعت من الغرفة", "party_nf": "ما لگيت «{n}» بحسابك"]
    ]
    static var lang: String = {
        if let s = UserDefaults.standard.string(forKey: "lang"), all[s] != nil || s == "en" { return s }
        for p in Locale.preferredLanguages { let k = String(p.prefix(2)).lowercased(); if all[k] != nil { return k } }
        return "ar"
    }()
    static var rtl: Bool { (all[lang]?["_dir"] ?? (lang == "ar" || lang == "fa" ? "rtl" : "ltr")) == "rtl" }
    static func t(_ k: String, _ vars: [String: String] = [:]) -> String {
        var s = extra[lang]?[k] ?? all[lang]?[k] ?? extra["en"]?[k] ?? all["en"]?[k] ?? k
        for (a, b) in vars { s = s.replacingOccurrences(of: "{" + a + "}", with: b) }
        if lang == "ar" && !vars.isEmpty { s = arCount(s) }
        return s
    }
    /* Arabic counts, like the website (i18n.js arCount): 1 → «حلقة وحدة», 2 → «حلقتين», 3–10 → «٣ حلقات», 11+ → «١١ حلقة» */
    private static let arN: [(one: String, two: String, many: String)] = [
        ("حلقة", "حلقتين", "حلقات"), ("دقيقة", "دقيقتين", "دقائق"), ("يوم", "يومين", "أيام"), ("موسم", "موسمين", "مواسم"),
        ("قناة", "قناتين", "قنوات"), ("ساعة", "ساعتين", "ساعات"), ("عمل", "عملين", "أعمال"), ("فلم", "فلمين", "أفلام"), ("مسلسل", "مسلسلين", "مسلسلات")]
    private static let arRE: NSRegularExpression? = {
        let words = L.arN.flatMap { [NSRegularExpression.escapedPattern(for: $0.one), NSRegularExpression.escapedPattern(for: $0.many)] }.joined(separator: "|")
        // ASCII digits only, as in the web's JavaScript (\d in ICU would also take Arabic-Indic digits)
        return try? NSRegularExpression(pattern: "(^|[^0-9.,])([0-9]+)\\s+(" + words + ")(?![\\u0600-\\u06FF])", options: [])
    }()
    static func arCount(_ s: String) -> String {
        guard let re = arRE else { return s }
        let ns = s as NSString
        let ms = re.matches(in: s, options: [], range: NSRange(location: 0, length: ns.length))
        guard !ms.isEmpty else { return s }
        let out = NSMutableString(string: s)
        for m in ms.reversed() {     // back to front: the earlier ranges stay valid
            guard m.numberOfRanges == 4, (1...3).allSatisfy({ m.range(at: $0).location != NSNotFound }) else { continue }
            let pre = ns.substring(with: m.range(at: 1)), num = ns.substring(with: m.range(at: 2)), w = ns.substring(with: m.range(at: 3))
            guard let f = arN.first(where: { $0.one == w || $0.many == w }), let n = Int(num) else { continue }
            let rep: String
            if n == 1 { rep = pre + f.one + (f.one.hasSuffix("ة") ? " وحدة" : " واحد") }
            else if n == 2 { rep = pre + f.two }
            else if n >= 3 && n <= 10 { rep = pre + num + " " + f.many }
            else { rep = pre + num + " " + f.one }
            out.replaceCharacters(in: m.range, with: rep)
        }
        return out as String
    }
    static func languages() -> [(code: String, name: String)] {
        let order = ["ar", "en", "fr", "tr", "es", "de", "fa", "hi", "id", "it", "pt", "ru"]
        return order.compactMap { c in all[c].map { (c, $0["_name"] ?? c) } }
    }
    static func set(_ code: String) { lang = code; UserDefaults.standard.set(code, forKey: "lang") }
}

/* ═══════════ one title / channel as the engine gives it ═══════════ */
struct Item {
    var type: String          // live | vod | series
    var id: String
    var n: String
    var i: String = ""        // poster: /img/<b64> from the engine
    var x: String = ""
    var r: Double = 0
    var y: String = ""
    var no: Int = 0
    var c: String = ""
    var ar: Int = 0
    init(type: String, id: String, n: String) { self.type = type; self.id = id; self.n = n }
    init?(_ o: [String: Any], type: String) {
        guard let id = o["id"].map({ "\($0)" }), !id.isEmpty, let n = o["n"] as? String else { return nil }
        self.type = type; self.id = id; self.n = n
        i = o["i"] as? String ?? ""; x = o["x"] as? String ?? ""
        r = (o["r"] as? NSNumber)?.doubleValue ?? 0; y = o["y"].map { "\($0)" } ?? ""
        no = (o["no"] as? NSNumber)?.intValue ?? 0; c = o["c"].map { "\($0)" } ?? ""; ar = (o["ar"] as? NSNumber)?.intValue ?? 0
        if y == "<null>" { y = "" }
    }
    var dict: [String: Any] { ["type": type, "id": id, "n": n, "i": i, "x": x, "r": r, "y": y, "no": no, "c": c] }
    static func from(_ d: [String: Any]) -> Item? { Item(d, type: d["type"] as? String ?? "vod") }
    var key: String { type + ":" + id }
}

/* ═══════════ the subscriptions: the same Keychain item the web screens used, so nobody types them again ═══════════ */
enum Vault {
    private static let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "shoof.vault", kSecAttrAccount as String: "pls"]
    private static var file: URL { FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("vault", isDirectory: true).appendingPathComponent("pls.bin") }
    static func load() -> [[String: Any]] {
        var q = base; q[kSecReturnData as String] = true; q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        var d: Data? = nil
        if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess { d = out as? Data }
        if d == nil { d = try? Data(contentsOf: file) }
        guard let data = d, let a = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
        return a
    }
    @discardableResult static func save(_ list: [[String: Any]]) -> Bool {
        guard let body = try? JSONSerialization.data(withJSONObject: list) else { return false }
        SecItemDelete(base as CFDictionary)
        var add = base; add[kSecValueData as String] = body; add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let st = SecItemAdd(add as CFDictionary, nil)
        if st == errSecSuccess { try? FileManager.default.removeItem(at: file); return true }
        // an unsigned build has no Keychain: a file under iOS Data Protection, out of backups
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let ok = (try? body.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
        var f = file; var rv = URLResourceValues(); rv.isExcludedFromBackup = true; try? f.setResourceValues(rv)
        return ok
    }
}

/* ═══════════ settings + per-account memory (favourites, continue watching) ═══════════ */
enum Store {
    static let d = UserDefaults.standard
    static var cur: String? { get { d.string(forKey: "cur") } set { d.set(newValue, forKey: "cur") } }
    static var autoNext: Bool { get { d.object(forKey: "autoNext") as? Bool ?? true } set { d.set(newValue, forKey: "autoNext") } }
    static var lockAdult: Bool { get { d.object(forKey: "lockAdult") as? Bool ?? true } set { d.set(newValue, forKey: "lockAdult") } }
    static var pin: String { get { d.string(forKey: "pin") ?? "" } set { d.set(newValue, forKey: "pin") } }
    static var kidsMode: Bool { get { d.bool(forKey: "kids") } set { d.set(newValue, forKey: "kids") } }
    static var kidsMinutes: Int { get { d.integer(forKey: "kidsMin") } set { d.set(newValue, forKey: "kidsMin") } }

    private static func k(_ s: String) -> String { s + ":" + (cur ?? "x") }
    static func list(_ name: String) -> [[String: Any]] { d.array(forKey: k(name)) as? [[String: Any]] ?? [] }
    static func setList(_ name: String, _ v: [[String: Any]]) { d.set(v, forKey: k(name)) }
    /// a small per-account map (plist values only: strings, numbers)
    static func obj(_ name: String) -> [String: [String: Any]] { d.dictionary(forKey: k(name)) as? [String: [String: Any]] ?? [:] }
    static func setObj(_ name: String, _ v: [String: [String: Any]]) { d.set(v, forKey: k(name)) }
    /// a per-account time mark (seconds since 1970)
    static func stamp(_ name: String) -> Double { d.double(forKey: k(name)) }
    static func setStamp(_ name: String, _ v: Double) { d.set(v, forKey: k(name)) }

    // favourites: films, series and channels
    static func isFav(_ it: Item) -> Bool { list("fav").contains { ($0["type"] as? String) == it.type && "\($0["id"] ?? "")" == it.id } }
    static func toggleFav(_ it: Item) -> Bool {
        var L = list("fav")
        if let k = L.firstIndex(where: { ($0["type"] as? String) == it.type && "\($0["id"] ?? "")" == it.id }) { L.remove(at: k); setList("fav", L); return false }
        L.insert(it.dict, at: 0); setList("fav", Array(L.prefix(300))); return true
    }
    /// live: the channels watched last, newest first (30 kept)
    static func addRecentLive(_ it: Item) {
        var L = list("rlive").filter { "\($0["id"] ?? "")" != it.id }
        L.insert(it.dict, at: 0); setList("rlive", Array(L.prefix(30)))
    }
    static func recentLive() -> [Item] { list("rlive").compactMap { Item.from($0) } }
    static func favs(_ type: String? = nil) -> [Item] { list("fav").compactMap { Item.from($0) }.filter { type == nil || $0.type == type } }

    // continue watching: one entry per film / per show (its last episode)
    static func progress(_ key: String) -> (t: Double, d: Double)? {
        guard let e = list("cont").first(where: { ($0["key"] as? String) == key }) else { return nil }
        return ((e["t"] as? NSNumber)?.doubleValue ?? 0, (e["d"] as? NSNumber)?.doubleValue ?? 0)
    }
    static func saveProgress(_ e: [String: Any]) {
        guard let key = e["key"] as? String else { return }
        let show = e["show"] as? String ?? ""
        var L = list("cont").filter { x in
            if (x["key"] as? String) == key { return false }
            if !show.isEmpty, (x["show"] as? String) == show { return false }   // a show keeps one entry: its latest episode
            return true
        }
        let t = (e["t"] as? NSNumber)?.doubleValue ?? 0, dur = (e["d"] as? NSNumber)?.doubleValue ?? 0
        var o = e; o["at"] = Date().timeIntervalSince1970
        if dur > 0 && t > dur - 90 { o["done"] = true }
        L.insert(o, at: 0)
        setList("cont", Array(L.prefix(60)))
        // the episode's own mark (watched / where it stopped) stays even when the show moved on
        var M = d.dictionary(forKey: k("ep")) as? [String: [Double]] ?? [:]
        M[key] = [t, dur]; if M.count > 2000 { M.removeValue(forKey: M.keys.first!) }
        d.set(M, forKey: k("ep"))
    }
    static func epMark(_ key: String) -> (t: Double, d: Double)? {
        guard let a = (d.dictionary(forKey: k("ep")) as? [String: [Double]])?[key], a.count == 2 else { return nil }
        return (a[0], a[1])
    }
    static func continueList() -> [[String: Any]] { list("cont").filter { !(($0["done"] as? Bool) ?? false) } }
    static func clearHistory() { setList("cont", []); d.removeObject(forKey: k("ep")) }

    // skip intro: where each show's intro ends, learnt by the player
    static func intro(_ show: String) -> Double { (d.dictionary(forKey: "intro") as? [String: Double])?[show] ?? 0 }
    static func setIntro(_ show: String, _ sec: Double) { var m = d.dictionary(forKey: "intro") as? [String: Double] ?? [:]; m[show] = sec; d.set(m, forKey: "intro") }

    // kids mode: seconds watched today
    static func kidsLeft() -> Double {
        guard kidsMode, kidsMinutes > 0 else { return -1 }
        return max(0, Double(kidsMinutes * 60) - kidsUsed())
    }
    private static var today: String { let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; return f.string(from: Date()) }
    static func kidsUsed() -> Double { d.string(forKey: "kidsDay") == today ? d.double(forKey: "kidsUsed") : 0 }
    static func kidsAdd(_ s: Double) { let u = kidsUsed() + s; d.set(today, forKey: "kidsDay"); d.set(u, forKey: "kidsUsed") }
    static func kidsBonus(_ s: Double) { d.set(today, forKey: "kidsDay"); d.set(max(0, kidsUsed() - s), forKey: "kidsUsed") }
}

let ADULT = try! NSRegularExpression(pattern: "\\b(adult|xxx|porn|18\\s*\\+|\\+\\s*18|for adults|sex)\\b|للكبار|بالغين|\\bXXX\\b", options: [.caseInsensitive])
func isAdult(_ s: String) -> Bool { ADULT.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }

/* ═══════════ posters: /img/<b64> → the provider's address, fetched through the relay, kept in memory and on disk ═══════════ */
final class Img {
    static let shared = Img()
    /// pictures kept in memory, counted by their real size (a long scroll can no longer hold hundreds of megabytes)
    private let cache = NSCache<NSString, UIImage>()
    /// pictures are made small and decoded here, never on the main thread while a list scrolls
    private static let work = DispatchQueue(label: "shoof.img", qos: .userInitiated, attributes: .concurrent)
    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 20
        c.urlCache = URLCache(memoryCapacity: 24 << 20, diskCapacity: 300 << 20, diskPath: "shoof-native-img")
        c.requestCachePolicy = .returnCacheDataElseLoad
        c.httpMaximumConnectionsPerHost = 6
        return URLSession(configuration: c)
    }()
    init() { cache.countLimit = 500; cache.totalCostLimit = 90 << 20 }
    private var misses = Set<String>()      // library names our server knows no picture for: not asked again this session
    private static var warmed = Set<String>()
    /// a live channel the provider sends without a logo: our server's logo library, by the channel's name
    static func logoKey(_ it: Item) -> String { it.type == "live" && it.i.isEmpty && !it.n.isEmpty ? "~rl/" + it.n : it.i }
    /// an actor's photo from our server's library, by the name
    static func personKey(_ name: String) -> String { "~pp/" + name }
    /// the names of logo-less channels go to our server once per session, which then fetches those logos ahead
    static func warmLogos(_ items: [Item]) {
        var fresh: [String] = []
        for it in items where it.type == "live" && it.i.isEmpty && !it.n.isEmpty && !warmed.contains(it.n) && fresh.count < 1500 {
            warmed.insert(it.n); fresh.append(it.n)
        }
        guard !fresh.isEmpty, let u = SchemeHandler.libraryRoot("rl"), let body = try? JSONSerialization.data(withJSONObject: ["n": fresh]) else { return }
        var req = URLRequest(url: u); req.httpMethod = "POST"; req.httpBody = body
        req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { _, _, _ in }.resume()
    }
    private static var telling = ""
    /// tells our server which posters this list holds (the whole list once, then only what was added since; the whole list
    /// again every 20 days), so it has them ready for everyone. Plain picture addresses only: the engine leaves out any
    /// that carry the account.
    static func tellPosters() {
        guard let id = Store.cur, telling != id, let root = SchemeHandler.libraryRoot("ri") else { return }
        telling = id
        let now = Int(Date().timeIntervalSince1970), key = "posters:" + id
        let v = (Store.d.array(forKey: key) as? [Int]) ?? []
        let again = v.count == 2 && now - v[1] < 20 * 86400
        let after = again ? v[0] : 0, full = again ? v[1] : now
        var top = after, waits = 0
        func step(_ off: Int) {
            guard Store.cur == id else { telling = ""; return }
            Api.call("/api/posters?lim=1000&after=\(after)&off=\(off)") { st, j in
                guard st == 200 else { telling = ""; return }
                if j["wait"] != nil {
                    waits += 1
                    if waits > 8 { telling = "" } else { DispatchQueue.main.asyncAfter(deadline: .now() + 15) { step(off) } }
                    return
                }
                top = max(top, (j["top"] as? NSNumber)?.intValue ?? 0)
                let next = (j["next"] as? NSNumber)?.intValue ?? -1, u = (j["u"] as? [String]) ?? []
                let go = { if next >= 0 { step(next) } else { Store.d.set([min(top, now), full], forKey: key) } }
                guard !u.isEmpty, let body = try? JSONSerialization.data(withJSONObject: ["u": u]) else { go(); return }
                var req = URLRequest(url: root); req.httpMethod = "POST"; req.httpBody = body
                req.setValue("application/json", forHTTPHeaderField: "Content-Type"); req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
                URLSession.shared.dataTask(with: req) { _, r, _ in
                    let ok = (r as? HTTPURLResponse)?.statusCode == 200
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { if ok { go() } else { telling = "" } }
                }.resume()
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { step(0) }
    }
    /// `wide`: a backdrop across the screen; everything else is a card
    static func url(_ s: String, wide: Bool = false) -> URL? {
        guard !s.isEmpty else { return nil }
        if s.hasPrefix("~rl/") { return SchemeHandler.library("rl", String(s.dropFirst(4)), width: 360) }
        if s.hasPrefix("~pp/") { return SchemeHandler.library("pp", String(s.dropFirst(4)), width: 360) }
        var raw = s
        if s.hasPrefix("/img/"), let d = SchemeHandler.unb64u(String(s.dropFirst(5))) { raw = d }
        guard let u = URL(string: raw), u.scheme == "http" || u.scheme == "https" else { return nil }
        return SchemeHandler.poster(u, width: wide ? 1280 : 540)
    }
    func load(_ s: String, into v: UIImageView, placeholder: UIImage? = nil, wide: Bool = false) {
        let key = (wide ? s + "#w" : s) as NSString
        v.accessibilityIdentifier = s
        if let im = cache.object(forKey: key) { v.image = im; return }
        v.image = placeholder
        if misses.contains(s) { return }
        guard let u = Img.url(s, wide: wide) else { return }
        let lib = s.hasPrefix("~")
        var req = URLRequest(url: u); req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        if lib { req.cachePolicy = .useProtocolCachePolicy }     // a library «none» is never kept as if final
        session.dataTask(with: req) { [weak self, weak v] d, r, _ in
            let code = (r as? HTTPURLResponse)?.statusCode ?? 0
            if lib && code != 200 {     // the library knows none: the placeholder stays (a 404 is remembered for the session)
                if code == 404 { DispatchQueue.main.async { _ = self?.misses.insert(s) } }
                return
            }
            guard let d = d, !d.isEmpty else { return }
            Img.work.async {
                guard let small = Img.decode(d, maxPx: wide ? 1600 : 720) else { return }
                self?.cache.setObject(small, forKey: key, cost: Img.cost(small))
                DispatchQueue.main.async { if v?.accessibilityIdentifier == s { v?.image = small } }
            }
        }.resume()
    }
    /// the picture at most `maxPx` on its long side, already decoded (ImageIO: the full-size bitmap is never made)
    private static func decode(_ d: Data, maxPx: CGFloat) -> UIImage? {
        guard let src = CGImageSourceCreateWithData(d as CFData, [kCGImageSourceShouldCache: false] as CFDictionary) else { return nil }
        let o: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceShouldCacheImmediately: true,
                                  kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: maxPx]
        if let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, o as CFDictionary) { return UIImage(cgImage: cg) }
        return UIImage(data: d)?.preparingForDisplay()
    }
    private static func cost(_ im: UIImage) -> Int {
        guard let cg = im.cgImage else { return Int(im.size.width * im.size.height * 4) }
        return cg.bytesPerRow * cg.height
    }
}

/* ═══════════ the engine: the same JS engine as before, running in the hidden page; answers are JSON ═══════════ */
enum Api {
    static weak var host: WebVC?
    static var sid: String? { didSet { if let s = sid { host?.js("window.__shoofSid=" + WebVC.jsString(s)) } } }
    static var account: [String: Any] = [:]
    static var kind: String = ""
    static var relogin: (() -> Void)?

    /// GET/POST an /api/ path; the session rides in the query. One automatic re-login when the engine forgot us.
    static func call(_ path: String, method: String = "GET", body: [String: Any]? = nil, retry: Bool = true, fresh: Bool = false, _ cb: @escaping (Int, [String: Any]) -> Void) {
        guard let h = host else { cb(0, [:]); return }
        // the engine page is still starting (a cold start takes seconds): the lists show from the last answer saved
        // on this phone at once, and the fresh answer is fetched and saved for the next time
        let keep = Snap.wanted(path, method, body)
        if keep, !fresh, !h.isReady, let f = Snap.file(path), FileManager.default.fileExists(atPath: f.path) {
            DispatchQueue.global(qos: .userInitiated).async {
                let j = (try? Data(contentsOf: f)).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
                DispatchQueue.main.async {
                    if let j = j { cb(200, j); call(path, method: method, body: body, retry: retry, fresh: true) { _, _ in } }
                    else { call(path, method: method, body: body, retry: retry, fresh: true, cb) }
                }
            }
            return
        }
        let isLogin = path == "/api/login" || path == "/api/merge"
        // not logged in yet: one login for all the screens asking at the same time
        if sid == nil, !isLogin, let pl = Accounts.current {
            ensureLogin(pl) { ok, j in if ok { call(path, method: method, body: body, retry: false, cb) } else { cb(401, j) } }
            return
        }
        var p = path
        if let s = sid, path != "/api/login", path != "/api/merge" { p += (p.contains("?") ? "&" : "?") + "__sid=" + (s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s) }
        let b = body.flatMap { try? JSONSerialization.data(withJSONObject: $0) }.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        h.engine(p, method, b) { st, text in
            if keep && st == 200 { Snap.put(path, text) }
            let done: ([String: Any]) -> Void = { j in
                if st == 401, (j["error"] as? String) == "no_session", retry, let pl = Accounts.current {
                    sid = nil
                    ensureLogin(pl) { ok, _ in if ok { call(path, method: method, body: body, retry: false, cb) } else { cb(st, j) } }
                    return
                }
                cb(st, j)
            }
            let parse: (String) -> [String: Any] = { t in (t.data(using: .utf8).flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:] }
            // a long answer (a page of channels, a whole guide) is read off the main thread: the screen keeps moving meanwhile
            if (text as NSString).length > 24_000 {
                DispatchQueue.global(qos: .userInitiated).async { let j = parse(text); DispatchQueue.main.async { done(j) } }
            } else { done(parse(text)) }
        }
    }
    private static var waiting: [(Bool, [String: Any]) -> Void]? = nil
    static func ensureLogin(_ pl: [String: Any], _ cb: @escaping (Bool, [String: Any]) -> Void) {
        if waiting != nil { waiting?.append(cb); return }
        waiting = [cb]
        Accounts.login(pl) { ok, j in
            let w = waiting ?? []; waiting = nil
            w.forEach { $0(ok, j) }
        }
    }
    static func q(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s }
}

/// the last answer of each list (categories, rows, a show's page) per account, kept in the app's caches
enum Snap {
    private static let lists: Set<String> = ["/api/cats", "/api/items", "/api/hero", "/api/series", "/api/vod"]
    private static let q = DispatchQueue(label: "shoof.snap", qos: .utility)
    static func wanted(_ path: String, _ method: String, _ body: [String: Any]?) -> Bool {
        method == "GET" && body == nil && lists.contains(String(path.split(separator: "?").first ?? ""))
    }
    static func file(_ path: String) -> URL? {
        guard let a = Accounts.current, let d = try? JSONSerialization.data(withJSONObject: a, options: [.sortedKeys]),
              let dir = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("snap") else { return nil }
        let key = SHA256.hash(data: d + Data(path.utf8)).map { String(format: "%02x", $0) }.joined()
        return dir.appendingPathComponent(String(key.prefix(32)) + ".json")
    }
    static func put(_ path: String, _ text: String) {
        guard let f = file(path) else { return }
        q.async {
            let d = Data(text.utf8)
            guard d.count > 2, d.count < 8_000_000 else { return }
            try? FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? d.write(to: f, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        }
    }
}

/* ═══════════ accounts: the list, the current one, logging in ═══════════ */
enum Accounts {
    static var list: [[String: Any]] = Vault.load()
    static var current: [String: Any]? {
        if let c = Store.cur, let p = list.first(where: { ($0["id"] as? String) == c }) { return p }
        return list.first
    }
    static func name(_ p: [String: Any]) -> String {
        if let n = p["name"] as? String, !n.isEmpty { return n }
        if let h = (p["host"] as? String) ?? (p["url"] as? String), let u = URL(string: h.hasPrefix("http") ? h : "http://" + h), let host = u.host { return host }
        return L.t("playlists")
    }
    static func save() { Vault.save(list) }
    static func body(_ p: [String: Any]) -> [String: Any] {
        var b: [String: Any]
        switch p["kind"] as? String ?? "xtream" {
        case "m3u": b = ["kind": "m3u", "url": p["url"] ?? "", "ua": p["ua"] ?? ""]
        case "stalker": b = ["kind": "stalker", "portal": p["host"] ?? "", "mac": p["mac"] ?? ""]
        default: b = ["kind": "xtream", "host": p["host"] ?? "", "alts": p["alts"] ?? [], "user": p["user"] ?? "", "pass": p["pass"] ?? "", "ua": p["ua"] ?? ""]
        }
        // the playlist's own programme guide (XMLTV), as the website sends it at login
        if let g = p["epg"] as? String, !g.isEmpty { b["epg"] = g; b["epgOff"] = (p["epgOff"] as? NSNumber)?.intValue ?? 0 }
        return b
    }
    /// logs the engine in with this account (a merged library logs in each part, then joins them)
    static func login(_ p: [String: Any], _ cb: @escaping (Bool, [String: Any]) -> Void) {
        if (p["kind"] as? String) == "merge" {
            let ids = p["members"] as? [String] ?? []
            let parts = ids.compactMap { id in list.first { ($0["id"] as? String) == id } }.filter { ($0["kind"] as? String ?? "xtream") == "xtream" }
            guard parts.count >= 2 else { cb(false, ["error": "merge_needs_xtream"]); return }
            var sids = [String](repeating: "", count: parts.count), left = parts.count, bad: [String: Any]? = nil
            for (k, m) in parts.enumerated() {
                Api.call("/api/login", method: "POST", body: body(m), retry: false) { st, j in
                    if st == 200, let s = j["sid"] as? String { sids[k] = s } else { bad = j }
                    left -= 1
                    if left == 0 {
                        if let b = bad { cb(false, b); return }
                        Api.call("/api/merge", method: "POST", body: ["sids": sids, "names": parts.map { name($0) }], retry: false) { st2, j2 in
                            done(st2, j2, cb)
                        }
                    }
                }
            }
            return
        }
        Api.call("/api/login", method: "POST", body: body(p), retry: false) { st, j in done(st, j, cb) }
    }
    private static func done(_ st: Int, _ j: [String: Any], _ cb: (Bool, [String: Any]) -> Void) {
        if st == 200, let s = j["sid"] as? String {
            Api.sid = s; Api.account = j["account"] as? [String: Any] ?? [:]; Api.kind = j["kind"] as? String ?? ""
            cb(true, j)
        } else { cb(false, j) }
    }
    static func errorText(_ j: [String: Any]) -> String {
        let code = j["error"] as? String ?? "generic"
        var s = L.t("err_" + code)
        if s == "err_" + code { s = L.t("err_generic") }
        if let st = (j["status"] as? String) { s = s.replacingOccurrences(of: "{s}", with: st) }
        if let w = j["why"] as? String, !w.isEmpty { s += " [" + w + "]" }
        return s
    }
}
