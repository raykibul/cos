import Foundation

// What a workspace changed against its base ("Changes" in
// docs/daemon.md): the files that differ, committed or not, and one
// file's diff.

/// How a file differs from the base. A string rather than a closed enum, so
/// a status added by a newer daemon still decodes.
public struct ChangeStatus: RawRepresentable, Codable, Hashable, Sendable {
    public var rawValue: String

    public init(rawValue: String) {
        self.rawValue = rawValue
    }

    public static let added = ChangeStatus(rawValue: "added")
    public static let modified = ChangeStatus(rawValue: "modified")
    public static let deleted = ChangeStatus(rawValue: "deleted")
    public static let renamed = ChangeStatus(rawValue: "renamed")
    /// New and not yet added to git.
    public static let untracked = ChangeStatus(rawValue: "untracked")
}

public struct ChangedFile: Codable, Equatable, Sendable, Identifiable {
    public var path: String
    /// Where a renamed file was.
    public var oldPath: String?
    public var status: ChangeStatus
    /// Lines added and removed; `nil` for a binary file.
    public var added: Int?
    public var removed: Int?

    public var id: String { path }

    public init(path: String, oldPath: String? = nil, status: ChangeStatus = .modified, added: Int? = nil, removed: Int? = nil) {
        self.path = path
        self.oldPath = oldPath
        self.status = status
        self.added = added
        self.removed = removed
    }

    private enum CodingKeys: String, CodingKey {
        case path, oldPath, status, added, removed
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        path = try c.decode(String.self, forKey: .path)
        oldPath = c.string(.oldPath).nilIfBlank
        status = c.optional(ChangeStatus.self, .status) ?? .modified
        added = c.int(.added)
        removed = c.int(.removed)
    }

    /// The file's name, without its folder.
    public var name: String { path.split(separator: "/").last.map(String.init) ?? path }

    /// Its folder with a trailing slash, or "" at the top.
    public var folder: String { String(path.dropLast(name.count)) }

    /// Git couldn't count its lines.
    public var isBinary: Bool { added == nil && removed == nil }
}

/// `GET /v1/workspaces/{id}/changes`.
public struct WorkspaceChanges: Codable, Equatable, Sendable {
    /// The commit the changes are measured from.
    public var base: String
    /// What that commit is the fork point with: `origin/main`, say.
    public var baseRef: String
    public var branch: String
    public var files: [ChangedFile]
    public var added: Int
    public var removed: Int
    /// The list was cut: there are more files than it holds.
    public var truncated: Bool

    public init(base: String = "", baseRef: String = "", branch: String = "", files: [ChangedFile] = [], truncated: Bool = false) {
        self.base = base
        self.baseRef = baseRef
        self.branch = branch
        self.files = files
        added = files.reduce(0) { $0 + ($1.added ?? 0) }
        removed = files.reduce(0) { $0 + ($1.removed ?? 0) }
        self.truncated = truncated
    }

    private enum CodingKeys: String, CodingKey {
        case base, baseRef, branch, files, added, removed, truncated
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        base = c.string(.base) ?? ""
        baseRef = c.string(.baseRef) ?? ""
        branch = c.string(.branch) ?? ""
        files = c.list(ChangedFile.self, .files)
        let files = files
        added = c.int(.added) ?? files.reduce(0) { $0 + ($1.added ?? 0) }
        removed = c.int(.removed) ?? files.reduce(0) { $0 + ($1.removed ?? 0) }
        truncated = c.optional(Bool.self, .truncated) ?? false
    }

    /// What the changes are against, in words: `origin/main`, or the commit.
    public var baseName: String { baseRef.isEmpty ? String(base.prefix(7)) : baseRef }
}

/// `GET /v1/workspaces/{id}/changes/diff?path=`: a changed file with its diff.
public struct FileDiff: Decodable, Equatable, Sendable {
    public var file: ChangedFile
    /// The file's unified diff, as git prints it.
    public var diff: String
    /// The diff was cut at the daemon's size cap.
    public var truncated: Bool

    public init(file: ChangedFile, diff: String, truncated: Bool = false) {
        self.file = file
        self.diff = diff
        self.truncated = truncated
    }

    private enum CodingKeys: String, CodingKey {
        case diff, truncated
    }

    public init(from decoder: Decoder) throws {
        file = try ChangedFile(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        diff = c.string(.diff) ?? ""
        truncated = c.optional(Bool.self, .truncated) ?? false
    }

    public var rows: [DiffRow] { DiffRow.rows(of: diff) }
}

/// One row of a diff as a client draws it: a hunk's lines numbered on both
/// sides. Git's own header (`diff --git`, `index`, `---`, `+++`) is dropped;
/// what it says about the file in words is kept as a note.
public enum DiffRow: Equatable, Sendable {
    /// `@@ -12,9 +12,12 @@`, with what follows it on that line.
    case hunk(String)
    case context(old: Int, new: Int, text: String)
    case added(new: Int, text: String)
    case removed(old: Int, text: String)
    /// "Binary file", "No newline at end of file".
    case note(String)

    private static let header = [
        "diff --git ", "index ", "--- ", "+++ ", "new file mode ", "deleted file mode ", "similarity index ", "rename from ", "rename to ",
    ]

    public static func rows(of diff: String) -> [DiffRow] {
        var rows: [DiffRow] = []
        var old = 0
        var new = 0
        var inHunk = false
        var lines = diff.split(separator: "\n", omittingEmptySubsequences: false)
        // The text ends with a newline, which isn't a line of the file.
        if lines.last == "" { lines.removeLast() }
        for line in lines {
            if let start = hunkStart(line) {
                old = start.old
                new = start.new
                inHunk = true
                rows.append(.hunk(start.text))
                continue
            }
            guard inHunk else {
                if header.contains(where: line.hasPrefix) || line.allSatisfy(\.isWhitespace) { continue }
                rows.append(.note(line.hasPrefix("Binary files ") && line.hasSuffix(" differ") ? "Binary file" : String(line)))
                continue
            }
            let text = String(line.dropFirst())
            switch line.first {
            case "+":
                rows.append(.added(new: new, text: text))
                new += 1
            case "-":
                rows.append(.removed(old: old, text: text))
                old += 1
            case "\\":
                rows.append(.note(text.trimmingCharacters(in: .whitespaces)))
            default:
                rows.append(.context(old: old, new: new, text: text))
                old += 1
                new += 1
            }
        }
        return rows
    }

    /// `@@ -12,9 +12,12 @@ fn main() {` → 12, 12, "fn main() {".
    private static func hunkStart(_ line: Substring) -> (old: Int, new: Int, text: String)? {
        guard line.hasPrefix("@@ -") else { return nil }
        let parts = line.dropFirst(4).split(separator: " ", maxSplits: 3, omittingEmptySubsequences: false)
        guard parts.count >= 3, parts[1].hasPrefix("+"), parts[2] == "@@",
            let old = Int(parts[0].split(separator: ",")[0]),
            let new = Int(parts[1].dropFirst().split(separator: ",")[0])
        else { return nil }
        return (old, new, parts.count > 3 ? String(parts[3]) : "")
    }
}

extension CosClient {
    /// The files a workspace changed against its base, committed or not.
    public func workspaceChanges(id: Int) async throws -> WorkspaceChanges {
        try await getJSON("/v1/workspaces/\(id)/changes")
    }

    /// One changed file's diff. Throws `.notFound` for a file that isn't
    /// among the changes.
    public func workspaceDiff(id: Int, path: String) async throws -> FileDiff {
        try await getJSON("/v1/workspaces/\(id)/changes/diff?path=\(Self.queryValue(path))")
    }
}
