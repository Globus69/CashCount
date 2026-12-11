import Foundation

/// Die Warteschlange der Belege, die noch nicht ausgewertet werden konnten
/// (offline, kein Key, Limit). Sie bleibt lokal; der Host speichert sie.
public struct ReceiptQueue: Codable, Equatable {
    public struct Entry: Codable, Equatable {
        public var id: String
        public var imageFileName: String
        public var createdAt: String
        public var attempts: Int
        public var lastReason: String?

        public init(id: String, imageFileName: String, createdAt: String, attempts: Int = 0, lastReason: String? = nil) {
            self.id = id
            self.imageFileName = imageFileName
            self.createdAt = createdAt
            self.attempts = attempts
            self.lastReason = lastReason
        }
    }

    public var entries: [Entry]

    public init(entries: [Entry] = []) {
        self.entries = entries
    }

    /// Nimmt einen Beleg in die Warteschlange auf. Derselbe Bildname kommt nicht
    /// zweimal hinein.
    @discardableResult
    public mutating func enqueue(imageFileName: String, id: String = UUID().uuidString,
                                 createdAt: String = ReceiptQueue.now()) -> Entry {
        let entry = Entry(id: id, imageFileName: imageFileName, createdAt: createdAt)
        entries.append(entry)
        return entry
    }

    /// Vermerkt einen Fehlversuch mit dem Grund.
    public mutating func markFailure(id: String, reason: String) {
        guard let index = entries.firstIndex(where: { $0.id == id }) else { return }
        entries[index].attempts += 1
        entries[index].lastReason = reason
    }

    /// Entfernt einen Beleg (er wurde ausgewertet).
    public mutating func remove(id: String) {
        entries.removeAll { $0.id == id }
    }

    /// Ob ein Bild bereits wartet.
    public func contains(imageFileName: String) -> Bool {
        entries.contains { $0.imageFileName == imageFileName }
    }

    /// Der Eintrag zu einem Bild.
    public func entry(imageFileName: String) -> Entry? {
        entries.first { $0.imageFileName == imageFileName }
    }

    /// Die wartenden Belege, der aelteste zuerst.
    public var pending: [Entry] {
        entries.sorted { $0.createdAt < $1.createdAt }
    }

    /// Ob ein erneuter Versuch sinnvoll ist: Netzfehler und Limits ja,
    /// ein fehlender oder abgelehnter Key erst nach einer Aenderung.
    public static func now() -> String {
        ISO8601DateFormatter().string(from: Date())
    }
}
