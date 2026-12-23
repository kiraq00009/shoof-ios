import UIKit

private func mmss(_ s: Double) -> String { let t = Int(s); return t >= 3600 ? String(format: "%d:%02d:%02d", t / 3600, t / 60 % 60, t % 60) : String(format: "%d:%02d", t / 60, t % 60) }
private func resumable(_ p: (t: Double, d: Double)?) -> Bool { guard let p = p else { return false }; return p.t > 30 && (p.d <= 0 || p.t < p.d - 90) }
private func rating(_ v: Double) -> String { v > 0 ? String(format: "★ %.1f", v) : "" }
private func hue(_ s: String) -> CGFloat { var h = 0; for u in s.unicodeScalars { h = (h * 31 + Int(u.value)) % 360 }; return CGFloat(h) / 360 }
/// a big screen (iPad): poster beside the name; a phone: the picture behind it
private var wideScreen: Bool { let b = UIScreen.main.bounds.size; return min(b.width, b.height) > 700 }   // a phone held sideways is still a phone
private func symbol(_ n: String, _ size: CGFloat = 16) -> UIImage? { UIImage(systemName: n, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .bold)) }
/// the provider's length («02:14:28», «134 min», «8040») → «2 h 14 min» / «54 min»
private func hoursMins(_ raw: String) -> String {
    let m = Eps.mins(raw)
    if m <= 0 { return "" }
    return m >= 60 ? L.t("ap_hm", ["h": "\(m / 60)", "m": "\(m % 60)"]) : L.t("mins", ["n": "\(m)"])
}
private let genreAr: [String: String] = [
    "action": "أكشن", "adventure": "مغامرة", "animation": "رسوم متحرّكة", "anime": "أنمي", "comedy": "كوميديا",
    "crime": "جريمة", "documentary": "وثائقي", "drama": "دراما", "family": "عائلي", "fantasy": "فانتازيا",
    "history": "تاريخي", "horror": "رعب", "music": "موسيقى", "musical": "غنائي", "mystery": "غموض",
    "romance": "رومانسي", "science fiction": "خيال علمي", "sci-fi": "خيال علمي", "scifi": "خيال علمي", "sci fi": "خيال علمي",
    "tv movie": "فيلم تلفزيوني", "thriller": "إثارة", "suspense": "تشويق", "war": "حرب", "western": "ويسترن",
    "biography": "سيرة ذاتيّة", "sport": "رياضة", "sports": "رياضة", "kids": "أطفال", "children": "أطفال",
    "reality": "واقعي", "reality-tv": "واقعي", "talk": "حواري", "talk-show": "حواري", "news": "أخبار",
    "soap": "مسلسل طويل", "short": "قصير", "film-noir": "نوار", "game-show": "مسابقات", "politics": "سياسة",
    "action & adventure": "أكشن ومغامرة", "sci-fi & fantasy": "خيال علمي وفانتازيا", "war & politics": "حرب وسياسة"
]
/// the provider's kinds, in Arabic when the app is; a word the table does not know stays as it came
private func genreList(_ g: String) -> [String] {
    var out: [String] = []
    for x in g.components(separatedBy: CharacterSet(charactersIn: ",،/|;")) {
        let w = x.trimmingCharacters(in: .whitespaces); if w.isEmpty { continue }
        let n = L.lang == "ar" ? (genreAr[w.lowercased()] ?? w) : w
        if !out.contains(n) { out.append(n) }
    }
    return Array(out.prefix(4))
}
/// what the provider itself writes in the title («4K», «HDR», «Atmos», «مدبلج», «مترجم»): nothing is guessed
private func provTags(_ s: String) -> [String] {
    let rules: [(String, String)] = [
        ("\\b(4K|UHD|2160p)\\b", "4K UHD"),
        ("\\b(HDR10\\+?|HDR|Dolby ?Vision)\\b", "HDR"),
        ("\\bAtmos\\b", "Dolby Atmos"),
        ("\\b(1080p|FHD)\\b", "FHD"),
        ("(مدبلج|\\bdubbed\\b)", L.t("ip_dub")),
        ("(مترجم|\\bsubbed\\b|\\bvostfr\\b)", L.t("ip_subbed"))]
    var out: [String] = []
    for (p, t) in rules where s.range(of: p, options: [.regularExpression, .caseInsensitive]) != nil {
        if !out.contains(t) { out.append(t) }
    }
    if out.contains("4K UHD") { out.removeAll { $0 == "FHD" } }
    return out
}
/// ★ 7.6   |   2014   |   2 h 14 min   |   War • Drama (only what the provider gave)
private func metaLine(r: Double, parts: [String]) -> NSAttributedString {
    let f = Theme.font(wideScreen ? 16 : 14, .semibold)
    let out = NSMutableAttributedString()
    var all: [NSAttributedString] = []
    if r > 0 {
        let a = NSMutableAttributedString(string: "★ ", attributes: [.font: f, .foregroundColor: Theme.acc])
        a.append(NSAttributedString(string: String(format: "%.1f", r), attributes: [.font: f, .foregroundColor: Theme.tx]))
        all.append(a)
    }
    for s in parts where !s.isEmpty { all.append(NSAttributedString(string: s, attributes: [.font: f, .foregroundColor: Theme.tx2])) }
    for (i, a) in all.enumerated() {
        if i > 0 { out.append(NSAttributedString(string: "   |   ", attributes: [.font: Theme.font(12), .foregroundColor: Theme.tx3])) }
        out.append(a)
    }
    return out
}

/// the top of a film / series page: the wide picture, the big name, the facts, the story, the buttons, the provider's own tags
final class DetailHead: UIView {
    private let big: Bool
    private let backH: CGFloat
    private let back = UIImageView()
    private let poster = UIImageView()
    private let title = UILabel(), kicker = UILabel(), meta = UILabel(), plot = UILabel()
    private let genres = UIStackView(), genreScroll = UIScrollView()
    private let tags = UIStackView(), tagScroll = UIScrollView()
    private let row1 = UIStackView(), row2 = UIStackView()
    private let prog = UIProgressView(progressViewStyle: .bar)
    private let shade = CAGradientLayer(), side = CAGradientLayer()
    private var hasBack = false

