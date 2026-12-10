import UIKit
import MobileVLCKit

/*
 * Shoof's player on iPhone (VLC: plays HLS, TS, MKV, MP4, AVI …).
 *  • every item comes with all its addresses: a refused one moves to the next
 *  • live: channel up/down, reconnects when the stream ends
 *  • series: next episode at the end, progress back to the page every few seconds
 *  • audio + subtitle choice, ±15 s, seek bar
 */
final class PlayerVC: UIViewController {
    private let o: [String: Any]
    private weak var host: WebVC?
    private let player = VLCMediaPlayer()
    private let video = UIView()
    private let overlay = UIView()
    private let titleL = UILabel(), subL = UILabel(), msgL = UILabel(), curL = UILabel(), durL = UILabel(), liveL = UILabel()
    private let slider = UISlider()
    private let spinner = UIActivityIndicatorView(style: .large)
    private var playB = UIButton(type: .system), prevB = UIButton(type: .system), nextB = UIButton(type: .system)
    private var backB = UIButton(type: .system), fwdB = UIButton(type: .system), tracksB = UIButton(type: .system), retryB = UIButton(type: .system)

    private let live: Bool
    private var names: [String] = []           // channel names or episode titles
    private var urls: [[String]] = []          // addresses per item
    private var k = 0                          // current item
    private var alt = 0                        // current address of the item
    private var timer: Timer?
    private var hideAt = Date().addingTimeInterval(4)
    private var lastReport = Date.distantPast
    private var openedAt = Date()
    private var worked = false
    private var tracksPicked = false
    private var seeking = false
    private var lastState: VLCMediaPlayerState = .stopped
    private var lastTimeMs: Int32 = -1, stuckSince: Date?

    private var ar: Bool { (o["lang"] as? String ?? Locale.preferredLanguages.first ?? "").hasPrefix("ar") }
    private func tr(_ a: String, _ e: String) -> String { ar ? a : e }

