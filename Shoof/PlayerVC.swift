import UIKit
import MobileVLCKit
import UniformTypeIdentifiers
import MediaPlayer
import AVFoundation
import Network

/// VLC's stop (and a new media on a playing player) waits for its reading threads, and its video view hands
/// work to the main thread while it closes: done on the main thread the screen froze 25–35 s. So a player that
/// played is retired here, stopped on a side queue; `then` runs on the main thread once the old stream is closed
/// (one line: the next stream opens only after the last one let go).
enum VLCOff {
    private static let q = DispatchQueue(label: "shoof.vlc.off", qos: .userInitiated)
    static func stop(_ p: VLCMediaPlayer, then: (() -> Void)? = nil) {
        if p.media == nil { if let f = then { after(f) }; return }
        p.delegate = nil
        p.pause()                 // the sound and picture stop at once; the slow part (closing the stream) goes on aside
        let t0 = Date()
        q.async {
            p.stop()
            NSLog("shoof: player stopped aside in %.1fs", Date().timeIntervalSince(t0))
            DispatchQueue.main.async { _ = p; then?() }      // the old player is let go on the main thread
        }
    }
    /// runs on the main thread after every stop already asked for has finished (a new stream never overlaps an old one)
    static func after(_ f: @escaping () -> Void) { q.async { DispatchQueue.main.async(execute: f) } }
}

/*
 * Shoof's player on iPhone (VLC: plays HLS, TS, MKV, MP4, AVI …).
 *  • every item comes with all its addresses: a refused one moves to the next
 *  • live: channel up/down, reconnects when the stream ends
 *  • series: next episode at the end, progress back to the page every few seconds
 *  • audio + subtitle choice, ±10 s, seek bar
 *  • settings like the website's player: speed, night sound, picture fit, sleep timer, subtitle size
 *  • live: channel list and multi-view (2–4 channels at once, as many as the account's lines)
 */
final class PlayerVC: UIViewController, UIGestureRecognizerDelegate {
    /// the open player (watch-together reaches it here)
    static weak var current: PlayerVC?
    private var partyMute = false              // a channel the room asked for is still being resolved
    private let o: [String: Any]
    private weak var host: WebVC?
    private var player = VLCMediaPlayer()
    private var startReq = 0, gone = false
    private let video = UIView()
    private let overlay = UIView()
    private let titleL = UILabel(), subL = UILabel(), msgL = UILabel(), curL = UILabel(), durL = UILabel()
    /// live: the badge, which turns into «Back to live» once the picture runs behind, and how far behind («−m:ss»)
    private let liveB = UIButton(type: .system), behindL = UILabel()
    private let slider = UISlider()
    private let spinner = UIActivityIndicatorView(style: .large)
    private var playB = UIButton(type: .system), prevB = UIButton(type: .system), nextB = UIButton(type: .system)
    private var backB = UIButton(type: .system), fwdB = UIButton(type: .system), tracksB = UIButton(type: .system), retryB = UIButton(type: .system)
    private var setB = UIButton(type: .system), listB = UIButton(type: .system), mvB = UIButton(type: .system), padB = UIButton(type: .system)
    private var audioB = UIButton(type: .system)
    /* the top bar: the title's small poster and its real facts (rating, year from the page; the picture's size from VLC) */
    private let thumb = UIImageView()
    private let badges = UIStackView()
    private var qualityShown = false
    /* a film's other copies on the account (quality / language), asked once after it starts; each is named by its quality */
    private var copies: [(it: Item, q: String)] = []
    private var copiesQ = ""                   // the quality of the copy on screen, as the provider measured it
    private var copiesAsked = false
    private var nos: [Int] = []               // live: channel numbers (the number pad)
    private var lastK = -1, chnoReq = 0, chnoN = 0
    private var subURL: URL?, subName = "", subShift: Double = 0   // a subtitle file from this phone
    private let osdL = UILabel()
    private var osdT: Timer?
    private var sleepT: Timer?, sleepAt: Date?
    private var snd = "std", fit = "contain", cue = "m", rate: Float = 1
    /* upright the whole picture shows (letterboxed) unless the viewer picks another fit while upright */
    private var fitPicked = false, fitSize = CGSize.zero
    private var upright: Bool { view.bounds.height > view.bounds.width }
    private var fitNow: String { upright && !fitPicked ? "contain" : fit }
    /// the menu panel (settings, tracks, number pad, media facts)
    private var menu: PMenu?
    /// a soft dark band behind the top and the bottom buttons: they stay readable over a bright picture or a channel's logo
    private let topShade = CAGradientLayer(), botShade = CAGradientLayer()
    private var cropC: UnsafeMutablePointer<CChar>?, ratioC: UnsafeMutablePointer<CChar>?
    private var ids: [String] = []             // live: channel ids (multi-view asks the page for other accounts' copies)
    private var lineMax: Int { ((o["account"] as? [String: Any])?["max"] as? Int) ?? 0 }
    /* multi-view */
    private final class Slot { let view = UIView(); var p = VLCMediaPlayer(); let label = UILabel(); var ch = -1; var acct = ""; var urls: [String] = []; var u = 0; var req = 0 }
    private var mv: [Slot]? = nil
    private var mvFocus = 0
    private let mvBox = UIView()
    private var mvReq = 0
    private var testDone = false
    private var viewTap: UITapGestureRecognizer!
    /// a clear sheet over the picture: the touches land here, never on VLC's own video view (which keeps them for itself)
    private let catcher = UIView()
    /* touch lock, the edge drags (brightness left, volume right), hold for 2×, pinch for the picture fit,
       the lock-screen controls, the network watch, the media facts and the playback report */
    private let lockB = UIButton(type: .system), unlockB = UIButton(type: .system)
    private var locked = false, unlockTok = 0
    private var panSide = 0, panFrom: Float = 0
    private let volView = MPVolumeView(frame: CGRect(x: -2000, y: -2000, width: 1, height: 1))
    private var holdRate: Float = 0
    private var netMon: NWPathMonitor?, netDown = false
    private var mSeekAt = Date.distantPast
    private var mOpen = Date(), mFirst: Double = -1, mStalls = 0, mStallMs: Double = 0, mStallAt: Date?, mFail = "", mWatch: Double = 0, mSent = false
    private var rdBytes: Int32 = -1, rdAt = Date(), rdBps: Double = 0

    private let live: Bool
    private var names: [String] = []           // channel names or episode titles
    private var rds: [Bool] = []               // live: which entries are radio stations
    private let radioV = UIView(), radioIcon = UIImageView(), radioName = UILabel()
    private var playerUA: String { let u = (o["ua"] as? String ?? "").trimmingCharacters(in: .whitespaces); return u.isEmpty ? SchemeHandler.UA : u }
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
    /* the viewer's intent and where a film last really played (a rebuild or a retry starts from there) */
    private var userPaused = false, pausedAt: Date?
    private var lastGood: Double = 0, everWorked = false, earlyEndAt: Double = -1
    /* live pause / rewind on the ONE stream already playing (VLC keeps a paused live stream in its timeshift files) */
    private var lvBehind: Double = 0, lvLastWall: Date?, lvLastT: Int32 = -1, lvSkip = 0, lvDropped = false, lvLogged = false
    /* stall guard (1 s) and the quiet auto-retry after a dropped line */
    private var guardT: Timer?
    private var wdT: Int32 = -1, wdN = 0, healHits: [Date] = []
    private var autoSince: Date?, autoLast = Date.distantPast
    /* skip intro, next episode before the credits, the kids' daily limit (what the page knows comes in the opts) */
    private let introB = UIButton(type: .system)
    private let nextBox = UIView(), nextL = UILabel()
    private let nextGo = UIButton(type: .system), nextNo = UIButton(type: .system)
    private var introAt: Double = 0, introDone = false, nextState = 0, nextLeft = 0, lastNext = Date()
    private var seekFrom: Double = -1, seekTo: Double = -1, seekAt: Date?
    private var kidsLeft: Double = -1, watched: Double = 0, kidsOver = false
    private var autoNext = true
    private var tx: [String: Any] { o["tx"] as? [String: Any] ?? [:] }
    private func txt(_ k: String, _ a: String, _ e: String) -> String { let v = tx[k] as? String ?? ""; return v.isEmpty ? tr(a, e) : v }
    private var isEp: Bool { (o["type"] as? String) == "ep" && o["episodes"] != nil }

    private var ar: Bool { (o["lang"] as? String ?? Locale.preferredLanguages.first ?? "").hasPrefix("ar") }
    private func tr(_ a: String, _ e: String) -> String { ar ? a : e }

