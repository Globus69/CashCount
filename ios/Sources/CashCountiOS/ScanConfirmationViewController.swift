import UIKit

/// Die Bestätigung nach der Aufnahme: der Nutzer sieht, was aufgenommen wurde,
/// und entscheidet — übernehmen, erneut scannen oder verwerfen. Erst danach
/// wird das Bild aufbereitet und abgelegt.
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

        let verwerfen = UIButton(type: .system)
        verwerfen.setTitle("Verwerfen", for: .normal)
        verwerfen.addAction(UIAction { [weak self] _ in self?.dismiss(animated: true) { self?.meldeVerwerfen() } }, for: .touchUpInside)

        let erneut = UIButton(type: .system)
        erneut.setTitle("Erneut", for: .normal)
        erneut.addAction(UIAction { [weak self] _ in
            self?.dismiss(animated: true) { self?.onRetake?() }
        }, for: .touchUpInside)

        var configuration = UIButton.Configuration.filled()
        configuration.title = "Übernehmen"
        configuration.cornerStyle = .medium
        let uebernehmen = UIButton(configuration: configuration)
        uebernehmen.addAction(UIAction { [weak self] _ in
            self?.dismiss(animated: true) { self?.onAccept?() }
        }, for: .touchUpInside)

        let buttons = UIStackView(arrangedSubviews: [verwerfen, erneut, uebernehmen])
        buttons.axis = .horizontal
        buttons.distribution = .fillEqually
        buttons.spacing = 8
        buttons.translatesAutoresizingMaskIntoConstraints = false

        view.addSubview(header)
        view.addSubview(scroll)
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
            buttons.topAnchor.constraint(equalTo: scroll.bottomAnchor, constant: 12),
            buttons.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
            buttons.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
            buttons.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -12),
        ])
    }
}