    init(opts: [String: Any], host: WebVC) {
        o = opts; self.host = host
        live = (opts["type"] as? String) == "live"
        super.init(nibName: nil, bundle: nil)
        urls = (opts["urls"] as? [[String]]) ?? []
        if live, let L = opts["list"] as? [[String: Any]] { names = L.map { $0["n"] as? String ?? "" }; k = opts["index"] as? Int ?? 0 }
        else if let E = opts["episodes"] as? [[String: Any]] {
            names = E.map { e in
                let se = e["se"].map { "\($0)" } ?? "", ep = e["e"].map { "\($0)" } ?? ""
                let t = e["t"] as? String ?? ""
                return se.isEmpty ? t : "S\(se) E\(ep)" + (t.isEmpty ? "" : " · " + t)
            }
            k = opts["epIndex"] as? Int ?? 0
        } else { names = [opts["title"] as? String ?? ""]; k = 0 }
        if k < 0 || k >= urls.count { k = 0 }
    }
    required init?(coder: NSCoder) { fatalError() }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        video.backgroundColor = .black
        video.frame = view.bounds; video.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(video)
        player.drawable = video
        buildOverlay()
        view.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        UIApplication.shared.isIdleTimerDisabled = true
        start(at: live ? 0 : (o["startAt"] as? Double ?? 0))
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        rotate(.landscapeRight)
    }

    /* ── UI ── */
    private func icon(_ b: UIButton, _ name: String, _ size: CGFloat, _ act: Selector) {
        b.setImage(UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)), for: .normal)
        b.tintColor = .white
        b.addTarget(self, action: act, for: .touchUpInside)
        b.translatesAutoresizingMaskIntoConstraints = false
    }
    private func buildOverlay() {
        overlay.frame = view.bounds; overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        view.addSubview(overlay)
        let g = overlay.safeAreaLayoutGuide

        let close = UIButton(type: .system); icon(close, "xmark", 20, #selector(closeTap))
        icon(tracksB, "captions.bubble", 20, #selector(tracksTap))
        titleL.font = .systemFont(ofSize: 18, weight: .bold); titleL.textColor = .white
        subL.font = .systemFont(ofSize: 13, weight: .medium); subL.textColor = UIColor.white.withAlphaComponent(0.7)
        liveL.text = "● " + tr("مباشر", "LIVE"); liveL.font = .systemFont(ofSize: 13, weight: .bold); liveL.textColor = UIColor(red: 1, green: 0.27, blue: 0.23, alpha: 1)
        liveL.isHidden = !live
        let titles = UIStackView(arrangedSubviews: [titleL, subL, liveL]); titles.axis = .vertical; titles.spacing = 2
        titles.translatesAutoresizingMaskIntoConstraints = false
        [close, tracksB, titles].forEach { overlay.addSubview($0) }

        icon(playB, "pause.fill", 34, #selector(playTap))
        icon(backB, "gobackward.15", 26, #selector(backTap))
        icon(fwdB, "goforward.15", 26, #selector(fwdTap))
        icon(prevB, live ? "chevron.up" : "backward.end.fill", 24, #selector(prevTap))
        icon(nextB, live ? "chevron.down" : "forward.end.fill", 24, #selector(nextTap))
        let mid = UIStackView(arrangedSubviews: [prevB, backB, playB, fwdB, nextB]); mid.spacing = 34; mid.alignment = .center
        mid.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(mid)
        backB.isHidden = live; fwdB.isHidden = live
        let many = urls.count > 1
        prevB.isHidden = !many; nextB.isHidden = !many

        [curL, durL].forEach { $0.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium); $0.textColor = .white; $0.translatesAutoresizingMaskIntoConstraints = false; overlay.addSubview($0) }
        slider.minimumTrackTintColor = UIColor(red: 1, green: 0.27, blue: 0.23, alpha: 1)
        slider.translatesAutoresizingMaskIntoConstraints = false
        slider.addTarget(self, action: #selector(seekStart), for: .touchDown)
        slider.addTarget(self, action: #selector(seekEnd), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        overlay.addSubview(slider)
        [slider, curL, durL].forEach { $0.isHidden = live }

        spinner.color = .white; spinner.hidesWhenStopped = true; spinner.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(spinner)
        msgL.textColor = .white; msgL.font = .systemFont(ofSize: 16, weight: .semibold); msgL.numberOfLines = 0; msgL.textAlignment = .center
        msgL.translatesAutoresizingMaskIntoConstraints = false; msgL.isHidden = true
        retryB.setTitle(tr("حاول مرّة ثانية", "Try again"), for: .normal); retryB.tintColor = .white
        retryB.titleLabel?.font = .systemFont(ofSize: 16, weight: .bold)
        retryB.backgroundColor = UIColor.white.withAlphaComponent(0.15); retryB.layer.cornerRadius = 20
        retryB.contentEdgeInsets = UIEdgeInsets(top: 10, left: 22, bottom: 10, right: 22)
        retryB.addTarget(self, action: #selector(retryTap), for: .touchUpInside)
        retryB.translatesAutoresizingMaskIntoConstraints = false; retryB.isHidden = true
        view.addSubview(msgL); view.addSubview(retryB)

        NSLayoutConstraint.activate([
            close.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16), close.topAnchor.constraint(equalTo: g.topAnchor, constant: 12),
            close.widthAnchor.constraint(equalToConstant: 44), close.heightAnchor.constraint(equalToConstant: 44),
            titles.leadingAnchor.constraint(equalTo: close.trailingAnchor, constant: 8), titles.centerYAnchor.constraint(equalTo: close.centerYAnchor, constant: 6),
            titles.trailingAnchor.constraint(lessThanOrEqualTo: tracksB.leadingAnchor, constant: -12),
            tracksB.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16), tracksB.centerYAnchor.constraint(equalTo: close.centerYAnchor),
            tracksB.widthAnchor.constraint(equalToConstant: 44), tracksB.heightAnchor.constraint(equalToConstant: 44),
            mid.centerXAnchor.constraint(equalTo: overlay.centerXAnchor), mid.centerYAnchor.constraint(equalTo: overlay.centerYAnchor),
            curL.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 20), curL.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -14),
            durL.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20), durL.centerYAnchor.constraint(equalTo: curL.centerYAnchor),
            slider.leadingAnchor.constraint(equalTo: curL.trailingAnchor, constant: 12), slider.trailingAnchor.constraint(equalTo: durL.leadingAnchor, constant: -12),
            slider.centerYAnchor.constraint(equalTo: curL.centerYAnchor),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            msgL.centerXAnchor.constraint(equalTo: view.centerXAnchor), msgL.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            msgL.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8),
            retryB.centerXAnchor.constraint(equalTo: view.centerXAnchor), retryB.topAnchor.constraint(equalTo: msgL.bottomAnchor, constant: 18),
        ])
        if ar { view.semanticContentAttribute = .forceRightToLeft; overlay.semanticContentAttribute = .forceRightToLeft }
        updateTitles()
    }
    private func updateTitles() {
        let t = o["title"] as? String ?? ""
        if live { titleL.text = names.indices.contains(k) ? names[k] : t; subL.text = nil }
        else if o["episodes"] != nil { titleL.text = t; subL.text = names.indices.contains(k) ? names[k] : nil }
        else { titleL.text = t; subL.text = o["sub"] as? String }
    }
    private func showOverlay() { overlay.isHidden = false; hideAt = Date().addingTimeInterval(4) }
    @objc private func tapped() { if overlay.isHidden { showOverlay() } else { overlay.isHidden = true } }

    /* ── playback ── */
    private func start(at seconds: Double) {
        guard urls.indices.contains(k), urls[k].indices.contains(alt) else { return fail() }
        guard let u = URL(string: urls[k][alt]) else { return fail() }
        hideMsg(); spinner.startAnimating()
        let m = VLCMedia(url: u)
        m.addOption(":network-caching=" + (live ? "2500" : "1500"))
        m.addOption(":http-user-agent=" + SchemeHandler.UA)
        m.addOption(":http-reconnect")
        if seconds > 5 { m.addOption(":start-time=\(Int(seconds))") }
        player.media = m
        player.play()
        openedAt = Date(); worked = false; tracksPicked = false; lastTimeMs = -1; stuckSince = nil
        playB.setImage(UIImage(systemName: "pause.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)), for: .normal)
        updateTitles()
    }
    private func nextAddress() -> Bool {
        if alt + 1 < urls[k].count { alt += 1; start(at: currentSeconds()); return true }
        return false
    }
    private func currentSeconds() -> Double { live ? 0 : Double(max(0, player.time.intValue)) / 1000 }

    private func tick() {
        if !overlay.isHidden, Date() > hideAt, player.isPlaying, !seeking { overlay.isHidden = true }
        if !tracksPicked && worked && player.isPlaying && (live || player.time.intValue > 600) { autoTracks() }
        let st = player.state
        let t = player.time.intValue, d = player.media?.length.intValue ?? 0
        switch st {
        case .playing:
            if t != lastTimeMs || live { spinner.stopAnimating() }
            if !worked && (t > 0 || live) {
                worked = true
                if let u = urls[k].indices.contains(alt) ? urls[k][alt] : nil {
                    host?.js("window.__shoofWorked&&window.__shoofWorked(" + WebVC.jsString(u) + ")")
                }
            }
        case .buffering, .opening: if !worked { spinner.startAnimating() }
        case .error:
            if lastState != .error { if !nextAddress() { fail() } }
        case .ended, .stopped:
            if lastState == .playing || lastState == .buffering {
                if live { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.start(at: 0) } }
                else if o["episodes"] != nil && k + 1 < urls.count { report(force: true); go(k + 1) }
                else if worked { report(force: true); closeTap() }
                else if !nextAddress() { fail() }
            }
        default: break
        }
        lastState = st
        // nothing for 20 s: the address is dead or the line is busy
        if !worked && Date().timeIntervalSince(openedAt) > 20 && msgL.isHidden { if !nextAddress() { fail() } }
        if !live && !seeking && d > 0 {
            slider.value = Float(t) / Float(d)
            curL.text = fmt(t); durL.text = fmt(d)
        }
        lastTimeMs = t
        if Date().timeIntervalSince(lastReport) > 5 { report(force: false) }
    }
    private func report(force: Bool) {
        lastReport = Date()
        guard !live else { return }
        let t = Double(player.time.intValue) / 1000, d = Double(player.media?.length.intValue ?? 0) / 1000
        if d > 60 && t > 0 { host?.js("window.__shoofProgress&&window.__shoofProgress(\(k),\(t),\(d))") }
    }
    private func fmt(_ ms: Int32) -> String {
        let s = max(0, Int(ms) / 1000), h = s / 3600, m = (s % 3600) / 60, x = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, x) : String(format: "%02d:%02d", m, x)
    }
    private func fail() {
        spinner.stopAnimating()
        msgL.text = tr("تعذّر التشغيل. إذا حسابك يسمح باتّصال واحد، سكّر المشغّلات الثانية وجرّب بعد شوي.",
                       "Can't play this. If your account allows one connection, close other players and try again shortly.")
        msgL.isHidden = false; retryB.isHidden = false
        showOverlay()
    }
    private func hideMsg() { msgL.isHidden = true; retryB.isHidden = true }

    private func go(_ n: Int) {
        guard urls.indices.contains(n) else { return }
        report(force: true)
        k = n; alt = 0
        start(at: 0)
        if live { host?.js("window.__shoofLive&&window.__shoofLive(\(k))") }
        showOverlay()
    }

    /* ── buttons ── */
    @objc private func playTap() {
        let was = player.isPlaying
        if was { player.pause() } else { player.play() }
        let name = was ? "play.fill" : "pause.fill"
        playB.setImage(UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)), for: .normal)
        showOverlay()
    }
    @objc private func backTap() { player.jumpBackward(15); showOverlay() }
    @objc private func fwdTap() { player.jumpForward(15); showOverlay() }
    @objc private func prevTap() { go(live ? (k - 1 + urls.count) % urls.count : max(0, k - 1)) }
    @objc private func nextTap() { go(live ? (k + 1) % urls.count : min(urls.count - 1, k + 1)) }
    @objc private func retryTap() { alt = 0; start(at: currentSeconds()) }
    @objc private func seekStart() { seeking = true; hideAt = .distantFuture }
    @objc private func seekEnd() {
        let d = player.media?.length.intValue ?? 0
        if d > 0 { player.time = VLCTime(int: Int32(Double(d) * Double(slider.value))) }
        seeking = false; showOverlay()
    }
    /* Once per media, like the website: the audio and the provider subtitles in the app's language, when the file has them. */
    private func autoTracks() {
        tracksPicked = true
        let lang = String(((o["lang"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? Locale.preferredLanguages.first ?? "en").prefix(2)).lowercased()
        let words: [String: [String]] = [
            "ar": ["arab", "ara", "عرب"], "en": ["english", "eng"], "fr": ["french", "fra", "fre", "franç"],
            "tr": ["turk", "tur", "türk"], "es": ["spanish", "spa", "esp"], "de": ["german", "deu", "ger", "deutsch"]]
        let w = words[lang] ?? [lang]
        func mine(_ n: Any) -> Bool { let l = "\(n)".lowercased(); return w.contains { l.contains($0) } }
        func pairs(_ names: Any?, _ idx: Any?) -> [(Any, Int32)] {
            let n = (names as? [Any]) ?? [], i = (idx as? [Any]) ?? []
            return zip(n, i).compactMap { a, b in (b as? NSNumber).map { (a, $0.int32Value) } }.filter { $0.1 >= 0 }
        }
        var dubbed = false
        if let a = pairs(player.audioTrackNames, player.audioTrackIndexes).first(where: { mine($0.0) }) {
            dubbed = true
            if a.1 != player.currentAudioTrackIndex { player.currentAudioTrackIndex = a.1 }
        }
        if let s = pairs(player.videoSubTitlesNames, player.videoSubTitlesIndexes).first(where: { mine($0.0) }) {
            player.currentVideoSubTitleIndex = s.1
        }
        NSLog("shoof: tracks lang=%@ dubbed=%d audio=%d sub=%d", lang, dubbed ? 1 : 0, player.currentAudioTrackIndex, player.currentVideoSubTitleIndex)
    }
    @objc private func tracksTap() {
        let a = UIAlertController(title: tr("الصوت والترجمة", "Audio & subtitles"), message: nil, preferredStyle: .actionSheet)
        let an = (player.audioTrackNames as? [Any]) ?? [], ai = (player.audioTrackIndexes as? [Any]) ?? []
        for (n, i) in zip(an, ai) {
            guard let idx = (i as? NSNumber)?.int32Value, idx >= 0 else { continue }
            let on = idx == player.currentAudioTrackIndex
            a.addAction(UIAlertAction(title: (on ? "✓ " : "") + "🔊 " + "\(n)", style: .default) { [weak self] _ in self?.player.currentAudioTrackIndex = idx })
        }
        let sn = (player.videoSubTitlesNames as? [Any]) ?? [], si = (player.videoSubTitlesIndexes as? [Any]) ?? []
        for (n, i) in zip(sn, si) {
            guard let idx = (i as? NSNumber)?.int32Value else { continue }
            let on = idx == player.currentVideoSubTitleIndex
            let name = idx < 0 ? tr("بلا ترجمة", "No subtitles") : "\(n)"
            a.addAction(UIAlertAction(title: (on ? "✓ " : "") + "💬 " + name, style: .default) { [weak self] _ in self?.player.currentVideoSubTitleIndex = idx })
        }
        if an.isEmpty && sn.isEmpty { a.message = tr("ماكو مسارات ثانية بهذا البثّ", "No other tracks in this stream") }
        a.addAction(UIAlertAction(title: tr("إلغاء", "Cancel"), style: .cancel))
        if let pop = a.popoverPresentationController { pop.sourceView = tracksB; pop.sourceRect = tracksB.bounds }
        present(a, animated: true)
        showOverlay()
    }
    @objc private func closeTap() {
        report(force: true)
        timer?.invalidate(); timer = nil
        player.stop()
        UIApplication.shared.isIdleTimerDisabled = false
        AppDelegate.allowLandscape = false
        let h = host
        dismiss(animated: true) { h?.setNeedsUpdateOfSupportedInterfaceOrientationsIfAvailable(); PlayerVC.rotateBack(h) }
    }

    /* ── orientation ── */
    private func rotate(_ to: UIInterfaceOrientation) {
        guard UIDevice.current.userInterfaceIdiom == .phone else { return }
        if #available(iOS 16.0, *) {
            setNeedsUpdateOfSupportedInterfaceOrientations()
            view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .landscape)) { _ in }
        } else {
            UIDevice.current.setValue(to.rawValue, forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }
    static func rotateBack(_ h: UIViewController?) {
        guard UIDevice.current.userInterfaceIdiom == .phone else { return }
        if #available(iOS 16.0, *) {
            h?.view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: .portrait)) { _ in }
        } else {
            UIDevice.current.setValue(UIInterfaceOrientation.portrait.rawValue, forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }
}

extension UIViewController {
    func setNeedsUpdateOfSupportedInterfaceOrientationsIfAvailable() {
        if #available(iOS 16.0, *) { setNeedsUpdateOfSupportedInterfaceOrientations() }
    }
}
