import UIKit

func okItem(_ it: Item) -> Bool { !(Store.kidsMode || Store.lockAdult) || !isAdult(it.n) }
func items(_ j: [String: Any], _ type: String) -> [Item] { ((j["items"] as? [[String: Any]]) ?? []).compactMap { Item($0, type: type) }.filter(okItem) }

/* ═══════════ home: featured, continue watching, favourites, newest ═══════════ */
final class HeroCell: UICollectionViewCell {
    static let id = "hero"
    private let back = UIImageView(), poster = UIImageView(), shade = CAGradientLayer()
    private let title = UILabel(), meta = UILabel(), kindTag = PadLabel()
    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.layer.cornerRadius = 18; contentView.clipsToBounds = true; contentView.backgroundColor = Theme.s1
        back.contentMode = .scaleAspectFill; back.clipsToBounds = true; back.alpha = 0.55
        shade.colors = [UIColor.clear.cgColor, Theme.bg.withAlphaComponent(0.92).cgColor]; shade.locations = [0.15, 1]
        poster.contentMode = .scaleAspectFill; poster.clipsToBounds = true; poster.layer.cornerRadius = 10
        poster.layer.borderWidth = 0.5; poster.layer.borderColor = UIColor(white: 1, alpha: 0.2).cgColor
        title.font = Theme.font(22, .heavy); title.textColor = Theme.tx; title.numberOfLines = 2
        meta.font = Theme.font(13, .semibold); meta.textColor = Theme.tx2
        kindTag.font = Theme.font(11, .heavy); kindTag.textColor = Theme.onAcc; kindTag.backgroundColor = Theme.acc; kindTag.layer.cornerRadius = 7; kindTag.clipsToBounds = true
        kindTag.pad = UIEdgeInsets(top: 3, left: 8, bottom: 3, right: 8)
        [back, poster, title, meta, kindTag].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview($0) }
        contentView.layer.insertSublayer(shade, above: back.layer)
        NSLayoutConstraint.activate([
            back.topAnchor.constraint(equalTo: contentView.topAnchor), back.bottomAnchor.constraint(equalTo: contentView.bottomAnchor),
            back.leadingAnchor.constraint(equalTo: contentView.leadingAnchor), back.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            poster.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 16), poster.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -16),
            poster.widthAnchor.constraint(equalToConstant: 104), poster.heightAnchor.constraint(equalToConstant: 156),
            title.leadingAnchor.constraint(equalTo: poster.trailingAnchor, constant: 14), title.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -16),
            meta.leadingAnchor.constraint(equalTo: title.leadingAnchor), meta.trailingAnchor.constraint(equalTo: title.trailingAnchor),
            meta.bottomAnchor.constraint(equalTo: poster.bottomAnchor), title.bottomAnchor.constraint(equalTo: meta.topAnchor, constant: -4),
            kindTag.leadingAnchor.constraint(equalTo: title.leadingAnchor), kindTag.bottomAnchor.constraint(equalTo: title.topAnchor, constant: -8)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    override func layoutSubviews() { super.layoutSubviews(); shade.frame = contentView.bounds }
    func set(_ it: Item) {
        title.text = it.n
        meta.text = [it.y, it.r > 0 ? String(format: "★ %.1f", it.r) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        kindTag.text = it.type == "series" ? L.t("series") : L.t("movies")
        let ph = Ph.poster(it.n)
        Img.shared.load(it.i, into: poster, placeholder: ph)
        Img.shared.load(it.i, into: back, placeholder: nil)
    }
}

