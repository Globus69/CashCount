import UIKit

/// Die native Leiste über der Web-Oberfläche: der Auslöser für den Scan und
/// der Stand der Belege, die auf die Übertragung warten.
///
/// Die Leiste sitzt auf dem sicheren Bereich des Bildschirms (oberhalb der
/// Home-Anzeige). Der Streifen darunter trägt dieselbe Hintergrundfarbe und
/// fällt deshalb nicht auf.
final class ScanBarView: UIView {
    /// Wird ausgelöst, wenn der Nutzer den Scan startet.
    var onScan: (() -> Void)?

    /// Die Höhe der Leiste.
    static let height: CGFloat = 56

    private let content = UIView()
    private let button = UIButton(type: .system)
    private let status = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        setUp()
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("Die Leiste wird nicht aus einem Storyboard geladen.")
    }

    private func setUp() {
        backgroundColor = .systemBackground
        layer.borderWidth = 1 / UIScreen.main.scale
        layer.borderColor = UIColor.separator.cgColor

        var configuration = UIButton.Configuration.filled()
        configuration.title = "Beleg scannen"
        configuration.image = UIImage(systemName: "doc.viewfinder")
        configuration.imagePadding = 6
        configuration.cornerStyle = .medium
        button.configuration = configuration
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addAction(UIAction { [weak self] _ in self?.onScan?() }, for: .touchUpInside)

        status.font = .preferredFont(forTextStyle: .footnote)
        status.textColor = .secondaryLabel
        status.textAlignment = .right
        status.numberOfLines = 2
        status.translatesAutoresizingMaskIntoConstraints = false

        content.translatesAutoresizingMaskIntoConstraints = false
        addSubview(content)
        content.addSubview(button)
        content.addSubview(status)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: topAnchor),
            content.leadingAnchor.constraint(equalTo: leadingAnchor),
            content.trailingAnchor.constraint(equalTo: trailingAnchor),
            content.bottomAnchor.constraint(equalTo: bottomAnchor),
            button.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            button.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: button.trailingAnchor, constant: 12),
            status.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            status.centerYAnchor.constraint(equalTo: content.centerYAnchor),
        ])
        update(pending: 0)
    }

    /// Der Stand: wie viele Belege warten auf die Übertragung.
    func update(pending: Int) {
        switch pending {
        case 0:
            status.text = "Kein Beleg wartet"
        case 1:
            status.text = "1 Beleg wartet"
        default:
            status.text = "\(pending) Belege warten"
        }
    }
}
