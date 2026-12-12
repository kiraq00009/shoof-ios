import UIKit

/* ═══════════ adding a subscription: Xtream login, an M3U link, or a portal (MAC) ═══════════ */
final class AddAccountVC: UIViewController, UITextFieldDelegate {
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
            let mark = UIImageView(image: UIImage(systemName: "play.tv.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 44, weight: .bold)))
            mark.tintColor = Theme.acc; mark.contentMode = .center
            let hi = UILabel(); hi.text = L.t("acc_none"); hi.font = Theme.font(20, .heavy); hi.textColor = Theme.tx; hi.textAlignment = .center; hi.numberOfLines = 0
            stack.addArrangedSubview(mark); stack.addArrangedSubview(hi); stack.setCustomSpacing(26, after: hi)
        }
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
        if url { t.keyboardType = .URL }
        if secret { t.isSecureTextEntry = true; t.textContentType = .oneTimeCode }
        t.returnKeyType = .next; t.delegate = self
        t.heightAnchor.constraint(equalToConstant: 48).isActive = true
        let box = UIStackView(arrangedSubviews: [l, t]); box.axis = .vertical; box.spacing = 6
        f[k] = t; rows[k] = box
        stack.addArrangedSubview(box)
    }
    private func kindChanged() {
        let show: [String: [String]] = ["xtream": ["name", "host", "user", "pass", "alts", "ua"], "m3u": ["name", "url", "ua"], "stalker": ["name", "portal", "mac"]]
        for (k, v) in rows { v.isHidden = !(show[kind] ?? []).contains(k) }
        err.isHidden = true
    }
    func textFieldShouldReturn(_ t: UITextField) -> Bool {
        let order = ["name", "host", "user", "pass", "url", "portal", "mac", "alts", "ua"].filter { rows[$0]?.isHidden == false }
        if let k = order.firstIndex(where: { f[$0] === t }), k + 1 < order.count { f[order[k + 1]]?.becomeFirstResponder() } else { t.resignFirstResponder(); connect() }
        return true
    }
    private func val(_ k: String) -> String { (f[k]?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    func fill(_ p: [String: String]) { for (k, v) in p { f[k]?.text = v } }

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
            Api.host?.showRoot()
            if !s.first { s.dismiss(animated: true) }
        }
    }
    private func fail(_ s: String) { err.text = s; err.isHidden = false; UINotificationFeedbackGenerator().notificationOccurred(.error) }
}

