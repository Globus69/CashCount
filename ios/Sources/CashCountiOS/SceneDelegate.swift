import UIKit

/// Die Szene der iOS-Huelle: sie setzt die Web-Oberflaeche als Wurzel ein.
final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
               options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = WebHostViewController()
        window.makeKeyAndVisible()
        self.window = window
    }
}
