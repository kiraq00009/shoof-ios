import UIKit
import AVKit
import AVFoundation

/*
 * The second engine: Apple's own player, for what it can play (MP4 / MOV / M4V, HLS), chosen in the settings
 * or from the VLC player's menu. It brings picture-in-picture, AirPlay, the lock screen and the phone's video chip.
 * What it cannot open (or opens without a sound it can decode) goes back to VLC at once, from the same second,
 * and that title then opens in VLC directly (Engines). Live, the kids' timer, a watch-together room and multi-view
 * stay on VLC (PlayerVC), which has those tools.
 * Apple's player is not subclassed (Apple does not support it): this object owns it and is its delegate.
 * One stream only: the VLC player is closed before this one opens, and this one before anything else plays.
 */
final class AppleVC: NSObject, AVPlayerViewControllerDelegate {
    /// the one playing now; kept while it is on screen and while the small picture-in-picture window runs
    private static var cur: AppleVC?
    private let pvc = AVPlayerViewController()
    private let o: [String: Any]
    private weak var host: WebVC?
    private var urls: [[String]] = []
    private var k = 0
    private let avp = AVPlayer()
    private var startAt: Double = 0
    private var timer: Timer?
    private var obs: NSKeyValueObservation?, itemObs: NSKeyValueObservation?
    private var ends: [NSObjectProtocol] = []
    private var openedAt = Date(), graceFrom = Date(), firstAt: Double = -1, stalls = 0, stallMs: Double = 0, stallAt: Date?, watch: Double = 0, failWhy = "", sent = false
    private var fellBack = false, finished = false, pipOn = false, shown = false, offFor = 0
    private var lastT: Double = 0
    private var forced: Bool { (o["engine"] as? String) == "apple" }

    /* ── when this engine is used: the containers Apple plays itself (MP4 / M4V / MOV) and HLS; never MKV, TS or live ── */
    static func playable(_ u: String) -> Bool {
        let path = (URL(string: u)?.path ?? u).lowercased()
        return [".mp4", ".m4v", ".mov", ".m3u8"].contains { path.hasSuffix($0) }
    }
    /// films and episodes only, and not while the kids' timer or a room needs VLC's tools
    static func suits(_ opts: [String: Any]) -> Bool {
        let t = opts["type"] as? String ?? ""
        guard t == "vod" || t == "ep" else { return false }
        if ((opts["kl"] as? NSNumber)?.doubleValue ?? -1) >= 0 { return false }
        if Party.shared.code != nil { return false }
        let all = (opts["urls"] as? [[String]]) ?? []
        var i = (opts["epIndex"] as? Int) ?? 0; if i < 0 || i >= all.count { i = 0 }
        guard all.indices.contains(i), let u = all[i].first else { return false }
        return playable(u)
    }
    /// the title at index i (the account is part of it: the same number on two subscriptions is two titles)
    static func key(_ opts: [String: Any], _ i: Int? = nil) -> String {
        let acct = Accounts.current?["id"] as? String ?? ""
        let all = (opts["episodes"] as? [[String: Any]]) ?? []
        let n = i ?? ((opts["epIndex"] as? Int) ?? 0)
        let id = all.indices.contains(n) ? "\(all[n]["id"] ?? "")" : "\(opts["id"] ?? "")"
        return id.isEmpty ? "" : (opts["type"] as? String ?? "") + ":" + acct + ":" + id
    }
    /// a title in the small picture-in-picture window stops before anything else opens (one stream per line)
    static func endPip() { cur?.finish(rotate: false) }

    /// opens Apple's player over `host`
    static func play(_ opts: [String: Any], on host: WebVC) {
        cur?.finish(rotate: false)
        let a = AppleVC(opts: opts, host: host)
        cur = a
        a.begin()
    }

    private init(opts: [String: Any], host: WebVC) {
        o = opts; self.host = host
        super.init()
        urls = (opts["urls"] as? [[String]]) ?? []
        k = (opts["epIndex"] as? Int) ?? 0; if k < 0 || k >= urls.count { k = 0 }
        startAt = (opts["startAt"] as? Double) ?? 0
    }

