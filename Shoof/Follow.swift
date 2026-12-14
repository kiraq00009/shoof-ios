import UIKit

/* ═══════════ shows that look after themselves: auto-download + new episodes ═══════════
   Per account, kept on this device. The provider is asked only for a show's episode list (never a stream),
   one show at a time through one line (Bg); the files go through Dl's one-at-a-time queue, held while the player is open. */

/// a show's episodes in order, as the web's seriesEps: season 0 (specials) left out, each with "se"
enum Eps {
    static func str(_ a: Any?) -> String {
        guard let a = a, !(a is NSNull) else { return "" }
        return "\(a)"
    }
    static func num(_ a: Any?) -> Int {
        if let n = a as? NSNumber { return n.intValue }
        return Int(str(a).trimmingCharacters(in: .whitespaces)) ?? 0
    }
    static func of(_ s: [String: Any]) -> [[String: Any]] {
        let seasons = (s["seasons"] as? [[String: Any]]) ?? []
        return seasons.filter { str($0["n"]) != "0" }
            .sorted { num($0["n"]) < num($1["n"]) }
            .flatMap { se -> [[String: Any]] in
                let n = num(se["n"])
                let eps = (se["eps"] as? [[String: Any]]) ?? []
                return eps.sorted { num($0["e"]) < num($1["e"]) }.map { e -> [String: Any] in var o = e; o["se"] = n; return o }
            }
    }
    /// watched to the end (more than 92%)
    static func done(_ e: [String: Any]) -> Bool {
        guard let m = Store.epMark("ep:" + str(e["id"])) else { return false }
        return m.d > 0 && m.t / m.d > 0.92
    }
    /// where the viewer is: the episode after the last finished one, or the one they stopped in
    static func frontier(_ showId: String, _ list: [[String: Any]]) -> Int {
        guard let c = Store.list("cont").first(where: { ($0["show"] as? String) == showId }) else { return 0 }
        let id = str(c["id"])
        guard let k = list.firstIndex(where: { str($0["id"]) == id }) else { return 0 }
        return done(list[k]) ? k + 1 : k
    }
    /// the episode's own name, without the show's name or «S1E3» (the web's epTitle)
    static func name(_ raw: String, _ show: String) -> String {
        var x = raw
        if let r = try? NSRegularExpression(pattern: "^(.*?)\\b(?:S\\d{1,3}\\s*E\\d{1,4}|\\d{1,2}x\\d{1,3})\\b\\s*[-:|.–]*\\s*", options: [.caseInsensitive]),
           let m = r.firstMatch(in: x, range: NSRange(x.startIndex..., in: x)), let rg = Range(m.range, in: x) {
            x = String(x[rg.upperBound...])
        }
        let base = show.replacingOccurrences(of: "\\s*\\([^)]*\\)\\s*$", with: "", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        if !base.isEmpty, x.lowercased().hasPrefix(base.lowercased()) {
            x = String(x.dropFirst(base.count))
            x = x.replacingOccurrences(of: "^\\s*\\([^)]*\\)", with: "", options: .regularExpression)
            x = x.replacingOccurrences(of: "^\\s*[-:|.–]+\\s*", with: "", options: .regularExpression)
        }
        x = x.trimmingCharacters(in: .whitespaces)
        if x.range(of: "^(episode|ep|حلقة|الحلقة)\\s*\\d+$", options: [.regularExpression, .caseInsensitive]) != nil
            || x.range(of: "^\\d+$", options: .regularExpression) != nil { return "" }
        return x
    }
    /// "00:42:10" / "42 min" → minutes
    static func mins(_ d0: String) -> Int {
        let d = d0.trimmingCharacters(in: .whitespaces)
        if d.isEmpty { return 0 }
        let p = d.split(separator: ":", omittingEmptySubsequences: false).map { Double(String($0).trimmingCharacters(in: .whitespaces)) }
        if p.count == 3, let a = p[0], let b = p[1], let c = p[2] { return Int((a * 60 + b + c / 60).rounded()) }
        if p.count == 2, let a = p[0], let b = p[1] { return Int((a + b / 60).rounded()) }
        guard let r = d.range(of: "^[0-9.]+", options: .regularExpression), let n = Double(String(d[r])) else { return 0 }
        return d.range(of: "min", options: .caseInsensitive) != nil || n < 400 ? Int(n.rounded()) : Int((n / 60).rounded())
    }
}

/// background asks to the provider, strictly one after another: most accounts allow one connection
enum Bg {
    typealias Job = (@escaping () -> Void) -> Void
    private static var q: [Job] = []
    private static var busy = false
    static func add(_ t: @escaping Job) {
        DispatchQueue.main.async { q.append(t); if !busy { next() } }
    }
    private static func next() {
        guard !q.isEmpty else { busy = false; return }
        let t = q.removeFirst()
        busy = true
        var once = false
        let finish: () -> Void = {
            if once { return }
            once = true
            DispatchQueue.main.async { next() }
        }
        // a reply that never comes must not stop the line for the whole session
        DispatchQueue.main.asyncAfter(deadline: .now() + 90) { finish() }
        t(finish)
    }
}

/* ═══════════ auto-download: keep the next two episodes, let go of the watched ones ═══════════ */
enum Sdl {
    /// a player is open: nothing goes to the provider meanwhile
    static var playerOpen: Bool { PlayerVC.current != nil || Api.host?.presentedViewController is PlayerVC || LivePreview.active }
    static func all() -> [String: [String: Any]] { Store.obj("sdl") }
    static func on(_ id: String) -> Bool { all()[id] != nil }
    static func set(_ sh: Item, _ on: Bool) {
        var m = all()
        if on { m[sh.id] = ["n": sh.n, "i": sh.i] } else { m.removeValue(forKey: sh.id) }
        Store.setObj("sdl", m)
        NotificationCenter.default.post(name: Dl.changed, object: nil)
    }
    /// the shows that download themselves, by name
    static func shows() -> [Item] {
        all().map { e -> Item in
            var it = Item(type: "series", id: e.key, n: e.value["n"] as? String ?? "")
            it.i = e.value["i"] as? String ?? ""
            return it
        }.sorted { $0.n.localizedCaseInsensitiveCompare($1.n) == .orderedAscending }
    }
    /// s0: the show's list when the page already has it (no need to ask again)
    static func run(_ id: String, _ s0: [String: Any]? = nil) { Bg.add { d in runNow(id, s0, d) } }
    /// all of them, one show after another (at most 8)
    static func runAll() { for id in all().keys.sorted().prefix(8) { run(id) } }
    /// back from the player: the show just watched moves on — never while a player is open
    static func closed(_ showId: String) {
        if showId.isEmpty || !on(showId) { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.5) { if !playerOpen { run(showId) } }
    }
    private static func runNow(_ id: String, _ s0: [String: Any]?, _ done: @escaping () -> Void) {
        if !on(id) || playerOpen { done(); return }
        let acc = Store.cur
        let go: ([String: Any]) -> Void = { s in
            if acc != Store.cur || playerOpen { done(); return }
            let list = Eps.of(s)
            let st = Eps.frontier(id, list)
            for e in list.prefix(st) {
                let k = "ep:" + Eps.str(e["id"])
                if Dl.shared.done(k) != nil && Eps.done(e) { Dl.shared.remove(k) }
            }
            let m = all()[id]
            let n0 = m?["n"] as? String ?? "", i0 = m?["i"] as? String ?? ""
            var sh = Item(type: "series", id: id, n: n0.isEmpty ? (s["n"] as? String ?? "") : n0)
            sh.i = i0.isEmpty ? (s["poster"] as? String ?? "") : i0
            Dl.shared.queueEps(sh, Array(list.dropFirst(st).prefix(2))) { _ in done() }
        }
        if let s = s0 { go(s) } else { Api.call("/api/series?id=" + Api.q(id)) { st, j in if st == 200 { go(j) } else { done() } } }
    }
}

/* ═══════════ new episodes of the shows you follow (being watched, or in your list) ═══════════ */
enum NewEps {
    private static func all() -> [String: [String: Any]] { Store.obj("ne") }
    private static func at(_ o: [String: Any]) -> Double { (o["at"] as? NSNumber)?.doubleValue ?? 0 }
    static func follow() -> [Item] {
        var seen = Set<String>(), out: [Item] = []
        for c in Store.list("cont").sorted(by: { at($0) > at($1) }) {
            let id = c["show"] as? String ?? ""
            guard (c["type"] as? String) == "ep", !id.isEmpty, !seen.contains(id) else { continue }
            seen.insert(id)
            var it = Item(type: "series", id: id, n: c["n"] as? String ?? ""); it.i = c["i"] as? String ?? ""
            out.append(it)
        }
        for f in Store.favs("series") where !seen.contains(f.id) { seen.insert(f.id); out.append(f) }
        return Array(out.prefix(12))
    }
    /// the show's page was opened: whatever is there now has been seen
    static func saw(_ id: String, _ s: [String: Any]) {
        var m = all()
        guard let r = m[id] else { return }
        let c = Eps.of(s).count
        let n = s["n"] as? String ?? "", i = r["i"] as? String ?? ""
        m[id] = ["c": c, "s": c, "n": n.isEmpty ? (r["n"] as? String ?? "") : n, "i": i.isEmpty ? (s["poster"] as? String ?? "") : i, "at": Date().timeIntervalSince1970]
        Store.setObj("ne", m)
    }
    /// the shows with more episodes than last seen, and how many more
    static func fresh() -> [(it: Item, n: Int)] {
        let m = all()
        return m.compactMap { e -> (it: Item, n: Int, at: Double)? in
            let d = Eps.num(e.value["c"]) - Eps.num(e.value["s"])
            guard d > 0 else { return nil }
            var it = Item(type: "series", id: e.key, n: e.value["n"] as? String ?? ""); it.i = e.value["i"] as? String ?? ""
            return (it, d, at(e.value))
        }.sorted { $0.at > $1.at }.map { (it: $0.it, n: $0.n) }
    }
    /// at most every 6 hours, one show at a time; tells back whether any show got more
    static func scan(_ done: @escaping (Bool) -> Void) {
        let now = Date().timeIntervalSince1970
        if now - Store.stamp("ne:at") < 6 * 3600 { done(false); return }
        Store.setStamp("ne:at", now)
        let acc = Store.cur
        var changed = false
        for f in follow() {
            Bg.add { d in
                if acc != Store.cur || Sdl.playerOpen { d(); return }
                Api.call("/api/series?id=" + Api.q(f.id)) { st, s in
                    if st == 200, acc == Store.cur, s["seasons"] != nil {
                        var m = all()
                        let c = Eps.of(s).count
                        if var r = m[f.id] {
                            if c > Eps.num(r["c"]) { changed = true }
                            r["c"] = c; r["at"] = Date().timeIntervalSince1970
                            if c < Eps.num(r["s"]) { r["s"] = c }
                            m[f.id] = r
                        } else {
                            let n = s["n"] as? String ?? ""
                            m[f.id] = ["c": c, "s": c, "n": n.isEmpty ? f.n : n, "i": f.i.isEmpty ? (s["poster"] as? String ?? "") : f.i, "at": Date().timeIntervalSince1970]
                        }
                        Store.setObj("ne", m)
                    }
                    d()
                }
            }
        }
        Bg.add { d in d(); if acc == Store.cur { done(changed) } }
    }
}

/// home opened: new episodes (every 6 h) then the auto-downloads (every hour), through the one line
enum Follow {
    static func home(_ changed: @escaping () -> Void) {
        if Api.kind == "m3u" || Store.kidsMode || Accounts.current == nil { return }
        NewEps.scan { ch in if ch { changed() } }
        let now = Date().timeIntervalSince1970
        if !Sdl.all().isEmpty && now - Store.stamp("sdl:at") > 3600 { Store.setStamp("sdl:at", now); Sdl.runAll() }
    }
}

/* ═══════════ «download» on a show's page: this season, from where the viewer is to the end, all of it, or by itself ═══════════ */
final class DlChooserVC: UIViewController {
    private let sh: Item
    private let s: [String: Any]
    private let seasonN: String
    private let sw = UISwitch()
    init(_ sh: Item, _ s: [String: Any], seasonN: String) { self.sh = sh; self.s = s; self.seasonN = seasonN; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    /// opens the chooser as a half sheet
    static func show(from vc: UIViewController, _ sh: Item, _ s: [String: Any], seasonN: String) {
        let c = DlChooserVC(sh, s, seasonN: seasonN)
        let n = Nav(c)
        n.modalPresentationStyle = .pageSheet
        if let sp = n.sheetPresentationController { sp.detents = [.medium(), .large()]; sp.prefersGrabberVisible = true }
        vc.present(n, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t("dl_show_t")
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        let scroll = UIScrollView(); scroll.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(scroll)
        let col = UIStackView(); col.axis = .vertical; col.spacing = 8; col.translatesAutoresizingMaskIntoConstraints = false
        col.isLayoutMarginsRelativeArrangement = true; col.layoutMargins = UIEdgeInsets(top: 12, left: 16, bottom: 24, right: 16)
        scroll.addSubview(col)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            col.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor), col.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            col.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor), col.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor)
        ])
        let list = Eps.of(s)
        let st = Eps.frontier(sh.id, list)
        let sn = Int(seasonN)
        let seEps: [[String: Any]] = (seasonN == "0" || sn == nil) ? [] : list.filter { Eps.num($0["se"]) == sn }
        let rest = Array(list.dropFirst(st))
        let nSeasons = ((s["seasons"] as? [[String: Any]]) ?? []).filter { Eps.str($0["n"]) != "0" && !(($0["eps"] as? [Any]) ?? []).isEmpty }.count
        if !seEps.isEmpty { col.addArrangedSubview(option("arrow.down.circle", L.t("season") + " " + seasonN, L.t("dl_n_eps", ["n": "\(seEps.count)"]), seEps)) }
        if !rest.isEmpty && rest.count < list.count { col.addArrangedSubview(option("forward.end", L.t("dl_rest"), L.t("dl_rest_s", ["n": "\(rest.count)"]), rest)) }
        if list.count > seEps.count { col.addArrangedSubview(option("square.stack", L.t("dl_all"), L.t("dl_all_s", ["n": "\(list.count)", "s": "\(nSeasons)"]), list)) }
        // the switch: the whole row takes the tap
        let sr = UIControl(); sr.backgroundColor = Theme.s1; sr.layer.cornerRadius = 12
        sr.accessibilityIdentifier = "sdl.switch"
        let stx = UIStackView(); stx.axis = .vertical; stx.spacing = 3; stx.isUserInteractionEnabled = false
        let t1 = UILabel(); t1.text = L.t("sdl_t"); t1.font = Theme.font(16, .bold); t1.textColor = Theme.tx
        let t2 = UILabel(); t2.text = L.t("sdl_s"); t2.font = Theme.font(12); t2.textColor = Theme.tx2; t2.numberOfLines = 0
        stx.addArrangedSubview(t1); stx.addArrangedSubview(t2)
        sw.isOn = Sdl.on(sh.id); sw.onTintColor = Theme.acc
        sw.addAction(UIAction { [weak self] _ in self?.toggle(fromSwitch: true) }, for: .valueChanged)
        sr.addAction(UIAction { [weak self] _ in self?.toggle(fromSwitch: false) }, for: .touchUpInside)
        [stx, sw].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; sr.addSubview($0) }
        NSLayoutConstraint.activate([
            stx.leadingAnchor.constraint(equalTo: sr.leadingAnchor, constant: 14), stx.topAnchor.constraint(equalTo: sr.topAnchor, constant: 12),
            stx.bottomAnchor.constraint(equalTo: sr.bottomAnchor, constant: -12), stx.trailingAnchor.constraint(equalTo: sw.leadingAnchor, constant: -10),
            sw.trailingAnchor.constraint(equalTo: sr.trailingAnchor, constant: -12), sw.centerYAnchor.constraint(equalTo: sr.centerYAnchor)
        ])
        if let last = col.arrangedSubviews.last { col.setCustomSpacing(12, after: last) }
        col.addArrangedSubview(sr)
        let foot = UILabel(); foot.text = L.t("dl_one"); foot.font = Theme.font(12); foot.textColor = Theme.tx3; foot.numberOfLines = 0
        col.addArrangedSubview(foot)
    }
    private func toggle(fromSwitch: Bool) {
        let now = fromSwitch ? sw.isOn : !Sdl.on(sh.id)
        Sdl.set(sh, now)
        if !fromSwitch { sw.setOn(now, animated: true) }
        Toast.show(L.t(now ? "sdl_on" : "sdl_off"))
        if now { Sdl.run(sh.id, s) }
    }
    private func option(_ icon: String, _ b: String, _ sub: String, _ eps: [[String: Any]]) -> UIView {
        let r = UIControl(); r.backgroundColor = Theme.s2; r.layer.cornerRadius = 12
        r.accessibilityLabel = b + ", " + sub; r.isAccessibilityElement = true; r.accessibilityTraits = .button
        let ic = UIImageView(image: UIImage(systemName: icon, withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)))
        ic.tintColor = Theme.acc; ic.contentMode = .center
        let tx = UIStackView(); tx.axis = .vertical; tx.spacing = 2
        let l1 = UILabel(); l1.text = b; l1.font = Theme.font(16, .bold); l1.textColor = Theme.tx
        let l2 = UILabel(); l2.text = sub; l2.font = Theme.font(13); l2.textColor = Theme.tx2
        tx.addArrangedSubview(l1); tx.addArrangedSubview(l2)
        [ic, tx].forEach { $0.isUserInteractionEnabled = false; $0.translatesAutoresizingMaskIntoConstraints = false; r.addSubview($0) }
        NSLayoutConstraint.activate([
            ic.leadingAnchor.constraint(equalTo: r.leadingAnchor, constant: 14), ic.centerYAnchor.constraint(equalTo: r.centerYAnchor), ic.widthAnchor.constraint(equalToConstant: 30),
            tx.leadingAnchor.constraint(equalTo: ic.trailingAnchor, constant: 12), tx.trailingAnchor.constraint(equalTo: r.trailingAnchor, constant: -14),
            tx.topAnchor.constraint(equalTo: r.topAnchor, constant: 12), tx.bottomAnchor.constraint(equalTo: r.bottomAnchor, constant: -12)
        ])
        let show = sh
        r.addAction(UIAction { [weak self] _ in
            self?.dismiss(animated: true)
            Dl.shared.queueEps(show, eps) { n in Toast.show(n > 0 ? L.t("dl_added", ["n": "\(n)"]) : L.t("dl_season_have")) }
        }, for: .touchUpInside)
        return r
    }
}
