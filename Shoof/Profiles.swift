import UIKit

/* ═══════════ a profile's look: its colour (hue 0–359) and its picture (a01…a15), kept in the account itself
   as `hue` and `av`, the same fields the website and the computer app use ═══════════ */
enum ProfileArt {
    static let hues: [Int] = [4, 22, 38, 150, 188, 214, 262, 338]
    static let avatars: [String] = (1...15).map { String(format: "a%02d", $0) }

    /// the chosen colour, else the same hash as the website and the computer app (so a profile has one colour everywhere)
    static func hue(_ p: [String: Any]) -> Int {
        if let h = (p["hue"] as? NSNumber)?.intValue { return ((h % 360) + 360) % 360 }
        var x = 0
        for c in (p["id"] as? String ?? "").utf16 { x = (x * 31 + Int(c)) % 360 }
        return hues[x % hues.count]
    }
    /// the chosen picture, only a known one
    static func av(_ p: [String: Any]) -> String? {
        guard let a = p["av"] as? String, a.range(of: "^a[0-9]{2}$", options: .regularExpression) != nil, avatars.contains(a) else { return nil }
        return a
    }
    static func image(_ av: String?) -> UIImage? {
        guard let a = av, avatars.contains(a) else { return nil }
        return UIImage(named: "av_" + a)
    }
    static func initials(_ name: String) -> String {
        let words = name.components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }
        let s = words.prefix(2).compactMap { $0.first.map { String($0) } }.joined()
        return s.isEmpty ? "·" : s.uppercased()
    }
    static func host(_ p: [String: Any]) -> String {
        let kind = p["kind"] as? String ?? "xtream"
        if kind == "merge" { return L.t("merged") }
        let raw = kind == "m3u" ? (p["url"] as? String ?? "") : (p["host"] as? String ?? "")
        let u = URL(string: raw.contains("://") ? raw : "http://" + raw)
        if let h = u?.host, !h.isEmpty { return h }
        return kind == "m3u" ? "M3U" : raw
    }
    static func hsl(_ hue: Int, _ s: CGFloat, _ l: CGFloat) -> UIColor {
        let h = CGFloat(hue) / 360
        let q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q
        func f(_ t0: CGFloat) -> CGFloat {
            var t = t0
            if t < 0 { t += 1 }
            if t > 1 { t -= 1 }
            if t < 1.0 / 6 { return p + (q - p) * 6 * t }
            if t < 0.5 { return q }
            if t < 2.0 / 3 { return p + (q - p) * (2.0 / 3 - t) * 6 }
            return p
        }
        return UIColor(red: f(h + 1.0 / 3), green: f(h), blue: f(h - 1.0 / 3), alpha: 1)
    }
    static func top(_ hue: Int) -> UIColor { hsl(hue, 0.46, 0.30) }
    static func bottom(_ hue: Int) -> UIColor { hsl(hue, 0.40, 0.12) }
    static func glow(_ hue: Int) -> UIColor { hsl(hue, 0.70, 0.45) }
}