    init(opts: [String: Any], host: WebVC) {
        o = opts; self.host = host
        live = (opts["type"] as? String) == "live"
        super.init(nibName: nil, bundle: nil)
        if (opts["local"] as? Bool) != true { Dl.shared.hold() }      // one stream: the download waits while watching
        urls = (opts["urls"] as? [[String]]) ?? []
        if live, let L = opts["list"] as? [[String: Any]] { names = L.map { $0["n"] as? String ?? "" }; ids = L.map { "\($0["id"] ?? "")" }; nos = L.map { ($0["no"] as? NSNumber)?.intValue ?? Int("\($0["no"] ?? "")") ?? 0 }; rds = L.map { ($0["rd"] as? NSNumber)?.intValue == 1 }; k = opts["index"] as? Int ?? 0 }
        else if let E = opts["episodes"] as? [[String: Any]] {
            names = E.map { e in
                let se = e["se"].map { "\($0)" } ?? "", ep = e["e"].map { "\($0)" } ?? ""
                let t = e["t"] as? String ?? ""
                return se.isEmpty ? t : "S\(se) E\(ep)" + (t.isEmpty ? "" : " · " + t)
            }
            k = opts["epIndex"] as? Int ?? 0
        } else { names = [opts["title"] as? String ?? ""]; k = 0 }
        if k < 0 || k >= urls.count { k = 0 }
        if let v = opts["snd"] as? String, v == "night" { snd = v }
        if let v = opts["fit"] as? String, ["contain", "cover", "fill"].contains(v) { fit = v }
        if let v = opts["cue"] as? String, ["s", "m", "l"].contains(v) { cue = v }
        introAt = (opts["intro"] as? NSNumber)?.doubleValue ?? 0
        kidsLeft = (opts["kl"] as? NSNumber)?.doubleValue ?? -1
        autoNext = (opts["autoNext"] as? Bool) ?? true
    }
    required init?(coder: NSCoder) { fatalError() }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.semanticContentAttribute = .forceLeftToRight   // the seek bar and controls keep their layout in every language
        view.backgroundColor = .black
        video.backgroundColor = .black
        video.frame = view.bounds; video.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(video)
        player.drawable = video
        video.isUserInteractionEnabled = false
        buildRadio()
        catcher.frame = view.bounds; catcher.autoresizingMask = [.flexibleWidth, .flexibleHeight]; catcher.backgroundColor = .clear
        view.addSubview(catcher)
        buildOverlay()
        viewTap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        viewTap.delegate = self; viewTap.cancelsTouchesInView = false
        catcher.addGestureRecognizer(viewTap)
        // a second way back that never needs the buttons: double tap on a side jumps 10 s, a swipe down closes
        let dbl = UITapGestureRecognizer(target: self, action: #selector(doubleTapped(_:))); dbl.numberOfTapsRequired = 2; dbl.delegate = self
        catcher.addGestureRecognizer(dbl)
        viewTap.require(toFail: dbl)
        let ovTap = UITapGestureRecognizer(target: self, action: #selector(tapped)); ovTap.delegate = self; ovTap.cancelsTouchesInView = false
        overlay.addGestureRecognizer(ovTap)       // the dimmed sheet itself: a tap on it hides the buttons again
        // drag the picture down to close (a pan, not a swipe: it also catches slow drags)
        let down = UIPanGestureRecognizer(target: self, action: #selector(dragged(_:))); down.delegate = self; down.cancelsTouchesInView = false
        down.maximumNumberOfTouches = 1       // two fingers are the pinch
        view.addGestureRecognizer(down)
        UIApplication.shared.isIdleTimerDisabled = true
        PlayerVC.current = self
        let at0 = live ? 0 : (o["startAt"] as? Double ?? 0)
        graceFrom = Date()
        start(at: at0)
        Party.shared.opened(self, at: at0)      // watch-together: tell the room
        buildExtras()
        timer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
        guardT = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.guardTick() }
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
        overlay.backgroundColor = UIColor.black.withAlphaComponent(0.2)
        topShade.colors = [UIColor.black.withAlphaComponent(0.82).cgColor, UIColor.black.withAlphaComponent(0.45).cgColor, UIColor.black.withAlphaComponent(0).cgColor]
        topShade.locations = [0, 0.55, 1]
        botShade.colors = [UIColor.black.withAlphaComponent(0).cgColor, UIColor.black.withAlphaComponent(0.72).cgColor]
        overlay.layer.insertSublayer(topShade, at: 0); overlay.layer.insertSublayer(botShade, at: 0)
        view.addSubview(overlay)
        let g = overlay.safeAreaLayoutGuide

        let close = UIButton(type: .system); icon(close, "chevron.backward", 22, #selector(closeTap)); close.accessibilityIdentifier = "player.close"
        close.accessibilityLabel = L.t("back")
        icon(tracksB, "captions.bubble", 20, #selector(tracksTap)); tracksB.accessibilityLabel = L.t("subtitles")
        icon(audioB, "speaker.wave.2", 20, #selector(audioTap)); audioB.accessibilityLabel = L.t("audio")
        titleL.font = .systemFont(ofSize: 18, weight: .bold); titleL.textColor = .white
        subL.font = .systemFont(ofSize: 13, weight: .medium); subL.textColor = UIColor.white.withAlphaComponent(0.7)
        // live: «● LIVE»; behind the live point it becomes a «Back to live» button with «−m:ss» beside it
        let red = UIColor(red: 1, green: 0.27, blue: 0.23, alpha: 1)
        liveB.setTitle("● " + L.t("live_badge"), for: .normal); liveB.setTitleColor(red, for: .normal); liveB.tintColor = red
        liveB.titleLabel?.font = .systemFont(ofSize: 13, weight: .bold)
        liveB.contentEdgeInsets = UIEdgeInsets(top: 3, left: 0, bottom: 3, right: 0); liveB.layer.cornerRadius = 12
        liveB.addTarget(self, action: #selector(liveTap), for: .touchUpInside)
        liveB.isUserInteractionEnabled = false; liveB.accessibilityTraits = .staticText; liveB.accessibilityLabel = L.t("live_badge")
        behindL.font = .monospacedDigitSystemFont(ofSize: 13, weight: .semibold); behindL.textColor = .white; behindL.isHidden = true
        let liveRow = UIStackView(arrangedSubviews: [liveB, behindL]); liveRow.axis = .horizontal; liveRow.spacing = 8; liveRow.alignment = .center
        liveRow.isHidden = !live
        badges.axis = .horizontal; badges.spacing = 6; badges.alignment = .center
        fillBadges()
        let titles = UIStackView(arrangedSubviews: [titleL, subL, liveRow, badges]); titles.axis = .vertical; titles.spacing = 2; titles.alignment = .leading
        titles.setCustomSpacing(6, after: liveRow); titles.setCustomSpacing(6, after: subL)
        thumb.contentMode = .scaleAspectFill; thumb.clipsToBounds = true; thumb.layer.cornerRadius = 6
        thumb.backgroundColor = UIColor.white.withAlphaComponent(0.08); thumb.isUserInteractionEnabled = false
        let art = o["poster"] as? String ?? ""
        thumb.isHidden = live || art.isEmpty
        if !art.isEmpty { Img.shared.load(art, into: thumb) }
        let head = UIStackView(arrangedSubviews: [thumb, titles]); head.axis = .horizontal; head.spacing = 10; head.alignment = .center
        head.translatesAutoresizingMaskIntoConstraints = false
        icon(setB, "ellipsis.circle", 21, #selector(settingsTap)); setB.accessibilityLabel = L.t("settings")
        icon(listB, "list.bullet", 20, #selector(listTap)); listB.accessibilityLabel = L.t("ch_list")
        icon(mvB, "square.grid.2x2", 20, #selector(mvTap)); mvB.accessibilityLabel = L.t("multiview")
        icon(padB, "number", 20, #selector(padTap)); padB.accessibilityLabel = L.t("ch_pad")
        padB.isHidden = !live || ids.isEmpty
        listB.isHidden = !(live && urls.count > 1)
        mvB.isHidden = !(live && urls.count > 1 && lineMax >= 2)
        icon(lockB, "lock", 20, #selector(lockTap)); lockB.accessibilityLabel = tr("اقفل الشاشة", "Lock the screen")
        let tools = UIStackView(arrangedSubviews: [padB, mvB, listB, tracksB, audioB, lockB, setB]); tools.spacing = 6; tools.translatesAutoresizingMaskIntoConstraints = false
        [padB, mvB, listB, setB, audioB, lockB].forEach { $0.widthAnchor.constraint(equalToConstant: 44).isActive = true; $0.heightAnchor.constraint(equalToConstant: 44).isActive = true }
        [close, tools, head].forEach { overlay.addSubview($0) }
        osdL.textColor = .white; osdL.font = .systemFont(ofSize: 15, weight: .bold); osdL.textAlignment = .center
        osdL.backgroundColor = UIColor.black.withAlphaComponent(0.6); osdL.layer.cornerRadius = 10; osdL.clipsToBounds = true
        osdL.translatesAutoresizingMaskIntoConstraints = false; osdL.isHidden = true
        view.addSubview(osdL)

        icon(playB, "pause.fill", 34, #selector(playTap)); playB.accessibilityLabel = L.t("pl_pause")
        icon(backB, "gobackward.10", 26, #selector(backTap)); backB.accessibilityLabel = L.t("pl_back10")
        icon(fwdB, "goforward.10", 26, #selector(fwdTap)); fwdB.accessibilityLabel = L.t("pl_fwd10")
        icon(prevB, live ? "chevron.up" : "backward.end.fill", 24, #selector(prevTap))
        icon(nextB, live ? "chevron.down" : "forward.end.fill", 24, #selector(nextTap))
        prevB.accessibilityLabel = live ? L.t("ch_prev") : tr("الحلقة السابقة", "Previous episode")
        nextB.accessibilityLabel = live ? L.t("ch_next") : L.t("next_ep")
        let mid = UIStackView(arrangedSubviews: [prevB, backB, playB, fwdB, nextB]); mid.spacing = 34; mid.alignment = .center
        mid.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(mid)
        backB.isHidden = live; fwdB.isHidden = live      // live: shown only while VLC reports a rewind window (lvPaint)
        let many = urls.count > 1
        prevB.isHidden = !many; nextB.isHidden = !many

        [curL, durL].forEach { $0.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium); $0.textColor = .white; $0.translatesAutoresizingMaskIntoConstraints = false; overlay.addSubview($0) }
        slider.minimumTrackTintColor = UIColor(red: 1, green: 0.27, blue: 0.23, alpha: 1)
        slider.translatesAutoresizingMaskIntoConstraints = false
        slider.addTarget(self, action: #selector(seekStart), for: .touchDown)
        slider.addTarget(self, action: #selector(seekEnd), for: [.touchUpInside, .touchUpOutside, .touchCancel])
        slider.accessibilityLabel = L.t("pl_pos")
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
            head.leadingAnchor.constraint(equalTo: close.trailingAnchor, constant: 6), head.topAnchor.constraint(equalTo: close.topAnchor, constant: -2),
            head.trailingAnchor.constraint(lessThanOrEqualTo: tools.leadingAnchor, constant: -12),
            thumb.widthAnchor.constraint(equalToConstant: 34), thumb.heightAnchor.constraint(equalToConstant: 50),
            tools.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -16), tools.centerYAnchor.constraint(equalTo: close.centerYAnchor),
            osdL.centerXAnchor.constraint(equalTo: view.centerXAnchor), osdL.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 70),
            osdL.heightAnchor.constraint(equalToConstant: 40), osdL.widthAnchor.constraint(greaterThanOrEqualToConstant: 120),
            tracksB.widthAnchor.constraint(equalToConstant: 44), tracksB.heightAnchor.constraint(equalToConstant: 44),
            // the bottom: the time and the seek bar, then the buttons under them (live: the channel buttons in the middle as before)
            mid.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            live ? mid.centerYAnchor.constraint(equalTo: overlay.centerYAnchor) : mid.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -8),
            curL.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 20),
            // live: the rewind bar (when there is one) sits at the bottom, under the channel buttons in the middle
            live ? curL.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -14) : curL.bottomAnchor.constraint(equalTo: mid.topAnchor, constant: -6),
            durL.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20), durL.centerYAnchor.constraint(equalTo: curL.centerYAnchor),
            slider.leadingAnchor.constraint(equalTo: curL.trailingAnchor, constant: 12), slider.trailingAnchor.constraint(equalTo: durL.leadingAnchor, constant: -12),
            slider.centerYAnchor.constraint(equalTo: curL.centerYAnchor),
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            msgL.centerXAnchor.constraint(equalTo: view.centerXAnchor), msgL.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            msgL.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, multiplier: 0.8),
            retryB.centerXAnchor.constraint(equalTo: view.centerXAnchor), retryB.topAnchor.constraint(equalTo: msgL.bottomAnchor, constant: 18),
        ])
        buildEpTools()
        if ar { view.semanticContentAttribute = .forceRightToLeft; overlay.semanticContentAttribute = .forceRightToLeft }
        updateTitles()
    }
    private func buildRadio() {
        radioV.frame = view.bounds; radioV.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        radioV.backgroundColor = UIColor(red: 0.07, green: 0.065, blue: 0.06, alpha: 1); radioV.isHidden = true; radioV.isUserInteractionEnabled = false
        radioIcon.image = UIImage(systemName: "radio", withConfiguration: UIImage.SymbolConfiguration(pointSize: 64, weight: .regular))
        radioIcon.tintColor = UIColor(red: 1, green: 0.54, blue: 0.07, alpha: 1); radioIcon.contentMode = .center
        radioName.textColor = .white; radioName.font = .systemFont(ofSize: 20, weight: .bold); radioName.textAlignment = .center; radioName.numberOfLines = 2
        let st = UIStackView(arrangedSubviews: [radioIcon, radioName]); st.axis = .vertical; st.spacing = 18; st.alignment = .center
        st.translatesAutoresizingMaskIntoConstraints = false
        radioV.addSubview(st)
        NSLayoutConstraint.activate([st.centerXAnchor.constraint(equalTo: radioV.centerXAnchor), st.centerYAnchor.constraint(equalTo: radioV.centerYAnchor),
                                     st.leadingAnchor.constraint(greaterThanOrEqualTo: radioV.leadingAnchor, constant: 24), radioIcon.heightAnchor.constraint(equalToConstant: 110)])
        view.addSubview(radioV)
        if !UIAccessibility.isReduceMotionEnabled {   // a slow breath while the station plays
            UIView.animate(withDuration: 1.6, delay: 0, options: [.autoreverse, .repeat, .allowUserInteraction, .curveEaseInOut]) { self.radioIcon.alpha = 0.45 }
        }
    }
    private func updateTitles() {
        let isRadio = live && rds.indices.contains(k) && rds[k]
        radioV.isHidden = !isRadio
        if isRadio { radioName.text = names.indices.contains(k) ? names[k] : "" }
        let t = o["title"] as? String ?? ""
        if live { titleL.text = names.indices.contains(k) ? names[k] : t; subL.text = nil }
        else if o["episodes"] != nil { titleL.text = t; subL.text = names.indices.contains(k) ? names[k] : nil }
        else { titleL.text = t; subL.text = o["sub"] as? String }
    }
    /// small facts under the title: only what is known (the page's rating and year, the picture's real size once it plays)
    private func badge(_ t: String, hot: Bool = false) -> UILabel {
        let l = PadLabel(); l.text = t; l.font = .systemFont(ofSize: 11, weight: .bold)
        l.textColor = hot ? UIColor(red: 1, green: 0.54, blue: 0.07, alpha: 1) : .white
        l.backgroundColor = UIColor.white.withAlphaComponent(0.14); l.layer.cornerRadius = 5; l.clipsToBounds = true
        l.pad = UIEdgeInsets(top: 2, left: 6, bottom: 2, right: 6)
        return l
    }
    private func fillBadges() {
        badges.arrangedSubviews.forEach { $0.removeFromSuperview() }
        let r = (o["r"] as? NSNumber)?.doubleValue ?? 0
        if r > 0 { badges.addArrangedSubview(badge(String(format: "★ %.1f", r), hot: true)) }
        let y = "\(o["year"] ?? "")"
        if !y.isEmpty && y != "<null>" && y != "0" { badges.addArrangedSubview(badge(y)) }
        if qualityShown {
            let q = decodedQ
            if !q.isEmpty { badges.addArrangedSubview(badge(q)) }
        }
        badges.isHidden = badges.arrangedSubviews.isEmpty
    }
    private func showOverlay() {
        if locked { return }
        if overlay.isHidden { overlay.alpha = 0; overlay.isHidden = false; UIView.animate(withDuration: 0.18) { self.overlay.alpha = 1 } }
        hideAt = Date().addingTimeInterval(5)
    }
    private func hideOverlay() {
        guard !overlay.isHidden else { return }
        UIView.animate(withDuration: 0.25, animations: { self.overlay.alpha = 0 }) { _ in if self.overlay.alpha == 0 { self.overlay.isHidden = true; self.overlay.alpha = 1 } }
    }
    @objc private func tapped() { if locked { flashUnlock(); return }; if overlay.isHidden || overlay.alpha < 1 { showOverlay() } else { hideOverlay() } }
    @objc private func doubleTapped(_ g: UITapGestureRecognizer) {
        if locked { flashUnlock(); return }
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        let fwd = g.location(in: view).x > view.bounds.midX
        if live && lvDvr { lvJump(fwd ? 10 : -10); osd(fwd ? "» 10" : "10 «"); return }
        guard !live, mv == nil else { tapped(); return }
        let t = Double(player.time.intValue) / 1000, d = Double(player.media?.length.intValue ?? 0) / 1000
        var to = t + (fwd ? 10 : -10); if d > 0 { to = min(to, d - 2) }; to = max(0, to)
        player.time = VLCTime(int: Int32(to * 1000))
        osd(fwd ? "» 10" : "10 «")
        Party.shared.user(self, pos: to)
    }
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith o: UIGestureRecognizer) -> Bool { !(g === viewTap && o is UITapGestureRecognizer && (o as! UITapGestureRecognizer).numberOfTapsRequired == 2) }
    func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive t: UITouch) -> Bool {
        // the buttons, the seek bar and the lists keep their own touches
        var v = t.view
        while let x = v { if x is UIControl || x is UITableView || x is PMenu { return false }; v = x.superview }
        return true
    }

    /* ── playback ── */
    /// `quiet`: an automatic retry while the error stays on screen (the message and its Retry button are left as they are)
    /// the playing VLC is closed on a side queue and a fresh one takes the screen (see VLCOff)
    private func swapPlayer(then: (() -> Void)? = nil) {
        let old = player
        startReq += then == nil ? 1 : 0
        player = VLCMediaPlayer(); player.drawable = video
        VLCOff.stop(old, then: then)
    }
    private func start(at seconds: Double, quiet: Bool = false) {
        guard urls.indices.contains(k), urls[k].indices.contains(alt) else { return fail() }
        guard let u = URL(string: urls[k][alt]) else { return fail() }
        if !quiet { hideMsg(); spinner.startAnimating() }
        let m = VLCMedia(url: u)
        m.addOption(":network-caching=" + (live ? "1500" : "800"))
        m.addOption(":http-user-agent=" + playerUA)
        m.addOption(":http-reconnect")
        // live pause: VLC cannot pause the provider, so it keeps reading the same stream into timeshift files here
        // and plays on from the paused second (the app's own temporary folder, emptied by the system)
        if live { m.addOption(":input-timeshift-path=" + NSTemporaryDirectory()) }
        if seconds > 5 { m.addOption(":start-time=\(Int(seconds))") }
        m.addOption(":freetype-rel-fontsize=" + cueSize())
        if let su = subURL { m.addOption(":sub-file=" + su.path); if subShift != 0 { m.addOption(":sub-delay=\(Int((subShift * 10).rounded()))") } }
        startReq += 1; let my = startReq
        let go = { [weak self] in
            guard let s = self, s.startReq == my, !s.gone else { return }
            s.player.media = m
            s.player.play()
            s.applySound(); s.applyFit(); if !s.live { s.player.rate = s.rate }
        }
        if player.media != nil { swapPlayer(then: go) } else { VLCOff.after(go) }
        openedAt = Date(); slowSaid = false; worked = false; tracksPicked = false; lastTimeMs = -1; stuckSince = nil
        userPaused = false; pausedAt = nil; wdT = -1; wdN = 0
        lvBehind = 0; lvLastWall = nil; lvLastT = -1; lvSkip = 0; lvDropped = false; lvLogged = false
        if !live { lastGood = seconds }
        if qualityShown { qualityShown = false; fillBadges() }
        paintPlay(paused: false)
        updateTitles()
        if live { lvPaint() }
    }
    /* a one-connection line: the provider keeps the last stream (the previous title, the previous player) open a few
       seconds after it closed, and refuses the new one meanwhile. Before the first picture of a title, a refusal in its
       first 12 s is tried again quietly every 2 s under the spinner; the message only comes if it lasts */
    private var graceFrom: Date?, slowSaid = false
    private func failOrWait(auto: Bool) {
        if !everWorked, !worked, let g = graceFrom, Date().timeIntervalSince(g) < 12 {
            alt = 0; spinner.startAnimating()
            NSLog("shoof: not open yet (the line may still be held), again in 2 s")
            let my = k
            DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
                guard let s = self, s.view.window != nil, s.k == my, s.msgL.isHidden, !s.worked else { return }
                s.start(at: s.resumeAt())
            }
            return
        }
        fail(auto: auto)
    }
    private func nextAddress() -> Bool {
        if alt + 1 < urls[k].count { alt += 1; start(at: resumeAt()); return true }
        return false
    }
    private func currentSeconds() -> Double { live ? 0 : Double(max(0, player.time.intValue)) / 1000 }
    /// where a rebuilt / retried film starts: the last second that really played (VLC's clock can read 0 after an error)
    private func resumeAt() -> Double { if live { return 0 }; let c = currentSeconds(); return c > 1 ? c : lastGood }
    private func paintPlay(paused: Bool) {
        playB.setImage(UIImage(systemName: paused ? "play.fill" : "pause.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 34, weight: .semibold)), for: .normal)
        playB.accessibilityLabel = L.t(paused ? "play" : "pl_pause")
    }

    private func tick() {
        if mv != nil { mvTick(); return }
        if player.isPlaying { watched += 0.5; mWatch += 0.5 }
        mRead()
        if kidsLeft >= 0 && watched >= kidsLeft && !kidsOver { kidsOver = true; closeTap(); return }
        if !overlay.isHidden, Date() > hideAt, player.isPlaying, !seeking { hideOverlay() }
        if overlay.isHidden && !player.isPlaying && worked && (player.state == .paused || player.state == .error || player.state == .stopped) { showOverlay() }
        if !tracksPicked && worked && player.isPlaying && (live || player.time.intValue > 600) { autoTracks() }
        if worked && !testDone { testHooks() }
        let st = player.state
        let t = player.time.intValue, d = player.media?.length.intValue ?? 0
        // VLCKit often keeps reporting .buffering while the picture plays: the clock moving is the real sign
        let moving = t > 0 && lastTimeMs >= 0 && t != lastTimeMs
        if moving { spinner.stopAnimating() }
        if !worked && (moving || (st == .playing && (t > 0 || live))) {
            worked = true; everWorked = true
            hideMsg(); spinner.stopAnimating()
            if mFirst < 0 { mFirst = Date().timeIntervalSince(mOpen) }
            mFail = ""
            if autoSince != nil { NSLog("shoof: auto retry worked"); autoSince = nil }
            if let u = urls[k].indices.contains(alt) ? urls[k][alt] : nil {
                host?.js("window.__shoofWorked&&window.__shoofWorked(" + WebVC.jsString(u) + ")")
            }
            Party.shared.playerReady(self)
            loadCopies()
        }
        // where the film really is (a rebuild or a retry starts here)
        if !live && worked && t > 0 && st != .error && st != .ended && st != .stopped { lastGood = Double(t) / 1000 }
        // a quiet retry is running under the message: its own failures wait for the next try (guardTick)
        let quietRetry = autoSince != nil || !msgL.isHidden
        // a stall: the clock stood still 2 s or more while it should play. A jump of the clock is a seek: its own wait
        // (and the first seconds after the picture) do not count
        if lastTimeMs >= 0 && abs(Int(t) - Int(lastTimeMs)) > 2500 { mSeekAt = Date() }
        let playingState = st == .playing || st == .buffering
        if worked && !moving && playingState && !userPaused && !seeking && mFirst >= 0 && Date().timeIntervalSince(mOpen) > mFirst + 3 && Date().timeIntervalSince(mSeekAt) > 4 {
            if mStallAt == nil { mStallAt = Date() }
        } else if let a = mStallAt {
            let ms = Date().timeIntervalSince(a) * 1000
            if moving && ms >= 2000 && Date().timeIntervalSince(mSeekAt) > 4 { mStalls += 1; mStallMs += ms }
            mStallAt = nil
        }
        switch st {
        case .playing:
            if live { spinner.stopAnimating() }
        case .buffering, .opening: if !worked && msgL.isHidden { spinner.startAnimating() }
        case .error:
            if lastState != .error && !quietRetry { if !nextAddress() { failOrWait(auto: everWorked) } }
        case .ended, .stopped:
            if (lastState == .playing || lastState == .buffering) && !quietRetry && !lvDropped {
                let ds = Double(d) / 1000
                if live { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in if let s = self, s.msgL.isHidden, s.autoSince == nil, !s.lvDropped { s.start(at: 0) } } }
                // a film that "ends" far from its end: the line dropped. Once per place, from the same second
                // (a wrong length in the file must not stop the next episode for ever)
                else if worked && ds > 300 && lastGood < ds - 120 && lastGood < ds * 0.9 && lastGood > earlyEndAt + 30 {
                    earlyEndAt = lastGood; NSLog("shoof: ended early at %.0f of %.0f", lastGood, ds); heal(from: lastGood)
                }
                else if worked && o["episodes"] != nil && k + 1 < urls.count && (!isEp || (autoNext && nextState != 2)) { report(force: true); go(k + 1) }
                else if worked { report(force: true); closeTap() }
                else if !nextAddress() { failOrWait(auto: false) }
            }
        default: break
        }
        lastState = st
        if live && mv == nil { lvTrack(t); lvPaint() }
        // nothing for 20 s: the address is dead or the line is busy
        // VLC still opening (a slow first answer through the relay): the failure text used to come at 20 s and the film
        // then started under it. Now a calm word at 12 s, and the failure only at 45 s; a stream that gave up
        // (error, ended) is handled above at once
        let opening = st == .opening || st == .buffering, waited = Date().timeIntervalSince(openedAt)
        if !worked && opening && waited > 12 && !slowSaid && msgL.isHidden { slowSaid = true; osd(tr("الاتّصال بطيء، لحظات ويشتغل…", "Slow connection, starting in a moment…")) }
        // the long wait only on the last copy: a dead first copy still hands over to the next one at 20 s
        let lastCopy = !urls.indices.contains(k) || alt + 1 >= urls[k].count
        if !worked && waited > (opening && lastCopy ? 45 : 20) && msgL.isHidden { if !nextAddress() { fail(auto: everWorked) } }
        if !live && !seeking && d > 0 {
            slider.value = Float(t) / Float(d)
            curL.text = fmt(t); durL.text = fmt(d)
        }
        lastTimeMs = t
        if worked && !qualityShown && !live && player.videoSize.height > 0 { qualityShown = true; fillBadges() }
        epTick(t, d)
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
    /// `auto`: the stream had played and then dropped (not a refused or busy line, which never starts):
    /// the message and its Retry stay, and the player quietly tries again every 10 s for two minutes
    private func fail(auto: Bool = false) {
        spinner.stopAnimating()
        mFail = netDown ? "net" : auto ? "net" : "other"
        if auto && autoSince == nil { autoSince = Date(); autoLast = Date(); NSLog("shoof: line dropped, auto retry on") }
        msgL.text = autoSince != nil ? L.t("p_err_net") : failText
        msgL.isHidden = false; retryB.isHidden = false
        showOverlay()
    }
    private var failText: String {
        tr("تعذّر التشغيل. إذا حسابك يسمح باتّصال واحد، سكّر المشغّلات الثانية وجرّب بعد شوي.",
           "Can't play this. If your account allows one connection, close other players and try again shortly.")
    }
    private func hideMsg() { msgL.isHidden = true; retryB.isHidden = true }

    /* ── live: how far behind the live point the picture runs, measured, not guessed:
       the wall clock against the stream's own clock (a pause, a stall or a rewind adds to it) ── */
    /// VLC reports a rewind window on this live stream (HLS with a long playlist); a raw TS stream has none
    private var lvDvr: Bool { live && mv == nil && player.isSeekable && (player.media?.length.intValue ?? 0) > 20_000 }
    private func lvTrack(_ t: Int32) {
        let now = Date()
        defer { lvLastWall = now; lvLastT = t }
        guard worked, t >= 0, lvLastT >= 0, let w = lvLastWall else { return }
        if !lvLogged {
            lvLogged = true
            NSLog("shoof: live seekable=%d canPause=%d length=%d time=%d", player.isSeekable ? 1 : 0, player.canPause ? 1 : 0, player.media?.length.intValue ?? 0, t)
        }
        if lvSkip > 0 { lvSkip -= 1; return }          // our own jump: counted by hand in lvJump / seekEnd
        let dw = now.timeIntervalSince(w), dt = Double(Int64(t) - Int64(lvLastT)) / 1000
        if dt < -1 { return }                          // the stream's clock went back by itself: not a delay
        if dt - dw > 5 && dt - dw > lvBehind + 5 { return }   // a jump far beyond what we were behind: a discontinuity
        lvBehind = max(0, lvBehind + dw - dt)
    }
    private func lvPaint() {
        guard live else { return }
        let dvr = lvDvr
        if backB.isHidden == dvr { backB.isHidden = !dvr; fwdB.isHidden = !dvr; slider.isHidden = !dvr }
        if dvr && !seeking, let len = player.media?.length.intValue, len > 0 { slider.value = Float(max(0, player.time.intValue)) / Float(len) }
        let behind = mv == nil && worked && (lvBehind > 12 || lvDropped)
        let title = behind ? L.t("go_live") : "● " + L.t("live_badge")
        if liveB.title(for: .normal) != title {
            UIView.performWithoutAnimation { liveB.setTitle(title, for: .normal); liveB.layoutIfNeeded() }
            liveB.backgroundColor = behind ? UIColor.white.withAlphaComponent(0.16) : .clear
            liveB.contentEdgeInsets = behind ? UIEdgeInsets(top: 4, left: 12, bottom: 4, right: 12) : UIEdgeInsets(top: 3, left: 0, bottom: 3, right: 0)
            liveB.isUserInteractionEnabled = behind
            liveB.accessibilityTraits = behind ? .button : .staticText
            liveB.accessibilityLabel = behind ? L.t("go_live") : L.t("live_badge")
        }
        let bt = behind && lvBehind > 12 ? "−" + mss(lvBehind) : nil
        if behindL.text != bt { behindL.text = bt; behindL.isHidden = bt == nil }
    }
    private func mss(_ s: Double) -> String {
        let x = max(0, Int(s.rounded())), h = x / 3600, m = (x % 3600) / 60, ss = x % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, ss) : String(format: "%d:%02d", m, ss)
    }
    /// ±10 s inside the window VLC keeps seekable (only shown when there is one)
    private func lvJump(_ d: Double) {
        guard lvDvr else { return }
        let t = Int64(max(0, player.time.intValue)), len = Int64(player.media?.length.intValue ?? 0)
        let step = d < 0 ? d : min(d, lvBehind)           // forward never past the live point
        var to = t + Int64(step * 1000); to = max(0, min(len, to))
        let moved = Double(to - t) / 1000
        guard abs(moved) >= 1 else { showOverlay(); return }
        lvBehind = max(0, lvBehind - moved); lvSkip = 3
        player.time = VLCTime(int: Int32(to))
        lvPaint(); showOverlay()
    }
    /// «Back to live»: the same one stream opened again at the live point (VLC closes the old connection first)
    @objc private func liveTap() {
        guard live, mv == nil, lvBehind > 12 || lvDropped else { return }
        NSLog("shoof: back to live (behind %.0f s)", lvBehind)
        alt = 0
        start(at: 0)
        osd(L.t("live_badge")); showOverlay()
    }

    /* ── stall guard: the picture stopped while it should play → a nudge at 4 s, then the stream again
       (live: at the live point; films: the same second) after 10 s live / 15 s films / 25 s before the first frame.
       Three rebuilds in two minutes → the error with Retry (and the quiet auto-retry) ── */
    private func guardTick() {
        guard mv == nil else { wdN = 0; return }
        let now = Date()
        // a live pause kept 15 min: let the stream go (the provider's line, the phone's storage); play opens it at live
        if live, userPaused, !lvDropped, let p = pausedAt, now.timeIntervalSince(p) > 900 {
            lvDropped = true; swapPlayer(); NSLog("shoof: live paused 15 min, stream closed")
            lvPaint()
        }
        if !msgL.isHidden {
            if let s = autoSince {
                if now.timeIntervalSince(s) > 120 { autoSince = nil; msgL.text = failText; NSLog("shoof: auto retry gave up") }
                else if now.timeIntervalSince(autoLast) >= 10 {
                    autoLast = now; alt = 0
                    NSLog("shoof: auto retry %@ at %.0f", live ? "live" : "vod", resumeAt())
                    start(at: resumeAt(), quiet: true)
                }
            }
            wdN = 0; return
        }
        let st = player.state, t = player.time.intValue
        let wants = !userPaused && !seeking && !lvDropped && autoSince == nil && st != .paused && st != .stopped && st != .ended && st != .error
            && urls.indices.contains(k) && !urls[k].isEmpty && UIApplication.shared.applicationState == .active
        // moving = more than 0.3 s in a second (the 0.2 s hop below does not count as moving)
        // any tick of the clock counts as moving (a slow phone still plays); only a clock frozen in place is a stall
        if !wants || t != wdT { wdT = t; wdN = 0; return }
        wdN += 1
        if wdN == 4 && worked {
            NSLog("shoof: stall 4 s (%@ t=%d), nudge", live ? "live" : "vod", t)
            // hop over a hole; the count goes on if the clock only shows the hop and stays stuck there
            player.play()
        }
        let lim = !worked ? 50 : live ? 10 : 20
        if wdN >= lim { wdN = 0; heal() }
    }
    private func heal(from: Double? = nil) {
        let now = Date()
        healHits = healHits.filter { now.timeIntervalSince($0) < 120 }
        if healHits.count >= 3 {
            healHits = []
            NSLog("shoof: 3 heals in 2 min, showing the error")
            swapPlayer()
            fail(auto: everWorked)
            return
        }
        healHits.append(now)
        let at = live ? 0 : (from ?? resumeAt())
        NSLog("shoof: heal %@ at %.0f", live ? "live" : "vod", at)
        osd(L.t("pl_heal"))
        start(at: at)
    }

    private var resolveReq = 0
    func resolved(_ req: Int, _ n: Int, _ us: [String]) {
        guard req == resolveReq, urls.indices.contains(n) else { return }
        if us.isEmpty { spinner.stopAnimating(); msgL.text = tr("هاي القناة ما اشتغلت", "This channel did not play"); msgL.isHidden = false; showOverlay(); return }
        urls[n] = us; go(n)
    }
    private func go(_ n: Int) {
        guard urls.indices.contains(n) else { return }
        if urls[n].isEmpty && live {   // a portal link is fetched when the channel is chosen
            resolveReq += 1; spinner.startAnimating()
            if n != k { titleL.text = names.indices.contains(n) ? names[n] : titleL.text }
            partyMute = Party.shared.quiet
            host?.js("window.__shoofResolve&&window.__shoofResolve(\(resolveReq),\(n))"); return
        }
        report(force: true)
        if n != k { mSend(); mBegin() }
        if n != k { lastK = k }
        if !live { subURL = nil; subName = ""; subShift = 0 }   // a file belongs to one title
        epReset()
        everWorked = false; autoSince = nil; healHits = []; earlyEndAt = -1
        k = n; alt = 0; graceFrom = Date()
        start(at: 0)
        if live { host?.js("window.__shoofLive&&window.__shoofLive(\(k))") }
        showOverlay()
        if partyMute || Party.shared.quiet { partyMute = false } else { Party.shared.opened(self, at: 0) }
    }

    /* ── buttons ── */
    @objc private func playTap() {
        // a live pause held so long that the stream was let go: play opens it again at the live point
        if live && lvDropped { alt = 0; start(at: 0); showOverlay(); return }
        let was = player.isPlaying
        if was { player.pause() } else { player.play() }
        userPaused = was; pausedAt = was ? Date() : nil
        paintPlay(paused: was)
        showOverlay()
        Party.shared.user(self, paused: was)
    }
    @objc private func backTap() {
        if live { lvJump(-10); return }
        let to = max(0, currentSeconds() - 10); player.jumpBackward(10); showOverlay(); Party.shared.user(self, pos: to)
    }
    @objc private func fwdTap() {
        if live { lvJump(10); return }
        let to = currentSeconds() + 10; player.jumpForward(10); showOverlay(); Party.shared.user(self, pos: to)
    }
    @objc private func prevTap() { go(live ? (k - 1 + urls.count) % urls.count : max(0, k - 1)) }
    @objc private func nextTap() { go(live ? (k + 1) % urls.count : min(urls.count - 1, k + 1)) }
    @objc private func retryTap() { autoSince = nil; healHits = []; alt = 0; graceFrom = Date(); start(at: resumeAt()) }
    @objc private func seekStart() { seeking = true; hideAt = .distantFuture }
    @objc private func seekEnd() {
        if live {      // the rewind window of a live stream (the bar is shown only when VLC has one)
            if lvDvr, let len = player.media?.length.intValue, len > 0 {
                let t = max(0, player.time.intValue), to = Int32(Double(len) * Double(slider.value))
                var moved = Double(Int64(to) - Int64(t)) / 1000
                if moved > lvBehind { moved = lvBehind }            // never past the live point
                lvBehind = max(0, lvBehind - moved); lvSkip = 3
                player.time = VLCTime(int: Int32(Int64(t) + Int64(moved * 1000)))
                lvPaint()
            }
            seeking = false; showOverlay(); return
        }
        let d = player.media?.length.intValue ?? 0
        if d > 0 {
            let from = currentSeconds(), to = Double(d) * Double(slider.value)
            player.time = VLCTime(int: Int32(to))
            seekFrom = from; seekTo = to / 1000; seekAt = Date()   // maybe the viewer skipping the intro: learnt if they keep watching
            Party.shared.user(self, pos: to / 1000)
        }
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
    @objc private func tracksTap() { trackSheet(audio: false, subs: true, from: tracksB) }
    @objc private func audioTap() { trackSheet(audio: true, subs: false, from: audioB) }
    /// the audio tracks and / or the subtitles the stream really has (and a subtitle file from the phone), in the menu panel
    private func trackSheet(audio: Bool, subs: Bool, from anchor: UIView) {
        showMenu(trackPage(audio: audio, subs: subs))
        showOverlay()
    }
    private func trackPage(audio: Bool, subs: Bool) -> PPage {
        PPage(title: audio && subs ? tr("الصوت والترجمة", "Audio & subtitles") : audio ? tr("الصوت", "Audio") : tr("الترجمة", "Subtitles"),
              make: { [weak self] in self?.trackRows(audio: audio, subs: subs) ?? [] })
    }
    private func trackRows(audio: Bool, subs: Bool) -> [PRow] {
        var R: [PRow] = []
        let an = audio ? ((player.audioTrackNames as? [Any]) ?? []) : [], ai = audio ? ((player.audioTrackIndexes as? [Any]) ?? []) : []
        for (n, i) in zip(an, ai) {
            guard let idx = (i as? NSNumber)?.int32Value, idx >= 0 else { continue }
            R.append(PRow(kind: .option, title: "\(n)", on: idx == player.currentAudioTrackIndex, act: { [weak self] in self?.player.currentAudioTrackIndex = idx }))
        }
        let sn = subs ? ((player.videoSubTitlesNames as? [Any]) ?? []) : [], si = subs ? ((player.videoSubTitlesIndexes as? [Any]) ?? []) : []
        for (n, i) in zip(sn, si) {
            guard let idx = (i as? NSNumber)?.int32Value else { continue }
            let name = idx < 0 ? tr("بلا ترجمة", "No subtitles") : "\(n)"
            R.append(PRow(kind: .option, title: name, on: idx == player.currentVideoSubTitleIndex, act: { [weak self] in self?.player.currentVideoSubTitleIndex = idx }))
        }
        if !live && subs {
            R.append(PRow(kind: .action, title: tr("ملفّ ترجمة من جهازك…", "Subtitle file from this phone…"), icon: "doc.text", act: { [weak self] in self?.pickSub() }))
            if subURL != nil {
                let sh = String(format: "%+.1f", subShift)
                R.append(PRow(kind: .stay, title: tr("قدّمها نصّ ثانية", "Earlier ½s"), value: sh, icon: "gobackward", act: { [weak self] in self?.shiftSub(-0.5) }))
                R.append(PRow(kind: .stay, title: tr("أخّرها نصّ ثانية", "Later ½s"), value: sh, icon: "goforward", act: { [weak self] in self?.shiftSub(0.5) }))
                if subShift != 0 { R.append(PRow(kind: .stay, title: tr("رجّع التوقيت", "Reset timing"), icon: "arrow.counterclockwise", act: { [weak self] in self?.shiftSub(0) })) }
                R.append(PRow(kind: .action, title: tr("شيل الملفّ", "Remove the file"), value: subName, icon: "xmark.circle", act: { [weak self] in self?.dropSub() }))
            }
        }
        if an.isEmpty && sn.isEmpty && (live || !subs) { R.append(PRow(kind: .info, title: tr("ماكو مسارات ثانية بهذا البثّ", "No other tracks in this stream"))) }
        return R
    }
    /// the name of the track in use, from VLC's own lists ("" when it has none)
    private func trackName(_ names: Any?, _ idx: Any?, _ cur: Int32) -> String {
        let n = (names as? [Any]) ?? [], i = (idx as? [Any]) ?? []
        for (a, b) in zip(n, i) where (b as? NSNumber)?.int32Value == cur { return "\(a)" }
        return ""
    }
    /// the menu panel: a page opens inside the panel already up (with a back arrow), or the panel itself opens
    private func showMenu(_ p: PPage) {
        if let m = menu, m.superview != nil { m.push(p); return }
        let m = PMenu(rtl: ar)
        m.frame = view.bounds; m.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        m.onClose = { [weak self] in self?.menu = nil; self?.hideAt = Date().addingTimeInterval(3) }
        view.addSubview(m)
        menu = m
        m.open(p)
    }
    /* ── settings (the website player's menu) ── */
    private func osd(_ s: String) {
        osdL.text = "   " + s + "   "; osdL.isHidden = false; view.bringSubviewToFront(osdL)
        osdT?.invalidate(); osdT = Timer.scheduledTimer(withTimeInterval: 1.8, repeats: false) { [weak self] _ in self?.osdL.isHidden = true }
    }
    /* a programme reminder from the page, shown over the video for a while */
    func remind(_ s: String) {
        osd("🔔 " + s)
        osdT?.invalidate(); osdT = Timer.scheduledTimer(withTimeInterval: 10, repeats: false) { [weak self] _ in self?.osdL.isHidden = true }
    }
    private func pref(_ k: String, _ v: String) { host?.js("window.__shoofPref&&window.__shoofPref(" + WebVC.jsString(k) + "," + WebVC.jsString(v) + ")") }
    /// a list of choices in the menu panel (inside the settings when they are open); the choice now has the check
    private func sheet(_ title: String, _ items: [(String, Bool, () -> Void)]) {
        showMenu(PPage(title: title, make: { items.map { it in PRow(kind: .option, title: it.0, on: it.1, act: it.2) } }))
        showOverlay()
    }
    private var sndName: String { snd == "night" ? tr("ليلي", "Night") : tr("عادي", "Normal") }
    private var fitName: String { fitNow == "cover" ? tr("ملء الشاشة", "Fill") : fitNow == "fill" ? tr("مطّ", "Stretch") : tr("كامل الصورة", "Fit") }
    private var cueName: String { cue == "s" ? tr("صغير", "Small") : cue == "l" ? tr("كبير", "Large") : tr("وسط", "Medium") }
    /// the video renditions VLC really found (a quality choice only when there are two or more)
    private var videoTracks: [(String, Int32)] {
        let n = (player.videoTrackNames as? [Any]) ?? [], i = (player.videoTrackIndexes as? [Any]) ?? []
        return zip(n, i).compactMap { a, b in (b as? NSNumber).map { ("\(a)", $0.int32Value) } }.filter { $0.1 >= 0 }
    }
    /// the picture's size as decoded, by the width (a wide film is shorter than 1080 lines)
    private var decodedQ: String {
        let w = max(player.videoSize.width, player.videoSize.height)
        return w >= 3800 ? "4K" : w >= 1900 ? "1080p" : w >= 1260 ? "720p" : w > 0 ? "SD" : ""
    }
    /// a copy's quality from its name's own tag (the provider's naming), else nothing
    private static func qualityOf(_ name: String) -> String {
        let n = " " + name.uppercased() + " "
        let tags: [(String, String)] = [("(4K|UHD|2160P?)", "4K"), ("(FHD|1080P?|FULL ?HD)", "1080p"), ("(HD|720P?)", "720p"), ("(SD|480P?|360P?)", "480p")]
        for t in tags where n.range(of: "[^A-Z0-9]" + t.0 + "[^A-Z0-9]", options: .regularExpression) != nil { return t.1 }
        return ""
    }
    private func loadCopies() {
        guard !copiesAsked, !live, mv == nil, (o["type"] as? String) == "vod", (o["local"] as? Bool) != true, Api.kind != "m3u" else { return }
        let id = "\(o["id"] ?? "")"
        guard !id.isEmpty else { return }
        copiesAsked = true
        Api.call("/api/alts?type=vod&id=" + Api.q(id) + "&lang=" + L.lang) { [weak self] st, j in
            guard let s = self, st == 200 else { return }
            let raw = (j["items"] as? [[String: Any]]) ?? []
            var found: [(it: Item, q: String)] = []
            for d in raw {
                guard let it = Item(d, type: "vod"), it.id != id else { continue }
                found.append((it: it, q: (d["q"] as? String) ?? ""))
            }
            s.copies = found
            s.copiesQ = (j["q"] as? String) ?? ""
        }
    }
    /// the copy on screen: the provider's measure, else the decoded size, else its name's tag
    private var currentQ: String {
        if !copiesQ.isEmpty { return copiesQ }
        if !decodedQ.isEmpty { return decodedQ }
        return PlayerVC.qualityOf(o["title"] as? String ?? "")
    }
    private func copiesMenu() {
        let cur = currentQ
        var rows: [(String, Bool, () -> Void)] = [(cur.isEmpty ? L.t("q_this") : cur + "  ·  " + L.t("q_this"), true, {})]
        var n = 1
        for c in copies {
            let q = !c.q.isEmpty ? c.q : PlayerVC.qualityOf(c.it.n)
            var label = q
            if q.isEmpty { n += 1; label = L.t("q_copy", ["n": "\(n)"]) }
            if !c.it.x.isEmpty { label += "  ·  " + c.it.x.uppercased() }
            let pick = c.it
            rows.append((label, false, { [weak self] in self?.switchCopy(pick) }))
        }
        sheet(tr("الجودة", "Quality"), rows)
    }
    /// another copy of the same film, from the same second
    private func switchCopy(_ it: Item) {
        let at = resumeAt()
        var c = it
        if c.i.isEmpty { c.i = o["poster"] as? String ?? "" }
        if c.r == 0 { c.r = (o["r"] as? NSNumber)?.doubleValue ?? 0 }
        if c.y.isEmpty { c.y = o["sub"] as? String ?? "" }
        let next = c
        close(then: { Play.movie(next, from: at) })
    }
    private func qualityMenu() {
        sheet(tr("الجودة", "Quality"), videoTracks.map { (z: (String, Int32)) -> (String, Bool, () -> Void) in
            (z.0, z.1 == player.currentVideoTrackIndex, { [weak self] in self?.player.currentVideoTrackIndex = z.1; self?.osd(z.0) })
        })
    }
    @objc private func settingsTap() {
        showMenu(PPage(title: tr("الإعدادات", "Settings"), make: { [weak self] in self?.mainRows() ?? [] }))
        showOverlay()
    }
    /// the settings page: each row shows its value now and opens its own list
    private func mainRows() -> [PRow] {
        var R: [PRow] = []
        let aName = trackName(player.audioTrackNames, player.audioTrackIndexes, player.currentAudioTrackIndex)
        R.append(PRow(kind: .link, title: tr("الصوت (المسار)", "Audio track"), value: aName, icon: "speaker.wave.2", act: { [weak self] in
            guard let s = self else { return }; s.showMenu(s.trackPage(audio: true, subs: false)) }))
        let sIdx = player.currentVideoSubTitleIndex
        let sName = sIdx < 0 ? (subURL != nil ? subName : tr("طافية", "Off")) : trackName(player.videoSubTitlesNames, player.videoSubTitlesIndexes, sIdx)
        R.append(PRow(kind: .link, title: tr("الترجمة", "Subtitles"), value: sName, icon: "captions.bubble", act: { [weak self] in
            guard let s = self else { return }; s.showMenu(s.trackPage(audio: false, subs: true)) }))
        R.append(PRow(kind: .link, title: tr("حجم الترجمة", "Subtitle size"), value: cueName, icon: "textformat.size", act: { [weak self] in self?.cueMenu() }))
        if !copies.isEmpty {
            R.append(PRow(kind: .link, title: tr("الجودة", "Quality"), value: currentQ, icon: "rectangle.stack", act: { [weak self] in self?.copiesMenu() }))
        }
        let vt = videoTracks
        if vt.count > 1 {
            let cur = vt.first(where: { $0.1 == player.currentVideoTrackIndex })?.0 ?? ""
            R.append(PRow(kind: .link, title: copies.isEmpty ? tr("الجودة", "Quality") : tr("مسار الفيديو", "Video track"), value: cur, icon: "film", act: { [weak self] in self?.qualityMenu() }))
        }
        R.append(PRow(kind: .link, title: tr("حجم الصورة", "Picture size"), value: fitName, icon: "aspectratio", act: { [weak self] in self?.fitMenu() }))
        if !live { R.append(PRow(kind: .link, title: tr("السرعة", "Speed"), value: speedName(rate), icon: "speedometer", act: { [weak self] in self?.speedMenu() })) }
        R.append(PRow(kind: .link, title: tr("الصوت", "Sound"), value: sndName, icon: "waveform", act: { [weak self] in self?.soundMenu() }))
        let left = sleepAt.map { max(1, Int(ceil($0.timeIntervalSinceNow / 60))) }
        R.append(PRow(kind: .link, title: tr("مؤقّت النوم", "Sleep timer"), value: left.map { L.arCount(tr("بعد \($0) دقيقة", "in \($0) min")) } ?? tr("طافي", "Off"),
                      icon: "moon.zzz", act: { [weak self] in self?.sleepMenu() }))
        if isEp {
            R.append(PRow(kind: .toggle, title: tr("الحلقة التالية تلقائيًّا", "Auto-play next episode"), icon: "forward.end", on: autoNext, act: { [weak self] in
                guard let s = self else { return }
                s.autoNext.toggle(); Store.autoNext = s.autoNext
                s.osd(s.tr("الحلقة التالية تلقائيًّا: ", "Auto-play next: ") + (s.autoNext ? s.tr("شغّال", "On") : s.tr("طافي", "Off")))
            }))
        }
        R.append(PRow(kind: .link, title: tr("معلومات الوسائط", "Media info"), icon: "info.circle", act: { [weak self] in self?.mediaInfo() }))
        // the same title in Apple's player, from this second: picture-in-picture and AirPlay
        var o2 = o; o2["epIndex"] = k
        if !live && mv == nil && AppleVC.suits(o2) {
            R.append(PRow(kind: .action, title: tr("صورة داخل صورة وإير بلاي (مشغّل أبل)", "Picture-in-picture & AirPlay (Apple player)"), icon: "pip", act: { [weak self] in
                guard let s = self, let h = s.host else { return }
                var o3 = s.o; o3["epIndex"] = s.k; o3["startAt"] = s.resumeAt(); o3["engine"] = "apple"
                s.close(then: { h.openPlayer(o3) })
            }))
        }
        return R
    }
    private func speedName(_ r: Float) -> String { r == 1 ? "1×" : String(format: "%g×", r) }
    private func speedMenu() {
        sheet(tr("السرعة", "Speed"), ([0.75, 1, 1.25, 1.5, 2] as [Float]).map { (r: Float) -> (String, Bool, () -> Void) in (speedName(r), abs(rate - r) < 0.01, { [weak self] in self?.rate = r; self?.player.rate = r; self?.osd(self?.speedName(r) ?? "") }) })
    }
    private func soundMenu() {
        sheet(tr("الصوت", "Sound"), [
            (tr("عادي", "Normal"), snd == "std", { [weak self] in self?.setSound("std") }),
            (tr("ليلي — الحوار أوضح والانفجارات أخفّ", "Night — clearer dialogue, softer booms"), snd == "night", { [weak self] in self?.setSound("night") })])
    }
    private func setSound(_ v: String) { snd = v; pref("snd", v); applySound(); osd(tr("الصوت: ", "Sound: ") + sndName) }
    /* night: VLC's equalizer cuts the low booms and lifts the voice range */
    private func applySound() {
        if snd == "night" {
            player.preAmplification = 5
            let gains: [CGFloat] = [-12, -9, -4, 0, 4, 6, 4, 1, -1, -3]   // 60 Hz … 16 kHz
            for (i, g) in gains.enumerated() { player.setAmplification(g, forBand: UInt32(i)) }
            player.equalizerEnabled = true
        } else if player.equalizerEnabled { player.equalizerEnabled = false }
    }
    private func fitMenu() {
        sheet(tr("حجم الصورة", "Picture size"), [("contain", tr("كامل الصورة", "Fit")), ("cover", tr("ملء الشاشة (يقصّ الأطراف)", "Fill (crops the edges)")), ("fill", tr("مطّ على الشاشة", "Stretch"))].map { (z: (String, String)) -> (String, Bool, () -> Void) in
            (z.1, fitNow == z.0, { [weak self] in guard let s = self else { return }; if s.upright { s.fitPicked = true }; s.fit = z.0; s.pref("fit", z.0); s.applyFit(); s.osd(s.fitName) })
        })
    }
    private func applyFit() {
        // the screen's own shape now (upright or landscape); upright shows the whole picture unless the viewer chose otherwise there
        let b = view.bounds, w = Int(b.width), h = Int(b.height)
        let screen = w > 0 && h > 0 ? "\(w):\(h)" : "16:9"
        free(cropC); free(ratioC); cropC = nil; ratioC = nil
        let f = fitNow
        if f == "cover" { cropC = strdup(screen) } else if f == "fill" { ratioC = strdup(screen) }
        player.videoCropGeometry = cropC
        player.videoAspectRatio = ratioC
    }
    private func cueSize() -> String { cue == "s" ? "20" : cue == "l" ? "12" : "16" }
    private func cueMenu() {
        sheet(tr("حجم الترجمة", "Subtitle size"), [("s", tr("صغير", "Small")), ("m", tr("وسط", "Medium")), ("l", tr("كبير", "Large"))].map { (z: (String, String)) -> (String, Bool, () -> Void) in
            (z.1, cue == z.0, { [weak self] in
                guard let s = self else { return }
                s.cue = z.0; s.pref("cue", z.0); s.osd(s.cueName)
                let sel = NSSelectorFromString("setTextRendererFontSize:")
                if s.player.responds(to: sel) { s.player.perform(sel, with: NSNumber(value: Int(s.cueSize()) ?? 16)) }
                else { s.start(at: s.currentSeconds()) }   // older VLC: the size applies when the stream reopens
            })
        })
    }
    private func sleepMenu() {
        sheet(tr("مؤقّت النوم", "Sleep timer"), [0, 15, 30, 60, 90].map { (n: Int) -> (String, Bool, () -> Void) in
            (n == 0 ? tr("طافي", "Off") : tr("\(n) دقيقة", "\(n) min"), n == 0 && sleepAt == nil, { [weak self] in self?.setSleep(n) })
        })
    }
    private func setSleep(_ n: Int) {
        sleepT?.invalidate(); sleepT = nil; sleepAt = nil
        if n == 0 { osd(tr("مؤقّت النوم طافي", "Sleep timer off")); return }
        sleepAt = Date().addingTimeInterval(Double(n) * 60)
        sleepT = Timer.scheduledTimer(withTimeInterval: Double(n) * 60, repeats: false) { [weak self] _ in self?.closeTap() }
        osd(tr("يطفي بعد \(n) دقيقة", "Stops in \(n) min"))
    }

    /* ── number pad: type a channel number, or go back to the previous channel ── */
    @objc private func padTap() {
        showMenu(PPage(title: tr("رقم القناة", "Channel number"), make: { [weak self] in
            guard let s = self, s.lastK >= 0, s.urls.indices.contains(s.lastK), s.names.indices.contains(s.lastK), s.mv == nil else { return [] }
            return [PRow(kind: .action, title: s.tr("السابقة", "Last"), value: s.names[s.lastK], icon: "arrow.uturn.backward", act: { [weak self] in
                guard let s = self, s.urls.indices.contains(s.lastK) else { return }
                let to = s.lastK; s.go(to); s.osd(s.names[to])
            })]
        }, top: { [weak self] in self?.numPad() ?? UIView() }))
        showOverlay()
    }
    /// the digits, typed on big keys inside the panel (no keyboard over the picture)
    private func numPad() -> UIView {
        let box = UIStackView(); box.axis = .vertical; box.spacing = 8
        box.isLayoutMarginsRelativeArrangement = true; box.layoutMargins = UIEdgeInsets(top: 4, left: 6, bottom: 8, right: 6)
        let shown = UILabel(); shown.font = .monospacedDigitSystemFont(ofSize: 30, weight: .heavy); shown.textColor = .white; shown.textAlignment = .center
        shown.text = "–"; shown.heightAnchor.constraint(equalToConstant: 46).isActive = true
        box.addArrangedSubview(shown)
        let typed = PadTyped()
        let acc = UIColor(red: 1, green: 0.54, blue: 0.07, alpha: 1)
        var row: UIStackView? = nil
        for (i, key) in ["1", "2", "3", "4", "5", "6", "7", "8", "9", "del", "0", "go"].enumerated() {
            if i % 3 == 0 {
                let r = UIStackView(); r.axis = .horizontal; r.spacing = 8; r.distribution = .fillEqually; r.semanticContentAttribute = .forceLeftToRight
                box.addArrangedSubview(r); row = r
            }
            let b = UIButton(type: .system)
            b.layer.cornerRadius = 12; b.heightAnchor.constraint(equalToConstant: 48).isActive = true
            b.backgroundColor = UIColor(white: 1, alpha: 0.08); b.tintColor = .white
            if key == "go" {
                b.setTitle(tr("روح", "Go"), for: .normal); b.backgroundColor = acc
                b.setTitleColor(UIColor(red: 0.08, green: 0.05, blue: 0, alpha: 1), for: .normal); b.titleLabel?.font = .systemFont(ofSize: 18, weight: .heavy)
            } else if key == "del" {
                b.setImage(UIImage(systemName: "delete.left", withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)), for: .normal)
                b.accessibilityLabel = tr("امسح", "Delete")
            } else {
                b.setTitle(key, for: .normal); b.setTitleColor(.white, for: .normal); b.titleLabel?.font = .monospacedDigitSystemFont(ofSize: 22, weight: .bold)
            }
            b.addAction(UIAction { [weak self, weak shown] _ in
                if key == "go" {
                    guard let s = self, let n = Int(typed.s), n > 0 else { return }
                    s.menu?.close(); s.numberGo(n); return
                }
                if key == "del" { if !typed.s.isEmpty { typed.s.removeLast() } } else if typed.s.count < 5 { typed.s += key }
                shown?.text = typed.s.isEmpty ? "–" : typed.s
            }, for: .touchUpInside)
            row?.addArrangedSubview(b)
        }
        return box
    }
    private func numberGo(_ n: Int) {
        if let i = nos.firstIndex(of: n) {
            if mv != nil { mvAssign(mvFocus, i) } else { go(i) }
            osd("\(n)  " + names[i]); return
        }
        if mv != nil { byPlace(n); return }
        osd(tr("دا أدوّر على القناة \(n)…", "Looking for channel \(n)…"))
        chnoReq += 1; chnoN = n
        host?.js("window.__shoofChno&&window.__shoofChno(\(chnoReq),\(n))")
        let req = chnoReq
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in if let s = self, s.chnoReq == req { s.chnoReq += 1; s.byPlace(n) } }
    }
    /* no channel carries that number (M3U, merged libraries): the n-th channel of this list, like the website */
    private func byPlace(_ n: Int) {
        let i = n - 1
        guard urls.indices.contains(i), ids.indices.contains(i) else { osd(tr("ماكو قناة برقم \(n)", "No channel number \(n)")); return }
        if mv != nil { mvAssign(mvFocus, i) } else { go(i) }
        osd("\(n)  " + names[i])
    }
    /* the page's answer: a channel from another category, added to this list */
    func chnoReply(_ req: Int, _ r: [String: Any]?) {
        guard req == chnoReq else { return }
        chnoReq += 1
        guard let r = r, let us = r["urls"] as? [String], !us.isEmpty else { byPlace(chnoN); return }
        host?.js("window.__shoofChnoUse&&window.__shoofChnoUse(\(req))")   // the page's copy of the list grows only now (multi-view counts on it)
        let n = r["n"] as? String ?? ""
        names.append(n); urls.append(us); ids.append("\(r["id"] ?? "")"); nos.append((r["no"] as? NSNumber)?.intValue ?? 0)
        listB.isHidden = false; prevB.isHidden = false; nextB.isHidden = false
        go(urls.count - 1); osd(n)
        NSLog("shoof: chno found %@", n)
    }

    /* ── subtitle file from this phone: SRT / VTT / ASS, Arabic files in the old Windows encoding too ── */
    private func pickSub() {
        let types = ["srt", "vtt", "ass", "ssa", "sub"].compactMap { UTType(filenameExtension: $0) } + [UTType.plainText]
        let p = UIDocumentPickerViewController(forOpeningContentTypes: types, asCopy: true)
        p.delegate = self
        present(p, animated: true)
    }
    fileprivate func loadSub(_ url: URL) {
        guard let d = try? Data(contentsOf: url), d.count > 0, d.count < 5_000_000 else { osd(tr("ما گدرت أقرا ملفّ الترجمة", "Could not read this subtitle file")); return }
        let arabic = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.windowsArabic.rawValue)))
        guard let txt = String(data: d, encoding: .utf8) ?? String(data: d, encoding: arabic) ?? String(data: d, encoding: .isoLatin1),
              txt.contains("-->") || txt.contains("Dialogue:") else { osd(tr("ما گدرت أقرا ملفّ الترجمة", "Could not read this subtitle file")); return }
        var ext = url.pathExtension.lowercased(); if !["srt", "vtt", "ass", "ssa"].contains(ext) { ext = txt.contains("Dialogue:") ? "ass" : "srt" }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("subs", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let out = dir.appendingPathComponent("s\(Int(Date().timeIntervalSince1970)).\(ext)")
        guard (try? txt.data(using: .utf8)?.write(to: out)) != nil else { osd(tr("ما گدرت أقرا ملفّ الترجمة", "Could not read this subtitle file")); return }
        subURL = out; subName = url.deletingPathExtension().lastPathComponent; subShift = 0
        player.currentVideoSubTitleDelay = 0
        let r = player.addPlaybackSlave(out, type: .subtitle, enforce: true)
        NSLog("shoof: sub file added r=%d", Int32(r))
        osd(tr("الترجمة: ", "Subtitles: ") + subName)
    }
    private func shiftSub(_ d: Double) {
        subShift = d == 0 ? 0 : (subShift + d)
        player.currentVideoSubTitleDelay = Int(subShift * 1_000_000)
        osd(tr("توقيت الترجمة ", "Subtitle timing ") + String(format: "%+.1f", subShift) + tr(" ثا", " s"))
    }
    private func dropSub() {
        subURL = nil; subName = ""; subShift = 0
        player.currentVideoSubTitleDelay = 0
        player.currentVideoSubTitleIndex = -1
        osd(tr("انشال ملفّ الترجمة", "Subtitle file removed"))
    }

    /* ── channel list ── */
    @objc private func listTap() {
        let l = ChannelListVC(names: names, current: mv != nil ? (mv?[mvFocus].ch ?? k) : k, title: tr("القنوات", "Channels")) { [weak self] i in
            guard let s = self else { return }
            if s.mv != nil { s.mvAssign(s.mvFocus, i) } else { s.go(i); s.osd(s.names[i]) }
        }
        let nav = UINavigationController(rootViewController: l)
        nav.modalPresentationStyle = .formSheet
        if ar { nav.view.semanticContentAttribute = .forceRightToLeft }
        present(nav, animated: true)
    }

    /* ── multi-view: each screen its own VLC; the page finds a free account's copy in a merged library ── */
    @objc private func mvTap() { if mv != nil { mvClose() } else { mvOpen() } }
    private func mvOpen() {
        let n = lineMax >= 4 ? 4 : lineMax >= 3 ? 3 : 2
        guard live, urls.count > 1, lineMax >= 2 else { osd(tr("حسابك يسمح بشاشة وحدة", "Your account allows one screen")); return }
        swapPlayer(); video.isHidden = true; spinner.stopAnimating(); hideMsg()
        mvBox.frame = view.bounds; mvBox.autoresizingMask = [.flexibleWidth, .flexibleHeight]; mvBox.backgroundColor = .black
        view.insertSubview(mvBox, aboveSubview: catcher)
        var slots: [Slot] = []
        for i in 0..<n {
            let s = Slot()
            s.view.backgroundColor = UIColor(white: 0.06, alpha: 1); s.view.layer.borderColor = UIColor(red: 1, green: 0.62, blue: 0.14, alpha: 1).cgColor
            s.p.drawable = s.view
            s.label.textColor = .white; s.label.font = .systemFont(ofSize: 13, weight: .bold); s.label.numberOfLines = 2; s.label.textAlignment = .center
            s.label.backgroundColor = UIColor.black.withAlphaComponent(0.5); s.label.layer.cornerRadius = 6; s.label.clipsToBounds = true
            s.label.text = tr("اضغط ‹القنوات› حتى تختار", "Tap ‘Channels’ to pick")
            s.label.translatesAutoresizingMaskIntoConstraints = false
            s.view.addSubview(s.label)
            NSLayoutConstraint.activate([s.label.leadingAnchor.constraint(equalTo: s.view.leadingAnchor, constant: 8), s.label.bottomAnchor.constraint(equalTo: s.view.bottomAnchor, constant: -8),
                                         s.label.trailingAnchor.constraint(lessThanOrEqualTo: s.view.trailingAnchor, constant: -8)])
            let tap = UITapGestureRecognizer(target: self, action: #selector(mvTapSlot(_:))); s.view.addGestureRecognizer(tap); s.view.tag = i
            viewTap.require(toFail: tap)
            mvBox.addSubview(s.view); slots.append(s)
        }
        mv = slots; mvLayout(); mvSetFocus(0)
        NSLog("shoof: mv open screens=%d", n)
        mvB.setImage(UIImage(systemName: "rectangle", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        backB.superview?.isHidden = true; tracksB.isHidden = true; audioB.isHidden = true; setB.isHidden = true; lockB.isHidden = true
        slider.isHidden = true; behindL.isHidden = true; lvBehind = 0; lvDropped = false; userPaused = false; pausedAt = nil
        UIView.performWithoutAnimation { liveB.setTitle("● " + L.t("live_badge"), for: .normal) }
        liveB.backgroundColor = .clear; liveB.isUserInteractionEnabled = false; liveB.accessibilityTraits = .staticText; liveB.accessibilityLabel = L.t("live_badge")
        mvFill(0, n)
        osd(tr("\(n) شاشات — اضغط على شاشة حتى تسمع صوتها", "\(n) screens — tap one to hear it"))
    }
    /* screens filled one after another: in a merged library each must take a different account */
    private func mvFill(_ i: Int, _ n: Int) {
        guard mv != nil, i < n else { return }
        mvAssign(i, (k + i) % urls.count) { [weak self] in self?.mvFill(i + 1, n) }
    }
    private func mvLayout() {
        guard let m = mv else { return }
        let b = mvBox.bounds, gap: CGFloat = 2
        if m.count == 2 {
            let w = (b.width - gap) / 2
            m[0].view.frame = CGRect(x: 0, y: 0, width: w, height: b.height); m[1].view.frame = CGRect(x: w + gap, y: 0, width: w, height: b.height)
        } else {
            let w = (b.width - gap) / 2, h = (b.height - gap) / 2
            for (i, s) in m.enumerated() { s.view.frame = CGRect(x: CGFloat(i % 2) * (w + gap), y: CGFloat(i / 2) * (h + gap), width: w, height: h) }
        }
    }
    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if mv != nil { mvLayout() }
        let b = overlay.bounds, sa = view.safeAreaInsets
        CATransaction.begin(); CATransaction.setDisableActions(true)
        topShade.frame = CGRect(x: 0, y: 0, width: b.width, height: sa.top + 120)
        botShade.frame = CGRect(x: 0, y: b.height - sa.bottom - 150, width: b.width, height: sa.bottom + 150)
        CATransaction.commit()
        // turned (upright and landscape): the picture's fit is worked out again for the new shape
        if view.bounds.size != fitSize { fitSize = view.bounds.size; applyFit() }
    }
    @objc private func mvTapSlot(_ g: UITapGestureRecognizer) {
        guard let i = g.view?.tag else { return }
        if i == mvFocus { tapped() } else { mvSetFocus(i); showOverlay() }
    }
    private func mvSetFocus(_ i: Int) {
        guard let m = mv else { return }
        mvFocus = i
        for (k2, s) in m.enumerated() { s.view.layer.borderWidth = k2 == i ? 3 : 0; s.p.audio?.isMuted = k2 != i }
        let s = m[i]
        titleL.text = s.ch >= 0 && names.indices.contains(s.ch) ? names[s.ch] : tr("شاشة \(i + 1)", "Screen \(i + 1)")
    }
    private var mvDone: [Int: () -> Void] = [:]
    private func mvAssign(_ i: Int, _ ch: Int, _ then: (() -> Void)? = nil) {
        guard let m = mv, m.indices.contains(i), ids.indices.contains(ch) else { then?(); return }
        let s = m[i]
        if s.p.media != nil { let old = s.p; s.p = VLCMediaPlayer(); s.p.drawable = s.view; VLCOff.stop(old) }
        s.ch = ch; s.acct = ""; s.urls = []; s.u = 0
        s.label.text = names[ch] + " · " + tr("يفتح…", "opening…")
        mvReq += 1; s.req = mvReq
        if let t = then { mvDone[mvReq] = t }
        let used = m.enumerated().filter { $0.offset != i && $0.element.ch >= 0 && !$0.element.acct.isEmpty }.map { $0.element.acct }
        let usedJ = "[" + used.map { WebVC.jsString($0) }.joined(separator: ",") + "]"
        host?.js("window.__shoofMv&&window.__shoofMv(\(mvReq),\(ch),\(usedJ))")
        if i == mvFocus { titleL.text = names[ch] }
    }
    /* the page's answer: the addresses for one screen (nil = no free line for that channel) */
    func mvReply(_ req: Int, _ r: [String: Any]?) {
        let then = mvDone.removeValue(forKey: req)
        defer { then?() }
        guard let m = mv, let s = m.first(where: { $0.req == req }) else { return }
        guard let r = r, let us = r["urls"] as? [String], !us.isEmpty else {
            s.ch = -1; s.label.text = tr("ماكو خطّ فاضي لهذي القناة — اختار غيرها", "No free line for this channel — pick another"); return
        }
        s.acct = "\(r["acct"] ?? "")"; s.urls = us; s.u = 0
        s.label.text = (r["n"] as? String) ?? (names.indices.contains(s.ch) ? names[s.ch] : "")
        mvPlay(s)
        NSLog("shoof: mv screen ch=%d acct=%@", s.ch, s.acct)
    }
    private func mvPlay(_ s: Slot) {
        guard s.urls.indices.contains(s.u), let u = URL(string: s.urls[s.u]) else { s.label.text = tr("تعذّر التشغيل", "Can't play"); return }
        let media = VLCMedia(url: u)
        media.addOption(":network-caching=1500"); media.addOption(":http-user-agent=" + playerUA); media.addOption(":http-reconnect")
        s.p.media = media; s.p.play()
        s.p.audio?.isMuted = mv?.firstIndex(where: { $0 === s }) != mvFocus
    }
    private func mvTick() {
        guard let m = mv else { return }
        if !overlay.isHidden, Date() > hideAt { hideOverlay() }
        for s in m where !s.urls.isEmpty {
            if s.p.state == .error && s.u < s.urls.count { s.u += 1; mvPlay(s) }   // next address of that channel
            else if s.p.state == .ended { mvPlay(s) }                              // live stream dropped: reconnect
        }
    }
    private func mvClose() {
        guard let m = mv else { return }
        let keep = m[mvFocus].ch
        m.forEach { VLCOff.stop($0.p) }
        mv = nil; mvDone = [:]
        mvBox.subviews.forEach { $0.removeFromSuperview() }; mvBox.removeFromSuperview()
        video.isHidden = false
        mvB.setImage(UIImage(systemName: "square.grid.2x2", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold)), for: .normal)
        backB.superview?.isHidden = false; tracksB.isHidden = false; audioB.isHidden = false; setB.isHidden = false; lockB.isHidden = false
        k = keep >= 0 ? keep : k; alt = 0
        start(at: 0)
        host?.js("window.__shoofLive&&window.__shoofLive(\(k))")
    }

    /* cloud-simulator self-test only (opts from ios-test.js) */
    private func testHooks() {
        if o["testSub"] as? Bool == true, subURL == nil {
            // an Arabic SRT in the old Windows encoding, as people have them
            let b: [UInt8] = Array("1\r\n00:00:20,000 --> 00:01:30,000\r\n".utf8) + [0xE3, 0xD1, 0xCD, 0xC8, 0xC7] + Array(" 123\r\n".utf8)
            let u = FileManager.default.temporaryDirectory.appendingPathComponent("test-ar.srt")
            try? Data(b).write(to: u)
            DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in
                guard let s = self else { return }
                s.loadSub(u)
                let back = s.subURL.flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
                NSLog("shoof: sub test name=%@ arabic=%d", s.subName, back.contains("مرحبا") ? 1 : 0)
                s.shiftSub(0.5)
                NSLog("shoof: sub test delay=%ld", s.player.currentVideoSubTitleDelay)
            }
        }
        if o["testMV"] as? Bool == true, mv == nil {
            testDone = true
            let c = o["testChno"] as? Int ?? 0
            if c > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.numberGo(c) } }
            DispatchQueue.main.asyncAfter(deadline: .now() + (c > 0 ? 14 : 3)) { [weak self] in self?.mvOpen() }
        } else if let nxt = o["testNext"] as? [String: Any] {
            testDone = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 14) { [weak self] in
                guard let s = self, let h = s.host else { return }
                s.closeTap()
                guard let d = try? JSONSerialization.data(withJSONObject: nxt), let j = String(data: d, encoding: .utf8) else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { h.js("window.ShoofNative.play(" + WebVC.jsString(j) + ")") }
            }
        } else { testDone = true }
    }

    /* ── skip intro / next episode ── */
    private func pillB(_ b: UIButton, _ title: String, _ bg: UIColor, _ fg: UIColor, _ act: Selector) {
        b.setTitle(title, for: .normal); b.tintColor = fg; b.setTitleColor(fg, for: .normal)
        b.titleLabel?.font = .systemFont(ofSize: 16, weight: .bold)
        b.backgroundColor = bg; b.layer.cornerRadius = 21
        b.contentEdgeInsets = UIEdgeInsets(top: 10, left: 20, bottom: 10, right: 20)
        b.addTarget(self, action: act, for: .touchUpInside)
        b.translatesAutoresizingMaskIntoConstraints = false
    }
    private func buildEpTools() {
        pillB(introB, txt("intro", "تخطّى المقدّمة", "Skip intro"), UIColor.white.withAlphaComponent(0.92), .black, #selector(introTap))
        introB.isHidden = true; view.addSubview(introB)
        nextBox.backgroundColor = UIColor(white: 0.08, alpha: 0.9); nextBox.layer.cornerRadius = 18; nextBox.isHidden = true
        nextBox.translatesAutoresizingMaskIntoConstraints = false
        nextL.textColor = .white; nextL.font = .systemFont(ofSize: 16, weight: .bold); nextL.translatesAutoresizingMaskIntoConstraints = false
        pillB(nextGo, txt("next", "الحلقة التالية", "Next episode"), UIColor(red: 1, green: 0.54, blue: 0.07, alpha: 1), .black, #selector(nextGoTap))
        pillB(nextNo, txt("cancel", "إلغاء", "Cancel"), UIColor.white.withAlphaComponent(0.2), .white, #selector(nextNoTap))
        let row = UIStackView(arrangedSubviews: [nextGo, nextNo]); row.spacing = 10; row.translatesAutoresizingMaskIntoConstraints = false
        nextBox.addSubview(nextL); nextBox.addSubview(row); view.addSubview(nextBox)
        let g = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            introB.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20), introB.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -118),
            nextBox.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -20), nextBox.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -118),
            nextL.topAnchor.constraint(equalTo: nextBox.topAnchor, constant: 14), nextL.leadingAnchor.constraint(equalTo: nextBox.leadingAnchor, constant: 18),
            nextL.trailingAnchor.constraint(lessThanOrEqualTo: nextBox.trailingAnchor, constant: -18),
            row.topAnchor.constraint(equalTo: nextL.bottomAnchor, constant: 10), row.leadingAnchor.constraint(equalTo: nextBox.leadingAnchor, constant: 18),
            row.trailingAnchor.constraint(equalTo: nextBox.trailingAnchor, constant: -18), row.bottomAnchor.constraint(equalTo: nextBox.bottomAnchor, constant: -14),
        ])
    }
    private func epTick(_ t: Int32, _ d: Int32) {
        guard isEp, d > 0 else { return }
        let ts = Double(t) / 1000, ds = Double(d) / 1000
        // learn where the intro ends from the viewer's own jump: forward from the start, and they kept watching 15 s
        if let at = seekAt, Date().timeIntervalSince(at) > 15 {
            if seekFrom <= 200 && seekTo >= 30 && seekTo <= 360 && seekTo - seekFrom >= 20 && ts >= seekTo && ts - seekTo < 60 {
                introAt = seekTo; host?.js("window.__shoofIntro&&window.__shoofIntro(\(Int(seekTo)))")
            }
            seekAt = nil
        }
        let end = introAt > 0 ? introAt - 3 : 150
        introB.isHidden = !(!introDone && ds > 600 && ts >= 3 && ts < end && nextBox.isHidden)
        // the credits: offer the next episode 25 s before the end
        if nextState == 0 && k + 1 < urls.count && autoNext && ds > 300 && ds - ts <= 25 && player.isPlaying {
            nextState = 1; nextLeft = 8; lastNext = Date(); nextBox.isHidden = false; paintNext()
        }
        if nextState == 1 && Date().timeIntervalSince(lastNext) >= 1 {
            lastNext = Date(); nextLeft -= 1; paintNext()
            if nextLeft <= 0 { nextGoTap() }
        }
    }
    private func paintNext() { nextL.text = txt("nextIn", "الحلقة التالية بعد %d", "Next episode in %d").replacingOccurrences(of: "%d", with: String(max(0, nextLeft))) }
    @objc private func introTap() {
        let ts = currentSeconds(), ds = Double(player.media?.length.intValue ?? 0) / 1000
        let to = introAt > 0 ? introAt : min(ds - 30, ts + 85)
        introDone = true; introB.isHidden = true
        player.time = VLCTime(int: Int32(to * 1000))
        if introAt <= 0 { seekFrom = ts; seekTo = to; seekAt = Date() }   // a guess: kept if they watch on
        Party.shared.user(self, pos: to)
    }
    @objc private func nextGoTap() { nextState = 0; nextBox.isHidden = true; if k + 1 < urls.count { go(k + 1) } }
    @objc private func nextNoTap() { nextState = 2; nextBox.isHidden = true }
    private func epReset() { introDone = false; nextState = 0; seekAt = nil; introB.isHidden = true; nextBox.isHidden = true }

    @objc private func dragged(_ g: UIPanGestureRecognizer) {
        if locked || holdRate > 0 { return }
        // a drag that starts at the left edge sets the brightness, at the right edge the volume; elsewhere down closes
        if g.state == .began {
            let x = g.location(in: view).x, w = view.bounds.width
            panSide = mv != nil ? 0 : x < w * 0.1 ? 1 : x > w * 0.9 ? 2 : 0
            panFrom = panSide == 1 ? Float(UIScreen.main.brightness) : AVAudioSession.sharedInstance().outputVolume
        }
        if panSide != 0 {
            let v = max(0, min(1, panFrom - Float(g.translation(in: view).y / max(200, view.bounds.height * 0.8))))
            if panSide == 1 { UIScreen.main.brightness = CGFloat(v); osd("☀︎ " + tr("السطوع", "Brightness") + " \(Int(v * 100))%") }
            else if let sl = volSlider() { sl.value = v; osd("🔊 " + tr("الصوت", "Volume") + " \(Int(v * 100))%") }
            if g.state == .ended || g.state == .cancelled { panSide = 0 }
            return
        }
        guard g.state == .ended else { return }
        let d = g.translation(in: view), v = g.velocity(in: view)
        if d.y > 70 && abs(d.x) < d.y && (d.y > 160 || v.y > 300) { if SelfTest.on { SelfTest.log("ui: drag down closes") }; closeTap() }
    }
    @objc private func closeTap() { close(then: nil) }
    private func close(then: (() -> Void)?) {
        if PlayerVC.current === self { PlayerVC.current = nil }
        report(force: true)
        mSend(); extrasClose()
        if kidsLeft >= 0 || watched > 0 { host?.js("window.__shoofKids&&window.__shoofKids(\(Int(watched)),\(kidsOver ? 1 : 0))"); watched = 0 }
        timer?.invalidate(); timer = nil
        guardT?.invalidate(); guardT = nil; autoSince = nil
        sleepT?.invalidate(); osdT?.invalidate()
        gone = true
        mv?.forEach { VLCOff.stop($0.p) }; mv = nil
        VLCOff.stop(player)
        if (o["local"] as? Bool) != true { Dl.shared.release() }
        Sdl.closed(o["showId"] as? String ?? "")      // auto-download: the show just watched moves on, once the player is gone
        UIApplication.shared.isIdleTimerDisabled = false
        AppDelegate.allowLandscape = false
        let h = host
        var done = false
        let after = {
            if done { return }; done = true
            h?.setNeedsUpdateOfSupportedInterfaceOrientationsIfAvailable(); PlayerVC.rotateBack(h)
            h?.view.setNeedsLayout(); h?.view.layoutIfNeeded()
            if let f = then { DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { f() } }
        }
        // a dismissal asked for while the screen is still turning is dropped by the system: asked again until it went
        func finish(_ n: Int) {
            guard presentingViewController != nil else { after(); return }
            if n > 0 { NSLog("shoof: player close retried (%d)", n) }
            dismiss(animated: n == 0, completion: after)
            if n < 4 { DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { finish(n + 1) } }
        }
        // closed while sideways on a phone: the player turns upright first, then goes. Gone first, the upright-only
        // screens under it were drawn sideways for a moment (the page shifted, or half of it stayed black)
        func whenUpright(_ n: Int) {
            let b = view.bounds, turning = transitionCoordinator != nil
            if (b.height >= b.width && !turning) || n >= 30 { finish(0) }
            else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { whenUpright(n + 1) } }
        }
        let sideways = UIDevice.current.userInterfaceIdiom == .phone && (view.window?.windowScene?.interfaceOrientation.isLandscape ?? false)
        if sideways { PlayerVC.rotateBack(self); whenUpright(0) } else { finish(0) }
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

