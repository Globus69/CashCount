import Foundation
import MultipeerConnectivity

/// Die Übertragung über Multipeer Connectivity: Punkt zu Punkt über WLAN und
/// Bluetooth, ohne Server, ohne Cloud und ohne Apple-Konto.
///
/// Der Mac meldet sich an (Advertiser) und nimmt ein iPhone an; das iPhone sucht
/// den Mac (Browser) und lädt die Einladung an. Beide Seiten brauchen dafür
/// `NSLocalNetworkUsageDescription` und `NSBonjourServices` — Multipeer nutzt
/// intern Bonjour.
public final class MultipeerReceiptTransfer: NSObject, ReceiptTransferClient {
    /// Der Bonjour-Dienst: höchstens 15 Zeichen, Kleinbuchstaben, Ziffern und
    /// Bindestriche. In der Info.plist steht er als `_cc-receipts._tcp`.
    public static let serviceType = "cc-receipts"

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
    private let peerID: MCPeerID
    private let session: MCSession
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?

    public init(role: Role, peerName: String) {
        self.role = role
        peerID = MCPeerID(displayName: peerName)
        session = MCSession(peer: peerID,
                            securityIdentity: nil,
                            encryptionPreference: .required)
        super.init()
        session.delegate = self
    }

    public func start() {
        switch role {
        case .receiver:
            let advertiser = MCNearbyServiceAdvertiser(peer: peerID,
                                                      discoveryInfo: ["role": "receiver"],
                                                      serviceType: Self.serviceType)
            advertiser.delegate = self
            advertiser.startAdvertisingPeer()
            self.advertiser = advertiser
            state = .searching
        case .sender:
            let browser = MCNearbyServiceBrowser(peer: peerID, serviceType: Self.serviceType)
            browser.delegate = self
            browser.startBrowsingForPeers()
            self.browser = browser
            state = .searching
        }
    }

    public func stop() {
        advertiser?.stopAdvertisingPeer()
        advertiser = nil
        browser?.stopBrowsingForPeers()
        browser = nil
        session.disconnect()
        state = .idle
    }

    public func send(_ message: ReceiptTransferMessage) throws {
        let peers = session.connectedPeers
        guard !peers.isEmpty else { throw ReceiptTransferError.noPeer }
        do {
            try session.send(try message.encoded(), toPeers: peers, with: .reliable)
        } catch {
            throw ReceiptTransferError.sendFailed("Die Übertragung ist fehlgeschlagen: \(error.localizedDescription)")
        }
    }
}

extension MultipeerReceiptTransfer: MCSessionDelegate {
    public func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        switch state {
        case .connected:
            self.state = .connected
        case .notConnected:
            if self.state == .connected { self.state = .searching }
        case .connecting:
            break
        @unknown default:
            break
        }
    }

    public func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        guard let message = try? ReceiptTransferMessage.decode(data) else { return }
        DispatchQueue.main.async { [weak self] in self?.onMessage?(message) }
    }

    public func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String, fromPeer peerID: MCPeerID) {
    }

    public func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String,
                        fromPeer peerID: MCPeerID, with progress: Progress) {
    }

    public func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String,
                        fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {
    }
}

extension MultipeerReceiptTransfer: MCNearbyServiceAdvertiserDelegate {
    public func advertiser(_ advertiser: MCNearbyServiceAdvertiser,
                            didReceiveInvitationFromPeer peerID: MCPeerID,
                            withContext context: Data?,
                            invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        // Die Einladung wird immer angenommen. Eine fruehere Verbindung kann
        // noch in der Sitzung stehen, obwohl das Geraet laengst weg ist - dann
        // wuerde das iPhone keinladen und der Beleg kaeme nicht an. Jeder Beleg
        // wird einzeln bestaetigt, mehrere Geraete sind deshalb unproblematisch.
        invitationHandler(true, session)
    }

    public func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        state = .failed("Der Mac konnte sich nicht anmelden: \(error.localizedDescription)")
    }
}

extension MultipeerReceiptTransfer: MCNearbyServiceBrowserDelegate {
    public func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID,
                        withDiscoveryInfo info: [String: String]?) {
        // Nur die Seite, die Belege annimmt, wird eingeladen.
        guard info?["role"] == "receiver" else { return }
        invite(peerID, browser: browser)
    }

    public func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        // Die Einladung wurde nicht angenommen oder die Verbindung ist
        // abgebrochen: nach ein paar Sekunden erneut einladen.
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self, weak browser] in
            guard let self, let browser, self.session.connectedPeers.isEmpty else { return }
            browser.invitePeer(peerID, to: self.session, withContext: nil, timeout: 60)
        }
    }

    /// Lädt den Mac ein. Die Frist ist grosszügig: der Mac muss erst antworten.
    private func invite(_ peerID: MCPeerID, browser: MCNearbyServiceBrowser) {
        guard session.connectedPeers.isEmpty else { return }
        browser.invitePeer(peerID, to: session, withContext: nil, timeout: 60)
    }

    public func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        state = .failed("Das iPhone konnte den Mac nicht suchen: \(error.localizedDescription)")
    }
}
