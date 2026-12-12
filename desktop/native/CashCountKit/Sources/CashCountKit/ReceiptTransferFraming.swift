import Foundation

/// Die Rahmen der Übertragung: vier Byte Länge (groß endian) und der Inhalt.
///
/// Das Netz-Framework überträgt einen Byte-Strom — die Rahmen machen daraus
/// wieder einzelne Nachrichten. Der Puffer nimmt auch halbe Rahmen auf, die
/// über die Netzgrenze kommen.
struct ReceiptTransferFraming {
    /// Die Höchstgröße eines Rahmens. Der Beleg ist auf 1600 Pixel klein und
    /// damit weit unter dieser Grenze.
    static let maximumFrame = 8 * 1024 * 1024

    /// Der Puffer für die ankommenden Bytes.
    private(set) var buffer = Data()

    /// Nimmt die angekommenen Bytes entgegen und liefert die fertigen Rahmen.
    mutating func append(_ data: Data) -> [Data] {
        buffer.append(data)
        var rahmen: [Data] = []
        while buffer.count >= 4 {
            let laenge = Int(buffer[buffer.startIndex]) << 24
                | Int(buffer[buffer.startIndex + 1]) << 16
                | Int(buffer[buffer.startIndex + 2]) << 8
                | Int(buffer[buffer.startIndex + 3])
            guard laenge > 0, laenge <= ReceiptTransferFraming.maximumFrame else {
                // Der Strom ist kaputt — daraus wird nichts mehr.
                buffer.removeAll()
                return rahmen
            }
            guard buffer.count >= 4 + laenge else { break }
            let inhalt = Data(buffer[(buffer.startIndex + 4)..<(buffer.startIndex + 4 + laenge)])
            rahmen.append(inhalt)
            buffer.removeSubrange(buffer.startIndex..<(buffer.startIndex + 4 + laenge))
        }
        return rahmen
    }

    /// Packt einen Rahmen für den Versand.
    static func frame(_ payload: Data) -> Data {
        var laenge = UInt32(payload.count).bigEndian
        let kopf = Data(bytes: &laenge, count: 4)
        return kopf + payload
    }
}
