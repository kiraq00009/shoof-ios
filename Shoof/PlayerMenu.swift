import UIKit

/* ═══════════ the player's own menu (like the website's and Android's): a dark rounded panel from the side in landscape,
   from the bottom upright; rows with a sign, the name and the value now; a row opens its list inside the same panel
   (a back arrow, a check on the choice now); a tap outside or a swipe closes it ═══════════ */

/// one line of the menu
struct PRow {
    enum Kind {
        case link        // opens a list (its action pushes the page); a chevron
        case option      // a choice: done, then back to the page before (or closed); a check when on
        case toggle      // a switch: done, the page painted again
        case stay        // done, the page painted again (a timing nudge)
        case action      // the menu closes, then it is done (a file picker, another player)
        case info        // a fact, not a button
    }
    var kind: Kind
    var title: String
    var value: String = ""
    var icon: String? = nil
    var on = false
    var act: (() -> Void)? = nil
}

/// one page: its rows are made again each time it shows, so the values are always the ones now
struct PPage {
    var title: String
    var make: () -> [PRow]
    /// something of its own over the rows (the channel number pad)
    var top: (() -> UIView)? = nil
}

final class PMenu: UIView {
    private let rtl: Bool
    private let dim = UIView()
    private let panel = UIView()
    private let blur = UIVisualEffectView(effect: UIBlurEffect(style: .dark))
    private let head = UIView(), backB = UIButton(type: .system), titleL = UILabel(), closeB = UIButton(type: .system)
    private let scroll = UIScrollView(), list = UIStackView()
    private var pages: [PPage] = []
    private var closing = false, shown = false
    private let gate = PanGate()
    var onClose: (() -> Void)?
    /// landscape: the panel comes from the side; upright: from the bottom
    private var side: Bool { bounds.width > bounds.height }
    private static let headH: CGFloat = 54

