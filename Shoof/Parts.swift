import UIKit

/* ═══════════ small building blocks shared by the screens ═══════════ */

enum Ph {
    /// drawn once per letter and size: a list no longer draws a new tile for every line it shows
    private static let tiles: NSCache<NSString, UIImage> = { let c = NSCache<NSString, UIImage>(); c.countLimit = 160; return c }()
    /// the card shown while a poster loads, or when there is none: the title's first letter on a dark tile
    static func poster(_ title: String, size: CGSize = CGSize(width: 200, height: 300)) -> UIImage {
        let ch0 = String(title.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased()
        let key = "\(ch0)|\(Int(size.width))x\(Int(size.height))" as NSString
        if let im = tiles.object(forKey: key) { return im }
        let im = draw(title, size)
        tiles.setObject(im, forKey: key)
        return im
    }
    private static func draw(_ title: String, _ size: CGSize) -> UIImage {
        UIGraphicsImageRenderer(size: size).image { c in
            let locs: [CGFloat] = [0, 1]
            if let g = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [Theme.s2.cgColor, Theme.s1.cgColor] as CFArray, locations: locs) {
                c.cgContext.drawLinearGradient(g, start: .zero, end: CGPoint(x: 0, y: size.height), options: [])
            }
            let ch = String(title.trimmingCharacters(in: .whitespaces).prefix(1)).uppercased()
            let f = Theme.font(size.width * 0.34, .heavy)
            let a: [NSAttributedString.Key: Any] = [.font: f, .foregroundColor: Theme.acc.withAlphaComponent(0.55)]
            let s = (ch as NSString).size(withAttributes: a)
            (ch as NSString).draw(at: CGPoint(x: (size.width - s.width) / 2, y: (size.height - s.height) / 2), withAttributes: a)
        }
    }
    static let logo: UIImage = UIGraphicsImageRenderer(size: CGSize(width: 64, height: 44)).image { _ in
        Theme.s2.setFill(); UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: 64, height: 44), cornerRadius: 8).fill()
        let im = UIImage(systemName: "tv", withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .semibold))?.withTintColor(Theme.tx3, renderingMode: .alwaysOriginal)
        im?.draw(at: CGPoint(x: 22, y: 13))
    }
}

