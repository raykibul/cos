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
    @ObservationIgnored private var again = false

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

    /// "1 file changed", "5 files changed": for the bar over a session's
    /// composer. `nil` until something differs.
    var changedLabel: String? {
        guard let changes, !changes.files.isEmpty else { return nil }
        let count = changes.files.count
        return "\(count)\(changes.truncated ? "+" : "") \(count == 1 ? "file" : "files") changed"
    }

    /// Reads the list. A call made while one runs folds into one more read.
    func load() async {
        if isLoading {
            again = true
            return
        }
        isLoading = true
        defer { isLoading = false }
        repeat {
            again = false
            do {
                changes = try await session.service.workspaceChanges(id: workspaceId)
                error = nil
            } catch {
                self.error = error.localizedDescription
            }
        } while again
    }
}

/// Which of a workspace's changed files you have looked at, kept on this
/// phone. A file counts as viewed only as it was when you marked it: once
/// its status or its line counts change, it is unviewed again.
@MainActor
@Observable
final class ViewedFiles {
    /// Path to the file's signature when you marked it.
    private(set) var marks: [String: String]
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let key: String

    init(hostId: UUID, workspaceId: Int, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        key = "cos.viewedFiles.\(hostId.uuidString).\(workspaceId)"
        marks = (defaults.dictionary(forKey: key) as? [String: String]) ?? [:]
    }

    static func signature(_ file: ChangedFile) -> String {
        "\(file.status.rawValue):\(file.added ?? -1):\(file.removed ?? -1)"
    }

    func isViewed(_ file: ChangedFile) -> Bool {
        marks[file.path] == Self.signature(file)
    }

    func set(_ file: ChangedFile, viewed: Bool) {
        marks[file.path] = viewed ? Self.signature(file) : nil
        defaults.set(marks, forKey: key)
    }

    /// How many of `files` are viewed as they are now.
    func count(in files: [ChangedFile]) -> Int {
        files.filter(isViewed).count
    }
}

extension WorkspaceChanges {
    /// The file after `path` in the list, and the one before it.
    func file(after path: String) -> ChangedFile? {
        guard let index = files.firstIndex(where: { $0.path == path }), index + 1 < files.count else { return nil }
        return files[index + 1]
    }

    func file(before path: String) -> ChangedFile? {
        guard let index = files.firstIndex(where: { $0.path == path }), index > 0 else { return nil }
        return files[index - 1]
    }

    /// "2 of 5": where `path` is in the list.
    func position(of path: String) -> String? {
        guard let index = files.firstIndex(where: { $0.path == path }) else { return nil }
        return "\(index + 1) of \(files.count)"
    }
}

extension DiffRow {
    /// The line of code a row holds, and its number in the file as it is
    /// now (as it was, for a removed line). `nil` for a hunk or a note.
    var line: (number: Int, text: String, removed: Bool)? {
        switch self {
        case .context(_, let new, let text): (new, text, false)
        case .added(let new, let text): (new, text, false)
        case .removed(let old, let text): (old, text, true)
        case .hunk, .note: nil
        }
    }

    /// What the composer starts with when you ask a session about a line:
    /// where it is and the line itself, quoted, with room for the question.
    static func question(path: String, line: (number: Int, text: String, removed: Bool)) -> String {
        let place = line.removed ? "the line removed at \(line.number)" : "line \(line.number)"
        return "About `\(path)`, \(place):\n\n> `\(line.text.trimmingCharacters(in: .whitespaces))`\n\n"
    }
}

/// One changed file's diff, as rows to draw.
@MainActor
@Observable
final class FileDiffModel {
    let workspaceId: Int
    private(set) var path: String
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

    /// Shows another file of the same workspace, in place.
    func open(_ path: String) async {
        guard path != self.path else { return }
        self.path = path
        file = nil
        rows = nil
        truncated = false
        error = nil
        await load()
    }

    func load() async {
        let path = path
        do {
            let diff = try await session.service.workspaceDiff(id: workspaceId, path: path)
            // Another file was opened while this one was read.
            guard path == self.path else { return }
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
