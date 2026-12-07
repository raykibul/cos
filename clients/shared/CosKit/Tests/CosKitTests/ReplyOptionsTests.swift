import Foundation
import Testing
@testable import CosKit

/// The same cases as the desktop's `domain/options.test.ts`.
@Suite struct ReplyOptionsTests {
    static let asked = [
        "Thanks. That unblocks a few things:",
        "",
        "1. **OTel:** check that a real prod instance has the `otel_enabled` row.",
        "2. **Deploy flake:** check that prod us-west1 picked up the release from",
        "   [Unseen memory chunks](https://example.com/pr/1).",
        "3. [OPAL-6794](https://example.com/OPAL-6794): confirm the IAM bindings.",
        "",
        "All three would be read-only. Which should I start? My pick is #1.",
    ].joined(separator: "\n")

    @Test func findsTheNumberedChoicesOfAMessageThatAsksWhichOne() {
        #expect(ReplyOption.options(in: Self.asked) == [
            ReplyOption(n: 1, title: "OTel"),
            ReplyOption(n: 2, title: "Deploy flake"),
            ReplyOption(n: 3, title: "OPAL-6794"),
        ])
    }

    @Test func leavesAListOfStepsAlone() {
        let plan = [
            "I've asked the lookup agent to get the stack running:",
            "",
            "1. Find which services are missing.",
            "2. Pull fresh images, and run `opal-cli up`.",
            "",
            "I'll report what was down.",
        ].joined(separator: "\n")
        #expect(ReplyOption.options(in: plan) == nil)
    }

    @Test func wantsAQuestionThatAsksYouToChoose() {
        #expect(ReplyOption.options(in: "Ready?\n\n1. One thing\n2. Another thing") == nil)
        // A yes or no under a list of what's left isn't a choice among its items.
        #expect(ReplyOption.options(in: "Three things are left:\n\n1. Merge\n2. Trust\n\nWant me to start on 2?") == nil)
        #expect(ReplyOption.options(in: "Which one first?\n\n1. One thing\n2. Another thing") == [
            ReplyOption(n: 1, title: "One thing"),
            ReplyOption(n: 2, title: "Another thing"),
        ])
    }

    @Test func wantsTwoToSixItemsCountedFromOne() {
        #expect(ReplyOption.options(in: "1. Only one\n\nWhich?") == nil)
        #expect(ReplyOption.options(in: "3. Three\n4. Four\n\nWhich?") == nil)
        let seven = (1...7).map { "\($0). Item \($0)" }.joined(separator: "\n")
        #expect(ReplyOption.options(in: "\(seven)\n\nWhich?") == nil)
    }

    @Test func takesTheLastListAndSkipsCode() {
        let text = [
            "1. Old one",
            "2. Old two",
            "",
            "```",
            "1. not a choice",
            "2. nor this",
            "```",
            "",
            "1) Ship it now",
            "2) Wait for the review: it lands tomorrow",
            "",
            "Which do you prefer?",
        ].joined(separator: "\n")
        #expect(ReplyOption.options(in: text) == [
            ReplyOption(n: 1, title: "Ship it now"),
            ReplyOption(n: 2, title: "Wait for the review"),
        ])
    }

    @Test func cutsALongTitleAtAWord() {
        let long = "1. Rewrite the whole ingestion pipeline around the new queue\n2. Keep it\n\nWhich?"
        #expect(ReplyOption.options(in: long)?.first?.title == "Rewrite the whole ingestion pipeline around…")
    }

    @Test func namesTheChoiceByNumberAndTitle() {
        #expect(ReplyOption(n: 2, title: "Deploy flake").message == "Go with 2: Deploy flake")
    }
}
