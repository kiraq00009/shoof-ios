import UIKit

/* ═══════════ films / series: every section as a row, no bar of sections; «الأقسام» switches any of them off ═══════════ */
enum Hidden {
    private static func key(_ type: String) -> String { "hid:" + (Store.cur ?? "x") + ":" + type }
    static func of(_ type: String) -> Set<String> { Set((Store.d.array(forKey: key(type)) as? [String]) ?? []) }
    static func save(_ type: String, _ s: Set<String>) { Store.d.set(Array(s), forKey: key(type)) }
}

final class RowsVC: UIViewController, UICollectionViewDataSource, UICollectionViewDelegate {
    let type: String
    private struct Row { var title: String; var items: [Item]; var cat: String? }
    private var rows: [Row] = []
    private var all: [(id: String, name: String)] = []
    private var cats: [(id: String, name: String)] = []
    private var nxt = 0, busy = false, token = 0
    private var cv: UICollectionView!
    private let state = StateView()
    init(type: String) { self.type = type; super.init(nibName: nil, bundle: nil) }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t(type == "vod" ? "movies" : "series")
        let sec = UIBarButtonItem(image: UIImage(systemName: "line.3.horizontal.decrease.circle"), primaryAction: UIAction { [weak self] _ in self?.sheet() })
        sec.accessibilityLabel = L.t("bz_sections")
        let grid = UIBarButtonItem(image: UIImage(systemName: "square.grid.2x2"), primaryAction: UIAction { [weak self] _ in
            guard let s = self else { return }; s.navigationController?.pushViewController(GridVC(type: s.type), animated: true) })
        grid.accessibilityLabel = L.t("see_all")
        navigationItem.rightBarButtonItems = [searchButton(self), grid, sec]
        cv = UICollectionView(frame: view.bounds, collectionViewLayout: layout())
        cv.backgroundColor = Theme.bg; cv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        cv.register(PosterCell.self, forCellWithReuseIdentifier: PosterCell.id)
        cv.register(HeadView.self, forSupplementaryViewOfKind: UICollectionView.elementKindSectionHeader, withReuseIdentifier: HeadView.id)
        cv.dataSource = self; cv.delegate = self
        view.addSubview(cv)
        state.frame = view.bounds; state.autoresizingMask = [.flexibleWidth, .flexibleHeight]; state.onRetry = { [weak self] in self?.load() }
        view.addSubview(state)
        load()
    }

    private func load() {
        token += 1; let my = token
        rows = []; nxt = 0; busy = false; cv.reloadData(); state.loading()
        Api.call("/api/cats?type=" + type) { [weak self] st, j in
            guard let s = self, my == s.token else { return }
            if st != 200 { s.state.failed(Accounts.errorText(j)); return }
            let lock = Store.kidsMode || Store.lockAdult
            s.all = ((j["items"] as? [[String: Any]]) ?? []).compactMap { c in
                let n = c["name"] as? String ?? ""; return lock && isAdult(n) ? nil : ("\(c["id"] ?? "")", n)
            }
            let hid = Hidden.of(s.type)
            s.cats = s.all.filter { !hid.contains($0.id) }
            let fav = Store.favs(s.type)
            if !fav.isEmpty { s.rows.append(Row(title: L.t("fav_list"), items: Array(fav.prefix(30)), cat: nil)) }
            s.cv.reloadData()
            if s.cats.isEmpty && s.rows.isEmpty { s.state.empty() } else { s.state.hide() }
            s.more()
        }
    }
    /// eight more rows each time the bottom comes near; one call at a time
    private func more() {
        if busy || nxt >= cats.count { return }
        busy = true
        let my = token, end = min(cats.count, nxt + 8)
        func one(_ k: Int) {
            guard my == token else { return }
            if k >= end { nxt = end; busy = false; return }
            let c = cats[k]
            Api.call("/api/items?type=\(type)&cat=\(Api.q(c.id))&off=0&lim=24") { [weak self] st, j in
                guard let s = self, my == s.token else { return }
                let its = st == 200 ? items(j, s.type) : []
                if !its.isEmpty {
                    // «invalid batch updates» (0.14–0.15, right after leaving this tab): a row inserted while the list was off
                    // screen, before it had read its count again after a reload. Off screen or out of step → a plain reload;
                    // otherwise the row is added inside the update itself
                    let r = Row(title: c.name, items: its, cat: c.id), n = s.rows.count
                    if s.cv.window == nil || s.cv.numberOfSections != n {
                        s.rows.append(r); s.cv.reloadData()
                    } else {
                        s.cv.performBatchUpdates({ s.rows.append(r); s.cv.insertSections(IndexSet(integer: n)) })
                    }
                    s.state.hide()
                }
                one(k + 1)
            }
        }
        one(nxt)
    }
    func scrollViewDidScroll(_ sv: UIScrollView) {
        if sv.contentSize.height - (sv.contentOffset.y + sv.bounds.height) < 900 { more() }
    }

    /// every section with a switch; off = gone from these rows and from the grid
    private func sheet() {
        let vc = SectionsVC(type: type, all: all)
        vc.onDone = { [weak self] in self?.load() }
        present(UINavigationController(rootViewController: vc), animated: true)
    }

    private func layout() -> UICollectionViewCompositionalLayout {
        UICollectionViewCompositionalLayout { _, env in
            let w = env.container.effectiveContentSize.width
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
        let cell = c.dequeueReusableCell(withReuseIdentifier: PosterCell.id, for: ip) as! PosterCell
        cell.set(rows[ip.section].items[ip.item], progress: nil, meta: nil)
        return cell
    }
    func collectionView(_ c: UICollectionView, viewForSupplementaryElementOfKind kind: String, at ip: IndexPath) -> UICollectionReusableView {
        let h = c.dequeueReusableSupplementaryView(ofKind: kind, withReuseIdentifier: HeadView.id, for: ip) as! HeadView
        let r = rows[ip.section]
        h.label.text = r.title
        h.more.setTitle(r.cat == nil ? nil : L.t("see_all"), for: .normal)
        h.more.isHidden = r.cat == nil
        h.onMore = r.cat.map { cat in { [weak self] in guard let s = self else { return }; s.navigationController?.pushViewController(GridVC(type: s.type, startCat: cat), animated: true) } }
        return h
    }
    func collectionView(_ c: UICollectionView, didSelectItemAt ip: IndexPath) { openItem(rows[ip.section].items[ip.item], from: self) }
}

