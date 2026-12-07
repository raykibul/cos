import CosKit
import SwiftUI

/// One approval with what you need to decide it: what Claude wants to run
/// and why cos asks, what the session said just before, what its workspace
/// has changed so far, and a note to send with a denial, so "no" can say
/// what to do instead. From a waiting card or a waiting message.
struct ApprovalSheet: View {
    var session: HostSession
    var approval: Approval
    @Environment(\.dismiss) private var dismiss
    @Environment(Navigator.self) private var navigator
    @State private var note = ""
    @State private var busy = false
    @State private var error: String?
    @State private var changes: ChangesModel?
    @FocusState private var writing: Bool

    var body: some View {
        let agent = session.agent(id: approval.agentId)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    header(agent)
                    section(approval.toolName == "Bash" ? "Claude wants to run" : "Claude wants to use \(approval.toolName)") {
                        CodeBox(text: approval.detail)
                        if let reason = approval.reason, !reason.isEmpty {
                            Text("cos asks you because \(reason)")
                                .font(.footnote)
                                .foregroundStyle(Palette.ink3)
                        }
                    }
                    if let said = agent?.lastMessage, !said.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        section("What it said just before") {
                            MarkdownView(markdown: said, font: .subheadline)
                                .foregroundStyle(Palette.ink)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 0.5))
                        }
                    }
                    if let changes, let list = changes.changes, let label = changes.changedLabel {
                        Button {
                            go(.changes(workspaceId: changes.workspaceId))
                        } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "plusminus").foregroundStyle(Palette.ink3)
                                Text("So far in \(session.workspaceName(changes.workspaceId)): \(label)")
                                    .font(.subheadline)
                                    .foregroundStyle(Palette.ink)
                                    .multilineTextAlignment(.leading)
                                Spacer(minLength: 4)
                                HStack(spacing: 5) {
                                    Text("+\(list.added)").foregroundStyle(Palette.green)
                                    Text("−\(list.removed)").foregroundStyle(Palette.red)
                                }
                                .font(.caption.monospaced())
                                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(Palette.ink3)
                            }
                            .padding(.horizontal, 12)
                            .frame(minHeight: 48)
                            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 0.5))
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                    section("Deny and say what to do instead") {
                        TextField("Write the helper by hand, no new dependency", text: $note, axis: .vertical)
                            .lineLimit(1...4)
                            .focused($writing)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(Palette.surface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).stroke(Palette.line, lineWidth: 0.5))
                            .accessibilityLabel("A note for Claude with your denial")
                        Text("Claude reads the note as the reason it was denied.")
                            .font(.footnote)
                            .foregroundStyle(Palette.ink3)
                    }
                    if let error {
                        Text(error).font(.footnote).foregroundStyle(Palette.red)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(Palette.page)
            .safeAreaInset(edge: .bottom, spacing: 0) { actions }
            .navigationTitle("Approval")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } }
            }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .disabled(busy)
        .task {
            guard let workspaceId = approval.workspaceId ?? agent?.workspaceId, session.workspace(id: workspaceId) != nil else { return }
            let model = ChangesModel(workspaceId: workspaceId, session: session)
            changes = model
            await model.load()
        }
        // Answered somewhere else meanwhile, in its terminal say.
        .onChange(of: session.approvals.contains { $0.id == approval.id }) { _, pending in
            if !pending, !busy { dismiss() }
        }
    }

    private func header(_ agent: Agent?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label("Approval · asked \(shortAgo(approval.createdMs))", systemImage: "hand.raised")
                .labelStyle(.tight)
                .font(.caption.weight(.semibold))
                .foregroundStyle(Palette.claude)
            Text(agent?.title ?? "Agent \(approval.agentId)")
                .font(.title2.weight(.bold))
                .foregroundStyle(Palette.ink)
            Text(facts(agent))
                .font(.subheadline)
                .foregroundStyle(Palette.ink3)
        }
    }

    /// "atlas · porto · haiku · started by the Chief of Staff".
    private func facts(_ agent: Agent?) -> String {
        let workspaceId = approval.workspaceId ?? agent?.workspaceId
        var parts = [session.project(ofWorkspace: workspaceId)?.name, session.workspace(id: workspaceId)?.displayName, agent?.model].compactMap { $0 }
        if agent?.spawnedBy != nil { parts.append("started by the Chief of Staff") }
        return parts.joined(separator: " · ")
    }

    private func section(_ title: String, @ViewBuilder content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Palette.ink2)
            content()
        }
    }

    private var actions: some View {
        let hasNote = !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return VStack(spacing: 8) {
            HStack(spacing: 10) {
                Button(hasNote ? "Deny with note" : "Deny") { decide(.deny) }
                    .buttonStyle(QuietButtonStyle())
                Button("Allow") { decide(.allow) }
                    .buttonStyle(ClaudeButtonStyle())
                    .disabled(hasNote)
            }
            Button("Open its terminal") { go(.terminal(agentId: approval.agentId)) }
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Palette.claude)
                .frame(minHeight: 36)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 8)
        .background(Palette.page.ignoresSafeArea(edges: .bottom))
        .overlay(alignment: .top) { Rectangle().fill(Palette.line).frame(height: 0.5) }
    }

    private func decide(_ decision: ApprovalDecision) {
        busy = true
        Task {
            defer { busy = false }
            do {
                try await session.decide(approval, decision, message: decision == .deny ? note : nil)
                dismiss()
            } catch CosError.conflict {
                // Already answered: there is nothing left to decide.
                dismiss()
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    /// Closes the sheet, then opens `route` under it.
    private func go(_ route: Route) {
        dismiss()
        navigator.open(route)
    }
}
