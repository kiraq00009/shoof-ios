import Foundation
import WebKit
import Security

/*
 * Everything the page loads comes through shoof://app/…
 *   /_net/<b64url>   GET to the user's provider, streamed back (no CORS, plain http allowed)
 *   /_store/<key>    GET / POST a saved list (Caches/lists)
 *   /img/<b64url>    a poster or logo, cached on disk
 *   anything else    a file of the bundled site (unknown routes → index.html)
 */
final class SchemeHandler: NSObject, WKURLSchemeHandler, URLSessionDataDelegate {
    static let UA = "VLC/3.0.20 LibVLC/3.0.20"
    private let web = Bundle.main.url(forResource: "Web", withExtension: nil)!
    private let lists: URL = {
        let u = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("lists", isDirectory: true)
        try? FileManager.default.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }()
    private lazy var session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 60
        c.httpAdditionalHeaders = ["User-Agent": SchemeHandler.UA]
        c.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: c, delegate: self, delegateQueue: nil)
    }()
    private lazy var images: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 20
        c.urlCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 200 << 20, diskPath: "shoof-img")
        c.requestCachePolicy = .returnCacheDataElseLoad
        return URLSession(configuration: c)
    }()

    /* tasks the page still waits on; WebKit crashes if we answer a stopped one */
    private let lock = NSLock()
    private var live = Set<ObjectIdentifier>()
    private var byData = [Int: WKURLSchemeTask]()           // URLSession task id → page task
    private var dataOf = [ObjectIdentifier: URLSessionDataTask]()

    private func alive(_ t: WKURLSchemeTask) -> Bool { lock.lock(); defer { lock.unlock() }; return live.contains(ObjectIdentifier(t)) }
    private func finish(_ t: WKURLSchemeTask) { lock.lock(); live.remove(ObjectIdentifier(t)); lock.unlock() }

    private func respond(_ t: WKURLSchemeTask, _ status: Int, _ type: String, _ data: Data, _ extra: [String: String] = [:]) {
        DispatchQueue.main.async {
            guard self.alive(t) else { return }
            var h = extra; h["Content-Type"] = type; h["Content-Length"] = String(data.count); h["Cache-Control"] = "no-store"
            let r = HTTPURLResponse(url: t.request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: h)!
            t.didReceive(r); t.didReceive(data); t.didFinish()
            self.finish(t)
        }
    }

    func webView(_ webView: WKWebView, start t: WKURLSchemeTask) {
        lock.lock(); live.insert(ObjectIdentifier(t)); lock.unlock()
        guard let url = t.request.url else { return respond(t, 400, "text/plain", Data()) }
        let path = url.path
        if path.hasPrefix("/_net/") { return net(t, String(path.dropFirst(6))) }
        if path.hasPrefix("/_store/") { return store(t, String(path.dropFirst(8))) }
        if path.hasPrefix("/_kc/") { return keychain(t, String(path.dropFirst(5))) }
        if path.hasPrefix("/img/") { return image(t, String(path.dropFirst(5))) }
        file(t, path)
    }

    func webView(_ webView: WKWebView, stop t: WKURLSchemeTask) {
        lock.lock()
        live.remove(ObjectIdentifier(t))
        let d = dataOf.removeValue(forKey: ObjectIdentifier(t))
        if let d = d { byData.removeValue(forKey: d.taskIdentifier) }
        lock.unlock()
        d?.cancel()
    }

    /* ── bundled site ── */
    private static let MIME = ["html": "text/html; charset=utf-8", "js": "application/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
                               "svg": "image/svg+xml", "png": "image/png", "json": "application/json", "webmanifest": "application/manifest+json",
                               "woff2": "font/woff2", "vtt": "text/vtt", "txt": "text/plain"]
    private func file(_ t: WKURLSchemeTask, _ path: String) {
        var p = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        if p.isEmpty || !p.contains(".") { p = "index.html" }
        if p.contains("..") { return respond(t, 403, "text/plain", Data()) }
        let u = web.appendingPathComponent(p)
        guard let d = try? Data(contentsOf: u) else { return respond(t, 404, "text/plain", Data()) }
        respond(t, 200, SchemeHandler.MIME[u.pathExtension.lowercased()] ?? "application/octet-stream", d)
    }

    /* ── saved lists ── */
    /* ── saved accounts (with passwords): iOS Keychain, this device only, never in files or logs ── */
    private func keychain(_ t: WKURLSchemeTask, _ key: String) {
        let safe = key.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        if safe.isEmpty { return respond(t, 400, "text/plain", Data()) }
        let base: [String: Any] = [kSecClass as String: kSecClassGenericPassword,
                                   kSecAttrService as String: "shoof.vault",
                                   kSecAttrAccount as String: safe]
        // fallback when the Keychain refuses (an unsigned build): a file under iOS Data Protection,
        // encrypted by the system while the phone is locked, kept out of backups
        let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("vault", isDirectory: true)
        var file = dir.appendingPathComponent(safe + ".bin")
        if t.request.httpMethod == "POST" {
            let body = t.request.httpBody ?? readStream(t.request.httpBodyStream)
            DispatchQueue.global(qos: .userInitiated).async {
                SecItemDelete(base as CFDictionary)
                var add = base
                add[kSecValueData as String] = body
                add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                let st = SecItemAdd(add as CFDictionary, nil)
                var ok = st == errSecSuccess
                if ok { try? FileManager.default.removeItem(at: file) }
                else {
                    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                    ok = (try? body.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])) != nil
                    var rv = URLResourceValues(); rv.isExcludedFromBackup = true; try? file.setResourceValues(rv)
                }
                NSLog("shoof: vault save keychain=%d ok=%d", Int(st), ok ? 1 : 0)
                self.respond(t, ok ? 200 : 500, "application/json", Data((ok ? "{\"ok\":true}" : "{\"ok\":false}").utf8))
            }
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var q = base
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var out: AnyObject?
            if SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data { self.respond(t, 200, "application/json", d) }
            else if let d = try? Data(contentsOf: file) { self.respond(t, 200, "application/json", d) }
            else { self.respond(t, 404, "application/json", Data("null".utf8)) }
        }
    }
    private func store(_ t: WKURLSchemeTask, _ key: String) {
        let safe = key.filter { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        if safe.isEmpty { return respond(t, 400, "text/plain", Data()) }
        let f = lists.appendingPathComponent(safe + ".json")
        if t.request.httpMethod == "POST" {
            let body = t.request.httpBody ?? readStream(t.request.httpBodyStream)
            DispatchQueue.global(qos: .utility).async {
                // keep at most a handful of saved lists (each account × 3 types)
                try? body.write(to: f, options: .atomic)
                self.prune()
                self.respond(t, 200, "application/json", Data("{\"ok\":true}".utf8))
            }
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            if let d = try? Data(contentsOf: f) { self.respond(t, 200, "application/json", d) }
            else { self.respond(t, 404, "application/json", Data("null".utf8)) }
        }
    }
    private func readStream(_ s: InputStream?) -> Data {
        guard let s = s else { return Data() }
        var out = Data(); var buf = [UInt8](repeating: 0, count: 65536)
        s.open(); defer { s.close() }
        while s.hasBytesAvailable { let n = s.read(&buf, maxLength: buf.count); if n <= 0 { break }; out.append(buf, count: n) }
        return out
    }
    private func prune() {
        let fm = FileManager.default
        guard let all = try? fm.contentsOfDirectory(at: lists, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        let sorted = all.sorted {
            let a = (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let b = (try? $1.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return a > b
        }
        for f in sorted.dropFirst(15) { try? fm.removeItem(at: f) }
    }

    /* ── posters ── */
    /* temporary: the provider is reached through our relay, as the site does (some networks cannot reach it directly) */
    static let relayBase = "https://easyplayerpro.com/r/fb3fec5fdf1bb362b7cd0654/"
    static func relayed(_ u: URL) -> URL {
        guard let sc = u.scheme, let h = u.host, !h.hasPrefix("127."), h != "localhost", h != "::1", h != "easyplayerpro.com" else { return u }
        let origin = sc + "://" + h + (u.port.map { ":\($0)" } ?? "")
        let b = Data(origin.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        var rest = u.path.isEmpty ? "/" : u.path
        if let pe = URLComponents(url: u, resolvingAgainstBaseURL: false)?.percentEncodedPath, !pe.isEmpty { rest = pe }
        if let q = u.query { rest += "?" + q }
        return URL(string: relayBase + b + rest) ?? u
    }
    /// a poster through our server: kept there for everyone, shrunk to the card's width, and the phone may keep it a month
    static func poster(_ u: URL, width: Int) -> URL {
        guard let h = u.host, !h.hasPrefix("127."), h != "localhost", h != "::1" else { return u }
        let b = Data(u.absoluteString.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return URL(string: relayBase.replacingOccurrences(of: "/r/", with: "/ri/") + b + "?w=\(width)") ?? relayed(u)
    }
    static func b64u(_ s: String) -> String {
        Data(s.utf8).base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    /// our server's own picture libraries, looked up by a name: "rl" a channel's logo, "pp" an actor's photo (404 when none is known)
    static func library(_ kind: String, _ name: String, width: Int) -> URL? {
        URL(string: relayBase.replacingOccurrences(of: "/r/", with: "/" + kind + "/") + b64u(name) + "?w=\(width)")
    }
    /// the same library's own address (POST: names to look up ahead)
    static func libraryRoot(_ kind: String) -> URL? {
        var s = relayBase.replacingOccurrences(of: "/r/", with: "/" + kind + "/")
        if s.hasSuffix("/") { s.removeLast() }
        return URL(string: s)
    }
    static func unb64u(_ s: String) -> String? {
        var b = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b.count % 4 != 0 { b += "=" }
        guard let d = Data(base64Encoded: b) else { return nil }
        return String(data: d, encoding: .utf8)
    }
    private func image(_ t: WKURLSchemeTask, _ b64: String) {
        guard let s = SchemeHandler.unb64u(b64), let u = URL(string: s), u.scheme == "http" || u.scheme == "https" else {
            return respond(t, 404, "image/png", Data())
        }
        var req = URLRequest(url: SchemeHandler.poster(u, width: 360)); req.setValue("Mozilla/5.0", forHTTPHeaderField: "User-Agent")
        images.dataTask(with: req) { d, r, _ in
            let code = (r as? HTTPURLResponse)?.statusCode ?? 0
            let type = (r as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
            if let d = d, code < 400, type.hasPrefix("image/") || d.count > 64 {
                self.respond(t, 200, type.hasPrefix("image/") ? type : "image/jpeg", d, ["Cache-Control": "max-age=2592000"])
            } else { self.respond(t, 404, "image/png", Data()) }
        }.resume()
    }

    /* ── provider traffic, streamed ── */
    private func net(_ t: WKURLSchemeTask, _ b64: String) {
        guard let s = SchemeHandler.unb64u(b64), let u = URL(string: s), u.scheme == "http" || u.scheme == "https" else {
            return respond(t, 400, "text/plain", Data())
        }
        var req = URLRequest(url: SchemeHandler.relayed(u))
        // headers the engine asked for (a Stalker portal wants its MAC cookie, a box user agent and a bearer token)
        if let hb = t.request.value(forHTTPHeaderField: "X-Up-H"), let hs = SchemeHandler.unb64u(hb), let hd = hs.data(using: .utf8),
           let h = try? JSONSerialization.jsonObject(with: hd) as? [String: String] {
            for (k, v) in h { req.setValue(v, forHTTPHeaderField: k) }
            req.httpShouldHandleCookies = false
        }
        let d = session.dataTask(with: req)
        lock.lock(); byData[d.taskIdentifier] = t; dataOf[ObjectIdentifier(t)] = d; lock.unlock()
        d.resume()
    }
    private func pageTask(_ d: URLSessionTask) -> WKURLSchemeTask? { lock.lock(); defer { lock.unlock() }; return byData[d.taskIdentifier] }

    func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        let h = response as? HTTPURLResponse
        let code = h?.statusCode ?? 200
        let type = h?.value(forHTTPHeaderField: "Content-Type") ?? ""
        if let t = pageTask(dataTask) {
            DispatchQueue.main.async {
                guard self.alive(t) else { return }
                let r = HTTPURLResponse(url: t.request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": "application/octet-stream", "X-Up-Status": String(code), "X-Up-Type": type, "Cache-Control": "no-store"])!
                t.didReceive(r)
            }
        }
        completionHandler(.allow)
    }
    func urlSession(_ s: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let t = pageTask(dataTask) else { return }
        DispatchQueue.main.async { if self.alive(t) { t.didReceive(data) } }
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        lock.lock()
        let t = byData.removeValue(forKey: task.taskIdentifier)
        if let t = t { dataOf.removeValue(forKey: ObjectIdentifier(t)) }
        lock.unlock()
        guard let t = t else { return }
        DispatchQueue.main.async {
            guard self.alive(t) else { return }
            if task.response == nil {
                // never reached the provider: answer like an unreachable host so the engine moves on
                let r = HTTPURLResponse(url: t.request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": "text/plain", "X-Up-Status": "599", "X-Up-Err": String((error as NSError?)?.code ?? 0), "Cache-Control": "no-store"])!
                t.didReceive(r)
            }
            t.didFinish()
            self.finish(t)
        }
    }
}
