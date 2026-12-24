// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FlipwiseCore",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
    ],
    products: [
        .library(name: "FlipwiseCore", targets: ["FlipwiseCore"]),
    ],
    targets: [
        // Apple platforms use the SDK's `SQLite3` module. This shim only exists so the package can
        // also be type-checked and unit-tested with a Linux toolchain (needs libsqlite3 headers).
        .systemLibrary(
            name: "CSQLite3",
            path: "Sources/CSQLite3"
        ),
        .target(
            name: "FlipwiseCore",
            dependencies: [
                .target(name: "CSQLite3", condition: .when(platforms: [.linux])),
            ],
            resources: [
                .copy("Resources/Starter"),
            ],
            swiftSettings: [
                .swiftLanguageMode(.v6),
            ]
        ),
        .testTarget(
            name: "FlipwiseCoreTests",
            dependencies: ["FlipwiseCore"],
            resources: [
                .copy("Fixtures"),
            ],
            swiftSettings: [
                .swiftLanguageMode(.v6),
            ]
        ),
    ]
)
