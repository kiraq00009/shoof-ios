import UIKit

/// Opens the native player through the engine (it resolves the addresses, then the page posts «play» back),
/// and keeps what the player reports: where each film / episode stopped, the intro of each show, the kids' minutes.
enum Play {
    private struct Ctx {
        var type: String
        var single: Item? = nil
        var show: Item? = nil
        var eps: [[String: Any]] = []
        var list: [Item] = []
    }
    private static var ctx: Ctx?
    /// poster of what is playing (watch-together): a plain address, not the engine's /img/ form
    static var poster: String {
        let s = ctx?.single?.i ?? ctx?.show?.i ?? ""
        if s.hasPrefix("/img/"), let d = SchemeHandler.unb64u(String(s.dropFirst(5))) { return d }
        return s
    }

    static func movie(_ it: Item, from: Double = 0) {
        if let e = Dl.shared.done("vod:" + it.id) { local(e, from: from); return }
        ctx = Ctx(type: "vod", single: it)
        go(["type": "vod", "id": it.id, "x": it.x, "title": it.n, "sub": it.y, "startAt": from, "poster": it.i, "r": it.r])
    }
    /// eps: [{id, x, t, se, e, i}] of the whole show, in order
    static func episodes(show: Item, eps: [[String: Any]], index: Int, from: Double) {
        guard index >= 0, index < eps.count else { return }
        if let d = Dl.shared.done("ep:\(eps[index]["id"] ?? "")") { ctx = Ctx(type: "ep", show: show, eps: [eps[index]]); local(d, from: from, keepCtx: true); return }
        ctx = Ctx(type: "ep", show: show, eps: eps)
        var o: [String: Any] = ["type": "ep", "id": "\(eps[index]["id"] ?? "")", "x": eps[index]["x"] ?? "", "title": show.n, "sub": epLabel(eps[index]),
                                "startAt": from, "epIndex": index, "episodes": eps.map { e -> [String: Any] in ["id": "\(e["id"] ?? "")", "x": e["x"] ?? "", "t": e["t"] ?? "", "se": e["se"] ?? 0, "e": e["e"] ?? 0] }]
        o["showId"] = show.id
        o["poster"] = show.i; o["r"] = show.r; o["year"] = show.y      // the player's top bar: real facts only
        o["intro"] = Store.intro(show.id)
        go(o)
    }
    static func live(_ list: [Item], index: Int) {
        guard index >= 0, index < list.count else { return }
        let L = Array(list.prefix(3000))
        Store.addRecentLive(L[index])
        ctx = Ctx(type: "live", list: L)
        go(["type": "live", "id": L[index].id, "title": L[index].n, "index": index,
            "list": L.map { c -> [String: Any] in ["id": c.id, "n": c.n, "no": c.no] },
            "account": ["max": (Api.account["max"] as? NSNumber)?.intValue ?? 0, "perAccount": (Api.account["perAccount"] as? Bool) ?? false] as [String: Any]])
    }
    /// a past programme of a channel with archive
    static func archive(_ ch: Item, start: Double, end: Double, title: String) {
        ctx = Ctx(type: "catch", single: ch)
        go(["type": "catch", "id": ch.id, "title": ch.n, "sub": title, "ps": Int(start), "pe": Int(end)])
    }
    /// a downloaded film / episode: straight to the player, no internet needed
    static func local(_ e: [String: Any], from f0: Double? = nil, keepCtx: Bool = false) {
        if Store.kidsLeft() == 0 { kidsWall(); return }
        let key = e["key"] as? String ?? "", isEp = (e["type"] as? String) == "ep"
        if !keepCtx {
            if isEp {
                let sh = (e["show"] as? [String: Any]).flatMap { Item($0, type: "series") } ?? Item(type: "series", id: "", n: e["n"] as? String ?? "")
                ctx = Ctx(type: "ep", show: sh, eps: [["id": e["id"] ?? "", "x": e["x"] ?? "", "se": e["se"] ?? 0, "e": e["e"] ?? 0, "t": e["t"] ?? ""]])
            } else {
                var it = Item(type: "vod", id: e["id"] as? String ?? "", n: e["n"] as? String ?? "")
                it.i = e["i"] as? String ?? ""; it.x = "\(e["x"] ?? "")"; it.y = e["sub"] as? String ?? ""
                ctx = Ctx(type: "vod", single: it)
            }
        }
        let m = isEp ? Store.epMark(key) : Store.progress(key)
        let from = f0 ?? (m.map { $0.t > 30 && ($0.d <= 0 || $0.t < $0.d - 90) ? $0.t : 0 } ?? 0)
        var o: [String: Any] = ["type": isEp ? "ep" : "vod", "id": e["id"] ?? "", "x": e["x"] ?? "", "title": e["n"] ?? "", "sub": e["sub"] ?? "",
                                "startAt": from, "local": true, "autoNext": false, "kl": Store.kidsLeft(),
                                "urls": [[Dl.shared.fileURL(e).absoluteString]],
                                "tx": ["intro": L.t("skip_intro"), "next": L.t("next_ep"), "nextIn": L.t("next_in", ["n": "%d"]), "cancel": L.t("cancel"), "over": L.t("kids_over")]]
        if isEp, let sh = ctx?.show { o["showId"] = sh.id; o["intro"] = Store.intro(sh.id) }
        if isEp { o["se"] = e["se"] ?? 0; o["e"] = e["e"] ?? 0 }   // for watch-together
        Api.host?.openPlayer(o)
    }
    static func epLabel(_ e: [String: Any]) -> String {
        let se = (e["se"] as? NSNumber)?.intValue ?? 0, n = (e["e"] as? NSNumber)?.intValue ?? 0
        let t = e["t"] as? String ?? ""
        let head = L.t("season") + " \(se) · " + L.t("episode") + " \(n)"
        return t.isEmpty || t.contains("E\(n)") ? head : head + " · " + t
    }

