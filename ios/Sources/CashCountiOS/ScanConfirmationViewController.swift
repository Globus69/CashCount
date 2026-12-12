import UIKit

/// Die Bestätigung nach der Aufnahme: der Nutzer sieht, was aufgenommen wurde,
/// und entscheidet — übernehmen, erneut scannen oder verwerfen. Vorher prüft
/// `ScanQualityAnalyzer` im Hintergrund die Lesbarkeit: Übernehmen gibt es nur
/// bei gutem Ergebnis, sonst ist "Neu aufnehmen" der Hauptknopf und das Senden
/// nur über "Trotzdem senden". Erst nach der Bestätigung wird das Bild
/// aufbereitet und abgelegt.
final class ScanConfirmationViewController: UIViewController, UIAdaptivePresentationControllerDelegate {
    var onAccept: (() -> Void)?
    var onRetake: (() -> Void)?
    /// Der Nutzer hat verworfen (Knopf oder Wegwischen des Blatts). Wird
    /// höchstens einmal gerufen.
    var onDiscard: (() -> Void)?
    private var verworfenGemeldet = false

    private func meldeVerwerfen() {
        guard !verworfenGemeldet else { return }
        verworfenGemeldet = true
        onDiscard?()
    }

    /// Das Blatt wurde weggewischt.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        meldeVerwerfen()
    }

    private let images: [UIImage]

    init(images: [UIImage]) {
        self.images = images
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Der Bildschirm wird nicht aus einem Storyboard geladen.")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        title = "Beleg übernehmen?"

        let header = UILabel()
        header.text = images.count == 1 ? "1 Seite aufgenommen" : "\(images.count) Seiten aufgenommen"
        header.font = .preferredFont(forTextStyle: .subheadline)
        header.textColor = .secondaryLabel
        header.textAlignment = .center

        let scroll = UIScrollView()
        scroll.translatesAutoresizingMaskIntoConstraints = false
        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        for image in images {
            let preview = UIImageView(image: image)
            preview.contentMode = .scaleAspectFit
            preview.backgroundColor = .secondarySystemBackground
            preview.layer.cornerRadius = 10
            preview.clipsToBounds = true
            preview.heightAnchor.constraint(equalToConstant: 240).isActive = true
            stack.addArrangedSubview(preview)
        }
        scroll.addSubview(stack)

        // Prüfzustand: Spinner und Text, bis die Lesbarkeitsprüfung fertig ist.
        spinner.startAnimating()
        statusTitle.font = .preferredFont(forTextStyle: .headline)
        statusTitle.adjustsFontForContentSizeCategory = true
        statusTitle.numberOfLines = 0
        statusTitle.textAlignment = .center
        statusDetail.font = .preferredFont(forTextStyle: .subheadline)
        statusDetail.adjustsFontForContentSizeCategory = true
        statusDetail.textColor = .secondaryLabel
        statusDetail.numberOfLines = 0
        statusDetail.textAlignment = .center
        let statusStack = UIStackView(arrangedSubviews: [spinner, statusTitle, statusDetail])
        statusStack.axis = .vertical
        statusStack.alignment = .center
        statusStack.spacing = 4
        statusStack.translatesAutoresizingMaskIntoConstraints = false
        statusStack.isAccessibilityElement = false

        primary.addAction(UIAction { [weak self] _ in self?.primaryTapped() }, for: .touchUpInside)
        secondary.addAction(UIAction { [weak self] _ in self?.acceptAnyway() }, for: .touchUpInside)
        discard.addAction(UIAction { [weak self] _ in
            self?.dismiss(animated: true) { self?.meldeVerwerfen() }
        }, for: .touchUpInside)
        for button in [primary, secondary, discard] {
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 52).isActive = true
        }
        var discardConfig = UIButton.Configuration.plain()
        discardConfig.title = "Verwerfen"
        discard.configuration = discardConfig
        discard.accessibilityLabel = "Aufnahme verwerfen"
        var secondaryConfig = UIButton.Configuration.plain()
        secondaryConfig.title = "Trotzdem senden"
        secondaryConfig.baseForegroundColor = .secondaryLabel
        secondary.configuration = secondaryConfig
        secondary.accessibilityLabel = "Trotzdem senden, obwohl die Aufnahme schlecht lesbar ist"
        secondary.isHidden = true

        let buttons = UIStackView(arrangedSubviews: [primary, secondary, discard])
        buttons.axis = .vertical
        buttons.spacing = 6
        buttons.translatesAutoresizingMaskIntoConstraints = false
        showChecking()

        view.addSubview(header)
        view.addSubview(scroll)
        view.addSubview(statusStack)
        view.addSubview(buttons)
        NSLayoutConstraint.activate([
            header.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 12),
            header.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            header.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            scroll.topAnchor.constraint(equalTo: header.bottomAnchor, constant: 12),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor),
            statusStack.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 8),
            statusStack.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            statusStack.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            buttons.topAnchor.constraint(equalTo: statusStack.bottomAnchor, constant: 8),
            buttons.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            buttons.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            buttons.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
        startAnalysis()
    }

    // MARK: - Lesbarkeitsprüfung

    private let spinner = UIActivityIndicatorView(style: .medium)
    private let statusTitle = UILabel()
    private let statusDetail = UILabel()
    private let primary = UIButton(configuration: .filled())
    private let secondary = UIButton(type: .system)
    private let discard = UIButton(type: .system)
    /// nil, solange geprüft wird. Solange es nil ist, ist nichts freigegeben.
    private var readable: Bool?

    private func startAnalysis() {
        let cgImages = images.compactMap { $0.cgImage }
        // Ein Bild ohne CGImage lässt sich nicht prüfen - das gilt als nicht lesbar.
        guard cgImages.count == images.count else {
            showResult(ScanQuality.Report(pages: [ScanQuality.Assessment(issues: [.textNotRecognized], noPricesRecognized: false)]))
            return
        }
        ScanQualityAnalyzer.analyze(images: cgImages) { [weak self] report in
            self?.showResult(report)
        }
    }

    private func setPrimary(title: String, enabled: Bool, label: String? = nil) {
        var config = primary.configuration ?? .filled()
        config.title = title
        config.cornerStyle = .large
        primary.configuration = config
        primary.isEnabled = enabled
        primary.accessibilityLabel = label ?? title
    }

    private func showChecking() {
        readable = nil
        spinner.isHidden = false
        statusTitle.text = "Prüfe Lesbarkeit …"
        statusDetail.text = nil
        secondary.isHidden = true
        setPrimary(title: "Prüfe Lesbarkeit …", enabled: false)
        UIAccessibility.post(notification: .announcement, argument: "Prüfe Lesbarkeit")
    }

    private func showResult(_ report: ScanQuality.Report) {
        spinner.stopAnimating()
        spinner.isHidden = true
        readable = report.isReadable
        statusTitle.text = report.headline
        statusTitle.textColor = report.isReadable ? .systemGreen : .systemRed
        statusDetail.text = report.detail
        if report.isReadable {
            secondary.isHidden = true
            setPrimary(title: "Übernehmen", enabled: true, label: "Übernehmen, der Beleg ist gut lesbar")
        } else {
            secondary.isHidden = false
            setPrimary(title: "Neu aufnehmen", enabled: true, label: "Neu aufnehmen, der Beleg ist nicht gut lesbar")
        }
        UIAccessibility.post(notification: .announcement, argument: report.headline + ". " + report.detail)
    }

    private func primaryTapped() {
        guard let readable else { return }
        dismiss(animated: true) { [weak self] in
            if readable { self?.onAccept?() } else { self?.onRetake?() }
        }
    }

    /// Bewusster Weg: schlecht lesbar, aber der Nutzer will es trotzdem.
    private func acceptAnyway() {
        guard readable == false else { return }
        dismiss(animated: true) { [weak self] in self?.onAccept?() }
    }
}
