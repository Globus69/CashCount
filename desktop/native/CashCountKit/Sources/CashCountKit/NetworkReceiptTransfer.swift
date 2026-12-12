import Foundation
import Network

/// Begrenzt, wie viele neue Verbindungen in einem Zeitfenster angenommen
/// werden. Die Uhr ist einsetzbar, damit sich das ohne Netz und ohne Warten
/// prüfen lässt.
struct ConnectionRateLimiter {
    let maxCount: Int
    let window: TimeInterval
    private let now: () -> TimeInterval
    private var stamps: [TimeInterval] = []

    init(maxCount: Int, window: TimeInterval,
         now: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        self.maxCount = maxCount
        self.window = window
        self.now = now
    }

    /// Meldet, ob eine neue Verbindung angenommen werden darf, und zählt sie.
    mutating func allow() -> Bool {
        let jetzt = now()
        stamps.removeAll { jetzt - $0 >= window }
        guard stamps.count < maxCount else { return false }
        stamps.append(jetzt)
        return true
    }
}

/// Merkt sich, welche Sitzung welchen Beleg geschickt hat, damit die
/// Quittung bei genau dieser Sitzung ankommt.
struct ReceiptAckRouter<Session: AnyObject> {
    private var sitzungen: [String: Session] = [:]

    var count: Int { sitzungen.count }

    mutating func record(id: String, session: Session) {
        sitzungen[id] = session
    }

    /// Die Sitzung zum Beleg (die Zuordnung wird verbraucht). Ohne Zuordnung
    /// gilt der Ersatz.
    mutating func route(id: String, fallback: Session?) -> Session? {
        sitzungen.removeValue(forKey: id) ?? fallback
    }

    /// Räumt alle Zuordnungen einer verlorenen Sitzung auf.
    mutating func remove(session: Session) {
        sitzungen = sitzungen.filter { $0.value !== session }
    }

    mutating func removeAll() { sitzungen.removeAll() }
}

/// Die Übertragung über das Netz-Framework: Punkt zu Punkt über WLAN, ohne
/// Server, ohne Cloud und ohne Apple-Konto.
///
/// Der Mac hört (NWListener) und meldet sich als Bonjour-Dienst an, das iPhone
/// sucht (NWBrowser) und verbindet sich (NWConnection). Multipeer Connectivity
/// ist in macOS/iOS 27 als veraltet markiert — dieser Weg ersetzt ihn, ohne
/// das Protokoll der Übertragung zu ändern.
///
/// Die Sitzung ist verschlüsselt: beide Seiten tauschen zu Beginn einen
/// vorläufigen Schlüssel aus (X25519), danach ist jeder Rahmen mit
/// ChaCha20-Poly1305 verschlüsselt. Im WLAN ist damit kein Beleg mitlesbar.
public final class NetworkReceiptTransfer: NSObject, ReceiptTransferClient {
    /// Der Bonjour-Dienst: höchstens 15 Zeichen, Kleinbuchstaben, Ziffern und
    /// Bindestriche. In der Info.plist steht er als `_cc-receipts._tcp`.
    public static let serviceType = "_cc-receipts._tcp"

    /// Die Rolle einer Seite der Übertragung.
    public enum Role {
        /// Der Mac: nimmt Belege an und meldet sich.
        case receiver
        /// Das iPhone: sucht den Mac und schickt Belege.
        case sender
    }

    /// Der Zustand — nur auf `queue` verändern; von außen thread-sicher lesbar.
    private var aktuellerZustand: ReceiptTransferState = .idle {
        didSet {
            guard aktuellerZustand != oldValue else { return }
            let aktuell = aktuellerZustand
            DispatchQueue.main.async { [weak self] in self?.onStateChange?(aktuell) }
        }
    }
    public var state: ReceiptTransferState { aufQueue { aktuellerZustand } }
    public var onStateChange: ((ReceiptTransferState) -> Void)?
    public var onMessage: ((ReceiptTransferMessage) -> Void)?

