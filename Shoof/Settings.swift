import UIKit

/* ═══════════ adding a subscription: Xtream login, an M3U link, or a portal (MAC) ═══════════ */
final class AddAccountVC: UIViewController, UITextFieldDelegate, UITextViewDelegate {
    private let first: Bool
    private let seg = UISegmentedControl(items: [L.t("xtream"), "M3U", L.t("stk_portal")])
    private let scroll = UIScrollView()
    private let stack = UIStackView()
    private var f: [String: UITextField] = [:]
    private var rows: [String: UIView] = [:]
    private let go = pill(L.t("connect"), icon: "arrow.right.circle.fill", filled: true)
    private let err = UILabel()
    private let spin = UIActivityIndicatorView(style: .medium)
    init(first: Bool) { self.first = first; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t("add_pl")
        if !first { navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) }) }
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(scroll)
        stack.axis = .vertical; stack.spacing = 14; stack.translatesAutoresizingMaskIntoConstraints = false; scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20), stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -40),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20), stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 560)
        ])
        if first {
            navigationItem.title = nil
            let logo = UIImageView(image: UIImage(named: "Logo")); logo.contentMode = .scaleAspectFit
            logo.layer.cornerRadius = 20; logo.clipsToBounds = true
            logo.widthAnchor.constraint(equalToConstant: 84).isActive = true; logo.heightAnchor.constraint(equalToConstant: 84).isActive = true
            let lw = UIStackView(arrangedSubviews: [logo]); lw.alignment = .center; lw.axis = .vertical
            let hi = UILabel(); hi.text = L.t("welcome_t"); hi.font = Theme.font(27, .heavy); hi.textColor = Theme.tx; hi.textAlignment = .center; hi.numberOfLines = 0
            let sub = UILabel(); sub.text = L.t("welcome_s"); sub.font = Theme.font(14); sub.textColor = Theme.tx2; sub.textAlignment = .center; sub.numberOfLines = 0
            let pts = UIStackView(); pts.axis = .vertical; pts.spacing = 8
            for k in ["wel_p1", "wel_p2", "wel_p3"] {
                let ic = UIImageView(image: UIImage(systemName: "checkmark.circle.fill")); ic.tintColor = Theme.acc
                ic.widthAnchor.constraint(equalToConstant: 18).isActive = true; ic.heightAnchor.constraint(equalToConstant: 18).isActive = true
                let t = UILabel(); t.text = L.t(k); t.font = Theme.font(14, .medium); t.textColor = Theme.tx; t.numberOfLines = 0
                let r = UIStackView(arrangedSubviews: [ic, t]); r.spacing = 10; r.alignment = .center
                pts.addArrangedSubview(r)
            }
            let ptsBox = UIView(); ptsBox.backgroundColor = Theme.s1; ptsBox.layer.cornerRadius = 16
            pts.translatesAutoresizingMaskIntoConstraints = false; ptsBox.addSubview(pts)
            NSLayoutConstraint.activate([pts.topAnchor.constraint(equalTo: ptsBox.topAnchor, constant: 14), pts.bottomAnchor.constraint(equalTo: ptsBox.bottomAnchor, constant: -14),
                                         pts.leadingAnchor.constraint(equalTo: ptsBox.leadingAnchor, constant: 16), pts.trailingAnchor.constraint(equalTo: ptsBox.trailingAnchor, constant: -16)])
            [lw, hi, sub, ptsBox].forEach { stack.addArrangedSubview($0) }
            stack.setCustomSpacing(18, after: lw); stack.setCustomSpacing(8, after: hi); stack.setCustomSpacing(18, after: sub); stack.setCustomSpacing(26, after: ptsBox)
        } else { navigationItem.title = L.t("add_another") }
        buildPaste()
        seg.selectedSegmentIndex = 0
        seg.selectedSegmentTintColor = Theme.acc
        seg.setTitleTextAttributes([.foregroundColor: Theme.onAcc, .font: Theme.font(13, .bold)], for: .selected)
        seg.setTitleTextAttributes([.foregroundColor: Theme.tx2, .font: Theme.font(13, .semibold)], for: .normal)
        seg.addAction(UIAction { [weak self] _ in self?.kindChanged() }, for: .valueChanged)
        stack.addArrangedSubview(seg)
        field("name", L.t("pl_name"), "")
        field("host", L.t("server"), "http://example.com:8080", url: true)
        field("user", L.t("username"), "")
        field("pass", L.t("password"), "", secret: true)
        field("url", L.t("m3u_url"), "https://…/get.php?…", url: true)
        field("portal", L.t("stk_portal"), "http://…/c/", url: true)
        field("mac", L.t("stk_mac"), "00:1A:79:12:34:56")
        field("alts", L.t("alts"), "http://backup.example.com:8080", url: true)
        field("ua", L.t("ua_t"), "")
        // the playlist's own programme guide (XMLTV), optional: fills the channels the provider leaves without one
        field("epg", L.t("xg_t"), "https://…/epg.xml.gz", url: true)
        field("epgOff", L.t("xg_off") + " (" + L.t("xg_h") + ")", "0")
        f["epgOff"]?.keyboardType = .numbersAndPunctuation
        if let r = rows["epg"] as? UIStackView {
            let h = UILabel(); h.text = L.t("xg_hint"); h.font = Theme.font(12); h.textColor = Theme.tx3; h.numberOfLines = 0
            r.addArrangedSubview(h)
        }
        err.font = Theme.font(14, .semibold); err.textColor = UIColor(red: 1, green: 0.42, blue: 0.38, alpha: 1); err.numberOfLines = 0; err.isHidden = true
        stack.addArrangedSubview(err)
        go.addAction(UIAction { [weak self] _ in self?.connect() }, for: .touchUpInside)
        stack.addArrangedSubview(go)
        spin.color = Theme.acc; stack.addArrangedSubview(spin)
        kindChanged()
    }
    private var kind: String { ["xtream", "m3u", "stalker"][seg.selectedSegmentIndex] }
    private func field(_ k: String, _ title: String, _ ph: String, url: Bool = false, secret: Bool = false) {
        let l = UILabel(); l.text = title; l.font = Theme.font(13, .semibold); l.textColor = Theme.tx2; l.numberOfLines = 0
        let t = UITextField()
        t.attributedPlaceholder = NSAttributedString(string: ph, attributes: [.foregroundColor: Theme.tx3])
        t.textColor = Theme.tx; t.font = Theme.font(16); t.backgroundColor = Theme.s1; t.layer.cornerRadius = 12
        t.layer.borderWidth = 1; t.layer.borderColor = Theme.line.cgColor
        t.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 10)); t.leftViewMode = .always
        t.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 10)); t.rightViewMode = .always
        t.autocapitalizationType = .none; t.autocorrectionType = .no; t.spellCheckingType = .no
        t.semanticContentAttribute = k == "name" ? .unspecified : .forceLeftToRight
        t.textAlignment = k == "name" ? .natural : .left
        if url { t.keyboardType = .URL; t.textContentType = .URL }
        if k == "user" { t.textContentType = .username }
        if secret { t.isSecureTextEntry = true; t.textContentType = .password }
        t.returnKeyType = .next; t.delegate = self
        t.heightAnchor.constraint(equalToConstant: 48).isActive = true
        let box = UIStackView(arrangedSubviews: [l, t]); box.axis = .vertical; box.spacing = 6
        f[k] = t; rows[k] = box
        stack.addArrangedSubview(box)
    }
    private func kindChanged() {
        let show: [String: [String]] = ["xtream": ["name", "host", "user", "pass", "alts", "ua", "epg", "epgOff"], "m3u": ["name", "url", "ua", "epg", "epgOff"], "stalker": ["name", "portal", "mac", "epg", "epgOff"]]
        for (k, v) in rows { v.isHidden = !(show[kind] ?? []).contains(k) }
        err.isHidden = true
    }
    func textFieldShouldReturn(_ t: UITextField) -> Bool {
        let order = ["name", "host", "user", "pass", "url", "portal", "mac", "alts", "ua", "epg", "epgOff"].filter { rows[$0]?.isHidden == false }
        if let k = order.firstIndex(where: { f[$0] === t }), k + 1 < order.count { f[order[k + 1]]?.becomeFirstResponder() } else { t.resignFirstResponder(); connect() }
        return true
    }
    private func val(_ k: String) -> String { (f[k]?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    func fill(_ p: [String: String]) { for (k, v) in p { f[k]?.text = v } }

    /* ── «paste the message from your provider»: the address, user and password fill themselves ── */
    private let pasteBox = UITextView()
    private let pasteSt = UILabel()
    private let pastePh = UILabel()
    private func buildPaste() {
        let card = UIView(); card.backgroundColor = Theme.s1; card.layer.cornerRadius = 16
        card.layer.borderWidth = 1; card.layer.borderColor = Theme.acc.withAlphaComponent(0.35).cgColor
        let ic = UIImageView(image: UIImage(systemName: "doc.on.clipboard.fill")); ic.tintColor = Theme.acc; ic.contentMode = .scaleAspectFit
        ic.widthAnchor.constraint(equalToConstant: 26).isActive = true
        let t1 = UILabel(); t1.text = L.t("pz_t"); t1.font = Theme.font(16, .bold); t1.textColor = Theme.tx; t1.numberOfLines = 0
        let t2 = UILabel(); t2.text = L.t("pz_s"); t2.font = Theme.font(13); t2.textColor = Theme.tx2; t2.numberOfLines = 0
        let tt = UIStackView(arrangedSubviews: [t1, t2]); tt.axis = .vertical; tt.spacing = 2
        let head = UIStackView(arrangedSubviews: [ic, tt]); head.spacing = 12; head.alignment = .center
        pasteBox.backgroundColor = Theme.bg; pasteBox.textColor = Theme.tx; pasteBox.font = Theme.font(14); pasteBox.layer.cornerRadius = 12
        pasteBox.layer.borderWidth = 1; pasteBox.layer.borderColor = Theme.line.cgColor
        pasteBox.textContainerInset = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        pasteBox.autocapitalizationType = .none; pasteBox.autocorrectionType = .no; pasteBox.spellCheckingType = .no; pasteBox.delegate = self
        pasteBox.heightAnchor.constraint(equalToConstant: 76).isActive = true
        pastePh.text = L.t("pz_ph"); pastePh.font = Theme.font(14); pastePh.textColor = Theme.tx3; pastePh.translatesAutoresizingMaskIntoConstraints = false
        pasteBox.addSubview(pastePh)
        NSLayoutConstraint.activate([pastePh.topAnchor.constraint(equalTo: pasteBox.topAnchor, constant: 10), pastePh.leadingAnchor.constraint(equalTo: pasteBox.leadingAnchor, constant: 13),
                                     pastePh.trailingAnchor.constraint(lessThanOrEqualTo: pasteBox.trailingAnchor, constant: -13)])
        let btn = pill(L.t("pz_btn"), icon: "doc.on.clipboard", filled: true)
        btn.addAction(UIAction { [weak self] _ in
            guard let s = self else { return }
            let tx = UIPasteboard.general.string ?? ""          // read only when tapped: iOS asks first
            if tx.isEmpty { s.pasteBox.becomeFirstResponder(); return }
            s.pasteBox.text = tx; s.pastePh.isHidden = true; s.readPaste(tx)
        }, for: .touchUpInside)
        pasteSt.font = Theme.font(13, .semibold); pasteSt.numberOfLines = 0; pasteSt.isHidden = true
        let col = UIStackView(arrangedSubviews: [head, pasteBox, btn, pasteSt]); col.axis = .vertical; col.spacing = 12
        col.translatesAutoresizingMaskIntoConstraints = false; card.addSubview(col)
        NSLayoutConstraint.activate([col.topAnchor.constraint(equalTo: card.topAnchor, constant: 16), col.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
                                     col.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16), col.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16)])
        stack.addArrangedSubview(card)
        let or = UILabel(); or.text = L.t("man_t"); or.font = Theme.font(13, .semibold); or.textColor = Theme.tx3; or.textAlignment = .center
        stack.addArrangedSubview(or)
        stack.setCustomSpacing(22, after: card); stack.setCustomSpacing(14, after: or)
    }
    func textViewDidChange(_ v: UITextView) {
        pastePh.isHidden = !v.text.isEmpty
        if v.text.trimmingCharacters(in: .whitespacesAndNewlines).count > 8 { readPaste(v.text) }
    }
    /// a whole message pasted into any field (often the address box) is read the same way
    func textField(_ t: UITextField, shouldChangeCharactersIn r: NSRange, replacementString s: String) -> Bool {
        if t === f["epg"] || t === f["epgOff"] { return true }      // a guide address (often …/xmltv.php?username=…) is not a provider's message
        guard s.count > 12, s.contains("\n") || s.range(of: ".php?", options: .caseInsensitive) != nil && s.lowercased().contains("username=") else { return true }
        pasteBox.text = s; pastePh.isHidden = true; readPaste(s)
        return false
    }
    private var pasteSeq = 0
    private func readPaste(_ tx: String) {
        pasteSeq += 1; let me = pasteSeq
        Api.host?.parseCreds(tx) { [weak self] c in
            guard let s = self, me == s.pasteSeq else { return }
            var got: [String] = [], hit: [String] = []
            let pick: (Int) -> Void = { i in if s.seg.selectedSegmentIndex != i { s.seg.selectedSegmentIndex = i; s.kindChanged() } }
            if let mac = c["mac"], let h = c["host"] {
                pick(2); s.f["portal"]?.text = h; s.f["mac"]?.text = mac; got = [L.t("pz_server"), L.t("pz_mac")]; hit = ["portal", "mac"]
            } else if let h = c["host"], let u = c["user"], let p = c["pass"] {
                pick(0); s.f["host"]?.text = h; s.f["user"]?.text = u; s.f["pass"]?.text = p; got = [L.t("pz_server"), L.t("pz_user"), L.t("pz_pass")]; hit = ["host", "user", "pass"]
            } else if let m = c["m3u"] {
                pick(1); s.f["url"]?.text = m; got = [L.t("pz_m3u")]; hit = ["url"]
            } else {
                if let h = c["host"] { pick(0); s.f["host"]?.text = h; got.append(L.t("pz_server")); hit.append("host") }
                if let u = c["user"] { s.f["user"]?.text = u; got.append(L.t("pz_user")); hit.append("user") }
                if let p = c["pass"] { s.f["pass"]?.text = p; got.append(L.t("pz_pass")); hit.append("pass") }
            }
            s.pasteSt.isHidden = false
            if got.isEmpty { s.pasteSt.text = L.t("pz_none"); s.pasteSt.textColor = Theme.tx2; return }
            s.pasteSt.text = "✓ " + L.t("pz_ok", ["s": got.joined(separator: L.rtl ? "، " : ", ")]); s.pasteSt.textColor = Theme.acc
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            for k in hit {   // a short glow on what was filled
                guard let fl = s.f[k] else { continue }
                fl.layer.borderColor = Theme.acc.cgColor; fl.layer.borderWidth = 1.5
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { fl.layer.borderColor = Theme.line.cgColor; fl.layer.borderWidth = 1 }
            }
            s.view.endEditing(true)
        }
    }

    func connect() {
        view.endEditing(true)
        var p: [String: Any] = ["id": "p" + String(Int(Date().timeIntervalSince1970 * 1000), radix: 36), "kind": kind, "name": val("name")]
        switch kind {
        case "m3u": p["url"] = val("url"); p["ua"] = val("ua"); if val("url").isEmpty { return fail(L.t("err_fill")) }
        case "stalker": p["host"] = val("portal"); p["mac"] = val("mac").uppercased(); if val("portal").isEmpty || val("mac").isEmpty { return fail(L.t("err_fill")) }
        default:
            var h = val("host"); if !h.isEmpty && !h.lowercased().hasPrefix("http") { h = "http://" + h }
            p["host"] = h; p["user"] = val("user"); p["pass"] = val("pass"); p["ua"] = val("ua")
            p["alts"] = val("alts").components(separatedBy: CharacterSet(charactersIn: ", \n")).filter { !$0.isEmpty }
            if h.isEmpty || val("user").isEmpty || val("pass").isEmpty { return fail(L.t("err_fill")) }
        }
        guard let g = Guide.read(val("epg"), val("epgOff")) else { return fail(L.t("xg_bad_url")) }
        Guide.apply(g, to: &p)
        err.isHidden = true; go.isEnabled = false; go.alpha = 0.5; spin.startAnimating()
        go.setTitle(" " + L.t("connecting") + " ", for: .normal)
        Api.sid = nil
        Accounts.login(p) { [weak self] ok, j in
            guard let s = self else { return }
            s.go.isEnabled = true; s.go.alpha = 1; s.spin.stopAnimating(); s.go.setTitle(" " + L.t("connect") + " ", for: .normal)
            if SelfTest.on { NSLog("shoof: TEST add account ok=%d", ok ? 1 : 0) }
            if !ok {
                s.fail(Accounts.errorText(j))
                // the account that was in use before stays logged in
                Api.sid = nil
                return
            }
            Accounts.list.append(p); Accounts.save(); Store.cur = p["id"] as? String
            if !g.url.isEmpty { Guide.check() }
            Api.host?.showRoot()
            if !s.first { s.dismiss(animated: true) }
        }
    }
    private func fail(_ s: String) { err.text = s; err.isHidden = false; UINotificationFeedbackGenerator().notificationOccurred(.error) }
}

