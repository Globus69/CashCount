import Foundation
import Darwin
import CryptoKit

enum NativeJSON {
    static let maximumBytes = 32 * 1024 * 1024
    private static let safeInteger = 9_007_199_254_740_991 as Int64
    private static let rootArrays = ["goals", "refunds"]
    private static let groups: [String: [String]] = [
        "ledger": ["accounts", "categories", "transactions", "transfers", "recurring"],
        "budget": ["months", "templates", "carryovers"],
        "plans": ["events", "links"],
        "envelopes": ["buckets", "allocations"]
    ]

    static func parse(_ bytes: Data) throws -> [String: Any] {
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("JSON-Datei zu groß") }
        let value = try JSONSerialization.jsonObject(with: bytes, options: [.fragmentsAllowed])
        guard let root = value as? [String: Any] else { throw NativeError.invalid("JSON-Wurzel muss ein Objekt sein") }
        try validate(root)
        return root
    }

    static func encode(_ root: [String: Any]) throws -> Data {
        try validate(root)
        let bytes = try JSONSerialization.data(withJSONObject: root, options: [.sortedKeys])
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("JSON-Datei zu groß") }
        return bytes
    }

    static func validate(_ root: [String: Any]) throws {
        guard let version = root["budgetDesktopVersion"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID(), version.intValue == 1,
              version.doubleValue == 1 else {
            throw NativeError.invalid("Unbekannte Desktop-Datenversion")
        }
        for key in rootArrays {
            guard root[key] is [Any] else { throw NativeError.invalid("Fehlender Bereich: \(key)") }
        }
        for (group, arrays) in groups {
            guard let object = root[group] as? [String: Any] else { throw NativeError.invalid("Fehlender Bereich: \(group)") }
            for key in arrays where !(object[key] is [Any]) {
                throw NativeError.invalid("Fehlende Liste: \(group).\(key)")
            }
            if group == "ledger" && !(object["settings"] is [String: Any]) {
                throw NativeError.invalid("Fehlende Ledger-Einstellungen")
            }
            if group == "envelopes" && object["settings"] == nil {
                throw NativeError.invalid("Fehlende Umschlag-Einstellungen")
            }
        }
        try walk(root, depth: 0, path: "")
        if let rawAnnotations = root["annotations"] {
            let ledger = root["ledger"] as? [String: Any]
            let transactions = ledger?["transactions"] as? [Any] ?? []
            let ids = Set(transactions.compactMap { ($0 as? [String: Any])?["id"] as? String })
            try validateAnnotations(rawAnnotations, transactionIds: ids)
        }
        if let rawRules = root["importRules"] {
            try validateImportRules(rawRules)
        }
        if let rawReceipts = root["receipts"] {
            try validateReceipts(rawReceipts)
        }
        if let rawCatalog = root["catalog"] {
            try validateCatalog(rawCatalog)
        }
        try validateMatrix(root, full: true)
    }

    /// Zuordnungsregeln des Imports (`importRules[]`), gleichwertig zur JS-Regel
    /// (`core/model.mjs`, `core/sync.mjs`). Optionaler Bestandteil: fehlt er, bleibt
    /// der Bestand gueltig. Kategorie, Konto und Vertrag werden bewusst NICHT auf
    /// Existenz geprueft - eine geloeschte Kategorie macht die Regel wirkungslos,
    /// aber nicht ungueltig.
    static func validateImportRules(_ rawRules: Any) throws {
        func bad(_ detail: String) -> NativeError { .invalid("Ungueltige Importregel (importRules): \(detail)") }
        func trimmed(_ value: Any?, max: Int, _ field: String) throws -> String {
            guard let text = value as? String, !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}"),
                  text.utf16.count <= max else { throw bad(field) }
            return text
        }
        func optional(_ row: [String: Any], _ key: String, _ check: (Any) throws -> Void) throws {
            guard let value = row[key], !(value is NSNull) else { return }
            try check(value)
        }
        let allowed: Set<String> = ["id", "pattern", "target", "categoryId", "accountId", "counterAccountId", "recurringId", "createdFrom"]
        guard let rows = rawRules as? [Any] else { throw bad("kein Array") }
        var seenIds = Set<String>()
        for raw in rows {
            guard let row = raw as? [String: Any] else { throw bad("Eintrag ist kein Objekt") }
            guard Set(row.keys).isSubset(of: allowed) else { throw bad("unbekanntes Feld") }
            let ruleId = try trimmed(row["id"], max: Int.max, "id")
            guard seenIds.insert(ruleId).inserted else { throw bad("doppelte id") }
            _ = try trimmed(row["pattern"], max: 200, "pattern")
            try optional(row, "categoryId") { _ = try trimmed($0, max: Int.max, "categoryId") }
            try optional(row, "counterAccountId") { _ = try trimmed($0, max: Int.max, "counterAccountId") }
            try optional(row, "accountId") { _ = try trimmed($0, max: Int.max, "accountId") }
            try optional(row, "recurringId") { _ = try trimmed($0, max: Int.max, "recurringId") }
            try optional(row, "target") { guard let value = $0 as? String, ["transfer", "expense", "income", "ignore"].contains(value) else { throw bad("target") } }
            try optional(row, "createdFrom") { _ = try trimmed($0, max: 64, "createdFrom") }
        }
    }

    /// Belege (`receipts[]`), gleichwertig zur JS-Regel (`core/model.mjs`,
    /// `normalizeDesktopData`). Optionaler Bestandteil: fehlt er, bleibt der Root
    /// gueltig. Kategorie und Buchung einer Position sind Provenienz und werden
    /// bewusst NICHT auf Existenz geprueft - eine geloeschte Kategorie macht den
    /// Beleg wirkungslos, aber nicht ungueltig (Muster importRules).
    static func validateReceipts(_ rawReceipts: Any) throws {
        func bad(_ detail: String) -> NativeError { .invalid("Ungueltiger Beleg (receipts): \(detail)") }
        func trimmed(_ value: Any?, max: Int, _ field: String) throws -> String {
            guard let text = value as? String, !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}"),
                  text.utf16.count <= max else { throw bad(field) }
            return text
        }
        func optional(_ row: [String: Any], _ key: String, _ check: (Any) throws -> Void) throws {
            guard let value = row[key], !(value is NSNull) else { return }
            try check(value)
        }
        func centsValue(_ value: Any?, positive: Bool, _ field: String) throws {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
                  floor(n.doubleValue) == n.doubleValue, n.doubleValue >= (positive ? 1 : 0),
                  n.doubleValue <= 9_007_199_254_740_991 else { throw bad(field) }
        }
        func dayValue(_ value: Any?, _ field: String) throws {
            guard let text = value as? String,
                  text.range(of: "^[0-9]{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])$", options: .regularExpression) != nil else {
                throw bad(field)
            }
            let parts = text.split(separator: "-").compactMap { Int($0) }
            guard parts.count == 3 else { throw bad(field) }
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = TimeZone(secondsFromGMT: 0)!
            guard let date = cal.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
                  cal.component(.year, from: date) == parts[0],
                  cal.component(.month, from: date) == parts[1],
                  cal.component(.day, from: date) == parts[2] else { throw bad(field) }
        }
        guard let rows = rawReceipts as? [Any] else { throw bad("kein Array") }
        let allowed: Set<String> = ["id", "date", "store", "currency", "totalCents", "source", "direction",
                                    "photoFileName", "fingerprint", "bookedAt", "accountId", "positions",
                                    "time", "address", "paymentMethod", "receiptNumber",
                                    "vatCents", "discountCents", "depositCents", "merchantId", "storeTypeId"]
        let positionAllowed: Set<String> = ["id", "product", "originalName", "language", "qty",
                                            "unitPriceCents", "amountCents", "categoryId", "categoryIds",
                                            "confidence", "transactionId", "unit", "vatRatePercent", "discountCents", "isDeposit", "coicop"]
        var seenIds = Set<String>()
        for raw in rows {
            guard let receipt = raw as? [String: Any] else { throw bad("Eintrag ist kein Objekt") }
            guard Set(receipt.keys).isSubset(of: allowed) else { throw bad("unbekanntes Feld") }
            let receiptId = try trimmed(receipt["id"], max: Int.max, "id")
            guard seenIds.insert(receiptId).inserted else { throw bad("doppelte id") }
            try dayValue(receipt["date"], "date")
            _ = try trimmed(receipt["store"], max: 120, "store")
            try optional(receipt, "currency") { value in
                guard let text = value as? String,
                      text.range(of: "^[A-Z]{3,5}$", options: .regularExpression) != nil else { throw bad("currency") }
            }
            try centsValue(receipt["totalCents"], positive: false, "totalCents")
            guard let source = receipt["source"] as? String, ["camera", "file", "manual"].contains(source) else {
                throw bad("source")
            }
            try optional(receipt, "direction") { value in
                guard let text = value as? String, ["expense", "income"].contains(text) else { throw bad("direction") }
            }
            try optional(receipt, "photoFileName") { _ = try trimmed($0, max: 200, "photoFileName") }
            try optional(receipt, "fingerprint") { _ = try trimmed($0, max: 64, "fingerprint") }
            try optional(receipt, "bookedAt") { value in
                guard let text = value as? String, !text.isEmpty else { throw bad("bookedAt") }
            }
            try optional(receipt, "accountId") { _ = try trimmed($0, max: Int.max, "accountId") }
            try optional(receipt, "time") { value in
                guard let text = value as? String,
                      text.range(of: "^([01][0-9]|2[0-3]):[0-5][0-9]$", options: .regularExpression) != nil else { throw bad("time") }
            }
            try optional(receipt, "address") { _ = try trimmed($0, max: 200, "address") }
            try optional(receipt, "paymentMethod") { value in
                guard let text = value as? String, ["cash", "card", "other"].contains(text) else { throw bad("paymentMethod") }
            }
            try optional(receipt, "receiptNumber") { _ = try trimmed($0, max: 60, "receiptNumber") }
            try optional(receipt, "vatCents") { try centsValue($0, positive: false, "vatCents") }
            try optional(receipt, "discountCents") { try centsValue($0, positive: false, "discountCents") }
            try optional(receipt, "depositCents") { try centsValue($0, positive: false, "depositCents") }
            try optional(receipt, "merchantId") { _ = try trimmed($0, max: Int.max, "merchantId") }
            try optional(receipt, "storeTypeId") { _ = try trimmed($0, max: Int.max, "storeTypeId") }
            guard let positions = receipt["positions"] as? [Any] else { throw bad("positions") }
            guard !positions.isEmpty, positions.count <= 200 else { throw bad("positions") }
            var seenPositionIds = Set<String>()
            for rawPosition in positions {
                guard let position = rawPosition as? [String: Any] else { throw bad("Position ist kein Objekt") }
                guard Set(position.keys).isSubset(of: positionAllowed) else { throw bad("Position: unbekanntes Feld") }
                let positionId = try trimmed(position["id"], max: Int.max, "Position: id")
                guard seenPositionIds.insert(positionId).inserted else { throw bad("Position: doppelte id") }
                _ = try trimmed(position["product"], max: 120, "Position: product")
                try centsValue(position["amountCents"], positive: true, "Position: amountCents")
                try optional(position, "originalName") { _ = try trimmed($0, max: 200, "Position: originalName") }
                try optional(position, "language") { value in
                    guard let text = value as? String,
                          text.range(of: "^[a-z]{2,5}$", options: .regularExpression) != nil else { throw bad("Position: language") }
                }
                try optional(position, "qty") { value in
                    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
                        throw bad("Position: qty")
                    }
                    let d = number.doubleValue
                    guard d.isFinite, d > 0, d <= 10000, abs(d * 1000 - (d * 1000).rounded()) < 0.000001 else {
                        throw bad("Position: qty")
                    }
                }
                try optional(position, "unitPriceCents") { try centsValue($0, positive: false, "Position: unitPriceCents") }
                try optional(position, "categoryId") { _ = try trimmed($0, max: Int.max, "Position: categoryId") }
                try optional(position, "categoryIds") { value in
                    guard let flags = value as? [Any] else { throw bad("Position: categoryIds") }
                    guard flags.count <= 12 else { throw bad("Position: categoryIds") }
                    var seen = Set<String>()
                    for rawFlag in flags {
                        let flag = try trimmed(rawFlag, max: Int.max, "Position: categoryIds")
                        guard seen.insert(flag).inserted else { throw bad("Position: categoryIds doppelt") }
                    }
                }
                try optional(position, "confidence") { value in
                    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
                        throw bad("Position: confidence")
                    }
                    let d = number.doubleValue
                    guard d.isFinite, d >= 0, d <= 1 else { throw bad("Position: confidence") }
                }
                try optional(position, "transactionId") { _ = try trimmed($0, max: Int.max, "Position: transactionId") }
                try optional(position, "unit") { value in
                    guard let text = value as? String, ["piece", "kg", "g", "l", "ml"].contains(text) else { throw bad("Position: unit") }
                }
                try optional(position, "vatRatePercent") { value in
                    guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else {
                        throw bad("Position: vatRatePercent")
                    }
                    let d = number.doubleValue
                    guard d.isFinite, d >= 0, d <= 100, abs(d * 100 - (d * 100).rounded()) < 0.000001 else {
                        throw bad("Position: vatRatePercent")
                    }
                }
                try optional(position, "discountCents") { try centsValue($0, positive: false, "Position: discountCents") }
                try optional(position, "isDeposit") { value in
                    // Nur true wird gespeichert; false oder Zahlen sind ungueltig.
                    guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID(), number.boolValue else {
                        throw bad("Position: isDeposit")
                    }
                }
                try optional(position, "coicop") { value in
                    guard let text = value as? String, Set((1...13).map { String(format: "%02d", $0) }).contains(text) else {
                        throw bad("Position: coicop")
                    }
                }
            }
        }
    }

    /// Katalog (`catalog`): Haendler, eigene Geschaeftsarten, Vorgabe-Kategorien und Produkte,
    /// gleichwertig zur JS-Regel (`core/model.mjs`, `core/sync.mjs`). Optionaler Bestandteil.
    /// categoryId/storeTypeId/merchantId sind Provenienz und werden NICHT auf Existenz geprueft.
    static func validateCatalog(_ rawCatalog: Any) throws {
        func bad(_ detail: String) -> NativeError { .invalid("Ungueltiger Katalog (catalog): \(detail)") }
        func trimmed(_ value: Any?, max: Int, _ field: String) throws -> String {
            guard let text = value as? String, !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}"),
                  text.utf16.count <= max else { throw bad(field) }
            return text
        }
        func optional(_ row: [String: Any], _ key: String, _ check: (Any) throws -> Void) throws {
            guard let value = row[key], !(value is NSNull) else { return }
            try check(value)
        }
        func list(_ root: [String: Any], _ key: String) throws -> [[String: Any]] {
            guard let value = root[key] else { return [] }
            guard let rows = value as? [Any] else { throw bad("\(key) kein Array") }
            return try rows.map { raw in
                guard let row = raw as? [String: Any] else { throw bad("\(key): Eintrag ist kein Objekt") }
                return row
            }
        }
        func aliasStrings(_ row: [String: Any]) throws {
            guard let value = row["aliases"] else { return }
            guard let aliases = value as? [Any], aliases.count <= 50 else { throw bad("aliases") }
            var seen = Set<String>()
            for raw in aliases {
                let alias = try trimmed(raw, max: 120, "alias")
                guard seen.insert(alias).inserted else { throw bad("doppelter alias") }
            }
        }
        guard let root = rawCatalog as? [String: Any] else { throw bad("kein Objekt") }
        guard Set(root.keys).isSubset(of: ["storeTypes", "storeTypeDefaults", "merchants", "products"]) else { throw bad("unbekanntes Feld") }
        var typeIds = Set<String>(), typeNames = Set<String>()
        for row in try list(root, "storeTypes") {
            guard Set(row.keys).isSubset(of: ["id", "name"]) else { throw bad("storeTypes: unbekanntes Feld") }
            guard typeIds.insert(try trimmed(row["id"], max: Int.max, "storeTypes.id")).inserted else { throw bad("storeTypes: doppelte id") }
            let name = try trimmed(row["name"], max: 60, "storeTypes.name")
            guard typeNames.insert(name.lowercased()).inserted else { throw bad("storeTypes: doppelter Name") }
        }
        var defaultTypes = Set<String>()
        for row in try list(root, "storeTypeDefaults") {
            guard Set(row.keys).isSubset(of: ["storeTypeId", "categoryId"]) else { throw bad("storeTypeDefaults: unbekanntes Feld") }
            guard defaultTypes.insert(try trimmed(row["storeTypeId"], max: Int.max, "storeTypeDefaults.storeTypeId")).inserted else {
                throw bad("storeTypeDefaults: doppelte storeTypeId")
            }
            _ = try trimmed(row["categoryId"], max: Int.max, "storeTypeDefaults.categoryId")
        }
        let merchants = try list(root, "merchants")
        guard merchants.count <= 2000 else { throw bad("zu viele Haendler") }
        var merchantIds = Set<String>()
        for row in merchants {
            guard Set(row.keys).isSubset(of: ["id", "name", "storeTypeId", "aliases", "placeIds"]) else { throw bad("merchants: unbekanntes Feld") }
            guard merchantIds.insert(try trimmed(row["id"], max: Int.max, "merchants.id")).inserted else { throw bad("merchants: doppelte id") }
            _ = try trimmed(row["name"], max: 120, "merchants.name")
            try optional(row, "storeTypeId") { _ = try trimmed($0, max: Int.max, "merchants.storeTypeId") }
            try aliasStrings(row)
            if let value = row["placeIds"] {
                guard let places = value as? [Any], places.count <= 50 else { throw bad("merchants.placeIds") }
                for raw in places { _ = try trimmed(raw, max: Int.max, "merchants.placeIds") }
            }
        }
        let products = try list(root, "products")
        guard products.count <= 20000 else { throw bad("zu viele Produkte") }
        var productIds = Set<String>()
        for row in products {
            guard Set(row.keys).isSubset(of: ["id", "name", "categoryId", "aliases"]) else { throw bad("products: unbekanntes Feld") }
            guard productIds.insert(try trimmed(row["id"], max: Int.max, "products.id")).inserted else { throw bad("products: doppelte id") }
            _ = try trimmed(row["name"], max: 120, "products.name")
            try optional(row, "categoryId") { _ = try trimmed($0, max: Int.max, "products.categoryId") }
            if let value = row["aliases"] {
                guard let aliases = value as? [Any], aliases.count <= 50 else { throw bad("products.aliases") }
                for raw in aliases {
                    guard let alias = raw as? [String: Any], Set(alias.keys).isSubset(of: ["merchantId", "originalName"]) else {
                        throw bad("products.aliases: ungueltiger Eintrag")
                    }
                    _ = try trimmed(alias["merchantId"], max: Int.max, "products.aliases.merchantId")
                    _ = try trimmed(alias["originalName"], max: 200, "products.aliases.originalName")
                }
            }
        }
    }

    /// Verteilungsmatrix `budget.areas[]` / `budget.allocations[]`, gleichwertig zur JS-Regel
    /// (Entwurf „Verteilungsmatrix“, rückwärtskompatibel in `budgetDesktopVersion` 1).
    /// Fehlende Felder sind gültig (Altdaten). `full == true`: kompletter Desktop-Root, alle
    /// Referenzen (Kategorie, Umschlag, Ziel, Wiederkehrende) werden geprüft. `full == false`:
    /// Sync-Journal-Kandidat ohne Ledger; Ziele und Umschläge stehen im Kandidaten und werden
    /// geprüft, Kategorie- und Wiederkehrend-Verweise entfallen (prüft der JS-Core beim
    /// Zusammenführen mit dem Ledger). Allokationen sind reine Planmarkierungen: nichts wird
    /// gebucht oder verändert. `null` bei `priority`, `costType` und den Bezugsfeldern
    /// (`categoryId`, `bucketId`, `goalId`, `recurringId`) bedeutet „nicht gesetzt“ (wie im
    /// JS-Kern); `order` darf fehlen, `order: null` ist ungültig.
    static func validateMatrix(_ root: [String: Any], full: Bool) throws {
        guard let budget = root["budget"] as? [String: Any] else { return }
        let rawAreas = budget["areas"], rawAllocations = budget["allocations"]
        if rawAreas == nil && rawAllocations == nil { return }
        func bad(_ part: String, _ detail: String) -> NativeError {
            .invalid("Ungültige Verteilungsmatrix (\(part)): \(detail)")
        }
        func trimmed(_ value: Any?, max: Int, _ part: String, _ field: String) throws -> String {
            guard let text = value as? String, !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}"),
                  text.utf16.count <= max else { throw bad(part, field) }
            return text
        }
        /// Sicherer ganzzahliger Wert (kein Bool, keine Nachkommastelle, ±2^53-1) als Int64.
        func exactInteger(_ value: Any?) -> Int64? {
            guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
            if CFNumberIsFloatType(number) {
                let d = number.doubleValue
                guard d.isFinite, floor(d) == d, abs(d) <= Double(safeInteger) else { return nil }
                return Int64(d)
            }
            let n = number.int64Value
            guard NSNumber(value: n) == number, n >= -safeInteger, n <= safeInteger else { return nil }
            return n
        }
        func nonnegativeCents(_ value: Any?, _ part: String, _ field: String) throws -> Int64 {
            guard let n = exactInteger(value), n >= 0 else { throw bad(part, field) }
            return n
        }
        func absent(_ row: [String: Any], _ key: String) -> Bool { row[key] == nil }

        var areaIds = Set<String>()
        var areaNames = Set<String>()
        if let rawAreas {
            guard let rows = rawAreas as? [Any] else { throw bad("areas", "kein Array") }
            let allowed: Set<String> = ["id", "name", "kind", "order"]
            for raw in rows {
                guard let row = raw as? [String: Any] else { throw bad("areas", "Eintrag ist kein Objekt") }
                guard Set(row.keys).isSubset(of: allowed) else { throw bad("areas", "unbekanntes Feld") }
                let id = try trimmed(row["id"], max: Int.max, "areas", "id")
                guard areaIds.insert(id).inserted else { throw bad("areas", "doppelte id") }
                let name = try trimmed(row["name"], max: 60, "areas", "name")
                guard areaNames.insert(name.lowercased()).inserted else { throw bad("areas", "doppelter name") }
                guard let kind = row["kind"] as? String,
                      ["reserve", "fixed", "recurring", "variable", "envelope", "oneoff"].contains(kind) else {
                    throw bad("areas", "kind")
                }
                if !absent(row, "order") { _ = try nonnegativeCents(row["order"], "areas", "order") }
            }
        }

        guard let rawAllocations else { return }
        guard let rows = rawAllocations as? [Any] else { throw bad("allocations", "kein Array") }
        if rows.isEmpty { return }
        // Planlimit je Monat (nur Datensätze mit gesetztem Gesamtlimit zählen als „zur Verfügung“).
        var limits: [String: Int64] = [:]
        for raw in (budget["months"] as? [Any] ?? []) {
            guard let row = raw as? [String: Any], let month = row["month"] as? String,
                  let limit = exactInteger(row["limitCents"]), limit >= 0 else { continue }
            limits[month] = limit
        }
        var categories: Set<String>?, recurring: Set<String>?
        if full {
            let ledger = root["ledger"] as? [String: Any]
            categories = Set((ledger?["categories"] as? [Any] ?? []).compactMap { raw -> String? in
                guard let row = raw as? [String: Any], let id = row["id"] as? String,
                      let type = row["type"] as? String, type == "expense" || type == "both",
                      (row["archived"] as? Bool) != true else { return nil }
                return id
            })
            recurring = Set((ledger?["recurring"] as? [Any] ?? []).compactMap { ($0 as? [String: Any])?["id"] as? String })
        }
        let buckets = Set(((root["envelopes"] as? [String: Any])?["buckets"] as? [Any] ?? [])
            .compactMap { ($0 as? [String: Any])?["id"] as? String })
        let goals = Set((root["goals"] as? [Any] ?? []).compactMap { ($0 as? [String: Any])?["id"] as? String })

        let allowed: Set<String> = ["id", "month", "areaId", "label", "amountCents", "priority", "costType",
                                    "categoryId", "bucketId", "goalId", "recurringId"]
        var seenIds = Set<String>()
        var seenCategoryByMonth = Set<String>()
        var totals: [String: Int64] = [:]
        for raw in rows {
            guard let row = raw as? [String: Any] else { throw bad("allocations", "Eintrag ist kein Objekt") }
            guard Set(row.keys).isSubset(of: allowed) else { throw bad("allocations", "unbekanntes Feld") }
            let id = try trimmed(row["id"], max: Int.max, "allocations", "id")
            guard seenIds.insert(id).inserted else { throw bad("allocations", "doppelte id") }
            guard let month = row["month"] as? String,
                  month.range(of: "^[0-9]{4}-(0[1-9]|1[0-2])$", options: .regularExpression) != nil else {
                throw bad("allocations", "month")
            }
            let areaId = try trimmed(row["areaId"], max: Int.max, "allocations", "areaId")
            guard areaIds.contains(areaId) else { throw bad("allocations", "areaId verweist auf keinen Bereich") }
            _ = try trimmed(row["label"], max: 80, "allocations", "label")
            let amount = try nonnegativeCents(row["amountCents"], "allocations", "amountCents")
            if let value = row["priority"], !(value is NSNull) {
                guard let text = value as? String, ["must", "should", "could"].contains(text) else { throw bad("allocations", "priority") }
            }
            if let value = row["costType"], !(value is NSNull) {
                guard let text = value as? String, ["fixed", "variable", "one_off"].contains(text) else { throw bad("allocations", "costType") }
            }
            // „null zählt als nicht gesetzt“ (Parität zum JS-Kern `core/model.mjs`:
            // `refKeys.filter(k => own(a,k) && a[k] !== null)`). NSNull ist kein gesetzter Verweis.
            let referenceKeys = ["categoryId", "bucketId", "goalId", "recurringId"].filter { key in
                guard let value = row[key] else { return false }
                return !(value is NSNull)
            }
            guard referenceKeys.count <= 1 else { throw bad("allocations", "höchstens eine Referenz") }
            if let key = referenceKeys.first {
                let target = try trimmed(row[key], max: Int.max, "allocations", key)
                switch key {
                case "categoryId":
                    if let categories, !categories.contains(target) {
                        throw bad("allocations", "categoryId verweist auf keine aktive Ausgabe-Kategorie")
                    }
                    guard seenCategoryByMonth.insert("\(month)|\(target)").inserted else {
                        throw bad("allocations", "categoryId je Monat doppelt")
                    }
                case "bucketId":
                    guard buckets.contains(target) else { throw bad("allocations", "bucketId verweist auf keinen Umschlag") }
                case "goalId":
                    guard goals.contains(target) else { throw bad("allocations", "goalId verweist auf kein Ziel") }
                default:
                    if let recurring, !recurring.contains(target) {
                        throw bad("allocations", "recurringId verweist auf keine Wiederkehrende")
                    }
                }
            }
            let (sum, overflow) = (totals[month] ?? 0).addingReportingOverflow(amount)
            guard !overflow, sum <= safeInteger else { throw bad("allocations", "Summe nicht sicher darstellbar") }
            totals[month] = sum
        }
        for (month, total) in totals {
            guard let limit = limits[month] else {
                throw bad("allocations", "Monat \(month) hat kein Gesamtlimit (zur Verfügung)")
            }
            guard total <= limit else { throw bad("allocations", "Monat \(month) überplant (Summe über Limit)") }
        }
    }

    /// Strenge Feldregeln für `annotations[]`, gleichwertig zu `core/model.mjs`
    /// (`normalizeDesktopData`): Allowlist, Pflicht-`transactionId` (getrimmt, nichtleer,
    /// eindeutig), Enums, getrimmte nichtleere Texte mit Längengrenzen in UTF-16-Einheiten,
    /// höchstens 20 Tags (je ≤ 40, case-insensitiv eindeutig). Mit `transactionIds` wird
    /// zusätzlich geprüft, dass jede Zuordnung auf eine vorhandene Buchung verweist;
    /// ohne (Sync-Journal-Kandidat ohne Ledger) entfällt nur diese Referenzprüfung.
    static func validateAnnotations(_ rawAnnotations: Any, transactionIds: Set<String>?) throws {
        func bad(_ detail: String) -> NativeError { .invalid("Ungültige Zuordnung (annotations): \(detail)") }
        func trimmed(_ value: Any?, max: Int, _ field: String) throws -> String {
            guard let text = value as? String, !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}"),
                  text.utf16.count <= max else { throw bad(field) }
            return text
        }
        func optional(_ row: [String: Any], _ key: String, _ check: (Any) throws -> Void) throws {
            guard let value = row[key], !(value is NSNull) else { return }
            try check(value)
        }
        let allowed: Set<String> = ["transactionId", "costType", "scope", "merchant", "location", "tags", "note"]
        guard let rows = rawAnnotations as? [Any] else { throw bad("kein Array") }
        var seenTransactions = Set<String>()
        for raw in rows {
            guard let row = raw as? [String: Any] else { throw bad("Eintrag ist kein Objekt") }
            guard Set(row.keys).isSubset(of: allowed) else { throw bad("unbekanntes Feld") }
            let transactionId = try trimmed(row["transactionId"], max: Int.max, "transactionId")
            guard seenTransactions.insert(transactionId).inserted else { throw bad("doppelte transactionId") }
            if let transactionIds, !transactionIds.contains(transactionId) {
                throw bad("transactionId verweist auf keine Buchung")
            }
            try optional(row, "costType") {
                guard let value = $0 as? String, ["fixed", "variable", "one_off"].contains(value) else { throw bad("costType") }
            }
            try optional(row, "scope") {
                guard let value = $0 as? String, ["private", "business"].contains(value) else { throw bad("scope") }
            }
            try optional(row, "merchant") { _ = try trimmed($0, max: 120, "merchant") }
            try optional(row, "location") { _ = try trimmed($0, max: 120, "location") }
            try optional(row, "note") { _ = try trimmed($0, max: 500, "note") }
            if let rawTags = row["tags"] {
                guard let tags = rawTags as? [Any], tags.count <= 20 else { throw bad("tags") }
                var seenTags = Set<String>()
                for tag in tags {
                    let text = try trimmed(tag, max: 40, "tags")
                    guard seenTags.insert(text.lowercased()).inserted else { throw bad("doppelter Tag") }
                }
            }
        }
    }

    private static func walk(_ value: Any, depth: Int, path: String) throws {
        guard depth <= 40 else { throw NativeError.invalid("JSON zu tief verschachtelt") }
        if let object = value as? [String: Any] {
            for (key, child) in object {
                let name = key.lowercased().filter { $0.isLetter || $0.isNumber }
                if ["token", "password", "passwd", "secret", "credential", "apikey", "accesskey", "authorization", "privatekey"].contains(where: name.contains) {
                    throw NativeError.invalid("Zugangsdaten dürfen nicht im Desktop-Root stehen")
                }
                if key.hasSuffix("Cents") {
                    if child is NSNull && key == "limitCents" &&
                        (path == "budget.months[]" || path == "budget.templates[]") { continue }
                    guard let number = child as? NSNumber,
                          CFGetTypeID(number) != CFBooleanGetTypeID(),
                          number.doubleValue.isFinite,
                          floor(number.doubleValue) == number.doubleValue,
                          abs(number.doubleValue) <= Double(safeInteger) else {
                        throw NativeError.invalid("Ungültiger Centbetrag")
                    }
                }
                try walk(child, depth: depth + 1, path: path.isEmpty ? key : "\(path).\(key)")
            }
        } else if let list = value as? [Any] {
            for child in list { try walk(child, depth: depth + 1, path: "\(path)[]") }
        } else if let number = value as? NSNumber {
            guard number.doubleValue.isFinite else { throw NativeError.invalid("Ungültige Zahl") }
        } else if !(value is String) && !(value is NSNull) {
            throw NativeError.invalid("Ungültiger JSON-Wert")
        }
    }

    static func backupRoot(from bytes: Data) throws -> [String: Any] {
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("Backup-Datei zu groß") }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let backup = object as? [String: Any],
              let meta = backup["meta"] as? [String: Any],
              let app = meta["app"] as? String,
              let version = meta["version"] as? NSNumber,
              CFGetTypeID(version) != CFBooleanGetTypeID() else {
            throw NativeError.invalid("Unbekanntes Backupformat")
        }
        if app == "CashCountDesktop" && version.intValue == 1 && version.doubleValue == 1,
           let root = backup["data"] as? [String: Any] {
            try validate(root)
            return root
        }
        if app == "CashCount" && version.intValue == 2 && version.doubleValue == 2 {
            guard backup["settings"] is [String: Any],
                  ["accounts", "categories", "transactions", "transfers", "recurring"].allSatisfy({ backup[$0] is [Any] }) else {
                throw NativeError.invalid("Unvollständiges mobiles Backup")
            }
            // Mobile v2 may retain pre-account transactions and rules. Resolve only
            // absent IDs in this imported copy, using the existing default account.
            guard let settings = backup["settings"] as? [String: Any],
                  let accounts = backup["accounts"] as? [[String: Any]],
                  let transactions = backup["transactions"] as? [[String: Any]],
                  let recurring = backup["recurring"] as? [[String: Any]] else {
                throw NativeError.invalid("Unvollständiges mobiles Backup")
            }
            let missingAccountId: (Any?) -> Bool = { value in
                guard let value, !(value is NSNull) else { return true }
                if let text = value as? String { return text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                return false
            }
            let needsDefault = (transactions + recurring).contains { missingAccountId($0["accountId"]) }
            var defaultAccountId: String?
            if needsDefault {
                guard let id = settings["defaultAccountId"] as? String, !id.isEmpty,
                      accounts.contains(where: { $0["id"] as? String == id }) else {
                    throw NativeError.invalid("Alte Buchungen oder Regeln benötigen ein gültiges Standardkonto")
                }
                defaultAccountId = id
            }
            func resolved(_ rows: [[String: Any]]) -> [[String: Any]] {
                rows.map { row in
                    guard missingAccountId(row["accountId"]) else { return row }
                    var copy = row
                    copy["accountId"] = defaultAccountId!
                    return copy
                }
            }
            let root: [String: Any] = [
                "budgetDesktopVersion": 1,
                "ledger": ["settings": settings, "accounts": accounts,
                           "categories": backup["categories"]!, "transactions": resolved(transactions),
                           "transfers": backup["transfers"]!, "recurring": resolved(recurring)],
                "budget": ["months": [], "templates": [], "carryovers": []],
                "plans": ["events": [], "links": []], "goals": [],
                "envelopes": ["settings": NSNull(), "buckets": [], "allocations": []], "refunds": [],
                "annotations": []
            ]
            try validate(root)
            return root
        }
        throw NativeError.invalid("Unbekanntes Backupformat")
    }

    static func exportBackup(_ root: [String: Any]) throws -> Data {
        _ = try encode(root)
        let backup: [String: Any] = [
            "meta": ["app": "CashCountDesktop", "version": 1,
                     "exportedAt": ISO8601DateFormatter().string(from: Date())],
            "data": root
        ]
        let bytes = try JSONSerialization.data(withJSONObject: backup, options: [.sortedKeys, .prettyPrinted])
        guard bytes.count <= maximumBytes else { throw NativeError.invalid("Backup-Datei zu groß") }
        return bytes
    }
}