/// the list of sections, each with an on/off switch
final class SectionsVC: UITableViewController {
    let type: String
    let all: [(id: String, name: String)]
    var onDone: (() -> Void)?
    private var hid: Set<String>
    init(type: String, all: [(id: String, name: String)]) { self.type = type; self.all = all; hid = Hidden.of(type); super.init(style: .insetGrouped) }
    required init?(coder: NSCoder) { fatalError() }
    override func viewDidLoad() {
        super.viewDidLoad()
        title = L.t("bz_sections")
        tableView.backgroundColor = Theme.bg
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: L.t("bz_show_all"), primaryAction: UIAction { [weak self] _ in
            guard let s = self else { return }
            if s.hid.isEmpty { s.hid = Set(s.all.map { $0.id }) } else { s.hid = [] }
            Hidden.save(s.type, s.hid); s.tableView.reloadData()
            s.navigationItem.leftBarButtonItem?.title = L.t(s.hid.isEmpty ? "bz_hide_all" : "bz_show_all")
        })
        navigationItem.leftBarButtonItem?.title = L.t(hid.isEmpty ? "bz_hide_all" : "bz_show_all")
    }
    override func viewDidDisappear(_ animated: Bool) { super.viewDidDisappear(animated); if isBeingDismissed || navigationController?.isBeingDismissed == true { onDone?(); onDone = nil } }
    override func tableView(_ t: UITableView, titleForHeaderInSection s: Int) -> String? { L.t("bz_tip") }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { all.count }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = t.dequeueReusableCell(withIdentifier: "s") ?? UITableViewCell(style: .default, reuseIdentifier: "s")
        let x = all[ip.row]
        c.textLabel?.text = x.name; c.textLabel?.textColor = Theme.tx; c.backgroundColor = Theme.s1; c.selectionStyle = .none
        let sw = (c.accessoryView as? UISwitch) ?? UISwitch()
        sw.onTintColor = Theme.acc; sw.isOn = !hid.contains(x.id); sw.tag = ip.row
        sw.removeTarget(nil, action: nil, for: .valueChanged)
        sw.addTarget(self, action: #selector(flip(_:)), for: .valueChanged)
        c.accessoryView = sw
        return c
    }
    @objc private func flip(_ sw: UISwitch) {
        let id = all[sw.tag].id
        if sw.isOn { hid.remove(id) } else { hid.insert(id) }
        Hidden.save(type, hid)
    }
}

/* ═══════════ the owner's hero picks (easyplayerpro.com panel): found by search in this viewer's own list ═══════════ */
enum HeroPicks {
    static func find(_ done: @escaping ([Item]) -> Void) {
        guard let u = URL(string: "https://easyplayerpro.com/api/admin/picks.json") else { done([]); return }
        var rq = URLRequest(url: u); rq.timeoutInterval = 4
        URLSession.shared.dataTask(with: rq) { data, _, _ in
            let picks = ((data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any])?["items"] as? [[String: Any]]) ?? []
            DispatchQueue.main.async {
                let P = Array(picks.prefix(8))
                if P.isEmpty { done([]); return }
                var out = [Item?](repeating: nil, count: P.count), left = P.count
                for (k, pk) in P.enumerated() {
                    let t = (pk["t"] as? String) == "series" ? "series" : "vod", y = pk["y"] as? String ?? ""
                    Api.call("/api/search?q=" + Api.q(pk["q"] as? String ?? "") + "&lang=" + L.lang) { st, j in
                        if st == 200 {
                            let L0 = ((j[t] as? [[String: Any]]) ?? []).compactMap { Item($0, type: t) }.filter(okItem)
                            out[k] = L0.first { y.isEmpty || $0.y.isEmpty || $0.y.hasPrefix(y) } ?? L0.first
                        }
                        left -= 1
                        if left == 0 { done(out.compactMap { $0 }) }
                    }
                }
            }
        }.resume()
    }
}
