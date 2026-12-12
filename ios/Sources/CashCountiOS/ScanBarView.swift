import CashCountKit
import UIKit

/// Die native Leiste über der Web-Oberfläche: der Auslöser für den Scan, der
/// Stand der Belege und der Weg zum Mac.
///
/// Die Leiste sitzt auf dem sicheren Bereich des Bildschirms (oberhalb der
/// Home-Anzeige). Der Streifen darunter trägt dieselbe Hintergrundfarbe und
/// fällt deshalb nicht auf.
final class ScanBarView: UIView {
    /// Wird ausgelöst, wenn der Nutzer den Scan startet.
    var onScan: (() -> Void)?
    /// Wird ausgelöst, wenn der Nutzer die wartenden Belege senden will.
    var onSend: (() -> Void)?
    /// Wird ausgelöst, wenn der Nutzer das Menü öffnen will (PIN eintragen,
    /// Live-Version öffnen).
    var onConnect: (() -> Void)?

    /// Die Höhe der Leiste.
    static let height: CGFloat = 56

    private let content = UIView()
    private let button = UIButton(type: .system)
    private let status = UILabel()
    private let linkButton = UIButton(type: .system)
    private let sendButton = UIButton(type: .system)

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
        // Eigene Kennungen: in der App gibt es zwei gleichnamige Knöpfe
        // ("Beleg scannen" in der PWA und in der Leiste). Die Kennung macht
        // sie fuer die Oberflächentests eindeutig.
        button.accessibilityIdentifier = "scanBar.scan"
        button.translatesAutoresizingMaskIntoConstraints = false
        button.addAction(UIAction { [weak self] _ in self?.onScan?() }, for: .touchUpInside)

        // Der Weg zum Mac ohne Suche: der PIN kommt vom Mac. Der Knopf öffnet
        // das Menü mit dem PIN und der Live-Version.
        linkButton.setImage(UIImage(systemName: "link"), for: .normal)
        linkButton.tintColor = .tintColor
        linkButton.accessibilityLabel = "Verbindung und Live-Version"
        linkButton.accessibilityIdentifier = "scanBar.menu"
        linkButton.translatesAutoresizingMaskIntoConstraints = false
        linkButton.addAction(UIAction { [weak self] _ in self?.onConnect?() }, for: .touchUpInside)

        sendButton.titleLabel?.font = .preferredFont(forTextStyle: .subheadline)
        sendButton.setTitleColor(.tintColor, for: .normal)
        sendButton.setTitleColor(.tertiaryLabel, for: .disabled)
        sendButton.translatesAutoresizingMaskIntoConstraints = false
        sendButton.addAction(UIAction { [weak self] _ in self?.onSend?() }, for: .touchUpInside)

        sendButton.titleLabel?.adjustsFontSizeToFitWidth = true
        sendButton.titleLabel?.minimumScaleFactor = 0.8
        sendButton.titleLabel?.lineBreakMode = .byClipping

        status.font = .preferredFont(forTextStyle: .footnote)
        status.textColor = .secondaryLabel
        status.textAlignment = .center
        status.numberOfLines = 1
        status.lineBreakMode = .byTruncatingTail
        status.adjustsFontSizeToFitWidth = true
        status.minimumScaleFactor = 0.8
        status.accessibilityIdentifier = "scanBar.status"
        status.translatesAutoresizingMaskIntoConstraints = false

        // Die Leiste ist schmal. Der Sendeknopf darf nie beschneiden werden,
        // die Statuszeile weicht ihm: sie schrumpft und kuerzt ihren Text.
        sendButton.accessibilityIdentifier = "scanBar.send"
        sendButton.setContentHuggingPriority(.required, for: .horizontal)
        sendButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        linkButton.setContentHuggingPriority(.required, for: .horizontal)
        linkButton.setContentCompressionResistancePriority(.required, for: .horizontal)
        button.setContentHuggingPriority(.defaultHigh, for: .horizontal)
        button.setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
        status.setContentHuggingPriority(.defaultLow, for: .horizontal)
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        content.translatesAutoresizingMaskIntoConstraints = false
        addSubview(content)
        content.addSubview(button)
        content.addSubview(status)
        content.addSubview(linkButton)
        content.addSubview(sendButton)
        NSLayoutConstraint.activate([
            content.topAnchor.constraint(equalTo: topAnchor),
            content.leadingAnchor.constraint(equalTo: leadingAnchor),
            content.trailingAnchor.constraint(equalTo: trailingAnchor),
            content.bottomAnchor.constraint(equalTo: bottomAnchor),
            button.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 16),
            button.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            status.leadingAnchor.constraint(equalTo: button.trailingAnchor, constant: 8),
            status.trailingAnchor.constraint(equalTo: linkButton.leadingAnchor, constant: -6),
            status.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            linkButton.trailingAnchor.constraint(equalTo: sendButton.leadingAnchor, constant: -8),
            linkButton.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            linkButton.widthAnchor.constraint(equalToConstant: 28),
            sendButton.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -16),
            sendButton.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            sendButton.widthAnchor.constraint(greaterThanOrEqualToConstant: 72),
        ])
        update(pending: 0, state: .idle)
    }

    /// Der Stand: wie viele Belege warten und ob der Mac da ist.
    func update(pending: Int, state: ReceiptTransferState) {
        switch pending {
        case 0:
            sendButton.setTitle("Senden", for: .normal)
        case 1:
            sendButton.setTitle("1 senden", for: .normal)
        default:
            sendButton.setTitle("\(pending) senden", for: .normal)
        }
        sendButton.isEnabled = pending > 0 && state == .connected
        status.text = state.label
    }

    /// Eine Meldung zum Vorgang (etwa „wird gesendet …“).
    func show(message: String) {
        status.text = message
    }
}
