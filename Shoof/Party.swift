import UIKit
import CryptoKit

/// «Watch with a friend»: everyone plays from their own account; the room only carries what is playing,
/// where it is and whether it is paused. Kept in memory only.
final class Party {
    static let shared = Party()
    /// the room server (one place to change)
    static let base = "https://easyplayerpro.com"   // the same rooms as the site
    static let changed = Notification.Name("shoofParty")

    private(set) var code: String?
    private(set) var tok: String?
    private(set) var people = 0
    private(set) var isHost = false
    var inRoom: Bool { code != nil && tok != nil }

    private var v = 0
    private var loopId = 0
    private var task: URLSessionDataTask?
    private var syncNext = false                    // first answer after joining: follow it whoever set it
    private var lastSt: [String: Any]?, stAt = Date()
    private var appliedAt = Date.distantPast        // our own programmatic changes are not user actions
    private var pending = false                     // apply lastSt when the player is ready
    private var expect: (key: String, at: Date)?    // a player we are opening for the room
    private var opening: (key: String, at: Date)?   // a room item we are still looking up / opening
    private(set) var quiet = false
    private var mapped: [String: String] = [:]      // room item key -> local item key
    private var sendWork: DispatchWorkItem?

    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 40
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        c.urlCache = nil
        return URLSession(configuration: c)
    }()

    /* ── helpers ── */
    /// first 12 hex chars of SHA1("shoof-party:" + host of the account's server)
    static var myPH: String {
        guard var p = Accounts.current else { return "" }
        if (p["kind"] as? String) == "merge", let m = (p["members"] as? [String])?.first,
           let q = Accounts.list.first(where: { ($0["id"] as? String) == m }) { p = q }
        var raw = ((p["host"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if raw.isEmpty { raw = ((p["url"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        if raw.isEmpty { return "" }
        let u = URL(string: raw.lowercased().hasPrefix("http") ? raw : "http://" + raw)
        let h = (u?.host ?? "").lowercased()
        if h.isEmpty { return "" }
        let dg = Insecure.SHA1.hash(data: Data(("shoof-party:" + h).utf8))
        let hex = dg.map { String(format: "%02x", $0) }.joined()
        return String(hex.prefix(12))
    }
    static func num(_ a: Any?) -> Int {
        if let n = a as? NSNumber { return n.intValue }
        if let s = a as? String { return Int(s) ?? 0 }
        return 0
    }
    static func str(_ a: Any?) -> String {
        guard let a = a, !(a is NSNull) else { return "" }
        return "\(a)"
    }
    static func bool(_ a: Any?) -> Bool {
        if let n = a as? NSNumber { return n.boolValue }
        if let s = a as? String { return s == "1" || s == "true" }
        return false
    }
    static func key(_ it: [String: Any]) -> String { str(it["t"]) + ":" + str(it["id"]) }
    /// a name without a provider tag ("AR - ") or a year in brackets
    static func clean(_ s: String) -> String {
        var t = s
        if let r = t.range(of: "^\\s*[\\[(|]?[A-Z]{2,3}[\\])|]?\\s*[-:|]\\s*", options: .regularExpression) { t.removeSubrange(r) }
        t = t.replacingOccurrences(of: "\\(\\d{4}\\)", with: "", options: .regularExpression)
        return t.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    static func norm(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in clean(s).lowercased().unicodeScalars where CharacterSet.alphanumerics.contains(u) { out.append(u) }
        return String(out)
    }
    private func notify() { NotificationCenter.default.post(name: Party.changed, object: nil) }

    @discardableResult
    private func call(_ path: String, _ q: [String: String], post: [String: Any]? = nil, timeout: TimeInterval = 15,
                      _ cb: @escaping (Int, [String: Any]) -> Void) -> URLSessionDataTask? {
        guard var c = URLComponents(string: Party.base + path) else { cb(0, [:]); return nil }
        c.queryItems = [URLQueryItem(name: "app", value: "1")] + q.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let u = c.url else { cb(0, [:]); return nil }
        var r = URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: timeout)
        if let b = post {
            r.httpMethod = "POST"
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: b)
        }
        let t = session.dataTask(with: r) { d, resp, _ in
            let st = (resp as? HTTPURLResponse)?.statusCode ?? 0
            let j = (d.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]) ?? [:]
            DispatchQueue.main.async { cb(st, j) }
        }
        t.resume()
        return t
    }

    /* ── the room ── */
    private func enter(_ j: [String: Any], joined: Bool) -> Bool {
        let c = Party.str(j["code"]), t = Party.str(j["tok"])
        guard !c.isEmpty, !t.isEmpty else { return false }
        loopId += 1; task?.cancel()
        code = c; tok = t
        v = joined ? -1 : Party.num(j["v"])           // v=-1: the first wait answers at once with the room's state
        people = max(1, Party.num(j["n"]))
        readHost(j["host"])
        syncNext = joined
        lastSt = nil; pending = false; expect = nil; opening = nil; mapped = [:]
        notify()
        wait()
        return true
    }
    private func readHost(_ h: Any?) {
        if let s = h as? String { isHost = s == tok } else if h != nil { isHost = Party.bool(h) }
    }
    func create(_ done: @escaping (Bool) -> Void) {
        call("/api/party/new", ["ph": Party.myPH], post: [:]) { [weak self] st, j in
            guard let s = self else { return }
            let ok = st == 200 && s.enter(j, joined: false)
            if !ok { Toast.show(L.t("party_err")) }
            done(ok)
        }
    }
    func join(_ c: String, _ done: @escaping (Bool) -> Void) {
        call("/api/party/join", ["code": c, "ph": Party.myPH]) { [weak self] st, j in
            guard let s = self else { return }
            if st == 404 { Toast.show(L.t("party_no_room")); done(false); return }
            if st == 429 { Toast.show(L.t("party_full")); done(false); return }
            let ok = st == 200 && s.enter(j, joined: true)
            if !ok { Toast.show(L.t("party_err")) }
            done(ok)
        }
    }
    func leave() {
        if let c = code, let t = tok { call("/api/party/leave", ["code": c, "tok": t], post: [:]) { _, _ in } }
        reset()
        Toast.show(L.t("party_left"))
    }
    private func reset() {
        loopId += 1; task?.cancel(); task = nil
        sendWork?.cancel(); sendWork = nil
        code = nil; tok = nil; people = 0; isHost = false; v = 0
        lastSt = nil; pending = false; expect = nil; opening = nil; mapped = [:]; syncNext = false
        notify()
    }

    /// the long poll: one loop at a time, forever while in a room
    private func wait() {
        guard let c = code, let t = tok else { return }
        let my = loopId
        task = call("/api/party/wait", ["code": c, "tok": t, "v": "\(v)"], timeout: 40) { [weak self] st, j in
            guard let s = self, s.loopId == my, s.inRoom else { return }
            if Party.bool(j["gone"]) || st == 404 || st == 410 {
                s.reset(); Toast.show(L.t("party_gone")); return
            }
            if st != 200 {
                DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak s] in if let s = s, s.loopId == my { s.wait() } }
                return
            }
            s.got(j)
            s.wait()
        }
    }
    private func got(_ j: [String: Any]) {
        let nv = j["v"] != nil ? Party.num(j["v"]) : v
        let changed = nv != v
        v = nv
        if j["n"] != nil {
            let n = Party.num(j["n"])
            if n > people && !syncNext { Toast.show(L.t("party_joined")) }
            if n != people { people = n; notify() }
        }
        if j["host"] != nil { readHost(j["host"]) }
        let first = syncNext
        syncNext = false
        guard let st = j["st"] as? [String: Any], st["it"] is [String: Any] else { return }
        let by = Party.str(st["by"])
        guard by != (tok ?? ""), first || changed else { return }
        lastSt = st
        stAt = Date().addingTimeInterval(-Double(Party.num(j["age"])) / 1000)   // when the room's state was set
        apply()
    }
    /// where the room is now
    private func target() -> Double {
        guard let st = lastSt else { return 0 }
        let pos = (st["pos"] as? NSNumber)?.doubleValue ?? Double(Party.str(st["pos"])) ?? 0
        return Party.bool(st["paused"]) ? pos : pos + Date().timeIntervalSince(stAt)
    }

    /* ── following the room ── */
    private func apply() {
        guard let st = lastSt, let it = st["it"] as? [String: Any] else { return }
        let t = Party.str(it["t"])
        guard ["vod", "ep", "live"].contains(t) else { return }
        if let p = PlayerVC.current {
            if same(p, it) { pending = true; sync(p); return }
            let mine = isMine(it)
            if let cur = p.partyItem, Party.str(cur["t"]) == t {
                var moved = false
                quiet = true
                if t == "ep" {
                    let sameShow = mine ? Party.str(cur["show"]) == Party.str(it["show"]) && !Party.str(it["show"]).isEmpty
                                        : Party.norm(Party.str(cur["sn"])) == Party.norm(Party.str(it["sn"]))
                    if sameShow { moved = p.partyGoEpisode(id: Party.str(it["id"]), se: Party.num(it["se"]), e: Party.num(it["e"]), sameServer: mine) }
                } else if t == "live" {
                    moved = p.partyGoChannel(id: Party.str(it["id"]), name: Party.str(it["n"]), sameServer: mine)
                }
                quiet = false
                if moved {
                    mapped[Party.key(it)] = p.partyKey
                    appliedAt = Date(); pending = true
                    Toast.show(L.t("party_synced"))
                    return
                }
            }
            p.partyClose { [weak self] in self?.apply() }   // the room's latest state, read again after closing
            return
        }
        // still opening this item: the player picks up the latest state when it is ready
        if let o = opening, o.key == Party.key(it), Date().timeIntervalSince(o.at) < 30 { pending = true; return }
        open(it)
    }
    private func isMine(_ it: [String: Any]) -> Bool { let m = Party.myPH; return !m.isEmpty && Party.str(it["ph"]) == m }
    private func same(_ p: PlayerVC, _ it: [String: Any]) -> Bool {
        guard let cur = p.partyItem, Party.str(cur["t"]) == Party.str(it["t"]) else { return false }
        let rk = Party.key(it), lk = Party.key(cur)
        if let m = mapped[rk], m == lk { return true }
        if isMine(it) { return rk == lk }
        if Party.str(it["t"]) == "ep" {
            return Party.norm(Party.str(cur["sn"])) == Party.norm(Party.str(it["sn"]))
                && Party.num(cur["se"]) == Party.num(it["se"]) && Party.num(cur["e"]) == Party.num(it["e"])
        }
        return Party.norm(Party.str(cur["n"])) == Party.norm(Party.str(it["n"]))
    }
    /// position + paused, once the player plays
    private func sync(_ p: PlayerVC) {
        guard let st = lastSt, let it = st["it"] as? [String: Any] else { pending = false; return }
        if Party.str(it["t"]) == "live" { pending = false; return }
        guard p.partyReady else { pending = true; return }
        pending = false
        let paused = Party.bool(st["paused"]), to = target()
        var did = false
        if abs(p.partyTime - to) > 3 { p.partySeek(to); did = true }
        if paused != p.partyPaused { p.partySetPaused(paused); did = true }
        if did { appliedAt = Date(); Toast.show(L.t("party_synced")) }
    }
    /// called by the player when its picture starts
    func playerReady(_ p: PlayerVC) {
        guard inRoom, pending, let it = lastSt?["it"] as? [String: Any] else { return }
        if same(p, it) { sync(p) } else { pending = false }
    }

    /// opens the room's item in this account: by id on the same server, else by name
    private func open(_ it: [String: Any]) {
        let t = Party.str(it["t"]), mine = isMine(it)
        let id = Party.str(it["id"]), n = Party.str(it["n"])
        opening = (Party.key(it), Date())
        Toast.show(L.t("party_opening"))
        switch t {
        case "vod":
            if mine && !id.isEmpty {
                var m = Item(type: "vod", id: id, n: n); m.x = Party.str(it["x"]); m.y = Party.str(it["sub"])
                openVod(m, Party.key(it))
            } else {
                find(n, "vod") { [weak self] m in if let m = m { self?.openVod(m, Party.key(it)) } }
            }
        case "ep":
            let show = Party.str(it["show"]), sn = Party.str(it["sn"]).isEmpty ? n : Party.str(it["sn"])
            let se = Party.num(it["se"]), e = Party.num(it["e"])
            if mine && !show.isEmpty {
                openEp(Item(type: "series", id: show, n: sn), epId: id, se: se, e: e, Party.key(it))
            } else {
                find(sn, "series") { [weak self] s in if let s = s { self?.openEp(s, epId: "", se: se, e: e, Party.key(it)) } }
            }
        case "live":
            if mine && !id.isEmpty {
                openLive(Item(type: "live", id: id, n: n), Party.key(it))
            } else {
                find(n, "live") { [weak self] c in if let c = c { self?.openLive(c, Party.key(it)) } }
            }
        default: break
        }
    }
    private func willOpen(_ local: String, _ remote: String) {
        mapped[remote] = local
        expect = (local, Date())
        pending = true; appliedAt = Date()
    }
    private func openVod(_ m: Item, _ rk: String) {
        guard inRoom else { return }
        willOpen("vod:" + m.id, rk)
        Play.movie(m, from: target())
    }
    private func openLive(_ c: Item, _ rk: String) {
        guard inRoom else { return }
        willOpen("live:" + c.id, rk)
        Play.live([c], index: 0)
    }
    private func openEp(_ sh: Item, epId: String, se: Int, e: Int, _ rk: String) {
        Api.call("/api/series?id=" + Api.q(sh.id)) { [weak self] st, j in
            guard let s = self, s.inRoom else { return }
            let flat: [[String: Any]] = ((j["seasons"] as? [[String: Any]]) ?? []).flatMap { sn -> [[String: Any]] in
                let num = Int(Party.str(sn["n"])) ?? 0
                return ((sn["eps"] as? [[String: Any]]) ?? []).map { ep -> [String: Any] in var o = ep; o["se"] = num; return o }
            }
            var k: Int? = nil
            if !epId.isEmpty { k = flat.firstIndex { Party.str($0["id"]) == epId } }
            if k == nil && (se > 0 || e > 0) { k = flat.firstIndex { Party.num($0["se"]) == se && Party.num($0["e"]) == e } }
            guard st == 200, let i = k else { s.opening = nil; Toast.show(L.t("party_nf", ["n": sh.n])); return }
            var show = sh
            if show.i.isEmpty { show.i = Party.str(j["poster"]) }
            s.willOpen("ep:" + Party.str(flat[i]["id"]), rk)
            Play.episodes(show: show, eps: flat, index: i, from: s.target())
        }
    }
    /// search this account by name: the exact (normalised) name, else the first result
    private func find(_ name: String, _ type: String, _ cb: @escaping (Item?) -> Void) {
        let q = Party.clean(name)
        guard !q.isEmpty else { opening = nil; Toast.show(L.t("party_nf", ["n": name])); cb(nil); return }
        Api.call("/api/search?q=\(Api.q(q))&lang=" + L.lang) { [weak self] _, j in
            guard let s = self, s.inRoom else { cb(nil); return }
            let items = ((j[type] as? [[String: Any]]) ?? []).compactMap { Item($0, type: type) }
            let want = Party.norm(name)
            let hit = items.first(where: { Party.norm($0.n) == want }) ?? items.first
            if hit == nil { s.opening = nil; Toast.show(L.t("party_nf", ["n": name])) }
            cb(hit)
        }
    }

    /* ── telling the room ── */
    /// the player opened an item (or moved to another one)
    func opened(_ p: PlayerVC, at: Double) {
        guard inRoom, !quiet, let it = p.partyItem else { return }
        let k = Party.key(it)
        if let e = expect, Date().timeIntervalSince(e.at) < 30 {
            expect = nil; opening = nil
            if e.key == k { return }                                  // we opened it for the room
            DispatchQueue.main.async { [weak self] in self?.apply() } // an older open landed: follow the room again
            return
        }
        expect = nil; opening = nil; pending = false; lastSt = nil
        sendWork?.cancel(); sendWork = nil
        send(it, pos: at, paused: false)
    }
    /// pause / play / seek by the viewer (pos / paused when already known)
    func user(_ p: PlayerVC, pos: Double? = nil, paused: Bool? = nil) {
        guard inRoom, !p.partyLive, Date().timeIntervalSince(appliedAt) > 1.5 else { return }
        pending = false; lastSt = nil
        let at = Date()
        sendWork?.cancel()
        let w = DispatchWorkItem { [weak self, weak p] in
            guard let s = self, let p = p, let it = p.partyItem else { return }
            let pz = paused ?? p.partyPaused
            var ps = pos ?? p.partyTime
            if pos != nil && !pz { ps += Date().timeIntervalSince(at) }
            s.send(it, pos: ps, paused: pz)
        }
        sendWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45, execute: w)
    }
    private func send(_ it: [String: Any], pos: Double, paused: Bool) {
        guard let c = code, let t = tok else { return }
        let body: [String: Any] = ["it": it, "pos": max(0, pos), "paused": paused]
        call("/api/party/set", ["code": c, "tok": t], post: body) { st, _ in
            if st == 0 || st >= 500 { NSLog("shoof: party set failed %d", st) }
        }
    }
}

/* ═══════════ the room screen (from the settings) ═══════════ */
final class PartyVC: UIViewController, UITextFieldDelegate {
    private let scroll = UIScrollView()
    private let stack = UIStackView()
    private let field = UITextField()
    private let spin = UIActivityIndicatorView(style: .medium)
    private weak var shareB: UIButton?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t("party_t")
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(scroll)
        stack.axis = .vertical; stack.spacing = 14; stack.translatesAutoresizingMaskIntoConstraints = false; scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 24), stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -40),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20), stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20)
        ])
        field.keyboardType = .numberPad
        field.textAlignment = .center
        field.semanticContentAttribute = .forceLeftToRight
        field.font = .monospacedDigitSystemFont(ofSize: 26, weight: .bold)
        field.textColor = Theme.tx; field.backgroundColor = Theme.s1; field.layer.cornerRadius = 14
        field.layer.borderWidth = 1; field.layer.borderColor = Theme.line.cgColor
        field.attributedPlaceholder = NSAttributedString(string: L.t("party_code_ph"), attributes: [.foregroundColor: Theme.tx3, .font: Theme.font(16, .medium)])
        field.delegate = self
        field.heightAnchor.constraint(equalToConstant: 58).isActive = true
        spin.color = Theme.acc; spin.hidesWhenStopped = true
        NotificationCenter.default.addObserver(self, selector: #selector(draw), name: Party.changed, object: nil)
        draw()
    }

    private func label(_ s: String, _ size: CGFloat, _ w: UIFont.Weight, _ c: UIColor) -> UILabel {
        let l = UILabel(); l.text = s; l.font = Theme.font(size, w); l.textColor = c; l.numberOfLines = 0; l.textAlignment = .center
        return l
    }
    private func big(_ b: UIButton) -> UIButton { b.heightAnchor.constraint(greaterThanOrEqualToConstant: 54).isActive = true; return b }

    @objc private func draw() {
        stack.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let ic = UIImageView(image: UIImage(systemName: "person.2.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 44, weight: .semibold)))
        ic.tintColor = Theme.acc; ic.contentMode = .center
        ic.heightAnchor.constraint(equalToConstant: 64).isActive = true
        stack.addArrangedSubview(ic)
        let pty = Party.shared
        if let code = pty.code {
            stack.addArrangedSubview(label(L.t("party_code"), 14, .semibold, Theme.tx2))
            let cl = UILabel()
            cl.attributedText = NSAttributedString(string: code, attributes: [.kern: 8, .font: UIFont.monospacedDigitSystemFont(ofSize: 52, weight: .heavy), .foregroundColor: Theme.acc])
            cl.textAlignment = .center; cl.adjustsFontSizeToFitWidth = true; cl.minimumScaleFactor = 0.5
            cl.accessibilityLabel = code.map { String($0) }.joined(separator: " ")
            stack.addArrangedSubview(cl)
            stack.addArrangedSubview(label(L.t("party_people", ["n": "\(max(1, pty.people))"]), 16, .bold, Theme.tx))
            stack.setCustomSpacing(22, after: stack.arrangedSubviews.last!)
            let share = big(pill(L.t("party_share"), icon: "square.and.arrow.up", filled: true))
            share.addAction(UIAction { [weak self] _ in self?.share() }, for: .touchUpInside)
            shareB = share
            stack.addArrangedSubview(share)
            let leave = big(pill(L.t("party_leave"), icon: "xmark.circle", filled: false))
            leave.tintColor = UIColor(red: 1, green: 0.42, blue: 0.38, alpha: 1)
            leave.addAction(UIAction { _ in Party.shared.leave() }, for: .touchUpInside)
            stack.addArrangedSubview(leave)
            stack.setCustomSpacing(22, after: leave)
            stack.addArrangedSubview(label(L.t("party_hint"), 14, .regular, Theme.tx2))
        } else {
            stack.addArrangedSubview(label(L.t("party_t"), 24, .heavy, Theme.tx))
            stack.addArrangedSubview(label(L.t("party_intro"), 15, .regular, Theme.tx2))
            stack.setCustomSpacing(26, after: stack.arrangedSubviews.last!)
            let nb = big(pill(L.t("party_new"), icon: "plus.circle.fill", filled: true))
            nb.addAction(UIAction { [weak self] _ in self?.create() }, for: .touchUpInside)
            stack.addArrangedSubview(nb)
            stack.setCustomSpacing(30, after: nb)
            stack.addArrangedSubview(field)
            let jb = big(pill(L.t("party_join"), icon: "arrow.right.circle.fill", filled: false))
            jb.addAction(UIAction { [weak self] _ in self?.join() }, for: .touchUpInside)
            stack.addArrangedSubview(jb)
            stack.addArrangedSubview(label(L.t("party_foot"), 13, .regular, Theme.tx3))
        }
        stack.addArrangedSubview(spin)
    }
    private func create() {
        guard !spin.isAnimating else { return }
        view.endEditing(true); spin.startAnimating()
        Party.shared.create { [weak self] _ in self?.spin.stopAnimating() }
    }
    private func join() {
        let c = (field.text ?? "").filter { $0.isASCII && $0.isNumber }
        guard c.count == 6 else { Toast.show(L.t("party_code_ph")); return }
        guard !spin.isAnimating else { return }
        view.endEditing(true); spin.startAnimating()
        Party.shared.join(c) { [weak self] ok in
            self?.spin.stopAnimating()
            if ok { self?.field.text = "" }
        }
    }
    private func share() {
        guard let c = Party.shared.code else { return }
        let a = UIActivityViewController(activityItems: [L.t("party_share_msg", ["c": c])], applicationActivities: nil)
        if let pop = a.popoverPresentationController, let b = shareB { pop.sourceView = b; pop.sourceRect = b.bounds }
        present(a, animated: true)
    }
    func textField(_ t: UITextField, shouldChangeCharactersIn r: NSRange, replacementString s: String) -> Bool {
        let cur = (t.text ?? "") as NSString
        let next = cur.replacingCharacters(in: r, with: s)
        // keep Western digits only, at most 6 (Arabic-Indic digits are converted)
        let digits = String(next.compactMap { ch -> Character? in
            guard let v = ch.wholeNumberValue, v >= 0, v <= 9 else { return nil }
            return Character(String(v))
        }.prefix(6))
        if digits != next { t.text = digits; return false }
        return true
    }
}