final class HomeVC: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate {
    private enum Kind { case hero, posters }
    private struct Row { var kind: Kind; var title: String; var key = ""; var items: [Item]; var prog: [Double?] = []; var sub: [String?] = []; var more: (() -> Void)? = nil }
    private var rows: [Row] = []
    private var cv: UICollectionView!
    private let state = StateView()
    private var hero: [Item] = [], vod: [Item] = [], ser: [Item] = []
    private var err: String?
    private var followed = false
    private let emptyWrap = UIScrollView()      // the provider sent nothing at all: said plainly, with the ways out
    private let emptyBox = UIStackView()
    private var sig = "", soonSet = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = Accounts.current.map { Accounts.name($0) } ?? L.t("home")
        setBar()
        // «my downloads»: always one tap away on the first screen, the way in without internet
        let dl = UIBarButtonItem(image: UIImage(systemName: "arrow.down.circle"), primaryAction: UIAction { [weak self] _ in self?.navigationController?.pushViewController(DlVC(), animated: true) })
        dl.accessibilityLabel = L.t("off_t")
        navigationItem.leftBarButtonItem = dl
        cv = UICollectionView(frame: view.bounds, collectionViewLayout: layout())
        cv.backgroundColor = Theme.bg; cv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cv.register(HeroCell.self, forCellWithReuseIdentifier: HeroCell.id)
        cv.register(PosterCell.self, forCellWithReuseIdentifier: PosterCell.id)
        cv.register(HeadView.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader, withReuseIdentifier: HeadView.id)
        cv.dataSource = self; cv.delegate = self
        let rc = UIRefreshControl(); rc.tintColor = Theme.acc; rc.addTarget(self, action: #selector(reload), for: .valueChanged); cv.refreshControl = rc
        view.addSubview(cv)
        state.frame = view.bounds; state.autoresizingMask = [.flexibleWidth, .flexibleHeight]; state.onRetry = { [weak self] in self?.reload() }
        view.addSubview(state)
        buildEmpty()
        // the player reports every few seconds and a download every second: home is made again only when it is on screen,
        // at most once a second, and the list is reloaded only when what it shows really changed
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: .shoofPlayed, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(changed), name: Dl.changed, object: nil)
        reload()
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        setBar()    // the profile may have a new name or picture
        if !emptyWrap.isHidden { reload() } else { rebuild() }     // after a refresh in settings the list may be back
    }
    /// search, and the round picture of the profile in use (opens «whose screen?»)
    private func setBar() {
        navigationItem.title = Accounts.current.map { Accounts.name($0) } ?? L.t("home")
        var bar: [UIBarButtonItem] = [searchButton(self)]
        if let chip = profileChip(self) { bar.append(chip) }
        navigationItem.rightBarButtonItems = bar
    }

    private var rowOrder: [String] = [], rowOff: [String] = []
    @objc func reload() {
        emptyWrap.isHidden = true
        if rows.isEmpty { state.loading() }
        err = nil
        var vodOk = false, serOk = false, raw = 0
        let count: ([String: Any]) -> Int = { j in ((j["items"] as? [Any]) ?? []).count + ((j["total"] as? NSNumber)?.intValue ?? 0) }
        let g = DispatchGroup()
        g.enter(); Api.call("/api/layout") { [weak self] st, j in     // the owner's order for the home rows (panel)
            if st == 200, let h = j["home"] as? [String: Any] { self?.rowOrder = h["o"] as? [String] ?? []; self?.rowOff = h["h"] as? [String] ?? [] }
            g.leave()
        }
        g.enter(); Api.call("/api/hero?lang=" + L.lang) { [weak self] st, j in
            self?.hero = ((j["items"] as? [[String: Any]]) ?? []).compactMap { h in (h["it"] as? [String: Any]).flatMap { Item($0, type: h["t"] as? String ?? "vod") } }.filter(okItem)
            if st != 200 { self?.err = Accounts.errorText(j) }
            if Store.kidsMode || Api.kind == "m3u" { g.leave(); return }
            HeroPicks.find { picks in   // the owner's picks (panel) first
                if let s = self, !picks.isEmpty { let ks = Set(picks.map { $0.type + ":" + $0.id }); s.hero = picks + s.hero.filter { !ks.contains($0.type + ":" + $0.id) } }
                g.leave()
            }
        }
        g.enter(); Api.call("/api/items?type=vod&off=0&lim=30") { [weak self] st, j in
            self?.vod = items(j, "vod")
            if st != 200 { self?.err = Accounts.errorText(j) } else { vodOk = true; raw += count(j) }
            g.leave()
        }
        g.enter(); Api.call("/api/items?type=series&off=0&lim=30") { [weak self] st, j in
            self?.ser = items(j, "series")
            if st == 200 { serOk = true; raw += count(j) }
            g.leave()
        }
        g.notify(queue: .main) { [weak self] in
            guard let s = self else { return }
            s.cv.refreshControl?.endRefreshing()
            if SelfTest.on { NSLog("shoof: TEST home hero=%d vod=%d series=%d", s.hero.count, s.vod.count, s.ser.count) }
            // no films, no series, and (asked last, once) no channels: the provider's list is empty
            if vodOk && serOk && raw == 0 && !Store.kidsMode && Store.d.object(forKey: "lastLive:" + (Store.cur ?? "x")) == nil {
                Api.call("/api/items?type=live&off=0&lim=1") { [weak self] st, j in
                    guard let s = self else { return }
                    if st == 200 && ((j["items"] as? [Any]) ?? []).isEmpty && ((j["total"] as? NSNumber)?.intValue ?? 0) == 0 { s.providerEmpty() } else { s.shown() }
                }
            } else { s.shown() }
        }
    }
    private func shown() {
        Img.tellPosters()
        rebuild()
        if rows.isEmpty { if let e = err { state.failed(e) } else { state.empty() } } else { state.hide() }
        // new episodes (every 6 h) and the auto-downloads (every hour), once the page is there; one show at a time
        if !followed {
            followed = true
            Follow.home { [weak self] in guard let s = self, s.emptyWrap.isHidden else { return }; s.rebuild() }
        }
    }
    private func buildEmpty() {
        emptyWrap.frame = view.bounds; emptyWrap.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        emptyWrap.backgroundColor = Theme.bg; emptyWrap.isHidden = true; emptyWrap.alwaysBounceVertical = true
        view.addSubview(emptyWrap)
        emptyBox.axis = .vertical; emptyBox.alignment = .center; emptyBox.spacing = 12
        emptyBox.translatesAutoresizingMaskIntoConstraints = false
        emptyWrap.addSubview(emptyBox)
        let icon = UIImageView(image: UIImage(systemName: "tray", withConfiguration: UIImage.SymbolConfiguration(pointSize: 44, weight: .semibold)))
        icon.tintColor = Theme.acc
        let t = UILabel(); t.text = L.t("le_t"); t.font = Theme.font(22, .heavy); t.textColor = Theme.tx; t.numberOfLines = 0; t.textAlignment = .center
        let sub = UILabel(); sub.text = L.t("le_s"); sub.font = Theme.font(15); sub.textColor = Theme.tx2; sub.numberOfLines = 0; sub.textAlignment = .center
        let sw = pill(L.t("le_switch"), icon: "person.2", filled: true)
        sw.accessibilityIdentifier = "home.empty.switch"
        sw.addAction(UIAction { [weak self] _ in (self?.tabBarController as? MainTabs)?.goTab(4) }, for: .touchUpInside)
        let rt = pill(L.t("retry"), icon: "arrow.clockwise", filled: false)
        rt.addAction(UIAction { [weak self] _ in self?.reload() }, for: .touchUpInside)
        let bs = UIStackView(arrangedSubviews: [sw, rt]); bs.axis = .horizontal; bs.spacing = 10
        [icon, t, sub, bs].forEach { emptyBox.addArrangedSubview($0) }
        emptyBox.setCustomSpacing(22, after: sub)
        NSLayoutConstraint.activate([
            emptyBox.leadingAnchor.constraint(equalTo: emptyWrap.frameLayoutGuide.leadingAnchor, constant: 28),
            emptyBox.trailingAnchor.constraint(equalTo: emptyWrap.frameLayoutGuide.trailingAnchor, constant: -28),
            emptyBox.topAnchor.constraint(greaterThanOrEqualTo: emptyWrap.contentLayoutGuide.topAnchor, constant: 20),
            emptyBox.bottomAnchor.constraint(lessThanOrEqualTo: emptyWrap.contentLayoutGuide.bottomAnchor, constant: -20),
            emptyBox.centerYAnchor.constraint(equalTo: emptyWrap.frameLayoutGuide.centerYAnchor).withPriority(.defaultLow),
            emptyWrap.contentLayoutGuide.heightAnchor.constraint(greaterThanOrEqualTo: emptyWrap.frameLayoutGuide.heightAnchor)
        ])
    }
    private func providerEmpty() {
        state.hide()
        rows = []; cv.reloadData()
        emptyWrap.isHidden = false
        view.bringSubviewToFront(emptyWrap)
    }

    @objc private func changed() {
        guard view.window != nil, emptyWrap.isHidden, !soonSet else { return }      // off screen: viewWillAppear makes it again
        soonSet = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.soonSet = false; self?.rebuild() }
    }
    @objc private func rebuild() {
        var R: [Row] = []
        if !hero.isEmpty { R.append(Row(kind: .hero, title: "", key: "hero", items: Array(hero.prefix(10)))) }
        // new episodes of the shows being watched or in the list (the row goes once the show is opened)
        if Api.kind != "m3u" && !Store.kidsMode {
            let f = NewEps.fresh()
            if !f.isEmpty { R.append(Row(kind: .posters, title: L.t("ne_t"), key: "new", items: f.map { $0.it }, sub: f.map { e -> String? in e.n == 1 ? L.t("ne_one") : L.t("ne_n", ["n": "\(e.n)"]) })) }
        }
        let cont = Store.continueList().prefix(20)
        if !cont.isEmpty {
            var r = Row(kind: .posters, title: L.t("continue_watching"), key: "cont", items: [])
            for e in cont {
                let isEp = (e["type"] as? String) == "ep"
                var it = Item(type: isEp ? "series" : "vod", id: isEp ? (e["show"] as? String ?? "") : (e["id"] as? String ?? ""), n: e["n"] as? String ?? "")
                it.i = e["i"] as? String ?? ""; it.x = e["x"] as? String ?? ""; it.y = e["y"] as? String ?? ""
                let t = (e["t"] as? NSNumber)?.doubleValue ?? 0, d = (e["d"] as? NSNumber)?.doubleValue ?? 0
                r.items.append(it); r.prog.append(d > 0 ? t / d : nil); r.sub.append(e["sub"] as? String)
            }
            R.append(r)
        }
        let fav = Store.favs().filter { $0.type != "live" }
        if !fav.isEmpty { R.append(Row(kind: .posters, title: L.t("fav_list"), key: "fav", items: Array(fav.prefix(30)))) }
        // what is on the phone: watchable without internet (a show appears once, for all its episodes)
        var seen = Set<String>(), dls: [Item] = []
        for e in Dl.shared.list where (e["st"] as? String) == "done" {
            if (e["type"] as? String) == "ep" {
                guard let sh = (e["show"] as? [String: Any]).flatMap({ Item($0, type: "series") }), !seen.contains("s" + sh.id) else { continue }
                seen.insert("s" + sh.id); dls.append(sh)
            } else {
                var it = Item(type: "vod", id: e["id"] as? String ?? "", n: e["n"] as? String ?? ""); it.i = e["i"] as? String ?? ""; it.x = "\(e["x"] ?? "")"
                dls.append(it)
            }
        }
        if !dls.isEmpty { R.append(Row(kind: .posters, title: "⬇ " + L.t("off_t"), key: "dl", items: dls, more: { [weak self] in self?.navigationController?.pushViewController(DlVC(), animated: true) })) }
        if !vod.isEmpty { R.append(Row(kind: .posters, title: L.t("latest_movies"), key: "movies", items: vod, more: { [weak self] in (self?.tabBarController as? MainTabs)?.goTab(2) })) }
        if !ser.isEmpty { R.append(Row(kind: .posters, title: L.t("latest_series"), key: "series", items: ser, more: { [weak self] in (self?.tabBarController as? MainTabs)?.goTab(3) })) }
        // the owner's order (panel): the big pictures are on top unless it says otherwise, a row it does not name keeps its place after the named ones
        let at: (Row) -> Int = { [rowOrder] r in rowOrder.firstIndex(of: r.key) ?? (r.kind == .hero ? -1 : 99) }
        R = R.filter { !rowOff.contains($0.key) }.enumerated().sorted { (at($0.element), $0.offset) < (at($1.element), $1.offset) }.map { $0.element }
        var parts: [String] = []
        for r in R {
            let ids: String = r.items.map { $0.key }.joined(separator: ",")
            let pr: String = r.prog.map { (p: Double?) -> String in p.map { String(Int($0 * 100)) } ?? "-" }.joined(separator: ",")
            let sb: String = r.sub.map { (x: String?) -> String in x ?? "" }.joined(separator: ",")
            parts.append([r.title, ids, pr, sb].joined(separator: "|"))
        }
        let ns = parts.joined(separator: "\n")
        let same = ns == sig && !rows.isEmpty
        sig = ns
        rows = R
        if !same { cv?.reloadData() }
        if !rows.isEmpty { state.hide() }
    }

    private func layout() -> UICollectionViewCompositionalLayout {
        UICollectionViewCompositionalLayout { [weak self] k, env in
            guard let s = self, k < s.rows.count else { return nil }
            let w = env.container.effectiveContentSize.width
            if s.rows[k].kind == .hero {
                let item = NSCollectionLayoutItem(layoutSize: NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .fractionalHeight(1)))
                let gw: NSCollectionLayoutDimension = w > 700 ? .absolute(min(640, w * 0.62)) : .fractionalWidth(0.9)
                let g = NSCollectionLayoutGroup.horizontal(layoutSize: NSCollectionLayoutSize(widthDimension: gw, heightDimension: .absolute(236)), subitems: [item])
                let sec = NSCollectionLayoutSection(group: g)
                sec.orthogonalScrollingBehavior = .groupPagingCentered
                sec.interGroupSpacing = 12
                sec.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0)
                return sec
            }
            let cw: CGFloat = w > 700 ? 150 : 118
            let item = NSCollectionLayoutItem(layoutSize: NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .estimated(cw * 1.5 + 44)))
            let g = NSCollectionLayoutGroup.horizontal(layoutSize: NSCollectionLayoutSize(widthDimension: .absolute(cw), heightDimension: .estimated(cw * 1.5 + 44)), subitems: [item])
            let sec = NSCollectionLayoutSection(group: g)
            sec.orthogonalScrollingBehavior = .continuous
            sec.interGroupSpacing = 10
            sec.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 16, bottom: 18, trailing: 16)
            let h = NSCollectionLayoutBoundarySupplementaryItem(layoutSize: NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .absolute(44)), elementKind: UICollectionView.elementKindSectionHeader, alignment: .top)
            sec.boundarySupplementaryItems = [h]
            return sec
        }
    }

    func numberOfSections(in c: UICollectionView) -> Int { rows.count }
    func collectionView(_ c: UICollectionView, numberOfItemsInSection s: Int) -> Int { rows[s].items.count }
    func collectionView(_ c: UICollectionView, cellForItemAt ip: IndexPath) -> UICollectionViewCell {
        let r = rows[ip.section], it = r.items[ip.item]
        if r.kind == .hero {
            let cell = c.dequeueReusableCell(withReuseIdentifier: HeroCell.id, for: ip) as! HeroCell
            cell.set(it); return cell
        }
        let cell = c.dequeueReusableCell(withReuseIdentifier: PosterCell.id, for: ip) as! PosterCell
        cell.set(it, progress: ip.item < r.prog.count ? r.prog[ip.item] : nil, meta: ip.item < r.sub.count ? r.sub[ip.item] : nil)
        return cell
    }
    func collectionView(_ c: UICollectionView, viewForSupplementaryElementOfKind kind: String, at ip: IndexPath) -> UICollectionReusableView {
        let h = c.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: HeadView.id, for: ip) as! HeadView
        let r = rows[ip.section]
        h.label.text = r.title
        h.more.setTitle(r.more == nil ? nil : L.t("see_all"), for: .normal)
        h.more.isHidden = r.more == nil
        h.onMore = r.more
        return h
    }
    func collectionView(_ c: UICollectionView, didSelectItemAt ip: IndexPath) { openItem(rows[ip.section].items[ip.item], from: self) }
}

