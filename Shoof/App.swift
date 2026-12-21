import UIKit
import WebKit
import AVFoundation
import UserNotifications

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    /// the player asks for landscape; everything else follows the phone
    static var allowLandscape = false

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        AppDelegate.styleBars()
        UNUserNotificationCenter.current().delegate = RemindDelegate.shared
        Dl.shared.wake()        // downloads the system carried on while the app was closed
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.backgroundColor = Theme.bg
        w.tintColor = Theme.acc
        w.rootViewController = WebVC()
        w.makeKeyAndVisible()
        window = w
        return true
    }

    /// colours of the system bars, and the reading direction of the chosen language
    static func styleBars() {
        // only the app's own screens follow the language direction; the player keeps its layout
        UIView.appearance(whenContainedInInstancesOf: [Nav.self]).semanticContentAttribute = L.rtl ? .forceRightToLeft : .forceLeftToRight
        UITabBar.appearance().semanticContentAttribute = L.rtl ? .forceRightToLeft : .forceLeftToRight
        let nb = UINavigationBarAppearance()
        nb.configureWithOpaqueBackground()
        nb.backgroundColor = Theme.bg
        nb.shadowColor = .clear
        nb.titleTextAttributes = [.foregroundColor: Theme.tx, .font: Theme.font(17, .bold)]
        nb.largeTitleTextAttributes = [.foregroundColor: Theme.tx, .font: Theme.font(32, .heavy)]
        UINavigationBar.appearance().standardAppearance = nb
        UINavigationBar.appearance().scrollEdgeAppearance = nb
        UINavigationBar.appearance().compactAppearance = nb
        UINavigationBar.appearance().tintColor = Theme.acc
        let tb = UITabBarAppearance()
        tb.configureWithOpaqueBackground()
        tb.backgroundColor = Theme.s1
        tb.shadowColor = Theme.line
        for l in [tb.stackedLayoutAppearance, tb.inlineLayoutAppearance, tb.compactInlineLayoutAppearance] {
            l.normal.iconColor = Theme.tx3
            l.normal.titleTextAttributes = [.foregroundColor: Theme.tx3, .font: Theme.font(10, .semibold)]
            l.selected.iconColor = Theme.acc
            l.selected.titleTextAttributes = [.foregroundColor: Theme.acc, .font: Theme.font(10, .bold)]
        }
        UITabBar.appearance().standardAppearance = tb
        if #available(iOS 15.0, *) { UITabBar.appearance().scrollEdgeAppearance = tb }
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession id: String, completionHandler: @escaping () -> Void) {
        Dl.shared.backgroundDone = completionHandler
        Dl.shared.wake()
    }
    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        if UIDevice.current.userInterfaceIdiom == .pad { return .all }
        return AppDelegate.allowLandscape ? .allButUpsideDown : .portrait
    }
}

