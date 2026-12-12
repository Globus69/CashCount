import Foundation
import Network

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

    public private(set) var state: ReceiptTransferState = .idle {
        didSet {
            guard state != oldValue else { return }
            let aktuell = state
            DispatchQueue.main.async { [weak self] in self?.onStateChange?(aktuell) }
        }
    }
    public var onStateChange: ((ReceiptTransferState) -> Void)?
    public var onMessage: ((ReceiptTransferMessage) -> Void)?

    private let role: Role
    private let peerName: String
    /// Das Kennwort der Kopplung — der sechsstellige PIN des Mac. Leer, wenn
    /// die Gegenstelle ohne PIN gefunden wird — dann zaehlt nur der
    /// Schluesselaustausch.
    private let secret: String
    private let queue = DispatchQueue(label: "de.sws.cashcount.transfer")

    /// Der Port, auf dem der Mac hört. Nach dem Start bekannt.
    public private(set) var port: UInt16?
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
    /// Der Mac: die Sitzung, von der der letzte Beleg kam — sie bekommt die
    /// Bestätigung.
    private var letzteSitzung: Sitzung?

    /// Eine Verbindung mit ihrem Schlüssel und ihrem Puffer.
    private final class Sitzung {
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
    }


    public func start() {
        switch role {
        case .receiver:
            hoeren()
        case .sender:
            // Das eigene Schlüsselpaar braucht es für den Schlüsselaustausch.
            eigenesSchluesselpaar = ReceiptTransferCipher.KeyPair()
            suchen()
        }
    }

    public func stop() {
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
        state = .idle
    }

    public func send(_ message: ReceiptTransferMessage) throws {
        let daten = try message.encoded()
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
            // Der Mac antwortet der Sitzung, von der der letzte Beleg kam.
            guard let sitzung = letzteSitzung, let key = sitzung.key else {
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
            state = .searching
        } catch {
            state = .failed("Der Mac konnte sich nicht anmelden: \(error.localizedDescription)")
        }
    }

    private func hoerzustand(_ zustand: NWListener.State) {
        switch zustand {
        case .ready:
            port = listener?.port?.rawValue
        case .failed(let fehler):
            state = .failed("Der Mac konnte sich nicht anmelden: \(fehler.localizedDescription)")
        case .cancelled:
            state = .idle
        default:
            break
        }
    }

    /// Nimmt eine Verbindung vom iPhone an.
    private func uebernehmen(_ connection: NWConnection) {
        let sitzung = Sitzung(connection: connection)
        sitzungen[ObjectIdentifier(connection)] = sitzung
        connection.stateUpdateHandler = { [weak self] zustand in
            self?.empfaengerzustand(zustand, sitzung: sitzung)
        }
        connection.start(queue: queue)
        receive(in: sitzung)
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
        state = .searching
    }

    private func suchzustand(_ zustand: NWBrowser.State) {
        switch zustand {
        case .failed(let fehler):
            state = .failed("Das iPhone konnte den Mac nicht suchen: \(fehler.localizedDescription)")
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
            self?.sendenzustand(zustand)
        }
        verbindung.start(queue: queue)
        connection = verbindung
        receive(in: verbindung)
    }

    private func sendenzustand(_ zustand: NWConnection.State) {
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
        state = fehler.map { .failed($0) } ?? .searching
        guard letzterEndpunkt != nil else { return }
        queue.asyncAfter(deadline: .now() + wartezeit) { [weak self] in
            guard let self, let endpunkt = self.letzterEndpunkt else { return }
            self.verbinden(mit: endpunkt)
        }
    }

    private func verbindungVerloren(_ sitzung: Sitzung) {
        sitzungen.removeValue(forKey: ObjectIdentifier(sitzung.connection))
        if letzteSitzung === sitzung { letzteSitzung = nil }
        sitzung.connection.cancel()
        state = sitzungen.isEmpty ? .searching : .connected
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
            guard let self else { return }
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
            } else {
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
                          self.state != .connected else { return }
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
                state = .connected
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
                state = .connected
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