    private let role: Role
    private let peerName: String
    /// Das Kennwort der Kopplung — der sechsstellige PIN des Mac. Leer, wenn
    /// die Gegenstelle ohne PIN gefunden wird — dann zaehlt nur der
    /// Schluesselaustausch.
    private let secret: String
    private let queue = DispatchQueue(label: "de.sws.cashcount.transfer")
    /// Erkennt, ob der Code schon auf `queue` läuft (vermeidet Deadlocks).
    private let queueKey = DispatchSpecificKey<Void>()

    /// Der Port, auf dem der Mac hört. Nach dem Start bekannt.
    public var port: UInt16? { aufQueue { aktuellerPort } }
    private var aktuellerPort: UInt16?
    /// Der gewünschte Port — fest, damit die Kopplung wiederauffindbar bleibt.
    private let gewuenschterPort: UInt16?

    /// Der Mac: der Listener, über den die Belege ankommen.
    private var listener: NWListener?
    /// Das iPhone: der Browser, der den Mac findet.
    private var browser: NWBrowser?
    /// Das iPhone: die Verbindung zum Mac.
    private var connection: NWConnection?
    /// Das iPhone: der zuletzt gefundene Mac — für einen neuen Versuch.
    private var letzterEndpunkt: NWEndpoint?
    /// Das iPhone: das eigene vorläufige Schlüsselpaar.
    private var eigenesSchluesselpaar: ReceiptTransferCipher.KeyPair?
    /// Das iPhone: der abgeleitete Sitzungsschlüssel.
    private var sitzungsschluessel: ReceiptTransferCipher.SessionKey?
    /// Das iPhone: der Puffer für die Rahmen.
    private var framing = ReceiptTransferFraming()

    /// Der Mac: die angenommenen Verbindungen, jede mit eigenem Schlüssel.
    private var sitzungen: [ObjectIdentifier: Sitzung] = [:]
    /// Der Mac: die Sitzung, von der der letzte Beleg kam — Ersatz, wenn ein
    /// Beleg keiner Sitzung zugeordnet ist.
    private var letzteSitzung: Sitzung?
    /// Der Mac: Beleg-Kennung zu Sitzung, damit die Quittung zurückfindet.
    private var quittungen = ReceiptAckRouter<Sitzung>()
    /// Der Mac: höchstens 10 neue Verbindungen pro 60 s.
    private var verbindungsrate = ConnectionRateLimiter(maxCount: 10, window: 60)
    /// Der Mac: höchstens so viele Sitzungen gleichzeitig.
    private static let maxSitzungen = 3
    /// Der Mac: so lange darf ein Schlüssel-Austausch dauern.
    private static let austauschFrist: Double = 20
    /// Das iPhone: zählt hoch, wenn ein Wiederverbindungs-Timer ungültig wird.
    private var wiederverbindungsToken = 0

    /// Eine Verbindung mit ihrem Schlüssel und ihrem Puffer.
    final class Sitzung {
        let connection: NWConnection
        /// Der Sitzungsschlüssel — nil, solange der Austausch läuft.
        var key: ReceiptTransferCipher.SessionKey?
        /// Der Puffer für die Rahmen.
        var framing = ReceiptTransferFraming()

        init(connection: NWConnection) {
            self.connection = connection
        }
    }

    public init(role: Role, peerName: String, secret: String = "", port: UInt16? = nil) {
        self.role = role
        self.peerName = peerName
        self.secret = secret
        self.gewuenschterPort = port
        super.init()
        queue.setSpecific(key: queueKey, value: ())
    }

    /// Führt die Arbeit auf `queue` aus: direkt, wenn schon dort, sonst
    /// synchron (aufgerufen wird von Main, nie aus einem Handler auf `queue`).
    private func aufQueue<T>(_ arbeit: () throws -> T) rethrows -> T {
        if DispatchQueue.getSpecific(key: queueKey) != nil {
            return try arbeit()
        }
        return try queue.sync(execute: arbeit)
    }