final class NativeStore {
    let directory: URL
    var stateURL: URL { directory.appendingPathComponent("desktop-state.json") }
    var configURL: URL { directory.appendingPathComponent("account-config.json") }
    var syncURL: URL { directory.appendingPathComponent("sync-state.json") }
    var syncJournalURL: URL { directory.appendingPathComponent("sync-journal.json") }
    /// Vorgängerversionen des Bestands (`state-<UTC-Zeit>.json`, Ordner 0700, Dateien 0600).
    var backupsURL: URL { directory.appendingPathComponent("backups", isDirectory: true) }
    private var didCleanTemporaries = false

    /// Höchstzahl der Vorgängerversionen und Mindestabstand bei gewöhnlichem `save()`.
    static let corruptPrefix = "Der gespeicherte Bestand ist beschädigt"
    static let maximumGenerations = 20
    static let generationInterval: TimeInterval = 600

    init(directory: URL? = nil) {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        self.directory = directory ?? base.appendingPathComponent("de.sws.cashcount.budget", isDirectory: true)
    }

    private func prepareDirectory() throws {
        let path = directory.path
        let parent = directory.deletingLastPathComponent()
        var parentMetadata = stat()
        guard lstat(parent.path, &parentMetadata) == 0,
              (parentMetadata.st_mode & S_IFMT) == S_IFDIR,
              parentMetadata.st_uid == getuid() else { throw NativeError.io("Unsicheres übergeordnetes Datenverzeichnis") }
        var metadata = stat()
        if lstat(path, &metadata) == 0 {
            guard (metadata.st_mode & S_IFMT) == S_IFDIR else { throw NativeError.io("Ungültiges Datenverzeichnis") }
            guard metadata.st_uid == getuid() else { throw NativeError.io("Fremdes Datenverzeichnis") }
            guard chmod(path, 0o700) == 0 else { throw NativeError.io("Verzeichnisrechte konnten nicht gesetzt werden") }
        } else {
            guard mkdir(path, 0o700) == 0 else { throw NativeError.io("Datenverzeichnis konnte nicht erstellt werden") }
        }
        if !didCleanTemporaries {
            didCleanTemporaries = true
            Self.removeOrphanedTemporaries(in: directory)
            Self.removeOrphanedTemporaries(in: backupsURL)
        }
    }

