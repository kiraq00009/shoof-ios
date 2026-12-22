import XCTest

/// A look at every screen, on any device the cloud build picks (a small iPhone, a big one, an iPad), upright and turned.
/// It never fails a step: it walks on, writes a picture of each screen and one line per step, and the people read the pictures.
/// The pictures go to the folder in the SHOTS setting (TEST_RUNNER_SHOTS in the workflow); the account is the fake provider (ci/mock.js).
final class AuditTour: XCTestCase {
    private var app: XCUIApplication!
    private var dir = ""
    private var n = 0
    private var notes: [String] = []

    private func note(_ s: String) { notes.append(s); NSLog("AUDIT %@", s) }
    private func shot(_ name: String) {
        n += 1
        let png = XCUIScreen.main.screenshot().pngRepresentation
        let file = String(format: "%02d-%@.png", n, name)
        if !dir.isEmpty { try? png.write(to: URL(fileURLWithPath: dir).appendingPathComponent(file)) }
        let a = XCTAttachment(data: png, uniformTypeIdentifier: "public.png"); a.name = file; a.lifetime = .keepAlways; add(a)
        note("shot \(file)")
    }
    private func turn(_ o: UIDeviceOrientation) { XCUIDevice.shared.orientation = o; sleep(2) }
    private func tab(_ i: Int) -> Bool {
        var b = app.buttons["tabbar.\(i)"].firstMatch
        if !b.waitForExistence(timeout: 5) { b = app.tabBars.buttons.element(boundBy: i) }
        guard b.waitForExistence(timeout: 5) else { note("tab \(i) missing"); return false }
        b.tap(); sleep(3); return true
    }
    /// the player's buttons come and go with a tap: tapped until its close button shows, then closed
    private func tabsBack() -> Bool { app.buttons["tabbar.0"].firstMatch.exists || app.tabBars.firstMatch.exists || app.navigationBars.firstMatch.exists }
    private func closePlayer(_ what: String) {
        let close = app.buttons["player.close"].firstMatch
        for _ in 0..<4 {
            if close.waitForExistence(timeout: 2) {
                close.tap()
                for i in 0..<8 { if !close.exists && tabsBack() { note("\(what): closed after \(i)s"); return }; sleep(1) }
                note("\(what): STILL OPEN 8s after the close tap"); continue
            }
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap(); sleep(1)
        }
        note("\(what): close not reachable")
    }
    private func back() {
        let b = app.navigationBars.buttons.element(boundBy: 0)
        if b.exists && b.isHittable { b.tap() } else { note("no back button") }
        sleep(2)
    }
    /// the screen, then the same screen turned sideways and back
    private func both(_ name: String) {
        shot(name)
        turn(.landscapeLeft); shot(name + "-wide")
        turn(.portrait)
    }
    private func firstCell(_ q: XCUIElementQuery) -> XCUIElement? {
        let c = q.cells.firstMatch
        return c.waitForExistence(timeout: 15) && c.isHittable ? c : nil
    }

    func testTour() throws {
        continueAfterFailure = true
        dir = ProcessInfo.processInfo.environment["SHOTS"] ?? ""
        if !dir.isEmpty { try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true) }
        XCUIDevice.shared.orientation = .portrait
        app = XCUIApplication()
        app.launchArguments = ["-shoofTest", "audit"]
        app.launch()
        let t0 = Date()
        guard app.buttons["tabbar.0"].firstMatch.waitForExistence(timeout: 120) || app.tabBars.firstMatch.exists else { shot("no-tabs"); finish(); return }
        note("tabs after \(Int(Date().timeIntervalSince(t0)))s")
        sleep(8)

        // home
        both("home")
        app.swipeUp(); sleep(2); shot("home-down"); app.swipeDown(); sleep(1)

        // movies: the rows, one film, its player
        if tab(2) {
            sleep(4); both("movies")
            if let c = firstCell(app.collectionViews) {
                c.tap(); sleep(5); both("film")
                app.swipeUp(); sleep(2); shot("film-down"); app.swipeDown(); sleep(1)
                let play = app.buttons["dx.play"].firstMatch
                if play.waitForExistence(timeout: 5) && play.isHittable {
                    play.tap(); sleep(12); shot("film-player")
                    turn(.landscapeLeft); sleep(3); shot("film-player-wide")
                    app.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.62)).tap(); sleep(1); shot("film-player-buttons")
                    closePlayer("film")
                    sleep(4); shot("after-film-player"); turn(.portrait); shot("after-film-player-upright")
                } else { note("film: no play button") }
                back()
            } else { note("movies: no cell") }
        }

        // series: one show, its episodes
        if tab(3) {
            sleep(4); both("series")
            if let c = firstCell(app.collectionViews) {
                c.tap(); sleep(6); both("show")
                app.swipeUp(); sleep(2); shot("show-episodes"); app.swipeUp(); sleep(2); shot("show-episodes-2")
                back()
            } else { note("series: no cell") }
        }

        // live: categories, one category, a channel in the small picture, then big and back
        if tab(1) {
            sleep(5); both("live")
            let cats = app.tables.matching(identifier: "live.cats").cells
            if cats.firstMatch.waitForExistence(timeout: 15), cats.count > 1 {
                cats.element(boundBy: 1).tap(); sleep(4); both("live-channels")
                let ch = app.tables.matching(NSPredicate(format: "identifier != 'live.cats'")).cells.element(boundBy: 1)
                if ch.waitForExistence(timeout: 8) && ch.isHittable {
                    ch.tap(); sleep(10); both("live-preview")
                    let full = app.buttons["live.preview.full"]
                    if !(full.exists && full.isHittable) { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.22)).tap(); sleep(1); shot("live-preview-tapped") }
                    if full.exists && full.isHittable {
                        full.tap(); sleep(10); shot("live-player")
                        turn(.landscapeLeft); sleep(3); shot("live-player-wide")
                        app.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.62)).tap(); sleep(1)
                        closePlayer("live")
                        sleep(4); shot("after-live-player")      // the phone still sideways: the list must not stay half-drawn
                        turn(.portrait); sleep(2); shot("after-live-player-upright")
                    } else { note("live: no big-picture button") }
                } else { note("live: no channel row") }
            } else { note("live: no category") }
        }

        // search
        let s = app.navigationBars.buttons.matching(NSPredicate(format: "identifier == 'magnifyingglass' OR label CONTAINS[c] 'search' OR label CONTAINS 'بحث'")).firstMatch
        if s.exists && s.isHittable {
            s.tap(); sleep(2); shot("search")
            app.typeText("Sport"); sleep(5); shot("search-results")
            back()
        } else { note("search button not found") }

        // settings, top to bottom
        if tab(4) {
            sleep(2); both("settings")
            for i in 1...4 { app.swipeUp(); sleep(1); shot("settings-\(i)") }
        }
        finish()
    }
    private func finish() {
        if !dir.isEmpty { try? notes.joined(separator: "\n").write(toFile: dir + "/steps.txt", atomically: true, encoding: .utf8) }
    }
}
