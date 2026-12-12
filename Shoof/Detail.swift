import UIKit

/// the top of a film / series page: a wide picture fading into the page, the poster over it, title and facts
final class DetailHead: UIView {
    let back = UIImageView(), poster = UIImageView(), title = UILabel(), meta = UILabel()
    private let shade = CAGradientLayer()
    init(_ it: Item) {
        super.init(frame: .zero)
        back.contentMode = .scaleAspectFill; back.clipsToBounds = true; back.alpha = 0.6
        shade.colors = [Theme.bg.withAlphaComponent(0.1).cgColor, Theme.bg.cgColor]; shade.locations = [0.2, 1]
        poster.contentMode = .scaleAspectFill; poster.clipsToBounds = true; poster.layer.cornerRadius = 12
        poster.layer.borderWidth = 0.5; poster.layer.borderColor = UIColor(white: 1, alpha: 0.2).cgColor
        title.font = Theme.font(24, .heavy); title.textColor = Theme.tx; title.numberOfLines = 3
        meta.font = Theme.font(13, .semibold); meta.textColor = Theme.tx2; meta.numberOfLines = 2
        [back, poster, title, meta].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; addSubview($0) }
        layer.insertSublayer(shade, above: back.layer)
        NSLayoutConstraint.activate([
            back.topAnchor.constraint(equalTo: topAnchor), back.leadingAnchor.constraint(equalTo: leadingAnchor), back.trailingAnchor.constraint(equalTo: trailingAnchor),
            back.heightAnchor.constraint(equalToConstant: 230),
            poster.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 18), poster.topAnchor.constraint(equalTo: topAnchor, constant: 120),
            poster.widthAnchor.constraint(equalToConstant: 112), poster.heightAnchor.constraint(equalToConstant: 168),
            title.leadingAnchor.constraint(equalTo: poster.trailingAnchor, constant: 14), title.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -18),
            title.bottomAnchor.constraint(equalTo: meta.topAnchor, constant: -6),
            meta.leadingAnchor.constraint(equalTo: title.leadingAnchor), meta.trailingAnchor.constraint(equalTo: title.trailingAnchor),
            meta.bottomAnchor.constraint(equalTo: poster.bottomAnchor),
            bottomAnchor.constraint(equalTo: poster.bottomAnchor, constant: 8)
        ])
        title.text = it.n
        meta.text = [it.y, it.r > 0 ? String(format: "★ %.1f", it.r) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        Img.shared.load(it.i, into: poster, placeholder: Ph.poster(it.n))
        Img.shared.load(it.i, into: back)
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() { super.layoutSubviews(); shade.frame = CGRect(x: 0, y: 0, width: bounds.width, height: 231) }
    func fill(poster p: String, back b: String, meta m: String) {
        if !p.isEmpty { Img.shared.load(p, into: poster, placeholder: poster.image) }
        let bb = b.isEmpty ? p : b
        if !bb.isEmpty { Img.shared.load(bb, into: back, placeholder: back.image) }
        if !m.isEmpty { meta.text = m }
    }
}

private func para(_ s: String, size: CGFloat = 15, color: UIColor = Theme.tx2) -> UILabel {
    let l = UILabel(); l.text = s; l.font = Theme.font(size); l.textColor = color; l.numberOfLines = 0; return l
}
private func fact(_ k: String, _ v: String) -> UILabel {
    let l = UILabel(); l.numberOfLines = 0
    let a = NSMutableAttributedString(string: k + ": ", attributes: [.font: Theme.font(13, .bold), .foregroundColor: Theme.tx3])
    a.append(NSAttributedString(string: v, attributes: [.font: Theme.font(13), .foregroundColor: Theme.tx2]))
    l.attributedText = a; return l
}
private func mmss(_ s: Double) -> String { let t = Int(s); return t >= 3600 ? String(format: "%d:%02d:%02d", t / 3600, t / 60 % 60, t % 60) : String(format: "%d:%02d", t / 60, t % 60) }