    public func start() {
        aufQueue {
            switch role {
            case .receiver:
                hoeren()
            case .sender:
                // Das eigene Schlüsselpaar braucht es für den Schlüsselaustausch.
                eigenesSchluesselpaar = ReceiptTransferCipher.KeyPair()
                suchen()
            }
        }
    }

    /// Das iPhone: sofort neu verbinden, statt auf den Timer zu warten (z. B.
    /// wenn die App wieder in den Vordergrund kommt). Ist der letzte Mac
    /// bekannt, wird direkt zu ihm verbunden, sonst die Suche neu gestartet.
    /// Ohne Wirkung beim Mac, vor `start()` und wenn schon verbunden.
    public func reconnectNow() {
        aufQueue {
            guard role == .sender, eigenesSchluesselpaar != nil,
                  aktuellerZustand != .connected else { return }
            // Offene Wiederverbindungs-Timer werden ungültig.
            wiederverbindungsToken &+= 1
            connection?.cancel()
            connection = nil
            sitzungsschluessel = nil
            framing = ReceiptTransferFraming()
            if let endpunkt = letzterEndpunkt {
                aktuellerZustand = .searching
                verbinden(mit: endpunkt)
            } else {
                browser?.cancel()
                browser = nil
                suchen()
            }
        }
    }

    public func stop() {
        aufQueue { stoppen() }
    }

    private func stoppen() {
        wiederverbindungsToken &+= 1
        letzterEndpunkt = nil
        eigenesSchluesselpaar = nil
        quittungen.removeAll()
        listener?.cancel()
        listener = nil
        browser?.cancel()
        browser = nil
        connection?.cancel()
        connection = nil
        sitzungen.values.forEach { $0.connection.cancel() }
        sitzungen.removeAll()
        letzteSitzung = nil
        sitzungsschluessel = nil
        aktuellerZustand = .idle
    }

    public func send(_ message: ReceiptTransferMessage) throws {
        let daten = try message.encoded()
        try aufQueue { try sendenAufQueue(message, daten: daten) }
    }

    private func sendenAufQueue(_ message: ReceiptTransferMessage, daten: Data) throws {
        switch role {
        case .sender:
            guard let verbindung = connection, verbindung.state == .ready else {
                throw ReceiptTransferError.noPeer
            }
            guard let key = sitzungsschluessel else {
                throw ReceiptTransferError.sendFailed("Die Sitzung ist noch nicht aufgebaut.")
            }
            sendRaw(try key.seal(daten), auf: verbindung)
        case .receiver:
            // Die Quittung geht an die Sitzung, die den Beleg geschickt hat;
            // nur ohne Zuordnung an die zuletzt aktive.
            var ziel: Sitzung?
            if case .acknowledged(let id) = message {
                ziel = quittungen.route(id: id, fallback: letzteSitzung)
            } else {
                ziel = letzteSitzung
            }
            guard let sitzung = ziel, let key = sitzung.key else {
                throw ReceiptTransferError.noPeer
            }
            sendRaw(try key.seal(daten), in: sitzung)
        }
    }

    // MARK: - Der Mac hört

    private func hoeren() {
        do {
            // Ein fester Port macht die Kopplung bestaendig: der Mac hoert
            // immer an derselben Stelle. Ist der Port besetzt, wird ein freier
            // genommen.
            let listener: NWListener
            if let gewuenschterPort,
               let port = NWEndpoint.Port(rawValue: gewuenschterPort),
               let fester = try? NWListener(using: Self.parameter(), on: port) {
                listener = fester
            } else {
                listener = try NWListener(using: Self.parameter())
            }
            listener.service = NWListener.Service(name: peerName, type: Self.serviceType)
            listener.newConnectionHandler = { [weak self] connection in
                self?.uebernehmen(connection)
            }
            listener.stateUpdateHandler = { [weak self] zustand in
                self?.hoerzustand(zustand)
            }
            listener.start(queue: queue)
            self.listener = listener
            aktuellerZustand = .searching
        } catch {
            aktuellerZustand = .failed("Der Mac konnte sich nicht anmelden: \(error.localizedDescription)")
        }
    }

