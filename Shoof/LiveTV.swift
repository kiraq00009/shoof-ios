import UIKit
import MobileVLCKit

/* ═══════════ live TV: the picture on top (the account's one line: never a second stream), the channel's line and
   three guide cards (before / now / next), the categories, the channels; on a wide iPad, three columns ═══════════ */

private func liveRx(_ p: String) -> NSRegularExpression { try! NSRegularExpression(pattern: p, options: [.caseInsensitive]) }
/// a small sign for a category, from words in its own name (nothing is made up: no match, the plain TV sign)
private let catSigns: [(NSRegularExpression, String)] = [
    (liveRx("(sport|رياض|bein|ssc|alkass|kass|dazn|espn|eurosport|bundesliga|premier|liga|f1\\b|ufc|wwe|deportes|sky sport|tnt sport|football|soccer|كرة)"), "sportscourt"),
    (liveRx("(news|أخبار|اخبار|jazeera|cnn|bbc news|noticias|nachrichten|notizie)"), "newspaper"),
    (liveRx("(kids|أطفال|اطفال|cartoon|baby|kinder|spacetoon|disney|nick|كرتون)"), "face.smiling"),
    (liveRx("(document|doku|discovery|nat ?geo|وثائق|history|animal)"), "binoculars"),
    (liveRx("(islam|quran|قرآن|القرآن|religio|christian|ديني|إسلام)"), "moon.stars"),
    (liveRx("(music|musica|tarab|طرب|أغاني|اغاني|mtv|radio|راديو)"), "music.note"),
    (liveRx("(cinema|movie|film|kino|سينما|أفلام|افلام|aflam)"), "film"),
    (liveRx("(series|drama|مسلسل|دراما)"), "tv"),
    (liveRx("(entertain|منوع|ترفيه|variety|general|عامة)"), "theatermasks")]
private func catSign(_ id: String, _ name: String) -> String {
    if id == "~fav" { return "heart.fill" }
    if id == "~rec" { return "clock.arrow.circlepath" }
    if id.isEmpty { return "square.grid.2x2" }
    for (r, s) in catSigns where r.firstMatch(in: name, range: NSRange(name.startIndex..., in: name)) != nil { return s }
    return "dot.radiowaves.left.and.right"
}
private let kindSigns: [String: String] = ["ar": "globe", "sp": "sportscourt", "nw": "newspaper", "kd": "face.smiling", "mv": "film", "dc": "binoculars", "rl": "moon.stars", "mu": "music.note"]
private func msOf(_ a: Any?) -> Double { (a as? NSNumber)?.doubleValue ?? Double(Eps.str(a)) ?? 0 }

/// the picture over the channel list. It plays only after a tap on a channel, and lets the line go as soon as
/// the full player opens, the tab is left or the app goes to the background (one connection: never two streams).
final class LivePreview: UIView, UIGestureRecognizerDelegate {
    static weak var shared: LivePreview?
    /// a preview is using the line now
    static var active: Bool { shared?.playing == true }
    /// another player is about to open: this one stops first. A streamed title takes the downloads' hold over
    /// (they must not start in between); a downloaded file does not hold them, so they are let go
    static func stopAll(local: Bool) {
        guard let p = shared, p.playing else { return }
        if local { p.stop(clear: false) } else { p.handOff() }
    }

