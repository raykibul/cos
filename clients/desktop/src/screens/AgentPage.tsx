import {
  ArrowUpRight,
  Bot,
  GitCompareArrows,
  KeyRound,
  MessageSquare,
  MoreHorizontal,
  Play,
  ShieldQuestion,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { envHint, sortedNames } from "../api/env";
import { type Agent, type Approval, workspaceName } from "../api/models";
import type { InboxItem } from "../api/staff";
import { useApp, useCanChange, useCos, useUi } from "../app/context";
import { useFocusOnOpen } from "../app/focus";
import { offeredOptions } from "../domain/options";
import { type PendingMessage, conversationItems } from "../domain/transcript";
import { type Reply, quotePreview, quoteText, replyLabel, withReply } from "../domain/reply";
import { ChangesView } from "../pages/changes/ChangesView";
import { Conversation, type Speaker } from "../pages/chief/Conversation";
import { QuickReplies } from "../pages/chief/QuickReplies";
import { SplitDivider } from "../pages/chief/SplitDivider";
import { ChatComposer } from "../ui/ChatComposer";
import { useDraftFiles } from "../ui/draftFiles";
import { approvalDetail, approvalHeadline, routeExplanation } from "../domain/approvals";
import { loginCommand } from "../domain/env";
import { agentLabel, canResume, isAlive, permissionModeTitle } from "../domain/labels";
import {
  agent as agentOf,
  configDirOf,
  pendingApproval,
  project as projectOf,
  projectOfPage,
  workspace as workspaceOf,
} from "../store/selectors";
import { AgentTerminal } from "../terminal/AgentTerminal";
import { cx } from "../ui/cx";
import { Button, EmptyState, IconButton, PathText, Spinner, StateBadge } from "../ui/kit";
import { type MenuItem, Menu } from "../ui/Menu";
import { Crumb, CrumbSep, PageHeader } from "../ui/Page";
import { folderItems } from "./common";
import { ApprovalButtons } from "./shared";

export function AgentPage({ agentId }: { agentId: number }) {
  const agent = useCos((s) => agentOf(s, agentId));
  const loaded = useCos((s) => s.projectsLoaded && s.agents.length > 0);
  if (!agent) {
    return (
      <>
        <PageHeader />
        <EmptyState
          icon={Bot}
          title={loaded ? "This agent is gone" : "Loading…"}
          className="flex-1"
        >
          {loaded ? "It was removed. Pick another one in the sidebar." : null}
        </EmptyState>
      </>
    );
  }
  return <AgentView agent={agent} />;
}

/**
 * A session shown beside the chief's chat, opened from its card: the same
 * conversation and composer as its page, under a compact header with Open
 * in tab and close. Its terminal takes the panel's place instead of a
 * second split.
 */
export function AgentPanel({ agentId, onClose }: { agentId: number; onClose: () => void }) {
  const agent = useCos((s) => agentOf(s, agentId));
  if (!agent) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-[52px] shrink-0 items-center justify-end px-3">
          <IconButton icon={X} label="Close the session" onClick={onClose} />
        </div>
        <EmptyState icon={Bot} title="This session is gone" className="flex-1">
          It was removed.
        </EmptyState>
      </div>
    );
  }
  return <AgentView key={agent.id} agent={agent} embedded={{ onClose }} />;
}