/* ═══════════ movies / series: categories + a grid that loads page by page ═══════════ */
final class GridVC: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate {
    let type: String
    private var cats: [(id: String, name: String)] = []
    private var pick = 0
    private var list: [Item] = []
    private var total = 0, loadingMore = false, token = 0
    private let chips = Chips()
    private let kinds = Chips()
    private lazy var bar: UIStackView = { let b = UIStackView(arrangedSubviews: [kinds, chips]); b.axis = .vertical; kinds.isHidden = true; return b }()
    private var kindLists: [[(id: String, name: String)]] = []
    private var cv: UICollectionView!
    private let state = StateView()
    let startCat: String?
    init(type: String, startCat: String? = nil) { self.type = type; self.startCat = startCat; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t(type == "vod" ? "movies" : "series")
        navigationItem.rightBarButtonItem = searchButton(self)
        bar.translatesAutoresizingMaskIntoConstraints = false
        cv = UICollectionView(frame: .zero, collectionViewLayout: gridLayout())
        cv.backgroundColor = Theme.bg; cv.translatesAutoresizingMaskIntoConstraints = false
        cv.register(PosterCell.self, forCellWithReuseIdentifier: PosterCell.id)
        cv.dataSource = self; cv.delegate = self
        state.translatesAutoresizingMaskIntoConstraints = false
        state.onRetry = { [weak self] in self?.loadCats() }
        [bar, cv, state].forEach { view.addSubview($0) }
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), bar.leadingAnchor.constraint(equalTo: view.leadingAnchor), bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            cv.topAnchor.constraint(equalTo: bar.bottomAnchor), cv.leadingAnchor.constraint(equalTo: view.leadingAnchor), cv.trailingAnchor.constraint(equalTo: view.trailingAnchor), cv.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            state.topAnchor.constraint(equalTo: bar.bottomAnchor), state.leadingAnchor.constraint(equalTo: view.leadingAnchor), state.trailingAnchor.constraint(equalTo: view.trailingAnchor), state.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
        chips.onPick = { [weak self] k in self?.pick = k; self?.loadList() }
        kinds.onPick = { [weak self] g in guard let s = self else { return }; s.cats = s.kindLists[g]; s.pick = 0; s.chips.names = s.cats.map { $0.name }; s.chips.selected = 0; s.loadList() }
        loadCats()
    }
    override func viewWillAppear(_ animated: Bool) { super.viewWillAppear(animated); cv?.reloadData() }
    private var pickFav: Bool { pick < cats.count && cats[pick].id == "~fav" }

    private func loadCats() {
        state.loading()
        Api.call("/api/cats?type=" + type) { [weak self] st, j in
            guard let s = self else { return }
            if st != 200 { s.state.failed(Accounts.errorText(j)); return }
            let lock = Store.kidsMode || Store.lockAdult
            var C: [(id: String, name: String)] = [("", L.t("all_new"))]
            if !Store.favs(s.type).isEmpty { C.append(("~fav", "★ " + L.t("fav_list"))) }
            let hid = Hidden.of(s.type)
            for c in (j["items"] as? [[String: Any]]) ?? [] {
                let n = c["name"] as? String ?? "", id = "\(c["id"] ?? "")"
                if lock && isAdult(n) || (hid.contains(id) && id != s.startCat) { continue }
                C.append((id, n))
            }
            s.setKinds(s.type, C, s.startCat.flatMap { sc in C.firstIndex { $0.id == sc } } ?? 0)
        }
    }
    /// the whole list stays the first kind; the others only when the account has many sections of several kinds
    private func setKinds(_ type: String, _ all: [(id: String, name: String)], _ first: Int) {
        let real = all.filter { !$0.id.isEmpty && $0.id != "~fav" }
        let g = (Store.kidsMode || real.count < 12) ? [] : Groups.of(type, real)
        kindLists = [all] + g.map { $0.cats }
        kinds.names = [L.t("g_all") + "  \(real.count)"] + g.map { L.t("g_" + $0.key) + "  \($0.cats.count)" }
        kinds.isHidden = g.count < 2
        var k = 0
        if type == "live", L.lang == "ar", Store.favs("live").isEmpty, let i = g.firstIndex(where: { $0.key == "ar" }) { k = i + 1 }
        kinds.selected = k
        cats = kindLists[k]; pick = k == 0 ? min(first, max(0, cats.count - 1)) : 0
        chips.names = cats.map { $0.name }; chips.selected = pick
        loadList()
    }
    private func loadList() {
        token += 1; let my = token
        list = []; total = 0; cv.reloadData()
        guard pick < cats.count else { return }
        if pickFav { list = Store.favs(type); total = list.count; cv.reloadData(); if list.isEmpty { state.empty() } else { state.hide() }; return }
        state.loading()
        page(my)
    }
    private func page(_ my: Int) {
        loadingMore = true
        let cat = cats[pick].id
        Api.call("/api/items?type=\(type)&cat=\(Api.q(cat))&off=\(list.count)&lim=60") { [weak self] st, j in
            guard let s = self, my == s.token else { return }
            s.loadingMore = false
            if st != 200 { if s.list.isEmpty { s.state.failed(Accounts.errorText(j)) }; return }
            let add = items(j, s.type)
            s.total = (j["total"] as? NSNumber)?.intValue ?? 0
            let from = s.list.count
            // the next page is inserted only when the grid's own count agrees with the list (it was laid out since the last
            // reload and is on screen); otherwise a plain reload: an insert on a stale count is the «invalid batch updates» crash
            if from == 0 || add.isEmpty || s.cv.window == nil || s.cv.numberOfItems(inSection: 0) != from {
                s.list += add; s.cv.reloadData()
            } else {
                s.cv.performBatchUpdates({
                    s.list += add
                    s.cv.insertItems(at: (from..<s.list.count).map { IndexPath(item: $0, section: 0) })
                })
            }
            if s.list.isEmpty { s.state.empty() } else { s.state.hide() }
            if SelfTest.on && from == 0 { NSLog("shoof: TEST grid %@ cats=%d items=%d", s.type, s.cats.count, s.list.count) }
        }
    }
    func collectionView(_ c: UICollectionView, numberOfItemsInSection s: Int) -> Int { list.count }
    func collectionView(_ c: UICollectionView, cellForItemAt ip: IndexPath) -> UICollectionViewCell {
        let cell = c.dequeueReusableCell(withReuseIdentifier: PosterCell.id, for: ip) as! PosterCell
        let it = list[ip.item]
        let p = Store.progress("vod:" + it.id)
        cell.set(it, progress: p.flatMap { $0.d > 0 ? $0.t / $0.d : nil })
        return cell
    }
    func collectionView(_ c: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt ip: IndexPath) {
        if !pickFav, !loadingMore, ip.item >= list.count - 12, list.count < total { page(token) }
    }
    func collectionView(_ c: UICollectionView, didSelectItemAt ip: IndexPath) { openItem(list[ip.item], from: self) }
    func openFirst() { if let it = list.first { openItem(it, from: self) } }
}