    /// Entfernt verwaiste Temp-Dateien einer abgebrochenen atomaren Schreibung. Nur das
    /// eigene Muster (`.<UUID>.tmp`), nur reguläre eigene Dateien, nur wenn älter als
    /// `maximumAge` (Standard 1 h). Fehler werden bewusst ignoriert: Aufräumen darf nie
    /// das Laden verhindern.
    static func removeOrphanedTemporaries(in folder: URL, maximumAge: TimeInterval = 3600, now: Date = Date()) {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: folder.path) else { return }
        for name in names where name.hasPrefix(".") && name.hasSuffix(".tmp") {
            let middle = String(name.dropFirst().dropLast(4))
            guard UUID(uuidString: middle) != nil else { continue }
            let path = folder.appendingPathComponent(name).path
            var metadata = stat()
            guard lstat(path, &metadata) == 0, (metadata.st_mode & S_IFMT) == S_IFREG,
                  metadata.st_uid == getuid() else { continue }
            let modified = Date(timeIntervalSince1970: TimeInterval(metadata.st_mtimespec.tv_sec))
            if now.timeIntervalSince(modified) > maximumAge { unlink(path) }
        }
    }

    /// Lädt den Bestand. Lässt sich `desktop-state.json` nicht lesen oder prüfen, wird sie
    /// NICHT gelöscht, sondern nach `corrupt-<Zeit>.json` verschoben (Quarantäne) und ein
    /// klarer Fehler geliefert. Danach ist der Bestand „leer“: `replaceState` (Import) und
    /// `save` funktionieren wieder, und die letzten guten Stände liegen in `backups/`.
    func load() throws -> [String: Any]? {
        guard let bytes = try read(stateURL) else { return nil }
        do {
            return try NativeJSON.parse(bytes)
        } catch {
            let detail = (error as? NativeError)?.message ?? "Datei ist kein gültiges JSON"
            let moved = try quarantineState()
            throw NativeError.invalid("\(Self.corruptPrefix) (\(detail)). Die Datei wurde nach „\(moved)“ verschoben, nicht gelöscht. Frühere Stände liegen im Ordner „backups“ im Datenverzeichnis. Nach einem Neustart beginnt die App mit leerem Bestand.")
        }
    }

    /// Verschiebt eine unlesbare `desktop-state.json` nach `corrupt-<Zeit>.json` (0600 bleibt).
    @discardableResult
    private func quarantineState() throws -> String {
        let name = "corrupt-\(Self.timestamp()).json"
        let target = directory.appendingPathComponent(name)
        guard rename(stateURL.path, target.path) == 0 else {
            throw NativeError.io("Beschädigter Bestand konnte nicht gesichert werden")
        }
        return name
    }

    /// UTC-Zeitstempel, nach Name sortierbar: `yyyyMMdd-HHmmss-SSS`.
    private static func timestamp(_ date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "yyyyMMdd-HHmmss-SSS"
        return formatter.string(from: date)
    }

    private static let generationPattern = "^state-[0-9]{8}-[0-9]{6}-[0-9]{3}\\.json$"

    /// Die vorhandenen Generationen, älteste zuerst (nur Namen nach dem eigenen Muster).
    func generationNames() -> [String] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: backupsURL.path)) ?? []
        return names.filter { $0.range(of: Self.generationPattern, options: .regularExpression) != nil }.sorted()
    }

    private func prepareBackupsDirectory() throws {
        var metadata = stat()
        if lstat(backupsURL.path, &metadata) == 0 {
            guard (metadata.st_mode & S_IFMT) == S_IFDIR, metadata.st_uid == getuid(),
                  chmod(backupsURL.path, 0o700) == 0 else { throw NativeError.io("Ungültiger Sicherungsordner") }
        } else {
            guard mkdir(backupsURL.path, 0o700) == 0 else { throw NativeError.io("Sicherungsordner konnte nicht erstellt werden") }
        }
    }

    /// Kopiert den bisherigen, gültigen Bestand als Vorgängerversion nach `backups/`.
    /// `force == false` (gewöhnliches `save`): höchstens alle `generationInterval` Sekunden.
    /// Danach werden nur Generationen in diesem Ordner über `maximumGenerations` hinaus
    /// gelöscht (die ältesten). Best effort: ein Fehler hier darf das Speichern nicht
    /// verhindern; `before-import.json` bleibt beim Import der harte Schutz.
    private func snapshotGeneration(force: Bool) {
        do {
            guard let current = try read(stateURL) else { return }
            try prepareBackupsDirectory()
            if !force, let newest = generationNames().last {
                let attributes = try? FileManager.default.attributesOfItem(atPath: backupsURL.appendingPathComponent(newest).path)
                if let modified = attributes?[.modificationDate] as? Date,
                   Date().timeIntervalSince(modified) < Self.generationInterval { return }
            }
            // Ein unlesbarer Bestand ist keine Vorgängerversion (er würde gute Stände verdrängen).
            guard (try? NativeJSON.parse(current)) != nil else { return }
            var name = "state-\(Self.timestamp()).json"
            while FileManager.default.fileExists(atPath: backupsURL.appendingPathComponent(name).path) {
                usleep(2000)
                name = "state-\(Self.timestamp()).json"
            }
            try Self.atomicWrite(current, to: backupsURL.appendingPathComponent(name))
            let all = generationNames()
            for old in all.dropLast(Self.maximumGenerations) {
                unlink(backupsURL.appendingPathComponent(old).path)
            }
        } catch {
            // bewusst ignoriert, siehe oben
        }
    }

    private func read(_ url: URL) throws -> Data? {
        try prepareDirectory()
        var metadata = stat()
        if lstat(url.path, &metadata) != 0 {
            if errno == ENOENT { return nil }
            throw NativeError.io("Desktop-Daten konnten nicht gelesen werden")
        }
        guard (metadata.st_mode & S_IFMT) == S_IFREG,
              metadata.st_uid == getuid(), metadata.st_size <= NativeJSON.maximumBytes else { throw NativeError.io("Ungültige Desktop-Datendatei") }
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW)
        guard fd >= 0 else { throw NativeError.io("Desktop-Daten konnten nicht geöffnet werden") }
        defer { close(fd) }
        var opened = stat()
        guard fstat(fd, &opened) == 0, (opened.st_mode & S_IFMT) == S_IFREG,
              opened.st_uid == getuid(), opened.st_size <= NativeJSON.maximumBytes else { throw NativeError.io("Unsichere Datendatei") }
        return try FileHandle(fileDescriptor: fd, closeOnDealloc: false).readToEnd() ?? Data()
    }

    func save(_ root: [String: Any]) throws {
        let bytes = try NativeJSON.encode(root)
        try prepareDirectory()
        snapshotGeneration(force: false)
        try Self.atomicWrite(bytes, to: stateURL)
    }

    func replaceState(_ root: [String: Any]) throws {
        // Validate the replacement before touching either persistent file.
        let replacement = try NativeJSON.encode(root)
        if let current = try read(stateURL) {
            if (try? NativeJSON.parse(current)) == nil {
                // Beschädigter Bestand: in Quarantäne, der Import darf nicht daran scheitern.
                try quarantineState()
            } else {
                snapshotGeneration(force: true)
                try Self.atomicWrite(current, to: directory.appendingPathComponent("before-import.json"))
            }
        }
        try Self.atomicWrite(replacement, to: stateURL)
    }

    func loadAccountConfig() throws -> [String: Any] {
        guard let bytes = try read(configURL) else { return ["additionalAccounts": []] }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let config = object as? [String: Any] else { throw NativeError.invalid("Ungültige Kontenkonfiguration") }
        try Self.validateAccountConfig(config)
        return config
    }

    func saveAccountConfig(_ config: [String: Any]) throws {
        try Self.validateAccountConfig(config)
        let bytes = try JSONSerialization.data(withJSONObject: config, options: [.sortedKeys])
        try prepareDirectory()
        try Self.atomicWrite(bytes, to: configURL)
    }

    private static func validateAccountConfig(_ config: [String: Any]) throws {
        guard Set(config.keys) == ["additionalAccounts"], let accounts = config["additionalAccounts"] as? [[String: Any]] else {
            throw NativeError.invalid("Kontenkonfiguration braucht additionalAccounts[]")
        }
        var ids = Set<String>(), names = Set<String>()
        for item in accounts {
            guard Set(item.keys) == ["id", "name", "startBalanceCents"],
                  let id = item["id"] as? String, !id.isEmpty, id == id.trimmingCharacters(in: .whitespacesAndNewlines),
                  let name = item["name"] as? String,
                  !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !id.unicodeScalars.contains(where: { $0.properties.generalCategory == .control || $0.properties.generalCategory == .format }),
                  !name.unicodeScalars.contains(where: { $0.properties.generalCategory == .control || $0.properties.generalCategory == .format }),
                  let amount = item["startBalanceCents"] as? NSNumber,
                  CFGetTypeID(amount) != CFBooleanGetTypeID(), amount.doubleValue.isFinite,
                  floor(amount.doubleValue) == amount.doubleValue,
                  abs(amount.doubleValue) <= 9_007_199_254_740_991 else {
                throw NativeError.invalid("Ungültiges Zusatzkonto")
            }
            let normalized = name.precomposedStringWithCompatibilityMapping
                .components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
                .lowercased()
            guard ids.insert(id).inserted, names.insert(normalized).inserted else { throw NativeError.invalid("Doppelte Zusatzkonto-ID oder -Name") }
        }
    }

    func loadSyncState(repo: String) throws -> [String: Any]? {
        try Self.validateSyncRepo(repo)
        return try readSyncRepos()[repo]
    }

    func saveSyncState(_ state: [String: Any], repo: String) throws {
        try Self.validateSyncRepo(repo)
        guard state["repo"] == nil else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        try Self.validateSyncState(state.merging(["repo": repo]) { current, _ in current })
        var repos = try readSyncRepos()
        var entry = state
        entry["version"] = 1
        repos[repo] = entry
        let bytes = try JSONSerialization.data(withJSONObject: ["version": 1, "repos": repos], options: [.sortedKeys])
        guard bytes.count <= NativeJSON.maximumBytes else { throw NativeError.invalid("Sync-Checkpoints zu groß") }
        try Self.atomicWrite(bytes, to: syncURL)
    }

    func loadSyncJournal(repo: String) throws -> [String: Any]? {
        try Self.validateSyncRepo(repo)
        return try readSyncJournals()[repo]
    }

    func beginSyncJournal(_ journal: [String: Any], repo: String) throws {
        try Self.validateSyncRepo(repo)
        try Self.validateJournal(journal)
        var journals = try readSyncJournals()
        guard journals[repo] == nil else { throw NativeError.invalid("Offenes Sync-Journal vorhanden") }
        journals[repo] = journal
        try writeSyncJournals(journals)
    }

    func confirmSyncJournal(file: String, sha: String, repo: String) throws {
        try Self.validateSyncRepo(repo)
        guard ["ledger", "budget"].contains(file), Self.validGitSha(sha) else { throw NativeError.invalid("Ungültige Journal-Bestätigung") }
        var journals = try readSyncJournals()
        guard var entry = journals[repo] else { throw NativeError.invalid("Sync-Journal fehlt") }
        let key = file == "ledger" ? "confirmedLedgerSha" : "confirmedBudgetSha"
        guard entry[key] == nil else { throw NativeError.invalid("Journal-Schreibvorgang bereits bestätigt") }
        if file == "budget" && entry["confirmedLedgerSha"] == nil && (entry["writesLedger"] as? Bool == true) {
            throw NativeError.invalid("Ledger-Bestätigung fehlt")
        }
        entry[key] = sha
        try Self.validateJournal(entry)
        journals[repo] = entry
        try writeSyncJournals(journals)
    }

    func clearSyncJournal(repo: String) throws {
        try Self.validateSyncRepo(repo)
        var journals = try readSyncJournals()
        guard let journal = journals[repo], let checkpoint = try readSyncRepos()[repo],
              checkpoint["pendingBudget"] as? Bool != true,
              let confirmedBudget = journal["confirmedBudgetSha"] as? String,
              checkpoint["budgetSha"] as? String == confirmedBudget,
              checkpoint["budgetHash"] as? String == journal["budgetHash"] as? String,
              checkpoint["ledgerHash"] as? String == journal["ledgerHash"] as? String,
              let base = journal["base"] as? [String: Any],
              let baseRevision = base["budgetRevision"] as? Int,
              checkpoint["budgetRevision"] as? Int == baseRevision + 1 else {
            throw NativeError.invalid("Finaler Sync-Checkpoint für Journalabschluss fehlt")
        }
        let expectedLedger = journal["confirmedLedgerSha"] ?? base["ledgerSha"] ?? NSNull()
        guard Self.sameNullableString(checkpoint["ledgerSha"], expectedLedger),
              (journal["writesLedger"] as? Bool != true || journal["confirmedLedgerSha"] != nil) else {
            throw NativeError.invalid("Ledger-Bestätigung passt nicht zum finalen Checkpoint")
        }
        journals.removeValue(forKey: repo)
        try writeSyncJournals(journals)
    }

    /// Verwirft ein Journal ohne bestätigten Remote-Write. Lokale Buchungen und Checkpoints bleiben unberührt.
    func discardSyncJournal(repo: String) throws {
        try Self.validateSyncRepo(repo)
        var journals = try readSyncJournals()
        guard let journal = journals[repo] else { throw NativeError.invalid("Sync-Journal fehlt") }
        guard journal["confirmedLedgerSha"] == nil, journal["confirmedBudgetSha"] == nil else {
            throw NativeError.invalid("Sync-Journal mit bestätigtem Remote-Write darf nicht verworfen werden")
        }
        journals.removeValue(forKey: repo)
        try writeSyncJournals(journals)
    }

    private static func sameNullableString(_ left: Any?, _ right: Any?) -> Bool {
        if left is NSNull && right is NSNull { return true }
        return (left as? String) != nil && (left as? String) == (right as? String)
    }

    private func readSyncJournals() throws -> [String: [String: Any]] {
        var metadata = stat()
        if lstat(syncJournalURL.path, &metadata) == 0 && (metadata.st_mode & 0o077) != 0 {
            throw NativeError.io("Unsichere Sync-Journal-Rechte")
        }
        guard let bytes = try read(syncJournalURL) else { return [:] }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let root = object as? [String: Any], Set(root.keys) == ["version", "repos"],
              let version = root["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
              let raw = root["repos"] as? [String: Any] else { throw NativeError.invalid("Ungültige Sync-Journal-Version") }
        var result: [String: [String: Any]] = [:]
        for (repo, value) in raw {
            try Self.validateSyncRepo(repo)
            guard let entry = value as? [String: Any] else { throw NativeError.invalid("Ungültiges Sync-Journal") }
            try Self.validateJournal(entry)
            result[repo] = entry
        }
        return result
    }

    private func writeSyncJournals(_ journals: [String: [String: Any]]) throws {
        let bytes = try JSONSerialization.data(withJSONObject: ["version": 1, "repos": journals], options: [.sortedKeys])
        guard bytes.count <= NativeJSON.maximumBytes else { throw NativeError.invalid("Sync-Journal zu groß") }
        try prepareDirectory()
        try Self.atomicWrite(bytes, to: syncJournalURL)
    }

    private static func validGitSha(_ value: String) -> Bool {
        value.range(of: "^[a-fA-F0-9]{40}$", options: .regularExpression) != nil
    }

    private static func validHash(_ value: String) -> Bool {
        value.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil
    }

    private static func validateJournal(_ journal: [String: Any]) throws {
        let required: Set<String> = ["version", "base", "ledgerHash", "budgetHash", "candidate", "writesLedger"]
        let candidateRequired: Set<String> = ["budget", "plans", "goals", "envelopes", "refunds"]
        guard required.isSubset(of: Set(journal.keys)),
              Set(journal.keys).subtracting(required).isSubset(of: ["confirmedLedgerSha", "confirmedBudgetSha"]),
              let version = journal["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
              let base = journal["base"] as? [String: Any],
              let candidate = journal["candidate"] as? [String: Any],
              let ledgerHash = journal["ledgerHash"] as? String, validHash(ledgerHash),
              let budgetHash = journal["budgetHash"] as? String, validHash(budgetHash),
              let writesLedger = journal["writesLedger"] as? NSNumber, CFGetTypeID(writesLedger) == CFBooleanGetTypeID(),
              candidateRequired.isSubset(of: Set(candidate.keys)),
              Set(candidate.keys).subtracting(candidateRequired).isSubset(of: ["annotations", "importRules", "receipts", "catalog"]),
              candidate["budget"] is [String: Any], candidate["plans"] is [String: Any],
              candidate["goals"] is [Any], candidate["envelopes"] is [String: Any], candidate["refunds"] is [Any],
              (candidate["annotations"] == nil || candidate["annotations"] is [Any]) else {
            throw NativeError.invalid("Ungültiges Sync-Journal")
        }
        try validateSyncState(base.merging(["repo": "journal/validation"]) { current, _ in current })
        guard base["version"] != nil, base["repo"] == nil, base["pendingBudget"] == nil,
              (base["ledgerSha"] is NSNull || (base["ledgerSha"] as? String).map(validGitSha) == true),
              (base["budgetSha"] is NSNull || (base["budgetSha"] as? String).map(validGitSha) == true),
              (base["ledgerHash"] is NSNull || (base["ledgerHash"] as? String).map(validHash) == true),
              (base["budgetHash"] is NSNull || (base["budgetHash"] as? String).map(validHash) == true),
              (journal["confirmedLedgerSha"] == nil || (journal["confirmedLedgerSha"] as? String).map(validGitSha) == true),
              (journal["confirmedBudgetSha"] == nil || (journal["confirmedBudgetSha"] as? String).map(validGitSha) == true),
              (writesLedger.boolValue || journal["confirmedLedgerSha"] == nil),
              (!writesLedger.boolValue || journal["confirmedBudgetSha"] == nil || journal["confirmedLedgerSha"] != nil) else {
            throw NativeError.invalid("Ungültiges Sync-Journal")
        }
        try validateJournalSecrets(candidate)
        try validateBudgetCandidate(candidate)
        guard try canonicalHash(candidate) == budgetHash else {
            throw NativeError.invalid("Budgethash passt nicht zum Journal-Kandidaten")
        }
    }

    private static func validateJournalSecrets(_ value: Any, depth: Int = 0) throws {
        guard depth <= 40 else { throw NativeError.invalid("Sync-Journal zu tief verschachtelt") }
        if let object = value as? [String: Any] {
            for (key, child) in object {
                let name = key.lowercased().filter { $0.isLetter || $0.isNumber }
                guard !["token", "password", "passwd", "secret", "credential", "apikey", "accesskey", "authorization", "privatekey"].contains(where: name.contains),
                      !["__proto__", "constructor", "prototype"].contains(key) else {
                    throw NativeError.invalid("Geheimfeld im Sync-Journal")
                }
                try validateJournalSecrets(child, depth: depth + 1)
            }
        } else if let list = value as? [Any] {
            for item in list { try validateJournalSecrets(item, depth: depth + 1) }
        }
    }

    // Matches core/sync.mjs stable(): recursive UTF-16 key ordering and JSON.stringify
    // scalar spelling. Budget amounts and revisions are safe integers by schema.
    private static func canonicalHash(_ value: Any) throws -> String {
        func quote(_ string: String) throws -> String {
            let bytes = try JSONSerialization.data(withJSONObject: string, options: [.fragmentsAllowed, .withoutEscapingSlashes])
            return String(decoding: bytes, as: UTF8.self)
        }
        func stable(_ value: Any) throws -> String {
            if value is NSNull { return "null" }
            if let object = value as? [String: Any] {
                let keys = object.keys.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }
                return "{" + (try keys.map { try quote($0) + ":" + stable(object[$0]!) }).joined(separator: ",") + "}"
            }
            if let list = value as? [Any] { return "[" + (try list.map(stable)).joined(separator: ",") + "]" }
            if let string = value as? String { return try quote(string) }
            if let number = value as? NSNumber {
                if CFGetTypeID(number) == CFBooleanGetTypeID() { return number.boolValue ? "true" : "false" }
                guard number.doubleValue.isFinite, floor(number.doubleValue) == number.doubleValue,
                      abs(number.doubleValue) <= 9_007_199_254_740_991 else { throw NativeError.invalid("Ungültige Zahl im Journal") }
                return String(number.int64Value)
            }
            throw NativeError.invalid("Ungültiger JSON-Wert im Journal")
        }
        let bytes = Data(try stable(value).utf8)
        return SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    private static func validateBudgetCandidate(_ root: [String: Any]) throws {
        func bad() -> NativeError { .invalid("Ungültige Desktop-Budgetstruktur") }
        func object(_ value: Any?, _ allowed: Set<String>) throws -> [String: Any] {
            guard let value = value as? [String: Any], Set(value.keys).isSubset(of: allowed) else { throw bad() }
            return value
        }
        func array(_ value: Any?) throws -> [Any] { guard let rows = value as? [Any] else { throw bad() }; return rows }
        func string(_ value: Any?) throws -> String {
            guard let text = value as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw bad() }
            return text
        }
        func trimmed(_ value: Any?, max: Int? = nil) throws -> String {
            guard let text = value as? String,
                  !text.isEmpty,
                  text == text.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.hasPrefix("\u{FEFF}"), !text.hasSuffix("\u{FEFF}") else { throw bad() }
            if let max, text.utf16.count > max { throw bad() }
            return text
        }
        func optional(_ value: Any?, _ check: (Any?) throws -> Void) throws {
            if value != nil && !(value is NSNull) { try check(value) }
        }
        func cents(_ value: Any?, positive: Bool = false) throws {
            guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite,
                  floor(n.doubleValue) == n.doubleValue, n.doubleValue >= (positive ? 1 : 0),
                  n.doubleValue <= 9_007_199_254_740_991 else { throw bad() }
        }
        func bool(_ value: Any?) throws {
            guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { throw bad() }
        }
        func calendar(_ value: Any?, monthOnly: Bool) throws {
            let text = try string(value)
            let pattern = monthOnly ? "^[0-9]{4}-(0[1-9]|1[0-2])$" : "^[0-9]{4}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])$"
            guard text.range(of: pattern, options: .regularExpression) != nil else { throw bad() }
            if !monthOnly {
                let parts = text.split(separator: "-").compactMap { Int($0) }
                guard parts.count == 3 else { throw bad() }
                var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(secondsFromGMT: 0)!
                let date = cal.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
                guard let date, cal.component(.year, from: date) == parts[0], cal.component(.month, from: date) == parts[1], cal.component(.day, from: date) == parts[2] else { throw bad() }
            }
        }
        func unique(_ rows: [Any], _ key: String) throws {
            var seen = Set<String>()
            for raw in rows { guard let row = raw as? [String: Any], let id = row[key] as? String, seen.insert(id).inserted else { throw bad() } }
        }
        func limits(_ value: Any?) throws {
            let rows = try array(value); try unique(rows, "categoryId")
            for raw in rows { let r = try object(raw, ["categoryId", "limitCents", "purposeId"]); _ = try string(r["categoryId"]); try cents(r["limitCents"]); try optional(r["purposeId"]) { _ = try string($0) } }
        }
        let budget = try object(root["budget"], ["months", "templates", "carryovers", "calibrations", "areas", "allocations"])
        if let value = budget["calibrations"] {
            let rows = try array(value); try unique(rows, "accountId")
            for raw in rows {
                let row = try object(raw, ["accountId", "date", "balanceCents", "appliedStartBalanceCents", "originalStartBalanceCents"])
                _ = try string(row["accountId"]); try calendar(row["date"], monthOnly: false)
                for key in ["balanceCents", "appliedStartBalanceCents", "originalStartBalanceCents"] {
                    guard let n = row[key] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(),
                          n.doubleValue.isFinite, floor(n.doubleValue) == n.doubleValue,
                          abs(n.doubleValue) <= 9_007_199_254_740_991 else { throw bad() }
                }
            }
        }
        let plans = try object(root["plans"], ["events", "links"])
        let envelopes = try object(root["envelopes"], ["settings", "buckets", "allocations"])
        let months = try array(budget["months"]), templates = try array(budget["templates"]), carryovers = try array(budget["carryovers"])
        let goals = try array(root["goals"]), events = try array(plans["events"]), links = try array(plans["links"])
        let buckets = try array(envelopes["buckets"]), allocations = try array(envelopes["allocations"]), refunds = try array(root["refunds"])
        for (rows, key) in [(months,"month"),(templates,"id"),(carryovers,"month"),(goals,"id"),(events,"id"),(links,"id"),(buckets,"id"),(allocations,"id"),(refunds,"id")] { try unique(rows,key) }
        for raw in months { let r = try object(raw,["month","limitCents","categoryLimits","templateId"]); try calendar(r["month"],monthOnly:true); try optional(r["limitCents"]) { try cents($0) }; try limits(r["categoryLimits"]); try optional(r["templateId"]) { _ = try string($0) } }
        for raw in templates { let r = try object(raw,["id","name","limitCents","categoryLimits"]); _ = try string(r["id"]); _ = try string(r["name"]); try optional(r["limitCents"]) { try cents($0) }; try limits(r["categoryLimits"]) }
        for raw in carryovers { let r = try object(raw,["month","mode"]); try calendar(r["month"],monthOnly:true); guard let mode = r["mode"] as? String, ["off","positive","signed"].contains(mode) else { throw bad() } }
        for raw in goals {
            let r = try object(raw,["id","name","targetCents","monthlyContributionCents","dueDate","startMonth","categoryId","archived","purposeId","assignments"])
            _ = try string(r["id"]); _ = try string(r["name"]); try cents(r["targetCents"]); try cents(r["monthlyContributionCents"])
            try optional(r["dueDate"]) { try calendar($0,monthOnly:false) }; try optional(r["startMonth"]) { try calendar($0,monthOnly:true) }
            for key in ["categoryId","purposeId"] { try optional(r[key]) { _ = try string($0) } }
            if let archived = r["archived"] { try bool(archived) }
            if let assignments = r["assignments"] { let rows = try array(assignments); try unique(rows,"id"); for raw in rows { let a = try object(raw,["id","month","assignedCents"]); _ = try string(a["id"]); try calendar(a["month"],monthOnly:true); try cents(a["assignedCents"]) } }
        }
        for raw in events {
            let r = try object(raw,["id","date","amountCents","type","accountId","fromAccountId","toAccountId","categoryId","goalId","purposeId","recurringId","occurrenceDate","note"])
            _ = try string(r["id"]); try calendar(r["date"],monthOnly:false); try cents(r["amountCents"],positive:true)
            guard let type = r["type"] as? String, ["expense","income","transfer"].contains(type) else { throw bad() }
            if type == "transfer" { let from = try string(r["fromAccountId"]), to = try string(r["toAccountId"]); guard from != to, r["accountId"] == nil || r["accountId"] is NSNull, r["categoryId"] == nil || r["categoryId"] is NSNull else { throw bad() } }
            else { _ = try string(r["accountId"]); _ = try string(r["categoryId"]); guard r["fromAccountId"] == nil || r["fromAccountId"] is NSNull, r["toAccountId"] == nil || r["toAccountId"] is NSNull else { throw bad() } }
            for key in ["goalId","purposeId","recurringId"] { try optional(r[key]) { _ = try string($0) } }
            try optional(r["occurrenceDate"]) { try calendar($0,monthOnly:false) }
            if let note = r["note"], !(note is String) { throw bad() }
        }
        for raw in links { let r = try object(raw,["id","eventId","transactionId","transferId","amountCents","occurrenceDate"]); _ = try string(r["id"]); _ = try string(r["eventId"]); let transaction = r["transactionId"] != nil && !(r["transactionId"] is NSNull), transfer = r["transferId"] != nil && !(r["transferId"] is NSNull); guard transaction != transfer else { throw bad() }; try optional(r["transactionId"]) { _ = try string($0) }; try optional(r["transferId"]) { _ = try string($0) }; try optional(r["amountCents"]) { try cents($0,positive:true) }; try optional(r["occurrenceDate"]) { try calendar($0,monthOnly:false) } }
        for raw in buckets { let r = try object(raw,["id","name","categoryIds","goalId","archived"]); _ = try string(r["id"]); _ = try string(r["name"]); let ids = try array(r["categoryIds"]).map { try string($0) }; guard Set(ids).count == ids.count else { throw bad() }; try optional(r["goalId"]) { _ = try string($0) }; if let archived = r["archived"] { try bool(archived) } }
        if !(envelopes["settings"] is NSNull) { let r = try object(envelopes["settings"],["fundingAccountIds","overdraft"]); let ids = try array(r["fundingAccountIds"]).map { try string($0) }; guard !ids.isEmpty, Set(ids).count == ids.count, let overdraft = r["overdraft"] as? String, ["reject","allowNegative"].contains(overdraft) else { throw bad() } }
        for raw in allocations { let r = try object(raw,["id","month","bucketId","amountCents"]); _ = try string(r["id"]); try calendar(r["month"],monthOnly:true); _ = try string(r["bucketId"]); try cents(r["amountCents"]) }
        for raw in refunds { let r = try object(raw,["id","expenseTransactionId","refundTransactionId","amountCents"]); _ = try string(r["id"]); _ = try string(r["expenseTransactionId"]); _ = try string(r["refundTransactionId"]); try cents(r["amountCents"],positive:true) }
        if let rawAnnotations = root["annotations"] {
            // Das Journal enthält kein Ledger: nur die Feldregeln, keine Buchungsreferenz.
            try NativeJSON.validateAnnotations(rawAnnotations, transactionIds: nil)
        }
        if let rawRules = root["importRules"] {
            try NativeJSON.validateImportRules(rawRules)
        }
        if let rawReceipts = root["receipts"] {
            // Das Journal enthält kein Ledger: nur die Feldregeln, keine Buchungsreferenz.
            try NativeJSON.validateReceipts(rawReceipts)
        }
        if let rawCatalog = root["catalog"] {
            try NativeJSON.validateCatalog(rawCatalog)
        }
        // Verteilungsmatrix: Ziele/Umschläge aus dem Kandidaten, Kategorie-/Wiederkehrend-Verweise nur im vollen Root.
        try NativeJSON.validateMatrix(root, full: false)
    }

    private func readSyncRepos() throws -> [String: [String: Any]] {
        guard let bytes = try read(syncURL) else { return [:] }
        let object = try JSONSerialization.jsonObject(with: bytes)
        guard let stored = object as? [String: Any] else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        if stored.keys.contains("repos") {
            guard Set(stored.keys) == ["version", "repos"],
                  let version = stored["version"] as? NSNumber,
                  CFGetTypeID(version) != CFBooleanGetTypeID(), version.doubleValue == 1,
                  let rawRepos = stored["repos"] as? [String: Any] else {
                throw NativeError.invalid("Ungültige Sync-Checkpoint-Version")
            }
            var repos: [String: [String: Any]] = [:]
            for (repo, rawEntry) in rawRepos {
                try Self.validateSyncRepo(repo)
                guard let entry = rawEntry as? [String: Any], entry["repo"] == nil,
                      entry["version"] != nil else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
                try Self.validateSyncState(entry.merging(["repo": repo]) { current, _ in current })
                repos[repo] = entry
            }
            return repos
        }
        // The native v1 file held one checkpoint with its repository inside the entry.
        try Self.validateSyncState(stored)
        let repo = stored["repo"] as! String
        var entry = stored
        entry.removeValue(forKey: "repo")
        entry["version"] = 1
        return [repo: entry]
    }

    private static func validateSyncRepo(_ repo: String) throws {
        guard repo.range(of: "^[A-Za-z0-9][A-Za-z0-9._-]{0,99}/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$", options: .regularExpression) != nil,
              !repo.split(separator: "/").contains("..") else {
            throw NativeError.invalid("Ungültiges Sync-Repository")
        }
    }

    private static func validateSyncState(_ state: [String: Any]) throws {
        let required: Set<String> = ["repo", "ledgerSha", "budgetSha", "ledgerHash", "budgetHash", "budgetRevision"]
        let keys = Set(state.keys)
        guard required.isSubset(of: keys),
              keys.subtracting(required).isSubset(of: ["version", "pendingBudget"]),
              (state["version"] == nil || (state["version"] is NSNumber &&
                CFGetTypeID(state["version"] as! NSNumber) != CFBooleanGetTypeID() &&
                (state["version"] as! NSNumber).doubleValue == 1)),
              (state["pendingBudget"] == nil || (state["pendingBudget"] is NSNumber &&
                CFGetTypeID(state["pendingBudget"] as! NSNumber) == CFBooleanGetTypeID())),
              let repo = state["repo"] as? String,
              let revision = state["budgetRevision"] as? NSNumber,
              CFGetTypeID(revision) != CFBooleanGetTypeID(), revision.int64Value >= 0,
              revision.doubleValue == Double(revision.int64Value),
              revision.doubleValue <= 9_007_199_254_740_991 else { throw NativeError.invalid("Ungültiger Sync-Checkpoint") }
        try validateSyncRepo(repo)
        for key in ["ledgerSha", "budgetSha", "ledgerHash", "budgetHash"] {
            if state[key] is NSNull { continue }
            guard let value = state[key] as? String, !value.isEmpty, value.count <= 256 else {
                throw NativeError.invalid("Ungültiger Sync-Checkpoint")
            }
        }
    }

    static func atomicWrite(_ bytes: Data, to destination: URL) throws {
        let folder = destination.deletingLastPathComponent()
        let temporary = folder.appendingPathComponent(".\(UUID().uuidString).tmp")
        let descriptor = open(temporary.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard descriptor >= 0 else { throw NativeError.io("Temporäre Datei konnte nicht erstellt werden") }
        var shouldRemove = true
        defer { close(descriptor); if shouldRemove { unlink(temporary.path) } }
        try bytes.withUnsafeBytes { raw in
            guard let pointer = raw.baseAddress else { return }
            var offset = 0
            while offset < raw.count {
                let written = write(descriptor, pointer.advanced(by: offset), raw.count - offset)
                if written < 0 && errno == EINTR { continue }
                guard written > 0 else { throw NativeError.io("Schreiben fehlgeschlagen") }
                offset += written
            }
        }
        // F_FULLFSYNC zwingt die Daten bis auf den Datenträger (fsync allein darf im
        // Laufwerkscache bleiben); Fallback fsync, wo F_FULLFSYNC nicht unterstützt wird.
        if fcntl(descriptor, F_FULLFSYNC) != 0 {
            guard fsync(descriptor) == 0 else { throw NativeError.io("Synchronisieren fehlgeschlagen") }
        }
        var metadata = stat()
        if lstat(destination.path, &metadata) == 0 && ((metadata.st_mode & S_IFMT) != S_IFREG || metadata.st_uid != getuid()) {
            throw NativeError.io("Zieldatei ist keine reguläre Datei")
        }
        guard rename(temporary.path, destination.path) == 0 else { throw NativeError.io("Atomarer Ersatz fehlgeschlagen") }
        shouldRemove = false
        // Die Datei ist ab hier ersetzt: ein Fehler beim Verzeichnis-Sync ist kein
        // Speicherfehler und wird nicht gemeldet (sonst sähe der Nutzer „Fehler“ bei gespeicherten Daten).
        let dirDescriptor = open(folder.path, O_RDONLY | O_DIRECTORY)
        if dirDescriptor >= 0 {
            _ = fsync(dirDescriptor)
            close(dirDescriptor)
        }
    }
}
