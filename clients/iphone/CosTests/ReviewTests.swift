import CosKit
import Foundation
import Testing
@testable import Cos

/// The home screen's sections, a chat's folded steps, quick replies and
/// stop button, an approval's note, and reviewing changes file by file.
@MainActor
@Suite struct ReviewTests {
    // MARK: Home and the chief's strip

    @Test func listsTheSessionsWorkingNowNewestFirst() async {
        let session = await liveSession()
        defer { session.stop() }

        #expect(session.runningSessions.map(\.id) == [10, 7])
        #expect(!session.runningSessions.contains { $0.role == .staff })
    }

    @Test func aChiefsStripPutsTheSessionsThatNeedYouFirst() async {
        let session = await liveSession()
        defer { session.stop() }

        let live = session.liveSessions(inProject: 1)

        #expect(live.first?.id == 8)
        #expect(live.dropFirst().allSatisfy { $0.state.isBusy })
        // Idle and exited sessions stay out of it.
        #expect(!live.contains { $0.id == 13 || $0.id == 14 })
    }

    @Test func sumsUpWhatElseWaits() async {
        let session = await liveSession()
        defer { session.stop() }

        #expect(session.waiting.summary == "1 approval · 1 trust dialog · 1 login")
        #expect(Array(session.waiting.dropFirst()).summary == "1 trust dialog · 1 login")
    }

    // MARK: Approvals

    @Test func aDenialCarriesYourNote() async throws {
        let fake = FakeCos(replyDelay: nil)
        let session = await liveSession(fake)
        defer { session.stop() }
        let approval = try #require(session.approvals.first { $0.id == 12 })

        try await session.decide(approval, .deny, message: "  Write the helper by hand.\n")

        let denied = try await fake.approvals(state: .denied)
        #expect(denied.first?.message == "Write the helper by hand.")
        #expect(!session.approvals.contains { $0.id == 12 })
    }

    @Test func anEmptyNoteIsNoNote() async throws {
        let fake = FakeCos(replyDelay: nil)
        let session = await liveSession(fake)
        defer { session.stop() }
        let approval = try #require(session.approvals.first { $0.id == 12 })

        try await session.decide(approval, .deny, message: "   ")

        #expect(try await fake.approvals(state: .denied).first?.message == nil)
    }

    // MARK: Folded steps

    @Test func foldsALongRunOfToolCallsIntoOneRow() async {
        let session = await liveSession()
        defer { session.stop() }
        let chat = Chat(agentId: 7, session: session)

        await chat.load()

        let folded = chat.rows.compactMap { row -> [TranscriptMessage]? in
            if case .steps(let messages) = row { messages } else { nil }
        }
        #expect(folded.count == 1)
        #expect(folded.first?.count == 5)
        #expect(Chat.stepsSummary(folded.first ?? []) == "searched once, read 3 files, ran 1 command")
        #expect(Chat.stepsDuration(folded.first ?? []) != nil)
        // A lone call between two messages stays a row of its own.
        #expect(chat.rows.contains { if case .tool = $0 { true } else { false } })
    }

    @Test func leavesAShortRunAsItsRows() {
        let calls = (1...2).map { TranscriptMessage(n: $0, role: .assistant, kind: .tool, tool: ToolCall(name: "Read", summary: "a\($0).ts"), tsMs: 0) }
        let rows = Chat.folded(calls.map { .tool($0) })

        #expect(rows.count == 2)
    }

    @Test func namesTheBusiestKindsWhenARunDidManyThings() {
        let names = ["Read", "Read", "Read", "Edit", "Edit", "Bash", "Grep", "WebFetch"]
        let calls = names.enumerated().map { index, name in
            TranscriptMessage(n: index + 1, role: .assistant, kind: .tool, tool: ToolCall(name: name, summary: "f\(index)"), tsMs: 0)
        }

        #expect(Chat.stepsSummary(calls) == "read 3 files, edited 2 files, ran 1 command, more")
    }

    // MARK: Quick replies and stopping a turn

    @Test func offersTheChoicesTheLastMessageEndsOn() async {
        let session = await liveSession()
        defer { session.stop() }
        let chat = Chat(projectId: 1, session: session)
        await chat.load()

        #expect(chat.offeredOptions?.map(\.title) == ["Allow the install", "Write the helper by hand", "Leave it for now"])

        let before = chat.messages.count
        if let second = chat.offeredOptions?.dropFirst().first { await chat.pick(second) }

        #expect(await eventually { chat.messages.count > before })
        #expect(chat.messages.contains { $0.role == .user && $0.text == "Go with 2: Write the helper by hand" })
        // Answered: the buttons are gone.
        #expect(chat.offeredOptions == nil)
    }

    @Test func offersNothingWhenTheLastMessageAsksNothing() async {
        let session = await liveSession()
        defer { session.stop() }
        let chat = Chat(agentId: 13, session: session)

        await chat.load()

        #expect(chat.offeredOptions == nil)
    }

    @Test func stopsATurnWithEscWhileClaudeWorksAndTheBoxIsEmpty() async {
        let fake = FakeCos(replyDelay: nil)
        let session = await liveSession(fake)
        defer { session.stop() }
        let chat = Chat(agentId: 7, session: session)
        await chat.load()

        #expect(chat.canInterrupt)
        chat.draft = "one more thing"
        #expect(!chat.canInterrupt)
        chat.draft = ""

        await chat.interrupt()

        #expect(await fake.keys[7] == [0x1B])
        #expect(chat.error == nil)
    }

