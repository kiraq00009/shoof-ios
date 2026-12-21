import UIKit

/// Cloud-simulator self-test only (launched with -shoofTest 1, against ci/mock.js):
/// walks the native screens at fixed times so the workflow's screenshots catch each one, then plays the test episode.
/// Timeline (seconds from launch) matches the screenshots in .github/workflows/ios.yml:
///   0 add the mock account → 10 home · 12 movies → 22 · 24 a film → 38 · 40 live → 48 · 50 a series → 60 · 62 player → 70, 85, 100, 112
enum SelfTest {
    static var on = false
    static func log(_ s: String) { NSLog("shoof: TEST %@", s) }

    static func start(_ h: WebVC) {
        on = true
        L.set("ar")
        let mock: [String: Any] = ["id": "ptest", "kind": "xtream", "name": "Mock", "host": "http://127.0.0.1:4901", "user": "tester", "pass": "test123", "alts": [String]()]
        Accounts.list = [mock]
        log("vault save=\(Accounts.save2())")
        Store.cur = "ptest"
        Api.sid = nil
        h.showRoot()
        log("vault read back=\(Vault.load().count)")
        let t0 = Date()
        let ui = UserDefaults.standard.string(forKey: "shoofTest") == "ui"
        Api.ensureLogin(mock) { ok, _ in
            log("engine ready + login ok=\(ok ? 1 : 0) after \(Int(Date().timeIntervalSince(t0)))s")
            if UserDefaults.standard.string(forKey: "shoofTest") == "audit" { log("audit: ready, the test walks"); return }   // AuditTour drives the screens itself
            if ui {   // the touch test (ShoofUITests): straight into a film
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { Play.send(["type": "vod", "id": "500", "x": "mp4", "title": "UI test", "startAt": 0, "autoNext": false, "kl": -1]); log("ui: play film") }
                return
            }
            run(h)
        }
    }
    static func run(_ h: WebVC) {
        let at: (Double, @escaping () -> Void) -> Void = { s, f in DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: f) }
        // the new screens, shown over the tour for one screenshot each: welcome, «whose screen?»
        at(0.5) { let w = Nav(AddAccountVC(first: true)); w.modalPresentationStyle = .fullScreen; h.present(w, animated: false); log("welcome shown") }
        at(9) { h.dismiss(animated: false) { let p = Nav(ProfilesVC()); p.modalPresentationStyle = .fullScreen; h.present(p, animated: false); log("profiles shown") } }
        at(17.5) { h.dismiss(animated: false) }
        at(15) { h.tabs?.goTab(2); log("tab movies") }
        at(40) {
            let nav = h.tabs?.selectedViewController as? UINavigationController
            (nav?.topViewController as? GridVC)?.openFirst()
            log("open first film")
        }
        at(70) { h.tabs?.goTab(1); log("tab live") }
        at(72) {
            Api.call("/api/search?q=ch&lang=ar") { st, j in
                log("search status=\(st) live=\((j["live"] as? [Any])?.count ?? -1) vod=\((j["vod"] as? [Any])?.count ?? -1)")
            }
        }
        at(95) {
            h.tabs?.goTab(3)
            at(3) {
                let nav = h.tabs?.selectedViewController as? UINavigationController
                (nav?.topViewController as? GridVC)?.openFirst()
                log("open first series")
            }
        }
        at(130) { h.tabs?.goTab(4); log("tab settings") }
        at(137) { (h.tabs?.selectedViewController as? UINavigationController)?.pushViewController(DoctorVC(), animated: false); log("doctor") }
        at(150) {
            log("playing mkv episode 9021 (2 audio eng/ara + subs ara/eng) from 22s")
            let o: [String: Any] = [
                "type": "ep", "id": "9021", "x": "mkv", "title": "Lighthouse", "sub": "S1 E2", "startAt": 22, "testSub": true, "autoNext": true, "kl": -1,
                "episodes": [["id": "9020", "x": "mp4", "t": "E1", "se": 1, "e": 1] as [String: Any], ["id": "9021", "x": "mkv", "t": "E2", "se": 1, "e": 2] as [String: Any]], "epIndex": 1,
                "testNext": ["type": "live", "id": "100", "title": "Live", "index": 0, "account": ["max": 4], "testMV": true, "testChno": 12,
                             "list": [["id": "100", "n": "Ch 100"], ["id": "101", "n": "Ch 101"], ["id": "102", "n": "Ch 102"], ["id": "103", "n": "Ch 103"]]] as [String: Any]
            ]
            Play.send(o)
        }
    }
}

extension Accounts {
    static func save2() -> Bool { Vault.save(list) }
}
