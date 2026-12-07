import Foundation
import Testing
@testable import CosKit

/// Payloads in the shape of "Changes" in docs/daemon.md.
enum ChangesSamples {
    static let session = #"{"path":"src/auth/session.ts","old_path":null,"status":"modified","added":7,"removed":2}"#
    static let signIn = #"{"path":"src/auth/sign-in.ts","old_path":"src/auth/login.ts","status":"renamed","added":1,"removed":1}"#
    static let screenshot = #"{"path":"docs/login.png","old_path":null,"status":"untracked","added":null,"removed":null}"#
    static let changes = #"{"base":"3f2c9a1e5b7d4c8f0a6e2b9d1c3f5a7e9b0d2c4f","base_ref":"origin/main","branch":"cos/lisbon","files":[\#(screenshot),\#(session),\#(signIn)],"added":8,"removed":3,"truncated":false}"#
    static let diffText = "diff --git a/src/auth/session.ts b/src/auth/session.ts\nindex 3f2c9a1..8d4e0b7 100644\n--- a/src/auth/session.ts\n+++ b/src/auth/session.ts\n@@ -12,3 +12,4 @@ export async function refresh() {\n   const now = Date.now();\n-  if (expired) {\n+  // Refresh early.\n+  if (soon) {\n     return session;\n"
    static var diff: String {
        let text = String(decoding: try! JSONEncoder().encode(diffText), as: UTF8.self)
        return #"{"path":"src/auth/session.ts","old_path":null,"status":"modified","added":2,"removed":1,"diff":\#(text),"truncated":true}"#
    }
}

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try JSONDecoder.cos().decode(type, from: Data(json.utf8))
}

@Suite struct ChangesModelTests {
    @Test func decodesAWorkspacesChanges() throws {
        let changes = try decode(WorkspaceChanges.self, ChangesSamples.changes)
        #expect(changes.baseRef == "origin/main")
        #expect(changes.baseName == "origin/main")
        #expect(changes.branch == "cos/lisbon")
        #expect(changes.files.map(\.path) == ["docs/login.png", "src/auth/session.ts", "src/auth/sign-in.ts"])
        #expect(changes.added == 8 && changes.removed == 3)
        #expect(!changes.truncated)

        let renamed = changes.files[2]
        #expect(renamed.status == .renamed)
        #expect(renamed.oldPath == "src/auth/login.ts")
        #expect(renamed.name == "sign-in.ts" && renamed.folder == "src/auth/")
        #expect(changes.files[0].isBinary && changes.files[0].status == .untracked)
        #expect(!changes.files[1].isBinary)
    }

    @Test func toleratesWhatANewerOrOlderDaemonSends() throws {
        let changes = try decode(WorkspaceChanges.self, #"{"base":"3f2c9a1e5b7d","files":[{"path":"a.rs","status":"copied","added":"3"},{"status":"modified"}]}"#)
        // A file without its path is dropped; the totals come from the rest.
        #expect(changes.files.map(\.path) == ["a.rs"])
        #expect(changes.files[0].status.rawValue == "copied")
        #expect(changes.added == 3 && changes.removed == 0)
        #expect(changes.baseName == "3f2c9a1")
        #expect(changes.files[0].name == "a.rs" && changes.files[0].folder == "")
    }

    @Test func decodesAFilesDiff() throws {
        let diff = try decode(FileDiff.self, ChangesSamples.diff)
        #expect(diff.file.path == "src/auth/session.ts")
        #expect(diff.file.added == 2)
        #expect(diff.truncated)
        #expect(diff.rows == [
            .hunk("export async function refresh() {"),
            .context(old: 12, new: 12, text: "  const now = Date.now();"),
            .removed(old: 13, text: "  if (expired) {"),
            .added(new: 13, text: "  // Refresh early."),
            .added(new: 14, text: "  if (soon) {"),
            .context(old: 14, new: 15, text: "    return session;"),
        ])
    }
}

@Suite struct DiffRowTests {
    @Test func startsEachHunkAtItsOwnLines() {
        let rows = DiffRow.rows(of: "@@ -1 +1 @@\n-a\n+b\n@@ -40,2 +40,3 @@\n x\n+y\n")
        #expect(rows.last == .added(new: 41, text: "y"))
        #expect(rows.filter { $0 == .hunk("") }.count == 2)
    }

    @Test func keepsWhatGitSaysInWords() {
        #expect(DiffRow.rows(of: "diff --git a/x.png b/x.png\nnew file mode 100644\nBinary files /dev/null and b/x.png differ\n") == [.note("Binary file")])
        #expect(DiffRow.rows(of: "@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n").last == .note("No newline at end of file"))
    }

    @Test func keepsAnEmptyLineOfTheFile() {
        #expect(DiffRow.rows(of: "@@ -1,2 +1,2 @@\n \n-a\n+b\n")[1] == .context(old: 1, new: 1, text: ""))
        #expect(DiffRow.rows(of: "").isEmpty)
    }
}

@Suite(.serialized) struct ChangesClientTests {
    @Test func asksForTheChangesAndAFilesDiff() async throws {
        let server = try FakeDaemon { request in
            switch (request.method, request.path) {
            case ("GET", "/v1/workspaces/3/changes"): .json(200, ChangesSamples.changes)
            case ("GET", "/v1/workspaces/3/changes/diff?path=src%2Fauth%2Fsession.ts"): .json(200, ChangesSamples.diff)
            case ("GET", "/v1/workspaces/3/changes/diff?path=a%20b%26c.txt"): .json(404, #"{"error":"a b&c.txt hasn't changed in lisbon"}"#)
            default: .json(404, #"{"error":"unexpected"}"#)
            }
        }
        defer { server.stop() }
        let client = CosClient(socketPath: server.socketPath)

        #expect(try await client.workspaceChanges(id: 3).files.count == 3)
        #expect(try await client.workspaceDiff(id: 3, path: "src/auth/session.ts").rows.count == 6)
        await #expect(throws: CosError.notFound("a b&c.txt hasn't changed in lisbon")) {
            _ = try await client.workspaceDiff(id: 3, path: "a b&c.txt")
        }
    }
}