/* ═══════════ settings ═══════════ */
final class SettingsVC: UITableViewController {
    private enum Row { case info(String, String), pass, stats, engine, account(Int), add, refresh, doctor, downloads, party, autoNext, lock, pin, kids, kidsLimit, language, clear, version }
    private var sections: [(title: String, rows: [Row])] = []
    private var busy = false
    private var passShown = false
    private var counts: [String: Int] = [:], countsFor = ""
    init() { super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.title = L.t("settings")
        tableView.backgroundColor = Theme.bg
        tableView.separatorColor = Theme.line
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); build() }

    private func fmt(_ ms: Double) -> String { let f = DateFormatter(); f.dateStyle = .medium; f.locale = Locale(identifier: L.lang); return f.string(from: Date(timeIntervalSince1970: ms / 1000)) }
    private func build() {
        var S: [(title: String, rows: [Row])] = []
        tableView.tableHeaderView = accountCard()
        // the playlist in use: name, server, user name, password (hidden until the eye is tapped)
        if let p0 = Accounts.current {
            let kind0 = p0["kind"] as? String ?? "xtream"
            var pi: [Row] = [.info(L.t("pi_name"), Accounts.name(p0))]
            if kind0 == "xtream" || kind0 == "stalker", let h = p0["host"] as? String, !h.isEmpty { pi.append(.info(L.t("pi_srv"), h.hasSuffix("/") ? String(h.dropLast()) : h)) }
            if kind0 == "xtream" {
                pi.append(.info(L.t("pi_user"), p0["user"] as? String ?? ""))
                pi.append(.pass)
            }
            S.append((L.t("pi_t"), pi))
        }
        // the subscription: time left, the date, the connections in use and the most allowed
        let a = Api.account
        let exp = (a["exp"] as? NSNumber)?.doubleValue ?? 0, mx = (a["max"] as? NSNumber)?.intValue ?? 0
        if exp > 0 || mx > 0 {
            var sd: [Row] = []
            if exp > 0 {
                let days = Int(ceil((exp - Date().timeIntervalSince1970 * 1000) / 864e5))
                sd.append(.info(L.t("sd_left"), days < 0 ? L.t("acc_gone") : L.t("sd_days", ["n": "\(days)"])))
                sd.append(.info(L.t("sd_exp"), fmt(exp)))
            } else if Api.kind == "xtream" { sd.append(.info(L.t("sd_left"), L.t("sd_open"))) }
            if mx > 0 {
                sd.append(.info(L.t("sd_act"), "\((a["active"] as? NSNumber)?.intValue ?? 0)"))
                sd.append(.info(L.t("sd_max"), "\(mx)"))
            }
            S.append((L.t("sd_t"), sd))
        }
        // how much the list holds
        S.append((L.t("cs_t"), [.stats]))
        loadCounts()
        S.append((L.t("accounts"), Accounts.list.indices.map { Row.account($0) } + [.add]))
        S.append((L.t("player_set"), [.autoNext, .engine, .downloads]))
        S.append((L.t("party_t"), [.party]))
        S.append((L.t("rf_t"), [.refresh, .doctor]))
        S.append((L.t("kids_pf"), [.lock, .pin, .kids] + (Store.kidsMode ? [.kidsLimit] : [])))
        S.append((L.t("about"), [.language, .clear, .version]))
        sections = S
        tableView.reloadData()
    }
    /// the number of channels, films and series in the playlist in use (asked once per playlist)
    private func loadCounts() {
        let id = Accounts.current?["id"] as? String ?? ""
        guard !id.isEmpty, id != countsFor else { return }
        countsFor = id; counts = [:]
        for type in ["live", "vod", "series"] {
            Api.call("/api/items?type=\(type)&off=0&lim=1") { [weak self] st, j in
                guard let s = self, st == 200, let n = (j["total"] as? NSNumber)?.intValue else { return }
                DispatchQueue.main.async {
                    s.counts[type] = n
                    if let sec = s.sections.firstIndex(where: { $0.rows.first.map { r -> Bool in if case .stats = r { return true }; return false } ?? false }) {
                        s.tableView.reloadSections(IndexSet(integer: sec), with: .none)
                    }
                }
            }
        }
    }
    /// the account in use, at a glance: who, until when, how many screens
    private func accountCard() -> UIView {
        let a = Api.account
        let w = tableView.bounds.width > 0 ? tableView.bounds.width : UIScreen.main.bounds.width
        let box = UIView(frame: CGRect(x: 0, y: 0, width: w, height: 10))
        guard let p = Accounts.current else { return box }
        let card = UIView(); card.backgroundColor = Theme.s1; card.layer.cornerRadius = 18
        card.layer.borderWidth = 1; card.layer.borderColor = Theme.acc.withAlphaComponent(0.3).cgColor
        let av = UILabel(); av.text = String(Accounts.name(p).prefix(1)).uppercased(); av.font = Theme.font(26, .heavy); av.textColor = Theme.onAcc
        av.backgroundColor = Theme.acc; av.textAlignment = .center; av.layer.cornerRadius = 26; av.clipsToBounds = true
        av.widthAnchor.constraint(equalToConstant: 52).isActive = true; av.heightAnchor.constraint(equalToConstant: 52).isActive = true
        let nm = UILabel(); nm.text = Accounts.name(p); nm.font = Theme.font(20, .heavy); nm.textColor = Theme.tx; nm.numberOfLines = 2
        let kind = p["kind"] as? String ?? "xtream"
        var st = (a["status"] as? String ?? "")
        if st.lowercased() == "active" { st = L.t("doc_active") }
        let kd = UILabel(); kd.text = [kind == "m3u" ? "M3U" : kind == "stalker" ? "MAC" : kind == "merge" ? L.t("merged") : "Xtream", st].filter { !$0.isEmpty }.joined(separator: " · ")
        kd.font = Theme.font(13, .semibold); kd.textColor = Theme.acc
        let tt = UIStackView(arrangedSubviews: [nm, kd]); tt.axis = .vertical; tt.spacing = 2
        let top = UIStackView(arrangedSubviews: [av, tt]); top.spacing = 14; top.alignment = .center
        var facts: [(String, String)] = []
        if let exp = (a["exp"] as? NSNumber)?.doubleValue, exp > 0 {
            let days = Int(ceil((exp - Date().timeIntervalSince1970 * 1000) / 864e5))
            facts.append((L.t("acc_to"), days < 0 ? L.t("acc_gone") : days == 0 ? L.t("acc_today") : L.t("doc_days", ["n": "\(days)"])))
        } else if !a.isEmpty, Api.kind == "xtream" { facts.append((L.t("acc_to"), L.t("acc_open"))) }
        if let m = (a["max"] as? NSNumber)?.intValue, m > 0 { facts.append((L.t("connections"), "\(m)")) }
        if let n = (a["count"] as? NSNumber)?.intValue, n > 0 { facts.append((L.t("channels"), "\(n)")) }
        let row = UIStackView(); row.distribution = .fillEqually; row.spacing = 8
        for (k, v) in facts {
            let tile = UIView(); tile.backgroundColor = Theme.s2; tile.layer.cornerRadius = 12
            let vl = UILabel(); vl.text = v; vl.font = Theme.font(15, .bold); vl.textColor = Theme.tx; vl.adjustsFontSizeToFitWidth = true; vl.minimumScaleFactor = 0.7; vl.textAlignment = .center
            let kl = UILabel(); kl.text = k; kl.font = Theme.font(11, .medium); kl.textColor = Theme.tx3; kl.textAlignment = .center; kl.adjustsFontSizeToFitWidth = true
            let c = UIStackView(arrangedSubviews: [vl, kl]); c.axis = .vertical; c.spacing = 2
            c.translatesAutoresizingMaskIntoConstraints = false; tile.addSubview(c)
            NSLayoutConstraint.activate([c.topAnchor.constraint(equalTo: tile.topAnchor, constant: 10), c.bottomAnchor.constraint(equalTo: tile.bottomAnchor, constant: -10),
                                         c.leadingAnchor.constraint(equalTo: tile.leadingAnchor, constant: 6), c.trailingAnchor.constraint(equalTo: tile.trailingAnchor, constant: -6)])
            row.addArrangedSubview(tile)
        }
        let col = UIStackView(arrangedSubviews: facts.isEmpty ? [top] : [top, row]); col.axis = .vertical; col.spacing = 16
        col.translatesAutoresizingMaskIntoConstraints = false; card.addSubview(col)
        card.translatesAutoresizingMaskIntoConstraints = false; box.addSubview(card)
        NSLayoutConstraint.activate([col.topAnchor.constraint(equalTo: card.topAnchor, constant: 16), col.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
                                     col.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 16), col.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -16),
                                     card.topAnchor.constraint(equalTo: box.topAnchor, constant: 12), card.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 20),
                                     card.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -20)])
        let h = box.systemLayoutSizeFitting(CGSize(width: w, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
        box.frame.size.height = max(h, card.systemLayoutSizeFitting(CGSize(width: w - 40, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height + 16)
        return box
    }
    /// the small coloured square in front of a row, as in the phone's own settings
    private func tileIcon(_ name: String, _ c: UIColor) -> UIImage {
        UIGraphicsImageRenderer(size: CGSize(width: 30, height: 30)).image { _ in
            c.setFill(); UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: 30, height: 30), cornerRadius: 8).fill()
            let im = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold))?.withTintColor(.white, renderingMode: .alwaysOriginal)
            if let im = im { im.draw(at: CGPoint(x: (30 - im.size.width) / 2, y: (30 - im.size.height) / 2)) }
        }
    }
    private static let cOrange = Theme.acc, cRed = UIColor(red: 0.92, green: 0.3, blue: 0.28, alpha: 1), cBlue = UIColor(red: 0.2, green: 0.52, blue: 0.95, alpha: 1)
    private static let cGreen = UIColor(red: 0.2, green: 0.7, blue: 0.4, alpha: 1), cPurple = UIColor(red: 0.55, green: 0.4, blue: 0.92, alpha: 1), cGray = UIColor(white: 0.42, alpha: 1)

    override func numberOfSections(in t: UITableView) -> Int { sections.count }
    override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? { sections[s].title }
    override func tableView(_ t: UITableView, titleForFooterInSection s: Int) -> String? {
        switch sections[s].rows.first {
        case .refresh?: return L.t("rf_auto")
        case .autoNext?: return L.t("dl_one")
        case .party?: return L.t("party_foot")
        case .lock?: return Store.kidsMode ? L.t("kids_pf_s") : nil
        default: return nil
        }
    }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { sections[s].rows.count }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = UITableViewCell(style: .value1, reuseIdentifier: nil)
        c.backgroundColor = Theme.s1
        c.textLabel?.textColor = Theme.tx; c.textLabel?.font = Theme.font(16, .medium); c.textLabel?.numberOfLines = 0
        c.detailTextLabel?.textColor = Theme.tx2; c.detailTextLabel?.numberOfLines = 0
        let sw: (Bool, @escaping (UISwitch) -> Void) -> Void = { on, act in
            let s = UISwitch(); s.isOn = on; s.onTintColor = Theme.acc
            s.addAction(UIAction { _ in act(s) }, for: .valueChanged)
            c.accessoryView = s; c.selectionStyle = .none
        }
        switch sections[ip.section].rows[ip.row] {
        case .info(let k, let v): c.textLabel?.text = k; c.detailTextLabel?.text = v; c.selectionStyle = .none
        case .engine:
            c.textLabel?.text = (L.lang == "ar") ? "محرّك التشغيل" : "Playback engine"
            c.detailTextLabel?.text = Engines.choice == "vlc" ? "VLC" : ((L.lang == "ar") ? "مشغّل أبل" : "Apple player")
            c.imageView?.image = tileIcon("play.rectangle.fill", SettingsVC.cOrange); c.accessoryType = .disclosureIndicator
        case .pass:
            c.textLabel?.text = L.t("pi_pass")
            c.detailTextLabel?.text = passShown ? (Accounts.current?["pass"] as? String ?? "") : "••••••••"
            let eye = UIButton(type: .system)
            eye.setImage(UIImage(systemName: passShown ? "eye.slash" : "eye"), for: .normal); eye.tintColor = Theme.acc
            eye.frame = CGRect(x: 0, y: 0, width: 36, height: 36)
            eye.addAction(UIAction { [weak self] _ in guard let s = self else { return }; s.passShown.toggle(); s.tableView.reloadRows(at: [ip], with: .none) }, for: .touchUpInside)
            c.accessoryView = eye; c.selectionStyle = .none
        case .stats:
            let n: (String) -> String = { [weak self] k in self?.counts[k].map { NumberFormatter.localizedString(from: NSNumber(value: $0), number: .decimal) } ?? "—" }
            c.textLabel?.text = L.t("cs_live") + "  " + n("live") + "\n" + L.t("cs_vod") + "  " + n("vod") + "\n" + L.t("cs_series") + "  " + n("series")
            c.imageView?.image = tileIcon("chart.bar.fill", SettingsVC.cBlue); c.selectionStyle = .none
        case .account(let k):
            let p = Accounts.list[k]
            c.textLabel?.text = Accounts.name(p)
            let kind = p["kind"] as? String ?? "xtream"
            c.detailTextLabel?.text = kind == "m3u" ? "M3U" : kind == "stalker" ? "MAC" : kind == "merge" ? L.t("merged") : "Xtream"
            let on = (p["id"] as? String) == (Accounts.current?["id"] as? String)
            c.imageView?.image = tileIcon(on ? "checkmark" : "person.fill", on ? SettingsVC.cOrange : SettingsVC.cGray)
        case .add: c.textLabel?.text = L.t("add_pl"); c.textLabel?.textColor = Theme.acc; c.imageView?.image = tileIcon("plus", SettingsVC.cOrange)
        case .refresh: c.textLabel?.text = busy ? L.t("rf_busy") : L.t("rf_go"); c.imageView?.image = tileIcon("arrow.clockwise", SettingsVC.cBlue)
        case .doctor: c.textLabel?.text = L.t("doc_t"); c.detailTextLabel?.text = nil; c.imageView?.image = tileIcon("stethoscope", SettingsVC.cGreen); c.accessoryType = .disclosureIndicator
        case .downloads:
            c.textLabel?.text = L.t("off_t"); c.imageView?.image = tileIcon("arrow.down.circle.fill", SettingsVC.cGreen)
            c.detailTextLabel?.text = Dl.shared.doneCount > 0 ? "\(Dl.shared.doneCount)" : ""; c.accessoryType = .disclosureIndicator
        case .party:
            c.textLabel?.text = L.t("party_t"); c.imageView?.image = tileIcon("person.2.fill", SettingsVC.cPurple)
            c.detailTextLabel?.text = Party.shared.code ?? ""; c.accessoryType = .disclosureIndicator
        case .autoNext: c.imageView?.image = tileIcon("forward.end.fill", SettingsVC.cOrange); c.textLabel?.text = L.t("auto_next"); sw(Store.autoNext) { Store.autoNext = $0.isOn }
        case .lock:
            c.textLabel?.text = L.t("lock_adult"); c.imageView?.image = tileIcon("eye.slash.fill", SettingsVC.cRed)
            sw(Store.lockAdult) { [weak self] s in
                if s.isOn { Store.lockAdult = true; self?.relist(); return }
                guard let me = self else { return }
                Pin.ask(on: me) { ok in if ok { Store.lockAdult = false; self?.relist() } else { s.setOn(true, animated: true) } }
            }
        case .pin: c.imageView?.image = tileIcon("lock.fill", SettingsVC.cGray); c.textLabel?.text = L.t("set_pin"); c.detailTextLabel?.text = Store.pin.isEmpty ? "" : "••••"; c.accessoryType = .disclosureIndicator
        case .kids:
            c.textLabel?.text = L.t("kids_mode"); c.detailTextLabel?.text = nil; c.imageView?.image = tileIcon("figure.and.child.holdinghands", SettingsVC.cPurple)
            sw(Store.kidsMode) { [weak self] s in
                guard let me = self else { return }
                if s.isOn {
                    if Store.pin.isEmpty { s.setOn(false, animated: true); Toast.show(L.t("pin_need")); return }
                    Store.kidsMode = true; me.relist(); me.build(); return
                }
                Pin.ask(on: me) { ok in if ok { Store.kidsMode = false; me.relist(); me.build() } else { s.setOn(true, animated: true) } }
            }
        case .kidsLimit:
            c.textLabel?.text = L.t("kids_limit"); c.imageView?.image = tileIcon("hourglass", SettingsVC.cPurple)
            c.detailTextLabel?.text = Store.kidsMinutes > 0 ? L.t("kids_lim_n", ["n": "\(Store.kidsMinutes)"]) : L.t("kids_lim_off")
            c.accessoryType = .disclosureIndicator
        case .language:
            c.textLabel?.text = L.t("language"); c.imageView?.image = tileIcon("globe", SettingsVC.cBlue)
            c.detailTextLabel?.text = L.languages().first { $0.code == L.lang }?.name
            c.accessoryType = .disclosureIndicator
        case .clear: c.imageView?.image = tileIcon("trash.fill", SettingsVC.cRed); c.textLabel?.text = L.t("clear_hist"); c.textLabel?.textColor = UIColor(red: 1, green: 0.42, blue: 0.38, alpha: 1)
        case .version: c.imageView?.image = tileIcon("info.circle.fill", SettingsVC.cGray); c.textLabel?.text = L.t("version"); c.detailTextLabel?.text = WebVC.version; c.selectionStyle = .none
        }
        return c
    }
    /// the playlist's programme guide (XMLTV): its address and time offset; the engine takes it at login
    private func editGuide(_ p: [String: Any]) {
        let a = UIAlertController(title: L.t("xg_t"), message: L.t("xg_hint"), preferredStyle: .alert)
        a.addTextField { t in
            t.placeholder = L.t("xg_url"); t.text = p["epg"] as? String
            t.keyboardType = .URL; t.autocapitalizationType = .none; t.autocorrectionType = .no
            t.semanticContentAttribute = .forceLeftToRight; t.textAlignment = .left
        }
        a.addTextField { t in
            let o = (p["epgOff"] as? NSNumber)?.intValue ?? 0
            t.placeholder = L.t("xg_off") + " (" + L.t("xg_h") + ")"; t.text = o == 0 ? "" : (o > 0 ? "+\(o)" : "\(o)")
            t.keyboardType = .numbersAndPunctuation; t.semanticContentAttribute = .forceLeftToRight; t.textAlignment = .left
        }
        a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
        a.addAction(UIAlertAction(title: L.t("save"), style: .default) { [weak self, weak a] _ in
            let fs = a?.textFields ?? []
            guard let g = Guide.read(fs.first?.text ?? "", fs.count > 1 ? (fs[1].text ?? "") : "") else { Toast.show(L.t("xg_bad_url")); return }
            guard let i = Accounts.list.firstIndex(where: { ($0["id"] as? String) == (p["id"] as? String) }) else { return }
            var q = Accounts.list[i]
            Guide.apply(g, to: &q)
            Accounts.list[i] = q; Accounts.save()
            Toast.show(L.t("saved"))
            self?.build()
            // the account in use (or a merged library) logs in again with the new guide, which then loads once
            guard let pl = Accounts.current else { return }
            Api.sid = nil
            Api.ensureLogin(pl) { ok, _ in if ok && !g.url.isEmpty { Guide.check() } }
        })
        present(a, animated: true)
    }
    /// lock / kids changed: the lists hide or show the adult sections again
    private func relist() { Api.host?.showRoot(); Api.host?.tabs?.selectedIndex = 4 }

    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        switch sections[ip.section].rows[ip.row] {
        case .downloads: navigationController?.pushViewController(DlVC(), animated: true)
        case .engine:
            let ar = L.lang == "ar"
            let a = UIAlertController(title: ar ? "محرّك التشغيل" : "Playback engine",
                                      message: ar ? "مشغّل أبل: للأفلام والحلقات اللي يشغّلها (صورة داخل صورة، إير بلاي، أخفّ على البطّاريّة)، و«في إل سي» للباقي والبثّ المباشر. اللي ما يشتغل بأبل يرجع لـ«في إل سي» بنفس الثانية ويتذكّره. أدوات «في إل سي» (ملفّ ترجمة، صوت ليلي، مؤقّت النوم، القفل) ما موجودة بمشغّل أبل."
                                                  : "Apple player: for the films and episodes it plays (picture-in-picture, AirPlay, easier on the battery), VLC for the rest and for live. Anything it can't play moves to VLC from the same second, and is remembered. VLC's tools (subtitle file, night sound, sleep timer, lock) are not in Apple's player.",
                                      preferredStyle: .actionSheet)
            for (v, n) in [("vlc", ar ? "في إل سي (الأساسي)" : "VLC (default)"), ("auto", ar ? "مشغّل أبل للي يشغّله" : "Apple player where it plays")] {
                a.addAction(UIAlertAction(title: (Engines.choice == v ? "✓ " : "") + n, style: .default) { [weak self] _ in Engines.choice = v; self?.build() })
            }
            a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
            if let pc = a.popoverPresentationController, let cell = t.cellForRow(at: ip) { pc.sourceView = cell; pc.sourceRect = cell.bounds }
            present(a, animated: true)
        case .doctor: navigationController?.pushViewController(DoctorVC(), animated: true)
        case .party: navigationController?.pushViewController(PartyVC(), animated: true)
        case .account(let k):
            let p = Accounts.list[k]
            let sheet = UIAlertController(title: Accounts.name(p), message: nil, preferredStyle: .actionSheet)
            sheet.addAction(UIAlertAction(title: L.t("switch"), style: .default) { _ in
                Store.cur = p["id"] as? String; Api.sid = nil; Api.account = [:]
                Toast.show(L.t("connecting"))
                Api.ensureLogin(p) { ok, j in
                    if ok { Api.host?.showRoot() } else { Toast.show(Accounts.errorText(j)) }
                }
            })
            if (p["kind"] as? String ?? "xtream") != "merge" {
                sheet.addAction(UIAlertAction(title: L.t("xg_t"), style: .default) { [weak self] _ in self?.editGuide(p) })
            }
            sheet.addAction(UIAlertAction(title: L.t("remove"), style: .destructive) { [weak self] _ in
                let a = UIAlertController(title: L.t("sure_rm"), message: Accounts.name(p), preferredStyle: .alert)
                a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
                a.addAction(UIAlertAction(title: L.t("remove"), style: .destructive) { _ in
                    let wasCur = (p["id"] as? String) == (Accounts.current?["id"] as? String)
                    Accounts.list.removeAll { ($0["id"] as? String) == (p["id"] as? String) }
                    Accounts.save()
                    if wasCur { Store.cur = Accounts.list.first?["id"] as? String; Api.sid = nil; Api.account = [:] }
                    Toast.show(L.t("removed"))
                    if wasCur || Accounts.list.isEmpty { Api.host?.showRoot() } else { self?.build() }
                })
                self?.present(a, animated: true)
            })
            sheet.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
            if let pop = sheet.popoverPresentationController { pop.sourceView = t.cellForRow(at: ip); pop.sourceRect = t.cellForRow(at: ip)?.bounds ?? .zero }
            present(sheet, animated: true)
        case .add: present(Nav(AddAccountVC(first: false)), animated: true)
        case .refresh:
            if busy { return }
            busy = true; t.reloadRows(at: [ip], with: .none)
            Api.call("/api/refresh?go=1") { [weak self] st, _ in
                self?.busy = false; self?.build()
                Toast.show(L.t(st == 200 ? "rf_done" : "rf_fail"))
            }
        case .pin:
            Pin.ask(on: self) { [weak self] ok in
                guard ok, let me = self else { return }
                let a = UIAlertController(title: L.t("set_pin"), message: nil, preferredStyle: .alert)
                a.addTextField { f in f.keyboardType = .numberPad; f.isSecureTextEntry = true; f.textAlignment = .center }
                a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
                a.addAction(UIAlertAction(title: L.t("save"), style: .default) { _ in
                    let v = (a.textFields?.first?.text ?? "").filter { $0.isNumber }
                    if v.count >= 4 { Store.pin = v; Toast.show(L.t("saved")) } else if v.isEmpty { Store.pin = ""; Store.kidsMode = false } else { Toast.show(L.t("wrong_pin")) }
                    me.build()
                })
                me.present(a, animated: true)
            }
        case .kidsLimit:
            Pin.ask(on: self) { [weak self] ok in
                guard ok, let me = self else { return }
                let sheet = UIAlertController(title: L.t("kids_limit"), message: nil, preferredStyle: .actionSheet)
                for m in [0, 30, 60, 90, 120, 180] {
                    sheet.addAction(UIAlertAction(title: m == 0 ? L.t("kids_lim_off") : L.t("kids_lim_n", ["n": "\(m)"]), style: .default) { _ in Store.kidsMinutes = m; me.build() })
                }
                sheet.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
                if let pop = sheet.popoverPresentationController { pop.sourceView = t.cellForRow(at: ip); pop.sourceRect = t.cellForRow(at: ip)?.bounds ?? .zero }
                me.present(sheet, animated: true)
            }
        case .language: navigationController?.pushViewController(LanguageVC(), animated: true)
        case .clear:
            let a = UIAlertController(title: L.t("clear_hist"), message: nil, preferredStyle: .alert)
            a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
            a.addAction(UIAlertAction(title: L.t("clear_hist"), style: .destructive) { _ in Store.clearHistory(); Toast.show(L.t("cleared")); NotificationCenter.default.post(name: .shoofPlayed, object: nil) })
            present(a, animated: true)
        default: break
        }
    }
}