    @Test func anIdleSessionHasNothingToStop() async {
        let session = await liveSession()
        defer { session.stop() }
        let chat = Chat(agentId: 13, session: session)

        await chat.load()

        #expect(!chat.canInterrupt)
    }

    @Test func countsWhatArrivedSinceYouScrolledAway() {
        #expect(ChatScroll.fresh(count: 12, whenLeft: 9) == 3)
        #expect(ChatScroll.fresh(count: 9, whenLeft: 9) == 0)
        // Rows can go too, when a pending message is confirmed.
        #expect(ChatScroll.fresh(count: 8, whenLeft: 9) == 0)
    }

    // MARK: Reviewing changes

    @Test func saysHowMuchAWorkspaceChanged() async {
        let session = await liveSession()
        defer { session.stop() }
        let changed = ChangesModel(workspaceId: 3, session: session)
        let one = ChangesModel(workspaceId: 4, session: session)
        let none = ChangesModel(workspaceId: 5, session: session)

        await changed.load()
        await one.load()
        await none.load()

        #expect(changed.changedLabel == "5 files changed")
        #expect(one.changedLabel == "1 file changed")
        #expect(none.changedLabel == nil)
    }

    @Test func stepsThroughTheFilesInOrder() async throws {
        let session = await liveSession()
        defer { session.stop() }
        let model = ChangesModel(workspaceId: 3, session: session)
        await model.load()
        let changes = try #require(model.changes)

        #expect(changes.position(of: "src/auth/session.ts") == "4 of 5")
        #expect(changes.file(after: "src/auth/session.ts")?.path == "src/auth/sign-in.ts")
        #expect(changes.file(before: "src/auth/session.ts")?.path == "src/auth/session.test.ts")
        #expect(changes.file(after: "src/auth/sign-in.ts") == nil)
        #expect(changes.file(before: "docs/timeout.png") == nil)
        #expect(changes.position(of: "nowhere.ts") == nil)
    }

    @Test func opensAnotherFilesDiffInPlace() async {
        let session = await liveSession()
        defer { session.stop() }
        let diff = FileDiffModel(workspaceId: 3, path: "src/auth/session.ts", session: session)
        await diff.load()
        let first = diff.rows

        await diff.open("src/auth/sign-in.ts")

        #expect(diff.path == "src/auth/sign-in.ts")
        #expect(diff.rows != nil)
        #expect(diff.rows != first)
    }

    @Test func remembersTheFilesYouViewedUntilTheyChange() {
        let defaults = scratchDefaults()
        let host = UUID()
        let file = ChangedFile(path: "src/auth/session.ts", status: .modified, added: 7, removed: 2)
        let other = ChangedFile(path: "src/auth/sign-in.ts", status: .modified, added: 1, removed: 1)
        let marks = ViewedFiles(hostId: host, workspaceId: 3, defaults: defaults)

        marks.set(file, viewed: true)

        #expect(marks.isViewed(file))
        #expect(!marks.isViewed(other))
        #expect(marks.count(in: [file, other]) == 1)
        // Kept across launches, per workspace.
        #expect(ViewedFiles(hostId: host, workspaceId: 3, defaults: defaults).isViewed(file))
        #expect(!ViewedFiles(hostId: host, workspaceId: 4, defaults: defaults).isViewed(file))
        // Claude edited it again: it wants another look.
        var edited = file
        edited.added = 9
        #expect(!marks.isViewed(edited))

        marks.set(file, viewed: false)
        #expect(!marks.isViewed(file))
        #expect(!ViewedFiles(hostId: host, workspaceId: 3, defaults: defaults).isViewed(file))
    }

    @Test func draftsAQuestionAboutALine() {
        #expect(DiffRow.added(new: 14, text: "  return session;").line?.number == 14)
        #expect(DiffRow.removed(old: 13, text: "x").line?.removed == true)
        #expect(
            DiffRow.question(path: "src/auth/session.ts", line: (number: 14, text: "  return session;", removed: false))
                == "About `src/auth/session.ts`, line 14:\n\n> `return session;`\n\n"
        )
        #expect(
            DiffRow.question(path: "a.ts", line: (number: 3, text: "old()", removed: true))
                == "About `a.ts`, the line removed at 3:\n\n> `old()`\n\n"
        )
    }

    @Test func askingAboutALineGoesBackToItsSessionWithADraft() {
        let navigator = Navigator()
        navigator.chiefs = [.chief(projectId: 1), .session(agentId: 7), .changes(workspaceId: 3), .diff(workspaceId: 3, path: "a.ts")]

        navigator.ask(agentId: 7, text: "About `a.ts`, line 3:")

        #expect(navigator.chiefs == [.chief(projectId: 1), .session(agentId: 7)])
        #expect(navigator.drafts[7] == "About `a.ts`, line 3:")

        // From a workspace's changes, with no chat open yet: it opens one.
        navigator.chiefs = [.chiefInfo(projectId: 1), .workspace(id: 3), .changes(workspaceId: 3)]
        navigator.ask(agentId: 13, text: "Why?")
        #expect(navigator.chiefs.last == .session(agentId: 13))
    }

    @Test func asksTheWorkspacesLiveSession() async {
        let session = await liveSession()
        defer { session.stop() }

        // Lisbon has a working session and an idle one.
        #expect(session.sessionToAsk(inWorkspace: 3)?.state.isAlive == true)
        #expect(session.sessionToAsk(inWorkspace: 999) == nil)
    }
}
