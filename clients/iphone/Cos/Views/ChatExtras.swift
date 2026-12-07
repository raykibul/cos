import CosKit
import SwiftUI

/// A project's sessions that need you or are working, as chips under the
/// chief's title: the ones that need you first. A chip opens the session.
struct SessionStrip: View {
    var session: HostSession
    var agents: [Agent]
    @Environment(Navigator.self) private var navigator

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(agents) { agent in
                    Button {
                        navigator.open(.session(agentId: agent.id))
                    } label: {
                        chip(agent)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
        }
        .background(Palette.page)
        .overlay(alignment: .bottom) { Rectangle().fill(Palette.line).frame(height: 0.5) }
        .accessibilityLabel("Sessions")
    }

    private func chip(_ agent: Agent) -> some View {
        let needsYou = session.needsYou(agent)
        return HStack(spacing: 6) {
            StateDot(color: needsYou ? Palette.claude : Palette.blue)
            Text(agent.title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.ink)
                .lineLimit(1)
                .frame(maxWidth: 150)
                .fixedSize()
            if needsYou {
                Text("needs you")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Palette.claude)
            } else {
                Text(session.workspaceName(agent.workspaceId))
                    .font(.caption)
                    .foregroundStyle(Palette.ink3)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 11)
        .frame(height: 34)
        .background(needsYou ? Palette.claude.opacity(0.14) : Palette.surface, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).stroke(Palette.line, lineWidth: needsYou ? 0 : 0.5))
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(agent.title), \(needsYou ? "needs you" : "working in \(session.workspaceName(agent.workspaceId))")")
    }
}

/// The choices the last message offered, as buttons over the message box.
/// A tap answers with that one.
struct QuickReplies: View {
    var options: [ReplyOption]
    var pick: (ReplyOption) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(options) { option in
                    Button {
                        pick(option)
                    } label: {
                        HStack(spacing: 6) {
                            Text("\(option.n)")
                                .font(.caption.weight(.bold).monospacedDigit())
                                .foregroundStyle(Palette.ink2)
                                .frame(width: 20, height: 20)
                                .background(Palette.subtle, in: Circle())
                            Text(option.title)
                                .font(.subheadline.weight(.medium))
                                .foregroundStyle(Palette.ink)
                                .lineLimit(1)
                        }
                        .padding(.leading, 6)
                        .padding(.trailing, 12)
                        .frame(height: 34)
                        .background(Palette.surface, in: Capsule())
                        .overlay(Capsule().stroke(Palette.claude.opacity(0.45), lineWidth: 1))
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(option.n). \(option.title)")
                    .accessibilityHint("Sends “\(option.message)”")
                }
            }
            .padding(.horizontal, 10)
        }
        .accessibilityLabel("Quick replies")
    }
}

/// One tool call as a slim row: what it did, and its argument on a tap.
struct ToolRow: View {
    var chat: Chat
    var tool: ToolCall
    @State private var expanded = false

    var body: some View {
        let detail = chat.detail(of: tool)
        Button {
            withAnimation(.snappy) { expanded.toggle() }
        } label: {
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 7) {
                    Image(systemName: tool.isCosTool ? "star" : toolSymbol(tool.name))
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(tool.isCosTool ? Palette.amber : Palette.ink3)
                    Text(tool.title)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(tool.isError ? Palette.red : Palette.ink2)
                    if !detail.isEmpty, !expanded {
                        Text(detail)
                            .font(.caption.monospaced())
                            .foregroundStyle(Palette.ink3)
                            .lineLimit(1)
                    }
                    if tool.isError {
                        Image(systemName: "exclamationmark.circle").font(.caption).foregroundStyle(Palette.red)
                    }
                }
                if expanded, !detail.isEmpty {
                    CodeBox(text: detail)
                }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(Palette.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

func toolSymbol(_ tool: String) -> String {
    switch tool {
    case "Bash": "terminal"
    case "Read": "doc.text"
    case "Edit", "Write", "MultiEdit": "pencil"
    case "Grep", "Glob": "magnifyingglass"
    case "WebFetch", "WebSearch": "globe"
    case "Task", "Agent": "person.2"
    default: "wrench.and.screwdriver"
    }
}

/// A run of tool calls folded into one row: "6 steps · read 4 files,
/// edited 1 file". A tap opens it to the calls.
struct StepsRow: View {
    var chat: Chat
    var messages: [TranscriptMessage]
    @State private var expanded = false

    var body: some View {
        let failed = messages.contains { $0.tool?.isError == true }
        VStack(alignment: .leading, spacing: 5) {
            Button {
                withAnimation(.snappy) { expanded.toggle() }
            } label: {
                HStack(spacing: 7) {
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(Palette.ink3)
                        .rotationEffect(.degrees(expanded ? 90 : 0))
                    Text("\(messages.count) steps")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Palette.ink)
                    Text(Chat.stepsSummary(messages))
                        .font(.caption)
                        .foregroundStyle(Palette.ink2)
                        .lineLimit(1)
                    if failed {
                        Image(systemName: "exclamationmark.circle").font(.caption).foregroundStyle(Palette.red)
                    }
                    Spacer(minLength: 4)
                    if let took = Chat.stepsDuration(messages) {
                        Text(durationText(took))
                            .font(.caption.monospacedDigit())
                            .foregroundStyle(Palette.ink3)
                    }
                }
                .padding(.horizontal, 10)
                .frame(minHeight: 34)
                .background(Palette.surface.opacity(0.75), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("\(messages.count) steps: \(Chat.stepsSummary(messages))")
            .accessibilityHint(expanded ? "Folds them" : "Shows each step")
            if expanded {
                ForEach(messages, id: \.n) { message in
                    ToolRow(chat: chat, tool: message.tool ?? ToolCall(name: "tool"))
                        .padding(.leading, 14)
                }
            }
        }
        .padding(.trailing, 48)
    }
}

/// Over a session's message box: what its workspace has changed so far,
/// one tap from the files.
struct ChangesBar: View {
    var changes: WorkspaceChanges
    var label: String
    var open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "plusminus")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(Palette.ink3)
                Text(label)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.ink)
                HStack(spacing: 5) {
                    Text("+\(changes.added)").foregroundStyle(Palette.green)
                    Text("−\(changes.removed)").foregroundStyle(Palette.red)
                }
                .font(.caption.monospaced())
                Spacer(minLength: 4)
                Text("View changes")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Palette.claude)
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(Palette.ink3)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 36)
            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 11, style: .continuous).stroke(Palette.line, lineWidth: 0.5))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.horizontal, 10)
        .accessibilityLabel("\(label), \(changes.added) added, \(changes.removed) removed. View changes")
    }
}
