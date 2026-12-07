import CosKit
import SwiftUI

/// One session as a chat, as the desktop shows a session: its conversation
/// from the transcript (the chief's first prompt marked as the chief's,
/// without cos's line), tool calls as slim rows, what it waits on you for
/// as a message with its buttons, and a composer that types into it,
/// resuming it first when it has stopped. The terminal button is the
/// Transcript | Terminal switch: it opens the live terminal, whose ⋯ menu
/// comes back here.
struct SessionChatView: View {
    var session: HostSession
    let agentId: Int
    @State private var chat: Chat
    @FocusState private var composing: Bool
    @Environment(Navigator.self) private var navigator
    @Environment(\.scenePhase) private var scenePhase
    @State private var confirmStop = false
    @State private var starting = false
    @State private var removing = false
    @State private var error: String?
    /// What its workspace changed, for the bar over the composer.
    @State private var changes: ChangesModel?

    init(session: HostSession, agentId: Int) {
        self.session = session
        self.agentId = agentId
        _chat = State(initialValue: Chat(agentId: agentId, session: session))
    }

    var body: some View {
        conversation
            .confirmationDialog("Stop this session?", isPresented: $confirmStop, titleVisibility: .visible) {
                Button("Stop", role: .destructive) { perform { try await session.stopAgent(id: agentId) } }
            } message: {
                Text("Claude stops. A message from here resumes it.")
            }
            .alert("Couldn't do that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(error ?? "")
            }
            .background {
                if let agent = chat.agent { Color.clear.sessionSheets(session: session, agent: agent, starting: $starting, removing: $removing) }
            }
            .task { await chat.load() }
            .task { await chat.keepInSync() }
            .task(id: chat.agent?.workspaceId) { await followChanges() }
            .onChange(of: chat.agent?.state) { old, new in
                if new == .idle, old != .idle { Task { await chat.agentWentIdle() } }
                reloadChanges()
            }
            // Each tool call may have changed a file.
            .onChange(of: chat.messages.count) { reloadChanges() }
            .onAppear { takeDraft() }
            .onChange(of: navigator.drafts[agentId]) { takeDraft() }
            .onChange(of: session.connects) {
                Task { await chat.read() }
            }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { Task { await chat.read() } }
            }
            .onChange(of: session.transcriptTicks[agentId]) {
                Task { await chat.read() }
            }
            .onChange(of: chat.replyingTo) { _, reply in
                if reply != nil { composing = true }
            }
    }

    /// The chat itself: its rows, the composer under them and its bar.
    private var conversation: some View {
        let agent = chat.agent
        return ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                if chat.rows.isEmpty && !chat.isLoading {
                    EmptySession(agent: agent) { navigator.open(.terminal(agentId: agentId)) }
                }
                ForEach(chat.rows) { row in
                    ChatRowView(chat: chat, row: row)
                        .id(row.id)
                }
                ForEach(chat.agentsWaiting, id: \.agent.id) { entry in
                    WaitingMessage(session: session, agent: entry.agent, approval: entry.approval)
                        .id("waiting-\(entry.agent.id)")
                }
                if chat.isTyping {
                    TypingBubble(activity: chat.activity) { navigator.open(.terminal(agentId: agentId)) }
                        .id("typing")
                        .transition(.opacity)
                }
                if let error = chat.error, !chat.rows.isEmpty {
                    Text(error)
                        .font(.footnote)
                        .foregroundStyle(Palette.red)
                        .frame(maxWidth: .infinity)
                }
            }
            .padding(.horizontal, 10)
            .padding(.top, 10)
            .padding(.bottom, 6)
        }
        .scrollDismissesKeyboard(.interactively)
        .chatScroll(count: chat.rows.count + chat.agentsWaiting.count + (chat.isTyping ? 1 : 0), mineIsLast: chat.lastRowIsPending)
        .background(ChatWallpaper())
        .refreshable {
            await session.refresh()
            await chat.read()
        }
        .animation(.easeOut(duration: 0.2), value: chat.isTyping)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if agent != nil {
                VStack(spacing: 0) {
                    if let changes, let list = changes.changes, let label = changes.changedLabel {
                        ChangesBar(changes: list, label: label) { navigator.open(.changes(workspaceId: changes.workspaceId)) }
                            .padding(.top, 7)
                    }
                    Composer(chat: chat, focused: $composing)
                }
                .background(Palette.page.ignoresSafeArea(edges: .bottom))
            }
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(Palette.page, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Button {
                    navigator.open(.agent(id: agentId))
                } label: {
                    SessionTitle(title: agent?.title ?? "Session \(agentId)", subtitle: subtitle(agent), color: titleColor(agent))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows the session's details")
            }
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button("Terminal", systemImage: "terminal") { navigator.open(.terminal(agentId: agentId)) }
                menu(agent)
            }
        }
        .toolbar(.hidden, for: .tabBar)
    }

    private func menu(_ agent: Agent?) -> some View {
        Menu {
            Button("Session details", systemImage: "info.circle") { navigator.open(.agent(id: agentId)) }
            Button("Terminal", systemImage: "terminal") { navigator.open(.terminal(agentId: agentId)) }
            if let workspaceId = agent?.workspaceId, agent?.role != .staff, session.workspace(id: workspaceId) != nil {
                Button("Changes", systemImage: "plusminus") { navigator.open(.changes(workspaceId: workspaceId)) }
            }
            if let projectId = chat.projectId, session.staffs[projectId] != nil {
                Button("Chat with the chief", systemImage: "bubble.left") { navigator.open(.chief(projectId: projectId)) }
            }
            if let agent {
                Divider()
                SessionFolderActions(session: session, agent: agent, starting: $starting, removing: $removing) {
                    Task { error = await navigator.openShell(session: session, cwd: session.folder(ofAgent: agent), projectId: chat.projectId) }
                }
                if agent.state.canResume {
                    Divider()
                    Button("Resume", systemImage: "play.circle") { perform { try await session.resume(agentId: agentId) } }
                } else if agent.state.isAlive {
                    Divider()
                    Button("Stop session", systemImage: "stop.circle", role: .destructive) { confirmStop = true }
                }
            }
        } label: {
            Label("More", systemImage: "ellipsis.circle")
        }
    }

    /// A session in a workspace of its own has changes to show; a chief
    /// works in the project's root.
    private func followChanges() async {
        let workspaceId: Int? = chat.agent?.role == .staff ? nil : chat.agent?.workspaceId
        guard let workspaceId, session.workspace(id: workspaceId) != nil else {
            changes = nil
            return
        }
        let model = ChangesModel(workspaceId: workspaceId, session: session)
        changes = model
        await model.load()
    }

    private func reloadChanges() {
        let model = changes
        Task { await model?.load() }
    }

    /// A question about a line of its changes, put in the composer.
    private func takeDraft() {
        guard let text = navigator.drafts[agentId] else { return }
        navigator.drafts[agentId] = nil
        chat.draft = text
        composing = true
    }

    /// "typing…" while it works, else its state and where it works.
    private func subtitle(_ agent: Agent?) -> String {
        guard let agent else { return "Gone" }
        if chat.isTyping { return "typing…" }
        var parts = [agent.state.style.label.lowercased()]
        if agent.workspaceId != nil, session.workspace(id: agent.workspaceId) != nil { parts.append(session.workspaceName(agent.workspaceId)) }
        if agent.spawnedBy != nil { parts.append("★ chief's") }
        return parts.joined(separator: " · ")
    }

    private func titleColor(_ agent: Agent?) -> Color {
        guard let agent else { return Palette.ink3 }
        if chat.isTyping { return Palette.blue }
        return agent.state.needsYou ? Palette.claude : Palette.ink3
    }

    private func perform(_ work: @escaping @MainActor () async throws -> Void) {
        Task {
            do {
                try await work()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}

/// A session chat's title: its name and what it's doing.
struct SessionTitle: View {
    var title: String
    var subtitle: String
    var color: Color

    var body: some View {
        VStack(spacing: 0) {
            Text(title)
                .font(.headline)
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
            Text(subtitle)
                .font(.caption)
                .foregroundStyle(color)
                .lineLimit(1)
        }
        .frame(maxWidth: 240)
    }
}

/// Before its transcript has anything: an agent that hasn't reached Claude
/// yet (or a daemon without transcripts), with its terminal.
struct EmptySession: View {
    var agent: Agent?
    var openTerminal: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Image(systemName: "text.bubble")
                .font(.system(size: 30))
                .foregroundStyle(Palette.ink3)
                .padding(.top, 60)
            Text(agent == nil ? "This session is gone" : "No conversation yet")
                .font(.headline)
                .foregroundStyle(Palette.ink)
            if agent != nil {
                Text("It shows here once Claude has written something. Its terminal is live now.")
                    .font(.subheadline)
                    .foregroundStyle(Palette.ink2)
                    .multilineTextAlignment(.center)
                Button("Open its terminal", action: openTerminal)
                    .buttonStyle(ClaudeButtonStyle())
                    .frame(maxWidth: 220)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 24)
    }
}
