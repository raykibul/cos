import CosKit
import Foundation
import Testing
@testable import Cos

@Suite struct ChatScrollTests {
    private func extent(offset: CGFloat, content: CGFloat = 2_000, container: CGFloat = 800, insetBottom: CGFloat = 100) -> ChatScroll.Extent {
        ChatScroll.Extent(offset: offset, content: content, container: container, insetBottom: insetBottom)
    }

    @Test func theEndIsWhereTheLastRowSitsAboveTheComposer() {
        #expect(extent(offset: 0).end == 1_300)
        // The keyboard makes the bottom inset larger, and the end further.
        #expect(extent(offset: 0, insetBottom: 440).end == 1_640)
    }

    @Test func readingTheEndAllowsALittleSlack() {
        #expect(extent(offset: 1_300).isAtEnd)
        #expect(extent(offset: 1_300 - ChatScroll.slack).isAtEnd)
        #expect(!extent(offset: 1_300 - ChatScroll.slack - 1).isAtEnd)
        #expect(!extent(offset: 0).isAtEnd)
    }

    @Test func aChatThatFitsIsAlwaysAtItsEnd() {
        let short = extent(offset: -60, content: 300)
        #expect(short.end <= 0)
        #expect(short.isAtEnd)
    }

    @Test func scrollingAloneIsNotAChangeOfExtent() {
        #expect(extent(offset: 0) == extent(offset: 900))
        #expect(extent(offset: 0) != extent(offset: 0, insetBottom: 440))
        #expect(extent(offset: 0) != extent(offset: 0, content: 2_040))
    }
}

@MainActor
@Suite struct ToolRowTests {
    @Test func aCosToolThatNamesOnlyAnAgentSaysWhichOne() async {
        let session = await liveSession()
        defer { session.stop() }
        let chat = Chat(projectId: 1, session: session)
        await chat.load()

        let read = ToolCall(name: "mcp__cos__agent_read", summary: #"{"agent_id":7}"#, agentId: 7)
        #expect(chat.detail(of: read) == session.agent(id: 7)?.title)
        #expect(chat.detail(of: read) != "")
        // An agent that is gone leaves the row with its words alone.
        #expect(chat.detail(of: ToolCall(name: "mcp__cos__agent_read", summary: #"{"agent_id":999}"#, agentId: 999)) == "")
        #expect(chat.detail(of: ToolCall(name: "Bash", summary: "npm test")) == "npm test")
    }
}