    private func hoerzustand(_ zustand: NWListener.State) {
        switch zustand {
        case .ready:
            aktuellerPort = listener?.port?.rawValue
        case .failed(let fehler):
            aktuellerZustand = .failed("Der Mac konnte sich nicht anmelden: \(fehler.localizedDescription)")
        case .cancelled:
            aktuellerZustand = .idle
        default:
            break
        }
    }

    /// Nimmt eine Verbindung vom iPhone an.
    private func uebernehmen(_ connection: NWConnection) {
        // Zu viele neue Verbindungen oder Sitzungen: sofort schließen.
        guard verbindungsrate.allow(), sitzungen.count < Self.maxSitzungen else {
            connection.cancel()
            return
        }
        let sitzung = Sitzung(connection: connection)
        sitzungen[ObjectIdentifier(connection)] = sitzung
        connection.stateUpdateHandler = { [weak self] zustand in
            self?.empfaengerzustand(zustand, sitzung: sitzung)
        }
        connection.start(queue: queue)
        receive(in: sitzung)
        // Ohne gültigen Schlüssel-Austausch binnen der Frist wird geschlossen.
        queue.asyncAfter(deadline: .now() + Self.austauschFrist) { [weak self] in
            guard let self, sitzung.key == nil,
                  self.sitzungen[ObjectIdentifier(connection)] === sitzung else { return }
            self.verbindungVerloren(sitzung)
        }
    }

    private func empfaengerzustand(_ zustand: NWConnection.State, sitzung: Sitzung) {
        switch zustand {
        case .failed, .cancelled:
            verbindungVerloren(sitzung)
        default:
            break
        }
    }

    // MARK: - Das iPhone sucht

    private func suchen() {
        let beschreibung = NWBrowser.Descriptor.bonjour(type: Self.serviceType, domain: nil)
        let browser = NWBrowser(for: beschreibung, using: Self.parameter())
        browser.browseResultsChangedHandler = { [weak self] ergebnisse, _ in
            self?.gefunden(ergebnisse)
        }
        browser.stateUpdateHandler = { [weak self] zustand in
            self?.suchzustand(zustand)
        }
        browser.start(queue: queue)
        self.browser = browser
        aktuellerZustand = .searching
    }

    private func suchzustand(_ zustand: NWBrowser.State) {
        switch zustand {
        case .failed(let fehler):
            aktuellerZustand = .failed("Das iPhone konnte den Mac nicht suchen: \(fehler.localizedDescription)")
        default:
            break
        }
    }

    /// Der Mac wurde gefunden.
    private func gefunden(_ ergebnisse: Set<NWBrowser.Result>) {
        guard connection == nil else { return }
        for ergebnis in ergebnisse {
            guard case .service = ergebnis.endpoint else { continue }
            verbinden(mit: ergebnis.endpoint)
            return
        }
    }

    private func verbinden(mit endpunkt: NWEndpoint) {
        guard connection == nil else { return }
        letzterEndpunkt = endpunkt
        let verbindung = NWConnection(to: endpunkt, using: Self.parameter())
        verbindung.stateUpdateHandler = { [weak self] zustand in
            self?.sendenzustand(zustand, verbindung: verbindung)
        }
        verbindung.start(queue: queue)
        connection = verbindung
        receive(in: verbindung)
    }

    private func sendenzustand(_ zustand: NWConnection.State, verbindung gemeldet: NWConnection) {
        // Meldungen einer schon ersetzten oder verworfenen Verbindung zählen nicht.
        guard connection === gemeldet else { return }
        switch zustand {
        case .ready:
            // Der Austausch beginnt: das iPhone schickt seinen Schlüssel.
            // „Verbunden“ gemeldet wird erst, wenn der Sitzungsschlüssel steht
            // (siehe verarbeite) — vorher kann noch nichts gesendet werden.
            if let eigenes = eigenesSchluesselpaar, let verbindung = connection {
                sendRaw(eigenes.publicKeyData, auf: verbindung)
            }
        case .failed, .cancelled:
            verbindungVerloren()
        default:
            break
        }
    }