    private func begin() {
        if (o["local"] as? Bool) != true { Dl.shared.hold() }
        pvc.delegate = self
        pvc.player = avp
        pvc.allowsPictureInPicturePlayback = true
        pvc.canStartPictureInPictureAutomaticallyFromInline = true
        pvc.updatesNowPlayingInfoCenter = true
        pvc.modalPresentationStyle = .fullScreen
        avp.allowsExternalPlayback = true          // AirPlay: the video itself goes to the TV
        obs = avp.observe(\.timeControlStatus, options: [.new]) { [weak self] p, _ in
            let st = p.timeControlStatus
            DispatchQueue.main.async { self?.status(st) }
        }
        graceFrom = Date()
        open(k, at: startAt)
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        AppDelegate.allowLandscape = true
        host?.present(pvc, animated: true) { [weak self] in self?.shown = true }
    }

    /* ── one title ── */
    private func open(_ n: Int, at sec: Double) {
        guard urls.indices.contains(n), let s = urls[n].first(where: { AppleVC.playable($0) }), let u = URL(string: s) else { return back("format") }
        k = n
        let ua = (o["ua"] as? String ?? "").trimmingCharacters(in: .whitespaces)
        let asset = AVURLAsset(url: u, options: ["AVURLAssetHTTPHeaderFieldsKey": ["User-Agent": ua.isEmpty ? SchemeHandler.UA : ua]])
        let item = AVPlayerItem(asset: asset)
        item.preferredForwardBufferDuration = 20
        ends.forEach { NotificationCenter.default.removeObserver($0) }; ends = []
        ends.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in self?.ended() })
        ends.append(NotificationCenter.default.addObserver(forName: .AVPlayerItemPlaybackStalled, object: item, queue: .main) { [weak self] _ in
            guard let s = self, s.firstAt >= 0, s.stallAt == nil else { return }
            s.stallAt = Date()
        })
        itemObs?.invalidate()
        itemObs = item.observe(\.status, options: [.new]) { [weak self] it, _ in
            let st = it.status, err = it.error?.localizedDescription ?? "?"
            DispatchQueue.main.async {
                guard let s = self else { return }
                if st == .failed { NSLog("shoof: apple player failed: %@", err); s.failed() }
                else if st == .readyToPlay { s.checkSound(asset) }
            }
        }
        avp.replaceCurrentItem(with: item)
        if sec > 5 { avp.seek(to: CMTime(seconds: sec, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: CMTime(seconds: 2, preferredTimescale: 600)) }
        avp.play()
        openedAt = Date(); firstAt = -1; lastT = sec
        pvc.title = o["title"] as? String
    }
    /// before the first picture: in the first 12 s the provider may still hold the line of the player just closed,
    /// so it is tried again quietly every 2 s; after that, VLC takes it
    private func failed() {
        if firstAt < 0 && Date().timeIntervalSince(graceFrom) < 12 {
            let my = k, at = lastT
            NSLog("shoof: apple player: not open yet, again in 2 s")
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                guard let s = self, !s.finished, !s.fellBack, s.k == my, s.firstAt < 0 else { return }
                s.open(my, at: at)
            }
            return
        }
        back("format")
    }
    /// a file whose every sound track is one Apple cannot decode (DTS, TrueHD…) would play silent: VLC plays it instead
    private func checkSound(_ a: AVURLAsset) {
        a.loadValuesAsynchronously(forKeys: ["tracks"]) { [weak self] in
            guard a.statusOfValue(forKey: "tracks", error: nil) == .loaded else { return }
            let aud = a.tracks(withMediaType: .audio)
            guard !aud.isEmpty else { return }
            let ok: Set<FourCharCode> = [kAudioFormatMPEG4AAC, kAudioFormatMPEG4AAC_HE, kAudioFormatMPEG4AAC_HE_V2, kAudioFormatAC3, kAudioFormatEnhancedAC3,
                                         kAudioFormatMPEGLayer3, kAudioFormatAppleLossless, kAudioFormatLinearPCM, kAudioFormatOpus, kAudioFormatFLAC]
            var codes: [FourCharCode] = []
            for t in aud {
                let fds = t.formatDescriptions as! [CMFormatDescription]
                for f in fds { codes.append(CMFormatDescriptionGetMediaSubType(f)) }
            }
            if !codes.isEmpty && !codes.contains(where: { ok.contains($0) }) {
                DispatchQueue.main.async { NSLog("shoof: apple player: no sound it can decode"); self?.back("format") }
            }
        }
    }
    private func status(_ st: AVPlayer.TimeControlStatus) {
        guard st == .playing else { return }
        if firstAt < 0 {
            firstAt = Date().timeIntervalSince(openedAt); failWhy = ""
            Engines.forget(AppleVC.key(o, k))       // it plays here after all
        }
        if let a = stallAt { let ms = Date().timeIntervalSince(a) * 1000; if ms >= 2000 { stalls += 1; stallMs += ms }; stallAt = nil }
    }
    private func tick() {
        let t = avp.currentTime().seconds
        if avp.timeControlStatus == .playing { watch += 1 }
        if t.isFinite && t > 1 { lastT = t }
        // closed by its own ✕ (or a swipe): the title ends here (not while the small window plays)
        if shown && !pipOn && pvc.view.window == nil { offFor += 1; if offFor >= 2 { finish(rotate: true); return } } else { offFor = 0 }
        // nothing after 25 s: VLC tries (it opens more kinds of streams); a slow line, so the title is not marked
        if firstAt < 0 && Date().timeIntervalSince(openedAt) > 25 { NSLog("shoof: apple player: no picture in 25 s"); back("net"); return }
        if Int(Date().timeIntervalSince1970) % 5 == 0 { report() }
    }
    private func report() {
        let t = avp.currentTime().seconds, d = avp.currentItem?.duration.seconds ?? 0
        if t.isFinite && d.isFinite && d > 60 && t > 0 { host?.js("window.__shoofProgress&&window.__shoofProgress(\(k),\(t),\(d))") }
    }
    private func ended() {
        report()
        let isEp = (o["type"] as? String) == "ep" && o["episodes"] != nil
        if isEp && Store.autoNext && k + 1 < urls.count {
            meterSend(); meterBegin()
            graceFrom = Date()
            open(k + 1, at: 0)
            if let E = o["episodes"] as? [[String: Any]], E.indices.contains(k) {
                let se = E[k]["se"].map { "\($0)" } ?? "", ep = E[k]["e"].map { "\($0)" } ?? ""
                if !se.isEmpty { Toast.show(L.t("season") + " " + se + " · " + L.t("episode") + " " + ep) }
            }
        } else { finish(rotate: true) }
    }

    /* ── back to VLC, from the same second. Only a real format refusal marks the title for VLC
       (not a slow line, and not a title the viewer sent here on purpose) ── */
    private func back(_ why: String) {
        guard !fellBack, !finished else { return }
        fellBack = true
        if firstAt < 0 { failWhy = why }
        if why == "format" && !forced { Engines.remember(AppleVC.key(o, k)) }
        var o2 = o
        o2["startAt"] = lastT > 5 ? lastT : startAt
        o2["epIndex"] = k
        o2["engine"] = "vlc"
        let h = host
        finish(rotate: false)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { h?.openPlayer(o2) }
    }

    /* ── closing: the line, the downloads, the report ── */
    private func finish(rotate: Bool) {
        guard !finished else { return }
        finished = true
        report()
        meterSend()
        timer?.invalidate(); timer = nil
        ends.forEach { NotificationCenter.default.removeObserver($0) }; ends = []
        obs?.invalidate(); obs = nil; itemObs?.invalidate(); itemObs = nil
        avp.pause(); avp.replaceCurrentItem(with: nil)
        pvc.player = nil          // also closes a small picture-in-picture window that is still up
        if (o["local"] as? Bool) != true { Dl.shared.release() }
        Sdl.closed(o["showId"] as? String ?? "")
        if pvc.presentingViewController != nil { pvc.dismiss(animated: !fellBack) }
        if AppleVC.cur === self { AppleVC.cur = nil }
        // a player opening next keeps the landscape it needs
        if rotate {
            AppDelegate.allowLandscape = false
            let h = host
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { h?.setNeedsUpdateOfSupportedInterfaceOrientationsIfAvailable(); PlayerVC.rotateBack(h) }
        }
    }

    /* ── picture-in-picture ── */
    func playerViewControllerWillStartPictureInPicture(_ p: AVPlayerViewController) { pipOn = true }
    func playerViewControllerDidStopPictureInPicture(_ p: AVPlayerViewController) {
        pipOn = false
        // closed from the small window (not brought back): the title ends here; the tick sees it
        offFor = 0
    }
    func playerViewController(_ p: AVPlayerViewController, restoreUserInterfaceForPictureInPictureStopWithCompletionHandler done: @escaping (Bool) -> Void) {
        guard let h = host, !finished, pvc.presentingViewController == nil else { done(true); return }
        AppDelegate.allowLandscape = true
        h.topMost().present(pvc, animated: true) { done(true) }
    }

    /* ── the playback report (numbers only) ── */
    private func meterBegin() { openedAt = Date(); firstAt = -1; stalls = 0; stallMs = 0; stallAt = nil; watch = 0; failWhy = ""; sent = false }
    private func meterSend() {
        guard !sent, (o["local"] as? Bool) != true, !SelfTest.on else { return }
        sent = true
        if firstAt < 0 && failWhy.isEmpty { if Date().timeIntervalSince(openedAt) < 3 { return }; failWhy = "left" }
        let t = o["type"] as? String ?? "vod"
        let b: [String: Any] = ["p": "ios", "v": WebVC.version, "t": t == "ep" ? "ep" : "vod", "e": "avp", "start": firstAt >= 0 ? Int(firstAt * 1000) : 0,
                                "stalls": stalls, "stallMs": Int(stallMs), "fail": failWhy, "sw": 0, "watch": Int(watch)]
        guard let u = URL(string: Party.base + "/api/pstat"), let body = try? JSONSerialization.data(withJSONObject: b) else { return }
        var r = URLRequest(url: u); r.httpMethod = "POST"; r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        URLSession.shared.dataTask(with: r) { _, _, _ in }.resume()
    }
}

