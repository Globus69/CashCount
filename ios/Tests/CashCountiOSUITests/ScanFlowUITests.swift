import XCTest

/// Der Rauchtest des Scan-Ablaufs: die Leiste erscheint, der Auslöser ist
/// erreichbar, und ein Tippen führt zum Kamera-Dialog, ohne dass die App
/// abstürzt.
///
/// Auf einem Gerät wird danach die Dokumentenkamera von VisionKit geöffnet.
/// Im Simulator gibt es keine Kamera — geprüft wird deshalb der Weg bis zum
/// Systemdialog und der Zustand der App danach.
final class ScanFlowUITests: XCTestCase {
    override func setUp() {
        continueAfterFailure = false
    }

    func testScanLeisteStartetDenAblauf() {
        let app = XCUIApplication()
        app.launch()

        let taste = app.buttons["Beleg scannen"]
        XCTAssertTrue(taste.waitForExistence(timeout: 20), "Die Scan-Leiste muss erscheinen.")
        XCTAssertTrue(app.staticTexts["Kein Beleg wartet"].exists,
                      "Die Leiste muss den Stand der wartenden Belege zeigen.")

        taste.tap()

        // Die Kamerafreigabe ist ein Systemdialog. Er erscheint beim ersten
        // Mal; ist die Freigabe schon erteilt, gibt es ihn nicht.
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        for titel in ["Allow", "Erlauben", "OK"] {
            let knopf = springboard.buttons[titel]
            if knopf.waitForExistence(timeout: 5) {
                knopf.tap()
                break
            }
        }

        // Die App muss weiterlaufen: der Ablauf endet mit einem Systemdialog
        // oder der Dokumentenkamera, nicht mit einem Absturz.
        XCTAssertEqual(app.state, .runningForeground,
                       "Die App muss nach dem Tippen weiterlaufen.")
    }
}
