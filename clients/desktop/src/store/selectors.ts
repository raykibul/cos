// Lookups over the store's state. Pure functions, so components and tests
// share them.

import {
  type Agent,
  type AgentState,
  type Approval,
  type Device,
  type Project,
  type Workspace,
  workspaceName,
} from "../api/models";
import { CLAUDE_CONFIG_DIR, accountOf, sortedNames } from "../api/env";
import type { Page } from "../app/ui";
import { isForYou } from "../domain/approvals";
import { isAlive } from "../domain/labels";
import type { DaemonState } from "./store";

export function project(s: DaemonState, id: number): Project | undefined {
  return s.projects.find((p) => p.id === id);
}

export function workspace(s: DaemonState, id: number | null | undefined): Workspace | undefined {
  if (id === null || id === undefined) return undefined;
  for (const p of s.projects) {
    const found = p.workspaces.find((w) => w.id === id);
    if (found) return found;
  }
  return undefined;
}

export function agent(
  s: Pick<DaemonState, "agents">,
  id: number | null | undefined,
): Agent | undefined {
  if (id === null || id === undefined) return undefined;
  return s.agents.find((a) => a.id === id);
}

/** The agents in a workspace, newest first. */
export function userAgents(s: DaemonState, workspaceId: number): Agent[] {
  return s.agents.filter((a) => a.workspaceId === workspaceId);
}

/** The approval an agent waits on, if any. */
export function pendingApproval(
  s: Pick<DaemonState, "approvals">,
  agentId: number,
): Approval | undefined {
  return s.approvals.find((a) => a.agentId === agentId && a.state === "pending");
}

/** Pending approvals: every one is yours to answer. */
export function approvalsForYou(s: DaemonState): Approval[] {
  return s.approvals.filter(isForYou);
}

/** Agents stuck on Claude's trust dialog. */
export function trustAgents(s: DaemonState): Agent[] {
  return s.agents.filter((a) => a.state === "needs_trust");
}

/** Agents on Claude's login screen: their CLAUDE_CONFIG_DIR isn't logged in. */
export function loginAgents(s: DaemonState): Agent[] {
  return s.agents.filter((a) => a.state === "needs_login");
}

/** Devices asking to reach this Mac over Tailscale, oldest first. */
export function pendingDevices(s: DaemonState): Device[] {
  return s.devices.filter((d) => d.state === "pending");
}

/**
 * Everything blocked on you: approvals, agents on the trust dialog or the
 * login screen, and devices asking to reach this Mac.
 */
export function waitingCount(s: DaemonState): number {
  return (
    approvalsForYou(s).length +
    trustAgents(s).length +
    loginAgents(s).length +
    pendingDevices(s).length
  );
}

/** Whether an agent waits on you: the trust dialog, the login screen, or an approval. */
export function agentNeedsYou(s: DaemonState, a: Agent): boolean {
  if (a.state === "needs_trust" || a.state === "needs_login") return true;
  const approval = pendingApproval(s, a.id);
  if (approval) return isForYou(approval);
  return a.state === "waiting_approval";
}

// MARK: The Chief of Staff and workspaces

/** A project's workspaces, newest first. */
export function workspacesNewestFirst(project: Project): Workspace[] {
  return [...project.workspaces].sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
}

/** Sessions that work in one folder: a workspace and your agents in it, newest first. */
export interface SessionGroup {
  workspace: Workspace;
  agents: Agent[];
}

/**
 * A project's sessions (your agents in its workspaces) for the sidebar,
 * grouped by the folder they share and ordered by their newest start, so a
 * group stays put while its agents work. Empty workspaces are left out.
 */
export function sessionGroups(agents: Agent[], project: Project): SessionGroup[] {
  const groups = project.workspaces
    .map((workspace) => ({
      workspace,
      agents: agents
        .filter((a) => a.workspaceId === workspace.id)
        .sort((a, b) => b.startedMs - a.startedMs || b.id - a.id),
    }))
    .filter((g) => g.agents.length > 0);
  const newest = (g: SessionGroup) => g.agents[0]!.startedMs;
  return groups.sort((a, b) => newest(b) - newest(a) || b.workspace.id - a.workspace.id);
}

/** Where a session stands, which the sidebar sorts it by. */
export type SessionStage = "attention" | "working" | "ready" | "stopped";

export function sessionStage(state: AgentState): SessionStage {
  switch (state) {
    case "waiting_approval":
    case "needs_trust":
    case "needs_login":
      return "attention";
    case "working":
    case "starting":
      return "working";
    case "exited":
    case "interrupted":
      return "stopped";
    default:
      return "ready";
  }
}

/** A session in the sidebar, with the folder it works in. */
export interface SessionEntry {
  agent: Agent;
  group: SessionGroup;
  /** Which shared folder it is in, counting the folders more than one session shares; null when alone. */
  shared: number | null;
}

export interface SessionSection {
  stage: SessionStage;
  entries: SessionEntry[];
}

const stageOrder: SessionStage[] = ["attention", "working", "ready", "stopped"];