/// the profile as a screen on a stand: the tinted screen with the picture (or the initials), a red on-air light on the one in use
final class ScreenArt: UIView {
    private let shell = UIView(), screen = UIView(), grad = CAGradientLayer(), pic = UIImageView(), ini = UILabel(), dot = UIView(), stand = UIView()
    private let w: CGFloat, h: CGFloat
    init(width: CGFloat) {
        let hh: CGFloat = (width * 104 / 160).rounded()
        w = width; h = hh
        super.init(frame: CGRect(x: 0, y: 0, width: width, height: hh + 13))
        isUserInteractionEnabled = false
        let r = w * 22 / 160, bw: CGFloat = w >= 120 ? 4 : 3
        shell.frame = CGRect(x: 0, y: 0, width: w, height: h)
        shell.layer.shadowPath = UIBezierPath(roundedRect: shell.bounds, cornerRadius: r).cgPath
        shell.layer.shadowOpacity = 0.55; shell.layer.shadowRadius = 18; shell.layer.shadowOffset = CGSize(width: 0, height: 10)
        screen.frame = shell.bounds
        screen.layer.cornerRadius = r; screen.layer.borderWidth = bw; screen.clipsToBounds = true
        screen.layer.borderColor = UIColor(white: 1, alpha: 0.7).cgColor
        grad.frame = screen.bounds; grad.startPoint = CGPoint(x: 0.1, y: 0); grad.endPoint = CGPoint(x: 0.9, y: 1); grad.locations = [0, 0.7]
        screen.layer.insertSublayer(grad, at: 0)
        pic.frame = CGRect(x: 0, y: 10, width: w, height: h - 10 - bw); pic.contentMode = .scaleAspectFit
        ini.frame = screen.bounds; ini.textAlignment = .center; ini.textColor = Theme.tx; ini.font = Theme.font((w * 0.27).rounded(), .heavy)
        ini.layer.shadowColor = UIColor.black.cgColor; ini.layer.shadowOpacity = 0.35; ini.layer.shadowRadius = 6; ini.layer.shadowOffset = CGSize(width: 0, height: 2)
        dot.frame = CGRect(x: w - 11 - 12, y: 10, width: 12, height: 12); dot.layer.cornerRadius = 6
        dot.backgroundColor = UIColor(red: 1, green: 0.24, blue: 0.18, alpha: 1)
        dot.layer.shadowColor = dot.backgroundColor?.cgColor; dot.layer.shadowOpacity = 0.9; dot.layer.shadowRadius = 6; dot.layer.shadowOffset = .zero
        let sw = (w * 58 / 160).rounded()
        stand.frame = CGRect(x: (w - sw) / 2, y: h + 9, width: sw, height: 4); stand.layer.cornerRadius = 2
        stand.backgroundColor = UIColor(white: 1, alpha: 0.7)
        [pic, ini, dot].forEach { screen.addSubview($0) }
        shell.addSubview(screen)
        addSubview(shell); addSubview(stand)
        semanticContentAttribute = .forceLeftToRight
    }
    required init?(coder: NSCoder) { fatalError() }
    override var intrinsicContentSize: CGSize { CGSize(width: w, height: h + 13) }

    func set(hue: Int, av: String?, name: String, onAir: Bool) {
        grad.colors = [ProfileArt.top(hue).cgColor, ProfileArt.bottom(hue).cgColor]
        shell.layer.shadowColor = ProfileArt.glow(hue).cgColor
        let im = ProfileArt.image(av)
        pic.image = im; pic.isHidden = im == nil
        ini.text = ProfileArt.initials(name); ini.isHidden = im != nil
        dot.isHidden = !onAir
        dot.layer.removeAllAnimations()
        if onAir {
            let a = CABasicAnimation(keyPath: "opacity")
            a.fromValue = 1; a.toValue = 0.45; a.duration = 1.2; a.autoreverses = true; a.repeatCount = .infinity
            dot.layer.add(a, forKey: "rec")
        }
    }
    func set(_ p: [String: Any], onAir: Bool) { set(hue: ProfileArt.hue(p), av: ProfileArt.av(p), name: Accounts.name(p), onAir: onAir) }
}

/// the small round picture of the profile in use, on the home screen's bar: opens «whose screen?»
func profileChip(_ vc: UIViewController) -> UIBarButtonItem? {
    guard let p = Accounts.current else { return nil }
    let b = UIButton(type: .custom)
    let hue = ProfileArt.hue(p)
    b.backgroundColor = ProfileArt.top(hue)
    b.layer.cornerRadius = 16; b.clipsToBounds = true
    b.layer.borderWidth = 1.5; b.layer.borderColor = UIColor(white: 1, alpha: 0.7).cgColor
    if let im = ProfileArt.image(ProfileArt.av(p)) {
        b.setImage(im, for: .normal); b.imageView?.contentMode = .scaleAspectFit
        b.imageEdgeInsets = UIEdgeInsets(top: 4, left: 2, bottom: 0, right: 2)
    } else {
        b.setTitle(ProfileArt.initials(Accounts.name(p)), for: .normal); b.titleLabel?.font = Theme.font(12, .heavy); b.setTitleColor(Theme.tx, for: .normal)
    }
    b.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([b.widthAnchor.constraint(equalToConstant: 32), b.heightAnchor.constraint(equalToConstant: 32)])
    b.accessibilityLabel = L.t("profiles") + ": " + Accounts.name(p)
    b.addAction(UIAction { [weak vc] _ in
        let n = Nav(ProfilesVC()); n.modalPresentationStyle = .fullScreen
        vc?.present(n, animated: true)
    }, for: .touchUpInside)
    return UIBarButtonItem(customView: b)
}

