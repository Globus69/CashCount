// swift-tools-version: 5.9
import PackageDescription

// CashCountKit: die plattformneutrale Belegauswertung.
// Das Paket hat keine UI-Abhaengigkeit: der Mac-Host und spaeter die iOS-Huelle
// benutzen dieselbe Auswertung. API-Aufrufe laufen ausschliesslich hier in Swift.
let package = Package(
    name: "CashCountKit",
    platforms: [.macOS(.v12), .iOS(.v16)],
    products: [
        .library(name: "CashCountKit", targets: ["CashCountKit"]),
    ],
    targets: [
        .target(name: "CashCountKit", path: "Sources/CashCountKit"),
        .testTarget(name: "CashCountKitTests", dependencies: ["CashCountKit"], path: "Tests/CashCountKitTests"),
    ]
)
