import UIKit

private func mmss(_ s: Double) -> String { let t = Int(s); return t >= 3600 ? String(format: "%d:%02d:%02d", t / 3600, t / 60 % 60, t % 60) : String(format: "%d:%02d", t / 60, t % 60) }
private func resumable(_ p: (t: Double, d: Double)?) -> Bool { guard let p = p else { return false }; return p.t > 30 && (p.d <= 0 || p.t < p.d - 90) }
private func rating(_ v: Double) -> String { v > 0 ? String(format: "★ %.1f", v) : "" }
private func hue(_ s: String) -> CGFloat { var h = 0; for u in s.unicodeScalars { h = (h * 31 + Int(u.value)) % 360 }; return CGFloat(h) / 360 }
/// a big screen (iPad): poster beside the name; a phone: poster above it
private var wideScreen: Bool { UIScreen.main.bounds.width > 700 }
private func symbol(_ n: String, _ size: CGFloat = 16) -> UIImage? { UIImage(systemName: n, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .bold)) }

/// the top of a film / series page: a tall picture, the poster with the name, facts, genres, the buttons, the story
final class DetailHead: UIView {
    private let big: Bool
    private let backH: CGFloat
    private let back = UIImageView()
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .dark))
    private let poster = UIImageView()
    private let title = UILabel(), facts = UILabel(), plot = UILabel(), who = UILabel()
    private let genres = UIStackView(), genreScroll = UIScrollView()
    private let row1 = UIStackView(), row2 = UIStackView()
    private let prog = UIProgressView(progressViewStyle: .bar)
    private let shade = CAGradientLayer(), side = CAGradientLayer()
    private var hasBack = false

    init(_ it: Item) {
        let sz = UIScreen.main.bounds.size
        big = sz.width > 700
        backH = big ? min(sz.height * 0.72, 560) : min(sz.width * 0.62, 420)
        super.init(frame: .zero)
        back.contentMode = .scaleAspectFill; back.clipsToBounds = true; back.alpha = 0.6
        shade.colors = [Theme.bg.withAlphaComponent(0.55).cgColor, Theme.bg.withAlphaComponent(0.35).cgColor, Theme.bg.withAlphaComponent(0.82).cgColor, Theme.bg.cgColor]
        shade.locations = [0, 0.35, 0.75, 1]
        side.colors = [Theme.bg.withAlphaComponent(0.9).cgColor, Theme.bg.withAlphaComponent(0.45).cgColor, UIColor.clear.cgColor]
        poster.contentMode = .scaleAspectFill; poster.clipsToBounds = true; poster.layer.cornerRadius = 12; poster.backgroundColor = Theme.s2
        poster.layer.borderWidth = 0.5; poster.layer.borderColor = UIColor(white: 1, alpha: 0.2).cgColor
        title.font = Theme.font(big ? 32 : 26, .heavy); title.textColor = Theme.tx; title.numberOfLines = 3; title.text = it.n
        title.layer.shadowColor = UIColor.black.cgColor; title.layer.shadowOpacity = 0.5; title.layer.shadowRadius = 12; title.layer.shadowOffset = CGSize(width: 0, height: 2)
        facts.font = Theme.font(14); facts.textColor = Theme.tx2; facts.numberOfLines = 2
        facts.text = [rating(it.r), it.y].filter { !$0.isEmpty }.joined(separator: "  ·  ")
        genres.axis = .horizontal; genres.spacing = 8; genres.alignment = .center
        genres.translatesAutoresizingMaskIntoConstraints = false
        genreScroll.showsHorizontalScrollIndicator = false; genreScroll.isHidden = true
        genreScroll.addSubview(genres)
        row1.axis = .horizontal; row1.spacing = 10; row1.alignment = .center
        row2.axis = .horizontal; row2.spacing = 10; row2.alignment = .center; row2.isHidden = true
        prog.progressTintColor = Theme.acc; prog.trackTintColor = UIColor(white: 1, alpha: 0.19); prog.isHidden = true
        plot.font = Theme.font(15); plot.textColor = Theme.tx2; plot.numberOfLines = big ? 4 : 5; plot.isHidden = true
        who.font = Theme.font(13); who.textColor = Theme.tx2; who.numberOfLines = 2; who.isHidden = true

        let txt = UIStackView(arrangedSubviews: [title, facts, genreScroll, row1, row2, prog, plot, who])
        txt.axis = .vertical; txt.spacing = 8; txt.alignment = .fill
        txt.setCustomSpacing(10, after: facts); txt.setCustomSpacing(16, after: genreScroll)
        txt.setCustomSpacing(10, after: row1); txt.setCustomSpacing(10, after: row2); txt.setCustomSpacing(14, after: prog)

        let content = UIStackView(arrangedSubviews: [poster, txt])
        if big { content.axis = .horizontal; content.spacing = 32; content.alignment = .top }
        else { content.axis = .vertical; content.spacing = 14; content.alignment = .leading }
        [back, blur, content].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; addSubview($0) }
        layer.insertSublayer(shade, above: blur.layer)
        if big { layer.insertSublayer(side, above: shade) }
        let pw: CGFloat = big ? 180 : 104
        var cs: [NSLayoutConstraint] = [
            back.topAnchor.constraint(equalTo: topAnchor), back.leadingAnchor.constraint(equalTo: leadingAnchor), back.trailingAnchor.constraint(equalTo: trailingAnchor),
            back.heightAnchor.constraint(equalToConstant: backH),
            blur.topAnchor.constraint(equalTo: back.topAnchor), blur.bottomAnchor.constraint(equalTo: back.bottomAnchor),
            blur.leadingAnchor.constraint(equalTo: back.leadingAnchor), blur.trailingAnchor.constraint(equalTo: back.trailingAnchor),
            content.topAnchor.constraint(equalTo: topAnchor, constant: (backH * (big ? 0.16 : 0.42)).rounded()),
            content.leadingAnchor.constraint(equalTo: leadingAnchor, constant: big ? 40 : 18),
            content.trailingAnchor.constraint(equalTo: trailingAnchor, constant: big ? -40 : -18),
            content.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            poster.widthAnchor.constraint(equalToConstant: pw), poster.heightAnchor.constraint(equalToConstant: pw * 1.5),
            genres.topAnchor.constraint(equalTo: genreScroll.contentLayoutGuide.topAnchor), genres.bottomAnchor.constraint(equalTo: genreScroll.contentLayoutGuide.bottomAnchor),
            genres.leadingAnchor.constraint(equalTo: genreScroll.contentLayoutGuide.leadingAnchor), genres.trailingAnchor.constraint(equalTo: genreScroll.contentLayoutGuide.trailingAnchor),
            genres.heightAnchor.constraint(equalTo: genreScroll.frameLayoutGuide.heightAnchor),
            genreScroll.heightAnchor.constraint(equalToConstant: 28),
            prog.heightAnchor.constraint(equalToConstant: 4)
        ]
        if !big { cs.append(txt.widthAnchor.constraint(equalTo: content.widthAnchor)) }
        NSLayoutConstraint.activate(cs)
        Img.shared.load(it.i, into: poster, placeholder: Ph.poster(it.n))
        blurred(it.i)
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
    /// no wide picture: the poster, blurred, stands in for it
    private func blurred(_ p: String) {
        guard !p.isEmpty, !hasBack else { return }
        blur.isHidden = false; back.alpha = 0.6
        Img.shared.load(p, into: back, placeholder: back.image)
    }
    func fill(poster p: String, back b: String, facts f: String, genre: String, story: String, whoL: String = "", whoV: String = "") {
        if !p.isEmpty { Img.shared.load(p, into: poster, placeholder: poster.image) }
        if !b.isEmpty { hasBack = true; blur.isHidden = true; back.alpha = 0.78; Img.shared.load(b, into: back, placeholder: back.image) }
        else { blurred(p) }
        if !f.isEmpty { facts.text = f }
        genres.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let g = genre.components(separatedBy: CharacterSet(charactersIn: ",،/|")).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(4)
        for x in g {
            let c = PadLabel(); c.text = x; c.font = Theme.font(12, .bold); c.textColor = Theme.tx
            c.backgroundColor = UIColor(white: 1, alpha: 0.12); c.layer.cornerRadius = 12; c.clipsToBounds = true
            c.layer.borderWidth = 1; c.layer.borderColor = UIColor(white: 1, alpha: 0.14).cgColor
            c.pad = UIEdgeInsets(top: 5, left: 11, bottom: 5, right: 11)
            genres.addArrangedSubview(c)
        }
        genreScroll.isHidden = g.isEmpty
        plot.text = story; plot.isHidden = story.isEmpty
        if !whoV.isEmpty {
            let a = NSMutableAttributedString(string: whoL + "  ", attributes: [.font: Theme.font(13, .semibold), .foregroundColor: Theme.tx3])
            a.append(NSAttributedString(string: whoV, attributes: [.font: Theme.font(13), .foregroundColor: Theme.tx2]))
            who.attributedText = a; who.isHidden = false
        }
    }
    /// the big play button, then the rest (text pills, and square icon buttons); a phone gives the play button its own line
    func buttons(_ main: UIButton?, _ rest: [(v: UIView, icon: Bool)]) {
        row1.arrangedSubviews.forEach { $0.removeFromSuperview() }
        row2.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let h: CGFloat = big ? 50 : 46
        if let m = main {
            m.heightAnchor.constraint(equalToConstant: h).isActive = true
            if big { m.widthAnchor.constraint(greaterThanOrEqualToConstant: 190).isActive = true }
            row1.addArrangedSubview(m)
        }
        let other = big ? row1 : row2
        var texts: [UIView] = []
        for r in rest {
            let v = r.v
            v.heightAnchor.constraint(equalToConstant: h).isActive = true
            if let b = v as? UIButton { b.titleLabel?.numberOfLines = 1; b.titleLabel?.lineBreakMode = .byTruncatingTail }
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

/// a section under the top: an orange mark, a heading, then its content
private func dxSection(_ t: String) -> UIStackView {
    let s = UIStackView(); s.axis = .vertical; s.spacing = 0
    s.isLayoutMarginsRelativeArrangement = true; s.layoutMargins = UIEdgeInsets(top: 26, left: 0, bottom: 0, right: 0)
    let bar = UIView(); bar.backgroundColor = Theme.acc; bar.layer.cornerRadius = 2
    bar.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([bar.widthAnchor.constraint(equalToConstant: 4), bar.heightAnchor.constraint(equalToConstant: 22)])
    let l = UILabel(); l.text = t; l.font = Theme.font(20, .heavy); l.textColor = Theme.tx; l.numberOfLines = 1
    let h = UIStackView(arrangedSubviews: [bar, l]); h.axis = .horizontal; h.spacing = 10; h.alignment = .center
    h.isLayoutMarginsRelativeArrangement = true; h.layoutMargins = UIEdgeInsets(top: 0, left: 18, bottom: 12, right: 18)
    s.addArrangedSubview(h)
    return s
}

/// the cast: a round tile each, the first letter on its own colour
private func castSection(_ s: String) -> UIView? {
    let names = Array(s.components(separatedBy: CharacterSet(charactersIn: ",،")).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(10))
    if names.isEmpty { return nil }
    let sec = dxSection(L.t("cast"))
    let cw: CGFloat = wideScreen ? 104 : 82, d: CGFloat = wideScreen ? 84 : 68
    let line = UIStackView(); line.axis = .horizontal; line.spacing = 10; line.alignment = .top
    line.translatesAutoresizingMaskIntoConstraints = false
    for n in names {
        let h = hue(n)
        let circle = UILabel()
        circle.text = String(n.prefix(1)).uppercased(); circle.font = Theme.font(wideScreen ? 30 : 24, .heavy); circle.textAlignment = .center
        circle.textColor = UIColor(hue: h, saturation: 0.29, brightness: 0.91, alpha: 1)
        circle.backgroundColor = UIColor(hue: h, saturation: 0.44, brightness: 0.28, alpha: 1)
        circle.layer.cornerRadius = d / 2; circle.clipsToBounds = true; circle.layer.borderWidth = 1; circle.layer.borderColor = Theme.line.cgColor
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
    sec.addArrangedSubview(sc)
    return sec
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

/// «more like this»: the newest of the same section (asked once the page itself has come)
private func similar(into box: UIStackView, type: String, it: Item, from vc: UIViewController) {
    if it.c.isEmpty { return }
    Api.call("/api/items?type=\(type)&cat=\(Api.q(it.c))&lim=40&sort=new") { [weak vc, weak box] st, j in
        guard st == 200, let box = box, vc != nil else { return }
        let l = Array(items(j, type).filter { $0.id != it.id }.prefix(24))
        if l.count < 3 { return }
        let sec = dxSection(L.t("more_like"))
        let row = PosterRow(l, cw: wideScreen ? 140 : 110)
        row.onPick = { [weak vc] x in if let v = vc { openItem(x, from: v) } }
        sec.addArrangedSubview(row)
        box.addArrangedSubview(sec)
    }
}

/// a square button with a sign only (download, trailer); its name is read out
private func iconBtn(_ sym: String?, text: String? = nil, label: String, _ f: @escaping () -> Void) -> UIButton {
    let b = pill(text ?? "", icon: sym, filled: false)
    if text == nil { b.setTitle(nil, for: .normal) }
    b.accessibilityLabel = label
    b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 10, bottom: 10, right: 10)
    b.addAction(UIAction { _ in f() }, for: .touchUpInside)
    return b
}
private func favBtn(_ it: Item, _ redraw: @escaping () -> Void) -> UIButton {
    let fav = Store.isFav(it)
    let b = pill(L.t(fav ? "in_list" : "add_list"), icon: fav ? "heart.fill" : "heart", filled: false)
    b.titleLabel?.font = Theme.font(14, .bold)
    if fav { b.tintColor = Theme.acc }
    b.accessibilityIdentifier = "dx.fav"
    b.addAction(UIAction { _ in Toast.show(L.t(Store.toggleFav(it) ? "fav_added" : "fav_removed")); redraw() }, for: .touchUpInside)
    return b
}

/// the page under a scroll: the head, then the sections (shared by films and series)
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

/// the picture of an episode takes the tap as one button
final class TapCard: UIControl {
    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.7 : 1 } }
    override func addSubview(_ view: UIView) { view.isUserInteractionEnabled = false; super.addSubview(view) }
}

/* ═══════════ a film ═══════════ */
final class MovieVC: UIViewController {
    private var it: Item
    private var head: DetailHead!
    private let secs = UIStackView()
    private var trailer = ""
    init(_ it: Item) { self.it = it; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.largeTitleDisplayMode = .never
        head = DetailHead(it)
        secs.axis = .vertical
        secs.isLayoutMarginsRelativeArrangement = true; secs.layoutMargins = UIEdgeInsets(top: 0, left: 0, bottom: 40, right: 0)
        let col = UIStackView(arrangedSubviews: [head, secs])
        _ = pageScroll(in: self, col)
        drawButtons()
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: Dl.changed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: .shoofPlayed, object: nil)
        Api.call("/api/vod?id=" + Api.q(it.id)) { [weak self] st, j in
            guard let s = self, st == 200 else { return }
            if let x = j["x"] as? String, !x.isEmpty { s.it.x = x }
            s.trailer = j["trailer"] as? String ?? ""
            let r = (j["r"] as? NSNumber)?.doubleValue ?? s.it.r
            let y = Eps.str(j["year"]), year = y.isEmpty ? s.it.y : y
            let f = [rating(r), year, Eps.str(j["dur"])].filter { !$0.isEmpty }.joined(separator: "  ·  ")
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "", facts: f,
                        genre: j["genre"] as? String ?? "", story: j["plot"] as? String ?? "", whoL: L.t("director"), whoV: j["director"] as? String ?? "")
            if let c = castSection(j["cast"] as? String ?? "") { s.secs.addArrangedSubview(c) }
            s.drawButtons()
            similar(into: s.secs, type: "vod", it: s.it, from: s)
            if SelfTest.on { NSLog("shoof: TEST movie %@ plot=%d", s.it.n, ((j["plot"] as? String) ?? "").count) }
        }
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); navigationController?.navigationBar.alpha = 1; drawButtons() }

    @objc private func drawButtons() {
        guard head != nil else { return }
        let p = Store.progress("vod:" + it.id)
        let res = resumable(p)
        let t0 = p?.t ?? 0, d0 = p?.d ?? 0
        let main = pill(res ? L.t("resume") + " · " + mmss(t0) : L.t("play"), icon: "play.fill", filled: true)
        main.titleLabel?.adjustsFontSizeToFitWidth = true
        main.accessibilityIdentifier = "dx.play"
        main.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.movie(s.it, from: res ? t0 : 0) }, for: .touchUpInside)
        var rest: [(v: UIView, icon: Bool)] = []
        if res {
            let b = pill(L.t("from_start"), icon: "arrow.counterclockwise", filled: false)
            b.titleLabel?.font = Theme.font(14, .bold)
            b.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.movie(s.it, from: 0) }, for: .touchUpInside)
            rest.append((v: b, icon: false))
        }
        rest.append((v: favBtn(it) { [weak self] in self?.drawButtons() }, icon: false))
        rest.append((v: dlBtn(), icon: true))
        if !trailer.isEmpty {
            let k = trailer
            let t = iconBtn("film", label: L.t("trailer")) {
                guard let u = URL(string: "https://www.youtube.com/watch?v=" + (k.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? k)) else { return }
                UIApplication.shared.open(u)
            }
            rest.append((v: t, icon: true))
        }
        head.buttons(main, rest)
        head.progress(res && d0 > 0 ? t0 / d0 : nil)
    }
    /// «download» on a film page: the state of the kept copy; opens «my downloads» once it's there
    private func dlBtn() -> UIButton {
        let de = Dl.shared.entry("vod:" + it.id), dst = de?["st"] as? String ?? ""
        var sym: String? = "arrow.down.circle", text: String? = nil
        switch dst {
        case "done": sym = "checkmark.circle.fill"
        case "run":
            let size = (de?["size"] as? NSNumber)?.int64Value ?? 0, got = (de?["got"] as? NSNumber)?.int64Value ?? 0
            sym = nil; text = size > 0 ? "\(got * 100 / size)%" : "…"
        case "q": sym = "ellipsis.circle"
        default: break
        }
        let label = dst == "done" ? L.t("dl_have") : dst == "run" ? L.t("dl_wait") : dst == "q" ? L.t("dl_q") : L.t("dl_btn")
        let b = iconBtn(sym, text: text, label: label) { [weak self] in
            guard let s = self else { return }
            if de == nil || dst == "err" { Dl.shared.film(s.it); Toast.show(L.t("off_start")) } else { s.navigationController?.pushViewController(DlVC(), animated: true) }
        }
        b.accessibilityIdentifier = "dx.dl"
        if dst == "done" { b.tintColor = Theme.acc }
        if dst == "run" { b.titleLabel?.font = Theme.font(13, .bold) }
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
    private let seasonBar = Chips()
    private let epsBox = UIStackView()
    private let epsSec = dxSection(L.t("dx_eps"))
    private let secs = UIStackView()
    private let state = StateView()
    private var dlSig = "", redrawQueued = false, cols = 0
    init(_ it: Item) { sh = it; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.largeTitleDisplayMode = .never
        head = DetailHead(sh)
        epsSec.isHidden = true
        epsBox.axis = .vertical; epsBox.spacing = 16
        epsBox.isLayoutMarginsRelativeArrangement = true; epsBox.layoutMargins = UIEdgeInsets(top: 8, left: 18, bottom: 0, right: 18)
        epsSec.addArrangedSubview(seasonBar); epsSec.addArrangedSubview(epsBox)
        secs.axis = .vertical
        secs.isLayoutMarginsRelativeArrangement = true; secs.layoutMargins = UIEdgeInsets(top: 0, left: 0, bottom: 40, right: 0)
        state.heightAnchor.constraint(equalToConstant: 200).isActive = true
        state.onRetry = { [weak self] in self?.load() }
        let col = UIStackView(arrangedSubviews: [head, epsSec, state, secs])
        _ = pageScroll(in: self, col)
        seasonBar.onPick = { [weak self] k in self?.sel = k; self?.drawEps() }
        draw()
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: .shoofPlayed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(dlTick), name: Dl.changed, object: nil)
        load()
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); navigationController?.navigationBar.alpha = 1; if head != nil { refresh() } }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if !seasons.isEmpty && columns() != cols { drawEps() }     // turned, or the window changed size
    }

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
            let f = [rating(r), year,
                     s.seasons.isEmpty ? "" : L.t("dx_seasons", ["n": "\(real.isEmpty ? s.seasons.count : real.count)"]),
                     nEps > 0 ? L.t("dl_n_eps", ["n": "\(nEps)"]) : ""]
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "", facts: f.filter { !$0.isEmpty }.joined(separator: "  ·  "),
                        genre: j["genre"] as? String ?? "", story: j["plot"] as? String ?? "")
            s.seasonBar.names = s.seasons.map { ($0.n == "0" ? L.t("specials") : L.t("season") + " " + $0.n) + "  \($0.eps.count)" }
            // open on the season of the episode to continue
            if let k = s.resumeIndex() {
                let id = Eps.str(s.flat[k]["id"])
                if let sk = s.seasons.firstIndex(where: { se in se.eps.contains { Eps.str($0["id"]) == id } }) { s.sel = sk }
            }
            s.seasonBar.selected = s.sel
            s.epsSec.isHidden = s.flat.isEmpty
            s.dlSig = s.sig()
            s.draw(); s.drawEps()
            if let c = castSection(j["cast"] as? String ?? "") { s.secs.addArrangedSubview(c) }
            if s.flat.isEmpty { s.state.empty() }
            NewEps.saw(s.sh.id, j)                           // its new episodes have been seen now
            if Sdl.on(s.sh.id) { Sdl.run(s.sh.id, j) }
            similar(into: s.secs, type: "series", it: s.sh, from: s)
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
    private func draw() {
        guard head != nil else { return }
        var main: UIButton? = nil
        if !flat.isEmpty {
            let ri = resumeIndex()
            let k = ri ?? 0
            let e = flat[k]
            let label = ri == nil ? L.t("dx_first") : L.t("resume") + " · " + L.t("dx_se_ep", ["s": "\(Eps.num(e["se"]))", "e": "\(Eps.num(e["e"]))"])
            let from = startAt(e)
            let b = pill(label, icon: "play.fill", filled: true)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.accessibilityIdentifier = "dx.play"
            b.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.episodes(show: s.sh, eps: s.flat, index: k, from: from) }, for: .touchUpInside)
            main = b
        }
        var rest: [(v: UIView, icon: Bool)] = [(v: favBtn(sh) { [weak self] in self?.draw() }, icon: false)]
        if !flat.isEmpty {
            let d = iconBtn("arrow.down.circle", label: L.t("dl_show")) { [weak self] in
                guard let s = self else { return }
                DlChooserVC.show(from: s, s.sh, s.data, seasonN: s.sel < s.seasons.count ? s.seasons[s.sel].n : "")
            }
            d.accessibilityIdentifier = "dx.dl"
            if Sdl.on(sh.id) { d.tintColor = Theme.acc }
            rest.append((v: d, icon: true))
        }
        head.buttons(main, rest)
    }
    private func columns() -> Int {
        let w = view.bounds.width > 0 ? view.bounds.width : UIScreen.main.bounds.width
        return w > 700 ? max(3, Int((w - 36) / 290)) : 2
    }
    private func drawEps() {
        epsBox.arrangedSubviews.forEach { $0.removeFromSuperview() }
        guard sel >= 0, sel < seasons.count else { return }
        cols = columns()
        let wide = cols > 2
        let gap: CGFloat = wide ? 18 : 12
        epsBox.spacing = wide ? 22 : 16
        let nextId = resumeIndex().map { Eps.str(flat[$0]["id"]) } ?? ""
        let eps = seasons[sel].eps
        var i = 0
        while i < eps.count {
            let row = UIStackView(); row.axis = .horizontal; row.distribution = .fillEqually; row.spacing = gap; row.alignment = .top
            for k in 0..<cols { row.addArrangedSubview(i + k < eps.count ? card(eps[i + k], nextId, wide) : UIView()) }
            epsBox.addArrangedSubview(row)
            i += cols
        }
    }
    /// one episode: a 16:9 picture (number, length, watched mark, progress), its name, and its own download button
    private func card(_ e: [String: Any], _ nextId: String, _ wide: Bool) -> UIView {
        let id = Eps.str(e["id"]), n = Eps.num(e["e"])
        let m = Store.epMark("ep:" + id)
        let p: Double = m.map { $0.d > 0 ? $0.t / $0.d : 0 } ?? 0
        let done = p > 0.92, next = id == nextId
        let cell = UIStackView(); cell.axis = .vertical; cell.spacing = 6
        let th = TapCard()
        th.backgroundColor = Theme.s1; th.layer.cornerRadius = 12; th.clipsToBounds = true
        th.layer.borderWidth = next ? 1.5 : 1
        th.layer.borderColor = (next ? Theme.acc.withAlphaComponent(0.38) : Theme.line).cgColor
        th.isAccessibilityElement = true; th.accessibilityLabel = L.t("episode") + " \(n)"; th.accessibilityTraits = .button
        th.accessibilityIdentifier = "ep.\(id)"
        th.heightAnchor.constraint(equalTo: th.widthAnchor, multiplier: 9.0 / 16.0).isActive = true
        let img = UIImageView(); img.contentMode = .scaleAspectFill; img.clipsToBounds = true
        img.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(img)
        NSLayoutConstraint.activate([
            img.topAnchor.constraint(equalTo: th.topAnchor), img.bottomAnchor.constraint(equalTo: th.bottomAnchor),
            img.leadingAnchor.constraint(equalTo: th.leadingAnchor), img.trailingAnchor.constraint(equalTo: th.trailingAnchor)
        ])
        let art = Eps.str(e["i"])
        if !art.isEmpty { Img.shared.load(art, into: img); if done { img.alpha = 0.55 } }
        else {
            Img.shared.load(sh.i, into: img); img.alpha = 0.3
            let num = UILabel(); num.text = "\(n)"; num.font = Theme.font(wide ? 40 : 32, .heavy); num.textColor = UIColor(white: 1, alpha: 0.5)
            num.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(num)
            NSLayoutConstraint.activate([num.centerXAnchor.constraint(equalTo: th.centerXAnchor), num.centerYAnchor.constraint(equalTo: th.centerYAnchor)])
        }
        let mn = Eps.mins(Eps.str(e["d"]))
        if mn > 0 {
            let b = PadLabel(); b.text = L.t("mins", ["n": "\(mn)"]); b.font = Theme.font(11, .bold); b.textColor = .white
            b.backgroundColor = UIColor(white: 0, alpha: 0.72); b.layer.cornerRadius = 6; b.clipsToBounds = true
            b.pad = UIEdgeInsets(top: 3, left: 7, bottom: 3, right: 7)
            b.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(b)
            NSLayoutConstraint.activate([b.leadingAnchor.constraint(equalTo: th.leadingAnchor, constant: 8), b.bottomAnchor.constraint(equalTo: th.bottomAnchor, constant: -9)])
        }
        if done {
            let ck = UIImageView(image: symbol("checkmark", 12)); ck.tintColor = Theme.onAcc; ck.backgroundColor = Theme.acc
            ck.contentMode = .center; ck.layer.cornerRadius = 13; ck.clipsToBounds = true
            ck.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(ck)
            NSLayoutConstraint.activate([
                ck.leadingAnchor.constraint(equalTo: th.leadingAnchor, constant: 8), ck.topAnchor.constraint(equalTo: th.topAnchor, constant: 8),
                ck.widthAnchor.constraint(equalToConstant: 26), ck.heightAnchor.constraint(equalToConstant: 26)
            ])
        }
        if p > 0.02 && !done {
            let pv = UIProgressView(progressViewStyle: .bar); pv.progress = Float(min(1, max(0, p)))
            pv.progressTintColor = Theme.acc; pv.trackTintColor = UIColor(white: 1, alpha: 0.25)
            pv.translatesAutoresizingMaskIntoConstraints = false; th.addSubview(pv)
            NSLayoutConstraint.activate([
                pv.leadingAnchor.constraint(equalTo: th.leadingAnchor, constant: 8), pv.trailingAnchor.constraint(equalTo: th.trailingAnchor, constant: -8),
                pv.bottomAnchor.constraint(equalTo: th.bottomAnchor, constant: -4), pv.heightAnchor.constraint(equalToConstant: 4)
            ])
        }
        th.addAction(UIAction { [weak self] _ in
            guard let s = self, let k = s.flat.firstIndex(where: { Eps.str($0["id"]) == id }) else { return }
            Play.episodes(show: s.sh, eps: s.flat, index: k, from: s.startAt(e))
        }, for: .touchUpInside)
        cell.addArrangedSubview(th)
        // the name line + the download button beside it (not on the picture)
        let info = UIStackView(); info.axis = .horizontal; info.alignment = .center; info.spacing = 4
        let tc = UIStackView(); tc.axis = .vertical; tc.spacing = 2
        let nm = Eps.name(Eps.str(e["t"]), sh.n)
        let tl = UILabel(); tl.numberOfLines = 1
        let tf = Theme.font(wide ? 15 : 14, .bold)
        if !nm.isEmpty {
            let a = NSMutableAttributedString(string: L.t("dx_ep_no", ["n": "\(n)"]), attributes: [.font: tf, .foregroundColor: Theme.acc])
            a.append(NSAttributedString(string: "  ·  " + nm, attributes: [.font: tf, .foregroundColor: Theme.tx]))
            tl.attributedText = a
        } else { tl.font = tf; tl.textColor = Theme.tx; tl.text = L.t("episode") + " \(n)" }
        tl.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        tc.addArrangedSubview(tl)
        let sub = done ? "✓ " + L.t("watched") : next ? L.t("resume") + (p > 0.02 ? " · \(Int((p * 100).rounded()))%" : "") : ""
        if !sub.isEmpty {
            let sl = UILabel(); sl.text = sub; sl.font = Theme.font(12); sl.textColor = Theme.acc; sl.numberOfLines = 1
            tc.addArrangedSubview(sl)
        }
        tc.setContentHuggingPriority(.defaultLow, for: .horizontal)
        tc.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        info.addArrangedSubview(tc)
        if Eps.str(e["x"]).lowercased() != "m3u8" {
            let dk = "ep:" + id
            let de = Dl.shared.entry(dk), dst = de?["st"] as? String ?? ""
            let b = UIButton(type: .system)
            b.tintColor = Theme.tx2
            switch dst {
            case "done": b.setImage(symbol("checkmark.circle.fill"), for: .normal); b.tintColor = Theme.acc
            case "", "err": b.setImage(symbol("arrow.down.circle"), for: .normal)
            case "run":
                let size = (de?["size"] as? NSNumber)?.int64Value ?? 0, got = (de?["got"] as? NSNumber)?.int64Value ?? 0
                b.setTitle(size > 0 ? "\(got * 100 / size)%" : "…", for: .normal); b.titleLabel?.font = Theme.font(12, .bold)
            default: b.setImage(symbol("ellipsis.circle"), for: .normal)
            }
            b.accessibilityLabel = L.t("dl_btn"); b.accessibilityIdentifier = "dl.\(id)"
            b.contentEdgeInsets = UIEdgeInsets(top: 8, left: 10, bottom: 8, right: 10)
            b.setContentHuggingPriority(.required, for: .horizontal)
            b.setContentCompressionResistancePriority(.required, for: .horizontal)
            b.addAction(UIAction { [weak self] _ in
                guard let s = self else { return }
                if de == nil || dst == "err" { Dl.shared.episode(s.sh, e); Toast.show(L.t("off_start")) }
                else if let d = Dl.shared.done(dk) { Play.local(d) }
                else { s.navigationController?.pushViewController(DlVC(), animated: true) }
            }, for: .touchUpInside)
            info.addArrangedSubview(b)
        }
        cell.addArrangedSubview(info)
        return cell
    }
    func playFirst() { if !flat.isEmpty { Play.episodes(show: sh, eps: flat, index: 0, from: 0) } }
}
