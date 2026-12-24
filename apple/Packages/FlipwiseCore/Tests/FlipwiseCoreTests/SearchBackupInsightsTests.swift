import Foundation
import Testing
@testable import FlipwiseCore

@Suite("SearchParser, BackupService, MarkdownLatexTokenizer & InsightsEngine")
struct SearchBackupInsightsTests {
    // MARK: SearchParser

    @Test("SearchParser evaluates boolean logic, quotes, prefixes, wildcards, and flags")
    func searchParserGrammarAndMatching() throws {
        let cardTarget = SearchTarget(
            text: ["What is the \"Euler\" identity?", "e^{i\\pi} + 1 = 0"],
            deck: "Semester 1::Analysis 1::Complex Numbers",
            tags: ["math::complex", "core", "exam-prep"],
            states: [.review, .due, .flagged],
            flag: .red
        )
        let otherTarget = SearchTarget(
            text: ["Newton's second law"],
            deck: "Semester 1::Physics 1::Dynamics",
            tags: ["physics"],
            states: [.new, .suspended],
            flag: .none
        )

        // Quoted term with escaped quote & case-insensitive NFC matching.
        let q1 = try SearchParser.parse(#""\"euler\"" deck:"semester 1::analysis 1" tag:math is:due flag:red"#)
        #expect(q1.structured == true)
        #expect(q1.needsHistory == true)
        #expect(q1.matches(cardTarget) == true)
        #expect(q1.matches(otherTarget) == false)

        // OR + grouping + negation + wildcard tag.
        let q2 = try SearchParser.parse("(tag:exam* or tag:physics) -is:suspended")
        #expect(q2.matches(cardTarget) == true)
        #expect(q2.matches(otherTarget) == false)

        // Numeric flag and colour aliases.
        #expect(try SearchParser.parse("flag:1").matches(cardTarget) == true)
        #expect(try SearchParser.parse("flag:0").matches(otherTarget) == true)
        #expect(try SearchParser.parse("is:flagged").matches(cardTarget) == true)
        #expect(try SearchParser.parse("is:suspended").matches(otherTarget) == true)

        // Plain keyword search is unstructured.
        let plain = try SearchParser.parse("newton second")
        #expect(plain.structured == false)
        #expect(plain.needsHistory == false)
        #expect(plain.words == ["newton", "second"])
        #expect(plain.matches(otherTarget) == true)
    }

    @Test("SearchParser reports errors for invalid syntax")
    func searchParserErrors() {
        #expect(throws: SearchError.self) { _ = try SearchParser.parse("\"unclosed") }
        #expect(throws: SearchError.self) { _ = try SearchParser.parse("(missing") }
        #expect(throws: SearchError.self) { _ = try SearchParser.parse("extra)") }
        #expect(throws: SearchError.self) { _ = try SearchParser.parse("is:nonexistent") }
        #expect(throws: SearchError.self) { _ = try SearchParser.parse("flag:magenta") }
        let deep = String(repeating: "(", count: 70) + "a" + String(repeating: ")", count: 70)
        #expect(throws: SearchError.self) { _ = try SearchParser.parse(deep) }
    }

    // MARK: BackupService lossless JSON roundtrip

    @Test("BackupService performs lossless JSON roundtrip preserving extra web fields, media, notes, and puppy events")
    func backupServiceLosslessRoundtrip() throws {
        let extraMedia = Data([0, 1, 2, 127, 128, 254, 255])
        let cardObj: [String: JSONValue] = [
            "id": "anki:guid123:0",
            "stableId": "anki:guid123:0",
            "guid": "guid123",
            "ord": 0,
            "front": "Front <img src=\"fig.png\">",
            "back": "Back $x^2$",
            "tags": ["core", "unit1"],
            "fields": ["Front": "Front <img src=\"fig.png\">", "Back": "Back $x^2$"],
            "extra": ["customPlugin": ["nested": true]],
            "ankiSchedule": ["queue": 2, "due": 42],
        ]
        let pkg = ImportPackage(
            subjects: [[
                "id": "anki-Math",
                "name": "Math",
                "collectionLabel": "Sem 1",
                "lectures": [[
                    "id": "L1",
                    "title": "Limits",
                    "cards": [.object(cardObj)],
                ]],
            ]],
            media: ["fig.png": extraMedia],
            packageName: "BackupTest",
            revlog: [],
            warnings: ["sample warning"]
        )
        var ev = makeEvent("rev-1", card: "anki:guid123:0", subject: "anki-Math", lesson: "L1", rating: .good, at: vectorStart, duration: 3200, isNew: true)
        ev.scheduledDays = 4
        ev.anki = ["ivl": 4, "lastIvl": 0, "factor": 2500, "type": 0]

        var settings = UserSettings.default
        settings.requestRetention = 0.88
        settings.loadBalance = true
        settings.easyDays[.sun] = .minimum
        settings.themeMode = .black
        settings.accent = "purple"

        let note = NoteDocument.make(subjectId: "anki-Math", title: "Limits Notes", markdown: "# Limits\n\n$$\\lim_{x\\to 0} \\frac{\\sin x}{x} = 1$$", now: vectorStart)
        let puppyEvents: [PuppyEvent] = [
            .adopt(id: "p1", at: 1_767_605_400_000, breed: .pepper, name: "Pepper"),
            .purchase(id: "p2", at: 1_767_605_400_001, itemId: "scarf-knit", itemKind: .cosmetic, price: 80),
            .equip(id: "p3", at: 1_767_605_400_002, slot: .neck, itemId: "scarf-knit"),
        ]
        let demoStudy: JSONValue = [
            "courses": ["robotics": ["newPerDay": 15, "preset": "medium"]],
            "lectures": [:],
            "readLectures": ["robotics/l1": true],
        ]

        let original = LibraryBackup(
            data: pkg,
            events: [ev],
            settings: settings,
            showDemo: false,
            demoStudy: demoStudy,
            sources: [note],
            puppyEvents: puppyEvents
        )

        let encoded = BackupService.encode(original)
        let decoded = try BackupService.decode(encoded)
        let reEncoded = BackupService.encode(decoded)

        #expect(encoded == reEncoded)
        #expect(decoded.data?.media["fig.png"] == extraMedia)
        #expect(decoded.data?.subjects.first?["lectures"]?.arrayValue?.first?["cards"]?.arrayValue?.first?["extra"]?["customPlugin"]?["nested"]?.boolValue == true)
        #expect(decoded.events == [ev])
        #expect(decoded.settings.requestRetention == 0.88)
        #expect(decoded.settings.easyDays[.sun] == .minimum)
        #expect(decoded.settings.themeMode == .black)
        #expect(decoded.showDemo == false)
        #expect(decoded.sources.first?.markdown == note.markdown)
        #expect(decoded.puppyEvents == puppyEvents)

        // Reject invalid payloads.
        #expect(throws: BackupError.self) { _ = try BackupService.decode(Data("{}".utf8)) }
        #expect(throws: BackupError.self) { _ = try BackupService.decode(Data("not json".utf8)) }
    }

    @Test("FlipwiseStore exportBackup / importBackup roundtrip restores full state")
    @MainActor
    func storeBackupRoundtrip() throws {
        let clock = TestClock()
        let source = try FlipwiseStore.inMemory(calendar: utc, clock: { clock.now() })
        let sub = try source.createSubject(name: "Algorithms")
        let deck = try source.createDeck(name: "Graphs", subjectId: sub.id)
        let card = try source.createCard(deckId: deck.id, front: "BFS complexity?", back: "$O(V + E)$", tags: ["cs::graphs"])
        _ = try source.createNote(title: "Graph Notes", subject: sub.id, markdown: "## BFS\nUses a queue.")
        try source.updateSettings { $0.requestRetention = 0.93; $0.accent = "indigo" }
        try source.adoptPuppy(breed: .mocha, name: "Cocoa")
        _ = try source.recordReview(cardId: card.id, rating: .easy, durationMs: 1400)

        let backupData = source.exportBackup()

        let target = try FlipwiseStore.inMemory(calendar: utc, clock: { clock.now() })
        _ = try target.importBackup(backupData, replaceExisting: true)

        #expect(target.subjects.count == 1)
        #expect(target.subjects.first?.name == "Algorithms")
        #expect(target.decks.count == 1)
        #expect(target.cards.count == 1)
        #expect(target.cards.first?.state == .review)
        #expect(target.cards.first?.reps == 1)
        #expect(target.notes.count == 1)
        #expect(target.settings.requestRetention == 0.93)
        #expect(target.settings.accent == "indigo")
        #expect(target.puppy.isAdopted == true)
        #expect(target.puppy.breed == .mocha)
        #expect(target.puppy.name == "Cocoa")
        #expect(target.puppy.totalPawsEarned == source.puppy.totalPawsEarned)
    }

    // MARK: MarkdownLatexTokenizer

    @Test("MarkdownLatexTokenizer parses headings, emphasis, lists, links, blockquotes, and breaks")
    func markdownBlockAndInlineTokens() {
        let tokenizer = MarkdownLatexTokenizer()
        let md = """
        # Heading **One**

        Paragraph with **bold**, *italic*, ***both***, `code`, snake_case_var, and [Flipwise](https://flipwise.app).

        - First *item*
        - Second item

        2. Ordered two
        3. Ordered three

        > Quoted line

        ---
        """
        let blocks = tokenizer.tokenize(md)
        #expect(blocks.count == 6)

        #expect(blocks[0] == .heading(level: 1, inlines: [.text("Heading "), .bold([.text("One")])]))
        #expect(blocks[1] == .paragraph([
            .text("Paragraph with "),
            .bold([.text("bold")]),
            .text(", "),
            .italic([.text("italic")]),
            .text(", "),
            .boldItalic([.text("both")]),
            .text(", "),
            .inlineCode("code"),
            .text(", snake_case_var, and "),
            .link(label: [.text("Flipwise")], url: "https://flipwise.app"),
            .text("."),
        ]))
        #expect(blocks[2] == .bulletList([
            [.text("First "), .italic([.text("item")])],
            [.text("Second item")],
        ]))
        #expect(blocks[3] == .orderedList(start: 2, items: [
            [.text("Ordered two")],
            [.text("Ordered three")],
        ]))
        #expect(blocks[4] == .blockquote([.paragraph([.text("Quoted line")])]))
        #expect(blocks[5] == .thematicBreak)
    }

    @Test("MarkdownLatexTokenizer parses inline/block LaTeX, fenced code blocks, and Anki clozes")
    func latexCodeAndClozeTokens() {
        let tokenizer = MarkdownLatexTokenizer()
        let md = """
        Inline $E = mc^2$ and MathJax \\(A \\wedge B\\), but price $5 and $10 stays text.

        $$
        \\int_0^1 x^2\\,dx = \\frac{1}{3}
        $$

        ```swift
        // $not_math$ and {{c1::not_cloze}}
        let x = 42
        ```

        The capital of France is {{c1::Paris::city}} and half is {{c2::$\\frac{1}{2}$::fraction}}.
        """

        let blocks = tokenizer.tokenize(md)
        #expect(blocks.count == 4)

        // Paragraph 1: inline math + currency guard
        #expect(blocks[0] == .paragraph([
            .text("Inline "),
            .inlineMath("E = mc^2"),
            .text(" and MathJax "),
            .inlineMath("A \\wedge B"),
            .text(", but price $5 and $10 stays text."),
        ]))

        // Block math
        #expect(blocks[1] == .blockMath("\\int_0^1 x^2\\,dx = \\frac{1}{3}"))

        // Fenced code block preserves raw text
        #expect(blocks[2] == .codeBlock(language: "swift", code: "// $not_math$ and {{c1::not_cloze}}\nlet x = 42"))

        // Anki cloze deletions including nested LaTeX braces
        #expect(blocks[3] == .paragraph([
            .text("The capital of France is "),
            .cloze(ClozeDeletion(index: 1, answer: "Paris", hint: "city")),
            .text(" and half is "),
            .cloze(ClozeDeletion(index: 2, answer: "$\\frac{1}{2}$", hint: "fraction")),
            .text("."),
        ]))

        // extractClozes ignores clozes inside fenced code blocks
        let clozes = tokenizer.extractClozes(md)
        #expect(clozes == [
            ClozeDeletion(index: 1, answer: "Paris", hint: "city"),
            ClozeDeletion(index: 2, answer: "$\\frac{1}{2}$", hint: "fraction"),
        ])

        // Single-line block math \[ ... \] and $$ ... $$
        #expect(tokenizer.tokenize("$$a^2 + b^2 = c^2$$") == [.blockMath("a^2 + b^2 = c^2")])
        #expect(tokenizer.tokenize("\\[\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}\\]") == [.blockMath("\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}")])
    }

    // MARK: InsightsEngine

    @Test("InsightsEngine computes study-day rollover, streaks, mastery, retention, leeches, and forecast")
    func insightsMetrics() {
        // 2026-01-05 03:30 UTC belongs to study day 2026-01-04 (before 04:00 rollover).
        let beforeRollover = JS.date(fromISO: "2026-01-05T03:30:00.000Z")!
        let day5 = JS.date(fromISO: "2026-01-05T10:00:00.000Z")!
        let day6 = JS.date(fromISO: "2026-01-06T10:00:00.000Z")!

        let events = [
            makeEvent("e1", card: "c1", rating: .easy, at: beforeRollover, duration: 2000, isNew: true),
            makeEvent("e2", card: "c1", rating: .good, at: day5, duration: 3000),
            makeEvent("e3", card: "c2", rating: .again, at: day5, duration: 1500, isNew: true),
            makeEvent("e4", card: "c1", rating: .easy, at: day6, duration: 2500),
        ]

        let byDay = InsightsEngine.aggregateByDay(events, calendar: utc)
        #expect(byDay["2026-01-04"]?.cardsStudied == 1)
        #expect(byDay["2026-01-05"]?.cardsStudied == 2)
        #expect(byDay["2026-01-05"]?.mistakes == 1)
        #expect(byDay["2026-01-06"]?.cardsStudied == 1)

        // 3-day consecutive streak on 2026-01-06.
        let streakToday = InsightsEngine.streak(byDay, todayKey: "2026-01-06")
        #expect(streakToday.current == 3)
        #expect(streakToday.longest == 3)
        #expect(streakToday.activeToday == true)

        // Still alive on 2026-01-07 before studying, broken on 2026-01-08.
        let streakNext = InsightsEngine.streak(byDay, todayKey: "2026-01-07")
        #expect(streakNext.current == 3)
        #expect(streakNext.activeToday == false)
        #expect(InsightsEngine.streak(byDay, todayKey: "2026-01-08").current == 0)

        // Heatmap levels.
        #expect(InsightsEngine.heatmapLevel(0) == 0)
        #expect(InsightsEngine.heatmapLevel(1) == 1)
        #expect(InsightsEngine.heatmapLevel(15) == 2)
        #expect(InsightsEngine.heatmapLevel(30) == 3)
        #expect(InsightsEngine.heatmapLevel(50) == 4)

        // Mastery: c1 latest = easy (1.0), c2 latest = again (0.0) -> avg 0.5 -> "Shaky".
        let mastery = InsightsEngine.mastery(events, cardIds: ["c1", "c2"])
        #expect(mastery.score == 0.5)
        #expect(mastery.label == "Shaky")
        #expect(InsightsEngine.mastery(events, cardIds: ["c1"]).label == "Aced")

        // Retention & forecast & leeches.
        let sched = FSRSScheduler(calendar: utc)
        let replay = sched.replay(events)
        let retention = InsightsEngine.retention(replay.logs, calendar: utc)
        #expect(retention == 1.0) // e4 was in review state (after e1 easy) and passed

        let leechCard = Card(id: "leech-1", deckId: "s1/l1", front: "F", back: "B", lapses: 9)
        let normalCard = Card(id: "c1", deckId: "s1/l1", front: "F", back: "B", lapses: 1)
        #expect(InsightsEngine.leeches([normalCard, leechCard]) == ["leech-1"])

        let metrics = InsightsEngine.metrics(
            events: events,
            logs: replay.logs,
            cards: [normalCard, leechCard],
            states: replay.states,
            dueToday: 1,
            now: day6,
            calendar: utc
        )
        #expect(metrics.currentStreak == 3)
        #expect(metrics.totalReviewedToday == 1)
        #expect(metrics.dailyActivity.count == 14)
        #expect(metrics.last7Days.count == 7)
        #expect(metrics.forecastNext7Days.count == 7)
        #expect(metrics.leechCardIds == ["leech-1"])
    }
}