/* ═══════════ settings ═══════════ */
final class SettingsVC: UITableViewController {
    private enum Row { case info(String, String), account(Int), add, refresh, downloads, autoNext, lock, pin, kids, kidsLimit, language, clear, version }
    private var sections: [(title: String, rows: [Row])] = []
    private var busy = false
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
        let a = Api.account
        var info: [Row] = []
        if let p = Accounts.current { info.append(.info(L.t("playlists"), Accounts.name(p))) }
        if let st = a["status"] as? String, !st.isEmpty { info.append(.info(L.t("status"), st)) }
        if let exp = (a["exp"] as? NSNumber)?.doubleValue, exp > 0 {
            let days = Int(ceil((exp - Date().timeIntervalSince1970 * 1000) / 864e5))
            let left = days < 0 ? L.t("acc_gone") : days == 0 ? L.t("acc_today") : days == 1 ? L.t("acc_left1") : L.t("acc_left", ["n": "\(days)"])
            info.append(.info(L.t("acc_to"), fmt(exp) + " · " + left))
        } else if !a.isEmpty, Api.kind == "xtream" { info.append(.info(L.t("acc_to"), L.t("acc_open"))) }
        if let c = (a["created"] as? NSNumber)?.doubleValue, c > 0 { info.append(.info(L.t("acc_from"), fmt(c))) }
        if let m = (a["max"] as? NSNumber)?.intValue, m > 0 { info.append(.info(L.t("connections"), "\(m)")) }
        if let n = (a["count"] as? NSNumber)?.intValue, n > 0 { info.append(.info(L.t("channels"), "\(n)")) }
        if !info.isEmpty { S.append((L.t("acc_t"), info)) }
        S.append((L.t("accounts"), Accounts.list.indices.map { Row.account($0) } + [.add]))
        S.append((L.t("rf_t"), [.refresh]))
        S.append((L.t("off_t"), [.downloads]))
        S.append((L.t("play"), [.autoNext]))
        S.append((L.t("kids_pf"), [.lock, .pin, .kids] + (Store.kidsMode ? [.kidsLimit] : [])))
        S.append((L.t("language"), [.language, .clear, .version]))
        sections = S
        tableView.reloadData()
    }

    override func numberOfSections(in t: UITableView) -> Int { sections.count }
    override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? { sections[s].title }
    override func tableView(_ t: UITableView, titleForFooterInSection s: Int) -> String? {
        switch sections[s].rows.first {
        case .refresh?: return L.t("rf_auto")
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
        case .account(let k):
            let p = Accounts.list[k]
            c.textLabel?.text = Accounts.name(p)
            let kind = p["kind"] as? String ?? "xtream"
            c.detailTextLabel?.text = kind == "m3u" ? "M3U" : kind == "stalker" ? "MAC" : kind == "merge" ? L.t("merged") : "Xtream"
            c.imageView?.image = UIImage(systemName: (p["id"] as? String) == (Accounts.current?["id"] as? String) ? "checkmark.circle.fill" : "circle")
            c.imageView?.tintColor = Theme.acc
        case .add: c.textLabel?.text = L.t("add_pl"); c.textLabel?.textColor = Theme.acc; c.imageView?.image = UIImage(systemName: "plus.circle.fill"); c.imageView?.tintColor = Theme.acc
        case .refresh: c.textLabel?.text = busy ? L.t("rf_busy") : L.t("rf_go"); c.imageView?.image = UIImage(systemName: "arrow.clockwise"); c.imageView?.tintColor = Theme.acc
        case .downloads:
            c.textLabel?.text = L.t("off_t"); c.imageView?.image = UIImage(systemName: "arrow.down.circle"); c.imageView?.tintColor = Theme.acc
            c.detailTextLabel?.text = Dl.shared.doneCount > 0 ? "\(Dl.shared.doneCount)" : ""; c.accessoryType = .disclosureIndicator
        case .autoNext: c.textLabel?.text = L.t("auto_next"); sw(Store.autoNext) { Store.autoNext = $0.isOn }
        case .lock:
            c.textLabel?.text = L.t("lock_adult")
            sw(Store.lockAdult) { [weak self] s in
                if s.isOn { Store.lockAdult = true; self?.relist(); return }
                guard let me = self else { return }
                Pin.ask(on: me) { ok in if ok { Store.lockAdult = false; self?.relist() } else { s.setOn(true, animated: true) } }
            }
        case .pin: c.textLabel?.text = L.t("set_pin"); c.detailTextLabel?.text = Store.pin.isEmpty ? "" : "••••"; c.accessoryType = .disclosureIndicator
        case .kids:
            c.textLabel?.text = L.t("kids_mode"); c.detailTextLabel?.text = nil
            sw(Store.kidsMode) { [weak self] s in
                guard let me = self else { return }
                if s.isOn {
                    if Store.pin.isEmpty { s.setOn(false, animated: true); Toast.show(L.t("pin_need")); return }
                    Store.kidsMode = true; me.relist(); me.build(); return
                }
                Pin.ask(on: me) { ok in if ok { Store.kidsMode = false; me.relist(); me.build() } else { s.setOn(true, animated: true) } }
            }
        case .kidsLimit:
            c.textLabel?.text = L.t("kids_limit")
            c.detailTextLabel?.text = Store.kidsMinutes > 0 ? L.t("kids_lim_n", ["n": "\(Store.kidsMinutes)"]) : L.t("kids_lim_off")
            c.accessoryType = .disclosureIndicator
        case .language:
            c.textLabel?.text = L.t("language")
            c.detailTextLabel?.text = L.languages().first { $0.code == L.lang }?.name
            c.accessoryType = .disclosureIndicator
        case .clear: c.textLabel?.text = L.t("clear_hist"); c.textLabel?.textColor = UIColor(red: 1, green: 0.42, blue: 0.38, alpha: 1)
        case .version: c.textLabel?.text = L.t("version"); c.detailTextLabel?.text = WebVC.version; c.selectionStyle = .none
        }
        return c
    }
    /// lock / kids changed: the lists hide or show the adult sections again
    private func relist() { Api.host?.showRoot(); Api.host?.tabs?.selectedIndex = 4 }

    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        switch sections[ip.section].rows[ip.row] {
        case .downloads: navigationController?.pushViewController(DlVC(), animated: true)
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
