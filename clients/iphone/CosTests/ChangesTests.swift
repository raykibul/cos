import CosKit
import Foundation
import Testing
@testable import Cos

@MainActor
@Suite struct ChangesTests {
    @Test func listsWhatAWorkspaceChanged() async {
        let session = await liveSession()
        defer { session.stop() }
        let model = ChangesModel(workspaceId: 3, session: session)

        await model.load()

        #expect(model.changes?.files.map(\.path) == [
            "docs/timeout.png", "src/auth/legacy.ts", "src/auth/session.test.ts", "src/auth/session.ts", "src/auth/sign-in.ts",
        ])
        #expect(model.summary == "5 files · +17 −7 against origin/main")
        #expect(model.changes?.files[0].counts == "binary")
        #expect(model.changes?.files[0].statusWord == "new")
        #expect(model.changes?.files[3].counts == "+7 −2")
        #expect(model.error == nil)
    }

    @Test func saysSoWhenNothingChanged() async {
        let session = await liveSession()
        defer { session.stop() }
        let model = ChangesModel(workspaceId: 5, session: session)

        await model.load()

        #expect(model.changes?.files.isEmpty == true)
        #expect(model.summary == "Nothing differs from origin/main.")
    }

    @Test func keepsTheListWhenAReadFails() async {
        let fake = FakeCos(replyDelay: nil)
        let session = await liveSession(fake)
        defer { session.stop() }
        let model = ChangesModel(workspaceId: 3, session: session)
        await model.load()

        await fake.setRefusal(.devicePending)
        await model.load()

        #expect(model.changes?.files.count == 5)
        #expect(model.error?.contains("waiting for approval") == true)
    }

    @Test func readsAFilesDiffAsRows() async {
        let fake = FakeCos(replyDelay: nil)
        let session = await liveSession(fake)
        defer { session.stop() }
        let model = FileDiffModel(workspaceId: 3, path: "src/auth/session.ts", session: session)

        await model.load()

        #expect(model.file?.status == .modified)
        #expect(model.rows?.first == .hunk("export async function refresh(session: Session): Promise<Session> {"))
        #expect(model.rows?.contains(.added(new: 47, text: "const REFRESH_MARGIN_MS = 60_000;")) == true)
        #expect(model.rows?.contains(.removed(old: 13, text: "  if (session.expiresAt > now) {")) == true)
        #expect(await fake.calls.contains("GET /v1/workspaces/3/changes/diff?path=src/auth/session.ts"))

        let gone = FileDiffModel(workspaceId: 3, path: "README.md", session: session)
        await gone.load()
        #expect(gone.rows == nil)
        #expect(gone.error == "README.md hasn't changed in workspace 3")
    }

    @Test func opensFromALaunchArgument() {
        let navigator = Navigator()
        navigator.apply(screen: "diff")
        #expect(navigator.chiefs.last == .diff(workspaceId: 3, path: "src/auth/session.ts"))
        navigator.forget(agentId: 7, workspaceId: 3)
        #expect(navigator.chiefs == [.chief(projectId: 1)])
    }
}
