import CoreGraphics
import FlipwiseCore
import Testing
@testable import FlipwiseGame

@Suite("Clay assets")
struct ClayAssetTests {
    @Test("Every clay render ships in the bundle and decodes with ImageIO", arguments: ClayAsset.allCases)
    func decodes(asset: ClayAsset) throws {
        let loader = ClayImageLoader()
        #expect(loader.url(for: asset) != nil)
        let image = try #require(loader.cgImage(asset))
        #expect(image.width >= 240)
    }

    @Test func downsamplesForWidgets() throws {
        let image = try #require(ClayImageLoader().cgImage(.honeyIdle, maxPixelSize: 120))
        #expect(max(image.width, image.height) <= 120)
    }
}

@Suite("Catalog")
struct ClayCatalogTests {
    @Test func matchesTheWebCatalog() {
        let prices = Dictionary(uniqueKeysWithValues: ClayAccessory.all.map { ($0.id, $0.price) })
        #expect(prices == [
            "scarf-knit": 80, "bandana-star": 90, "bowtie": 100,
            "beret": 120, "goggles": 150, "crown-gold": 200,
        ])
        #expect(ClayAccessory.accessories(in: .neck).count == 3)
        #expect(ClayAccessory.accessories(in: .head).map(\.id) == ["beret", "crown-gold"])
        #expect(ClayAccessory.accessories(in: .face).map(\.id) == ["goggles"])
    }

    @Test(arguments: [
        ("bandana-red", "bandana-star"), ("collar-gold", "scarf-knit"), ("party-hat", "beret"),
        ("grad-cap", "crown-gold"), ("glasses", "goggles"),
    ])
    func resolvesRetiredIDs(legacy: String, current: String) {
        #expect(ClayAccessory.resolve(legacy)?.id == current)
    }

    @Test func ignoresLegacyFoodAndUnknownItems() {
        for id in ["bag", "bath", "kibble", "steak", "treat", ""] {
            #expect(ClayAccessory.resolve(id) == nil)
        }
    }

    @Test func readsWebAndNativeBreedIDs() {
        #expect(ClayBreed(id: "golden") == .honey)
        #expect(ClayBreed(id: "cocoa") == .mocha)
        #expect(ClayBreed(id: "spotty") == .pepper)
        #expect(ClayBreed(id: "Pepper") == .pepper)
        #expect(ClayBreed.allCases.map(\.ledgerID) == ["golden", "cocoa", "spotty"])
        #expect(ClayBreed(.mocha).coreBreed == .mocha)
    }

    @Test func readsSlotNames() {
        #expect(ClaySlot(slotKey: "eyewear") == .face)
        #expect(ClaySlot(slotKey: "face") == .face)
        #expect(ClaySlot(slotKey: "toy") == nil)
    }
}

@Suite("Model")
struct PuppyStageModelTests {
    @Test func canonicalizesOwnedAndEquippedIDs() {
        let model = PuppyStageModel(
            breed: .pepper,
            name: "  ",
            ownedAccessoryIDs: ["party-hat", "glasses"],
            equipped: [.neck: "party-hat"]
        )
        #expect(model.name == "Pepper")
        #expect(model.ownedAccessoryIDs == ["beret", "goggles"])
        // An accessory is placed by its own slot, whatever key it arrived under.
        #expect(model.equipped == [.head: "beret"])
    }

    @Test func sanitizesNamesLikeTheWeb() {
        #expect(PuppyStageModel.sanitizedName("  Biscuit \n", breed: .honey) == "Biscuit")
        #expect(PuppyStageModel.sanitizedName(String(repeating: "a", count: 60), breed: .honey).count == 40)
        #expect(PuppyStageModel.sanitizedName("", breed: .mocha) == "Mocha")
    }
}

@Suite("Layout")
struct ClayStageLayoutTests {
    @Test func phoneMatchesTheWebFormula() {
        let layout = ClayStageLayout(size: CGSize(width: 390, height: 700), isNight: false)
        #expect(layout.compact)
        #expect(abs(layout.side - 273) < 0.5) // min(304.2, 273, 360)
        #expect(abs(layout.center.x - 191.1) < 0.5)
        #expect(abs(layout.center.y - (700 - 89.7 - 136.5)) < 0.5)
    }

    @Test func wideStagesTrackTheCroppedRoom() {
        let layout = ClayStageLayout(size: CGSize(width: 1024, height: 768), isNight: false)
        #expect(!layout.compact)
        #expect(abs(layout.side - 491.52) < 0.5)
        #expect(abs(layout.center.x - 450.56) < 0.5)
        let night = ClayStageLayout(size: CGSize(width: 1024, height: 768), isNight: true)
        #expect(night.center.y > layout.center.y)
    }
}
