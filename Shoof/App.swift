import UIKit
import WebKit
import AVFoundation

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    /// the player asks for landscape; everything else follows the phone
    static var allowLandscape = false

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback)
        let w = UIWindow(frame: UIScreen.main.bounds)
        w.backgroundColor = UIColor(red: 0.04, green: 0.04, blue: 0.043, alpha: 1)
        w.rootViewController = WebVC()
        w.makeKeyAndVisible()
        window = w
        return true
    }

    func application(_ application: UIApplication, supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        if UIDevice.current.userInterfaceIdiom == .pad { return .all }
        return AppDelegate.allowLandscape ? .allButUpsideDown : .portrait
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // shoof://app/index.html#/… opens a screen (used by the test run)
        if url.scheme == "shoof", let vc = window?.rootViewController as? WebVC, let f = url.fragment {
            vc.js("location.hash=" + WebVC.jsString("#" + f))
        }
        return true
    }
}

final class WebVC: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    static let version = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "0"
    private(set) var web: WKWebView!
    private let handler = SchemeHandler()
    private var reloads = 0
    private let selfTest = UserDefaults.standard.string(forKey: "shoofTest") != nil

    override func loadView() {
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(handler, forURLScheme: "shoof")
        cfg.allowsInlineMediaPlayback = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        let uc = WKUserContentController()
        uc.add(WeakHandler(self), name: "shoof")
        uc.addUserScript(WKUserScript(source: "window.__shoofVersion=" + WebVC.jsString(WebVC.version) + ";",
                                      injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = uc
        let w = WKWebView(frame: .zero, configuration: cfg)
        w.isOpaque = false
        w.backgroundColor = UIColor(red: 0.04, green: 0.04, blue: 0.043, alpha: 1)
        w.scrollView.backgroundColor = w.backgroundColor
        w.scrollView.contentInsetAdjustmentBehavior = .never   // the page pads itself with env(safe-area-inset-*)
        w.allowsBackForwardNavigationGestures = true
        w.navigationDelegate = self
        w.uiDelegate = self
        if #available(iOS 16.4, *) { w.isInspectable = true }
        web = w
        view = w
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        web.load(URLRequest(url: URL(string: "shoof://app/index.html")!))
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    func js(_ code: String) { web.evaluateJavaScript(code, completionHandler: nil) }
    static func jsString(_ s: String) -> String {
        let d = try? JSONSerialization.data(withJSONObject: [s])
        let a = d.flatMap { String(data: $0, encoding: .utf8) } ?? "[\"\"]"
        return String(a.dropFirst().dropLast())
    }

    // links that leave the app open in Safari
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = navigationAction.request.url, u.scheme == "http" || u.scheme == "https" {
            if navigationAction.targetFrame?.isMainFrame ?? true { UIApplication.shared.open(u); decisionHandler(.cancel); return }
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let u = navigationAction.request.url { UIApplication.shared.open(u) }
        return nil
    }
    // the web content process can die under memory pressure: reload instead of showing a blank page
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        reloads += 1
        NSLog("shoof: web process ended (%d)", reloads)
        if reloads <= 3 { webView.reload() }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if selfTest { js("var s=document.createElement('script');s.src='/ios-test.js';document.head.appendChild(s)") }
    }

    // alert/confirm from the page (rare) as native dialogs
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return }
        if cmd == "log" { NSLog("shoof: %@", (body["m"] as? String) ?? ""); return }
        if cmd == "play", let opts = body["opts"] as? [String: Any] { openPlayer(opts) }
        if cmd == "mv", let p = presentedViewController as? PlayerVC { p.mvReply((body["req"] as? Int) ?? 0, body["r"] as? [String: Any]) }
        if cmd == "remind", let p = presentedViewController as? PlayerVC { p.remind((body["m"] as? String) ?? "") }
        if cmd == "resolved", let p = presentedViewController as? PlayerVC { p.resolved((body["req"] as? Int) ?? 0, (body["n"] as? Int) ?? -1, (body["urls"] as? [String]) ?? []) }
        if cmd == "chno", let p = presentedViewController as? PlayerVC { p.chnoReply((body["req"] as? Int) ?? 0, body["r"] as? [String: Any]) }
    }
    func openPlayer(_ opts: [String: Any]) {
        if presentedViewController != nil { return }
        let p = PlayerVC(opts: opts, host: self)
        p.modalPresentationStyle = .fullScreen
        AppDelegate.allowLandscape = true
        present(p, animated: true)
    }
}

/// WKUserContentController keeps its handlers alive; this breaks the cycle
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ t: WKScriptMessageHandler) { target = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { target?.userContentController(c, didReceive: m) }
}
