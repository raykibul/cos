import CosKit
import Foundation
import Observation

/// What a workspace changed against its base: the files that differ. The
/// daemon reads git when asked and sends no event when a file changes, so
/// the screen reads again when a session there changes state, when the app
/// comes back, and on a pull.
@MainActor
@Observable
final class ChangesModel {
    let workspaceId: Int
    @ObservationIgnored private let session: HostSession

    private(set) var changes: WorkspaceChanges?
    private(set) var error: String?
    private(set) var isLoading = false

    init(workspaceId: Int, session: HostSession) {
        self.workspaceId = workspaceId
        self.session = session
    }

    var workspace: Workspace? { session.workspace(id: workspaceId) }

    /// The states of the sessions working here; a change in them is a reason
    /// to read again.
    var stamp: [AgentState] { session.agents(inWorkspace: workspaceId).map(\.state) }

    /// "5 files · +17 −7 against origin/main".
    var summary: String? {
        guard let changes else { return nil }
        let count = changes.files.count
        guard count > 0 else { return "Nothing differs from \(changes.baseName)." }
        let files = "\(count)\(changes.truncated ? "+" : "") \(count == 1 ? "file" : "files")"
        return "\(files) · +\(changes.added) −\(changes.removed) against \(changes.baseName)"
    }

    func load() async {
        isLoading = true
        defer { isLoading = false }
        do {
            changes = try await session.service.workspaceChanges(id: workspaceId)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// One changed file's diff, as rows to draw.
@MainActor
@Observable
final class FileDiffModel {
    let workspaceId: Int
    let path: String
    @ObservationIgnored private let session: HostSession

    private(set) var file: ChangedFile?
    private(set) var rows: [DiffRow]?
    private(set) var truncated = false
    private(set) var error: String?

    init(workspaceId: Int, path: String, session: HostSession) {
        self.workspaceId = workspaceId
        self.path = path
        self.session = session
    }

    func load() async {
        do {
            let diff = try await session.service.workspaceDiff(id: workspaceId, path: path)
            file = diff.file
            rows = diff.rows
            truncated = diff.truncated
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

extension ChangedFile {
    /// "+7 −2", or "binary" for a file git can't count.
    var counts: String {
        isBinary ? "binary" : "+\(added ?? 0) −\(removed ?? 0)"
    }

    /// "modified", "new", …: the status in a word.
    var statusWord: String {
        switch status {
        case .untracked: "new"
        default: status.rawValue
        }
    }
}