/// The root: native screens on top; underneath, a tiny invisible page that only runs the data engine
/// (provider lists, search, play addresses). Nothing of it is ever shown.
final class WebVC: UIViewController, WKScriptMessageHandler, WKNavigationDelegate {
    static let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
    private(set) var web: WKWebView!
    private let handler = SchemeHandler()
    private var reloads = 0
    private var ready = false
    var isReady: Bool { ready }
    private var waiting: [() -> Void] = []
    let selfTest = UserDefaults.standard.string(forKey: "shoofTest") != nil
    private var shown: UIViewController?
    private var loadStart = Date()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Theme.bg
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(handler, forURLScheme: "shoof")
        let uc = WKUserContentController()
        uc.add(WeakHandler(self), name: "shoof")
        uc.addUserScript(WKUserScript(source: "window.__shoofVersion=" + WebVC.jsString(WebVC.version) + ";", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = uc
        let w = WKWebView(frame: view.bounds, configuration: cfg)
        w.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        w.isOpaque = false; w.backgroundColor = Theme.bg
        w.isUserInteractionEnabled = false
        w.navigationDelegate = self
        if #available(iOS 16.4, *) { w.isInspectable = true }
        web = w
        view.insertSubview(w, at: 0)   // a real, screen-sized page (a tiny or faded one gets slowed down by the system), always under the screens
        Api.host = self
        loadStart = Date()
        w.load(URLRequest(url: URL(string: "shoof://app/engine.html")!))
        showRoot()
        if selfTest { SelfTest.start(self) }
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
    override var childForStatusBarStyle: UIViewController? { nil }

    /// first run: add a subscription; afterwards the tabs. Called again after a language change.
    func showRoot() {
        AppDelegate.styleBars()
        if let old = shown { old.willMove(toParent: nil); old.view.removeFromSuperview(); old.removeFromParent() }
        // no account: the welcome; two or more: «whose screen?» only on the very first launch ever (then the last profile opens straight away); otherwise straight in
        let vc: UIViewController = Accounts.list.isEmpty ? Nav(AddAccountVC(first: true))
            : (Accounts.list.count > 1 && !ProfilesVC.picked) ? Nav(ProfilesVC()) : MainTabs()
        if vc is MainTabs { ProfilesVC.picked = true }
        addChild(vc)
        vc.view.frame = view.bounds
        vc.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(vc.view)
        vc.didMove(toParent: self)
        shown = vc
    }
    var tabs: MainTabs? { shown as? MainTabs }

    func js(_ code: String) { whenReady { [weak self] in self?.web.evaluateJavaScript(code, completionHandler: nil) } }
    /// a provider's whole message → {host, user, pass, m3u, mac} (the engine reads it, in any language)
    func parseCreds(_ text: String, _ cb: @escaping ([String: String]) -> Void) {
        whenReady { [weak self] in
            self?.web.evaluateJavaScript("window.__shoofParse ? window.__shoofParse(" + WebVC.jsString(text) + ") : '{}'") { r, _ in
                let o = (r as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: String] } ?? [:]
                cb(o)
            }
        }
    }
    private func whenReady(_ f: @escaping () -> Void) { if ready { f() } else { waiting.append(f) } }

    /// one engine request: (status, JSON text)
    func engine(_ path: String, _ method: String, _ body: String, _ cb: @escaping (Int, String) -> Void) {
        whenReady { [weak self] in
            guard let w = self?.web else { cb(0, ""); return }
            w.callAsyncJavaScript("const r = await window.__shoofEngine.call(p, m, b); return [r.status, r.text];",
                                  arguments: ["p": path, "m": method, "b": body], in: nil, in: .page) { res in
                switch res {
                case .success(let v):
                    let a = v as? [Any] ?? []
                    let st = (a.first as? NSNumber)?.intValue ?? 0
                    let tx = a.count > 1 ? (a[1] as? String ?? "") : ""
                    cb(st, tx)
                case .failure(let e):
                    NSLog("shoof: engine call failed %@ %@", path, e.localizedDescription)
                    cb(0, "")
                }
            }
        }
    }
    static func jsString(_ s: String) -> String {
        let d = try? JSONSerialization.data(withJSONObject: [s])
        let a = d.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(a.dropFirst().dropLast())
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        web.evaluateJavaScript("document.documentElement.lang=" + WebVC.jsString(L.lang) + ";" + (Api.sid.map { "window.__shoofSid=" + WebVC.jsString($0) + ";" } ?? ""), completionHandler: nil)
        ready = true
        NSLog("shoof: engine page loaded in %.1fs", Date().timeIntervalSince(loadStart))
        let w = waiting; waiting = []
        w.forEach { $0() }
    }
    // the engine page can die under memory pressure: load it again (the next request logs in again by itself)
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reloads += 1
        NSLog("shoof: engine page ended (%d)", reloads)
        ready = false
        Api.sid = nil
        webView.reload()
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        switch cmd {
        case "log": NSLog("shoof: %@", (body["m"] as? String) ?? "")
        case "play": if let opts = body["opts"] as? [String: Any] { openPlayer(opts) }
        case "mv": (presentedViewController as? PlayerVC)?.mvReply((body["req"] as? Int) ?? 0, body["r"] as? [String: Any])
        case "remind": (presentedViewController as? PlayerVC)?.remind((body["m"] as? String) ?? "")
        case "resolved": (presentedViewController as? PlayerVC)?.resolved((body["req"] as? Int) ?? 0, (body["n"] as? Int) ?? -1, (body["urls"] as? [String]) ?? [])
        case "chno": (presentedViewController as? PlayerVC)?.chnoReply((body["req"] as? Int) ?? 0, body["r"] as? [String: Any])
        case "progress": Play.progress((body["k"] as? NSNumber)?.intValue ?? 0, (body["t"] as? NSNumber)?.doubleValue ?? 0, (body["d"] as? NSNumber)?.doubleValue ?? 0)
        case "live": Play.liveAt((body["k"] as? NSNumber)?.intValue ?? 0)
        case "intro": Play.intro((body["sec"] as? NSNumber)?.doubleValue ?? 0)
        case "kids": Play.kids((body["sec"] as? NSNumber)?.doubleValue ?? 0, ((body["over"] as? NSNumber)?.intValue ?? 0) == 1)
        default: break
        }
    }
    func openPlayer(_ opts: [String: Any]) {
        if presentedViewController != nil { return }
        AppleVC.endPip()
        LivePreview.stopAll(local: (opts["local"] as? Bool) == true)   // the live tab's small picture lets the line go first: one stream only
        AppDelegate.allowLandscape = true
        // two players on iPhone: MP4 / MOV / M4V films and episodes (and HLS) in Apple's player (picture-in-picture, AirPlay),
        // everything else (MKV, TS, live) in VLC; unless the viewer chose VLC always, the title already failed in Apple's
        // player here (it falls back to VLC at the same second and is remembered), or the opener asks for one engine
        let eng = opts["engine"] as? String ?? ""
        // (the cloud build's touch tests drive VLC's own buttons: they always get VLC)
        if !SelfTest.on && eng != "vlc" && (eng == "apple" || Engines.choice == "auto") && AppleVC.suits(opts) && (eng == "apple" || !Engines.isVlc(AppleVC.key(opts))) {
            AppleVC.play(opts, on: self)
            return
        }
        let p = PlayerVC(opts: opts, host: self)
        p.modalPresentationStyle = .fullScreen
        present(p, animated: true)
    }
}

