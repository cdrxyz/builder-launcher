// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "BuilderCore",
    platforms: [
        .iOS(.v17),
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "BuilderCore",
            targets: ["BuilderCore"]
        ),
    ],
    targets: [
        .target(
            name: "BuilderCore",
            path: "Sources/BuilderCore"
        ),
        .testTarget(
            name: "BuilderCoreTests",
            dependencies: ["BuilderCore"],
            path: "Tests/BuilderCoreTests"
        ),
    ]
)