final class LanguageVC: UITableViewController {
    private let langs = L.languages()
    init() { super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }
    override func viewDidLoad() { super.viewDidLoad(); navigationItem.title = L.t("lang_pick"); tableView.backgroundColor = Theme.bg }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { langs.count }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = UITableViewCell(style: .default, reuseIdentifier: nil)
        c.backgroundColor = Theme.s1; c.textLabel?.textColor = Theme.tx; c.textLabel?.text = langs[ip.row].name
        c.accessoryType = langs[ip.row].code == L.lang ? .checkmark : .none; c.tintColor = Theme.acc
        return c
    }
    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        L.set(langs[ip.row].code)
        Api.host?.js("document.documentElement.lang=" + WebVC.jsString(L.lang))
        Api.host?.showRoot()
        Api.host?.tabs?.selectedIndex = 4
    }
}


/* ═══════════ «whose screen?»: each account is a profile, picked once per launch ═══════════ */
final class ProfilesVC: UIViewController {
    static var picked = false
    private static let tints: [UIColor] = [Theme.acc, UIColor(red: 0.89, green: 0.16, blue: 0.2, alpha: 1), UIColor(red: 0.22, green: 0.6, blue: 0.95, alpha: 1),
                                           UIColor(red: 0.3, green: 0.75, blue: 0.45, alpha: 1), UIColor(red: 0.62, green: 0.4, blue: 0.95, alpha: 1), UIColor(red: 0.95, green: 0.75, blue: 0.2, alpha: 1)]
    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        let logo = UIImageView(image: UIImage(named: "Logo")); logo.layer.cornerRadius = 14; logo.clipsToBounds = true
        logo.widthAnchor.constraint(equalToConstant: 56).isActive = true; logo.heightAnchor.constraint(equalToConstant: 56).isActive = true
        let t = UILabel(); t.text = L.t("pf_title"); t.font = Theme.font(28, .heavy); t.textColor = Theme.tx; t.textAlignment = .center
        let s = UILabel(); s.text = L.t("pf_sub"); s.font = Theme.font(14); s.textColor = Theme.tx2; s.textAlignment = .center; s.numberOfLines = 0
        let grid = UIStackView(); grid.axis = .vertical; grid.spacing = 18
        var row: UIStackView?
        let tiles = Accounts.list.enumerated().map { i, p in tile(Accounts.name(p), String(Accounts.name(p).prefix(1)).uppercased(), ProfilesVC.tints[i % ProfilesVC.tints.count], cur: (p["id"] as? String) == Store.cur) { [weak self] in self?.pick(p) } }
            + [tile(L.t("pf_add"), "+", Theme.s2, cur: false) { [weak self] in self?.present(Nav(AddAccountVC(first: false)), animated: true) }]
        for (i, v) in tiles.enumerated() {
            if i % 2 == 0 { row = UIStackView(); row!.spacing = 18; row!.distribution = .fillEqually; grid.addArrangedSubview(row!) }
            row!.addArrangedSubview(v)
        }
        if tiles.count % 2 == 1 { row?.addArrangedSubview(UIView()) }
        let col = UIStackView(arrangedSubviews: [logo, t, s, grid]); col.axis = .vertical; col.alignment = .center; col.spacing = 10
        col.setCustomSpacing(16, after: logo); col.setCustomSpacing(30, after: s)
        grid.widthAnchor.constraint(equalToConstant: 300).isActive = true
        s.widthAnchor.constraint(lessThanOrEqualToConstant: 320).isActive = true
        let sc = UIScrollView(); sc.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(sc)
        col.translatesAutoresizingMaskIntoConstraints = false; sc.addSubview(col)
        NSLayoutConstraint.activate([sc.topAnchor.constraint(equalTo: view.topAnchor), sc.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                                     sc.leadingAnchor.constraint(equalTo: view.leadingAnchor), sc.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                                     col.centerXAnchor.constraint(equalTo: sc.frameLayoutGuide.centerXAnchor),
                                     col.topAnchor.constraint(greaterThanOrEqualTo: sc.contentLayoutGuide.topAnchor, constant: 40),
                                     col.bottomAnchor.constraint(lessThanOrEqualTo: sc.contentLayoutGuide.bottomAnchor, constant: -40),
                                     col.centerYAnchor.constraint(equalTo: sc.frameLayoutGuide.centerYAnchor).withPriority(.defaultLow)])
        navigationController?.setNavigationBarHidden(true, animated: false)
    }
    override func viewWillAppear(_ a: Bool) { super.viewWillAppear(a); navigationController?.setNavigationBarHidden(true, animated: false) }
    private func tile(_ name: String, _ ch: String, _ c: UIColor, cur: Bool, _ act: @escaping () -> Void) -> UIView {
        let b = UIButton(type: .custom)
        b.backgroundColor = c.withAlphaComponent(ch == "+" ? 1 : 0.2); b.layer.cornerRadius = 22
        b.layer.borderWidth = cur ? 2.5 : 1; b.layer.borderColor = (cur ? c : UIColor(white: 1, alpha: 0.1)).cgColor
        b.setTitle(ch, for: .normal); b.titleLabel?.font = Theme.font(44, .heavy); b.setTitleColor(ch == "+" ? Theme.tx2 : c, for: .normal)
        b.heightAnchor.constraint(equalTo: b.widthAnchor).isActive = true
        b.addAction(UIAction { _ in UIImpactFeedbackGenerator(style: .light).impactOccurred(); act() }, for: .touchUpInside)
        let l = UILabel(); l.text = name; l.font = Theme.font(15, .semibold); l.textColor = Theme.tx; l.textAlignment = .center; l.numberOfLines = 2
        let v = UIStackView(arrangedSubviews: [b, l]); v.axis = .vertical; v.spacing = 10
        return v
    }
    private func pick(_ p: [String: Any]) {
        ProfilesVC.picked = true
        let id = p["id"] as? String
        if id != Store.cur { Store.cur = id; Api.sid = nil; Api.account = [:] }
        if Api.sid != nil { Api.host?.showRoot(); return }
        Toast.show(L.t("connecting"))
        Api.ensureLogin(p) { ok, j in
            if ok { Api.host?.showRoot() } else { ProfilesVC.picked = false; Toast.show(Accounts.errorText(j)) }
        }
    }
}
/// the playlist's own programme guide (XMLTV), kept as the website keeps it: `epg` (a web address) + `epgOff` (hours, −12…12)
enum Guide {
    /// nil = not a web address; ("", 0) = no guide
    static func read(_ url: String, _ off: String) -> (url: String, off: Int)? {
        let u = url.trimmingCharacters(in: .whitespacesAndNewlines)
        if u.isEmpty { return ("", 0) }
        guard u.range(of: "^https?://\\S+$", options: [.regularExpression, .caseInsensitive]) != nil else { return nil }
        var sign = 1, n = 0
        for c in off {
            if c == "-" || c == "−" { sign = -1 }
            else if let d = c.wholeNumberValue, n < 100 { n = n * 10 + d }      // Arabic-Indic digits too
        }
        return (u, max(-12, min(12, sign * n)))
    }
    static func apply(_ g: (url: String, off: Int), to p: inout [String: Any]) {
        if g.url.isEmpty { p.removeValue(forKey: "epg"); p.removeValue(forKey: "epgOff") } else { p["epg"] = g.url; p["epgOff"] = g.off }
    }
    /// after a change: the engine loads the guide once and says how many channels it carries (an engine without guides stays quiet)
    static func check() {
        Api.call("/api/xmltv?load=1") { st, j in
            guard st == 200, (j["set"] as? Bool) == true else { return }
            if (j["ok"] as? Bool) == true { Toast.show(L.t("xg_ok", ["n": "\((j["channels"] as? NSNumber)?.intValue ?? 0)"])) } else { Toast.show(L.t("xg_fail")) }
        }
    }
}

extension NSLayoutConstraint { func withPriority(_ p: UILayoutPriority) -> NSLayoutConstraint { priority = p; return self } }