function AgentView({
  agent,
  embedded,
}: {
  agent: Agent;
  /** Shown beside the chief's chat rather than as a page. */
  embedded?: { onClose: () => void };
}) {
  const { cos, ui } = useApp();
  const canChange = useCanChange();
  const workspace = useCos((s) => workspaceOf(s, agent.workspaceId));
  // A Chief of Staff has no workspace; its project is the one it serves.
  const project = useCos((s) => {
    const id = workspace?.projectId ?? projectOfPage(s, { kind: "agent", id: agent.id });
    return id !== null ? projectOf(s, id) : undefined;
  });
  const approval = useCos((s) => pendingApproval(s, agent.id));
  const transcript = useCos((s) => s.transcripts[agent.id]);
  const pending = useCos((s) => s.agentPending[agent.id] ?? noPending);
  const pageTerminal = useUi((s) => s.agentTerminal);
  const panelTerminal = useUi((s) => s.sessionTerminal);
  const terminalWanted = embedded ? panelTerminal : pageTerminal;
  const toggleTerminal = (open: boolean) =>
    embedded ? ui.showSessionTerminal(open) : ui.toggleAgentTerminal(open);
  const [busy, setBusy] = useState<"stop" | "resume" | null>(null);
  const [draft, setDraft] = useState("");
  // A quote belongs to its conversation: another one doesn't show it.
  const [held, hold] = useState<{ on: number; reply: Reply } | null>(null);
  const reply = held?.on === agent.id ? held.reply : null;
  const [jumps, setJumps] = useState(0);
  const target = useMemo(() => ({ kind: "agent" as const, agentId: agent.id }), [agent.id]);
  const files = useDraftFiles(canChange ? target : null);
  const input = useRef<HTMLTextAreaElement>(null);
  const alive = isAlive(agent.state);
  const label = agentLabel(agent.state);
  const cwd = agent.cwd ?? workspace?.path ?? null;

  // The chief's own conversation is on its page, so its agent page is the
  // terminal; so is any agent on a daemon that can't read transcripts.
  const noTranscripts = Boolean(transcript?.error) && (transcript?.messages.length ?? 0) === 0;
  const terminalOnly = agent.role === "staff" || noTranscripts;
  // Logging in happens in the terminal, so it shows while Claude asks.
  const terminalOpen = terminalOnly || terminalWanted || agent.state === "needs_login";
  // What its workspace changed: beside the conversation on its page, in its
  // place beside the chief. The terminal comes first when both are asked for.
  const changesWanted = useUi((s) => s.changesOpen);
  const changesOf = terminalOnly ? null : agent.workspaceId;
  const changesOpen = changesWanted && changesOf !== null && !terminalOpen;
  const view: SessionView = terminalOpen ? "terminal" : changesOpen ? "changes" : "transcript";
  const show = (next: SessionView) => {
    if (next === "changes") return ui.showChanges(true);
    ui.showChanges(false);
    toggleTerminal(next === "terminal");
  };
  useFocusOnOpen(input, !terminalOnly && !embedded);
  // Beside the chief, its message box takes the cursor when you open it
  // (after the chief's page has put it in its own).
  const focusWanted = useUi((s) => embedded !== undefined && s.focusSession === agent.id);
  useEffect(() => {
    if (!focusWanted) return;
    const frame = requestAnimationFrame(() => {
      if (!ui.store.getState().dialog) input.current?.focus({ preventScroll: true });
      ui.sessionFocused();
    });
    return () => cancelAnimationFrame(frame);
  }, [ui, focusWanted]);

  useEffect(() => cos.watchTranscript(agent.id), [cos, agent.id]);

  // Ctrl-Shift-J shows and hides the terminal, as on the chief's page.
  useEffect(() => {
    if (terminalOnly || embedded) return;
    const onKey = (event: KeyboardEvent) => {
      // Plain Ctrl-J opens a shell tab (App.tsx).
      if (
        event.ctrlKey &&
        event.shiftKey &&
        !event.metaKey &&
        !event.altKey &&
        event.code === "KeyJ"
      ) {
        event.preventDefault();
        ui.toggleAgentTerminal();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [ui, terminalOnly, embedded]);

  const items = useMemo(
    () => conversationItems(transcript?.messages ?? [], pending),
    [transcript?.messages, pending],
  );
  const loading = !transcript?.loaded && items.length === 0;
  const sending = pending.some((p) => p.state === "sending");
  const blocked = composerBlock(agent.state);
  // The conversation has Resume above its composer; the header keeps it
  // where the terminal is all the page shows.
  const resumeInHeader =
    canResume(agent.state) && (terminalOnly || (embedded !== undefined && terminalOpen));
  // Numbered choices Claude ended on, offered as buttons once it's free.
  const options = useMemo(
    () => (agent.state === "idle" ? offeredOptions(items) : null),
    [agent.state, items],
  );

  const act = (kind: "stop" | "resume") => {
    setBusy(kind);
    void ui
      .perform(kind === "stop" ? "Couldn't stop the agent" : "Couldn't resume the agent", () =>
        kind === "stop" ? cos.stopAgent(agent.id) : cos.resumeAgent(agent.id),
      )
      .finally(() => setBusy(null));
  };

  // Reply on a message: its quote goes on top of the composer, which takes the cursor.
  const answer = useCallback(
    (picked: Reply) => {
      hold({ on: agent.id, reply: picked });
      requestAnimationFrame(() => input.current?.focus({ preventScroll: true }));
    },
    [agent.id],
  );

  const send = () => {
    const text = draft.trim();
    const attached = files.ready;
    if ((!text && attached.length === 0) || files.uploading) return;
    setDraft("");
    hold(null);
    files.clear();
    setJumps((n) => n + 1);
    void cos.messageAgent(agent.id, withReply(text, reply), attached);
  };

  const menu: MenuItem[] = [
    ...(cwd ? folderItems(cos, cwd) : []),
    "separator",
    {
      label: "Remove session…",
      icon: Trash2,
      danger: true,
      disabled: !canChange,
      detail: alive ? "Stops it first" : undefined,
      onSelect: () => ui.open({ kind: "removeAgent", agentId: agent.id }),
    },
  ];

  const header = embedded ? (
    <div
      data-tauri-drag-region
      className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-3 text-[12.5px] select-none"
    >
      <Bot className="size-4 shrink-0 text-tone-blue" strokeWidth={1.9} aria-hidden />
      <h2 className="min-w-0 truncate text-[13px] font-semibold text-ink">{agent.title}</h2>
      <StateBadge label={label} className="shrink-0" />
      <span className="ml-auto flex shrink-0 items-center gap-0.5">
        {terminalOnly ? null : (
          <ViewSwitch view={view} changes={changesOf !== null} onChange={show} />
        )}
        {resumeInHeader ? (
          <IconButton
            icon={Play}
            label="Resume"
            disabled={!canChange || !agent.sessionId || busy !== null}
            onClick={() => act("resume")}
          />
        ) : null}
        <IconButton
          icon={ArrowUpRight}
          label="Open in a tab"
          onClick={() => ui.navigate({ kind: "agent", id: agent.id })}
        />
        <IconButton icon={X} label="Close the session" onClick={embedded.onClose} />
      </span>
    </div>
  ) : (
    <PageHeader
      actions={
        <>
          {changesOf !== null ? (
            <IconButton
              icon={GitCompareArrows}
              label={changesOpen ? "Hide the changes" : "Show the changes"}
              title={`${changesOpen ? "Hide" : "Show"} what this session changed`}
              aria-pressed={changesOpen}
              onClick={() => ui.showChanges(!changesOpen)}
              className={cx("size-8", changesOpen && "bg-subtle-2 text-ink")}
            />
          ) : null}
          {terminalOnly ? null : (
            <IconButton
              icon={SquareTerminal}
              label={terminalOpen ? "Hide the terminal" : "Show the terminal"}
              title={`${terminalOpen ? "Hide" : "Show"} Claude's terminal (Ctrl-Shift-J)`}
              aria-pressed={terminalOpen}
              onClick={() => toggleTerminal(!terminalOpen)}
              className={cx("size-8", terminalOpen && "bg-subtle-2 text-ink")}
            />
          )}
          {alive ? (
            <Button
              icon={Square}
              busy={busy === "stop"}
              disabled={!canChange || agent.state === "starting"}
              onClick={() => act("stop")}
              title="Sends /exit to Claude"
            >
              Stop
            </Button>
          ) : null}
          {!alive ? (
            <Button
              variant="ghost"
              icon={Trash2}
              disabled={!canChange}
              onClick={() => ui.open({ kind: "removeAgent", agentId: agent.id })}
            >
              Remove
            </Button>
          ) : null}
          {resumeInHeader ? (
            <Button
              variant="primary"
              icon={Play}
              busy={busy === "resume"}
              disabled={!canChange || !agent.sessionId}
              title={
                agent.sessionId
                  ? "Starts Claude again on this conversation"
                  : "No session to resume"
              }
              onClick={() => act("resume")}
            >
              Resume
            </Button>
          ) : null}
          <Menu
            align="end"
            items={menu}
            trigger={(props) => (
              <button
                type="button"
                aria-label="Agent actions"
                {...props}
                className="flex size-8 items-center justify-center rounded-lg text-ink-2 hover:bg-subtle hover:text-ink"
              >
                <MoreHorizontal className="size-4" strokeWidth={1.8} />
              </button>
            )}
          />
        </>
      }
    >
      {project ? (
        <>
          <Crumb onClick={() => ui.navigate({ kind: "chief", id: project.id })}>
            {project.name}
          </Crumb>
          <CrumbSep />
        </>
      ) : null}
      {workspace ? (
        <span className="hidden min-w-0 items-center gap-1.5 @min-[40rem]:flex">
          <Crumb onClick={() => ui.navigate({ kind: "workspace", id: workspace.id })}>
            {workspaceName(workspace)}
          </Crumb>
          <CrumbSep />
        </span>
      ) : null}
      <span className="truncate font-medium text-ink">{agent.title}</span>
      <StateBadge label={label} className="ml-1.5" />
      <span className="ml-1 hidden shrink-0 text-[12px] text-ink-3 @min-[48rem]:inline">
        {agent.model ?? "default model"}
      </span>
    </PageHeader>
  );

  if (terminalOnly || (embedded && terminalOpen)) {
    return (
      <div className="@container flex min-h-0 flex-1 flex-col">
        {header}
        <div
          className={cx("flex min-h-0 flex-1 flex-col gap-3 pb-4", embedded ? "px-3 pt-3" : "px-5")}
        >
          {noTranscripts && agent.role !== "staff" ? (
            <p className="text-[12px] text-ink-3">{transcript?.error}</p>
          ) : null}
          {agent.state === "needs_trust" ? <TrustBanner agent={agent} path={cwd} /> : null}
          {agent.state === "needs_login" ? <LoginBanner agent={agent} /> : null}
          {approval ? <ApprovalBanner approval={approval} /> : null}
          <AgentTerminal key={agent.id} agentId={agent.id} alive={alive} className="flex-1" />
          <AgentFooter agent={agent} cwd={cwd} />
        </div>
      </div>
    );
  }

  if (embedded && changesOpen && changesOf !== null) {
    return (
      <div className="@container flex min-h-0 flex-1 flex-col">
        {header}
        <ChangesView
          key={changesOf}
          workspaceId={changesOf}
          stamp={agent.state}
          live={agent.state === "working"}
        />
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <section className="@container flex min-w-0 flex-1 flex-col" aria-label="Conversation">
        {header}
        {loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <Conversation
            items={items}
            agentId={agent.id}
            inbox={noInbox}
            speaker={claude}
            working={
              agent.state === "working" || (agent.state === "starting" && pending.length > 0)
            }
            jumpSignal={jumps}
            onReply={canChange ? answer : undefined}
            onRetry={(p) => void cos.retryAgentPending(agent.id, p.id)}
            onDiscard={(p) => cos.discardAgentPending(agent.id, p.id)}
            empty={
              <AgentWelcome
                starting={agent.state === "starting"}
                error={transcript?.error ?? null}
                onTerminal={() => toggleTerminal(true)}
              />
            }
          />
        )}
        <div
          className={cx(
            "mx-auto flex w-full max-w-[740px] shrink-0 flex-col gap-2.5 pb-4",
            embedded ? "px-4" : "px-8",
          )}
        >
          {agent.state === "needs_trust" ? <TrustBanner agent={agent} path={cwd} /> : null}
          {agent.state === "needs_login" ? (
            <LoginBanner agent={agent} where="on the right" />
          ) : null}
          {approval ? <ApprovalBanner approval={approval} /> : null}
          {canResume(agent.state) ? (
            <StoppedBanner
              agent={agent}
              busy={busy === "resume"}
              disabled={!canChange}
              onResume={() => act("resume")}
            />
          ) : null}
          <QuickReplies
            options={options}
            disabled={!canChange}
            onPick={(text) => {
              setJumps((n) => n + 1);
              void cos.messageAgent(agent.id, text);
            }}
          />
          <ChatComposer
            ref={input}
            label={`Message ${agent.title}`}
            placeholder={blocked ?? "Reply to Claude…"}
            value={draft}
            onChange={setDraft}
            onSend={send}
            sending={sending}
            reply={
              reply
                ? { label: replyLabel(reply, "Claude"), text: quotePreview(quoteText(reply.text)) }
                : null
            }
            onCancelReply={() => hold(null)}
            disabled={!canChange || blocked !== null}
            files={canChange ? files : undefined}
            note={
              agent.state === "working" && draft.trim()
                ? "It's working: Claude reads this when its turn ends"
                : null
            }
          />
          <AgentFooter agent={agent} cwd={cwd} />
        </div>
      </section>

      {changesOpen && changesOf !== null ? <SplitDivider label="Resize the changes" /> : null}
      {changesOpen && changesOf !== null ? (
        <aside
          aria-label="Changes"
          className="flex w-[46%] max-w-full min-w-0 shrink-0 flex-col bg-page"
        >
          <div
            data-tauri-drag-region
            className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line px-4 text-[12.5px] select-none"
          >
            <GitCompareArrows className="size-4 text-ink-3" strokeWidth={1.8} aria-hidden />
            <span className="font-medium text-ink">Changes</span>
            {workspace ? (
              <span className="truncate font-mono text-[12px] text-ink-3">{workspace.branch}</span>
            ) : null}
            <IconButton
              icon={X}
              label="Hide the changes"
              className="ml-auto"
              onClick={() => ui.showChanges(false)}
            />
          </div>
          <ChangesView
            key={changesOf}
            workspaceId={changesOf}
            stamp={agent.state}
            live={agent.state === "working"}
          />
        </aside>
      ) : null}
      {terminalOpen ? <SplitDivider label="Resize the agent's terminal" /> : null}
      {terminalOpen ? (
        <aside
          aria-label="Claude's terminal"
          className="flex w-[46%] max-w-full min-w-0 shrink-0 flex-col bg-page"
        >
          <div
            data-tauri-drag-region
            className="flex h-[52px] shrink-0 items-center gap-2 px-4 text-[12.5px] select-none"
          >
            <SquareTerminal className="size-4 text-ink-3" strokeWidth={1.8} aria-hidden />
            <span className="font-medium text-ink">Claude's terminal</span>
            <span className="truncate text-ink-3">· {agent.model ?? "default model"}</span>
            <IconButton
              icon={X}
              label="Hide the terminal"
              className="ml-auto"
              onClick={() => ui.toggleAgentTerminal(false)}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col px-3 pb-4">
            <AgentTerminal
              key={agent.id}
              agentId={agent.id}
              alive={alive}
              autoFocus={agent.state === "needs_login"}
              className="flex-1"
            />
          </div>
        </aside>
      ) : null}
    </div>
  );
}

const noPending: PendingMessage[] = [];
const noInbox: InboxItem[] = [];

/** How an agent's Claude signs its turns. */
const claude: Speaker = {
  name: "Claude",
  mark: (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-tone-blue/16 text-tone-blue">
      <Bot className="size-3" strokeWidth={2} aria-hidden />
    </span>
  ),
  nameClass: "text-tone-blue",
  dotClass: "bg-tone-blue",
};

/**
 * Why you can't type to the agent now, as the composer's placeholder; null
 * when you can. Text goes into its terminal, so it must not land on a
 * permission prompt, the trust dialog or the login screen.
 */
function composerBlock(state: Agent["state"]): string | null {
  switch (state) {
    case "starting":
      return "Claude is starting…";
    case "waiting_approval":
      return "Answer the request above first";
    case "needs_trust":
      return "Trust the folder first";
    case "needs_login":
      return "Log in to Claude first";
    case "exited":
    case "interrupted":
      return "Resume it to send a message";
    default:
      return null;
  }
}

function AgentWelcome({
  starting,
  error,
  onTerminal,
}: {
  starting: boolean;
  error: string | null;
  onTerminal: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-2 pt-[9vh] pb-6">
      <h2 className="font-serif text-[22px] leading-tight font-medium text-ink">
        {starting ? "Claude is starting…" : "Nothing said yet"}
      </h2>
      <p className="max-w-[520px] text-[14px] leading-relaxed text-ink-2">
        Claude's replies show here as it works. Type below to give it a task, or{" "}
        <button
          type="button"
          onClick={onTerminal}
          className="rounded text-accent-ink underline-offset-2 hover:underline"
        >
          open its terminal
        </button>{" "}
        (Ctrl-Shift-J).
      </p>
      {error ? <p className="text-[13px] text-tone-red">{error}</p> : null}
    </div>
  );
}

export function TrustBanner({ agent, path }: { agent: Agent; path: string | null }) {
  const { cos, ui } = useApp();
  const canChange = useCanChange();
  const [busy, setBusy] = useState(false);
  return (
    <Banner icon={ShieldQuestion} tone="accent">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-ink">
          Claude asks whether to trust this folder
        </p>
        {path ? <PathText path={path} /> : null}
      </div>
      <Button
        variant="accent"
        busy={busy}
        disabled={!canChange}
        onClick={() => {
          setBusy(true);
          void ui
            .perform("Couldn't answer the trust dialog", () => cos.trustAgent(agent.id))
            .finally(() => setBusy(false));
        }}
      >
        Trust folder
      </Button>
    </Banner>
  );
}

/**
 * Claude shows its login screen: nobody has logged into the agent's
 * CLAUDE_CONFIG_DIR. Logging in, in its terminal, lets it carry on. With
 * `onOpen` it offers to open the terminal; without, the terminal is `where`.
 */
export function LoginBanner({
  agent,
  onOpen,
  where = "below",
}: {
  agent: Agent;
  onOpen?: () => void;
  where?: string;
}) {
  return (
    <Banner icon={KeyRound} tone="accent">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-ink">Claude needs you to log in</p>
        <LoginHint agent={agent} here={onOpen ? undefined : where} />
      </div>
      {onOpen ? (
        <Button variant="accent" icon={SquareTerminal} onClick={onOpen}>
          Open terminal
        </Button>
      ) : null}
    </Banner>
  );
}

/** "Open its terminal and log in, or run `CLAUDE_CONFIG_DIR=… claude` once." */
export function LoginHint({ agent, here }: { agent: Agent; here?: string }) {
  const dir = useCos((s) => configDirOf(s, agent));
  return (
    <p className="mt-0.5 text-[12.5px] leading-snug text-ink-2">
      {here ? `Log in in the terminal ${here}` : "Open its terminal and log in"}, or run{" "}
      <code
        className="rounded bg-subtle px-1 py-px font-mono text-[12px] text-ink select-all"
        title={dir ? `The account in ${dir} isn't logged in yet` : undefined}
      >
        {loginCommand(dir)}
      </code>{" "}
      once.
    </p>
  );
}

/**
 * The session stopped: how it ended, and Resume right where you'd type, so
 * you needn't look for it in the header.
 */
function StoppedBanner({
  agent,
  busy,
  disabled,
  onResume,
}: {
  agent: Agent;
  busy: boolean;
  disabled: boolean;
  onResume: () => void;
}) {
  const how =
    agent.state === "interrupted"
      ? "It was interrupted"
      : agent.exitCode !== null && agent.exitCode !== 0
        ? `Claude exited with code ${agent.exitCode}`
        : "Claude exited";
  return (
    <Banner icon={Square} tone="neutral" label="Stopped">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-ink">This session stopped</p>
        <p className="mt-0.5 text-[12.5px] text-ink-2">
          {how}.{" "}
          {agent.sessionId
            ? "Resume starts Claude again on this conversation."
            : "It has no Claude session to resume."}
        </p>
      </div>
      <Button
        variant="primary"
        icon={Play}
        busy={busy}
        disabled={disabled || !agent.sessionId}
        onClick={onResume}
      >
        Resume
      </Button>
    </Banner>
  );
}

export function ApprovalBanner({ approval }: { approval: Approval }) {
  const why = routeExplanation(approval);
  return (
    <Banner icon={ShieldQuestion} tone="accent">
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-medium text-ink">{approvalHeadline(approval)}</p>
        <p
          className="mt-0.5 truncate font-mono text-[12.5px] text-ink-2 select-text"
          title={approvalDetail(approval)}
        >
          {approvalDetail(approval)}
        </p>
        {why ? <p className="mt-0.5 text-[12px] text-ink-3">{why}</p> : null}
      </div>
      <ApprovalButtons approval={approval} keys />
    </Banner>
  );
}

function Banner({
  icon: Icon,
  tone,
  label = "Waiting",
  children,
}: {
  icon: typeof Bot;
  tone: "accent" | "neutral";
  /** What the region is called. */
  label?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      className={cx(
        "flex items-center gap-3.5 rounded-xl border px-4 py-3 animate-fade-in",
        tone === "accent" ? "border-accent/30 bg-accent/8" : "border-line bg-subtle/70",
      )}
    >
      <Icon
        className={cx("size-5 shrink-0", tone === "accent" ? "text-accent" : "text-ink-3")}
        strokeWidth={1.7}
      />
      {children}
    </div>
  );
}

/**
 * `env: CLAUDE_CONFIG_DIR, +2`, with every name in the tooltip: what cos set
 * for the agent at launch. Values are never shown here.
 */
/** The names an agent launched with; `bare` drops the leading dot, for a line of its own. */
export function EnvNames({ names, bare = false }: { names: string[]; bare?: boolean }) {
  const hint = envHint(names);
  if (!hint) return null;
  return (
    <span
      className="shrink-0 cursor-default"
      title={`Environment set at launch:\n${sortedNames(names).join("\n")}`}
    >
      {bare ? hint : `· ${hint}`}
    </span>
  );
}

function AgentFooter({ agent, cwd }: { agent: Agent; cwd: string | null }) {
  const parts = [
    agent.role !== "user" ? agent.role : null,
    agent.model ?? "default model",
    permissionModeTitle(agent.permissionMode),
    agent.pid !== null ? `pid ${agent.pid}` : null,
    agent.exitCode !== null ? `exit ${agent.exitCode}` : null,
  ].filter(Boolean);
  return (
    <div className="flex items-center gap-3 px-1 text-[12px] text-ink-3">
      <span className="shrink-0">{parts.join(" · ")}</span>
      <EnvNames names={agent.envNames} />
      {cwd ? <PathText path={cwd} className="ml-auto truncate text-[11.5px] text-ink-3" /> : null}
    </div>
  );
}

type SessionView = "transcript" | "changes" | "terminal";

/**
 * Transcript, Changes or Terminal, for a session beside the chief.
 * Ctrl-Shift-J flips the terminal from the chief's page.
 */
function ViewSwitch({
  view,
  changes,
  onChange,
}: {
  view: SessionView;
  /** Whether it has a workspace to show the changes of. */
  changes: boolean;
  onChange: (view: SessionView) => void;
}) {
  const option = (value: SessionView, icon: typeof MessageSquare, label: string, hint = "") => {
    const Icon = icon;
    return (
      <button
        type="button"
        aria-pressed={view === value}
        title={`Show its ${label.toLowerCase()}${hint}`}
        onClick={() => onChange(value)}
        className={cx(
          "flex h-6 items-center gap-1.5 rounded-md px-2 text-[11.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
          view === value ? "bg-surface text-ink shadow-card" : "text-ink-2 hover:text-ink",
        )}
      >
        <Icon className="size-3.5" strokeWidth={1.9} aria-hidden />
        {/* Icons only in a narrow pane, so the session's title keeps its room. */}
        <span className="sr-only @min-[38rem]:not-sr-only">{label}</span>
      </button>
    );
  };
  return (
    <div
      role="group"
      aria-label="Show the session as"
      className="mr-1 flex gap-0.5 rounded-lg bg-subtle p-0.5"
    >
      {option("transcript", MessageSquare, "Transcript", " (Ctrl-Shift-J)")}
      {changes ? option("changes", GitCompareArrows, "Changes") : null}
      {option("terminal", SquareTerminal, "Terminal", " (Ctrl-Shift-J)")}
    </div>
  );
}