/* ═══════════ «whose screen?»: each account is a profile. Shown by itself only on the very first launch;
   afterwards the app opens the last profile, and the round picture on the home screen brings this back ═══════════ */
final class ProfilesVC: UIViewController {
    /// the picker was answered once: from then on the app opens the last profile straight away
    static var picked: Bool {
        get { UserDefaults.standard.bool(forKey: "pfPicked") }
        set { UserDefaults.standard.set(newValue, forKey: "pfPicked") }
    }
    private var manage = false
    private let sc = UIScrollView()
    private var col: UIStackView?
    private let closeB = UIButton(type: .system)      // only when opened over the app

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        sc.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(sc)
        NSLayoutConstraint.activate([sc.topAnchor.constraint(equalTo: view.topAnchor), sc.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                                     sc.leadingAnchor.constraint(equalTo: view.leadingAnchor), sc.trailingAnchor.constraint(equalTo: view.trailingAnchor)])
        do {
            let x = closeB
            x.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .bold)), for: .normal)
            x.tintColor = Theme.tx2; x.backgroundColor = Theme.s2; x.layer.cornerRadius = 18
            x.accessibilityLabel = L.t("cancel")
            x.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(x)
            NSLayoutConstraint.activate([x.widthAnchor.constraint(equalToConstant: 36), x.heightAnchor.constraint(equalToConstant: 36),
                                         x.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 10),
                                         x.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16)])
            x.addAction(UIAction { [weak self] _ in self?.dismiss(animated: true) }, for: .touchUpInside)
        }
        navigationController?.setNavigationBarHidden(true, animated: false)
    }
    override func viewWillAppear(_ a: Bool) {
        super.viewWillAppear(a)
        navigationController?.setNavigationBarHidden(true, animated: false)
        closeB.isHidden = presentingViewController == nil
        build()     // again after adding or editing a profile
    }

    private func build() {
        col?.removeFromSuperview()
        let curId = Accounts.current?["id"] as? String
        let logo = UIImageView(image: UIImage(named: "Logo")); logo.layer.cornerRadius = 14; logo.clipsToBounds = true
        logo.widthAnchor.constraint(equalToConstant: 56).isActive = true; logo.heightAnchor.constraint(equalToConstant: 56).isActive = true
        let t = UILabel(); t.text = L.t(manage ? "pf_edit_t" : "pf_title"); t.font = Theme.font(28, .heavy); t.textColor = Theme.tx; t.textAlignment = .center
        let s = UILabel(); s.text = L.t(manage ? "pf_edit_s" : "pf_sub"); s.font = Theme.font(14); s.textColor = Theme.tx2; s.textAlignment = .center; s.numberOfLines = 0
        let grid = UIStackView(); grid.axis = .vertical; grid.spacing = 18
        var tiles: [UIView] = Accounts.list.map { (p: [String: Any]) -> UIView in
            self.tile(p, onAir: !self.manage && (p["id"] as? String) == curId) { [weak self] in
                guard let me = self else { return }
                if me.manage { me.navigationController?.pushViewController(ProfileEditVC(p), animated: true) } else { me.pick(p) }
            }
        }
        if !manage { tiles.append(addTile()) }
        var row: UIStackView?
        for (i, v) in tiles.enumerated() {
            if i % 2 == 0 { let r = UIStackView(); r.spacing = 18; r.distribution = .fillEqually; r.alignment = .top; grid.addArrangedSubview(r); row = r }
            row?.addArrangedSubview(v)
        }
        if tiles.count % 2 == 1 { row?.addArrangedSubview(UIView()) }
        let mg = pill(L.t(manage ? "done" : "pf_manage"), icon: manage ? "checkmark" : "pencil", filled: manage)
        mg.addAction(UIAction { [weak self] _ in guard let me = self else { return }; me.manage.toggle(); me.build() }, for: .touchUpInside)
        let c = UIStackView(arrangedSubviews: [logo, t, s, grid, mg]); c.axis = .vertical; c.alignment = .center; c.spacing = 10
        c.setCustomSpacing(16, after: logo); c.setCustomSpacing(30, after: s); c.setCustomSpacing(30, after: grid)
        grid.widthAnchor.constraint(equalToConstant: 300).isActive = true
        s.widthAnchor.constraint(lessThanOrEqualToConstant: 320).isActive = true
        c.translatesAutoresizingMaskIntoConstraints = false; sc.addSubview(c)
        NSLayoutConstraint.activate([c.centerXAnchor.constraint(equalTo: sc.frameLayoutGuide.centerXAnchor),
                                     c.topAnchor.constraint(greaterThanOrEqualTo: sc.contentLayoutGuide.topAnchor, constant: 56),
                                     c.bottomAnchor.constraint(lessThanOrEqualTo: sc.contentLayoutGuide.bottomAnchor, constant: -40),
                                     c.centerYAnchor.constraint(equalTo: sc.frameLayoutGuide.centerYAnchor).withPriority(.defaultLow)])
        col = c
        view.bringSubviewToFront(closeB)
    }

    /// one profile: its screen, its name, and the server under it
    private func tile(_ p: [String: Any], onAir: Bool, _ act: @escaping () -> Void) -> UIView {
        let art = ScreenArt(width: 130); art.set(p, onAir: onAir)
        let artBox = UIView(); artBox.isUserInteractionEnabled = false
        art.translatesAutoresizingMaskIntoConstraints = false; artBox.addSubview(art)
        NSLayoutConstraint.activate([art.centerXAnchor.constraint(equalTo: artBox.centerXAnchor), art.topAnchor.constraint(equalTo: artBox.topAnchor),
                                     art.bottomAnchor.constraint(equalTo: artBox.bottomAnchor),
                                     art.widthAnchor.constraint(equalToConstant: art.intrinsicContentSize.width), art.heightAnchor.constraint(equalToConstant: art.intrinsicContentSize.height)])
        if manage {     // a pencil on each screen: this tap edits, it does not switch
            let pen = UIImageView(image: UIImage(systemName: "pencil", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold)))
            pen.tintColor = Theme.tx; pen.contentMode = .center; pen.backgroundColor = UIColor(white: 0.04, alpha: 0.8)
            pen.layer.cornerRadius = 18; pen.layer.borderWidth = 1.5; pen.layer.borderColor = Theme.tx.cgColor
            pen.translatesAutoresizingMaskIntoConstraints = false; artBox.addSubview(pen)
            NSLayoutConstraint.activate([pen.widthAnchor.constraint(equalToConstant: 36), pen.heightAnchor.constraint(equalToConstant: 36),
                                         pen.centerXAnchor.constraint(equalTo: art.centerXAnchor), pen.topAnchor.constraint(equalTo: art.topAnchor, constant: 24)])
        }
        let name = UILabel(); name.text = Accounts.name(p); name.font = Theme.font(15, .bold); name.textColor = onAir ? Theme.tx : Theme.tx2
        name.textAlignment = .center; name.numberOfLines = 1; name.lineBreakMode = .byTruncatingTail
        let host = UILabel(); host.text = ProfileArt.host(p); host.font = Theme.font(12); host.textColor = Theme.tx3
        host.textAlignment = .center; host.numberOfLines = 1; host.lineBreakMode = .byTruncatingTail
        return button([artBox, name, host], label: Accounts.name(p), act)
    }
    /// add an account: a dashed empty screen
    private func addTile() -> UIView {
        let w: CGFloat = 130
        let h: CGFloat = (w * 104 / 160).rounded()
        let box = UIView(); box.isUserInteractionEnabled = false
        let frame = UIView(); frame.translatesAutoresizingMaskIntoConstraints = false; box.addSubview(frame)
        let dash = CAShapeLayer()
        dash.path = UIBezierPath(roundedRect: CGRect(x: 1.5, y: 1.5, width: w - 3, height: h - 3), cornerRadius: w * 22 / 160).cgPath
        dash.fillColor = UIColor.clear.cgColor; dash.strokeColor = UIColor(white: 1, alpha: 0.28).cgColor; dash.lineWidth = 3; dash.lineDashPattern = [8, 6]
        frame.layer.addSublayer(dash)
        let plus = UIImageView(image: UIImage(systemName: "plus", withConfiguration: UIImage.SymbolConfiguration(pointSize: 28, weight: .semibold)))
        plus.tintColor = Theme.tx2; plus.translatesAutoresizingMaskIntoConstraints = false; frame.addSubview(plus)
        let stand = UIView(); stand.backgroundColor = UIColor(white: 1, alpha: 0.2); stand.layer.cornerRadius = 2
        stand.translatesAutoresizingMaskIntoConstraints = false; box.addSubview(stand)
        NSLayoutConstraint.activate([frame.widthAnchor.constraint(equalToConstant: w), frame.heightAnchor.constraint(equalToConstant: h),
                                     frame.topAnchor.constraint(equalTo: box.topAnchor), frame.centerXAnchor.constraint(equalTo: box.centerXAnchor),
                                     plus.centerXAnchor.constraint(equalTo: frame.centerXAnchor), plus.centerYAnchor.constraint(equalTo: frame.centerYAnchor),
                                     stand.widthAnchor.constraint(equalToConstant: (w * 58 / 160).rounded()), stand.heightAnchor.constraint(equalToConstant: 4),
                                     stand.topAnchor.constraint(equalTo: frame.bottomAnchor, constant: 9), stand.centerXAnchor.constraint(equalTo: box.centerXAnchor),
                                     stand.bottomAnchor.constraint(equalTo: box.bottomAnchor)])
        let name = UILabel(); name.text = L.t("pf_add"); name.font = Theme.font(15, .bold); name.textColor = Theme.tx2; name.textAlignment = .center
        return button([box, name], label: L.t("pf_add")) { [weak self] in
            let n = Nav(AddAccountVC(first: false)); n.modalPresentationStyle = .fullScreen     // full screen: this page draws itself again when it closes
            self?.present(n, animated: true)
        }
    }
    private func button(_ parts: [UIView], label: String, _ act: @escaping () -> Void) -> UIView {
        let b = UIButton(type: .custom)
        let v = UIStackView(arrangedSubviews: parts); v.axis = .vertical; v.spacing = 8; v.alignment = .fill; v.isUserInteractionEnabled = false
        v.setCustomSpacing(12, after: parts[0])
        v.translatesAutoresizingMaskIntoConstraints = false; b.addSubview(v)
        NSLayoutConstraint.activate([v.topAnchor.constraint(equalTo: b.topAnchor, constant: 6), v.bottomAnchor.constraint(equalTo: b.bottomAnchor, constant: -6),
                                     v.leadingAnchor.constraint(equalTo: b.leadingAnchor), v.trailingAnchor.constraint(equalTo: b.trailingAnchor)])
        b.accessibilityLabel = label
        b.addAction(UIAction { _ in UIImpactFeedbackGenerator(style: .light).impactOccurred(); act() }, for: .touchUpInside)
        b.addAction(UIAction { [weak b] _ in UIView.animate(withDuration: 0.12) { b?.transform = CGAffineTransform(scaleX: 0.96, y: 0.96) } }, for: .touchDown)
        b.addAction(UIAction { [weak b] _ in UIView.animate(withDuration: 0.18) { b?.transform = .identity } }, for: [.touchUpInside, .touchUpOutside, .touchCancel])
        return b
    }

    /// closes this page when it was opened over the app, then runs `then`
    static func leave(_ vc: UIViewController, then: @escaping () -> Void) {
        if vc.presentingViewController != nil { vc.dismiss(animated: true, completion: then) } else { then() }
    }
    private func pick(_ p: [String: Any]) {
        let id = p["id"] as? String
        let same = id == (Accounts.current?["id"] as? String)
        if same && Api.sid != nil {
            ProfilesVC.picked = true
            if presentingViewController != nil { dismiss(animated: true) } else { Api.host?.showRoot() }
            return
        }
        let prev = Store.cur
        Store.cur = id; Api.sid = nil; Api.account = [:]
        Toast.show(L.t("connecting"))
        Api.ensureLogin(p) { [weak self] ok, j in
            guard ok else {     // the profile that was in use stays the current one (it logs in again when asked)
                Store.cur = prev; Api.sid = nil; Api.account = [:]
                Toast.show(Accounts.errorText(j)); return
            }
            ProfilesVC.picked = true
            if let me = self { ProfilesVC.leave(me) { Api.host?.showRoot() } } else { Api.host?.showRoot() }
        }
    }
}