/// titles only VLC could play here: opened in it at once next time (400 kept)
enum Engines {
    private static let K = "vlcIds"
    private static var list: [String] { Store.d.stringArray(forKey: K) ?? [] }
    static func isVlc(_ key: String) -> Bool { !key.isEmpty && list.contains(key) }
    static func remember(_ key: String) {
        guard !key.isEmpty else { return }
        var L = list.filter { $0 != key }; L.insert(key, at: 0)
        Store.d.set(Array(L.prefix(400)), forKey: K)
    }
    static func forget(_ key: String) {
        guard !key.isEmpty, list.contains(key) else { return }
        Store.d.set(list.filter { $0 != key }, forKey: K)
    }
    /// the viewer's choice: "auto" (the default, as agreed for iPhone: films and episodes in MP4 / MOV / M4V (and HLS) in Apple's
    /// player, everything else (MKV, TS, live) in VLC) or "vlc" (VLC for everything).
    /// 0.16 made "auto" the default: a "vlc" kept from when VLC was the default is let go once
    static var choice: String {
        get {
            if !Store.d.bool(forKey: "engine16") { Store.d.set(true, forKey: "engine16"); Store.d.removeObject(forKey: "engine") }
            return Store.d.string(forKey: "engine") ?? "auto"
        }
        set { Store.d.set(true, forKey: "engine16"); Store.d.set(newValue, forKey: "engine") }
    }
}
