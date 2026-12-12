import AVFoundation
import CashCountKit
import UIKit
import VisionKit

/// Der Scan-Ablauf auf dem iPhone: Kamerafreigabe, die Dokumentenkamera von
/// VisionKit, die Qualitätsbeurteilung, die Bestätigung und die Aufbereitung
/// (JPEG, 1600 px) für die Übertragung (R8c).
///
/// Die eigentliche Übertragung gehört zu R8c. Bis dahin liegt der aufbereitete
/// Beleg lokal in der App und wird gezählt.
final class ReceiptScanner: NSObject, VNDocumentCameraViewControllerDelegate {
    enum ScannerError: LocalizedError {
        case cameraDenied
        case unsupported
        case failed(String)

        var errorDescription: String? {
            switch self {
            case .cameraDenied:
                return "Für das Scannen wird die Kamerafreigabe gebraucht."
            case .unsupported:
                return "Dieses Gerät unterstützt die Dokumentenkamera nicht."
            case .failed(let message):
                return message
            }
        }
    }

    /// Wird nach jeder Änderung aufgerufen — für die Statusanzeige.
    var onChange: ((Int) -> Void)?
    /// Wird am Ende eines Laufs aufgerufen: true, wenn ein Beleg aufgenommen
    /// wurde, false bei Abbruch und bei einem Fehler. Die Oberfläche wartet
    /// damit auf das Ende, statt auf die nächste Änderung.
    var onFinish: ((Bool) -> Void)?

    private let pending = PendingReceipts()
    private weak var presenter: UIViewController?

    func pendingCount() -> Int { pending.count }

    /// Startet den Ablauf: Freigabe, dann Kamera.
    func start(from presenter: UIViewController) {
        self.presenter = presenter
        requestCameraAccess { [weak self] granted in
            guard let self else { return }
            guard granted else {
                self.onFinish?(false)
                self.presentDenied()
                return
            }
            self.presentCamera()
        }
    }

    // MARK: - Freigabe

    private func requestCameraAccess(_ completion: @escaping (Bool) -> Void) {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            completion(true)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { granted in
                // Die Rueckmeldung kommt auf einem beliebigen Thread. Alles, was
                // die Oberflaeche anfasst, muss in den Hauptthread - sonst
                // bricht UIKit die App ab.
                DispatchQueue.main.async { completion(granted) }
            }
        default:
            completion(false)
        }
    }

    private func presentDenied() {
        guard let presenter else { return }
        let alert = UIAlertController(title: "Keine Kamerafreigabe",
                                      message: ScannerError.cameraDenied.localizedDescription,
                                      preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Abbrechen", style: .cancel))
        if let url = URL(string: UIApplication.openSettingsURLString) {
            alert.addAction(UIAlertAction(title: "Einstellungen öffnen", style: .default) { _ in
                UIApplication.shared.open(url)
            })
        }
        presenter.present(alert, animated: true)
    }

    // MARK: - VisionKit

    private func presentCamera() {
        guard let presenter else { return }
        guard VNDocumentCameraViewController.isSupported else {
            presentFailure(ScannerError.unsupported, retry: false)
            return
        }
        let controller = VNDocumentCameraViewController()
        controller.delegate = self
        presenter.present(controller, animated: true)
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController,
                                      didFinishWith scan: VNDocumentCameraScan) {
        let host = presenter
        controller.dismiss(animated: true) { [weak self] in
            guard let self, let host else { return }
            self.presentConfirmation(scan: scan, from: host)
        }
    }

    func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) {
        controller.dismiss(animated: true) { [weak self] in
            self?.onFinish?(false)
        }
    }

    func documentCameraViewController(_ controller: VNDocumentCameraViewController,
                                      didFailWithError error: Error) {
        controller.dismiss(animated: true) { [weak self] in
            self?.presentFailure(.failed("Die Kamera konnte nicht gestartet werden: " + error.localizedDescription),
                                 retry: true)
        }
    }

    // MARK: - Bestaetigung und Aufbereitung

    private func presentConfirmation(scan: VNDocumentCameraScan, from presenter: UIViewController) {
        var images: [UIImage] = []
        for index in 0..<scan.pageCount {
            images.append(scan.imageOfPage(at: index))
        }
        guard !images.isEmpty else {
            presentFailure(.failed("Die Aufnahme enthält keine Seite."), retry: true)
            return
        }
        let confirmation = ScanConfirmationViewController(images: images)
        confirmation.onAccept = { [weak self, weak presenter] in
            guard let self, let presenter else { return }
            self.prepare(images: images, from: presenter)
        }
        confirmation.onRetake = { [weak self, weak presenter] in
            guard let self, let presenter else { return }
            self.start(from: presenter)
        }
        // Verwerfen und Wegwischen beantworten den Scan-Aufruf der Oberfläche.
        confirmation.onDiscard = { [weak self] in self?.onFinish?(false) }
        let sheet = UINavigationController(rootViewController: confirmation)
        sheet.presentationController?.delegate = confirmation
        sheet.modalPresentationStyle = .pageSheet
        if let sheet = sheet.sheetPresentationController {
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        presenter.present(sheet, animated: true)
    }

    private func prepare(images: [UIImage], from presenter: UIViewController) {
        let group = String(UUID().uuidString.prefix(8))
        do {
            for (index, image) in images.enumerated() {
                guard let cgImage = image.cgImage else { continue }
                if case .unusable(let reason) = ScanQuality.evaluate(image: cgImage) {
                    presenter.dismiss(animated: true) { [weak self] in
                        self?.presentFailure(.failed(reason), retry: true)
                    }
                    return
                }
                guard let data = image.jpegData(compressionQuality: 1) else {
                    throw ScannerError.failed("Die Aufnahme liess sich nicht als Bild lesen.")
                }
                let name = PendingReceipts.suggestedName(group: group, page: index + 1)
                let prepared = try ReceiptImageProcessor().prepare(data: data, fileName: name)
                try pending.store(prepared.data, name: prepared.fileName)
            }
            onChange?(pending.count)
            onFinish?(true)
        } catch {
            presenter.dismiss(animated: true) { [weak self] in
                self?.onFinish?(false)
                self?.presentFailure(.failed(error.localizedDescription), retry: true)
            }
        }
    }

    private func presentFailure(_ error: ScannerError, retry: Bool) {
        guard let presenter else { return }
        onFinish?(false)
        let alert = UIAlertController(title: "Scan fehlgeschlagen",
                                      message: error.localizedDescription,
                                      preferredStyle: .alert)
        if retry {
            alert.addAction(UIAlertAction(title: "Erneut scannen", style: .default) { [weak self] _ in
                self?.presentCamera()
            })
        }
        alert.addAction(UIAlertAction(title: "Schließen", style: .cancel))
        presenter.present(alert, animated: true)
    }
}