/* ═══════════ live: categories + channels — now in LiveTV.swift (the picture on top, the guide cards, the iPad columns) ═══════════ */

/// a channel's programmes: now and next, and the past ones to watch again when it has archive
final class GuideVC: UITableViewController {
    let ch: Item
    private var L0: [[String: Any]] = []
    init(_ c: Item) { ch = c; super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }
    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.title = ch.n
        tableView.backgroundColor = Theme.bg
        Api.call("/api/epg?id=\(Api.q(ch.id))" + (ch.ar > 0 ? "&past=1" : "")) { [weak self] _, j in
            self?.L0 = (j["items"] as? [[String: Any]]) ?? []
            self?.tableView.reloadData()
            if self?.L0.isEmpty == true { let s = StateView(); s.empty(L.t("no_epg")); self?.tableView.backgroundView = s }
        }
    }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { L0.count }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        let e = L0[ip.row]
        let s = ((e["s"] as? NSNumber)?.doubleValue ?? 0) / 1000, en = ((e["e"] as? NSNumber)?.doubleValue ?? 0) / 1000
        let f = DateFormatter(); f.dateFormat = "EEE HH:mm"; f.locale = Locale(identifier: L.lang)
        let now = Date().timeIntervalSince1970
        c.textLabel?.text = e["t"] as? String
        c.textLabel?.textColor = s <= now && now < en ? Theme.acc : Theme.tx
        c.detailTextLabel?.text = f.string(from: Date(timeIntervalSince1970: s)) + " – " + f.string(from: Date(timeIntervalSince1970: en))
        c.detailTextLabel?.textColor = Theme.tx3
        c.backgroundColor = Theme.s1
        let past = en < now && ((e["ar"] as? NSNumber)?.intValue ?? 0) == 1 && ch.ar > 0
        c.accessoryType = past || (s <= now && now < en) ? .disclosureIndicator : .none
        if s > now {
            // a programme still to come: tap to be reminded when it starts
            let bell = UIImageView(image: UIImage(systemName: Remind.isSet(ch, s * 1000) ? "bell.fill" : "bell"))
            bell.tintColor = Remind.isSet(ch, s * 1000) ? Theme.acc : Theme.tx3
            c.accessoryView = bell
        }
        return c
    }
    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        let e = L0[ip.row]
        let s = (e["s"] as? NSNumber)?.doubleValue ?? 0, en = (e["e"] as? NSNumber)?.doubleValue ?? 0
        let now = Date().timeIntervalSince1970 * 1000
        if s <= now && now < en { Play.live([ch], index: 0) }
        else if en < now && ch.ar > 0 { Play.archive(ch, start: s, end: en, title: e["t"] as? String ?? "") }
        else if s > now {
            Remind.toggle(ch, start: s, title: e["t"] as? String ?? ch.n) { [weak self] on in
                Toast.show(on ? L.t("rem_app", ["t": Remind.timeOf(s)]) : L.t("rem_unset"))
                self?.tableView.reloadRows(at: [ip], with: .none)
            }
        }
    }
}