/* ═══════════ a film ═══════════ */
final class MovieVC: UIViewController {
    private var it: Item
    private let scroll = UIScrollView()
    private let stack = UIStackView()
    private var head: DetailHead!
    private let buttons = UIStackView()
    private let body = UIStackView()
    private var trailer = ""
    init(_ it: Item) { self.it = it; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.largeTitleDisplayMode = .never
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(scroll)
        stack.axis = .vertical; stack.spacing = 16; stack.translatesAutoresizingMaskIntoConstraints = false; scroll.addSubview(stack)
        head = DetailHead(it)
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: Dl.changed, object: nil)
        buttons.axis = .horizontal; buttons.spacing = 10; buttons.distribution = .fill
        body.axis = .vertical; body.spacing = 10
        let pad = UIStackView(arrangedSubviews: [buttons, body]); pad.axis = .vertical; pad.spacing = 18
        pad.isLayoutMarginsRelativeArrangement = true; pad.layoutMargins = UIEdgeInsets(top: 0, left: 18, bottom: 40, right: 18)
        stack.addArrangedSubview(head); stack.addArrangedSubview(pad)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor), scroll.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor), stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor), stack.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor)
        ])
        drawButtons()
        NotificationCenter.default.addObserver(self, selector: #selector(drawButtons), name: .shoofPlayed, object: nil)
        Api.call("/api/vod?id=" + Api.q(it.id)) { [weak self] st, j in
            guard let s = self, st == 200 else { return }
            if let x = j["x"] as? String, !x.isEmpty { s.it.x = x }
            s.trailer = j["trailer"] as? String ?? ""
            let year = j["year"] as? String ?? s.it.y, dur = j["dur"] as? String ?? ""
            let r = (j["r"] as? NSNumber)?.doubleValue ?? s.it.r
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "",
                        meta: [year, r > 0 ? String(format: "★ %.1f", r) : "", dur].filter { !$0.isEmpty }.joined(separator: " · "))
            if let p = j["plot"] as? String, !p.isEmpty { s.body.addArrangedSubview(para(p)) }
            for (k, f) in [("genre", "genre"), ("cast", "cast"), ("director", "director")] {
                if let v = j[f] as? String, !v.isEmpty { s.body.addArrangedSubview(fact(L.t(k), v)) }
            }
            s.drawButtons()
            if SelfTest.on { NSLog("shoof: TEST movie %@ plot=%d", s.it.n, ((j["plot"] as? String) ?? "").count) }
        }
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); navigationController?.navigationBar.alpha = 1 }

    @objc private func drawButtons() {
        buttons.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let p = Store.progress("vod:" + it.id)
        let resumable = p.map { $0.t > 30 && ($0.d <= 0 || $0.t < $0.d - 90) } ?? false
        let main = pill(resumable ? L.t("resume") + " · " + mmss(p!.t) : L.t("play"), icon: "play.fill", filled: true)
        main.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.movie(s.it, from: resumable ? p!.t : 0) }, for: .touchUpInside)
        buttons.addArrangedSubview(main)
        if resumable {
            let b = pill(L.t("from_start"), icon: "arrow.counterclockwise", filled: false)
            b.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.movie(s.it, from: 0) }, for: .touchUpInside)
            buttons.addArrangedSubview(b)
        }
        let fav = pill("", icon: Store.isFav(it) ? "heart.fill" : "heart", filled: false)
        fav.tintColor = Store.isFav(it) ? Theme.acc : Theme.tx
        fav.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Toast.show(L.t(Store.toggleFav(s.it) ? "fav_added" : "fav_removed")); s.drawButtons() }, for: .touchUpInside)
        buttons.addArrangedSubview(fav)
        let de = Dl.shared.entry("vod:" + it.id), dst = de?["st"] as? String
        let dlB = pill(resumable ? "" : dst == "done" ? L.t("dl_have") : dst == "q" || dst == "run" ? L.t("dl_q") : L.t("dl_btn"), icon: dst == "done" ? "checkmark.circle.fill" : "arrow.down.circle", filled: false)
        if dst == "done" { dlB.tintColor = Theme.acc }
        dlB.addAction(UIAction { [weak self] _ in
            guard let s = self else { return }
            if de == nil || dst == "err" { Dl.shared.film(s.it); Toast.show(L.t("off_start")) } else { s.navigationController?.pushViewController(DlVC(), animated: true) }
        }, for: .touchUpInside)
        buttons.addArrangedSubview(dlB)
        if !trailer.isEmpty {
            let t = pill("", icon: "film", filled: false)
            t.accessibilityLabel = L.t("trailer")
            t.addAction(UIAction { [weak self] _ in
                guard let k = self?.trailer, let u = URL(string: "https://www.youtube.com/watch?v=" + (k.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? k)) else { return }
                UIApplication.shared.open(u)
            }, for: .touchUpInside)
            buttons.addArrangedSubview(t)
        }
        buttons.addArrangedSubview(UIView())
    }
}