    init(_ it: Item) {
        let sz = UIScreen.main.bounds.size
        let short = min(sz.width, sz.height)      // a page opened while the phone is still sideways (a player just closed) keeps the phone layout
        big = short > 700
        backH = big ? min(sz.height * 0.72, 580) : min(short * 0.86, 460)
        super.init(frame: .zero)
        back.contentMode = .scaleAspectFill; back.clipsToBounds = true; back.alpha = 0.92; back.backgroundColor = Theme.s1
        shade.colors = [Theme.bg.withAlphaComponent(0.45).cgColor, Theme.bg.withAlphaComponent(0.05).cgColor, Theme.bg.withAlphaComponent(0.72).cgColor, Theme.bg.cgColor]
        shade.locations = [0, 0.3, 0.68, 1]
        side.colors = [Theme.bg.withAlphaComponent(0.92).cgColor, Theme.bg.withAlphaComponent(0.5).cgColor, UIColor.clear.cgColor]
        poster.contentMode = .scaleAspectFill; poster.clipsToBounds = true; poster.layer.cornerRadius = 14; poster.backgroundColor = Theme.s2
        poster.layer.borderWidth = 1; poster.layer.borderColor = Theme.acc.withAlphaComponent(0.45).cgColor
        poster.isHidden = !big
        title.font = Theme.font(big ? 44 : 32, .heavy); title.textColor = Theme.tx; title.numberOfLines = 3; title.text = it.n
        title.adjustsFontSizeToFitWidth = true; title.minimumScaleFactor = 0.6
        title.layer.shadowColor = UIColor.black.cgColor; title.layer.shadowOpacity = 0.6; title.layer.shadowRadius = 14; title.layer.shadowOffset = CGSize(width: 0, height: 2)
        kicker.font = Theme.font(big ? 17 : 15, .semibold); kicker.textColor = Theme.tx; kicker.numberOfLines = 2; kicker.isHidden = true
        meta.numberOfLines = 2
        meta.attributedText = metaLine(r: it.r, parts: [it.y])
        meta.isHidden = it.r <= 0 && it.y.isEmpty
        for (st, sc) in [(genres, genreScroll), (tags, tagScroll)] {
            st.axis = .horizontal; st.spacing = 8; st.alignment = .center
            st.translatesAutoresizingMaskIntoConstraints = false
            sc.showsHorizontalScrollIndicator = false; sc.isHidden = true
            sc.addSubview(st)
        }
        row1.axis = .horizontal; row1.spacing = 10; row1.alignment = .center
        row2.axis = .horizontal; row2.spacing = 10; row2.alignment = .center; row2.isHidden = true
        prog.progressTintColor = Theme.acc; prog.trackTintColor = UIColor(white: 1, alpha: 0.19); prog.isHidden = true
        plot.font = Theme.font(15); plot.textColor = Theme.tx2; plot.numberOfLines = 4; plot.isHidden = true
        plot.isUserInteractionEnabled = true; plot.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(storyTap)))

        let txt = UIStackView(arrangedSubviews: [title, kicker, meta, genreScroll, plot, row1, row2, prog, tagScroll])
        txt.axis = .vertical; txt.spacing = 8; txt.alignment = .fill
        txt.setCustomSpacing(4, after: title); txt.setCustomSpacing(10, after: kicker); txt.setCustomSpacing(12, after: meta)
        txt.setCustomSpacing(12, after: genreScroll); txt.setCustomSpacing(18, after: plot)
        txt.setCustomSpacing(10, after: row1); txt.setCustomSpacing(10, after: row2); txt.setCustomSpacing(14, after: prog)

        // a big screen: the words, then the poster at the far side (as on the TV); a phone: the words over the picture
        let content = UIStackView(arrangedSubviews: big ? [txt, poster] : [txt])
        content.axis = .horizontal; content.spacing = 36; content.alignment = big ? .bottom : .fill
        [back, content].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; addSubview($0) }
        layer.insertSublayer(shade, above: back.layer)
        if big { layer.insertSublayer(side, above: shade) }
        let pw: CGFloat = 200
        var cs: [NSLayoutConstraint] = [
            back.topAnchor.constraint(equalTo: topAnchor), back.leadingAnchor.constraint(equalTo: leadingAnchor), back.trailingAnchor.constraint(equalTo: trailingAnchor),
            back.heightAnchor.constraint(equalToConstant: backH),
            content.topAnchor.constraint(equalTo: topAnchor, constant: (backH * (big ? 0.2 : 0.5)).rounded()),
            content.leadingAnchor.constraint(equalTo: leadingAnchor, constant: big ? 44 : 18),
            content.trailingAnchor.constraint(equalTo: trailingAnchor, constant: big ? -44 : -18),
            content.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -6),
            genreScroll.heightAnchor.constraint(equalToConstant: 30), tagScroll.heightAnchor.constraint(equalToConstant: 34),
            prog.heightAnchor.constraint(equalToConstant: 4)
        ]
        for (st, sc) in [(genres, genreScroll), (tags, tagScroll)] {
            cs += [st.topAnchor.constraint(equalTo: sc.contentLayoutGuide.topAnchor), st.bottomAnchor.constraint(equalTo: sc.contentLayoutGuide.bottomAnchor),
                   st.leadingAnchor.constraint(equalTo: sc.contentLayoutGuide.leadingAnchor), st.trailingAnchor.constraint(equalTo: sc.contentLayoutGuide.trailingAnchor),
                   st.heightAnchor.constraint(equalTo: sc.frameLayoutGuide.heightAnchor)]
        }
        if big { cs += [poster.widthAnchor.constraint(equalToConstant: pw), poster.heightAnchor.constraint(equalToConstant: pw * 1.5), txt.widthAnchor.constraint(lessThanOrEqualToConstant: 680)] }
        NSLayoutConstraint.activate(cs)
        Img.shared.load(it.i, into: poster, placeholder: Ph.poster(it.n))
        if !it.i.isEmpty { Img.shared.load(it.i, into: back) }      // the poster stands in until a wide picture comes
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin(); CATransaction.setDisableActions(true)
        shade.frame = CGRect(x: 0, y: 0, width: bounds.width, height: backH + 2)
        side.frame = CGRect(x: 0, y: 0, width: bounds.width, height: backH)
        let rtl = effectiveUserInterfaceLayoutDirection == .rightToLeft
        side.startPoint = CGPoint(x: rtl ? 1 : 0, y: 0.5); side.endPoint = CGPoint(x: rtl ? 0 : 1, y: 0.5)
        CATransaction.commit()
    }
    private func tagPill(_ x: String, on: UIColor, fg: UIColor) -> PadLabel {
        let c = PadLabel(); c.text = x; c.font = Theme.font(12, .bold); c.textColor = fg
        c.backgroundColor = on; c.layer.cornerRadius = 9; c.clipsToBounds = true
        c.layer.borderWidth = 1; c.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
        c.pad = UIEdgeInsets(top: 5, left: 11, bottom: 5, right: 11)
        return c
    }
    /// what the engine answered; empty parts stay hidden
    func fill(poster p: String, back b: String, kicker k: String = "", meta m: NSAttributedString?, pills: [String], story: String, tags tg: [String]) {
        if !p.isEmpty { Img.shared.load(p, into: poster, placeholder: poster.image) }
        if !b.isEmpty { hasBack = true; Img.shared.load(b, into: back, placeholder: back.image, wide: true) }
        else if !hasBack && !p.isEmpty { Img.shared.load(p, into: back, placeholder: back.image) }
        kicker.text = k; kicker.isHidden = k.isEmpty
        if let m = m, m.length > 0 { meta.attributedText = m; meta.isHidden = false }
        genres.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for x in pills { genres.addArrangedSubview(tagPill(x, on: UIColor(white: 1, alpha: 0.1), fg: Theme.tx)) }
        genreScroll.isHidden = pills.isEmpty
        tags.arrangedSubviews.forEach { $0.removeFromSuperview() }
        for x in tg {
            let gold = x.hasPrefix("4K")
            let c = tagPill(x, on: gold ? Theme.acc.withAlphaComponent(0.16) : UIColor(white: 1, alpha: 0.06), fg: gold ? Theme.acc : Theme.tx)
            if gold { c.layer.borderColor = Theme.acc.withAlphaComponent(0.7).cgColor }
            tags.addArrangedSubview(c)
        }
        tagScroll.isHidden = tg.isEmpty
        setStory(story)
    }
    func setStory(_ s: String) { plot.text = s; plot.isHidden = s.isEmpty }
    /// a story longer than its four lines opens whole with a tap, and folds back with another
    @objc private func storyTap() {
        plot.numberOfLines = plot.numberOfLines == 0 ? 4 : 0
        UIView.animate(withDuration: 0.2) { self.superview?.layoutIfNeeded() }
    }
    /// the big play button, then the rest (text pills, and square icon buttons); a phone gives the play button its own line
    func buttons(_ main: UIButton?, _ rest: [(v: UIView, icon: Bool)]) {
        row1.arrangedSubviews.forEach { $0.removeFromSuperview() }
        row2.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let h: CGFloat = big ? 52 : 48
        if let m = main {
            m.heightAnchor.constraint(equalToConstant: h).isActive = true
            if big { m.widthAnchor.constraint(greaterThanOrEqualToConstant: 220).isActive = true }
            m.layer.cornerRadius = 14
            m.layer.shadowColor = Theme.acc.cgColor; m.layer.shadowOpacity = 0.35; m.layer.shadowRadius = 14; m.layer.shadowOffset = CGSize(width: 0, height: 4)
            row1.addArrangedSubview(m)
        }
        let other = big ? row1 : row2
        var texts: [UIView] = []
        for r in rest {
            let v = r.v
            v.heightAnchor.constraint(equalToConstant: h).isActive = true
            v.layer.cornerRadius = 14
            if let b = v as? UIButton {
                b.titleLabel?.numberOfLines = 1; b.titleLabel?.lineBreakMode = .byTruncatingTail
                b.layer.borderWidth = 1; b.layer.borderColor = UIColor(white: 1, alpha: 0.16).cgColor
                b.backgroundColor = UIColor(white: 1, alpha: 0.07)
            }
            if r.icon {
                v.widthAnchor.constraint(greaterThanOrEqualToConstant: h).isActive = true
                v.setContentHuggingPriority(.required, for: .horizontal)
                v.setContentCompressionResistancePriority(.required, for: .horizontal)
            } else {
                v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
                texts.append(v)
            }
            other.addArrangedSubview(v)
        }
        // a phone: the text buttons share the line evenly
        if !big, let first = texts.first { for t in texts.dropFirst() { t.widthAnchor.constraint(equalTo: first.widthAnchor).isActive = true } }
        if big {
            let sp = UIView(); sp.setContentHuggingPriority(UILayoutPriority(1), for: .horizontal)
            row1.addArrangedSubview(sp)
        }
        row1.isHidden = row1.arrangedSubviews.isEmpty
        row2.isHidden = row2.arrangedSubviews.isEmpty
    }
    func progress(_ p: Double?) {
        prog.isHidden = p == nil
        if let p = p { prog.progress = Float(min(1, max(0, p))) }
    }
}

