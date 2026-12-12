import XCTest

/// The player must always give its buttons back: after they hide, one tap on the picture shows them, and ✕ returns to the lists.
final class PlayerTouchTests: XCTestCase {
    func testPlayerButtonsComeBack() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-shoofTest", "ui"]
        app.launch()
        let close = app.buttons["player.close"]
        XCTAssertTrue(close.waitForExistence(timeout: 60), "the player did not open")
        sleep(10)                                                        // the buttons hide by themselves while it plays
        let mid = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45))
        if close.isHittable { mid.tap(); sleep(1) }                     // make sure we start from hidden
        XCTAssertFalse(close.isHittable, "the buttons did not hide")
        mid.tap(); sleep(2)
        XCTAssertTrue(close.isHittable, "one tap on the picture did not bring the buttons back")
        close.tap()
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10), "✕ did not return to the lists")
    }
    func testSwipeDownCloses() throws {
        let app = XCUIApplication()
        app.launchArguments = ["-shoofTest", "ui"]
        app.launch()
        XCTAssertTrue(app.buttons["player.close"].waitForExistence(timeout: 60))
        sleep(8)
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.9)))
        XCTAssertTrue(app.tabBars.firstMatch.waitForExistence(timeout: 10), "a swipe down did not close the player")
    }
}
