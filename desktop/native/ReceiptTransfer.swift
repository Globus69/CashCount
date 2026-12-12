import Foundation

/// Der Empfänger auf dem Mac: nimmt Belege vom iPhone an.
///
/// Der Mac meldet sich im lokalen Netz an (Bonjour) und nimmt ein iPhone an.
/// Die Belege werden lokal abgelegt und wie ein Bild aus der Zwischenablage
/// ausgewertet — der Weg zum Prüfbildschirm ist derselbe.
///
/// Für den zweiten Weg — ohne Suche im Netz — nennt der Mac einen Code:
/// Adresse, Port und Kennwort. Das iPhone verbindet sich damit direkt.
final class MacReceiptTransfer {
    private let client: NetworkReceiptTransfer
    private let receiver: ReceiptTransferReceiver
    /// Das Kennwort der Kopplung. Es bleibt über Starts hinweg gleich, damit
    /// ein einmal eingetragener Code gültig bleibt.
    private let secret: String

    /// Wird aufgerufen, wenn ein Beleg angenommen wurde (der Name auf dem iPhone).
    var onReceipt: ((String) -> Void)?
    /// Wird aufgerufen, wenn ein Beleg nicht angenommen werden konnte.
    var onError: ((String) -> Void)?
    /// Wird aufgerufen, wenn sich der Zustand der Verbindung ändert.
    var onStateChange: ((ReceiptTransferState) -> Void)?

    /// Der Beleg wird übergeben, sobald er angekommen ist; der Rückgabewert
    /// entscheidet, ob er bestätigt wird.
    init(onImage: @escaping (Data, String) throws -> Void) {
        let rechner = Host.current().localizedName ?? "Mac"
        secret = MacReceiptTransfer.gespeichertesKennwort()
        client = NetworkReceiptTransfer(role: .receiver,
                                        peerName: "CashCount auf \(rechner)",
                                        secret: secret,
                                        port: ReceiptTransferPairing.port)
        receiver = ReceiptTransferReceiver(client: client, store: onImage)
    }

    /// Der Code für das iPhone: Adresse, Port und Kennwort.
    var code: String? {
        guard let host = LocalAddress.ipv4() else { return nil }
        let port = client.port ?? ReceiptTransferPairing.port
        return ReceiptTransferPairing.Target(host: host, port: port, secret: secret).code
    }

    /// Die Angaben für die Oberfläche.
    var pairingInfo: [String: Any] {
        let host = LocalAddress.ipv4() ?? ""
        let port = client.port ?? ReceiptTransferPairing.port
        return ["code": code ?? "", "host": host, "port": Int(port)]
    }

    func start() {
        receiver.onReceipt = { [weak self] name in self?.onReceipt?(name) }
        receiver.onError = { [weak self] message in self?.onError?(message) }
        receiver.onStateChange = { [weak self] state in self?.onStateChange?(state) }
        receiver.start()
    }

    /// Das Kennwort — einmal erzeugt und dann gemerkt.
    private static func gespeichertesKennwort() -> String {
        let schluessel = "cashcount.transfer.kennwort"
        if let vorhanden = UserDefaults.standard.string(forKey: schluessel), !vorhanden.isEmpty {
            return vorhanden
        }
        let neu = ReceiptTransferPairing.makeSecret()
        UserDefaults.standard.set(neu, forKey: schluessel)
        return neu
    }
}

/// Die Adresse des Mac im Netz — damit das iPhone ihn ohne Suche erreicht.
enum LocalAddress {
    /// Die IPv4-Adresse der aktiven Schnittstelle (kein Loopback, keine
    /// automatisch vergebene Adresse).
    static func ipv4() -> String? {
        var kopf: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&kopf) == 0, let erster = kopf else { return nil }
        defer { freeifaddrs(kopf) }
        var lauf: UnsafeMutablePointer<ifaddrs>? = erster
        while let aktuell = lauf {
            defer { lauf = aktuell.pointee.ifa_next }
            guard let zeiger = aktuell.pointee.ifa_addr else { continue }
            guard zeiger.pointee.sa_family == UInt8(AF_INET) else { continue }
            let merker = Int32(aktuell.pointee.ifa_flags)
            guard merker & IFF_UP == IFF_UP, merker & IFF_LOOPBACK == 0 else { continue }
            var puffer = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            let laenge = socklen_t(zeiger.pointee.sa_len)
            guard getnameinfo(zeiger, laenge, &puffer, socklen_t(puffer.count), nil, 0, NI_NUMERICHOST) == 0 else { continue }
            let text = String(cString: puffer)
            // 169.254.x.x ist eine automatisch vergebene Adresse — damit ist
            // der Mac nicht zu erreichen.
            guard !text.hasPrefix("169.254.") else { continue }
            return text
        }
        return nil
    }
}
