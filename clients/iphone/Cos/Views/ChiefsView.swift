import CosKit
import SwiftUI

/// The home tab: every project's Chief of Staff as a chat, the latest
/// active first, like a messaging app's chat list. What waits on you is a
/// pinned row on top; a chief's workspaces and sessions are in its chat's
/// ⋯ menu, or a swipe away here.
struct ChiefsView: View {
    var session: HostSession
    @Environment(Navigator.self) private var navigator
    @State private var filter: ChiefFilter = .all
    @State private var search = ""
    @State private var error: String?

    var body: some View {
        let all = session.chiefs
        let chiefs = all.filter { filter.includes($0) && matches($0) }
        let waiting = session.waiting
        List {
            if !all.isEmpty {
                FilterChips(selection: $filter, needsYou: all.filter { $0.waiting > 0 }.count)
                    .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 8, trailing: 16))
                    .listRowSeparator(.hidden)
                    .listRowBackground(Color.clear)
            }
            if let first = waiting.first, search.isEmpty, filter != .working {
                // What waits on you is answered here: the first in full,
                // the rest one tap away.
                VStack(alignment: .leading, spacing: 8) {
                    HomeHeader(title: "Needs you", count: waiting.count, color: Palette.claude) {
                        navigator.chiefs.append(.waiting)
                    }
                    WaitingCard(session: session, item: first, error: $error)
                        .id(first.id)
                    if waiting.count > 1 {
                        Button {
                            navigator.chiefs.append(.waiting)
                        } label: {
                            HStack {
                                Text("Then: \(Array(waiting.dropFirst()).summary)")
                                    .font(.subheadline)
                                    .foregroundStyle(Palette.ink)
                                    .lineLimit(1)
                                Spacer(minLength: 6)
                                Image(systemName: "chevron.right")
                                    .font(.caption.weight(.semibold))
                                    .foregroundStyle(Palette.ink3)
                            }
                            .padding(.horizontal, 14)
                            .frame(minHeight: 44)
                            .background(Palette.subtle, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 10, trailing: 16))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            let running = session.runningSessions
            if !running.isEmpty, search.isEmpty, filter != .needsYou {
                VStack(alignment: .leading, spacing: 8) {
                    HomeHeader(title: "Running now", count: running.count, color: Palette.ink3)
                        .padding(.horizontal, 16)
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(running) { agent in
                                Button {
                                    navigator.chiefs.append(.session(agentId: agent.id))
                                } label: {
                                    RunningCard(session: session, agent: agent)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 16)
                    }
                }
                .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 10, trailing: 0))
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            ForEach(chiefs) { chief in
                Button {
                    navigator.chiefs.append(.chief(projectId: chief.id))
                } label: {
                    ChiefListRow(chief: chief)
                }
                .listRowBackground(Color.clear)
                .swipeActions(edge: .trailing) {
                    Button("Workspaces", systemImage: "arrow.triangle.branch") {
                        navigator.chiefs.append(.chiefInfo(projectId: chief.id))
                    }
                    .tint(Palette.ink2)
                }
                .contextMenu {
                    Button("Open chat", systemImage: "bubble.left") { navigator.chiefs.append(.chief(projectId: chief.id)) }
                    Button("Workspaces and sessions", systemImage: "arrow.triangle.branch") {
                        navigator.chiefs.append(.chiefInfo(projectId: chief.id))
                    }
                    if let agentId = chief.agent?.id {
                        Button("Chief's terminal", systemImage: "terminal") { navigator.chiefs.append(.terminal(agentId: agentId)) }
                    }
                }
            }
            if all.isEmpty {
                ContentUnavailableView("No projects", systemImage: "folder", description: Text("Add one on the host: cos project add <path>"))
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            } else if chiefs.isEmpty {
                Text(emptyText)
                    .font(.subheadline)
                    .foregroundStyle(Palette.ink3)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 24)
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .pageBackground()
        .searchable(text: $search, prompt: "Search chiefs")
        .refreshable { await session.refresh() }
        .navigationTitle("Chiefs")
        .alert("Couldn't do that", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func matches(_ chief: ChiefSummary) -> Bool {
        let query = search.trimmingCharacters(in: .whitespaces)
        guard !query.isEmpty else { return true }
        return chief.project.name.localizedCaseInsensitiveContains(query) || chief.preview.localizedCaseInsensitiveContains(query)
    }

    private var emptyText: String {
        if !search.trimmingCharacters(in: .whitespaces).isEmpty { return "No chief matches “\(search)”." }
        switch filter {
        case .all: return "No chiefs."
        case .needsYou: return "Nothing waits on you."
        case .working: return "No chief is working right now."
        }
    }
}

/// All · Needs you · Working.
struct FilterChips: View {
    @Binding var selection: ChiefFilter
    var needsYou: Int

    var body: some View {
        HStack(spacing: 8) {
            ForEach(ChiefFilter.allCases) { filter in
                let selected = filter == selection
                Button {
                    selection = filter
                } label: {
                    HStack(spacing: 5) {
                        Text(filter.title)
                        if filter == .needsYou, needsYou > 0 {
                            Text("\(needsYou)").fontWeight(.bold).monospacedDigit()
                        }
                    }
                    .font(.subheadline.weight(selected ? .semibold : .medium))
                    .foregroundStyle(selected ? Palette.ink : Palette.ink2)
                    .padding(.horizontal, 14)
                    .frame(height: 32)
                    .background(selected ? Palette.claude.opacity(0.16) : Palette.subtle, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
            Spacer(minLength: 0)
        }
    }
}

/// One chief: its project's avatar, name, when it last did something, what
/// it last said (or "2 sessions working…"), and what waits on you.
struct ChiefListRow: View {
    var chief: ChiefSummary

    var body: some View {
        HStack(spacing: 12) {
            ProjectAvatar(name: chief.project.name, size: 52)
                .opacity(chief.hasStarted ? 1 : 0.55)
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text(chief.project.name)
                        .font(.headline)
                        .foregroundStyle(Palette.ink)
                        .lineLimit(1)
                    Spacer(minLength: 4)
                    if let time = chief.lastActivity {
                        Text(chatTime(time))
                            .font(.subheadline.weight(highlighted ? .semibold : .regular))
                            .foregroundStyle(highlighted ? Palette.claude : Palette.ink3)
                    }
                }
                HStack(alignment: .top, spacing: 8) {
                    Text(chief.preview)
                        .font(.subheadline)
                        .foregroundStyle(chief.previewIsActivity ? Palette.blue : Palette.ink2)
                        .lineLimit(2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if chief.waiting > 0 {
                        CountBadge(count: chief.waiting)
                            .accessibilityLabel("\(chief.waiting) waiting on you")
                    } else if chief.unread {
                        Circle()
                            .fill(Palette.claude)
                            .frame(width: 11, height: 11)
                            .padding(.top, 4)
                            .accessibilityLabel("New")
                    }
                }
            }
        }
        .padding(.vertical, 6)
        .contentShape(Rectangle())
    }

    private var highlighted: Bool { chief.waiting > 0 || chief.unread }
}

/// A section's title on the home tab: "NEEDS YOU · 3", with See all when
/// it leads somewhere.
struct HomeHeader: View {
    var title: String
    var count: Int
    var color: Color
    var seeAll: (() -> Void)?

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text("\(title) · \(count)")
                .font(.caption.weight(.semibold))
                .textCase(.uppercase)
                .kerning(0.4)
                .foregroundStyle(color)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            if let seeAll {
                Button("See all", action: seeAll)
                    .font(.subheadline)
                    .foregroundStyle(Palette.claude)
                    .buttonStyle(.plain)
            }
        }
    }
}

/// One session that is working, on the home tab: what it is, what it last
/// said, and where it runs. A tap opens its chat.
struct RunningCard: View {
    var session: HostSession
    var agent: Agent

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                StateDot(color: Palette.blue)
                Text(agent.title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                    .lineLimit(1)
            }
            Text(said)
                .font(.caption)
                .foregroundStyle(Palette.ink2)
                .lineLimit(2, reservesSpace: true)
                .multilineTextAlignment(.leading)
            TimelineView(.periodic(from: .now, by: 30)) { context in
                Text("\(place) · \(Self.age(Int64(context.date.timeIntervalSince1970 * 1000) - agent.startedMs))")
                    .font(.caption2)
                    .foregroundStyle(Palette.ink3)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(width: 228, alignment: .leading)
        .background(Palette.surface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line, lineWidth: 0.5))
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(agent.title), working in \(place). \(said)")
    }

    /// How long the session has run, to the minute: "just started", "6m", "1h 4m".
    static func age(_ ms: Int64) -> String {
        let minutes = max(0, ms) / 60_000
        return minutes == 0 ? "just started" : durationText(minutes * 60_000)
    }

    /// What it last said, as one plain line; "Starting…" before it has.
    private var said: String {
        let text = agent.lastMessage.map(ChiefSummary.plain) ?? ""
        return text.isEmpty ? (agent.state == .starting ? "Starting…" : "Working…") : text
    }

    /// "atlas · lisbon".
    private var place: String {
        [session.project(ofWorkspace: agent.workspaceId)?.name, session.workspace(id: agent.workspaceId)?.displayName]
            .compactMap { $0 }.joined(separator: " · ")
    }
}