    init(rtl: Bool) {
        self.rtl = rtl
        super.init(frame: .zero)
        semanticContentAttribute = rtl ? .forceRightToLeft : .forceLeftToRight
        dim.backgroundColor = UIColor.black.withAlphaComponent(0.38); dim.alpha = 0
        dim.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(dimTap)))
        addSubview(dim)
        panel.backgroundColor = UIColor(red: 0.07, green: 0.07, blue: 0.078, alpha: 0.9)
        panel.layer.cornerRadius = 20; panel.layer.borderWidth = 1; panel.layer.borderColor = UIColor(white: 1, alpha: 0.09).cgColor
        panel.clipsToBounds = true
        panel.accessibilityViewIsModal = true
        blur.frame = panel.bounds; blur.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        panel.addSubview(blur)
        addSubview(panel)

        // the head: back (inside a list), the title, close
        let bconf = UIImage.SymbolConfiguration(pointSize: 17, weight: .bold)
        backB.setImage(UIImage(systemName: rtl ? "chevron.right" : "chevron.left", withConfiguration: bconf), for: .normal)
        backB.tintColor = .white; backB.accessibilityLabel = L.t("back")
        backB.addTarget(self, action: #selector(backTap), for: .touchUpInside)
        closeB.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .bold)), for: .normal)
        closeB.tintColor = UIColor(white: 1, alpha: 0.7); closeB.accessibilityLabel = L.t("close")
        closeB.backgroundColor = UIColor(white: 1, alpha: 0.1); closeB.layer.cornerRadius = 15
        closeB.addTarget(self, action: #selector(closeTap), for: .touchUpInside)
        titleL.font = .systemFont(ofSize: 17, weight: .heavy); titleL.textColor = .white
        titleL.textAlignment = rtl ? .right : .left
        let line = UIView(); line.backgroundColor = UIColor(white: 1, alpha: 0.08)
        [backB, titleL, closeB, line].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; head.addSubview($0) }
        head.semanticContentAttribute = semanticContentAttribute
        head.translatesAutoresizingMaskIntoConstraints = false; panel.addSubview(head)

        list.axis = .vertical; list.spacing = 2
        list.isLayoutMarginsRelativeArrangement = true; list.layoutMargins = UIEdgeInsets(top: 6, left: 8, bottom: 10, right: 8)
        list.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(list); scroll.alwaysBounceVertical = false; scroll.showsVerticalScrollIndicator = true
        scroll.indicatorStyle = .white
        scroll.translatesAutoresizingMaskIntoConstraints = false; panel.addSubview(scroll)
        NSLayoutConstraint.activate([
            head.topAnchor.constraint(equalTo: panel.topAnchor), head.leadingAnchor.constraint(equalTo: panel.leadingAnchor),
            head.trailingAnchor.constraint(equalTo: panel.trailingAnchor), head.heightAnchor.constraint(equalToConstant: PMenu.headH),
            backB.leadingAnchor.constraint(equalTo: head.leadingAnchor, constant: 6), backB.centerYAnchor.constraint(equalTo: head.centerYAnchor),
            backB.widthAnchor.constraint(equalToConstant: 40), backB.heightAnchor.constraint(equalToConstant: 44),
            titleL.leadingAnchor.constraint(equalTo: backB.trailingAnchor, constant: 2), titleL.centerYAnchor.constraint(equalTo: head.centerYAnchor),
            titleL.trailingAnchor.constraint(lessThanOrEqualTo: closeB.leadingAnchor, constant: -10),
            closeB.trailingAnchor.constraint(equalTo: head.trailingAnchor, constant: -14), closeB.centerYAnchor.constraint(equalTo: head.centerYAnchor),
            closeB.widthAnchor.constraint(equalToConstant: 30), closeB.heightAnchor.constraint(equalToConstant: 30),
            line.leadingAnchor.constraint(equalTo: head.leadingAnchor), line.trailingAnchor.constraint(equalTo: head.trailingAnchor),
            line.bottomAnchor.constraint(equalTo: head.bottomAnchor), line.heightAnchor.constraint(equalToConstant: 1),
            scroll.topAnchor.constraint(equalTo: head.bottomAnchor), scroll.leadingAnchor.constraint(equalTo: panel.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: panel.trailingAnchor), scroll.bottomAnchor.constraint(equalTo: panel.bottomAnchor),
            list.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor), list.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            list.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor), list.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            list.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor)
        ])
        // a swipe towards the panel's own edge closes it (sideways in landscape, down when upright)
        let pan = UIPanGestureRecognizer(target: self, action: #selector(panned(_:)))
        gate.ok = { [weak self] g in self?.panMayBegin(g) ?? false }
        pan.delegate = gate
        panel.addGestureRecognizer(pan)
    }
    required init?(coder: NSCoder) { fatalError() }

    /* ── the panel's place: the side in landscape, the bottom upright ── */
    private var panelSize: CGSize {
        let b = bounds, sa = safeAreaInsets
        let w: CGFloat = side ? min(380, max(300, b.width * 0.42)) : min(b.width - 16, 560)
        list.layoutIfNeeded()
        let need = list.systemLayoutSizeFitting(CGSize(width: w, height: UIView.layoutFittingCompressedSize.height),
                                                withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
        let maxH = side ? b.height - sa.top - sa.bottom - 24 : b.height * 0.72
        let extra: CGFloat = side ? 0 : max(sa.bottom, 8)
        return CGSize(width: w, height: max(120, min(maxH, PMenu.headH + need + extra)))
    }
    private func place() {
        let b = bounds, sa = safeAreaInsets, s = panelSize
        let x: CGFloat, y: CGFloat
        if side {
            x = rtl ? sa.left + 12 : b.width - sa.right - 12 - s.width
            y = max(sa.top + 12, (b.height - s.height) / 2)
        } else {
            x = (b.width - s.width) / 2
            y = b.height - s.height - 8
        }
        panel.bounds = CGRect(origin: .zero, size: s)          // bounds and centre: the slide uses the transform
        panel.center = CGPoint(x: x + s.width / 2, y: y + s.height / 2)
        scroll.contentInset.bottom = side ? 0 : max(sa.bottom, 8)
    }
    private var hiddenShift: CGAffineTransform {
        let s = panel.bounds.size
        if side { return CGAffineTransform(translationX: rtl ? -(s.width + 40) : s.width + 40, y: 0) }
        return CGAffineTransform(translationX: 0, y: s.height + 40)
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        dim.frame = bounds
        if !closing { place() }
    }

    /* ── pages ── */
    func open(_ p: PPage) {
        pages = [p]; render()
        setNeedsLayout(); layoutIfNeeded()
        panel.transform = hiddenShift
        UIView.animate(withDuration: 0.28, delay: 0, usingSpringWithDamping: 0.92, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.panel.transform = .identity; self.dim.alpha = 1
        } completion: { _ in self.shown = true }
        UIAccessibility.post(notification: .screenChanged, argument: titleL)
    }
    func push(_ p: PPage) { pages.append(p); render(slide: 1) }
    func pop() { guard pages.count > 1 else { close(); return }; pages.removeLast(); render(slide: -1) }
    /// the page now made again (a switch moved, a timing nudged)
    func refresh() { render() }
    private func render(slide: CGFloat = 0) {
        guard let p = pages.last else { return }
        titleL.text = p.title
        backB.isHidden = pages.count < 2
        list.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if let t = p.top { list.addArrangedSubview(t()) }
        for r in p.make() { list.addArrangedSubview(rowView(r)) }
        scroll.setContentOffset(CGPoint(x: 0, y: -scroll.adjustedContentInset.top), animated: false)
        guard window != nil else { return }
        if slide != 0 && !UIAccessibility.isReduceMotionEnabled {
            let dir: CGFloat = (rtl ? -1 : 1) * slide
            list.transform = CGAffineTransform(translationX: 40 * dir, y: 0); list.alpha = 0
            UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) {
                self.list.transform = .identity; self.list.alpha = 1
                self.place()
            }
        } else {
            UIView.animate(withDuration: 0.18, delay: 0, options: [.allowUserInteraction]) { self.place() }
        }
    }
    private func tapped(_ r: PRow) {
        switch r.kind {
        case .link: r.act?()
        case .option: r.act?(); if superview != nil && !closing { if pages.count > 1 { pop() } else { close() } }
        case .toggle, .stay: r.act?(); if superview != nil && !closing { refresh() }
        case .action: let a = r.act; close(); a?()
        case .info: break
        }
    }
    func close() {
        guard !closing else { return }
        closing = true
        UIView.animate(withDuration: 0.22, delay: 0, options: [.curveEaseIn]) {
            self.panel.transform = self.hiddenShift; self.dim.alpha = 0
        } completion: { _ in
            self.removeFromSuperview()
            self.onClose?()
        }
    }
    @objc private func dimTap() { close() }
    @objc private func closeTap() { close() }
    @objc private func backTap() { pop() }

    /* ── swipe to close ── */
    private func panMayBegin(_ g: UIPanGestureRecognizer) -> Bool {
        let v = g.velocity(in: self)
        if side { return abs(v.x) > abs(v.y) && (rtl ? v.x < 0 : v.x > 0) }
        return v.y > abs(v.x) && scroll.contentOffset.y <= -scroll.adjustedContentInset.top + 1
    }
    @objc private func panned(_ g: UIPanGestureRecognizer) {
        let t = g.translation(in: self), v = g.velocity(in: self)
        let d: CGFloat = side ? (rtl ? -t.x : t.x) : t.y, sp: CGFloat = side ? (rtl ? -v.x : v.x) : v.y
        switch g.state {
        case .changed:
            let m = max(0, d)
            panel.transform = side ? CGAffineTransform(translationX: rtl ? -m : m, y: 0) : CGAffineTransform(translationX: 0, y: m)
        case .ended, .cancelled, .failed:
            if g.state == .ended && (d > 90 || sp > 700) { close() }
            else { UIView.animate(withDuration: 0.2) { self.panel.transform = .identity } }
        default: break
        }
    }

    /* ── one row ── */
    private func rowView(_ r: PRow) -> UIView {
        let c = PRowView()
        c.isUserInteractionEnabled = r.kind != .info
        c.tap = { [weak self] in self?.tapped(r) }
        let st = UIStackView(); st.axis = .horizontal; st.alignment = .center; st.spacing = 12
        st.semanticContentAttribute = semanticContentAttribute; st.isUserInteractionEnabled = false
        st.translatesAutoresizingMaskIntoConstraints = false
        c.addSubview(st)
        let acc = UIColor(red: 1, green: 0.54, blue: 0.07, alpha: 1)
        // the front: a check slot for a choice, the row's sign otherwise
        if r.kind == .option {
            let ck = UIImageView(image: UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold)))
            ck.tintColor = acc; ck.contentMode = .center; ck.alpha = r.on ? 1 : 0
            ck.widthAnchor.constraint(equalToConstant: 22).isActive = true
            st.addArrangedSubview(ck)
        } else if let i = r.icon {
            let box = UIView(); box.backgroundColor = UIColor(white: 1, alpha: 0.08); box.layer.cornerRadius = 9
            let im = UIImageView(image: UIImage(systemName: i, withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold)))
            im.tintColor = acc; im.contentMode = .center
            im.translatesAutoresizingMaskIntoConstraints = false; box.addSubview(im)
            NSLayoutConstraint.activate([box.widthAnchor.constraint(equalToConstant: 32), box.heightAnchor.constraint(equalToConstant: 32),
                                         im.centerXAnchor.constraint(equalTo: box.centerXAnchor), im.centerYAnchor.constraint(equalTo: box.centerYAnchor)])
            st.addArrangedSubview(box)
        }
        let t = UILabel(); t.text = r.title; t.numberOfLines = 2; t.textAlignment = rtl ? .right : .left
        t.font = .systemFont(ofSize: 15, weight: r.kind == .option && r.on ? .bold : .semibold)
        t.textColor = r.kind == .info ? UIColor(white: 1, alpha: 0.62) : .white
        t.setContentHuggingPriority(.defaultLow, for: .horizontal); t.setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
        st.addArrangedSubview(t)
        if !r.value.isEmpty {
            let v = UILabel(); v.text = r.value; v.numberOfLines = r.kind == .info ? 2 : 1; v.textAlignment = rtl ? .left : .right
            v.font = .systemFont(ofSize: 14, weight: r.kind == .info ? .semibold : .medium)
            v.textColor = r.kind == .link ? acc : r.kind == .info ? .white : UIColor(white: 1, alpha: 0.55)
            v.setContentHuggingPriority(.required, for: .horizontal); v.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            st.addArrangedSubview(v)
        }
        switch r.kind {
        case .link:
            let ch = UIImageView(image: UIImage(systemName: rtl ? "chevron.left" : "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold)))
            ch.tintColor = UIColor(white: 1, alpha: 0.4); ch.contentMode = .center
            ch.widthAnchor.constraint(equalToConstant: 12).isActive = true
            st.addArrangedSubview(ch)
        case .toggle:
            let sw = UISwitch(); sw.isOn = r.on; sw.onTintColor = acc; sw.isUserInteractionEnabled = false
            st.addArrangedSubview(sw)
        default: break
        }
        NSLayoutConstraint.activate([
            st.leadingAnchor.constraint(equalTo: c.leadingAnchor, constant: 10), st.trailingAnchor.constraint(equalTo: c.trailingAnchor, constant: -12),
            st.topAnchor.constraint(equalTo: c.topAnchor, constant: 8), st.bottomAnchor.constraint(equalTo: c.bottomAnchor, constant: -8),
            c.heightAnchor.constraint(greaterThanOrEqualToConstant: 50)
        ])
        if r.kind == .option && r.on { c.backgroundColor = acc.withAlphaComponent(0.12); c.rest = c.backgroundColor }
        c.isAccessibilityElement = true
        c.accessibilityLabel = r.value.isEmpty ? r.title : r.title + ", " + r.value
        var tr: UIAccessibilityTraits = r.kind == .info ? .staticText : .button
        if r.on { tr.insert(.selected) }
        c.accessibilityTraits = tr
        return c
    }
}

/// a row that lights while pressed
private final class PRowView: UIControl {
    var tap: (() -> Void)?
    var rest: UIColor? = nil
    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 12
        addTarget(self, action: #selector(fire), for: .touchUpInside)
    }
    required init?(coder: NSCoder) { fatalError() }
    override var isHighlighted: Bool { didSet { backgroundColor = isHighlighted ? UIColor(white: 1, alpha: 0.1) : rest } }
    @objc private func fire() { tap?() }
}

/// lets the swipe start only in the closing direction (the list keeps its own scrolling)
private final class PanGate: NSObject, UIGestureRecognizerDelegate {
    var ok: (UIPanGestureRecognizer) -> Bool = { _ in true }
    func gestureRecognizerShouldBegin(_ g: UIGestureRecognizer) -> Bool {
        guard let p = g as? UIPanGestureRecognizer else { return true }
        return ok(p)
    }
}
