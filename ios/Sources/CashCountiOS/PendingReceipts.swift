import Foundation

/// Die aufbereiteten Belege, die auf die Übertragung warten (R8c).
///
/// Der Ordner hängt **nicht** an der Bundle-ID: eine Änderung der Kennung darf
/// die Daten nicht verwaisen lassen (`docs/account/NAMESPACE.md`, N5). Er liegt
/// im Application-Support-Ordner der App und damit weder im Dokumenten-Ordner
/// (in „Dateien“ sichtbar) noch im Backup des Geräts.
struct PendingReceipts {
    let directory: URL

    init(directory: URL? = nil) {
        if let directory {
            self.directory = directory
        } else {
            let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            self.directory = base.appendingPathComponent("CashCount", isDirectory: true)
                .appendingPathComponent("receipts", isDirectory: true)
        }
    }

    /// Legt ein aufbereitetes Bild ab und gibt den Dateinamen zurück.
    ///
    /// Der Name folgt der Konvention des Mac: `beleg-<Kürzel>.jpg`. Bei
    /// mehreren Seiten einer Aufnahme kommen `-2`, `-3` … dazu.
    @discardableResult
    func store(_ data: Data, name: String) throws -> String {
        guard !name.isEmpty, !name.contains("/"), !name.contains(".."), name.hasSuffix(".jpg") else {
            throw ReceiptStoreError.invalidName
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let url = directory.appendingPathComponent(name)
        try data.write(to: url, options: [.atomic])
        try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        return name
    }

    /// Die Namen der abgelegten Belege, alphabetisch.
    func names() -> [String] {
        let contents = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        return contents.filter { $0.hasSuffix(".jpg") }.sorted()
    }

    var count: Int { names().count }

    /// Der Name einer neuen Aufnahme: `beleg-<Kürzel>.jpg`.
    static func suggestedName(group: String = String(UUID().uuidString.prefix(8)), page: Int = 1) -> String {
        page <= 1 ? "beleg-\(group).jpg" : "beleg-\(group)-\(page).jpg"
    }
}

enum ReceiptStoreError: LocalizedError {
    case invalidName

    var errorDescription: String? {
        switch self {
        case .invalidName: return "Ungültiger Bildname"
        }
    }
}
