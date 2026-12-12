import Foundation

/// Der Sender: schickt die wartenden Belege, sobald der Mac da ist.
///
/// Der Beleg wird erst auf dem iPhone gelöscht, wenn der Mac ihn bestätigt
/// hat. Bis dahin bleibt er auf beiden Geräten — ein Verlust ist so nicht
/// möglich.
public final class ReceiptTransferSender {
    /// Ein Beleg, der auf die Übertragung wartet.
    public struct PendingFile: Equatable {
        public let name: String
        public let data: Data

        public init(name: String, data: Data) {
            self.name = name
            self.data = data
        }
    }

    private let client: ReceiptTransferClient
    private let loadPending: () -> [PendingFile]
    private let removePending: (String) -> Void
    /// Die Kennung des Belegs und der Dateiname, bis der Mac bestätigt hat.
    private var awaitingConfirmation: [String: String] = [:]

    /// Wird aufgerufen, wenn sich der Zustand der Verbindung aendert.
    public var onStateChange: ((ReceiptTransferState) -> Void)?
    /// Wird aufgerufen, wenn sich am Bestand etwas tut (fuer die Anzeige).
    public var onProgress: ((String) -> Void)?

    public init(client: ReceiptTransferClient,
                loadPending: @escaping () -> [PendingFile],
                removePending: @escaping (String) -> Void) {
        self.client = client
        self.loadPending = loadPending
        self.removePending = removePending
    }

    /// Startet die Suche nach dem Mac. Beim Verbinden werden die wartenden
    /// Belege automatisch gesendet.
    public func start() {
        client.onStateChange = { [weak self] state in
            guard let self else { return }
            self.onStateChange?(state)
            if state == .connected {
                self.sendAll()
            } else {
                // Die Verbindung ist weg: was unterwegs war, ist nicht
                // bestaetigt. Beim naechsten Verbinden geht es erneut raus.
                // Geloescht wird auf dem iPhone weiterhin nur nach Bestaetigung.
                self.awaitingConfirmation.removeAll()
            }
        }
        client.onMessage = { [weak self] message in
            guard let self else { return }
            guard case .acknowledged(let id) = message else { return }
            guard let name = self.awaitingConfirmation.removeValue(forKey: id) else { return }
            self.removePending(name)
            self.onProgress?("\(name) ist am Mac.")
        }
        client.start()
    }

    /// Sendet alle wartenden Belege. Wird beim Verbinden automatisch gerufen und
    /// kann von Hand wiederholt werden.
    public func sendAll() {
        guard client.state == .connected else {
            onProgress?("Es ist kein Mac verbunden.")
            return
        }
        let files = loadPending()
        guard !files.isEmpty else {
            onProgress?("Es wartet kein Beleg.")
            return
        }
        // Was schon unterwegs ist und auf die Bestaetigung wartet, geht nicht
        // noch einmal raus.
        let unterwegs = Set(awaitingConfirmation.values)
        let neu = files.filter { !unterwegs.contains($0.name) }
        guard !neu.isEmpty else {
            onProgress?("Alle Belege warten auf die Bestätigung des Mac.")
            return
        }
        for file in neu {
            let payload = ReceiptTransferPayload(name: file.name, image: file.data)
            do {
                try client.send(.receipt(payload))
                awaitingConfirmation[payload.id] = file.name
                onProgress?("\(file.name) wird gesendet …")
            } catch {
                onProgress?(error.localizedDescription)
            }
        }
    }
}