    private static func go(_ o0: [String: Any]) {
        if Store.kidsLeft() == 0 { kidsWall(); return }
        var o = o0
        o["autoNext"] = Store.autoNext
        o["kl"] = Store.kidsLeft()
        o["tx"] = ["intro": L.t("skip_intro"), "next": L.t("next_ep"), "nextIn": L.t("next_in", ["n": "%d"]), "cancel": L.t("cancel"), "over": L.t("kids_over")]
        send(o)
    }
    /// hands the options to the engine page; logs in first when the engine has no session yet (the addresses need one)
    static func send(_ o: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: o), let j = String(data: d, encoding: .utf8) else { return }
        let fire = { Api.host?.js("window.ShoofNative.play(" + WebVC.jsString(j) + ")") }
        if Api.sid != nil { fire(); return }
        guard let pl = Accounts.current else { return }
        Api.ensureLogin(pl) { ok, j2 in if ok { fire() } else { Toast.show(Accounts.errorText(j2)) } }
    }

    /* ── what the player reports ── */
    static func progress(_ k: Int, _ t: Double, _ d: Double) {
        guard let c = ctx else { return }
        if c.type == "vod", let it = c.single {
            Store.saveProgress(["key": "vod:" + it.id, "type": "vod", "id": it.id, "n": it.n, "i": it.i, "x": it.x, "y": it.y, "t": t, "d": d])
        } else if c.type == "ep", let sh = c.show, k >= 0, k < c.eps.count {
            let e = c.eps[k], id = "\(e["id"] ?? "")"
            Store.saveProgress(["key": "ep:" + id, "type": "ep", "id": id, "x": e["x"] ?? "", "show": sh.id, "n": sh.n, "i": sh.i, "sub": epLabel(e), "t": t, "d": d])
        }
        NotificationCenter.default.post(name: .shoofPlayed, object: nil)
    }
    static func liveAt(_ k: Int) {
        guard let c = ctx, c.type == "live", k >= 0, k < c.list.count else { return }
        Store.d.set(c.list[k].dict, forKey: "lastLive:" + (Store.cur ?? "x"))
    }
    static func intro(_ sec: Double) {
        guard let sh = ctx?.show, sec > 0 else { return }
        Store.setIntro(sh.id, sec)
    }
    static func kids(_ sec: Double, _ over: Bool) {
        if sec > 0 { Store.kidsAdd(sec) }
        if over || Store.kidsLeft() == 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { kidsWall() } }
    }

    /// the day's watching time is used up: a parent can add half an hour with the code
    static func kidsWall() {
        guard let top = Api.host?.topMost() else { return }
        let a = UIAlertController(title: L.t("kids_over"), message: L.t("kids_over_s"), preferredStyle: .alert)
        a.addAction(UIAlertAction(title: L.t("close"), style: .cancel))
        a.addAction(UIAlertAction(title: L.t("kids_more"), style: .default) { _ in
            Pin.ask(on: top) { ok in if ok { Store.kidsBonus(1800) } }
        })
        top.present(a, animated: true)
    }
}

extension UIViewController {
    func topMost() -> UIViewController {
        var v: UIViewController = self
        while let p = v.presentedViewController { v = p }
        return v
    }
}

/// asks for the parents' code (when there is one)
enum Pin {
    static func ask(on vc: UIViewController, _ done: @escaping (Bool) -> Void) {
        if Store.pin.isEmpty { done(true); return }
        let a = UIAlertController(title: L.t("enter_pin"), message: nil, preferredStyle: .alert)
        a.addTextField { f in f.keyboardType = .numberPad; f.isSecureTextEntry = true; f.textAlignment = .center }
        a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel) { _ in done(false) })
        a.addAction(UIAlertAction(title: L.t("unlock"), style: .default) { _ in
            let ok = a.textFields?.first?.text == Store.pin
            if !ok { Toast.show(L.t("wrong_pin")) }
            done(ok)
        })
        vc.present(a, animated: true)
    }
}

/// a short message at the bottom of the screen
enum Toast {
    static func show(_ s: String) {
        guard let w = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.windows.first }).first else { return }
        let l = PadLabel()
        l.text = s; l.font = Theme.font(14, .semibold); l.textColor = Theme.tx; l.numberOfLines = 0; l.textAlignment = .center
        l.backgroundColor = Theme.s2; l.layer.cornerRadius = 14; l.clipsToBounds = true; l.alpha = 0
        l.translatesAutoresizingMaskIntoConstraints = false
        w.addSubview(l)
        NSLayoutConstraint.activate([
            l.centerXAnchor.constraint(equalTo: w.centerXAnchor),
            l.bottomAnchor.constraint(equalTo: w.safeAreaLayoutGuide.bottomAnchor, constant: -70),
            l.widthAnchor.constraint(lessThanOrEqualTo: w.widthAnchor, constant: -48)
        ])
        UIView.animate(withDuration: 0.2) { l.alpha = 1 }
        UIView.animate(withDuration: 0.3, delay: 2.4, options: []) { l.alpha = 0 } completion: { _ in l.removeFromSuperview() }
    }
}

final class PadLabel: UILabel {
    var pad = UIEdgeInsets(top: 10, left: 16, bottom: 10, right: 16)
    override func drawText(in rect: CGRect) { super.drawText(in: rect.inset(by: pad)) }
    override var intrinsicContentSize: CGSize { let s = super.intrinsicContentSize; return CGSize(width: s.width + pad.left + pad.right, height: s.height + pad.top + pad.bottom) }
}
