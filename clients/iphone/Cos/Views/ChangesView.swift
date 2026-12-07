import CosKit
import SwiftUI

/// What a workspace changed against its base: the files that differ,
/// committed or not, each opening its diff. From a session's ⋯ menu, its
/// long-press menu, and the workspace's screen.
struct ChangesView: View {
    var session: HostSession
    var workspaceId: Int
    @State private var model: ChangesModel
    @Environment(\.scenePhase) private var scenePhase

    init(session: HostSession, workspaceId: Int) {
        self.session = session
        self.workspaceId = workspaceId
        _model = State(initialValue: ChangesModel(workspaceId: workspaceId, session: session))
    }

    var body: some View {
        List {
            if let changes = model.changes {
                Section {
                    VStack(alignment: .leading, spacing: 6) {
                        Label(changes.branch.isEmpty ? session.workspaceName(workspaceId) : changes.branch, systemImage: "arrow.triangle.branch")
                            .labelStyle(.tight)
                            .font(.subheadline.monospaced())
                            .foregroundStyle(Palette.ink2)
                        if let summary = model.summary {
                            Text(summary)
                                .font(.caption)
                                .foregroundStyle(Palette.ink3)
                        }
                    }
                    .padding(.vertical, 2)
                }
                if !changes.files.isEmpty {
                    Section {
                        ForEach(changes.files) { file in
                            NavigationLink(value: Route.diff(workspaceId: workspaceId, path: file.path)) {
                                ChangedFileRow(file: file)
                            }
                        }
                    } footer: {
                        if changes.truncated {
                            Text("Only the first \(changes.files.count) files are listed.")
                        }
                    }
                }
            }
            if let error = model.error {
                Section { Text(error).font(.footnote).foregroundStyle(Palette.red) }
            }
        }
        .pageBackground()
        .overlay {
            if model.changes == nil, model.error == nil {
                ProgressView()
            } else if model.changes?.files.isEmpty == true {
                ContentUnavailableView(
                    "Nothing has changed yet", systemImage: "plusminus",
                    description: Text("Files a session edits here show up as it works.")
                )
            }
        }
        .refreshable { await model.load() }
        .navigationTitle("Changes")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar(.hidden, for: .tabBar)
        .task { await model.load() }
        .onChange(of: model.stamp) {
            Task { await model.load() }
        }
        .onChange(of: session.connects) {
            Task { await model.load() }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { Task { await model.load() } }
        }
    }
}

/// A changed file: how it changed, its name over its folder, and its counts.
struct ChangedFileRow: View {
    var file: ChangedFile

    var body: some View {
        HStack(spacing: 10) {
            Text(file.status.letter)
                .font(.caption.monospaced().weight(.bold))
                .foregroundStyle(file.status.color)
                .frame(width: 14)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name)
                    .font(.subheadline.monospaced())
                    .foregroundStyle(file.status == .deleted ? Palette.ink2 : Palette.ink)
                    .strikethrough(file.status == .deleted)
                    .lineLimit(1)
                    .truncationMode(.middle)
                if let from = file.oldPath {
                    Text("from \(from)")
                        .font(.caption2.monospaced())
                        .foregroundStyle(Palette.ink3)
                        .lineLimit(1)
                        .truncationMode(.head)
                } else if !file.folder.isEmpty {
                    Text(file.folder)
                        .font(.caption2.monospaced())
                        .foregroundStyle(Palette.ink3)
                        .lineLimit(1)
                        .truncationMode(.head)
                }
            }
            Spacer(minLength: 6)
            ChangeCounts(file: file)
        }
        .padding(.vertical, 1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(file.path), \(file.statusWord), \(file.counts)")
    }
}

/// "+7 −2" in green and red, or "binary".
struct ChangeCounts: View {
    var file: ChangedFile

    var body: some View {
        if file.isBinary {
            Text("binary")
                .font(.caption)
                .foregroundStyle(Palette.ink3)
        } else {
            HStack(spacing: 5) {
                Text("+\(file.added ?? 0)").foregroundStyle(Palette.green)
                Text("−\(file.removed ?? 0)").foregroundStyle(Palette.red)
            }
            .font(.caption.monospaced())
        }
    }
}