/// a film / series card: poster, title, a progress line when started
final class PosterCell: UICollectionViewCell {
    static let id = "poster"
    let img = UIImageView()
    let title = UILabel()
    let meta = UILabel()
    let bar = UIView(), barFill = UIView()
    let badge = PadLabel()
    private var barW: NSLayoutConstraint!
    override init(frame: CGRect) {
        super.init(frame: frame)
        img.contentMode = .scaleAspectFill; img.clipsToBounds = true; img.layer.cornerRadius = 10; img.backgroundColor = Theme.s1
        img.layer.borderWidth = 0.5; img.layer.borderColor = Theme.line.cgColor
        title.font = Theme.font(13, .semibold); title.textColor = Theme.tx; title.numberOfLines = 2
        meta.font = Theme.font(11, .medium); meta.textColor = Theme.tx3
        bar.backgroundColor = UIColor(white: 1, alpha: 0.18); bar.layer.cornerRadius = 1.5; bar.clipsToBounds = true
        barFill.backgroundColor = Theme.acc
        badge.pad = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        badge.font = Theme.font(10, .heavy); badge.textColor = Theme.onAcc; badge.backgroundColor = Theme.acc; badge.layer.cornerRadius = 6; badge.clipsToBounds = true
        [img, title, meta, bar, badge].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview($0) }
        barFill.translatesAutoresizingMaskIntoConstraints = false; bar.addSubview(barFill)
        barW = barFill.widthAnchor.constraint(equalTo: bar.widthAnchor, multiplier: 0)
        NSLayoutConstraint.activate([
            img.topAnchor.constraint(equalTo: contentView.topAnchor), img.leadingAnchor.constraint(equalTo: contentView.leadingAnchor),
            img.trailingAnchor.constraint(equalTo: contentView.trailingAnchor), img.heightAnchor.constraint(equalTo: img.widthAnchor, multiplier: 1.5),
            bar.leadingAnchor.constraint(equalTo: img.leadingAnchor, constant: 8), bar.trailingAnchor.constraint(equalTo: img.trailingAnchor, constant: -8),
            bar.bottomAnchor.constraint(equalTo: img.bottomAnchor, constant: -8), bar.heightAnchor.constraint(equalToConstant: 3),
            barFill.leadingAnchor.constraint(equalTo: bar.leadingAnchor), barFill.topAnchor.constraint(equalTo: bar.topAnchor), barFill.bottomAnchor.constraint(equalTo: bar.bottomAnchor), barW,
            badge.topAnchor.constraint(equalTo: img.topAnchor, constant: 6), badge.leadingAnchor.constraint(equalTo: img.leadingAnchor, constant: 6),
            title.topAnchor.constraint(equalTo: img.bottomAnchor, constant: 6), title.leadingAnchor.constraint(equalTo: contentView.leadingAnchor), title.trailingAnchor.constraint(equalTo: contentView.trailingAnchor),
            meta.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 1), meta.bottomAnchor.constraint(lessThanOrEqualTo: contentView.bottomAnchor), meta.leadingAnchor.constraint(equalTo: contentView.leadingAnchor), meta.trailingAnchor.constraint(equalTo: contentView.trailingAnchor)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    func set(_ it: Item, progress: Double? = nil, meta m: String? = nil) {
        title.text = it.n
        meta.text = m ?? [it.y, it.r > 0 ? String(format: "★ %.1f", it.r) : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        Img.shared.load(Img.logoKey(it), into: img, placeholder: Ph.poster(it.n))
        let p = progress ?? 0
        bar.isHidden = p <= 0.01
        barW.isActive = false
        barW = barFill.widthAnchor.constraint(equalTo: bar.widthAnchor, multiplier: CGFloat(min(1, max(0.001, p))))
        barW.isActive = true
        badge.isHidden = true
    }
    override func prepareForReuse() { super.prepareForReuse(); img.image = nil; img.accessibilityIdentifier = nil }
    override var isHighlighted: Bool { didSet { UIView.animate(withDuration: 0.15) { self.transform = self.isHighlighted ? CGAffineTransform(scaleX: 0.96, y: 0.96) : .identity } } }
}

/// a header over a row: title, and «see all» when it leads somewhere
final class HeadView: UICollectionReusableView {
    static let id = "head"
    let label = UILabel()
    let more = UIButton(type: .system)
    var onMore: (() -> Void)?
    override init(frame: CGRect) {
        super.init(frame: frame)
        label.font = Theme.font(19, .heavy); label.textColor = Theme.tx
        more.titleLabel?.font = Theme.font(13, .semibold); more.tintColor = Theme.acc
        more.addTarget(self, action: #selector(tap), for: .touchUpInside)
        [label, more].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; addSubview($0) }
        NSLayoutConstraint.activate([
            label.leadingAnchor.constraint(equalTo: leadingAnchor), label.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
            more.trailingAnchor.constraint(equalTo: trailingAnchor), more.centerYAnchor.constraint(equalTo: label.centerYAnchor)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func tap() { onMore?() }
}

/// a category pill (with a small sign in front when the screen gives one)
final class ChipCell: UICollectionViewCell {
    static let id = "chip"
    let label = UILabel()
    let icon = UIImageView()
    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.layer.cornerRadius = 16; contentView.backgroundColor = Theme.s1
        contentView.layer.borderWidth = 1; contentView.layer.borderColor = Theme.line.cgColor
        label.font = Theme.font(13, .semibold); label.textColor = Theme.tx2
        icon.contentMode = .scaleAspectFit; icon.isHidden = true
        let st = UIStackView(arrangedSubviews: [icon, label]); st.axis = .horizontal; st.spacing = 6; st.alignment = .center
        st.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview(st)
        NSLayoutConstraint.activate([
            st.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 14), st.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -14),
            st.centerYAnchor.constraint(equalTo: contentView.centerYAnchor), contentView.heightAnchor.constraint(equalToConstant: 32),
            icon.widthAnchor.constraint(equalToConstant: 15).withPriority(UILayoutPriority(999)), icon.heightAnchor.constraint(equalToConstant: 15)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    func set(_ s: String, on: Bool, icon sym: String? = nil) {
        label.text = s
        label.textColor = on ? Theme.onAcc : Theme.tx2
        contentView.backgroundColor = on ? Theme.acc : Theme.s1
        contentView.layer.borderColor = (on ? Theme.acc : Theme.line).cgColor
        let im = sym.flatMap { UIImage(systemName: $0, withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold)) }
        icon.image = im; icon.isHidden = im == nil
        icon.tintColor = on ? Theme.onAcc : Theme.acc
    }
}

/// a horizontal row of category pills
final class Chips: UIView, UICollectionViewDataSource, UICollectionViewDelegate {
    var names: [String] = [] { didSet { cv.reloadData() } }
    /// optional SF Symbols, one per name (live categories); empty = text only
    var icons: [String?] = [] { didSet { cv.reloadData() } }
    var selected = 0 { didSet { cv.reloadData() } }
    var onPick: ((Int) -> Void)?
    private let cv: UICollectionView
    override init(frame: CGRect) {
        let l = UICollectionViewFlowLayout()
        l.scrollDirection = .horizontal; l.estimatedItemSize = CGSize(width: 90, height: 32); l.minimumInteritemSpacing = 8; l.minimumLineSpacing = 8
        l.sectionInset = UIEdgeInsets(top: 6, left: 16, bottom: 6, right: 16)
        cv = UICollectionView(frame: .zero, collectionViewLayout: l)
        super.init(frame: frame)
        cv.backgroundColor = .clear; cv.showsHorizontalScrollIndicator = false
        cv.register(ChipCell.self, forCellWithReuseIdentifier: ChipCell.id)
        cv.dataSource = self; cv.delegate = self
        cv.translatesAutoresizingMaskIntoConstraints = false; addSubview(cv)
        NSLayoutConstraint.activate([cv.topAnchor.constraint(equalTo: topAnchor), cv.bottomAnchor.constraint(equalTo: bottomAnchor), cv.leadingAnchor.constraint(equalTo: leadingAnchor), cv.trailingAnchor.constraint(equalTo: trailingAnchor), heightAnchor.constraint(equalToConstant: 46)])
    }
    required init?(coder: NSCoder) { fatalError() }
    func collectionView(_ c: UICollectionView, numberOfItemsInSection s: Int) -> Int { names.count }
    func collectionView(_ c: UICollectionView, cellForItemAt ip: IndexPath) -> UICollectionViewCell {
        let cell = c.dequeueReusableCell(withReuseIdentifier: ChipCell.id, for: ip) as! ChipCell
        cell.set(names[ip.item], on: ip.item == selected, icon: ip.item < icons.count ? icons[ip.item] : nil); return cell
    }
    func collectionView(_ c: UICollectionView, didSelectItemAt ip: IndexPath) {
        selected = ip.item
        c.scrollToItem(at: ip, at: .centeredHorizontally, animated: true)
        onPick?(ip.item)
    }
}

/// «loading…», «nothing here», or an error with «retry»
final class StateView: UIView {
    private let spin = UIActivityIndicatorView(style: .medium)
    private let label = UILabel()
    private let btn = UIButton(type: .system)
    var onRetry: (() -> Void)?
    override init(frame: CGRect) {
        super.init(frame: frame)
        spin.color = Theme.acc
        label.font = Theme.font(15, .medium); label.textColor = Theme.tx2; label.numberOfLines = 0; label.textAlignment = .center
        btn.setTitle(L.t("retry"), for: .normal); btn.titleLabel?.font = Theme.font(15, .bold); btn.tintColor = Theme.onAcc
        btn.backgroundColor = Theme.acc; btn.layer.cornerRadius = 12; btn.contentEdgeInsets = UIEdgeInsets(top: 10, left: 22, bottom: 10, right: 22)
        btn.addTarget(self, action: #selector(retry), for: .touchUpInside)
        let st = UIStackView(arrangedSubviews: [spin, label, btn]); st.axis = .vertical; st.alignment = .center; st.spacing = 14
        st.translatesAutoresizingMaskIntoConstraints = false; addSubview(st)
        NSLayoutConstraint.activate([st.centerXAnchor.constraint(equalTo: centerXAnchor), st.centerYAnchor.constraint(equalTo: centerYAnchor), st.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -48)])
        isUserInteractionEnabled = true
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func retry() { onRetry?() }
    func loading() { isHidden = false; spin.startAnimating(); label.text = L.t("loading"); btn.isHidden = true }
    func empty(_ s: String? = nil) { isHidden = false; spin.stopAnimating(); label.text = s ?? L.t("empty"); btn.isHidden = true }
    func failed(_ s: String) { isHidden = false; spin.stopAnimating(); label.text = s; btn.isHidden = onRetry == nil }
    func hide() { isHidden = true; spin.stopAnimating() }
}

/// a filled button in the app's colour (or a quiet one)
func pill(_ title: String, icon: String?, filled: Bool) -> UIButton {
    let b = UIButton(type: .system)
    b.setTitle(" " + title + " ", for: .normal)
    if let i = icon { b.setImage(UIImage(systemName: i, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)), for: .normal) }
    b.titleLabel?.font = Theme.font(15, .bold)
    b.tintColor = filled ? Theme.onAcc : Theme.tx
    b.backgroundColor = filled ? Theme.acc : Theme.s2
    b.layer.cornerRadius = 12
    b.contentEdgeInsets = UIEdgeInsets(top: 12, left: 16, bottom: 12, right: 16)
    return b
}

/// grid layout: as many poster columns as fit (3 on a phone)
func gridLayout() -> UICollectionViewCompositionalLayout {
    UICollectionViewCompositionalLayout { _, env in
        let w = env.container.effectiveContentSize.width
        let cols = max(3, Int((w - 32) / 150))
        let item = NSCollectionLayoutItem(layoutSize: NSCollectionLayoutSize(widthDimension: .fractionalWidth(1.0 / CGFloat(cols)), heightDimension: .estimated(260)))
        item.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 5, bottom: 14, trailing: 5)
        let g = NSCollectionLayoutGroup.horizontal(layoutSize: NSCollectionLayoutSize(widthDimension: .fractionalWidth(1), heightDimension: .estimated(260)), subitem: item, count: cols)
        let s = NSCollectionLayoutSection(group: g)
        s.contentInsets = NSDirectionalEdgeInsets(top: 8, leading: 11, bottom: 24, trailing: 11)
        return s
    }
}

/// opens the screen of a title
func openItem(_ it: Item, from vc: UIViewController) {
    // an M3U list has no film / series pages: its titles are single files, played straight away
    if Api.kind == "m3u", it.type != "live" { var m = it; m.type = "vod"; Play.movie(m); return }
    switch it.type {
    case "series": vc.navigationController?.pushViewController(SeriesVC(it), animated: true)
    case "live": Play.live([it], index: 0)
    default: vc.navigationController?.pushViewController(MovieVC(it), animated: true)
    }
}

func searchButton(_ vc: UIViewController) -> UIBarButtonItem {
    UIBarButtonItem(image: UIImage(systemName: "magnifyingglass"), primaryAction: UIAction { [weak vc] _ in
        vc?.navigationController?.pushViewController(SearchVC(), animated: true)
    })
}