/// Channel list for live TV (the website player's drawer)
final class ChannelListVC: UITableViewController {
    private let names: [String], current: Int, pick: (Int) -> Void
    init(names: [String], current: Int, title: String, pick: @escaping (Int) -> Void) {
        self.names = names; self.current = current; self.pick = pick
        super.init(style: .plain); self.title = title
    }
    required init?(coder: NSCoder) { fatalError() }
    override func viewDidLoad() {
        super.viewDidLoad()
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "c")
        navigationItem.rightBarButtonItem = UIBarButtonItem(barButtonSystemItem: .close, target: self, action: #selector(done))
    }
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if names.indices.contains(current) { tableView.scrollToRow(at: IndexPath(row: current, section: 0), at: .middle, animated: false) }
    }
    @objc private func done() { dismiss(animated: true) }
    override func tableView(_ t: UITableView, numberOfRowsInSection s: Int) -> Int { names.count }
    override func tableView(_ t: UITableView, cellForRowAt ip: IndexPath) -> UITableViewCell {
        let c = t.dequeueReusableCell(withIdentifier: "c", for: ip)
        c.textLabel?.text = "\(ip.row + 1)   " + names[ip.row]
        c.accessoryType = ip.row == current ? .checkmark : .none
        return c
    }
    override func tableView(_ t: UITableView, didSelectRowAt ip: IndexPath) {
        let i = ip.row
        dismiss(animated: true) { [pick] in pick(i) }
    }
}