extension Notification.Name { static let shoofPlayed = Notification.Name("shoofPlayed") }

/// WKUserContentController keeps its handlers alive; this breaks the cycle
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}

/// a navigation controller in the app's colours
final class Nav: UINavigationController {
    init(_ root: UIViewController) {
        super.init(rootViewController: root)
        navigationBar.prefersLargeTitles = false
        view.backgroundColor = Theme.bg
    }
    override init(nibName: String?, bundle: Bundle?) { super.init(nibName: nibName, bundle: bundle) }
    required init?(coder: NSCoder) { fatalError() }
    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}

/// the five tabs
final class MainTabs: UITabBarController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let make: (UIViewController, String, String) -> UIViewController = { vc, title, icon in
            let n = Nav(vc)
            n.tabBarItem = UITabBarItem(title: title, image: UIImage(systemName: icon), selectedImage: UIImage(systemName: icon + ".fill") ?? UIImage(systemName: icon))
            return n
        }
        let list = [
            make(HomeVC(), L.t("home"), "house"),
            make(LiveVC(), L.t("live"), "dot.radiowaves.left.and.right"),
            make(RowsVC(type: "vod"), L.t("movies"), "film"),
            make(RowsVC(type: "series"), L.t("series"), "tv"),
            make(SettingsVC(), L.t("settings"), "gearshape")
        ]
        for (i, v) in list.enumerated() { v.tabBarItem.accessibilityIdentifier = "tabbar.\(i)" }   // the cloud test finds the tabs on iPhone and iPad alike
        viewControllers = list
        view.backgroundColor = Theme.bg
    }
    func goTab(_ k: Int) { selectedIndex = k; (selectedViewController as? UINavigationController)?.popToRootViewController(animated: false) }
}