/* ═══════════ a series: seasons and episodes ═══════════ */
final class EpisodeCell: UITableViewCell {
    static let id = "ep"
    let thumb = UIImageView(), title = UILabel(), sub = UILabel(), bar = UIProgressView(progressViewStyle: .bar), mark = UIImageView()
    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = Theme.bg
        let sel = UIView(); sel.backgroundColor = Theme.s2; selectedBackgroundView = sel
        thumb.contentMode = .scaleAspectFill; thumb.clipsToBounds = true; thumb.layer.cornerRadius = 8; thumb.backgroundColor = Theme.s1
        title.font = Theme.font(15, .semibold); title.textColor = Theme.tx; title.numberOfLines = 2
        sub.font = Theme.font(12, .medium); sub.textColor = Theme.tx3; sub.numberOfLines = 2
        bar.progressTintColor = Theme.acc; bar.trackTintColor = UIColor(white: 1, alpha: 0.15)
        mark.image = UIImage(systemName: "checkmark.circle.fill"); mark.tintColor = Theme.acc
        [thumb, title, sub, bar, mark].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview($0) }
        NSLayoutConstraint.activate([
            thumb.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16), thumb.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 10),
            thumb.widthAnchor.constraint(equalToConstant: 128), thumb.heightAnchor.constraint(equalToConstant: 72),
            contentView.bottomAnchor.constraint(greaterThanOrEqualTo: thumb.bottomAnchor, constant: 10),
            bar.leadingAnchor.constraint(equalTo: thumb.leadingAnchor, constant: 6), bar.trailingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: -6),
            bar.bottomAnchor.constraint(equalTo: thumb.bottomAnchor, constant: -6), bar.heightAnchor.constraint(equalToConstant: 3),
            title.leadingAnchor.constraint(equalTo: thumb.trailingAnchor, constant: 12), title.trailingAnchor.constraint(equalTo: mark.leadingAnchor, constant: -8),
            title.topAnchor.constraint(equalTo: thumb.topAnchor, constant: 2),
            sub.leadingAnchor.constraint(equalTo: title.leadingAnchor), sub.trailingAnchor.constraint(equalTo: title.trailingAnchor), sub.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 3),
            contentView.bottomAnchor.constraint(greaterThanOrEqualTo: sub.bottomAnchor, constant: 10),
            mark.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16), mark.centerYAnchor.constraint(equalTo: thumb.centerYAnchor),
            mark.widthAnchor.constraint(equalToConstant: 20), mark.heightAnchor.constraint(equalToConstant: 20)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
}