extension UIViewController {
    func setNeedsUpdateOfSupportedInterfaceOrientationsIfAvailable() {
        if #available(iOS 16.0, *) { setNeedsUpdateOfSupportedInterfaceOrientations() }
    }
}

extension PlayerVC: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let u = urls.first else { return }
        loadSub(u)
    }
}

/* ── watch-together: what the room needs from the player ── */
extension PlayerVC {
    var partyLive: Bool { live }
    var partyReady: Bool { worked }
    var partyTime: Double { currentSeconds() }
    var partyPaused: Bool { worked && !player.isPlaying }
    /// what is playing, in the room's shape: {t, id, x, n, sub, show, sn, se, e, po, ph}
    var partyItem: [String: Any]? {
        guard mv == nil else { return nil }
        let t = o["type"] as? String ?? ""
        let title = o["title"] as? String ?? ""
        var it: [String: Any] = ["t": t, "ph": Party.myPH, "po": Play.poster]
        switch t {
        case "live":
            guard ids.indices.contains(k) else { return nil }
            it["id"] = ids[k]; it["n"] = names.indices.contains(k) ? names[k] : title
        case "vod":
            it["id"] = Party.str(o["id"]); it["x"] = Party.str(o["x"]); it["n"] = title; it["sub"] = o["sub"] as? String ?? ""
        case "ep":
            it["n"] = title; it["sn"] = title; it["show"] = Party.str(o["showId"])
            if let E = o["episodes"] as? [[String: Any]], E.indices.contains(k) {
                let e = E[k]
                it["id"] = Party.str(e["id"]); it["x"] = Party.str(e["x"])
                it["se"] = Party.num(e["se"]); it["e"] = Party.num(e["e"])
                it["sub"] = names.indices.contains(k) ? names[k] : ""
            } else {
                it["id"] = Party.str(o["id"]); it["x"] = Party.str(o["x"]); it["sub"] = o["sub"] as? String ?? ""
                it["se"] = Party.num(o["se"]); it["e"] = Party.num(o["e"])
            }
        default: return nil
        }
        return it
    }
    var partyKey: String { partyItem.map { Party.key($0) } ?? "" }
    func partySeek(_ s: Double) {
        guard !live, mv == nil else { return }
        let d = Double(player.media?.length.intValue ?? 0) / 1000
        var to = max(0, s)
        if d > 10 { to = min(to, d - 5) }      // a stale room must not run past the end
        to = min(to, 1_000_000)
        player.time = VLCTime(int: Int32(to * 1000))
    }
    func partySetPaused(_ p: Bool) {
        guard !live, mv == nil else { return }
        if p { if player.isPlaying { player.pause() } } else if !player.isPlaying { player.play() }
        userPaused = p; pausedAt = p ? Date() : nil
        paintPlay(paused: p)
        showOverlay()
    }
    /// another episode of the open show (by id on the same server, else by season / episode)
    func partyGoEpisode(id: String, se: Int, e: Int, sameServer: Bool) -> Bool {
        guard mv == nil, let E = o["episodes"] as? [[String: Any]] else { return false }
        var i: Int? = nil
        if sameServer && !id.isEmpty { i = E.firstIndex { Party.str($0["id"]) == id } }
        if i == nil && (se > 0 || e > 0) { i = E.firstIndex { Party.num($0["se"]) == se && Party.num($0["e"]) == e } }
        guard let n = i, urls.indices.contains(n) else { return false }
        if n != k { go(n) }
        return true
    }
    /// another channel of the open list
    func partyGoChannel(id: String, name: String, sameServer: Bool) -> Bool {
        guard live, mv == nil else { return false }
        var i: Int? = nil
        if sameServer && !id.isEmpty { i = ids.firstIndex(of: id) }
        if i == nil { let w = Party.norm(name); if !w.isEmpty { i = names.firstIndex { Party.norm($0) == w } } }
        guard let n = i, urls.indices.contains(n) else { return false }
        if n != k { go(n) }
        return true
    }
    /// closes the player (and anything shown over it), then runs `then`
    func partyClose(_ then: @escaping () -> Void) {
        if let pv = presentedViewController { pv.dismiss(animated: false) { [weak self] in self?.partyClose(then) }; return }
        close(then: then)
    }
}