/* ═══════════ search: channels, films and series at once ═══════════ */
final class SearchVC: UIViewController, UISearchBarDelegate, UITableViewDataSource, UITableViewDelegate {
    private let bar = UISearchBar()
    private let table = UITableView(frame: .zero, style: .grouped)
    private let state = StateView()
    private var res: [(title: String, items: [Item])] = []
    private var timer: Timer?
    private var token = 0
    var initial = ""
    /* order of the film / series results: as found, best rated, newest year */
    private let sortBar = Chips()
    private var raw: [(title: String, type: String, items: [Item])] = []

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        bar.placeholder = L.t("search_ph"); bar.delegate = self; bar.searchBarStyle = .minimal
        bar.searchTextField.textColor = Theme.tx
        // the field gets the screen's whole width under the bar (beside the back button it was narrow and its text cut off)
        title = L.t("search")
        bar.accessibilityIdentifier = "search.field"
        table.backgroundColor = Theme.bg; table.separatorColor = Theme.line; table.dataSource = self; table.delegate = self
        table.keyboardDismissMode = .onDrag
        [bar, table, state].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; view.addSubview($0) }
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: g.topAnchor), bar.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 6),
            bar.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -6),
            table.topAnchor.constraint(equalTo: bar.bottomAnchor), table.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            table.leadingAnchor.constraint(equalTo: view.leadingAnchor), table.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            state.topAnchor.constraint(equalTo: table.topAnchor), state.bottomAnchor.constraint(equalTo: table.bottomAnchor),
            state.leadingAnchor.constraint(equalTo: table.leadingAnchor), state.trailingAnchor.constraint(equalTo: table.trailingAnchor)
        ])
        sortBar.names = [L.t("sort_best"), "★ " + L.t("s_rating"), L.t("s_year")]
        sortBar.onPick = { [weak self] _ in self?.draw() }
        sortBar.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: 46)
        state.empty(L.t("search_hint"))
        if !initial.isEmpty { bar.text = initial; run(initial) }
    }
    override func viewDidAppear(_ animated: Bool) { super.viewDidAppear(animated); if initial.isEmpty { bar.becomeFirstResponder() } }
    func searchBar(_ b: UISearchBar, textDidChange s: String) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: false) { [weak self] _ in self?.run(s) }
    }
    func searchBarSearchButtonClicked(_ b: UISearchBar) { b.resignFirstResponder(); run(b.text ?? "") }
    private func run(_ s0: String) {
        let s = s0.trimmingCharacters(in: .whitespaces)
        token += 1; let my = token
        if s.count < 2 { raw = []; res = []; table.tableHeaderView = nil; table.reloadData(); state.empty(L.t("search_hint")); return }
        state.loading()
        Api.call("/api/search?q=\(Api.q(s))&lang=" + L.lang) { [weak self] st, j in
            guard let x = self, my == x.token else { return }
            var R: [(title: String, type: String, items: [Item])] = []
            for (t, k) in [("live", "channels"), ("vod", "movies"), ("series", "series")] {
                let L0 = ((j[t] as? [[String: Any]]) ?? []).compactMap { Item($0, type: t) }.filter(okItem)
                if !L0.isEmpty { R.append((L.t(k), t, Array(L0.prefix(60)))) }
            }
            x.raw = R; x.draw()
            if R.isEmpty { x.state.empty(L.t("no_results", ["q": s])) } else { x.state.hide() }
            if SelfTest.on { NSLog("shoof: TEST search %@ groups=%d", s, R.count) }
        }
    }
    private func draw() {
        res = raw.map { g in
            guard g.type != "live" else { return (g.title, g.items) }
            switch sortBar.selected {
            case 1: return (g.title, g.items.sorted { $0.r > $1.r })
            case 2: return (g.title, g.items.sorted { (Int($0.y.prefix(4)) ?? 0) > (Int($1.y.prefix(4)) ?? 0) })
            default: return (g.title, g.items)
            }
        }
        table.tableHeaderView = raw.contains { $0.type != "live" } ? sortBar : nil
        table.reloadData()
    }
    func numberOfSections(in t: UITableView) -> Int { res.count }
    func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? { res[s].title }
    func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { res[s].items.count }
    func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let it = res[ip.section].items[ip.row]
        let c = UITableViewCell(style: .subtitle, reuseIdentifier: nil)
        c.backgroundColor = Theme.bg
        c.textLabel?.text = it.n; c.textLabel?.textColor = Theme.tx; c.textLabel?.font = Theme.font(15, .semibold)
        c.detailTextLabel?.text = [it.y, it.r > 0 ? String(format: "★ %.1f", it.r) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        c.detailTextLabel?.textColor = Theme.tx3
        c.imageView?.image = Ph.poster(it.n, size: CGSize(width: 40, height: it.type == "live" ? 40 : 60))
        c.imageView?.contentMode = .scaleAspectFill; c.imageView?.clipsToBounds = true; c.imageView?.layer.cornerRadius = 6
        if let iv = c.imageView { Img.shared.load(Img.logoKey(it), into: iv, placeholder: iv.image) }
        return c
    }
    func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        let it = res[ip.section].items[ip.row]
        if it.type == "live" { Play.live(res[ip.section].items, index: ip.row) } else { openItem(it, from: self) }
    }
}