/// the tabs under the top of a page (Details / Videos / Cast / More like this): a tab is there only when it has something to show
final class DxTabs: UIView {
    private let scroll = UIScrollView(), bar = UIStackView(), body = UIStackView()
    private var keys: [String] = [], btns: [UIButton] = [], marks: [UIView] = [], views: [UIView] = []
    private(set) var current = ""
    init() {
        super.init(frame: .zero)
        bar.axis = .horizontal; bar.spacing = 26; bar.alignment = .fill
        bar.translatesAutoresizingMaskIntoConstraints = false
        scroll.showsHorizontalScrollIndicator = false; scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(bar)
        let hair = UIView(); hair.backgroundColor = Theme.line; hair.translatesAutoresizingMaskIntoConstraints = false
        body.axis = .vertical; body.translatesAutoresizingMaskIntoConstraints = false
        [scroll, hair, body].forEach { addSubview($0) }
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: topAnchor, constant: 24), scroll.leadingAnchor.constraint(equalTo: leadingAnchor), scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
            scroll.heightAnchor.constraint(equalToConstant: 46),
            bar.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor), bar.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            bar.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 18), bar.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -18),
            bar.heightAnchor.constraint(equalTo: scroll.frameLayoutGuide.heightAnchor),
            hair.topAnchor.constraint(equalTo: scroll.bottomAnchor), hair.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18),
            hair.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18), hair.heightAnchor.constraint(equalToConstant: 1),
            body.topAnchor.constraint(equalTo: hair.bottomAnchor, constant: 16), body.leadingAnchor.constraint(equalTo: leadingAnchor),
            body.trailingAnchor.constraint(equalTo: trailingAnchor), body.bottomAnchor.constraint(equalTo: bottomAnchor)
        ])
        isHidden = true
    }
    required init?(coder: NSCoder) { fatalError() }
    func has(_ key: String) -> Bool { keys.contains(key) }
    /// adds a tab, or fills it again; `order` keeps the design's order whatever arrives first
    func put(_ key: String, _ title: String, _ v: UIView, order: [String]) {
        if let i = keys.firstIndex(of: key) {
            views[i].removeFromSuperview(); views[i] = v
            body.addArrangedSubview(v); v.isHidden = key != current
            return
        }
        let rank: (String) -> Int = { k in order.firstIndex(of: k) ?? order.count }
        let at = keys.firstIndex(where: { rank($0) > rank(key) }) ?? keys.count
        let b = UIButton(type: .system)
        b.setTitle(title, for: .normal); b.titleLabel?.font = Theme.font(16, .bold)
        b.accessibilityIdentifier = "tab." + key
        b.addAction(UIAction { [weak self] _ in self?.select(key) }, for: .touchUpInside)
        let mark = UIView(); mark.backgroundColor = Theme.acc; mark.layer.cornerRadius = 1.5; mark.isUserInteractionEnabled = false
        mark.translatesAutoresizingMaskIntoConstraints = false; b.addSubview(mark)
        NSLayoutConstraint.activate([mark.leadingAnchor.constraint(equalTo: b.leadingAnchor), mark.trailingAnchor.constraint(equalTo: b.trailingAnchor),
                                     mark.bottomAnchor.constraint(equalTo: b.bottomAnchor), mark.heightAnchor.constraint(equalToConstant: 3)])
        keys.insert(key, at: at); btns.insert(b, at: at); marks.insert(mark, at: at); views.insert(v, at: at)
        bar.insertArrangedSubview(b, at: at)
        body.addArrangedSubview(v)
        isHidden = false
        if current.isEmpty { select(key) } else { v.isHidden = true; paint() }
    }
    func select(_ key: String) {
        guard keys.contains(key) else { return }
        current = key
        for (i, k) in keys.enumerated() { views[i].isHidden = k != key }
        paint()
    }
    private func paint() {
        for (i, k) in keys.enumerated() {
            let on = k == current
            btns[i].tintColor = on ? Theme.tx : Theme.tx3
            btns[i].setTitleColor(on ? Theme.tx : Theme.tx3, for: .normal)
            marks[i].isHidden = !on
        }
    }
}

/// a tab's text: the full story, then the facts the provider gave (empty ones left out)
private func factsView(_ story: String, _ facts: [(String, String)]) -> UIView? {
    let F = facts.filter { !$0.1.isEmpty }
    if story.isEmpty && F.isEmpty { return nil }
    let col = UIStackView(); col.axis = .vertical; col.spacing = 12
    col.isLayoutMarginsRelativeArrangement = true; col.layoutMargins = UIEdgeInsets(top: 2, left: 18, bottom: 0, right: 18)
    if !story.isEmpty {
        let p = UILabel(); p.text = story; p.font = Theme.font(15); p.textColor = Theme.tx2; p.numberOfLines = 0
        col.addArrangedSubview(p)
        col.setCustomSpacing(18, after: p)
    }
    for (k, v) in F {
        let a = NSMutableAttributedString(string: k + "   ", attributes: [.font: Theme.font(14, .semibold), .foregroundColor: Theme.tx3])
        a.append(NSAttributedString(string: v, attributes: [.font: Theme.font(14, .medium), .foregroundColor: Theme.tx]))
        let l = UILabel(); l.numberOfLines = 0; l.attributedText = a
        col.addArrangedSubview(l)
    }
    return col
}