/* ═══════════ one profile: its name, its picture and its colour, and removing it ═══════════ */
final class ProfileEditVC: UIViewController, UITextFieldDelegate {
    private var p: [String: Any]
    private var hue: Int
    private var av: String?
    private let name = UITextField()
    private let preview = ScreenArt(width: 190)
    private let previewName = UILabel()
    private let pics = UIStackView(), swatches = UIStackView()

    init(_ p: [String: Any]) {
        self.p = p; hue = ProfileArt.hue(p); av = ProfileArt.av(p)
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t("pf_edit")
        name.text = p["name"] as? String ?? ""; name.placeholder = Accounts.name(p)
        name.font = Theme.font(16, .semibold); name.textColor = Theme.tx; name.backgroundColor = Theme.s1
        name.layer.cornerRadius = 12; name.layer.borderWidth = 1; name.layer.borderColor = Theme.line.cgColor
        name.leftView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 1)); name.leftViewMode = .always
        name.rightView = UIView(frame: CGRect(x: 0, y: 0, width: 14, height: 1)); name.rightViewMode = .always
        name.textAlignment = L.rtl ? .right : .left; name.returnKeyType = .done; name.delegate = self
        name.heightAnchor.constraint(equalToConstant: 48).isActive = true
        name.addAction(UIAction { [weak self] _ in self?.refresh() }, for: .editingChanged)
        name.accessibilityIdentifier = "ProfileName"

        previewName.font = Theme.font(18, .bold); previewName.textColor = Theme.tx; previewName.textAlignment = .center
        preview.translatesAutoresizingMaskIntoConstraints = false
        let pv = UIStackView(arrangedSubviews: [preview, previewName]); pv.axis = .vertical; pv.alignment = .center; pv.spacing = 12
        NSLayoutConstraint.activate([preview.widthAnchor.constraint(equalToConstant: preview.intrinsicContentSize.width),
                                     preview.heightAnchor.constraint(equalToConstant: preview.intrinsicContentSize.height)])

        pics.axis = .vertical; pics.spacing = 10; pics.alignment = .center
        swatches.axis = .vertical; swatches.spacing = 14; swatches.alignment = .center

        let save = pill(L.t("save"), icon: "checkmark", filled: true)
        save.addAction(UIAction { [weak self] _ in self?.save() }, for: .touchUpInside)
        let rm = pill(L.t("remove"), icon: "trash", filled: false)
        rm.tintColor = UIColor(red: 1, green: 0.47, blue: 0.4, alpha: 1)
        rm.addAction(UIAction { [weak self] _ in self?.remove() }, for: .touchUpInside)

        let col = UIStackView(arrangedSubviews: [pv, head(L.t("pf_name")), name, head(L.t("pf_avatar")), pics, head(L.t("pf_color")), swatches, save, rm])
        col.axis = .vertical; col.spacing = 10; col.alignment = .fill
        col.setCustomSpacing(26, after: pv); col.setCustomSpacing(22, after: name); col.setCustomSpacing(22, after: pics); col.setCustomSpacing(30, after: swatches)
        let sc = UIScrollView(); sc.keyboardDismissMode = .onDrag
        sc.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(sc)
        col.translatesAutoresizingMaskIntoConstraints = false; sc.addSubview(col)
        NSLayoutConstraint.activate([sc.topAnchor.constraint(equalTo: view.topAnchor), sc.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                                     sc.leadingAnchor.constraint(equalTo: view.leadingAnchor), sc.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                                     col.topAnchor.constraint(equalTo: sc.contentLayoutGuide.topAnchor, constant: 24),
                                     col.bottomAnchor.constraint(equalTo: sc.contentLayoutGuide.bottomAnchor, constant: -40),
                                     col.centerXAnchor.constraint(equalTo: sc.frameLayoutGuide.centerXAnchor),
                                     col.widthAnchor.constraint(equalToConstant: 300)])
        refresh()
    }
    override func viewWillAppear(_ a: Bool) { super.viewWillAppear(a); navigationController?.setNavigationBarHidden(false, animated: a) }
    func textFieldShouldReturn(_ t: UITextField) -> Bool { t.resignFirstResponder(); return true }

    private func head(_ s: String) -> UILabel {
        let l = UILabel(); l.text = s; l.font = Theme.font(13, .semibold); l.textColor = Theme.tx2; l.textAlignment = L.rtl ? .right : .left
        return l
    }
    private var draftName: String {
        let n = (name.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return n.isEmpty ? Accounts.name(p) : n
    }
    /// the preview, the pictures over the chosen colour and the colours, drawn again after each choice
    private func refresh() {
        preview.set(hue: hue, av: av, name: draftName, onAir: false)
        previewName.text = draftName
        pics.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let faces: [String?] = [nil] + ProfileArt.avatars.map { Optional($0) }
        var row: UIStackView?
        for (i, a) in faces.enumerated() {
            if i % 4 == 0 { let r = UIStackView(); r.spacing = 10; pics.addArrangedSubview(r); row = r }
            row?.addArrangedSubview(face(a))
        }
        swatches.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for (i, h) in ProfileArt.hues.enumerated() {
            if i % 4 == 0 { let r = UIStackView(); r.spacing = 18; swatches.addArrangedSubview(r); row = r }
            row?.addArrangedSubview(swatch(h))
        }
    }
    private func face(_ a: String?) -> UIView {
        let on = av == a, d: CGFloat = 62
        let b = UIButton(type: .custom)
        b.backgroundColor = ProfileArt.top(hue); b.layer.cornerRadius = d / 2; b.clipsToBounds = true
        b.layer.borderWidth = on ? 3 : 0; b.layer.borderColor = Theme.acc.cgColor
        if let im = ProfileArt.image(a) {
            b.setImage(im, for: .normal); b.imageView?.contentMode = .scaleAspectFit
            b.imageEdgeInsets = UIEdgeInsets(top: 7, left: 4, bottom: 0, right: 4)
            b.accessibilityLabel = a
        } else {
            b.setTitle(ProfileArt.initials(draftName), for: .normal); b.titleLabel?.font = Theme.font(20, .heavy); b.setTitleColor(Theme.tx, for: .normal)
            b.accessibilityLabel = L.t("pf_no_av")
        }
        b.accessibilityIdentifier = "Avatar_" + (a ?? "none")
        b.isSelected = on
        b.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([b.widthAnchor.constraint(equalToConstant: d), b.heightAnchor.constraint(equalToConstant: d)])
        b.addAction(UIAction { [weak self] _ in self?.av = a; self?.refresh() }, for: .touchUpInside)
        return b
    }
    private func swatch(_ h: Int) -> UIView {
        let on = hue == h, d: CGFloat = 44
        let b = UIButton(type: .system)
        b.backgroundColor = ProfileArt.top(h); b.layer.cornerRadius = d / 2
        b.layer.borderWidth = on ? 3 : 1; b.layer.borderColor = (on ? Theme.tx : UIColor(white: 1, alpha: 0.24)).cgColor
        if on { b.setImage(UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold)), for: .normal); b.tintColor = Theme.tx }
        b.accessibilityLabel = L.t("pf_color") + " \(h)"
        b.isSelected = on
        b.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([b.widthAnchor.constraint(equalToConstant: d), b.heightAnchor.constraint(equalToConstant: d)])
        b.addAction(UIAction { [weak self] _ in self?.hue = h; self?.refresh() }, for: .touchUpInside)
        return b
    }

    private func save() {
        guard let id = p["id"] as? String, let k = Accounts.list.firstIndex(where: { ($0["id"] as? String) == id }) else { navigationController?.popViewController(animated: true); return }
        let n = (name.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        var e = Accounts.list[k]
        if !n.isEmpty { e["name"] = String(n.prefix(40)) }
        e["hue"] = hue
        if let a = av { e["av"] = a } else { e.removeValue(forKey: "av") }
        Accounts.list[k] = e; p = e
        Accounts.save()
        Toast.show(L.t("saved"))
        navigationController?.popViewController(animated: true)
    }
    private func remove() {
        let a = UIAlertController(title: L.t("sure_rm"), message: Accounts.name(p), preferredStyle: .alert)
        a.addAction(UIAlertAction(title: L.t("cancel"), style: .cancel))
        a.addAction(UIAlertAction(title: L.t("remove"), style: .destructive) { [weak self] _ in
            guard let me = self else { return }
            let id = me.p["id"] as? String
            let wasCur = id == (Accounts.current?["id"] as? String)
            Accounts.list.removeAll { ($0["id"] as? String) == id }
            Accounts.save()
            if wasCur { Store.cur = Accounts.list.first?["id"] as? String; Api.sid = nil; Api.account = [:] }
            Toast.show(L.t("removed"))
            if wasCur || Accounts.list.isEmpty { ProfilesVC.leave(me) { Api.host?.showRoot() } } else { me.navigationController?.popViewController(animated: true) }
        })
        present(a, animated: true)
    }
}