    /// Nach einem Abbruch: der Mac wird wieder gesucht.
    private func verbindungVerloren(fehler: String? = nil, wartezeit: Double = 3) {
        connection?.cancel()
        connection = nil
        sitzungsschluessel = nil
        framing = ReceiptTransferFraming()
        aktuellerZustand = fehler.map { .failed($0) } ?? .searching
        guard letzterEndpunkt != nil else { return }
        // Genau ein Timer: jeder neue Aufruf macht den alten ungültig.
        wiederverbindungsToken &+= 1
        let token = wiederverbindungsToken
        queue.asyncAfter(deadline: .now() + wartezeit) { [weak self] in
            guard let self, token == self.wiederverbindungsToken,
                  let endpunkt = self.letzterEndpunkt else { return }
            self.verbinden(mit: endpunkt)
        }
    }

    private func verbindungVerloren(_ sitzung: Sitzung) {
        sitzung.connection.cancel()
        // Schon aufgeräumt (z. B. doppelte Meldung oder nach stop): nichts tun.
        guard sitzungen.removeValue(forKey: ObjectIdentifier(sitzung.connection)) != nil else { return }
        if letzteSitzung === sitzung { letzteSitzung = nil }
        quittungen.remove(session: sitzung)
        aktuellerZustand = sitzungen.isEmpty ? .searching : .connected
    }

    // MARK: - Lesen und Schreiben