extension ChangeStatus {
    var letter: String {
        switch self {
        case .added: "A"
        case .untracked: "N"
        case .modified: "M"
        case .deleted: "D"
        case .renamed: "R"
        default: "?"
        }
    }

    var color: Color {
        switch self {
        case .added, .untracked: Palette.green
        case .modified: Palette.amber
        case .deleted: Palette.red
        case .renamed: Palette.blue
        default: Palette.ink3
        }
    }
}

/// One file's diff: lines numbered on both sides, scrolling sideways for
/// the long ones.
struct DiffScreen: View {
    var session: HostSession
    var workspaceId: Int
    var path: String
    @State private var model: FileDiffModel

    init(session: HostSession, workspaceId: Int, path: String) {
        self.session = session
        self.workspaceId = workspaceId
        self.path = path
        _model = State(initialValue: FileDiffModel(workspaceId: workspaceId, path: path, session: session))
    }

    var body: some View {
        Group {
            if let rows = model.rows {
                if rows.isEmpty {
                    ContentUnavailableView("Nothing to show", systemImage: "doc", description: Text("This file has no lines to compare."))
                } else {
                    // A short diff starts at the top, and its rows reach both edges.
                    GeometryReader { geometry in
                        ScrollView([.vertical, .horizontal]) {
                            LazyVStack(alignment: .leading, spacing: 0) {
                                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                                    DiffRowView(row: row)
                                }
                                if model.truncated {
                                    Text("This diff is long, so it stops here.")
                                        .font(.caption)
                                        .foregroundStyle(Palette.ink3)
                                        .padding(10)
                                }
                            }
                            .padding(.vertical, 6)
                            .frame(minWidth: geometry.size.width, minHeight: geometry.size.height, alignment: .topLeading)
                        }
                    }
                    .background(Palette.surface)
                }
            } else if let error = model.error {
                ContentUnavailableView("Couldn't read the diff", systemImage: "exclamationmark.triangle", description: Text(error))
            } else {
                ProgressView()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.page)
        .navigationTitle((path as NSString).lastPathComponent)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let file = model.file {
                ToolbarItem(placement: .topBarTrailing) { ChangeCounts(file: file) }
            }
        }
        .toolbar(.hidden, for: .tabBar)
        .refreshable { await model.load() }
        .task { await model.load() }
    }
}

private struct DiffRowView: View {
    var row: DiffRow

    var body: some View {
        switch row {
        case .hunk(let text):
            line(old: nil, new: nil, sign: "⋯", text: text, ink: Palette.ink3, fill: Palette.subtle)
        case .note(let text):
            Text(text)
                .font(.caption.italic())
                .foregroundStyle(Palette.ink3)
                .padding(.horizontal, 10)
                .padding(.vertical, 3)
        case .context(let old, let new, let text):
            line(old: old, new: new, sign: " ", text: text, ink: Palette.ink, fill: .clear)
        case .added(let new, let text):
            line(old: nil, new: new, sign: "+", text: text, ink: Palette.ink, fill: Palette.green.opacity(0.14))
                .accessibilityLabel("Added: \(text)")
        case .removed(let old, let text):
            line(old: old, new: nil, sign: "−", text: text, ink: Palette.ink, fill: Palette.red.opacity(0.14))
                .accessibilityLabel("Removed: \(text)")
        }
    }

    private func line(old: Int?, new: Int?, sign: String, text: String, ink: Color, fill: Color) -> some View {
        HStack(spacing: 0) {
            Text(old.map(String.init) ?? "")
                .frame(width: 34, alignment: .trailing)
                .foregroundStyle(Palette.ink3)
            Text(new.map(String.init) ?? "")
                .frame(width: 34, alignment: .trailing)
                .foregroundStyle(Palette.ink3)
            Text(sign)
                .frame(width: 18)
                .foregroundStyle(sign == "+" ? Palette.green : sign == "−" ? Palette.red : Palette.ink3)
            Text(text.isEmpty ? " " : text)
                .foregroundStyle(ink)
                .padding(.trailing, 12)
        }
        .font(.system(size: 11.5, design: .monospaced))
        .lineLimit(1)
        .fixedSize(horizontal: true, vertical: false)
        .padding(.vertical, 1)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(fill)
    }
}
