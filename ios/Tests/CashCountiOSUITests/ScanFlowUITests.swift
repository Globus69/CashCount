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
        // Der Knopf zaehlt die wartenden Belege mit („Senden“ oder „2 senden“).
        let senden = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] 'senden'")).firstMatch
        XCTAssertTrue(senden.waitForExistence(timeout: 10), "Die Leiste muss den Weg zum Mac zeigen.")

        // Die Leiste zeigt den Zustand der Verbindung zum Mac.
        let zustand = app.staticTexts.matching(NSPredicate(format: "label CONTAINS[c] 'Mac' OR label == 'Bereit'")).firstMatch
        XCTAssertTrue(zustand.waitForExistence(timeout: 10),
                      "Die Leiste muss den Zustand der Verbindung zeigen.")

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