/* ═══════════ section groups: a short bar of kinds (Arabic, foreign, Turkish…) instead of one long strip of sections ═══════════ */
enum Groups {
    private static func rx(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p, options: [.caseInsensitive]) }
    private static let vod: [(String, NSRegularExpression)] = [
        ("ar", rx("(عرب|مصر|خليج|سعود|شام|مغرب|عراق|arab|egypt|gulf|levant|shami|maghreb|iraq|khaleej)")),
        ("en", rx("(أجنبي|english|foreign|hollywood|\\bEN\\b|usa|\\bUK\\b)")),
        ("tr", rx("(تركي|turk)")),
        ("in", rx("(هندي|india|bollywood|tamil|telugu|panjabi|punjabi|تاميل|تيلجو|بنجابي|malayalam|مالايالام|pakist|باكستان)")),
        ("as", rx("(آسيوي|اسيوي|كوري|ياباني|صيني|تايلاند|فلبين|asian|korea|japan|china|chinese|thai|k-drama)")),
        ("an", rx("(أنمي|انمي|anime)")),
        ("kd", rx("(أطفال|اطفال|كرتون|kids|cartoon|family|disney|ديزني)")),
        ("pf", rx("(netflix|نتفلكس|نتفليكس|shahid|شاهد|hbo|apple|أبل|amazon|prime|أمازون|osn|شاشة|shasha|starz|paramount|hulu)")),
        ("rm", rx("(رمضان|ramadan)")),
        ("gn", rx("(أكشن|اكشن|إثارة|جريمة|رعب|كوميد|دراما|رومان|خيال|حرب|وثائق|برامج|مسرح|action|thriller|crime|horror|comedy|drama|romance|sci-?fi|war|docs?\\b|documentar|shows|plays)"))]
    private static let live: [(String, NSRegularExpression)] = [
        ("sp", rx("(sport|رياض|bein|ssc|alkass|kass|alwan|thmanyah|dazn|espn|eurosport|bundesliga|premier|liga|f1\\b|ufc|wwe|deportes|tnt sport|sky sport)")),
        ("nw", rx("(news|أخبار|اخبار|aljazeera|jazeera|notizie|nachrichten|noticias|cnn|bbc news)")),
        ("kd", rx("(kids|أطفال|اطفال|cartoon|baby|kinder|bambini|infantil|spacetoon|majed|المجد)")),
        ("mv", rx("(cinema|movie|film|kino|osn|rotana|mbc|shahid|starz|netflix|drama|series|peliculas|سينما|أفلام|دراما)")),
        ("dc", rx("(document|doku|discovery|nat ?geo|وثائق|learn)")),
        ("rl", rx("(islam|quran|قرآن|القرآن|religion|christian|دين|إسلام)")),
        ("mu", rx("(music|musica|tarab|طرب|أغاني|اغاني|spotify)"))]
    private static let arab = rx("([\\u0600-\\u06FF]|^\\s*(AR|ARAB|SA|KSA|AE|UAE|EG|IQ|KW|QA|BH|OM|JO|LB|SY|PS|YE|LY|TN|DZ|MA|SD)\\b)")
    private static func m(_ r: NSRegularExpression, _ s: String) -> Bool { r.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil }

    typealias Cat = (id: String, name: String)
    /// the kinds in this list of sections, each with its sections; kinds with none are left out
    static func of(_ type: String, _ cats: [Cat]) -> [(key: String, cats: [Cat])] {
        var out: [(key: String, cats: [Cat])] = []
        if type == "live" {
            out.append(("ar", cats.filter { m(arab, $0.name) }))
            for (k, r) in live { out.append((k, cats.filter { m(r, $0.name) })) }
        } else {
            for (k, r) in vod { out.append((k, cats.filter { m(r, $0.name) })) }
            out[0] = ("ar", out[0].cats.filter { !m(vod[2].1, $0.name) && !m(vod[3].1, $0.name) })
            out.append(("ot", cats.filter { c in !vod.contains { m($0.1, c.name) } }))
        }
        return out.filter { !$0.cats.isEmpty }
    }
}