/// the cast: a round tile each, the initials on their own colour; the actor's photo from our server's library covers them when it knows one
private func castLine(_ s: String) -> UIView? {
    let names = Array(s.components(separatedBy: CharacterSet(charactersIn: ",،")).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(12))
    if names.isEmpty { return nil }
    let cw: CGFloat = wideScreen ? 108 : 84, d: CGFloat = wideScreen ? 88 : 70
    let line = UIStackView(); line.axis = .horizontal; line.spacing = 10; line.alignment = .top
    line.translatesAutoresizingMaskIntoConstraints = false
    for n in names {
        let h = hue(n)
        let circle = UILabel()
        let words = n.split(separator: " ").prefix(2).compactMap { $0.first.map { String($0) } }
        circle.text = words.joined().uppercased(); circle.font = Theme.font(wideScreen ? 28 : 22, .heavy); circle.textAlignment = .center
        circle.textColor = UIColor(hue: h, saturation: 0.29, brightness: 0.93, alpha: 1)
        circle.backgroundColor = UIColor(hue: h, saturation: 0.44, brightness: 0.28, alpha: 1)
        circle.layer.cornerRadius = d / 2; circle.clipsToBounds = true; circle.layer.borderWidth = 1; circle.layer.borderColor = Theme.line.cgColor
        let photo = UIImageView(); photo.contentMode = .scaleAspectFill; photo.clipsToBounds = true
        photo.translatesAutoresizingMaskIntoConstraints = false; circle.addSubview(photo)
        NSLayoutConstraint.activate([photo.topAnchor.constraint(equalTo: circle.topAnchor), photo.bottomAnchor.constraint(equalTo: circle.bottomAnchor),
                                     photo.leadingAnchor.constraint(equalTo: circle.leadingAnchor), photo.trailingAnchor.constraint(equalTo: circle.trailingAnchor)])
        Img.shared.load(Img.personKey(n), into: photo, placeholder: nil)
        let nm = UILabel(); nm.text = n; nm.font = Theme.font(12, .bold); nm.textColor = Theme.tx; nm.numberOfLines = 2; nm.textAlignment = .center
        let cell = UIStackView(arrangedSubviews: [circle, nm]); cell.axis = .vertical; cell.alignment = .center; cell.spacing = 8
        NSLayoutConstraint.activate([
            circle.widthAnchor.constraint(equalToConstant: d), circle.heightAnchor.constraint(equalToConstant: d),
            nm.widthAnchor.constraint(equalToConstant: cw), cell.widthAnchor.constraint(equalToConstant: cw)
        ])
        line.addArrangedSubview(cell)
    }
    let sc = UIScrollView(); sc.showsHorizontalScrollIndicator = false
    sc.addSubview(line)
    NSLayoutConstraint.activate([
        line.topAnchor.constraint(equalTo: sc.contentLayoutGuide.topAnchor), line.bottomAnchor.constraint(equalTo: sc.contentLayoutGuide.bottomAnchor),
        line.leadingAnchor.constraint(equalTo: sc.contentLayoutGuide.leadingAnchor, constant: 18), line.trailingAnchor.constraint(equalTo: sc.contentLayoutGuide.trailingAnchor, constant: -18),
        line.heightAnchor.constraint(equalTo: sc.frameLayoutGuide.heightAnchor)
    ])
    return sc
}

/// a horizontal row of posters (in a page made of stacks)
final class PosterRow: UIView, UICollectionViewDataSource, UICollectionViewDelegate {
    private let cv: UICollectionView
    private let list: [Item]
    var onPick: ((Item) -> Void)?
    init(_ list: [Item], cw: CGFloat) {
        self.list = list
        let l = UICollectionViewFlowLayout()
        l.scrollDirection = .horizontal; l.itemSize = CGSize(width: cw, height: cw * 1.5 + 54)
        l.minimumLineSpacing = 10; l.sectionInset = UIEdgeInsets(top: 0, left: 18, bottom: 0, right: 18)
        cv = UICollectionView(frame: .zero, collectionViewLayout: l)
        super.init(frame: .zero)
        cv.backgroundColor = .clear; cv.showsHorizontalScrollIndicator = false
        cv.register(PosterCell.self, forCellWithReuseIdentifier: PosterCell.id)
        cv.dataSource = self; cv.delegate = self
        cv.translatesAutoresizingMaskIntoConstraints = false; addSubview(cv)
        NSLayoutConstraint.activate([
            cv.topAnchor.constraint(equalTo: topAnchor), cv.bottomAnchor.constraint(equalTo: bottomAnchor),
            cv.leadingAnchor.constraint(equalTo: leadingAnchor), cv.trailingAnchor.constraint(equalTo: trailingAnchor),
            heightAnchor.constraint(equalToConstant: cw * 1.5 + 58)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    func collectionView(_ c: UICollectionView, numberOfItemsInSection s: Int) -> Int { list.count }
    func collectionView(_ c: UICollectionView, cellForItemAt ip: IndexPath) -> UICollectionViewCell {
        let cell = c.dequeueReusableCell(withReuseIdentifier: PosterCell.id, for: ip) as! PosterCell
        cell.set(list[ip.item]); return cell
    }
    func collectionView(_ c: UICollectionView, didSelectItemAt ip: IndexPath) { onPick?(list[ip.item]) }
}

/// «more like this»: the newest of the same section (asked once the page itself has come); nothing when fewer than three
private func similar(type: String, it: Item, from vc: UIViewController, _ done: @escaping (UIView) -> Void) {
    if it.c.isEmpty { return }
    Api.call("/api/items?type=\(type)&cat=\(Api.q(it.c))&lim=40&sort=new") { [weak vc] st, j in
        guard st == 200, vc != nil else { return }
        let l = Array(items(j, type).filter { $0.id != it.id }.prefix(24))
        if l.count < 3 { return }
        let row = PosterRow(l, cw: wideScreen ? 140 : 110)
        row.onPick = { [weak vc] x in if let v = vc { openItem(x, from: v) } }
        done(row)
    }
}

/// the trailer: the title's own picture with a play sign; opens the provider's YouTube key
private func trailerCard(_ key: String, art: String, name: String) -> UIView {
    let wrap = UIView()
    let card = TapCard()
    card.backgroundColor = Theme.s1; card.layer.cornerRadius = 14; card.clipsToBounds = true
    card.layer.borderWidth = 1; card.layer.borderColor = Theme.line.cgColor
    card.isAccessibilityElement = true; card.accessibilityLabel = L.t("trailer") + " · " + name; card.accessibilityTraits = .button
    card.accessibilityIdentifier = "dx.trailer"
    let img = UIImageView(); img.contentMode = .scaleAspectFill; img.clipsToBounds = true; img.alpha = 0.7
    if !art.isEmpty { Img.shared.load(art, into: img) }
    let play = UIImageView(image: UIImage(systemName: "play.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 54, weight: .regular)))
    play.tintColor = .white
    let lb = PadLabel(); lb.text = L.t("trailer"); lb.font = Theme.font(13, .bold); lb.textColor = .white
    lb.backgroundColor = UIColor(white: 0, alpha: 0.6); lb.layer.cornerRadius = 8; lb.clipsToBounds = true
    lb.pad = UIEdgeInsets(top: 4, left: 10, bottom: 4, right: 10)
    [img, play, lb].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; card.addSubview($0) }
    card.translatesAutoresizingMaskIntoConstraints = false; wrap.addSubview(card)
    let full = card.widthAnchor.constraint(equalTo: wrap.widthAnchor, constant: -36); full.priority = .defaultHigh
    NSLayoutConstraint.activate([
        card.topAnchor.constraint(equalTo: wrap.topAnchor), card.bottomAnchor.constraint(equalTo: wrap.bottomAnchor),
        card.leadingAnchor.constraint(equalTo: wrap.leadingAnchor, constant: 18), card.widthAnchor.constraint(lessThanOrEqualToConstant: 560), full,
        card.heightAnchor.constraint(equalTo: card.widthAnchor, multiplier: 9.0 / 16.0),
        img.topAnchor.constraint(equalTo: card.topAnchor), img.bottomAnchor.constraint(equalTo: card.bottomAnchor),
        img.leadingAnchor.constraint(equalTo: card.leadingAnchor), img.trailingAnchor.constraint(equalTo: card.trailingAnchor),
        play.centerXAnchor.constraint(equalTo: card.centerXAnchor), play.centerYAnchor.constraint(equalTo: card.centerYAnchor),
        lb.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 12), lb.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -12)
    ])
    card.addAction(UIAction { _ in
        guard let u = URL(string: "https://www.youtube.com/watch?v=" + (key.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? key)) else { return }
        UIApplication.shared.open(u)
    }, for: .touchUpInside)
    return wrap
}

/// a square button with a sign only (download, from the start); its name is read out
private func iconBtn(_ sym: String?, text: String? = nil, label: String, _ f: @escaping () -> Void) -> UIButton {
    let b = pill(text ?? "", icon: sym, filled: false)
    if text == nil { b.setTitle(nil, for: .normal) }
    b.accessibilityLabel = label
    b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
    b.addAction(UIAction { _ in f() }, for: .touchUpInside)
    return b
}
/// «my list» (the favourites): a plus to add, a tick once it is there
private func favBtn(_ it: Item, _ redraw: @escaping () -> Void) -> UIButton {
    let fav = Store.isFav(it)
    let b = pill(L.t(fav ? "in_list" : "ip_mylist"), icon: fav ? "checkmark" : "plus", filled: false)
    b.titleLabel?.font = Theme.font(14, .bold)
    if fav { b.tintColor = Theme.acc }
    b.accessibilityIdentifier = "dx.fav"
    b.addAction(UIAction { _ in Toast.show(L.t(Store.toggleFav(it) ? "fav_added" : "fav_removed")); redraw() }, for: .touchUpInside)
    return b
}

/// the page under a scroll: the head, then the tabs (shared by films and series)
private func pageScroll(in vc: UIViewController, _ col: UIStackView) -> UIScrollView {
    let scroll = UIScrollView()
    scroll.contentInsetAdjustmentBehavior = .never; scroll.alwaysBounceVertical = true
    scroll.translatesAutoresizingMaskIntoConstraints = false; vc.view.addSubview(scroll)
    col.axis = .vertical; col.translatesAutoresizingMaskIntoConstraints = false; scroll.addSubview(col)
    NSLayoutConstraint.activate([
        scroll.topAnchor.constraint(equalTo: vc.view.topAnchor), scroll.bottomAnchor.constraint(equalTo: vc.view.bottomAnchor),
        scroll.leadingAnchor.constraint(equalTo: vc.view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: vc.view.trailingAnchor),
        col.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor), col.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
        col.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor), col.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor)
    ])
    return scroll
}

