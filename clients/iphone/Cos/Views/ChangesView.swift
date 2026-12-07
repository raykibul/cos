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
                    let viewed = session.viewedFiles(workspaceId: workspaceId)
                    Section {
                        ForEach(changes.files) { file in
                            NavigationLink(value: Route.diff(workspaceId: workspaceId, path: file.path)) {
                                ChangedFileRow(file: file, viewed: viewed.isViewed(file))
                            }
                            .swipeActions(edge: .leading) {
                                Button(viewed.isViewed(file) ? "Unviewed" : "Viewed", systemImage: viewed.isViewed(file) ? "circle" : "checkmark.circle") {
                                    viewed.set(file, viewed: !viewed.isViewed(file))
                                }
                                .tint(Palette.green)
                            }
                        }
                    } header: {
                        Text("\(viewed.count(in: changes.files)) of \(changes.files.count) viewed")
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
    /// You have looked at it as it is now.
    var viewed = false

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: viewed ? "checkmark.circle.fill" : "circle")
                .font(.footnote)
                .foregroundStyle(viewed ? Palette.green : Palette.line)
                .accessibilityHidden(true)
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
        .accessibilityLabel("\(file.path), \(file.statusWord), \(file.counts)\(viewed ? ", viewed" : "")")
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
/// the long ones. It is also where you review a workspace's changes: the
/// arrows and Next step through the files in place, each can be marked
/// viewed, and a long press on a line asks the session about it.
struct DiffScreen: View {
    var session: HostSession
    var workspaceId: Int
    @State private var model: FileDiffModel
    /// The workspace's files, for stepping through them.
    @State private var list: ChangesModel
    @Environment(Navigator.self) private var navigator

    init(session: HostSession, workspaceId: Int, path: String) {
        self.session = session
        self.workspaceId = workspaceId
        _model = State(initialValue: FileDiffModel(workspaceId: workspaceId, path: path, session: session))
        _list = State(initialValue: ChangesModel(workspaceId: workspaceId, session: session))
    }

    var body: some View {
        let path = model.path
        let changes = list.changes
        let viewed = session.viewedFiles(workspaceId: workspaceId)
        let asks = session.sessionToAsk(inWorkspace: workspaceId)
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
                                    DiffRowView(row: row, ask: asks == nil ? nil : { line in ask(asks, path: path, line: line) })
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
                        // Each file starts at its top.
                        .id(path)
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
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if let file = changes?.files.first(where: { $0.path == path }) ?? model.file {
                ReviewBar(
                    viewed: viewed.isViewed(file), next: changes?.file(after: path),
                    toggle: { viewed.set(file, viewed: !viewed.isViewed(file)) },
                    advance: { next in
                        viewed.set(file, viewed: true)
                        open(next.path)
                    }
                )
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                VStack(spacing: 0) {
                    Text((path as NSString).lastPathComponent)
                        .font(.subheadline.monospaced().weight(.semibold))
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    Text(subtitle(path: path, changes: changes))
                        .font(.caption)
                        .foregroundStyle(Palette.ink3)
                        .lineLimit(1)
                }
                .frame(maxWidth: 220)
                .accessibilityElement(children: .combine)
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button("Previous file", systemImage: "chevron.up") {
                    if let file = changes?.file(before: path) { open(file.path) }
                }
                .disabled(changes?.file(before: path) == nil)
                Button("Next file", systemImage: "chevron.down") {
                    if let file = changes?.file(after: path) { open(file.path) }
                }
                .disabled(changes?.file(after: path) == nil)
            }
        }
        .toolbar(.hidden, for: .tabBar)
        .refreshable {
            await model.load()
            await list.load()
        }
        .task { await model.load() }
        .task { await list.load() }
    }

    /// "2 of 5 · src/auth · +7 −2".
    private func subtitle(path: String, changes: WorkspaceChanges?) -> String {
        let file = changes?.files.first { $0.path == path } ?? model.file
        let folder = file?.folder.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return [changes?.position(of: path), folder?.isEmpty == false ? folder : nil, file?.counts].compactMap { $0 }.joined(separator: " · ")
    }

    private func open(_ path: String) {
        Task { await model.open(path) }
    }

    private func ask(_ agent: Agent?, path: String, line: (number: Int, text: String, removed: Bool)) {
        guard let agent else { return }
        navigator.ask(agentId: agent.id, text: DiffRow.question(path: path, line: line))
    }
}

/// Under a diff: mark the file viewed, and go on to the next one (which
/// marks this one viewed on the way).
struct ReviewBar: View {
    var viewed: Bool
    var next: ChangedFile?
    var toggle: () -> Void
    var advance: (ChangedFile) -> Void

    var body: some View {
        HStack(spacing: 10) {
            Button(action: toggle) {
                Label(viewed ? "Viewed" : "Mark viewed", systemImage: viewed ? "checkmark.circle.fill" : "circle")
                    .labelStyle(.tight)
            }
            .buttonStyle(QuietButtonStyle(tint: viewed ? Palette.green : Palette.ink))
            .accessibilityAddTraits(viewed ? .isSelected : [])
            if let next {
                Button {
                    advance(next)
                } label: {
                    Text("Next: \(next.name)")
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
                .buttonStyle(ClaudeButtonStyle())
                .accessibilityHint("Marks this file viewed")
            }
        }
        .padding(.horizontal, 12)
        .padding(.top, 9)
        .padding(.bottom, 7)
        .background(Palette.page.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Palette.line).frame(height: 0.5) }
    }
}

private struct DiffRowView: View {
    var row: DiffRow
    /// Asks the workspace's session about a line; `nil` when it has none.
    var ask: (((number: Int, text: String, removed: Bool)) -> Void)?

    var body: some View {
        if let line = row.line {
            content.contextMenu {
                if let ask {
                    Button(line.removed ? "Ask about this removed line" : "Ask about line \(line.number)", systemImage: "bubble.left") { ask(line) }
                }
                Button("Copy line", systemImage: "doc.on.doc") { UIPasteboard.general.string = line.text }
            }
        } else {
            content
        }
    }

    @ViewBuilder private var content: some View {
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
