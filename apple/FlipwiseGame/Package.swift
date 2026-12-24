// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "FlipwiseGame",
    defaultLocalization: "en",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
    ],
    products: [
        .library(name: "FlipwiseGame", targets: ["FlipwiseGame"]),
    ],
    dependencies: [
        .package(path: "../Packages/FlipwiseCore"),
    ],
    targets: [
        .target(
            name: "FlipwiseGame",
            dependencies: [
                .product(name: "FlipwiseCore", package: "FlipwiseCore"),
            ],
            resources: [
                // Keep the folder so assets resolve as `Clay/<name>.webp` in Bundle.module.
                .copy("Resources/Clay"),
            ]
        ),
        .testTarget(
            name: "FlipwiseGameTests",
            dependencies: [
                "FlipwiseGame",
                .product(name: "FlipwiseCore", package: "FlipwiseCore"),
            ]
        ),
    ],
    swiftLanguageModes: [.v6]
)