    private let player = VLCMediaPlayer()
    private let video = UIView(), catcher = UIView(), controls = UIView()
    private let spin = UIActivityIndicatorView(style: .medium)
    private let msg = UILabel(), hint = UILabel(), liveTag = PadLabel()
    private let bigPlay = UIButton(type: .system)
    private let pauseB = UIButton(type: .system), fullB = UIButton(type: .system), stopB = UIButton(type: .system)
    private var urls: [String] = [], u = 0, ua = ""
    private var worked = false, openedAt = Date(), lastT: Int32 = -1, hideAt = Date()
    private var lastState: VLCMediaPlayerState = .stopped
    private var timer: Timer?
    private var req = 0
    private var held = false
    /* live pause on the one stream (VLC timeshift), how far behind live (measured), the stall guard */
    private let goLiveB = UIButton(type: .system)
    private var userPaused = false, pausedAt: Date?, lvDropped = false
    private var lvBehind: Double = 0, lvLastWall: Date?, lvLastT: Int32 = -1
    private var wdT: Int32 = -1, wdAt = Date(), wdNudged = false, healHits: [Date] = []
    private(set) var playing = false
    /// the last channel asked for could not be opened here (the full player has more ways: it is offered next)
    private(set) var didFail = false
    private(set) var ch: Item?
    var onFull: (() -> Void)?
    var onClear: (() -> Void)?
    var onChange: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black; layer.cornerRadius = 14; clipsToBounds = true
        layer.borderWidth = 1; layer.borderColor = Theme.line.cgColor
        [video, catcher].forEach { $0.frame = bounds; $0.autoresizingMask = [.flexibleWidth, .flexibleHeight]; addSubview($0) }
        video.isUserInteractionEnabled = false; video.backgroundColor = .black; video.isHidden = true
        player.drawable = video
        catcher.backgroundColor = .clear
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped)); tap.delegate = self
        let dbl = UITapGestureRecognizer(target: self, action: #selector(doubleTapped)); dbl.numberOfTapsRequired = 2; dbl.delegate = self
        tap.require(toFail: dbl)
        catcher.addGestureRecognizer(tap); catcher.addGestureRecognizer(dbl)

        hint.text = L.t("ap_pick"); hint.font = Theme.font(15, .semibold); hint.textColor = Theme.tx2; hint.numberOfLines = 0; hint.textAlignment = .center
        msg.font = Theme.font(13, .semibold); msg.textColor = .white; msg.numberOfLines = 0; msg.textAlignment = .center; msg.isHidden = true
        spin.color = .white; spin.hidesWhenStopped = true
        liveTag.text = L.t("live_badge"); liveTag.font = Theme.font(11, .heavy); liveTag.textColor = .white
        liveTag.backgroundColor = UIColor(red: 0.9, green: 0.16, blue: 0.13, alpha: 1); liveTag.layer.cornerRadius = 5; liveTag.clipsToBounds = true
        liveTag.pad = UIEdgeInsets(top: 3, left: 7, bottom: 3, right: 7); liveTag.isHidden = true
        let big = UIImage.SymbolConfiguration(pointSize: 52, weight: .regular)
        bigPlay.setImage(UIImage(systemName: "play.circle.fill", withConfiguration: big), for: .normal); bigPlay.tintColor = .white
        bigPlay.accessibilityLabel = L.t("play"); bigPlay.accessibilityIdentifier = "live.preview.play"; bigPlay.isHidden = true
        bigPlay.addTarget(self, action: #selector(replay), for: .touchUpInside)
        [hint, msg, spin, liveTag, bigPlay].forEach { $0.translatesAutoresizingMaskIntoConstraints = false; addSubview($0) }

        controls.frame = bounds; controls.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        controls.backgroundColor = UIColor.black.withAlphaComponent(0.32); controls.isHidden = true
        addSubview(controls)
        let ctap = UITapGestureRecognizer(target: self, action: #selector(tapped)); ctap.delegate = self; controls.addGestureRecognizer(ctap)
        let conf = UIImage.SymbolConfiguration(pointSize: 18, weight: .bold)
        pauseB.setImage(UIImage(systemName: "pause.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 28, weight: .bold)), for: .normal)
        fullB.setImage(UIImage(systemName: "arrow.up.left.and.arrow.down.right", withConfiguration: conf), for: .normal)
        stopB.setImage(UIImage(systemName: "xmark", withConfiguration: conf), for: .normal)
        pauseB.accessibilityLabel = L.t("pl_pause"); fullB.accessibilityLabel = L.t("tv_full"); stopB.accessibilityLabel = L.t("close")
        pauseB.accessibilityIdentifier = "live.preview.pause"; fullB.accessibilityIdentifier = "live.preview.full"; stopB.accessibilityIdentifier = "live.preview.stop"
        pauseB.addTarget(self, action: #selector(pauseTap), for: .touchUpInside)
        fullB.addTarget(self, action: #selector(fullTap), for: .touchUpInside)
        stopB.addTarget(self, action: #selector(stopTap), for: .touchUpInside)
        for b in [pauseB, fullB, stopB] {
            b.tintColor = .white; b.translatesAutoresizingMaskIntoConstraints = false; controls.addSubview(b)
            b.widthAnchor.constraint(equalToConstant: 44).isActive = true; b.heightAnchor.constraint(equalToConstant: 44).isActive = true
        }
        // behind the live point (after a pause or a stall): «Back to live −m:ss» in place of the LIVE tag
        goLiveB.titleLabel?.font = Theme.font(12, .heavy); goLiveB.tintColor = .white; goLiveB.setTitleColor(.white, for: .normal)
        goLiveB.backgroundColor = UIColor.black.withAlphaComponent(0.6); goLiveB.layer.cornerRadius = 12
        goLiveB.contentEdgeInsets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)
        goLiveB.accessibilityIdentifier = "live.preview.golive"; goLiveB.isHidden = true
        goLiveB.addTarget(self, action: #selector(goLiveTap), for: .touchUpInside)
        goLiveB.translatesAutoresizingMaskIntoConstraints = false; addSubview(goLiveB)
        NSLayoutConstraint.activate([
            goLiveB.topAnchor.constraint(equalTo: topAnchor, constant: 8), goLiveB.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 8),
            hint.centerXAnchor.constraint(equalTo: centerXAnchor), hint.centerYAnchor.constraint(equalTo: centerYAnchor),
            hint.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -40),
            msg.centerXAnchor.constraint(equalTo: centerXAnchor), msg.topAnchor.constraint(equalTo: bigPlay.bottomAnchor, constant: 6),
            msg.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -32),
            spin.centerXAnchor.constraint(equalTo: centerXAnchor), spin.centerYAnchor.constraint(equalTo: centerYAnchor),
            bigPlay.centerXAnchor.constraint(equalTo: centerXAnchor), bigPlay.centerYAnchor.constraint(equalTo: centerYAnchor, constant: -8),
            liveTag.topAnchor.constraint(equalTo: topAnchor, constant: 10), liveTag.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10),
            pauseB.centerXAnchor.constraint(equalTo: controls.centerXAnchor), pauseB.centerYAnchor.constraint(equalTo: controls.centerYAnchor),
            stopB.topAnchor.constraint(equalTo: controls.topAnchor, constant: 4), stopB.trailingAnchor.constraint(equalTo: controls.trailingAnchor, constant: -4),
            fullB.bottomAnchor.constraint(equalTo: controls.bottomAnchor, constant: -4), fullB.trailingAnchor.constraint(equalTo: controls.trailingAnchor, constant: -4)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(wentAway), name: UIApplication.didEnterBackgroundNotification, object: nil)
        LivePreview.shared = self
    }
    required init?(coder: NSCoder) { fatalError() }
    deinit { timer?.invalidate(); player.stop(); if held { Dl.shared.release() } }

    func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive t: UITouch) -> Bool {
        var v = t.view
        while let x = v { if x is UIControl { return false }; v = x.superview }
        return true
    }

    /// plays a channel here (its addresses come from the engine; a refused one moves to the next)
    func play(_ c: Item) {
        AppleVC.endPip()          // one stream per line: a film in the small window stops first
        stopMedia()
        req += 1; let my = req
        ch = c; playing = true; didFail = false; urls = []; u = 0; ua = ""; healHits = []
        if !held { held = true; Dl.shared.hold() }      // one line: the downloads wait while this plays
        msg.isHidden = true
        paint(); spin.startAnimating()
        onChange?()
        Api.call("/api/play?type=live&id=" + Api.q(c.id)) { [weak self] st, j in
            guard let s = self, s.req == my, s.playing else { return }
            let alts = ((j["alts"] as? [Any]) ?? []).compactMap { $0 as? String }.filter { !$0.isEmpty }
            if st != 200 || alts.isEmpty { s.failed(); return }
            s.ua = ((j["ua"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            s.urls = alts; s.u = 0
            s.open()
        }
    }
    private func open() {
        guard playing, urls.indices.contains(u), let raw = URL(string: urls[u]) else { failed(); return }
        let m = VLCMedia(url: SchemeHandler.relayed(raw))      // the same relay the full player's addresses take
        m.addOption(":network-caching=1500")
        m.addOption(":http-user-agent=" + (ua.isEmpty ? SchemeHandler.UA : ua))
        m.addOption(":http-reconnect")
        // pause: VLC keeps reading the same connection into timeshift files here and plays on from the paused second
        m.addOption(":input-timeshift-path=" + NSTemporaryDirectory())
        player.media = m
        player.play()
        worked = false; openedAt = Date(); lastT = -1; lastState = .opening
        userPaused = false; pausedAt = nil; lvDropped = false; lvBehind = 0; lvLastWall = nil; lvLastT = -1
        wdT = -1; wdAt = Date(); wdNudged = false
        paintPause(false); paintBehind()
        video.isHidden = false
        if timer == nil { timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() } }
    }
    private func tick() {
        guard playing else { return }
        let st = player.state, t = player.time.intValue
        let moving = t > 0 && lastT >= 0 && t != lastT
        if !worked && (moving || st == .playing) {
            worked = true; spin.stopAnimating(); msg.isHidden = true
            if urls.indices.contains(u) { Api.host?.js("window.__shoofWorked&&window.__shoofWorked(" + WebVC.jsString(urls[u]) + ")") }
        }
        if moving { spin.stopAnimating() }
        switch st {
        case .error:
            if lastState != .error { nextAddress() }
        case .ended, .stopped:
            if worked && !lvDropped && (lastState == .playing || lastState == .buffering) {      // the stream dropped: open it again
                let my = req
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                    guard let s = self, s.req == my, s.playing else { return }
                    s.open()
                }
            }
        default: break
        }
        lastState = st
        if !worked && msg.isHidden && Date().timeIntervalSince(openedAt) > 20 { nextAddress() }
        if !controls.isHidden && Date() > hideAt && !userPaused { setControls(false) }
        lastT = t
        guard playing else { return }       // a reopen above may have ended this preview
        lvTrack(t); paintBehind()
        stallGuard(st, t)
    }
    /// how far behind live, measured: the wall clock against the stream's clock (a pause or a stall adds to it)
    private func lvTrack(_ t: Int32) {
        let now = Date()
        defer { lvLastWall = now; lvLastT = t }
        guard worked, t >= 0, lvLastT >= 0, let w = lvLastWall else { return }
        let dw = now.timeIntervalSince(w), dt = Double(Int64(t) - Int64(lvLastT)) / 1000
        if dt < -1 { return }                                     // the stream's clock went back: not a delay
        if dt - dw > 5 && dt - dw > lvBehind + 5 { return }       // a discontinuity, not catching up
        lvBehind = max(0, lvBehind + dw - dt)
    }
    private func paintBehind() {
        let behind = playing && worked && (lvBehind > 12 || lvDropped)
        let x = max(0, Int(lvBehind.rounded())), m = x / 60, s = x % 60
        let title = behind ? L.t("go_live") + (lvBehind > 12 ? "  −" + String(format: "%d:%02d", m, s) : "") : nil
        if goLiveB.title(for: .normal) != title { UIView.performWithoutAnimation { goLiveB.setTitle(title, for: .normal); goLiveB.layoutIfNeeded() } }
        goLiveB.isHidden = !behind
        goLiveB.accessibilityLabel = L.t("go_live")
        liveTag.isHidden = !playing || behind
    }
    /// stall guard: stuck while it should play → a nudge at 4 s, the same channel again at live after 10 s;
    /// three in two minutes → the usual «didn't open» with its replay button
    private func stallGuard(_ st: VLCMediaPlayerState, _ t: Int32) {
        let now = Date()
        // a pause held 15 min: let the line go (the provider, the phone's storage); play opens it again at live
        if userPaused, !lvDropped, let p = pausedAt, now.timeIntervalSince(p) > 900 { lvDropped = true; player.stop(); paintBehind() }
        let wants = worked && !userPaused && !lvDropped && msg.isHidden && st != .paused && st != .stopped && st != .ended && st != .error
            && UIApplication.shared.applicationState == .active
        if !wants || abs(Int64(t) - Int64(wdT)) > 300 { wdT = t; wdAt = now; wdNudged = false; return }
        let stuck = now.timeIntervalSince(wdAt)
        if stuck >= 4 && !wdNudged { wdNudged = true; player.play() }
        guard stuck >= 10 else { return }
        healHits = healHits.filter { now.timeIntervalSince($0) < 120 }
        if healHits.count >= 3 { healHits = []; NSLog("shoof: preview 3 heals in 2 min"); failed(); return }
        healHits.append(now)
        NSLog("shoof: preview stall, reopening at live")
        open()
    }
    private func paintPause(_ paused: Bool) {
        pauseB.setImage(UIImage(systemName: paused ? "play.fill" : "pause.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 28, weight: .bold)), for: .normal)
        pauseB.accessibilityLabel = L.t(paused ? "play" : "pl_pause")
    }
    /// «Back to live»: the same one stream opened again at the live point (VLC closes the old connection first)
    @objc private func goLiveTap() { guard playing else { return }; open() }
    private func nextAddress() {
        u += 1
        if u < urls.count { open() } else { failed() }
    }
    private func failed() {
        stopMedia()
        playing = false; didFail = true
        if held { held = false; Dl.shared.release() }
        msg.text = L.t("ip_ch_fail"); msg.isHidden = false
        paint(); onChange?()
    }
    private func stopMedia() {
        req += 1
        timer?.invalidate(); timer = nil
        player.stop()
        spin.stopAnimating()
    }
    /// stops and frees the line; `clear` also forgets the channel (the ✕)
    func stop(clear: Bool) {
        let was = playing
        stopMedia()
        playing = false
        if held { held = false; Dl.shared.release() }
        if clear { ch = nil; msg.isHidden = true }
        paint()
        if was || clear { onChange?() }
    }
    /// the full player takes the line over: it holds the downloads itself, so they are not let go in between
    func handOff() {
        stopMedia()
        playing = false
        if held {
            held = false
            DispatchQueue.main.asyncAfter(deadline: .now() + 10) {     // the full player never came: the downloads go on
                if PlayerVC.current == nil && !(Api.host?.presentedViewController is PlayerVC) && !LivePreview.active { Dl.shared.release() }
            }
        }
        paint(); onChange?()
    }
    private func paint() {
        let has = ch != nil
        liveTag.isHidden = !playing
        if !playing { goLiveB.isHidden = true }
        bigPlay.isHidden = !has || playing
        hint.isHidden = has
        video.isHidden = !playing
        if !playing { setControls(false) }
    }
    private func setControls(_ on: Bool) {
        controls.isHidden = !on
        if on { hideAt = Date().addingTimeInterval(4); bringSubviewToFront(controls); bringSubviewToFront(goLiveB) }
    }
    @objc private func tapped() { if playing { setControls(controls.isHidden) } }
    @objc private func doubleTapped() { if playing { onFull?() } }
    @objc private func replay() { if let c = ch { play(c) } }
    @objc private func pauseTap() {
        if lvDropped { open(); hideAt = Date().addingTimeInterval(4); return }     // the long-paused stream was let go
        let was = player.isPlaying
        if was { player.pause() } else { player.play() }
        userPaused = was; pausedAt = was ? Date() : nil
        paintPause(was)
        hideAt = Date().addingTimeInterval(4)
    }
    @objc private func fullTap() { onFull?() }
    @objc private func stopTap() { stop(clear: true); onClear?() }
    @objc private func wentAway() { if playing { stop(clear: false) } }
}

/// one guide card: «Earlier» / «Now» (lit) / «Next», the hours and the programme; a tap only when it does something
final class EpgCard: UIControl {
    private let head = UILabel(), hours = UILabel(), prog = UILabel(), sign = UIImageView()
    private var act: (() -> Void)?
    override var isHighlighted: Bool { didSet { alpha = isHighlighted ? 0.7 : 1 } }
    override init(frame: CGRect) {
        super.init(frame: frame)
        layer.cornerRadius = 12; layer.borderWidth = 1; layer.borderColor = Theme.line.cgColor; backgroundColor = Theme.s1
        head.font = Theme.font(13, .heavy); head.numberOfLines = 1
        hours.font = UIFont.monospacedDigitSystemFont(ofSize: 12, weight: .semibold); hours.textColor = Theme.tx2; hours.adjustsFontSizeToFitWidth = true; hours.minimumScaleFactor = 0.8
        prog.font = Theme.font(12, .semibold); prog.textColor = Theme.tx; prog.numberOfLines = 2
        sign.contentMode = .scaleAspectFit; sign.tintColor = Theme.tx2
        let top = UIStackView(arrangedSubviews: [head, sign]); top.axis = .horizontal; top.alignment = .center; top.spacing = 4
        let col = UIStackView(arrangedSubviews: [top, hours, prog]); col.axis = .vertical; col.spacing = 3
        col.isUserInteractionEnabled = false
        col.translatesAutoresizingMaskIntoConstraints = false; addSubview(col)
        NSLayoutConstraint.activate([
            col.topAnchor.constraint(equalTo: topAnchor, constant: 9), col.bottomAnchor.constraint(lessThanOrEqualTo: bottomAnchor, constant: -9),
            col.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 10), col.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -10),
            sign.widthAnchor.constraint(equalToConstant: 15).withPriority(UILayoutPriority(999)), sign.heightAnchor.constraint(equalToConstant: 15),
            heightAnchor.constraint(greaterThanOrEqualToConstant: 80)
        ])
        addTarget(self, action: #selector(fire), for: .touchUpInside)
        isAccessibilityElement = true
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func fire() { act?() }
    func set(_ h: String, _ t: String, _ p: String, hot: Bool, sign s: String?, _ a: (() -> Void)?) {
        head.text = h; hours.text = t; prog.text = p
        head.textColor = hot ? Theme.acc : Theme.tx
        backgroundColor = hot ? Theme.acc.withAlphaComponent(0.16) : Theme.s1
        layer.borderColor = (hot ? Theme.acc : Theme.line).cgColor
        layer.borderWidth = hot ? 1.5 : 1
        let im = s.flatMap { UIImage(systemName: $0, withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold)) }
        sign.image = im; sign.isHidden = im == nil; sign.tintColor = hot ? Theme.acc : Theme.tx2
        act = a; isUserInteractionEnabled = a != nil
        accessibilityTraits = a != nil ? .button : .staticText
        accessibilityLabel = [h, t, p].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// a channel line: number, logo, name, «LIVE» on the one playing, the archive sign, the heart
final class LiveCell: UITableViewCell {
    static let id = "lch"
    private let card = UIView()
    let logo = UIImageView(), no = UILabel(), name = UILabel(), arch = UIImageView(), live = PadLabel(), heart = UIButton(type: .system)
    var onHeart: (() -> Void)?
    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        backgroundColor = .clear; contentView.backgroundColor = .clear; selectionStyle = .none
        card.backgroundColor = Theme.s1; card.layer.cornerRadius = 12; card.layer.borderWidth = 1; card.layer.borderColor = Theme.line.cgColor
        logo.contentMode = .scaleAspectFit; logo.backgroundColor = Theme.s2; logo.layer.cornerRadius = 8; logo.clipsToBounds = true
        no.font = UIFont.monospacedDigitSystemFont(ofSize: 11, weight: .bold); no.textColor = Theme.tx3; no.textAlignment = .center
        name.font = Theme.font(15, .semibold); name.textColor = Theme.tx; name.numberOfLines = 2
        arch.image = UIImage(systemName: "clock.arrow.circlepath"); arch.tintColor = Theme.tx3; arch.contentMode = .scaleAspectFit
        live.text = L.t("live_badge"); live.font = Theme.font(10, .heavy); live.textColor = .white
        live.backgroundColor = UIColor(red: 0.9, green: 0.16, blue: 0.13, alpha: 1); live.layer.cornerRadius = 5; live.clipsToBounds = true
        live.pad = UIEdgeInsets(top: 3, left: 6, bottom: 3, right: 6)
        heart.addTarget(self, action: #selector(heartTap), for: .touchUpInside)
        let row = UIStackView(arrangedSubviews: [no, logo, name, live, arch, heart]); row.axis = .horizontal; row.alignment = .center; row.spacing = 8
        name.setContentHuggingPriority(.defaultLow, for: .horizontal); name.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        [live, arch, heart, logo].forEach { $0.setContentCompressionResistancePriority(.required, for: .horizontal); $0.setContentHuggingPriority(.required, for: .horizontal) }
        card.translatesAutoresizingMaskIntoConstraints = false; contentView.addSubview(card)
        row.translatesAutoresizingMaskIntoConstraints = false; card.addSubview(row)
        NSLayoutConstraint.activate([
            card.topAnchor.constraint(equalTo: contentView.topAnchor, constant: 3), card.bottomAnchor.constraint(equalTo: contentView.bottomAnchor, constant: -3),
            card.leadingAnchor.constraint(equalTo: contentView.leadingAnchor, constant: 12), card.trailingAnchor.constraint(equalTo: contentView.trailingAnchor, constant: -12),
            row.topAnchor.constraint(equalTo: card.topAnchor, constant: 8), row.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -8),
            row.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 6), row.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -4),
            no.widthAnchor.constraint(equalToConstant: 28).withPriority(UILayoutPriority(999)),
            logo.widthAnchor.constraint(equalToConstant: 60), logo.heightAnchor.constraint(equalToConstant: 40),
            arch.widthAnchor.constraint(equalToConstant: 15).withPriority(UILayoutPriority(999)),
            heart.widthAnchor.constraint(equalToConstant: 40), heart.heightAnchor.constraint(equalToConstant: 40)
        ])
    }
    required init?(coder: NSCoder) { fatalError() }
    @objc private func heartTap() { onHeart?() }
    override func setHighlighted(_ h: Bool, animated: Bool) { super.setHighlighted(h, animated: animated); card.alpha = h ? 0.72 : 1 }
    func set(_ c: Item, playing: Bool) {
        name.text = c.n
        no.text = c.no > 0 ? "\(c.no)" : ""; no.isHidden = c.no <= 0
        arch.isHidden = c.ar == 0
        live.isHidden = !playing
        Img.shared.load(Img.logoKey(c), into: logo, placeholder: Ph.logo)
        let on = Store.isFav(c)
        heart.setImage(UIImage(systemName: on ? "heart.fill" : "heart"), for: .normal)
        heart.tintColor = on ? Theme.acc : Theme.tx3
        heart.accessibilityLabel = L.t(on ? "fav_off" : "fav_on")
        card.backgroundColor = playing ? Theme.acc.withAlphaComponent(0.18) : Theme.s1
        card.layer.borderColor = (playing ? Theme.acc : Theme.line).cgColor
    }
}

final class LiveVC: UIViewController, UITableViewDataSource, UITableViewDelegate {
    private var cats: [(id: String, name: String)] = []
    private var pick = 0
    private var list: [Item] = []
    private var total = 0, loadingMore = false, token = 0
    private let chips = Chips()
    private let kinds = Chips()
    private lazy var bar: UIStackView = { let b = UIStackView(arrangedSubviews: [kinds, chips]); b.axis = .vertical; kinds.isHidden = true; return b }()
    private var kindLists: [[(id: String, name: String)]] = []
    private let table = UITableView(frame: .zero, style: .plain)
    private let catTable = UITableView(frame: .zero, style: .plain)
    private let state = StateView()
    /* the top: the picture, the channel's line, the three guide cards */
    private let preview = LivePreview()
    private let top = UIStackView()
    private let infoRow = UIStackView(), infoLogo = UIImageView(), infoName = UILabel(), infoNow = UILabel()
    private let favB = UIButton(type: .system), guideB = UIButton(type: .system)
    private let cards = [EpgCard(), EpgCard(), EpgCard()]
    private let cardRow = UIStackView()
    private let spacer = UIView()
    private let outer = UIStackView(), left = UIStackView()
    private var wide: Bool? = nil
    private var wideCS: [NSLayoutConstraint] = []
    private var cur: Item?                                   // the channel on top (playing or stopped)
    private var epg: [[String: Any]] = [], epgAt = Date.distantPast, epgReq = 0
    private var clock: Timer?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        navigationItem.title = L.t("live")
        navigationItem.rightBarButtonItem = searchButton(self)
        table.backgroundColor = Theme.bg; table.separatorStyle = .none; table.rowHeight = UITableView.automaticDimension; table.estimatedRowHeight = 64
        table.register(LiveCell.self, forCellReuseIdentifier: LiveCell.id)
        table.dataSource = self; table.delegate = self
        table.setContentHuggingPriority(UILayoutPriority(1), for: .vertical); table.setContentHuggingPriority(UILayoutPriority(1), for: .horizontal)
        table.setContentCompressionResistancePriority(UILayoutPriority(1), for: .vertical)
        catTable.backgroundColor = Theme.bg; catTable.separatorStyle = .none; catTable.rowHeight = 46
        catTable.register(UITableViewCell.self, forCellReuseIdentifier: "cat")
        catTable.dataSource = self; catTable.delegate = self; catTable.isHidden = true
        catTable.setContentHuggingPriority(UILayoutPriority(1), for: .vertical)
        catTable.setContentCompressionResistancePriority(UILayoutPriority(1), for: .vertical)
        buildTop()
        left.axis = .vertical; left.spacing = 0
        outer.translatesAutoresizingMaskIntoConstraints = false
        state.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(outer); view.addSubview(state)
        NSLayoutConstraint.activate([
            outer.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor), outer.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            outer.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor), outer.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor)
        ])
        arrange(view.bounds.width >= 900)      // also pins the loading / empty sign over the channel list
        state.onRetry = { [weak self] in self?.loadCats() }
        chips.onPick = { [weak self] k in self?.pickCat(k) }
        kinds.onPick = { [weak self] g in
            guard let s = self else { return }
            s.cats = s.kindLists[g]; s.pick = 0; s.showCats(); s.loadList()
        }
        preview.onChange = { [weak self] in self?.table.reloadData() }
        preview.onFull = { [weak self] in self?.goFull() }
        preview.onClear = { [weak self] in
            guard let s = self else { return }
            s.cur = nil; s.epg = []; s.epgReq += 1; s.updateTop(); s.table.reloadData()
        }
        loadCats()
    }
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        clock?.invalidate()
        clock = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in self?.minute() }
        renderEpg(); table.reloadData()
    }
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        preview.stop(clear: false)        // another tab, a pushed page or the full player: the line is let go
        clock?.invalidate(); clock = nil
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let w = view.bounds.width >= 900
        if w != wide { arrange(w) }
    }

    /* ── the top ── */
    private func buildTop() {
        top.axis = .vertical; top.spacing = 10
        top.isLayoutMarginsRelativeArrangement = true; top.layoutMargins = UIEdgeInsets(top: 8, left: 12, bottom: 6, right: 12)
        top.setContentHuggingPriority(UILayoutPriority(1), for: .horizontal)
        preview.heightAnchor.constraint(equalTo: preview.widthAnchor, multiplier: 9.0 / 16.0).withPriority(UILayoutPriority(999)).isActive = true
        infoLogo.contentMode = .scaleAspectFit; infoLogo.backgroundColor = Theme.s1; infoLogo.layer.cornerRadius = 10; infoLogo.clipsToBounds = true
        infoLogo.widthAnchor.constraint(equalToConstant: 58).isActive = true; infoLogo.heightAnchor.constraint(equalToConstant: 42).isActive = true
        infoName.font = Theme.font(17, .heavy); infoName.textColor = Theme.tx; infoName.numberOfLines = 1
        infoNow.numberOfLines = 1; infoNow.isHidden = true
        let tt = UIStackView(arrangedSubviews: [infoName, infoNow]); tt.axis = .vertical; tt.spacing = 2
        tt.setContentHuggingPriority(.defaultLow, for: .horizontal); tt.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        let conf = UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
        favB.addTarget(self, action: #selector(favTap), for: .touchUpInside)
        guideB.setImage(UIImage(systemName: "list.bullet.rectangle", withConfiguration: conf), for: .normal); guideB.tintColor = Theme.tx2
        guideB.accessibilityLabel = L.t("guide")
        guideB.addTarget(self, action: #selector(guideTap), for: .touchUpInside)
        for b in [favB, guideB] {
            b.backgroundColor = Theme.s1; b.layer.cornerRadius = 12; b.layer.borderWidth = 1; b.layer.borderColor = Theme.line.cgColor
            b.widthAnchor.constraint(equalToConstant: 44).isActive = true; b.heightAnchor.constraint(equalToConstant: 44).isActive = true
            b.setContentHuggingPriority(.required, for: .horizontal)
        }
        favB.setPreferredSymbolConfiguration(conf, forImageIn: .normal)
        [infoLogo, tt, favB, guideB].forEach { infoRow.addArrangedSubview($0) }
        infoRow.axis = .horizontal; infoRow.spacing = 10; infoRow.alignment = .center
        cardRow.axis = .horizontal; cardRow.distribution = .fillEqually; cardRow.spacing = 8; cardRow.alignment = .fill
        cards.forEach { cardRow.addArrangedSubview($0) }
        spacer.setContentHuggingPriority(UILayoutPriority(1), for: .vertical)
        spacer.setContentCompressionResistancePriority(UILayoutPriority(1), for: .vertical)
        [preview, infoRow, cardRow, spacer].forEach { top.addArrangedSubview($0) }
    }
    /// a phone (and a narrow iPad): the top, the categories, the channels in one column; a wide iPad: categories | channels | the top
    private func arrange(_ w: Bool) {
        wide = w
        for v in outer.arrangedSubviews { outer.removeArrangedSubview(v); v.removeFromSuperview() }
        for v in left.arrangedSubviews { left.removeArrangedSubview(v); v.removeFromSuperview() }
        NSLayoutConstraint.deactivate(wideCS); wideCS = []
        if w {
            outer.axis = .horizontal; outer.alignment = .fill; outer.spacing = 0
            left.addArrangedSubview(bar); left.addArrangedSubview(catTable)
            [left, table, top].forEach { outer.addArrangedSubview($0) }
            wideCS = [left.widthAnchor.constraint(equalToConstant: 250), table.widthAnchor.constraint(equalTo: outer.widthAnchor, multiplier: 0.32)]
        } else {
            outer.axis = .vertical; outer.alignment = .fill; outer.spacing = 0
            [top, bar, table].forEach { outer.addArrangedSubview($0) }
        }
        // the picture never takes more than about half of the height (a short screen, a narrow iPad window)
        wideCS.append(preview.heightAnchor.constraint(lessThanOrEqualTo: view.heightAnchor, multiplier: w ? 0.5 : 0.42))
        // the table was taken out and put back: the sign over it is pinned again
        wideCS += [state.topAnchor.constraint(equalTo: table.topAnchor), state.bottomAnchor.constraint(equalTo: table.bottomAnchor),
                   state.leadingAnchor.constraint(equalTo: table.leadingAnchor), state.trailingAnchor.constraint(equalTo: table.trailingAnchor)]
        NSLayoutConstraint.activate(wideCS)
        view.bringSubviewToFront(state)
        chips.isHidden = w; catTable.isHidden = !w; spacer.isHidden = !w
        updateTop()
    }
    private func updateTop() {
        let has = cur != nil
        top.isHidden = !(has || wide == true)
        infoRow.isHidden = !has
        cardRow.isHidden = !has || cards.allSatisfy { $0.isHidden }
        if let c = cur {
            infoName.text = c.n
            Img.shared.load(Img.logoKey(c), into: infoLogo, placeholder: Ph.logo)
            let on = Store.isFav(c)
            favB.setImage(UIImage(systemName: on ? "heart.fill" : "heart"), for: .normal)
            favB.tintColor = on ? Theme.acc : Theme.tx2
            favB.accessibilityLabel = L.t(on ? "fav_off" : "fav_on")
        }
    }
    @objc private func favTap() {
        guard let c = cur else { return }
        let on = Store.toggleFav(c)
        Toast.show(L.t(on ? "fav_added" : "fav_removed"))
        updateTop(); table.reloadData()
        if pickFav { loadList() }
    }
    @objc private func guideTap() {
        guard let c = cur else { return }
        navigationController?.pushViewController(GuideVC(c), animated: true)
    }
    /// full screen: the picture stops first, then the full player takes the same line (with this list, for channel up / down)
    private func goFull() {
        guard let c = cur else { return }
        if preview.playing { preview.handOff() }
        if let i = list.firstIndex(where: { $0.id == c.id }) { Play.live(list, index: i) } else { Play.live([c], index: 0) }
    }
    /// a channel was picked: it plays on top (a second tap on the one playing opens the full player)
    private func choose(_ i: Int) {
        guard list.indices.contains(i) else { return }
        let c = list[i]
        // the kids' daily minutes and a watch-together room are counted by the full player only
        if Store.kidsLeft() >= 0 || Party.shared.code != nil { Play.live(list, index: i); return }
        // a second tap on the channel on top: the full player (also when the small one could not open it)
        if preview.ch?.id == c.id, preview.playing || preview.didFail { goFull(); return }
        let same = cur?.id == c.id
        cur = c
        Store.addRecentLive(c)
        preview.play(c)
        if !same || Date().timeIntervalSince(epgAt) > 240 { loadEpg(c) }
        updateTop()
    }

    /* ── the guide: before / now / next ── */
    private func trio(_ L0: [[String: Any]]) -> (prev: [String: Any]?, now: [String: Any]?, next: [String: Any]?) {
        let t = Date().timeIntervalSince1970 * 1000
        let now = L0.first { e in msOf(e["s"]) <= t && t < msOf(e["e"]) }
        let nowS: Double = now.map { e in msOf(e["s"]) } ?? -1
        let edge: Double = now.map { e in msOf(e["e"]) - 1000 } ?? t
        let next = L0.first { e in msOf(e["s"]) >= edge && msOf(e["s"]) > t - 1000 && msOf(e["s"]) != nowS }
        let back: Double = now.map { e in msOf(e["s"]) + 1000 } ?? t
        let prev = L0.last { e in msOf(e["e"]) <= back && msOf(e["e"]) > 0 }
        return (prev, now, next)
    }
    private func loadEpg(_ c: Item) {
        epgReq += 1; let my = epgReq
        epg = []; epgAt = Date(); renderEpg()
        Api.call("/api/epg?id=" + Api.q(c.id)) { [weak self] st, j in
            guard let s = self, my == s.epgReq else { return }
            s.epg = ((j["items"] as? [[String: Any]]) ?? []).sorted { msOf($0["s"]) < msOf($1["s"]) }
            s.renderEpg()
            guard s.trio(s.epg).prev == nil else { return }
            // «earlier» is not in the short guide: the channel's day table has it
            Api.call("/api/epg?id=" + Api.q(c.id) + "&past=1") { [weak self] st2, j2 in
                guard let s = self, my == s.epgReq, st2 == 200 else { return }
                let P = (j2["items"] as? [[String: Any]]) ?? []
                if P.isEmpty { return }
                var have = Set(s.epg.map { Int64(msOf($0["s"])) })
                var all = s.epg
                for e in P where !have.contains(Int64(msOf(e["s"]))) { all.append(e); have.insert(Int64(msOf(e["s"]))) }
                s.epg = all.sorted { msOf($0["s"]) < msOf($1["s"]) }
                s.renderEpg()
            }
        }
    }
    private func minute() {
        renderEpg()
        if let c = cur, Date().timeIntervalSince(epgAt) > 300, view.window != nil { loadEpg(c) }
    }
    private func renderEpg() {
        guard let c = cur else { cards.forEach { $0.isHidden = true }; updateTop(); return }
        let t = trio(epg)
        let f = DateFormatter(); f.dateFormat = "HH:mm"; f.locale = Locale(identifier: L.lang)
        let span: ([String: Any]) -> String = { e in
            f.string(from: Date(timeIntervalSince1970: msOf(e["s"]) / 1000)) + " – " + f.string(from: Date(timeIntervalSince1970: msOf(e["e"]) / 1000))
        }
        let ttl: ([String: Any]) -> String = { e in (e["t"] as? String) ?? "" }
        // earlier: plays again when the channel keeps an archive of it
        if let e = t.prev {
            let can = c.ar > 0 && ((e["ar"] as? NSNumber)?.intValue ?? 1) == 1
            var act: (() -> Void)? = nil
            if can { act = { Play.archive(c, start: msOf(e["s"]), end: msOf(e["e"]), title: ttl(e)) } }
            cards[0].isHidden = false
            cards[0].set(L.t("lv_prev"), span(e), ttl(e), hot: false, sign: can ? "clock.arrow.circlepath" : nil, act)
        } else { cards[0].isHidden = true }
        if let e = t.now {
            cards[1].isHidden = false
            cards[1].set(L.t("lv_now"), span(e), ttl(e), hot: true, sign: "dot.radiowaves.left.and.right", nil)
        } else { cards[1].isHidden = true }
        // next: a tap sets (or takes back) a reminder
        if let e = t.next {
            let s0 = msOf(e["s"])
            let on = Remind.isSet(c, s0)
            cards[2].isHidden = false
            cards[2].set(L.t("lv_next"), span(e), ttl(e), hot: false, sign: on ? "bell.fill" : "bell", { [weak self] in
                Remind.toggle(c, start: s0, title: ttl(e)) { on in
                    Toast.show(on ? L.t("rem_app", ["t": Remind.timeOf(s0)]) : L.t("rem_unset"))
                    self?.renderEpg()
                }
            })
        } else { cards[2].isHidden = true }
        if let e = t.now, !ttl(e).isEmpty {
            let a = NSMutableAttributedString(string: L.t("lv_now") + ": ", attributes: [.font: Theme.font(13, .semibold), .foregroundColor: Theme.tx2])
            a.append(NSAttributedString(string: ttl(e), attributes: [.font: Theme.font(13, .bold), .foregroundColor: Theme.acc]))
            infoNow.attributedText = a; infoNow.isHidden = false
        } else { infoNow.isHidden = true }
        updateTop()
    }

    /* ── categories and channels ── */
    private var pickFav: Bool { pick < cats.count && (cats[pick].id == "~fav" || cats[pick].id == "~rec") }
    private var pickRec: Bool { pick < cats.count && cats[pick].id == "~rec" }
    private func loadCats() {
        state.loading()
        Api.call("/api/cats?type=live") { [weak self] st, j in
            guard let s = self else { return }
            if st != 200 { s.state.failed(Accounts.errorText(j)); return }
            let lock = Store.kidsMode || Store.lockAdult
            var C: [(id: String, name: String)] = [("~fav", L.t("fav_ch"))]
            if !Store.recentLive().isEmpty { C.append(("~rec", L.t("recently"))) }
            for c in (j["items"] as? [[String: Any]]) ?? [] {
                let n = c["name"] as? String ?? ""
                if lock && isAdult(n) { continue }
                C.append(("\(c["id"] ?? "")", n))
            }
            if !C.contains(where: { !$0.id.hasPrefix("~") }) { C.append(("", L.t("all"))) }   // a list without categories
            s.setKinds(C, Store.favs("live").isEmpty ? (C.firstIndex { !$0.id.hasPrefix("~") } ?? 0) : 0)
        }
    }
    /// the whole list stays the first kind; the others only when the account has many sections of several kinds
    private func setKinds(_ all: [(id: String, name: String)], _ first: Int) {
        let real = all.filter { !$0.id.isEmpty && !$0.id.hasPrefix("~") }
        let g = (Store.kidsMode || real.count < 12) ? [] : Groups.of("live", real)
        kindLists = [all] + g.map { $0.cats }
        kinds.names = [L.t("g_all") + "  \(real.count)"] + g.map { L.t("g_" + $0.key) + "  \($0.cats.count)" }
        let firstSign: String? = "square.grid.2x2"
        kinds.icons = [firstSign] + g.map { k -> String? in kindSigns[k.key] }
        kinds.isHidden = g.count < 2
        var k = 0
        if L.lang == "ar", Store.favs("live").isEmpty, let i = g.firstIndex(where: { $0.key == "ar" }) { k = i + 1 }
        kinds.selected = k
        cats = kindLists[k]; pick = k == 0 ? min(first, max(0, cats.count - 1)) : 0
        showCats()
        loadList()
    }
    private func showCats() {
        chips.names = cats.map { $0.name }
        chips.icons = cats.map { catSign($0.id, $0.name) }
        chips.selected = pick
        catTable.reloadData()
    }
    private func pickCat(_ k: Int) {
        guard k < cats.count else { return }
        pick = k; chips.selected = k; catTable.reloadData()
        loadList()
    }
    private func loadList() {
        token += 1; let my = token
        list = []; total = 0; table.reloadData()
        guard pick < cats.count else { return }
        if pickFav { list = pickRec ? Store.recentLive().filter { !(Store.kidsMode || Store.lockAdult) || !isAdult($0.n) } : Store.favs("live"); total = list.count; table.reloadData(); if list.isEmpty { state.empty(L.t("fav_ch_none")) } else { state.hide() }; return }
        state.loading()
        page(my)
    }
    private func page(_ my: Int) {
        loadingMore = true
        Api.call("/api/items?type=live&cat=\(Api.q(cats[pick].id))&off=\(list.count)&lim=300") { [weak self] st, j in
            guard let s = self, my == s.token else { return }
            s.loadingMore = false
            if st != 200 { if s.list.isEmpty { s.state.failed(Accounts.errorText(j)) }; return }
            s.total = (j["total"] as? NSNumber)?.intValue ?? 0
            let got = items(j, "live")
            s.list += got
            Img.warmLogos(got)
            s.table.reloadData()
            if s.list.isEmpty { s.state.empty() } else { s.state.hide() }
            if SelfTest.on { NSLog("shoof: TEST live cats=%d channels=%d", s.cats.count, s.list.count) }
        }
    }
    func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { t === catTable ? cats.count : list.count }
    func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        if t === catTable {
            let c = t.dequeueReusableCell(withIdentifier: "cat", for: ip)
            let on = ip.row == pick
            c.selectionStyle = .none
            c.backgroundColor = on ? Theme.acc.withAlphaComponent(0.18) : .clear
            c.textLabel?.text = cats[ip.row].name
            c.textLabel?.font = Theme.font(15, on ? .bold : .medium); c.textLabel?.textColor = on ? Theme.tx : Theme.tx2
            c.imageView?.image = UIImage(systemName: catSign(cats[ip.row].id, cats[ip.row].name))
            c.imageView?.tintColor = on ? Theme.acc : Theme.tx3
            return c
        }
        let cell = t.dequeueReusableCell(withIdentifier: LiveCell.id, for: ip) as! LiveCell
        let c = list[ip.row]
        cell.set(c, playing: preview.playing && preview.ch?.id == c.id)
        cell.onHeart = { [weak self, weak cell] in
            let on = Store.toggleFav(c)
            Toast.show(L.t(on ? "fav_added" : "fav_removed"))
            cell?.set(c, playing: self?.preview.playing == true && self?.preview.ch?.id == c.id)
            self?.updateTop()
            if self?.pickFav == true { self?.loadList() }
        }
        return cell
    }
    func tableView(_ t: UITableView, willDisplay cell: UITableViewCell, forRowAt ip: IndexPath) {
        guard t === table else { return }
        if !pickFav, !loadingMore, ip.row >= list.count - 30, list.count < total { page(token) }
    }
    func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        t.deselectRow(at: ip, animated: true)
        if t === catTable { pickCat(ip.row); return }
        choose(ip.row)
    }
    func tableView(_ t: UITableView, contextMenuConfigurationForRowAt ip: IndexPath, point: CGPoint) -> UIContextMenuConfiguration? {
        guard t === table, list.indices.contains(ip.row) else { return nil }
        let c = list[ip.row]
        return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
            var acts: [UIAction] = [UIAction(title: L.t("tv_full"), image: UIImage(systemName: "arrow.up.left.and.arrow.down.right")) { _ in
                guard let s = self else { return }
                s.preview.handOff()
                Play.live(s.list, index: ip.row)
            }]
            acts.append(UIAction(title: L.t("guide"), image: UIImage(systemName: "list.bullet.rectangle")) { _ in self?.navigationController?.pushViewController(GuideVC(c), animated: true) })
            return UIMenu(title: c.n, children: acts)
        }
    }
}
