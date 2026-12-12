import UIKit

/// Der Einstieg der nativen iOS-Huelle (Paket R8a).
///
/// Die Huelle macht erst einmal wenig: Sie startet den lokalen Server, laedt
/// die Web-Oberflaeche und haelt die Bruecke bereit. Kamera (R8b) und
/// Uebertragung (R8c) kommen als weitere Pakete dazu.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        true
    }

    func application(_ application: UIApplication,
                     configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        UISceneConfiguration(name: "Standard", sessionRole: connectingSceneSession.role)
    }
}