/**
 * A project's sessions by where they stand: the ones waiting on you, then
 * working, ready, and stopped. Inside a section the newest start comes first.
 * `query` keeps the sessions whose title or folder has every word of it.
 */
export function sessionSections(agents: Agent[], project: Project, query = ""): SessionSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const entries: SessionEntry[] = [];
  let sharedFolders = 0;
  for (const group of sessionGroups(agents, project)) {
    const shared = group.agents.length > 1 ? sharedFolders++ : null;
    const folder = `${workspaceName(group.workspace)} ${group.workspace.branch}`.toLowerCase();
    for (const agent of group.agents) {
      const text = `${agent.title.toLowerCase()} ${folder}`;
      if (words.every((word) => text.includes(word))) entries.push({ agent, group, shared });
    }
  }
  entries.sort((a, b) => b.agent.startedMs - a.agent.startedMs || b.agent.id - a.agent.id);
  return stageOrder
    .map((stage) => ({
      stage,
      entries: entries.filter((e) => sessionStage(e.agent.state) === stage),
    }))
    .filter((section) => section.entries.length > 0);
}

/** The chief's runtime agent, once it has started. */
export function staffAgent(s: DaemonState, projectId: number): Agent | undefined {
  return agent(s, s.staffs[projectId]?.agentId);
}

/**
 * The chief's state: its agent's, which events keep current, else the
 * staff record's; null before it first starts.
 */
export function staffState(s: DaemonState, projectId: number): AgentState | null {
  const staff = s.staffs[projectId];
  if (!staff || staff.agentId === null) return null;
  return staffAgent(s, projectId)?.state ?? staff.state;
}

/** Agents the chief started. */
export function spawnedAgents(
  s: Pick<DaemonState, "agents">,
  staffAgentId: number | null | undefined,
): Agent[] {
  if (staffAgentId === null || staffAgentId === undefined) return [];
  return s.agents.filter((a) => a.spawnedBy === staffAgentId);
}

/** Something one of the chief's agents (or the chief) waits on you for. */
export interface ChiefRequest {
  agent: Agent;
  /** Its approval; none for the trust dialog or the login screen (see `agent.state`). */
  approval: Approval | undefined;
}

/** The chief's own requests and those of the agents it started that wait on you, oldest first. */
export function chiefRequests(
  s: Pick<DaemonState, "agents" | "approvals" | "staffs">,
  projectId: number,
): ChiefRequest[] {
  const chiefId = s.staffs[projectId]?.agentId;
  if (chiefId === null || chiefId === undefined) return [];
  const chief = agent(s, chiefId);
  const agents = [...(chief ? [chief] : []), ...spawnedAgents(s, chiefId)];
  const requests: ChiefRequest[] = [];
  for (const a of agents) {
    const approval = pendingApproval(s, a.id);
    if (approval && isForYou(approval)) requests.push({ agent: a, approval });
    else if (a.state === "needs_trust" || a.state === "needs_login")
      requests.push({ agent: a, approval: undefined });
  }
  return requests.sort(
    (x, y) =>
      (x.approval?.createdMs ?? x.agent.lastActivityMs ?? 0) -
      (y.approval?.createdMs ?? y.agent.lastActivityMs ?? 0),
  );
}

/** How a set of agents is doing, for a status dot: waiting on you, working, idle or nothing. */
export type Activity = "attention" | "working" | "idle" | "none";

export function activityOf(s: DaemonState, agents: Agent[]): Activity {
  if (agents.some((a) => agentNeedsYou(s, a))) return "attention";
  if (agents.some((a) => a.state === "working" || a.state === "starting")) return "working";
  if (agents.some((a) => isAlive(a.state))) return "idle";
  return "none";
}

/** Every agent in a workspace. */
export function workspaceAgents(s: DaemonState, workspaceId: number): Agent[] {
  return s.agents.filter((a) => a.workspaceId === workspaceId);
}

/** A project's chief row: the chief itself, and anything in its workspaces waiting on you. */
export function projectActivity(s: DaemonState, project: Project): Activity {
  const ids = new Set(project.workspaces.map((w) => w.id));
  const agents = s.agents.filter((a) => a.workspaceId !== null && ids.has(a.workspaceId));
  const chief = staffAgent(s, project.id);
  if (chief) agents.push(chief);
  const activity = activityOf(s, agents);
  // The chief's own idleness is the row's resting state; it says nothing.
  return activity === "idle" ? "none" : activity;
}

/** The workspace a page shows, directly or through one of its agents. */
export function workspaceOfPage(s: DaemonState, page: Page): number | null {
  switch (page.kind) {
    case "workspace":
      return page.id;
    case "agent":
      return agent(s, page.id)?.workspaceId ?? null;
    default:
      return null;
  }
}

/** The project a page belongs to, for unfolding it in the sidebar. */
export function projectOfPage(s: DaemonState, page: Page): number | null {
  if (
    page.kind === "chief" ||
    page.kind === "project" ||
    page.kind === "projectEnv" ||
    page.kind === "chiefMemory"
  )
    return page.id;
  if (page.kind === "shell") return page.projectId;
  const ws = workspace(s, workspaceOfPage(s, page));
  if (ws) return ws.projectId;
  if (page.kind === "agent") {
    for (const [project, staff] of Object.entries(s.staffs)) {
      if (staff.agentId === page.id) return Number(project);
    }
  }
  return null;
}