/* ═══════════ 0.13: touch lock, gestures, lock-screen controls, network watch, media facts, playback report ═══════════ */
extension PlayerVC {
    fileprivate func buildExtras() {
        // the lock: everything sleeps but this small key, shown for 3 s on any touch
        icon(unlockB, "lock.fill", 22, #selector(unlockTap)); unlockB.accessibilityLabel = tr("افتح القفل", "Unlock")
        unlockB.backgroundColor = UIColor.black.withAlphaComponent(0.55); unlockB.layer.cornerRadius = 26; unlockB.isHidden = true
        view.addSubview(unlockB)
        NSLayoutConstraint.activate([unlockB.centerXAnchor.constraint(equalTo: view.centerXAnchor),
                                     unlockB.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -24),
                                     unlockB.widthAnchor.constraint(equalToConstant: 52), unlockB.heightAnchor.constraint(equalToConstant: 52)])
        // the phone's own volume, moved by the right-edge drag (off screen, never seen)
        volView.alpha = 0.01; volView.isUserInteractionEnabled = false; view.addSubview(volView)
        let hold = UILongPressGestureRecognizer(target: self, action: #selector(held(_:))); hold.minimumPressDuration = 0.45; hold.delegate = self
        catcher.addGestureRecognizer(hold)
        let pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched(_:))); pinch.delegate = self
        catcher.addGestureRecognizer(pinch)
        remoteOn()
        watchNet()
        mBegin()
    }
    fileprivate func extrasClose() {
        netMon?.cancel(); netMon = nil
        let c = MPRemoteCommandCenter.shared()
        [c.playCommand, c.pauseCommand, c.togglePlayPauseCommand, c.skipForwardCommand, c.skipBackwardCommand, c.nextTrackCommand, c.previousTrackCommand].forEach { $0.removeTarget(nil) }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
    }

    /* ── touch lock ── */
    @objc fileprivate func lockTap() {
        locked = true
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        overlay.isHidden = true
        osd(tr("الشاشة مقفولة", "Screen locked"))
        flashUnlock()
    }
    @objc fileprivate func unlockTap() {
        locked = false; unlockB.isHidden = true
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        showOverlay()
    }
    fileprivate func flashUnlock() {
        unlockTok += 1; let my = unlockTok
        unlockB.isHidden = false; view.bringSubviewToFront(unlockB)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in if let s = self, s.unlockTok == my { s.unlockB.isHidden = true } }
    }

    /* ── hold for 2×, pinch for the picture ── */
    @objc fileprivate func held(_ g: UILongPressGestureRecognizer) {
        guard !locked, !live, mv == nil, Party.shared.code == nil else { return }
        if g.state == .began, player.isPlaying {
            holdRate = rate; player.rate = 2
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            osdL.text = "   2× ▸▸   "; osdL.isHidden = false; osdT?.invalidate()
        } else if g.state == .ended || g.state == .cancelled || g.state == .failed {
            if holdRate > 0 { player.rate = holdRate; holdRate = 0; osdL.isHidden = true }
        }
    }
    @objc fileprivate func pinched(_ g: UIPinchGestureRecognizer) {
        guard !locked, mv == nil, g.state == .ended else { return }
        let now = fitNow
        let to = g.scale > 1.15 ? "cover" : g.scale < 0.87 ? "contain" : now
        guard to != now else { return }
        if upright { fitPicked = true }
        fit = to; pref("fit", to); applyFit(); osd(fitName)
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
    }
    fileprivate func volSlider() -> UISlider? { volView.subviews.first { $0 is UISlider } as? UISlider }

    /* ── lock screen and Control Centre: the title, the time, play / pause, ±10 s, the next episode ── */
    fileprivate func remoteOn() {
        let c = MPRemoteCommandCenter.shared()
        c.playCommand.addTarget { [weak self] _ in guard let s = self else { return .commandFailed }; if !s.player.isPlaying { s.playTap() }; return .success }
        c.pauseCommand.addTarget { [weak self] _ in guard let s = self else { return .commandFailed }; if s.player.isPlaying { s.playTap() }; return .success }
        c.togglePlayPauseCommand.addTarget { [weak self] _ in guard let s = self else { return .commandFailed }; s.playTap(); return .success }
        c.skipForwardCommand.preferredIntervals = [10]; c.skipBackwardCommand.preferredIntervals = [10]
        c.skipForwardCommand.isEnabled = !live; c.skipBackwardCommand.isEnabled = !live
        c.skipForwardCommand.addTarget { [weak self] _ in self?.fwdTap(); return .success }
        c.skipBackwardCommand.addTarget { [weak self] _ in self?.backTap(); return .success }
        let many = urls.count > 1
        c.nextTrackCommand.isEnabled = many; c.previousTrackCommand.isEnabled = many
        c.nextTrackCommand.addTarget { [weak self] _ in self?.nextTap(); return .success }
        c.previousTrackCommand.addTarget { [weak self] _ in self?.prevTap(); return .success }
    }
    fileprivate func nowPlaying() {
        var i: [String: Any] = [MPMediaItemPropertyTitle: titleL.text ?? "", MPNowPlayingInfoPropertyIsLiveStream: live,
                                MPNowPlayingInfoPropertyPlaybackRate: player.isPlaying ? Double(rate) : 0.0]
        if let sub = subL.text, !sub.isEmpty { i[MPMediaItemPropertyArtist] = sub }
        if !live {
            let d = Double(player.media?.length.intValue ?? 0) / 1000
            if d > 0 { i[MPMediaItemPropertyPlaybackDuration] = d; i[MPNowPlayingInfoPropertyElapsedPlaybackTime] = currentSeconds() }
        }
        if let im = thumb.image { i[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: im.size) { _ in im } }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = i
    }

    /* ── the network: gone → said once; back → the error's Retry by itself (never a second open while one plays) ── */
    fileprivate func watchNet() {
        let m = NWPathMonitor()
        m.pathUpdateHandler = { [weak self] path in
            DispatchQueue.main.async {
                guard let s = self else { return }
                let up = path.status == .satisfied
                if !up && !s.netDown { s.netDown = true; s.osd(s.tr("انقطع الإنترنت", "No internet")) }
                else if up && s.netDown {
                    s.netDown = false
                    NSLog("shoof: network back")
                    if !s.msgL.isHidden && !s.retryB.isHidden { s.osd(s.tr("رجع الإنترنت", "Back online")); s.retryTap() }
                }
            }
        }
        m.start(queue: DispatchQueue.global(qos: .utility))
        netMon = m
    }

    /* ── the download speed, from what VLC really read ── */
    fileprivate func mRead() {
        guard let md = player.media else { return }
        let b = md.statistics.readBytes, now = Date()
        if rdBytes >= 0 && b >= rdBytes {
            let dt = now.timeIntervalSince(rdAt)
            if dt >= 1.5 { rdBps = Double(b - rdBytes) * 8 / dt; rdBytes = b; rdAt = now }
        } else { rdBytes = b; rdAt = now }
        if Int(now.timeIntervalSince1970) % 5 == 0 { nowPlaying() }
    }

    /* ── media facts: what is really playing ── */
    fileprivate func mediaInfo() {
        showMenu(PPage(title: tr("معلومات الوسائط", "Media info"), make: { [weak self] in self?.mediaRows() ?? [] }))
        showOverlay()
    }
    fileprivate func mediaRows() -> [PRow] {
        var L: [(String, String)] = []
        L.append((tr("المحرّك", "Engine"), "VLC"))
        let vs = player.videoSize
        if vs.width > 0 { L.append((tr("الصورة", "Picture"), "\(Int(vs.width))×\(Int(vs.height))")) }
        var vc = "", ac = "", ch = 0, fps = 0.0
        for case let t as [String: Any] in (player.media?.tracksInformation ?? []) {
            let ty = t[VLCMediaTracksInformationType] as? String ?? ""
            let cc = (t[VLCMediaTracksInformationCodec] as? NSNumber)?.uint32Value ?? 0
            if ty == VLCMediaTracksInformationTypeVideo && vc.isEmpty {
                vc = VLCMedia.codecName(forFourCC: cc, trackType: ty)
                let n = (t[VLCMediaTracksInformationFrameRate] as? NSNumber)?.doubleValue ?? 0, d = (t[VLCMediaTracksInformationFrameRateDenominator] as? NSNumber)?.doubleValue ?? 0
                if n > 0 && d > 0 { fps = n / d }
            }
            if ty == VLCMediaTracksInformationTypeAudio && ac.isEmpty {
                ac = VLCMedia.codecName(forFourCC: cc, trackType: ty)
                ch = (t[VLCMediaTracksInformationAudioChannelsNumber] as? NSNumber)?.intValue ?? 0
            }
        }
        if !vc.isEmpty { L.append((tr("ترميز الصورة", "Video codec"), vc + (fps > 0 ? String(format: " · %.0f fps", fps) : ""))) }
        if !ac.isEmpty { L.append((tr("ترميز الصوت", "Audio codec"), ac + (ch > 0 ? " · \(ch) ch" : ""))) }
        if mFirst >= 0 { L.append((tr("أوّل صورة بعد", "First picture after"), String(format: "%.1f ", mFirst) + tr("ث", "s"))) }
        if rdBps > 0 { L.append((tr("سرعة الاستقبال", "Download speed"), String(format: "%.1f ", rdBps / 1e6) + tr("ميغابت/ث", "Mbps"))) }
        if let st = player.media?.statistics, st.lostPictures > 0 { L.append((tr("صور فايتة", "Dropped frames"), "\(st.lostPictures)")) }
        if mStalls > 0 { L.append((tr("تقطيع", "Stalls"), "\(mStalls)")) }
        return L.map { PRow(kind: .info, title: $0.0, value: $0.1) }
    }

    /* ── the playback report (numbers only: no address, no title, no account) ── */
    fileprivate func mBegin() { mOpen = Date(); mFirst = -1; mStalls = 0; mStallMs = 0; mStallAt = nil; mFail = ""; mWatch = 0; mSent = false; rdBytes = -1; rdBps = 0 }
    fileprivate func mSend() {
        // the cloud build's own test runs never reach the panel's numbers
        guard !mSent, mv == nil, (o["local"] as? Bool) != true, !SelfTest.on else { return }
        mSent = true
        if let a = mStallAt { let ms = Date().timeIntervalSince(a) * 1000; if ms > 300 { mStalls += 1; mStallMs += ms }; mStallAt = nil }
        if mFirst < 0 && mFail.isEmpty { if Date().timeIntervalSince(mOpen) < 3 { return }; mFail = "left" }
        let t = o["type"] as? String ?? "vod"
        let b: [String: Any] = ["p": "ios", "v": WebVC.version, "t": t == "live" ? "live" : t == "ep" ? "ep" : "vod", "e": "vlc",
                                "start": mFirst >= 0 ? Int(mFirst * 1000) : 0, "stalls": mStalls, "stallMs": Int(mStallMs),
                                "fail": mFail, "sw": 0, "watch": Int(mWatch)]
        guard let u = URL(string: Party.base + "/api/pstat"), let body = try? JSONSerialization.data(withJSONObject: b) else { return }
        var r = URLRequest(url: u); r.httpMethod = "POST"; r.httpBody = body; r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        URLSession.shared.dataTask(with: r) { _, _, _ in }.resume()
    }
}

/// the digits typed on the number pad (shared by its keys)
private final class PadTyped { var s = "" }