    /// Liest weiter, bis die Verbindung endet.
    private func receive(in sitzung: Sitzung) {
        sitzung.connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] daten, _, vollstaendig, fehler in
            guard let self else { return }
            if fehler != nil {
                self.verbindungVerloren(sitzung)
                return
            }
            if let daten, !daten.isEmpty {
                self.verarbeite(daten, in: sitzung)
            }
            if vollstaendig {
                // Die Gegenseite hat geschlossen.
                self.verbindungVerloren(sitzung)
            } else {
                self.receive(in: sitzung)
            }
        }
    }

    /// Liest weiter, bis die Verbindung endet.
    private func receive(in verbindung: NWConnection) {
        verbindung.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] daten, _, vollstaendig, fehler in
            guard let self, self.connection === verbindung else { return }
            if fehler != nil {
                self.verbindungVerloren()
                return
            }
            if let daten, !daten.isEmpty {
                self.verarbeite(daten)
            }
            if vollstaendig {
                // Der Mac hat geschlossen.
                self.verbindungVerloren()
            } else if self.connection === verbindung {
                self.receive(in: verbindung)
            }
        }
    }

    /// Nimmt die Bytes des Mac entgegen (das iPhone).
    private func verarbeite(_ daten: Data) {
        for inhalt in framing.append(daten) {
            if sitzungsschluessel == nil {
                // Der Mac schickt seinen öffentlichen Schlüssel.
                guard inhalt.count == ReceiptTransferCipher.publicKeyLength,
                      let eigenes = eigenesSchluesselpaar,
                      let gemeinsam = eigenes.sharedSecret(withOtherPublicKey: inhalt) else {
                    verbindungVerloren()
                    return
                }
                sitzungsschluessel = ReceiptTransferCipher.sessionKey(sharedSecret: gemeinsam, secret: secret)
                // „Verbunden“ erst, wenn der Mac mit `.ready` bestaetigt hat:
                // erst das beweist, dass beide denselben PIN haben.
                // Bleibt die Bestaetigung aus (z. B. ein alter Mac ohne
                // `.ready`), wird nach 10 s abgebrochen statt ewig zu warten.
                let wartendeVerbindung = connection
                queue.asyncAfter(deadline: .now() + 10) { [weak self] in
                    guard let self, let wartendeVerbindung, self.connection === wartendeVerbindung,
                          self.aktuellerZustand != .connected else { return }
                    self.verbindungVerloren(fehler: "Der Mac bestätigt die Verbindung nicht. Bitte die Mac-App aktualisieren.",
                                            wartezeit: 15)
                }
                continue
            }
            guard let key = sitzungsschluessel,
                  let offen = try? key.open(inhalt),
                  let message = try? ReceiptTransferMessage.decode(offen) else {
                // Ein falscher PIN scheitert hier: beide Seiten kommen auf
                // verschiedene Schluessel. Nach einem PIN-Fehler wird seltener
                // neu versucht.
                if secret.isEmpty {
                    verbindungVerloren()
                } else {
                    verbindungVerloren(fehler: "Der PIN passt nicht zu diesem Mac.", wartezeit: 15)
                }
                return
            }
            if message == .ready {
                // Die Sitzung steht und der PIN stimmt.
                aktuellerZustand = .connected
                continue
            }
            DispatchQueue.main.async { [weak self] in self?.onMessage?(message) }
        }
    }

    /// Nimmt die Bytes des iPhone entgegen (der Mac).
    private func verarbeite(_ daten: Data, in sitzung: Sitzung) {
        for inhalt in sitzung.framing.append(daten) {
            if sitzung.key == nil {
                // Das iPhone schickt seinen öffentlichen Schlüssel.
                guard inhalt.count == ReceiptTransferCipher.publicKeyLength else {
                    verbindungVerloren(sitzung)
                    return
                }
                let eigenes = ReceiptTransferCipher.KeyPair()
                guard let gemeinsam = eigenes.sharedSecret(withOtherPublicKey: inhalt) else {
                    verbindungVerloren(sitzung)
                    return
                }
                sitzung.key = ReceiptTransferCipher.sessionKey(sharedSecret: gemeinsam, secret: secret)
                // Der Mac antwortet mit seinem eigenen Schlüssel.
                sendRaw(eigenes.publicKeyData, in: sitzung)
                // Danach folgt die versiegelte Bereit-Meldung: das iPhone merkt
                // daran, ob der PIN stimmt.
                if let key = sitzung.key, let bereit = try? key.seal(ReceiptTransferMessage.ready.encoded()) {
                    sendRaw(bereit, in: sitzung)
                }
                // Erst jetzt ist die Sitzung benutzbar.
                aktuellerZustand = .connected
                continue
            }
            guard let key = sitzung.key,
                  let offen = try? key.open(inhalt),
                  let message = try? ReceiptTransferMessage.decode(offen) else {
                verbindungVerloren(sitzung)
                return
            }
            // Ein eingehendes `.ready` gibt es nur in die andere Richtung.
            if message == .ready { continue }
            letzteSitzung = sitzung
            if case .receipt(let payload) = message {
                quittungen.record(id: payload.id, session: sitzung)
            }
            DispatchQueue.main.async { [weak self] in self?.onMessage?(message) }
        }
    }

    /// Schickt einen Rahmen an das iPhone.
    private func sendRaw(_ inhalt: Data, in sitzung: Sitzung) {
        sendRaw(inhalt, auf: sitzung.connection)
    }

    /// Schickt einen Rahmen an den Mac.
    private func sendRaw(_ inhalt: Data, auf verbindung: NWConnection) {
        verbindung.send(content: ReceiptTransferFraming.frame(inhalt),
                         contentContext: .defaultMessage,
                         isComplete: true,
                         completion: .contentProcessed { _ in })
    }

    /// Die Netz-Parameter: TCP über WLAN, auch direkt von Gerät zu Gerät.
    private static func parameter() -> NWParameters {
        let parameter = NWParameters.tcp
        parameter.includePeerToPeer = true
        parameter.allowLocalEndpointReuse = true
        return parameter
    }
}
