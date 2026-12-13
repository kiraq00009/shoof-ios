import XCTest

/// The player must always give its buttons back: after they hide, one tap on the picture shows them, and ✕ returns to the lists.
/// Taps land on the side of the picture: the middle holds the play/pause button.
final class PlayerTouchTests: XCTestCase {
    private func openPlayer() -> XCUIApplication {
        let app = XCUIApplication()
        app.launchArguments = ["-shoofTest", "ui"]
        app.launch()
        XCTAssertTrue(app.buttons["player.close"].waitForExistence(timeout: 150), "the player did not open")
        return app
    }
    /// the buttons hide by themselves once the film plays
    private func waitHidden(_ b: XCUIElement, _ s: Int = 25) -> Bool {
        for _ in 0..<s { if !b.exists || !b.isHittable { return true }; sleep(1) }
        return false
    }
    func testPlayerButtonsComeBack() throws {
        let app = openPlayer()
        let close = app.buttons["player.close"]
        XCTAssertTrue(waitHidden(close), "the buttons never hid (the film did not play?)")
        let side = app.coordinate(withNormalizedOffset: CGVector(dx: 0.12, dy: 0.62))
        side.tap(); sleep(2)
        XCTAssertTrue(close.isHittable, "one tap on the picture did not bring the buttons back")
        side.tap(); sleep(2)
        XCTAssertFalse(close.isHittable, "a second tap did not hide them")
        side.tap(); sleep(2)
        XCTAssertTrue(close.isHittable, "a third tap did not bring them back")
        close.tap()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10), "✕ did not return to the lists")
    }
    func testSwipeDownCloses() throws {
        let app = openPlayer()
        _ = waitHidden(app.buttons["player.close"])
        let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.3)), to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.15, dy: 0.85))
        from.press(forDuration: 0.1, thenDragTo: to)
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10), "a swipe down did not close the player")
    }
}