final class SeriesVC: UITableViewController {
    private var sh: Item
    private var seasons: [(n: String, eps: [[String: Any]])] = []
    private var flat: [[String: Any]] = []
    private var sel = 0
    private var head: DetailHead!
    private let headBox = UIStackView()
    private let buttons = UIStackView()
    private let plot = UILabel()
    private let seasonBar = Chips()
    private let state = StateView()
    init(_ it: Item) { sh = it; super.init(style: .plain) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        tableView.backgroundColor = Theme.bg; tableView.separatorStyle = .none
        tableView.contentInsetAdjustmentBehavior = .never
        tableView.register(EpisodeCell.self, forCellReuseIdentifier: EpisodeCell.id)
        tableView.rowHeight = UITableView.automaticDimension; tableView.estimatedRowHeight = 92
        head = DetailHead(sh)
        plot.font = Theme.font(15); plot.textColor = Theme.tx2; plot.numberOfLines = 4
        buttons.axis = .horizontal; buttons.spacing = 10
        let pad = UIStackView(arrangedSubviews: [buttons, plot]); pad.axis = .vertical; pad.spacing = 14
        pad.isLayoutMarginsRelativeArrangement = true; pad.layoutMargins = UIEdgeInsets(top: 0, left: 18, bottom: 8, right: 18)
        headBox.axis = .vertical; headBox.spacing = 16
        headBox.addArrangedSubview(head); headBox.addArrangedSubview(pad); headBox.addArrangedSubview(seasonBar)
        seasonBar.onPick = { [weak self] k in self?.sel = k; self?.tableView.reloadData() }
        sizeHeader()
        drawButtons()
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: .shoofPlayed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: Dl.changed, object: nil)
        state.loading(); tableView.backgroundView = state
        Api.call("/api/series?id=" + Api.q(sh.id)) { [weak self] st, j in
            guard let s = self else { return }
            if st != 200 { s.state.failed(Accounts.errorText(j)); return }
            s.state.hide()
            s.seasons = ((j["seasons"] as? [[String: Any]]) ?? []).map { se -> (n: String, eps: [[String: Any]]) in
                let n = "\(se["n"] ?? "")"
                let eps = ((se["eps"] as? [[String: Any]]) ?? []).map { e -> [String: Any] in
                    var o = e; o["se"] = Int(n) ?? 0; return o
                }
                return (n, eps)
            }.filter { !$0.eps.isEmpty }
            s.flat = s.seasons.flatMap { $0.eps }
            if let p = j["plot"] as? String { s.plot.text = p }
            let r = (j["r"] as? NSNumber)?.doubleValue ?? s.sh.r
            s.head.fill(poster: j["poster"] as? String ?? "", back: j["back"] as? String ?? "",
                        meta: [j["year"] as? String ?? "", r > 0 ? String(format: "★ %.1f", r) : "", j["genre"] as? String ?? ""].filter { !$0.isEmpty }.joined(separator: " · "))
            s.seasonBar.names = s.seasons.map { L.t("season") + " " + $0.n }
            // open on the season of the episode to continue
            if let k = s.resumeIndex(), let sk = s.seasons.firstIndex(where: { $0.eps.contains { "\($0["id"] ?? "")" == "\(s.flat[k]["id"] ?? "")" } }) { s.sel = sk }
            s.seasonBar.selected = s.sel
            s.seasonBar.isHidden = s.seasons.count < 2
            s.drawButtons(); s.sizeHeader(); s.tableView.reloadData()
            if s.flat.isEmpty { s.state.empty() }
            if SelfTest.on { NSLog("shoof: TEST series %@ seasons=%d eps=%d", s.sh.n, s.seasons.count, s.flat.count) }
        }
    }
    private func sizeHeader() {
        let w = tableView.bounds.width > 0 ? tableView.bounds.width : UIScreen.main.bounds.width
        let sz = headBox.systemLayoutSizeFitting(CGSize(width: w, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
        headBox.frame = CGRect(x: 0, y: 0, width: w, height: sz.height)
        tableView.tableHeaderView = headBox
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if abs(headBox.frame.width - tableView.bounds.width) > 1 { sizeHeader() }
    }
    @objc private func refresh() { drawButtons(); tableView.reloadData() }

    /// the episode to continue: the last one played, or the one after it when it was finished
    private func resumeIndex() -> Int? {
        guard let e = Store.list("cont").first(where: { ($0["show"] as? String) == sh.id }), let id = e["id"] as? String,
              let k = flat.firstIndex(where: { "\($0["id"] ?? "")" == id }) else { return nil }
        if (e["done"] as? Bool) == true { return k + 1 < flat.count ? k + 1 : nil }
        return k
    }
    private func drawButtons() {
        buttons.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if !flat.isEmpty {
            let k = resumeIndex() ?? 0
            let m = Store.epMark("ep:\(flat[k]["id"] ?? "")")
            let from = m.map { $0.t > 30 && ($0.d <= 0 || $0.t < $0.d - 90) ? $0.t : 0 } ?? 0
            let label = resumeIndex() == nil ? L.t("play") : L.t("resume") + " · " + L.t("season") + " \(flat[k]["se"] ?? "") · " + L.t("episode") + " \(flat[k]["e"] ?? "")"
            let b = pill(label, icon: "play.fill", filled: true)
            b.titleLabel?.adjustsFontSizeToFitWidth = true
            b.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Play.episodes(show: s.sh, eps: s.flat, index: k, from: from) }, for: .touchUpInside)
            buttons.addArrangedSubview(b)
        }
        let fav = pill("", icon: Store.isFav(sh) ? "heart.fill" : "heart", filled: false)
        fav.tintColor = Store.isFav(sh) ? Theme.acc : Theme.tx
        fav.addAction(UIAction { [weak self] _ in guard let s = self else { return }; Toast.show(L.t(Store.toggleFav(s.sh) ? "fav_added" : "fav_removed")); s.drawButtons() }, for: .touchUpInside)
        buttons.addArrangedSubview(fav)
        if sel < seasons.count {
            let d = pill("", icon: "arrow.down.circle", filled: false)
            d.accessibilityLabel = L.t("dl_season")
            d.addAction(UIAction { [weak self] _ in guard let s = self, s.sel < s.seasons.count else { return }; Dl.shared.season(s.sh, s.seasons[s.sel].eps) }, for: .touchUpInside)
            buttons.addArrangedSubview(d)
        }
        buttons.addArrangedSubview(UIView())
    }

    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { sel < seasons.count ? seasons[sel].eps.count : 0 }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = t.dequeueReusableCell(withIdentifier: EpisodeCell.id, for: ip) as! EpisodeCell
        let e = seasons[sel].eps[ip.row]
        let n = (e["e"] as? NSNumber)?.intValue ?? ip.row + 1
        let tt = e["t"] as? String ?? ""
        c.title.text = L.t("episode") + " \(n)" + (tt.isEmpty || tt.contains("E\(n)") ? "" : " · " + tt)
        c.sub.text = [e["d"] as? String ?? "", e["plot"] as? String ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")
        let img = (e["i"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? sh.i
        Img.shared.load(img, into: c.thumb, placeholder: Ph.poster(sh.n, size: CGSize(width: 160, height: 90)))
        let m = Store.epMark("ep:\(e["id"] ?? "")")
        let p = m.map { $0.d > 0 ? Float($0.t / $0.d) : 0 } ?? 0
        c.bar.isHidden = p < 0.02; c.bar.progress = p
        c.mark.isHidden = p < 0.93
        // the episode's copy on the phone: a small mark, swipe the row to download it
        if let st = Dl.shared.entry("ep:\(e["id"] ?? "")")?["st"] as? String {
            c.mark.isHidden = false
            c.mark.image = UIImage(systemName: st == "done" ? "arrow.down.circle.fill" : st == "err" ? "exclamationmark.circle" : "arrow.down.circle")
        } else { c.mark.image = UIImage(systemName: "checkmark.circle.fill") }
        return c
    }
    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        let e = seasons[sel].eps[ip.row]
        guard let k = flat.firstIndex(where: { "\($0["id"] ?? "")" == "\(e["id"] ?? "")" }) else { return }
        let m = Store.epMark("ep:\(e["id"] ?? "")")
        let from = m.map { $0.t > 30 && ($0.d <= 0 || $0.t < $0.d - 90) ? $0.t : 0 } ?? 0
        Play.episodes(show: sh, eps: flat, index: k, from: from)
    }
    override func tableView(_ t: UITableView, leadingSwipeActionsConfigurationForRowAt ip: IndexPath) -> UISwipeActionsConfiguration? {
        let e = seasons[sel].eps[ip.row]
        if let d = Dl.shared.entry("ep:\(e["id"] ?? "")"), (d["st"] as? String) != "err" { return nil }
        let a = UIContextualAction(style: .normal, title: L.t("dl_btn")) { [weak self] _, _, ok in
            guard let s = self else { ok(false); return }
            Dl.shared.episode(s.sh, e); Toast.show(L.t("off_start")); ok(true)
        }
        a.backgroundColor = Theme.acc; a.image = UIImage(systemName: "arrow.down.circle")
        return UISwipeActionsConfiguration(actions: [a])
    }
    func playFirst() { if !flat.isEmpty { Play.episodes(show: sh, eps: flat, index: 0, from: 0) } }
}
