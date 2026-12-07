// The project the sidebar shows (the rail picks it): its name and menu, a
// `★ Chief of Staff` row that opens the chief, and its sessions, one row
// each, sorted by where they stand: waiting on you, working, ready, stopped.
// Workspaces stay out of sight; a row names its folder, and sessions that
// share one folder show it in that folder's colour.

import {
  ArrowUpRight,
  ChevronRight,
  FolderX,
  GitBranch,
  LayoutGrid,
  MoreHorizontal,
  NotebookPen,
  PanelRight,
  Plus,
  Search,
  SquareTerminal,
  Trash2,
  Variable,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { envHint } from "../../api/env";
import { type Agent, type Project, workspaceName } from "../../api/models";
import { useApp, useCanChange, useCos, useUi } from "../../app/context";
import { openShell, projectShells } from "../../app/shell";
import { allTabs, samePage } from "../../app/ui";
import { approvalDetail, isForYou } from "../../domain/approvals";
import { agentLabel, attentionWord } from "../../domain/labels";
import { staffLabel } from "../../pages/chief/staffState";
import {
  type Activity,
  type SessionEntry,
  type SessionSection,
  type SessionStage,
  pendingApproval,
  projectEnvNames,
  sessionSections,
  spawnedAgents,
  staffState,
} from "../../store/selectors";
import { cx } from "../../ui/cx";
import { relativeTime } from "../../ui/format";
import { StateDot } from "../../ui/kit";
import { StateIcon } from "../../ui/StateIcon";
import { type MenuItem, Menu } from "../../ui/Menu";
import { folderItems } from "../common";

export function ProjectPanel({ project }: { project: Project }) {
  const { cos, ui } = useApp();
  const canChange = useCanChange();
  const env = envHint(useCos((s) => projectEnvNames(s, project.id)));
  const agents = useCos((s) => s.agents);
  const agentsSupported = useCos((s) => s.agentsSupported);
  const [query, setQuery] = useState("");
  const [stoppedShown, showStopped] = useStoppedShown();
  const total = useMemo(
    () => agents.filter((a) => project.workspaces.some((w) => w.id === a.workspaceId)).length,
    [agents, project],
  );
  // The filter only shows once there is a list worth filtering.
  const filtering = total >= FILTER_FROM;
  const sections = useMemo(
    () => sessionSections(agents, project, filtering ? query : ""),
    [agents, project, query, filtering],
  );

  const menu: MenuItem[] = [
    {
      label: "New session…",
      icon: Plus,
      disabled: !canChange || !agentsSupported,
      onSelect: () => ui.open({ kind: "newSession", projectId: project.id }),
    },
    {
      label: "New workspace…",
      icon: GitBranch,
      disabled: !canChange,
      onSelect: () => ui.open({ kind: "newWorkspace", projectId: project.id }),
    },
    {
      label: "All workspaces",
      icon: LayoutGrid,
      onSelect: () => ui.navigate({ kind: "project", id: project.id }),
    },
    {
      label: "Chief's identity & memory…",
      icon: NotebookPen,
      onSelect: () => ui.navigate({ kind: "chiefMemory", id: project.id }),
    },
    {
      label: "Environment…",
      icon: Variable,
      detail: env ?? undefined,
      onSelect: () => ui.navigate({ kind: "projectEnv", id: project.id }),
    },
    "separator",
    ...folderItems(cos, project.root),
    "separator",
    {
      label: "Remove project…",
      danger: true,
      disabled: !canChange,
      onSelect: () => ui.open({ kind: "removeProject", projectId: project.id }),
    },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-1 px-4 pt-2 pb-3">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-serif text-[20px] leading-tight font-medium tracking-[-0.01em] text-ink">
            {project.name}
          </h2>
          <p
            className="mt-0.5 truncate font-mono text-[11px] text-ink-3"
            title={`${project.root}${env ? `\n${env}` : ""}`}
          >
            {project.root}
          </p>
        </div>
        <Menu
          items={menu}
          align="start"
          trigger={(props) => (
            <button
              type="button"
              aria-label={`More for ${project.name}`}
              {...props}
              className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md text-ink-3 hover:bg-subtle-2 hover:text-ink aria-expanded:bg-subtle-2"
            >
              <MoreHorizontal className="size-4" strokeWidth={1.8} />
            </button>
          )}
        />
      </div>

      <div className="px-2.5">
        <ChiefRow project={project} />
      </div>

      <div className="mt-4 flex items-center px-4 pb-1">
        <span className="text-[11.5px] font-semibold tracking-wide text-ink-3 uppercase">
          Sessions
        </span>
        <button
          type="button"
          aria-label={`New session in ${project.name}`}
          title="New session"
          disabled={!canChange || !agentsSupported}
          onClick={() => ui.open({ kind: "newSession", projectId: project.id })}
          className="ml-auto flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-subtle-2/70 hover:text-ink disabled:opacity-40"
        >
          <Plus className="size-3.5" strokeWidth={2} />
        </button>
      </div>

      {filtering ? (
        <label className="mx-2.5 mb-1.5 flex h-7 shrink-0 items-center gap-2 rounded-lg border border-line bg-page/60 px-2 text-ink-3 focus-within:border-line-strong">
          <Search className="size-3.5 shrink-0" strokeWidth={1.9} aria-hidden />
          <input
            type="search"
            aria-label="Filter sessions"
            placeholder="Filter sessions"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && query) {
                event.stopPropagation();
                setQuery("");
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-4">
        {total === 0 ? (
          <p className="px-2 py-1.5 text-[12.5px] leading-snug text-ink-3">
            No sessions yet. Ask the chief, or start one with +.
          </p>
        ) : sections.length === 0 ? (
          <p className="px-2 py-1.5 text-[12.5px] leading-snug text-ink-3">
            No session matches "{query.trim()}".
          </p>
        ) : (
          <ul role="tree" aria-label="Sessions" className="flex flex-col gap-2">
            {sections.map((section) => (
              <Section
                key={section.stage}
                section={section}
                // A filter shows what it found, stopped or not.
                open={section.stage !== "stopped" || stoppedShown || query.trim() !== ""}
                onToggle={section.stage === "stopped" ? () => showStopped(!stoppedShown) : null}
              />
            ))}
          </ul>
        )}
      </div>

      <Terminals project={project} />
    </div>
  );
}

/**
 * The project's Ctrl-J terminals: one row per open terminal tab, × to close
 * it (which ends its shell), + to open another in the project's folder.
 */
function Terminals({ project }: { project: Project }) {
  const { cos, ui } = useApp();
  const tabs = useUi((s) => s.tabs);
  const saved = useUi((s) => s.saved);
  const page = useUi((s) => s.page);
  const shells = useMemo(
    () => projectShells(allTabs({ tabs, saved }), project.id),
    [tabs, saved, project.id],
  );
  return (
    <div className="shrink-0 border-t border-line px-2.5 pt-2 pb-3">
      <div className="flex items-center px-1.5 pb-1">
        <span className="text-[11.5px] font-semibold tracking-wide text-ink-3 uppercase">
          Terminals
        </span>
        <button
          type="button"
          aria-label={`New terminal in ${project.name}`}
          title={`New terminal in ${project.root} (Ctrl-J)`}
          onClick={() => openShell(cos, ui, { cwd: project.root, projectId: project.id })}
          className="ml-auto flex size-6 items-center justify-center rounded-md text-ink-3 hover:bg-subtle-2/70 hover:text-ink"
        >
          <Plus className="size-3.5" strokeWidth={2} />
        </button>
      </div>
      {shells.length === 0 ? (
        <p className="px-1.5 text-[12px] leading-snug text-ink-3">
          Ctrl-J opens one in the project's folder.
        </p>
      ) : (
        <ul aria-label={`Terminals in ${project.name}`} className="flex flex-col gap-px">
          {shells.map((shell) => {
            const selected = samePage(page, shell);
            const name = `Terminal ${shell.n ?? 1}`;
            const folder = shell.cwd.split("/").filter(Boolean).pop() ?? "/";
            const atRoot = shell.cwd.replace(/\/+$/, "") === project.root.replace(/\/+$/, "");
            return (
              <li key={shell.id} className="group/term relative">
                <button
                  type="button"
                  aria-current={selected ? "page" : undefined}
                  title={shell.cwd}
                  onClick={() => ui.navigate(shell)}
                  className={cx(
                    "flex h-8 w-full items-center gap-2 rounded-lg pr-8 pl-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                    selected ? "bg-subtle-2 text-ink" : "text-ink-2 hover:bg-subtle hover:text-ink",
                  )}
                >
                  <SquareTerminal className="size-3.5 shrink-0" strokeWidth={1.9} aria-hidden />
                  <span className="min-w-0 flex-1 truncate">
                    {name}
                    {atRoot ? null : <span className="text-ink-3"> · {folder}</span>}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${name}`}
                  title="Close (ends the shell)"
                  onClick={() => ui.closeTab(shell)}
                  className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded text-ink-3 opacity-0 group-hover/term:opacity-100 hover:bg-subtle-2 hover:text-ink focus-visible:opacity-100"
                >
                  <X className="size-3" strokeWidth={2.2} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** From this many sessions on, the sidebar has a filter. */
const FILTER_FROM = 6;

const STOPPED_KEY = "cos.sidebar.stopped";

/** Whether the Stopped section is open: your choice, kept across launches. */
function useStoppedShown(): [boolean, (shown: boolean) => void] {
  const [shown, setShown] = useState(() => {
    try {
      return window.localStorage.getItem(STOPPED_KEY) !== "hidden";
    } catch {
      return true;
    }
  });
  const set = (next: boolean) => {
    setShown(next);
    try {
      if (next) window.localStorage.removeItem(STOPPED_KEY);
      else window.localStorage.setItem(STOPPED_KEY, "hidden");
    } catch {
      // Storage is off: the choice lasts until the app closes.
    }
  };
  return [shown, set];
}

/** Colours for folders that more than one session shares, in turn. */
const folderTints = [
  "text-tone-purple",
  "text-tone-teal",
  "text-tone-blue",
  "text-tone-green",
  "text-tone-amber",
];

const stages: Record<SessionStage, { title: string; tone: string }> = {
  attention: { title: "Needs you", tone: "text-accent-ink" },
  working: { title: "Working", tone: "text-tone-blue" },
  ready: { title: "Ready", tone: "text-tone-green" },
  stopped: { title: "Stopped", tone: "text-ink-3" },
};

/** The sessions at one stage, under its name and count. Stopped ones fold away. */
function Section({
  section,
  open,
  onToggle,
}: {
  section: SessionSection;
  open: boolean;
  /** Folds the section; null when it can't fold. */
  onToggle: (() => void) | null;
}) {
  const { title, tone } = stages[section.stage];
  const count = section.entries.length;
  const heading = (
    <>
      <span className={tone}>{title}</span>
      <span className="font-medium text-ink-3">{count}</span>
    </>
  );
  const headingClass =
    "flex h-6 w-full items-center gap-1.5 px-1.5 text-[10.5px] font-semibold tracking-[0.07em] uppercase";
  return (
    <li role="none">
      {onToggle ? (
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${title}, ${count} ${count === 1 ? "session" : "sessions"}`}
          onClick={onToggle}
          className={cx(headingClass, "rounded-md hover:bg-subtle/70")}
        >
          {heading}
          <ChevronRight
            className={cx("ml-auto size-3 text-ink-3 transition-transform", open && "rotate-90")}
            strokeWidth={2.2}
            aria-hidden
          />
        </button>
      ) : (
        <div aria-hidden className={headingClass}>
          {heading}
        </div>
      )}
      {open ? (
        <ul
          role="group"
          aria-label={`${title}, ${count} ${count === 1 ? "session" : "sessions"}`}
          className="flex flex-col gap-px"
        >
          {section.entries.map((entry) => (
            <SessionRow key={entry.agent.id} entry={entry} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * The second line of a row: what it waits for, what Claude last said while
 * it works, or how long ago it went quiet.
 */
function sessionDetail(agent: Agent, request: string | null): string {
  switch (agent.state) {
    case "waiting_approval":
      return request ?? "waits for your answer";
    case "needs_trust":
      return "asks to trust its folder";
    case "needs_login":
      return "needs a Claude login";
    case "starting":
      return "starting";
    case "working":
      return agent.lastMessage?.split("\n")[0]?.trim() || "working";
    case "exited": {
      const ago = relativeTime(agent.exitedMs ?? agent.lastActivityMs ?? 0);
      const code =
        agent.exitCode !== null && agent.exitCode !== 0 ? ` (exit ${agent.exitCode})` : "";
      return `exited${code}${ago ? ` · ${ago}` : ""}`;
    }
    case "interrupted": {
      const ago = relativeTime(agent.lastActivityMs ?? 0);
      return `stopped${ago ? ` · ${ago}` : ""}`;
    }
    default:
      return relativeTime(agent.lastActivityMs ?? agent.startedMs);
  }
}

function SessionRow({ entry }: { entry: SessionEntry }) {
  const { agent, group, shared } = entry;
  const { cos, ui } = useApp();
  const canChange = useCanChange();
  const agentsSupported = useCos((s) => s.agentsSupported);
  const projectId = group.workspace.projectId;
  const staffSupported = useCos((s) => s.staffSupported);
  // Shown beside its project's chief, or open in a tab of its own.
  const beside = useUi(
    (s) => samePage(s.page, { kind: "chief", id: projectId }) && s.chiefSession === agent.id,
  );
  const selected = useUi((s) => samePage(s.page, { kind: "agent", id: agent.id })) || beside;
  const label = agentLabel(agent.state);
  const word = attentionWord(agent.state);
  const name = workspaceName(group.workspace);
  const request = useCos((s) => {
    const approval = pendingApproval(s, agent.id);
    return approval && isForYou(approval) ? approvalDetail(approval) : null;
  });
  const detail = sessionDetail(agent, request);
  const others = group.agents.filter((a) => a.id !== agent.id).map((a) => a.title);
  const tooltip = [
    agent.title,
    `${label.title} · ${agent.model ?? "default model"}`,
    agent.spawnedBy !== null ? "Started by the Chief of Staff" : null,
    others.length > 0 ? `Shares ${name} with ${others.join(", ")}` : `In ${name}`,
    staffSupported ? "Click: beside the Chief of Staff · ⌘-click: in a tab" : null,
  ]
    .filter(Boolean)
    .join("\n");
  // A click shows it beside the chief, so you keep the chief's chat in view;
  // ⌘-click (or a daemon without chiefs) opens it in a tab of its own.
  const open = (inTab: boolean) => {
    if (inTab || !staffSupported) {
      ui.navigate({ kind: "agent", id: agent.id });
      return;
    }
    ui.navigate({ kind: "chief", id: projectId });
    ui.showChiefSession(agent.id);
  };
  // Right-click: another session in the same folder, the folder, or remove it.
  const menu: MenuItem[] = [
    {
      label: "Open in a tab",
      icon: ArrowUpRight,
      detail: "⌘-click",
      onSelect: () => open(true),
    },
    "separator",
    {
      label: `New session in ${name}`,
      icon: Plus,
      disabled: !canChange || !agentsSupported,
      onSelect: () => ui.open({ kind: "newAgent", workspaceId: group.workspace.id }),
    },
    "separator",
    ...folderItems(cos, agent.cwd ?? group.workspace.path),
    "separator",
    {
      label: "Remove session…",
      icon: Trash2,
      danger: true,
      detail: others.length > 0 ? undefined : `Deletes ${name} with it`,
      disabled: !canChange,
      onSelect: () => ui.open({ kind: "removeAgent", agentId: agent.id }),
    },
    // Alone in its folder, Remove session already deletes the folder.
    ...(others.length > 0
      ? [
          {
            label: `Remove ${name}…`,
            icon: FolderX,
            danger: true,
            detail: `The folder and its ${others.length + 1} sessions`,
            disabled: !canChange,
            onSelect: () => ui.open({ kind: "removeWorkspace", workspaceId: group.workspace.id }),
          } satisfies MenuItem,
        ]
      : []),
  ];
  return (
    <li role="none">
      <Menu
        items={menu}
        width={240}
        trigger={({ ref, onContextMenu, ...popup }) => (
          <button
            ref={ref}
            type="button"
            role="treeitem"
            aria-selected={selected}
            aria-label={`${agent.title}, ${label.title}`}
            aria-haspopup={popup["aria-haspopup"]}
            aria-expanded={popup["aria-expanded"]}
            aria-controls={popup["aria-controls"]}
            title={tooltip}
            onClick={(event) => open(event.metaKey || event.ctrlKey)}
            onContextMenu={onContextMenu}
            className={cx(
              "flex w-full items-start gap-2 rounded-lg py-1.5 pr-2 pl-2.5 text-left text-[13px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
              selected
                ? "bg-subtle-2 text-ink"
                : "text-ink-2 hover:bg-subtle hover:text-ink aria-expanded:bg-subtle",
              agent.state === "exited" && !selected && "text-ink-3",
            )}
          >
            <StateIcon state={agent.state} className="mt-[3px]" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={cx("truncate leading-snug", word && "text-ink")}>{agent.title}</span>
              <span className="truncate text-[11px] leading-snug text-ink-3">
                <span className={shared !== null ? folderTints[shared % folderTints.length] : ""}>
                  {name}
                </span>
                {detail ? ` · ${detail}` : ""}
              </span>
            </span>
            {word ? (
              <span className="mt-px shrink-0 rounded-full bg-accent/14 px-1.5 py-px text-[10.5px] font-semibold text-accent-ink">
                {word}
              </span>
            ) : beside ? (
              <PanelRight
                className="mt-[3px] size-3.5 shrink-0 text-accent"
                strokeWidth={2}
                aria-label="Beside the Chief of Staff"
              />
            ) : null}
          </button>
        )}
      />
    </li>
  );
}

function ChiefRow({ project }: { project: Project }) {
  const { ui } = useApp();
  const selected = useUi((s) => samePage(s.page, { kind: "chief", id: project.id }));
  const state = useCos((s) => staffState(s, project.id));
  const working = useCos(
    (s) =>
      spawnedAgents(s, s.staffs[project.id]?.agentId).filter(
        (a) => a.state === "working" || a.state === "starting",
      ).length,
  );
  const label = staffLabel(state);
  return (
    <button
      type="button"
      onClick={() => ui.navigate({ kind: "chief", id: project.id })}
      aria-current={selected ? "page" : undefined}
      aria-label={`Chief of Staff, ${project.name}`}
      title={`Chief of Staff for ${project.name}`}
      className={cx(
        "flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
        selected ? "border-tone-amber/25 bg-tone-amber/10" : "border-transparent hover:bg-subtle",
      )}
    >
      <ChiefMark size="md" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-semibold text-ink">Chief of Staff</span>
        <span className="mt-px flex items-center gap-1.5 text-[11.5px] text-ink-3">
          <StateDot label={label} className="size-1.5" />
          <span className="truncate">
            {label.title}
            {working > 0 ? ` · ${working} working` : ""}
          </span>
        </span>
      </span>
    </button>
  );
}

/** The chief's amber star, in a soft square. */
export function ChiefMark({ size = "sm" }: { size?: "xs" | "sm" | "md" | "lg" }) {
  return (
    <span
      aria-hidden
      className={cx(
        "grid shrink-0 place-items-center bg-tone-amber/16 leading-none text-tone-amber",
        size === "xs" && "size-4 rounded text-[9px]",
        size === "sm" && "size-5 rounded-md text-[11px]",
        size === "md" && "size-8 rounded-lg text-[15px]",
        size === "lg" && "size-10 rounded-xl text-[19px]",
      )}
    >
      ★
    </span>
  );
}

const activityTitles: Record<Activity, string> = {
  attention: "Waiting on you",
  working: "An agent is working",
  idle: "Agents are idle",
  none: "",
};

/** A small dot: accent when something waits on you, breathing while agents work. */
export function ActivityDot({ activity }: { activity: Activity }) {
  if (activity === "none") return null;
  return (
    <span
      role="img"
      aria-label={activityTitles[activity]}
      title={activityTitles[activity]}
      className={cx(
        "size-1.5 shrink-0 rounded-full",
        activity === "attention" && "bg-accent",
        activity === "working" && "animate-breathe bg-tone-blue",
        activity === "idle" && "bg-tone-green/80",
      )}
    />
  );
}