/// a picture (and its words) that takes the tap as one button
final class TapCard: UIControl {
    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.7 : 1 } }
    override func addSubview(_ view: UIView) { view.isUserInteractionEnabled = false; super.addSubview(view) }
}

/* ═══════════ a film ═══════════ */
final class MovieVC: UIViewController {
    private var it: Item
    private var head: DetailHead!
    private let tabs = DxTabs()
    private let order = ["det", "vid", "cast", "sim"]
    init(_ it: Item) { self.it = it; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.largeTitleDisplayMode = .never
        head = DetailHead(it)
        let foot = UIView(); foot.heightAnchor.constraint(equalToConstant: 40).isActive = true
        let col = UIStackView(arrangedSubviews: [head, tabs, foot])
        _ = pageScroll(in: self, col)
        drawButtons()
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: Dl.changed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: .shoofPlayed, object: nil)
        Api.call("/api/vod?id=" + Api.q(it.id)) { [weak self] st, j in
            guard let s = self, st == 200 else { return }
            if let x = j["x"] as? String, !x.isEmpty { s.it.x = x }
            let r = (j["r"] as? NSNumber)?.doubleValue ?? s.it.r
            let y = Eps.str(j["year"]), year = y.isEmpty ? s.it.y : y
            let dur = hoursMins(Eps.str(j["dur"]))
            let g = genreList(j["genre"] as? String ?? "")
            let story = j["plot"] as? String ?? ""
            let name = (j["n"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? s.it.n
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "",
                        meta: metaLine(r: r, parts: [year, dur, g.prefix(3).joined(separator: " • ")]), pills: [], story: story,
                        tags: provTags(name + " " + s.it.n))
            // the tabs: only those with something in them
            let facts: [(String, String)] = [(L.t("director"), j["director"] as? String ?? ""), (L.t("genre"), g.joined(separator: "، ")),
                                             (L.t("year"), year), (L.t("duration"), dur), (L.t("rating"), r > 0 ? String(format: "%.1f / 10", r) : "")]
            if let v = factsView(story, facts) { s.tabs.put("det", L.t("details"), v, order: s.order) }
            ArStory.find(series: false, name: name, year: String(year.prefix(4)), now: story) { [weak s] ar in
                guard let s = s else { return }
                s.head.setStory(ar)
                if let v = factsView(ar, facts) { s.tabs.put("det", L.t("details"), v, order: s.order) }
            }
            let trailer = j["trailer"] as? String ?? ""
            if !trailer.isEmpty {
                let art = (j["back"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? (j["poster"] as? String ?? s.it.i)
                s.tabs.put("vid", L.t("ap_videos"), trailerCard(trailer, art: art, name: s.it.n), order: s.order)
            }
            if let c = castLine(j["cast"] as? String ?? "") { s.tabs.put("cast", L.t("cast"), c, order: s.order) }
            s.drawButtons()
            similar(type: "vod", it: s.it, from: s) { [weak s] row in s?.tabs.put("sim", L.t("ip_more_this"), row, order: s?.order ?? []) }
            if SelfTest.on { NSLog("shoof: TEST movie %@ plot=%d", s.it.n, story.count) }
        }
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); navigationController?.navigationBar.alpha = 1; drawButtons() }

    @objc private func drawButtons() {
        guard head != nil else { return }
        let p = Store.progress("vod:" + it.id)
        let res = resumable(p)
        let t0 = p?.t ?? 0, d0 = p?.d ?? 0
        let main = pill(res ? L.t("resume") + " · " + mmss(t0) : L.t("ap_watch"), icon: "play.fill", filled: true)
        main.titleLabel?.adjustsFontSizeToFitWidth = true
        main.titleLabel?.font = Theme.font(17, .heavy)
        main.accessibilityIdentifier = "dx.play"
        main.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.movie(s.it, from: res ? t0 : 0) }, for: .touchUpInside)
        var rest: [(v: UIView, icon: Bool)] = []
        if res {
            let b = iconBtn("arrow.counterclockwise", label: L.t("from_start")) { [weak self] in guard let s = self else { return }; Play.movie(s.it, from: 0) }
            rest.append((v: b, icon: true))
        }
        rest.append((v: dlBtn(), icon: false))
        rest.append((v: favBtn(it) { [weak self] in self?.drawButtons() }, icon: false))
        head.buttons(main, rest)
        head.progress(res && d0 > 0 ? t0 / d0 : nil)
    }
    /// «download» on a film page: the state of the kept copy; opens «my downloads» once it's there
    private func dlBtn() -> UIButton {
        let de = Dl.shared.entry("vod:" + it.id), dst = de?["st"] as? String ?? ""
        var sym: String? = "arrow.down.to.line", text = L.t("dl_btn")
        switch dst {
        case "done": sym = "checkmark.circle.fill"; text = L.t("dl_have")
        case "run":
            let size = (de?["size"] as? NSNumber)?.int64Value ?? 0, got = (de?["got"] as? NSNumber)?.int64Value ?? 0
            sym = nil; text = size > 0 ? "\(got * 100 / size)%" : "…"
        case "q": sym = "ellipsis.circle"; text = L.t("dl_q")
        default: break
        }
        let label = dst == "done" ? L.t("dl_have") : dst == "run" ? L.t("dl_wait") : dst == "q" ? L.t("dl_q") : L.t("dl_btn")
        let b = iconBtn(sym, text: text, label: label) { [weak self] in
            guard let s = self else { return }
            if de == nil || dst == "err" { Dl.shared.film(s.it); Toast.show(L.t("off_start")) } else { s.navigationController?.pushViewController(DlVC(), animated: true) }
        }
        b.titleLabel?.font = Theme.font(14, .bold)
        b.accessibilityIdentifier = "dx.dl"
        if dst == "done" { b.tintColor = Theme.acc }
        return b
    }
}