/**
 * Where Ctrl-J opens a terminal from `page`: a chief's or project's root, a
 * workspace's folder, a session's folder, or the same folder as a terminal.
 * Elsewhere, the root of `fallbackProject` (the one the sidebar shows).
 */
export function shellPlace(
  s: DaemonState,
  page: Page,
  fallbackProject: number | null,
): { cwd: string; projectId: number | null } | null {
  const root = (id: number | null) => {
    const p = id === null ? undefined : project(s, id);
    return p ? { cwd: p.root, projectId: p.id } : null;
  };
  switch (page.kind) {
    case "shell":
      return { cwd: page.cwd, projectId: page.projectId };
    case "chief":
    case "project":
    case "projectEnv":
    case "chiefMemory":
      return root(page.id);
    case "workspace": {
      const ws = workspace(s, page.id);
      return ws ? { cwd: ws.path, projectId: ws.projectId } : null;
    }
    case "agent": {
      const a = agent(s, page.id);
      const ws = workspace(s, a?.workspaceId);
      const cwd = a?.cwd ?? ws?.path;
      return cwd ? { cwd, projectId: ws?.projectId ?? projectOfPage(s, page) } : null;
    }
    default:
      return root(fallbackProject);
  }
}

/** Whether `path` is `folder` or inside it. */
export function isUnder(path: string, folder: string): boolean {
  const base = folder.replace(/\/+$/, "");
  return path === base || path.startsWith(`${base}/`);
}

// MARK: Environment variables

/** A project's own variable names, CLAUDE_CONFIG_DIR first. */
export function projectEnvNames(s: DaemonState, projectId: number): string[] {
  return sortedNames(Object.keys(s.projectEnvs[projectId]?.variables ?? {}));
}

/** The project an agent runs for: its workspace's, or the one whose Chief of Staff it is. */
export function projectOfAgent(s: DaemonState, a: Agent): number | null {
  const ws = workspace(s, a.workspaceId);
  if (ws) return ws.projectId;
  for (const [project, staff] of Object.entries(s.staffs)) {
    if (staff.agentId === a.id) return Number(project);
  }
  return null;
}

/**
 * The CLAUDE_CONFIG_DIR cos gives an agent's project, as stored (`~/…`), or
 * null when cos sets none (the daemon's own, or Claude's default, applies).
 */
export function configDirOf(s: DaemonState, a: Agent): string | null {
  const project = projectOfAgent(s, a);
  const env = project !== null ? s.projectEnvs[project]?.effective : s.globalEnv;
  return env?.[CLAUDE_CONFIG_DIR] ?? null;
}

/** The Claude account a project's agents use, from CLAUDE_CONFIG_DIR, its own or inherited. */
export interface ClaudeAccount {
  /** The value's last path segment: `.claude-personal`. */
  account: string;
  value: string;
  inherited: boolean;
}

export function claudeAccount(s: DaemonState, projectId: number): ClaudeAccount | null {
  const env = s.projectEnvs[projectId];
  const value = env?.effective[CLAUDE_CONFIG_DIR];
  const account = accountOf(value);
  if (!env || value === undefined || !account) return null;
  return { account, value, inherited: !(CLAUDE_CONFIG_DIR in env.variables) };
}

// MARK: The project rail

/** Every agent of a project: its chief, its workspaces' agents and the ones its chief started. */
export function projectAgents(s: DaemonState, project: Project): Agent[] {
  const ids = new Set(project.workspaces.map((w) => w.id));
  const chief = staffAgent(s, project.id);
  return s.agents.filter(
    (a) =>
      (a.workspaceId !== null && ids.has(a.workspaceId)) ||
      a.id === chief?.id ||
      (chief !== undefined && a.spawnedBy === chief.id),
  );
}

/**
 * How many things in a project wait on you: its agents' approvals, trust
 * dialogs and login screens.
 */
export function projectWaitingCount(s: DaemonState, project: Project): number {
  return projectAgents(s, project).filter((a) => agentNeedsYou(s, a)).length;
}

/**
 * The project the sidebar shows: the page's, else the one you were last in
 * (`remembered`), else the first.
 */
export function shownProject(
  s: DaemonState,
  page: Page,
  remembered: number | null,
): Project | undefined {
  const id = projectOfPage(s, page) ?? remembered;
  return (id !== null ? project(s, id) : undefined) ?? s.projects[0];
}

/** How many sessions finished a turn and sit ready for you (chiefs aside). */
export function readyCount(s: DaemonState): number {
  return s.agents.filter((a) => a.role === "user" && a.state === "idle").length;
}

/** How many agents are working right now, chiefs included. */
export function workingCount(s: DaemonState): number {
  return s.agents.filter((a) => a.state === "working" || a.state === "starting").length;
}