/* ═══════════ a series: seasons and episodes ═══════════ */
final class SeriesVC: UIViewController {
    private var sh: Item
    private var data: [String: Any] = [:]
    private var seasons: [(n: String, eps: [[String: Any]])] = []
    private var flat: [[String: Any]] = []
    private var sel = 0
    private var head: DetailHead!
    private let tabs = DxTabs()
    private let order = ["eps", "info", "cast", "sim"]
    private let epsTab = UIStackView()
    private let state = StateView()
    private var dlSig = "", redrawQueued = false
    init(_ it: Item) { sh = it; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.largeTitleDisplayMode = .never
        head = DetailHead(sh)
        epsTab.axis = .vertical; epsTab.spacing = 14
        epsTab.isLayoutMarginsRelativeArrangement = true; epsTab.layoutMargins = UIEdgeInsets(top: 0, left: 18, bottom: 0, right: 12)
        state.heightAnchor.constraint(equalToConstant: 200).isActive = true
        state.onRetry = { [weak self] in self?.load() }
        let foot = UIView(); foot.heightAnchor.constraint(equalToConstant: 40).isActive = true
        let col = UIStackView(arrangedSubviews: [head, state, tabs, foot])
        _ = pageScroll(in: self, col)
        draw()
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: .shoofPlayed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(dlTick), name: Dl.changed, object: nil)
        load()
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); navigationController?.navigationBar.alpha = 1; if head != nil { refresh() } }

    private func load() {
        state.isHidden = false; state.loading()
        Api.call("/api/series?id=" + Api.q(sh.id)) { [weak self] st, j in
            guard let s = self else { return }
            if st != 200 { s.state.failed(Accounts.errorText(j)); return }
            s.state.hide()
            s.data = j
            s.seasons = ((j["seasons"] as? [[String: Any]]) ?? []).map { se -> (n: String, eps: [[String: Any]]) in
                let n = Eps.str(se["n"])
                let eps = ((se["eps"] as? [[String: Any]]) ?? []).map { e -> [String: Any] in var o = e; o["se"] = Int(n) ?? 0; return o }
                return (n: n, eps: eps.sorted { Eps.num($0["e"]) < Eps.num($1["e"]) })
            }.filter { !$0.eps.isEmpty }
            s.flat = s.seasons.flatMap { $0.eps }
            let r = (j["r"] as? NSNumber)?.doubleValue ?? s.sh.r
            let real = s.seasons.filter { $0.n != "0" }
            let y = Eps.str(j["year"]), year = y.isEmpty ? s.sh.y : y
            let nEps = real.reduce(0) { $0 + $1.eps.count }
            let nSe = real.isEmpty ? s.seasons.count : real.count
            let kick = [L.t("ip_series"), s.seasons.isEmpty ? "" : L.t("dx_seasons", ["n": "\(nSe)"]), nEps > 0 ? L.t("dl_n_eps", ["n": "\(nEps)"]) : ""]
            let g = genreList(j["genre"] as? String ?? "")
            let story = j["plot"] as? String ?? ""
            let name = (j["n"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? s.sh.n
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "", kicker: kick.filter { !$0.isEmpty }.joined(separator: "  •  "),
                        meta: metaLine(r: r, parts: [year]), pills: g, story: story, tags: provTags(name + " " + s.sh.n))
            // open on the season of the episode to continue
            if let k = s.resumeIndex() {
                let id = Eps.str(s.flat[k]["id"])
                if let sk = s.seasons.firstIndex(where: { se in se.eps.contains { Eps.str($0["id"]) == id } }) { s.sel = sk }
            }
            s.dlSig = s.sig()
            s.draw(); s.drawEps()
            if !s.flat.isEmpty { s.tabs.put("eps", L.t("dx_eps"), s.epsTab, order: s.order) }
            let facts: [(String, String)] = [(L.t("genre"), g.joined(separator: "، ")), (L.t("year"), year),
                                             (L.t("rating"), r > 0 ? String(format: "%.1f / 10", r) : ""),
                                             (L.t("season"), s.seasons.isEmpty ? "" : "\(nSe)"), (L.t("episodes"), nEps > 0 ? "\(nEps)" : "")]
            if let v = factsView(story, facts) { s.tabs.put("info", L.t("ap_info"), v, order: s.order) }
            ArStory.find(series: true, name: name, year: String(year.prefix(4)), now: story) { [weak s] ar in
                guard let s = s else { return }
                s.head.setStory(ar)
                if let v = factsView(ar, facts) { s.tabs.put("info", L.t("ap_info"), v, order: s.order) }
            }
            if let c = castLine(j["cast"] as? String ?? "") { s.tabs.put("cast", L.t("cast"), c, order: s.order) }
            if s.flat.isEmpty { s.state.empty() }
            NewEps.saw(s.sh.id, j)                           // its new episodes have been seen now
            if Sdl.on(s.sh.id) { Sdl.run(s.sh.id, j) }
            similar(type: "series", it: s.sh, from: s) { [weak s] row in s?.tabs.put("sim", L.t("ip_similar"), row, order: s?.order ?? []) }
            if SelfTest.on { NSLog("shoof: TEST series %@ seasons=%d eps=%d", s.sh.n, s.seasons.count, s.flat.count) }
        }
    }
    @objc private func refresh() { draw(); if !flat.isEmpty { drawEps() } }
    /// downloads move often (every second while one runs): the page redraws only when one starts, ends or stops
    private func sig() -> String {
        Dl.shared.list.map { ($0["key"] as? String ?? "") + ($0["st"] as? String ?? "") }.joined(separator: "|") + "#" + (Sdl.on(sh.id) ? "1" : "0")
    }
    @objc private func dlTick() {
        guard !flat.isEmpty else { return }
        let now = sig()
        if now == dlSig { return }
        dlSig = now
        if redrawQueued { return }
        redrawQueued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            guard let s = self else { return }
            s.redrawQueued = false; s.draw(); s.drawEps()
        }
    }

    /// the episode to continue: the last one played, or the one after it when it was finished
    private func resumeIndex() -> Int? {
        guard let e = Store.list("cont").first(where: { ($0["show"] as? String) == sh.id }) else { return nil }
        let id = Eps.str(e["id"])
        guard let k = flat.firstIndex(where: { Eps.str($0["id"]) == id }) else { return nil }
        if (e["done"] as? Bool) == true { return k + 1 < flat.count ? k + 1 : nil }
        return k
    }
    private func startAt(_ e: [String: Any]) -> Double {
        let m = Store.epMark("ep:" + Eps.str(e["id"]))
        return resumable(m) ? (m?.t ?? 0) : 0
    }
    private func play(_ id: String, from: Double) {
        guard let k = flat.firstIndex(where: { Eps.str($0["id"]) == id }) else { return }
        Play.episodes(show: sh, eps: flat, index: k, from: from)
    }
    private func draw() {
        guard head != nil else { return }
        var main: UIButton? = nil
        if !flat.isEmpty {
            let ri = resumeIndex()
            let k = ri ?? 0
            let e = flat[k]
            let label = ri == nil ? L.t("ap_watch") : L.t("resume") + " · " + L.t("dx_se_ep", ["s": "\(Eps.num(e["se"]))", "e": "\(Eps.num(e["e"]))"])
            let from = startAt(e)
            let b = pill(label, icon: "play.fill", filled: true)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.titleLabel?.font = Theme.font(17, .heavy)
            b.accessibilityIdentifier = "dx.play"
            b.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.episodes(show: s.sh, eps: s.flat, index: k, from: from) }, for: .touchUpInside)
            main = b
        }
        var rest: [(v: UIView, icon: Bool)] = []
        if !flat.isEmpty {
            let d = iconBtn("arrow.down.to.line", text: L.t("dl_show"), label: L.t("dl_show")) { [weak self] in
                guard let s = self else { return }
                DlChooserVC.show(from: s, s.sh, s.data, seasonN: s.sel < s.seasons.count ? s.seasons[s.sel].n : "")
            }
            d.titleLabel?.font = Theme.font(14, .bold)
            d.accessibilityIdentifier = "dx.dl"
            if Sdl.on(sh.id) { d.tintColor = Theme.acc }
            rest.append((v: d, icon: false))
        }
        rest.append((v: favBtn(sh) { [weak self] in self?.draw() }, icon: false))
        let share = iconBtn("square.and.arrow.up", label: L.t("ap_share")) { [weak self] in self?.shareShow() }
        share.accessibilityIdentifier = "dx.share"
        rest.append((v: share, icon: true))
        head.buttons(main, rest)
    }
    /// shares the show's name (and year) as plain words: no link to any site
    private func shareShow() {
        let y = Eps.str(data["year"]).isEmpty ? sh.y : Eps.str(data["year"])
        let text = sh.n + (y.isEmpty || sh.n.contains(y) ? "" : " (" + y + ")")
        let a = UIActivityViewController(activityItems: [text], applicationActivities: nil)
        if let pop = a.popoverPresentationController { pop.sourceView = view; pop.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1) }
        present(a, animated: true)
    }
    private func seasonTitle(_ se: (n: String, eps: [[String: Any]])) -> String {
        se.n == "0" ? L.t("specials") + " · " + L.t("dl_n_eps", ["n": "\(se.eps.count)"]) : L.t("ip_se_eps", ["s": se.n, "n": "\(se.eps.count)"])
    }
    /// «Season 2 · 10 episodes ▾»: a list of the seasons when there are several
    private func seasonPicker() -> UIView {
        let b = UIButton(type: .system)
        b.setTitle("  " + seasonTitle(seasons[sel]) + (seasons.count > 1 ? "   ▾" : "") + "  ", for: .normal)
        b.titleLabel?.font = Theme.font(15, .bold); b.tintColor = Theme.tx; b.setTitleColor(Theme.tx, for: .normal)
        b.backgroundColor = Theme.acc.withAlphaComponent(0.14); b.layer.cornerRadius = 12
        b.layer.borderWidth = 1; b.layer.borderColor = Theme.acc.withAlphaComponent(0.6).cgColor
        b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        b.accessibilityIdentifier = "dx.season"
        if seasons.count > 1 {
            let acts: [UIMenuElement] = seasons.enumerated().map { e -> UIMenuElement in
                let k = e.offset
                return UIAction(title: seasonTitle(e.element), state: k == sel ? .on : .off) { [weak self] _ in self?.sel = k; self?.drawEps() }
            }
            b.menu = UIMenu(title: "", children: acts)
            b.showsMenuAsPrimaryAction = true
        } else { b.isUserInteractionEnabled = false }
        let sp = UIView(); sp.setContentHuggingPriority(UILayoutPriority(1), for: .horizontal)
        let row = UIStackView(arrangedSubviews: [b, sp]); row.axis = .horizontal
        return row
    }
    private func drawEps() {
        epsTab.arrangedSubviews.forEach { $0.removeFromSuperview() }
        guard sel >= 0, sel < seasons.count else { return }
        epsTab.addArrangedSubview(seasonPicker())
        let nextId = resumeIndex().map { Eps.str(flat[$0]["id"]) } ?? ""
        for (i, e) in seasons[sel].eps.enumerated() {
            if i > 0 { let l = UIView(); l.backgroundColor = Theme.line; l.heightAnchor.constraint(equalToConstant: 1).isActive = true; epsTab.addArrangedSubview(l) }
            epsTab.addArrangedSubview(row(e, nextId))
        }
    }
    /// one episode: its picture (play sign, length, watched mark, progress), «Episode N: name», its story; download and «…» beside it
    private func row(_ e: [String: Any], _ nextId: String) -> UIView {
        let id = Eps.str(e["id"]), n = Eps.num(e["e"])
        let m = Store.epMark("ep:" + id)
        let p: Double = m.map { $0.d > 0 ? $0.t / $0.d : 0 } ?? 0
        let done = p > 0.92, next = id == nextId
        let from = startAt(e)
        let tw: CGFloat = wideScreen ? 230 : 132
        // the picture and the words take the tap as one button
        let tap = TapCard()
        tap.isAccessibilityElement = true; tap.accessibilityLabel = L.t("episode") + " \(n)"; tap.accessibilityTraits = .button
        tap.accessibilityIdentifier = "ep.\(id)"
        let th = UIView(); th.backgroundColor = Theme.s1; th.layer.cornerRadius = 10; th.clipsToBounds = true
        th.layer.borderWidth = next ? 1.5 : 1
        th.layer.borderColor = (next ? Theme.acc.withAlphaComponent(0.7) : Theme.line).cgColor
        let img = UIImageView(); img.contentMode = .scaleAspectFill; img.clipsToBounds = true
        img.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(img)
        let art = Eps.str(e["i"])
        if !art.isEmpty { Img.shared.load(art, into: img); if done { img.alpha = 0.55 } }
        else {
            Img.shared.load(sh.i, into: img); img.alpha = 0.3
            let num = UILabel(); num.text = "\(n)"; num.font = Theme.font(wideScreen ? 38 : 28, .heavy); num.textColor = UIColor(white: 1, alpha: 0.45)
            num.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(num)
            NSLayoutConstraint.activate([num.leadingAnchor.constraint(equalTo: th.leadingAnchor, constant: 10), num.topAnchor.constraint(equalTo: th.topAnchor, constant: 4)])
        }
        let ps = UIImageView(image: UIImage(systemName: "play.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: wideScreen ? 38 : 30, weight: .regular)))
        ps.tintColor = UIColor(white: 1, alpha: 0.92)
        ps.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(ps)
        NSLayoutConstraint.activate([
            img.topAnchor.constraint(equalTo: th.topAnchor), img.bottomAnchor.constraint(equalTo: th.bottomAnchor),
            img.leadingAnchor.constraint(equalTo: th.leadingAnchor), img.trailingAnchor.constraint(equalTo: th.trailingAnchor),
            ps.centerXAnchor.constraint(equalTo: th.centerXAnchor), ps.centerYAnchor.constraint(equalTo: th.centerYAnchor),
            th.widthAnchor.constraint(equalToConstant: tw), th.heightAnchor.constraint(equalToConstant: (tw * 9 / 16).rounded())
        ])
        let len = Eps.str(e["d"]), mn = Eps.mins(len)
        if mn > 0 {
            let b = PadLabel(); b.text = len.contains(":") ? len.replacingOccurrences(of: "^00:", with: "", options: .regularExpression) : L.t("mins", ["n": "\(mn)"])
            b.font = UIFont.monospacedDigitSystemFont(ofSize: 11, weight: .bold); b.textColor = .white
            b.backgroundColor = UIColor(white: 0, alpha: 0.72); b.layer.cornerRadius = 6; b.clipsToBounds = true
            b.pad = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
            b.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(b)
            NSLayoutConstraint.activate([b.trailingAnchor.constraint(equalTo: th.trailingAnchor, constant: -6), b.bottomAnchor.constraint(equalTo: th.bottomAnchor, constant: -7)])
        }
        if done {
            let ck = UIImageView(image: symbol("checkmark", 11)); ck.tintColor = Theme.onAcc; ck.backgroundColor = Theme.acc
            ck.contentMode = .center; ck.layer.cornerRadius = 11; ck.clipsToBounds = true
            ck.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(ck)
            NSLayoutConstraint.activate([
                ck.trailingAnchor.constraint(equalTo: th.trailingAnchor, constant: -6), ck.topAnchor.constraint(equalTo: th.topAnchor, constant: 6),
                ck.widthAnchor.constraint(equalToConstant: 22), ck.heightAnchor.constraint(equalToConstant: 22)
            ])
        }
        if p > 0.02 && !done {
            let pv = UIProgressView(progressViewStyle: .bar); pv.progress = Float(min(1, max(0, p)))
            pv.progressTintColor = Theme.acc; pv.trackTintColor = UIColor(white: 1, alpha: 0.25)
            pv.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(pv)
            NSLayoutConstraint.activate([
                pv.leadingAnchor.constraint(equalTo: th.leadingAnchor), pv.trailingAnchor.constraint(equalTo: th.trailingAnchor),
                pv.bottomAnchor.constraint(equalTo: th.bottomAnchor), pv.heightAnchor.constraint(equalToConstant: 3)
            ])
        }
        // the words: «Episode N: name», then its story, then where the viewer is
        let tc = UIStackView(); tc.axis = .vertical; tc.spacing = 4; tc.alignment = .fill
        let nm = Eps.name(Eps.str(e["t"]), sh.n)
        let tl = UILabel(); tl.numberOfLines = 2; tl.font = Theme.font(wideScreen ? 16 : 14, .bold); tl.textColor = Theme.tx
        tl.text = nm.isEmpty ? L.t("episode") + " \(n)" : L.t("ip_ep_t", ["n": "\(n)", "t": nm])
        tc.addArrangedSubview(tl)
        let story = Eps.str(e["plot"])
        if !story.isEmpty {
            let sl = UILabel(); sl.text = story; sl.font = Theme.font(wideScreen ? 14 : 12); sl.textColor = Theme.tx2; sl.numberOfLines = wideScreen ? 3 : 2
            tc.addArrangedSubview(sl)
        }
        let sub = done ? "✓ " + L.t("watched") : next ? L.t("resume") + (p > 0.02 ? " · \(Int((p * 100).rounded()))%" : "") : ""
        if !sub.isEmpty {
            let sl = UILabel(); sl.text = sub; sl.font = Theme.font(12, .semibold); sl.textColor = Theme.acc; sl.numberOfLines = 1
            tc.addArrangedSubview(sl)
        }
        let inner = UIStackView(arrangedSubviews: [th, tc]); inner.axis = .horizontal; inner.spacing = 12; inner.alignment = .top
        inner.translatesAutoresizingMaskIntoConstraints = false
        tap.addSubview(inner)
        NSLayoutConstraint.activate([
            inner.topAnchor.constraint(equalTo: tap.topAnchor), inner.bottomAnchor.constraint(equalTo: tap.bottomAnchor),
            inner.leadingAnchor.constraint(equalTo: tap.leadingAnchor), inner.trailingAnchor.constraint(equalTo: tap.trailingAnchor)
        ])
        tap.addAction(UIAction { [weak self] _ in self?.play(id, from: from) }, for: .touchUpInside)
        tap.setContentHuggingPriority(.defaultLow, for: .horizontal)
        tap.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let line = UIStackView(arrangedSubviews: [tap]); line.axis = .horizontal; line.alignment = .center; line.spacing = 0
        // its own download button (not on the picture), and «…»
        let canDl = Eps.str(e["x"]).lowercased() != "m3u8"
        let dk = "ep:" + id
        let de = Dl.shared.entry(dk), dst = de?["st"] as? String ?? ""
        let dlAct: () -> Void = { [weak self] in
            guard let s = self else { return }
            if de == nil || dst == "err" { Dl.shared.episode(s.sh, e); Toast.show(L.t("off_start")) }
            else if let d = Dl.shared.done(dk) { Play.local(d) }
            else { s.navigationController?.pushViewController(DlVC(), animated: true) }
        }
        if canDl {
            let b = UIButton(type: .system)
            b.tintColor = Theme.tx2
            switch dst {
            case "done": b.setImage(symbol("checkmark.circle.fill", 18), for: .normal); b.tintColor = Theme.acc
            case "", "err": b.setImage(symbol("arrow.down.to.line", 17), for: .normal)
            case "run":
                let size = (de?["size"] as? NSNumber)?.int64Value ?? 0, got = (de?["got"] as? NSNumber)?.int64Value ?? 0
                b.setTitle(size > 0 ? "\(got * 100 / size)%" : "…", for: .normal); b.titleLabel?.font = Theme.font(12, .bold)
            default: b.setImage(symbol("ellipsis.circle", 18), for: .normal)
            }
            b.accessibilityLabel = L.t("dl_btn"); b.accessibilityIdentifier = "dl.\(id)"
            b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
            b.setContentHuggingPriority(.required, for: .horizontal)
            b.setContentCompressionResistancePriority(.required, for: .horizontal)
            b.addAction(UIAction { _ in dlAct() }, for: .touchUpInside)
            line.addArrangedSubview(b)
        }
        var acts: [UIMenuElement] = [UIAction(title: from > 0 ? L.t("resume") + " · " + mmss(from) : L.t("play"), image: UIImage(systemName: "play.fill")) { [weak self] _ in self?.play(id, from: from) }]
        if from > 0 { acts.append(UIAction(title: L.t("from_start"), image: UIImage(systemName: "arrow.counterclockwise")) { [weak self] _ in self?.play(id, from: 0) }) }
        if canDl {
            let t = dst == "done" ? L.t("dl_have") : (de == nil || dst == "err") ? L.t("dl_btn") : L.t("off_t")
            acts.append(UIAction(title: t, image: UIImage(systemName: dst == "done" ? "checkmark.circle" : "arrow.down.to.line")) { _ in dlAct() })
        }
        let more = UIButton(type: .system)
        more.setImage(symbol("ellipsis", 17), for: .normal); more.tintColor = Theme.tx2
        more.accessibilityLabel = L.t("ap_more"); more.accessibilityIdentifier = "more.\(id)"
        more.contentEdgeInsets = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        more.menu = UIMenu(title: tl.text ?? "", children: acts)
        more.showsMenuAsPrimaryAction = true
        more.setContentHuggingPriority(.required, for: .horizontal)
        more.setContentCompressionResistancePriority(.required, for: .horizontal)
        line.addArrangedSubview(more)
        return line
    }
    func playFirst() { if !flat.isEmpty { Play.episodes(show: sh, eps: flat, index: 0, from: 0) } }
}

/// In Arabic: a story the provider wrote in another language gives way to an Arabic one, when our server finds one.
/// Only the title and the year go out, never the account.
enum ArStory {
    private static var mem: [String: String] = [:]
    /// false when the library's title is from another year: a different one with a similar name
    private static func sameYear(_ name: String, _ a: String, _ b: String) -> Bool {
        if !b.isEmpty && name.contains("(\(b))") { return true }
        guard let x = Int(a), let y = Int(b.prefix(4)) else { return true }
        return abs(x - y) <= 1
    }
    static func isArabic(_ s: String) -> Bool { s.unicodeScalars.contains { $0.value >= 0x0600 && $0.value <= 0x06FF } }
    static func find(series: Bool, name: String, year: String, now: String, _ done: @escaping (String) -> Void) {
        guard L.lang == "ar", !name.isEmpty, !isArabic(now), let root = SchemeHandler.libraryRoot("tm"),
              var c = URLComponents(url: root, resolvingAgainstBaseURL: false) else { return }
        c.queryItems = [URLQueryItem(name: "t", value: series ? "tv" : "movie"), URLQueryItem(name: "q", value: name),
                        URLQueryItem(name: "y", value: year), URLQueryItem(name: "lang", value: "ar")]
        c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let u = c.url else { return }
        let key = u.absoluteString
        if let m = mem[key] { if !m.isEmpty { done(m) }; return }
        var req = URLRequest(url: u); req.timeoutInterval = 25; req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { d, _, _ in
            guard let d = d, let j = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any], j["err"] == nil else { return }
            let p = (j["plot"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let ar = isArabic(p) && sameYear(name, year, Eps.str(j["year"])) ? p : ""
            DispatchQueue.main.async { mem[key] = ar; if !ar.isEmpty { done(ar) } }
        }.resume()
    }
}
