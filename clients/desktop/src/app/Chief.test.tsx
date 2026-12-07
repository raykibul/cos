import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FakeOptions } from "../bridge/fake";
import { SPLIT_KEY } from "../pages/chief/split";
import { fakeStore, settle } from "../test/harness";
import { App } from "./App";
import { type Page, createUiStore } from "./ui";

vi.mock("../terminal/engine", () => ({
  loadEngine: () => Promise.resolve(null),
  createEngine: () =>
    Promise.resolve({
      open: () => undefined,
      write: () => undefined,
      reset: () => undefined,
      resize: () => undefined,
      fitSize: () => ({ cols: 100, rows: 30 }),
      focus: () => undefined,
      onData: () => ({ dispose: () => undefined }),
      dispose: () => undefined,
    }),
}));

async function renderApp(page: Page = { kind: "waiting" }, options: FakeOptions = {}) {
  const harness = fakeStore(options);
  const ui = createUiStore({ page });
  render(<App cos={harness.cos} ui={ui} />);
  await act(async () => {
    await harness.cos.start();
    await settle();
  });
  return { ...harness, ui, user: userEvent.setup() };
}

const sidebar = () => within(screen.getByRole("complementary", { name: "Sidebar" }));
const rail = () => within(screen.getByRole("navigation", { name: "Projects" }));
const main = () => within(screen.getByRole("main"));

/** The session rows of the sidebar, in order. */
function sessionNames(): string[] {
  const tree = sidebar().getByRole("tree", { name: "Sessions" });
  return within(tree)
    .getAllByRole("treeitem")
    .map((row) => row.getAttribute("aria-label")!.split(",")[0]!);
}

describe("project rail", () => {
  it("has a tile per project with its shortcut and what waits on you there", async () => {
    await renderApp();
    const cos = rail().getByRole("button", { name: /^Chief of Staff, cos/ });
    expect(cos).toHaveTextContent("⌘1");
    expect(cos.getAttribute("aria-label")).toMatch(/, \d+ waiting$/);
    expect(rail().getByRole("button", { name: /^Chief of Staff, opal-app/ })).toHaveTextContent(
      "⌘2",
    );
  });

  it("opens a project's chief and shows that project in the sidebar", async () => {
    const { user, ui } = await renderApp();
    await user.click(rail().getByRole("button", { name: /^Chief of Staff, opal-app/ }));
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 2 });
    expect(sidebar().getByRole("heading", { name: "opal-app" })).toBeInTheDocument();
    expect(sidebar().getByRole("button", { name: "Chief of Staff, opal-app" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("opens each project with ⌘1 to ⌘9, even from a terminal", async () => {
    const { user, ui } = await renderApp({ kind: "agent", id: 5 });
    await user.keyboard("{Meta>}2{/Meta}");
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 2 });
    // Back where you left the project, then its chief.
    await user.keyboard("{Meta>}1{/Meta}");
    expect(ui.store.getState().page).toEqual({ kind: "agent", id: 5 });
    await user.keyboard("{Meta>}1{/Meta}");
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 1 });
    // A project that doesn't exist does nothing.
    await user.keyboard("{Meta>}9{/Meta}");
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 1 });
  });
});

describe("sidebar", () => {
  it("shows the project's sessions, one row each, with no workspace rows", async () => {
    await renderApp({ kind: "chief", id: 1 });
    expect(sidebar().getByRole("heading", { name: "cos" })).toBeInTheDocument();
    // The ones waiting on you, then working, ready and stopped.
    expect(sessionNames()).toEqual([
      "Check the docs for broken links",
      "Try the new parser",
      "Add left-pad to the formatter",
      "Fix login bug",
      "Write the release notes",
      "Bump dependencies",
    ]);
    expect(sidebar().queryByRole("button", { name: /^porto/ })).toBeNull();
    expect(sidebar().queryByText("opal-app")).not.toBeInTheDocument();
  });

  it("sorts sessions by where they stand, and names the folder each works in", async () => {
    await renderApp({ kind: "chief", id: 1 });
    const needs = sidebar().getByRole("group", { name: "Needs you, 3 sessions" });
    expect(within(needs).getAllByRole("treeitem")).toHaveLength(3);
    const working = sidebar().getByRole("group", { name: "Working, 1 session" });
    const row = within(working).getByRole("treeitem", { name: /^Fix login bug/ });
    // Its folder, and what Claude last said while it works.
    expect(row).toHaveTextContent("Fix the login flow · Sessions were expiring");
    expect(row).toHaveAttribute(
      "title",
      expect.stringContaining("Shares Fix the login flow with Add left-pad to the formatter"),
    );
    // A session waiting for an answer shows what it asks to do.
    expect(
      within(needs).getByRole("treeitem", { name: /^Add left-pad to the formatter/ }),
    ).toHaveTextContent("npm install left-pad --save");
  });

  it("folds the stopped sessions away, and keeps that choice", async () => {
    const { user } = await renderApp({ kind: "chief", id: 1 });
    const stopped = () => sidebar().getByRole("button", { name: "Stopped, 1 session" });
    expect(stopped()).toHaveAttribute("aria-expanded", "true");
    expect(sidebar().getByRole("treeitem", { name: /^Bump dependencies/ })).toHaveTextContent(
      /exited/,
    );
    await user.click(stopped());
    expect(stopped()).toHaveAttribute("aria-expanded", "false");
    expect(sidebar().queryByRole("treeitem", { name: /^Bump dependencies/ })).toBeNull();
    expect(window.localStorage.getItem("cos.sidebar.stopped")).toBe("hidden");
    await user.click(stopped());
    expect(window.localStorage.getItem("cos.sidebar.stopped")).toBeNull();
  });

  it("filters the sessions by title or folder", async () => {
    const { user } = await renderApp({ kind: "chief", id: 1 });
    const filter = sidebar().getByRole("searchbox", { name: "Filter sessions" });
    await user.type(filter, "login flow");
    expect(sessionNames()).toEqual(["Add left-pad to the formatter", "Fix login bug"]);
    await user.clear(filter);
    await user.type(filter, "zzz");
    expect(sidebar().getByText('No session matches "zzz".')).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(sessionNames()).toHaveLength(6);
  });

  it("shows the project of the page you're on, and keeps it on pages outside one", async () => {
    const { ui } = await renderApp({ kind: "agent", id: 4 });
    expect(sidebar().getByRole("heading", { name: "opal-app" })).toBeInTheDocument();
    act(() => ui.navigate({ kind: "waiting" }));
    expect(sidebar().getByRole("heading", { name: "opal-app" })).toBeInTheDocument();
    act(() => ui.navigate({ kind: "chief", id: 1 }));
    expect(sidebar().getByRole("heading", { name: "cos" })).toBeInTheDocument();
  });

  it("says what a session needs from you", async () => {
    await renderApp({ kind: "chief", id: 1 });
    expect(
      sidebar().getByRole("treeitem", { name: "Add left-pad to the formatter, Needs approval" }),
    ).toHaveTextContent("Approve");
    expect(
      sidebar().getByRole("treeitem", { name: "Try the new parser, Needs trust" }),
    ).toHaveTextContent("Trust");
  });

  it("opens a session from the sidebar beside its chief, or in a tab with ⌘-click", async () => {
    const { user, ui } = await renderApp({ kind: "waiting" });
    act(() => ui.showProject(1));
    const row = () => sidebar().getByRole("treeitem", { name: /Fix login bug/ });
    await user.click(row());
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 1 });
    expect(ui.store.getState().chiefSession).toBe(7);
    const pane = within(screen.getByRole("complementary", { name: "Session beside the chat" }));
    expect(pane.getByRole("heading", { name: "Fix login bug" })).toBeInTheDocument();
    expect(row()).toHaveAttribute("aria-selected", "true");
    expect(within(row()).getByLabelText("Beside the Chief of Staff")).toBeInTheDocument();

    await user.keyboard("{Meta>}");
    await user.click(row());
    await user.keyboard("{/Meta}");
    expect(ui.store.getState().page).toEqual({ kind: "agent", id: 7 });
  });

  it("shows what a session changed beside the chief, and a file's diff on a click", async () => {
    const { user, ui, daemon } = await renderApp({ kind: "chief", id: 1 });
    await user.click(sidebar().getByRole("treeitem", { name: /Fix login bug/ }));
    const pane = () =>
      within(screen.getByRole("complementary", { name: "Session beside the chat" }));
    await user.click(pane().getByRole("button", { name: "Changes" }));
    expect(ui.store.getState().changesOpen).toBe(true);
    expect(pane().queryByRole("textbox", { name: "Message Fix login bug" })).toBeNull();

    const changes = within(await pane().findByRole("region", { name: "Changes" }));
    expect(changes.getByText("5 files changed")).toBeInTheDocument();
    expect(changes.getByText("against origin/main")).toBeInTheDocument();
    expect(
      changes.getByRole("button", { name: "docs/login.png, new, binary" }),
    ).toBeInTheDocument();
    const file = changes.getByRole("button", { name: "src/auth/session.ts, modified, +7 −2" });
    expect(file).toHaveAttribute("aria-expanded", "false");

    await user.click(file);
    const diff = within(await changes.findByRole("group", { name: "Diff of src/auth/session.ts" }));
    expect(diff.getByText("const REFRESH_MARGIN_MS = 60_000;")).toBeInTheDocument();
    expect(daemon.requests.map((r) => r.path)).toContain(
      "/v1/workspaces/3/changes/diff?path=src%2Fauth%2Fsession.ts",
    );

    // Refresh reads the list again.
    daemon.changes.set(3, []);
    await user.click(changes.getByRole("button", { name: "Refresh the changes" }));
    expect(await changes.findByText("Nothing has changed yet")).toBeInTheDocument();

    // The terminal takes the changes' place.
    await user.click(pane().getByRole("button", { name: "Terminal" }));
    expect(ui.store.getState().changesOpen).toBe(false);
    expect(pane().queryByRole("region", { name: "Changes" })).toBeNull();
  });

  it("shows the changes beside the conversation on a session's own page", async () => {
    const { user, ui } = await renderApp({ kind: "agent", id: 7 });
    await user.click(main().getByRole("button", { name: "Show the changes" }));
    const side = within(screen.getByRole("complementary", { name: "Changes" }));
    expect(await side.findByText("5 files changed")).toBeInTheDocument();
    // The conversation stays, so you can answer with the diff in view.
    expect(main().getByRole("textbox", { name: "Message Fix login bug" })).toBeInTheDocument();

    await user.click(main().getByRole("button", { name: "Show the terminal" }));
    expect(ui.store.getState().changesOpen).toBe(false);
    expect(screen.queryByRole("complementary", { name: "Changes" })).toBeNull();
  });

  it("switches the session beside the chief between transcript and terminal", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    await user.click(sidebar().getByRole("treeitem", { name: /Fix login bug/ }));
    const pane = () =>
      within(screen.getByRole("complementary", { name: "Session beside the chat" }));
    const transcript = pane().getByRole("button", { name: "Transcript" });
    expect(transcript).toHaveAttribute("aria-pressed", "true");
    expect(pane().getByRole("textbox", { name: "Message Fix login bug" })).toBeInTheDocument();

    await user.click(pane().getByRole("button", { name: "Terminal" }));
    expect(ui.store.getState().sessionTerminal).toBe(true);
    expect(pane().getByRole("button", { name: "Terminal" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(pane().queryByRole("textbox", { name: "Message Fix login bug" })).toBeNull();

    // Ctrl-Shift-J flips it back, and the chief's own terminal stays shut.
    await user.keyboard("{Control>}{Shift>}j{/Shift}{/Control}");
    expect(ui.store.getState().sessionTerminal).toBe(false);
    expect(ui.store.getState().chiefTerminal).toBe(false);
    expect(pane().getByRole("textbox", { name: "Message Fix login bug" })).toBeInTheDocument();
  });
});

describe("chief page", () => {
  it("shows the conversation: your ask, its tool calls, an update row and its answer", async () => {
    await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    expect(main().getByRole("heading", { level: 1 })).toHaveTextContent("Chief of Staff · cos");
    expect(main().getByText("Ready for your next message")).toBeInTheDocument();
    expect(log.getByText(/Logins expire after five minutes/)).toBeInTheDocument();
    expect(log.getAllByRole("button", { name: /^Session started: / })).toHaveLength(2);
    // The answer's numbered list, rendered as markdown.
    const items = log
      .getAllByRole("listitem")
      .filter((li) => !li.closest('[aria-label="Files sent"]'))
      .map((li) => li.textContent);
    expect(items).toEqual([
      expect.stringMatching(/^Review and merge lisbon/),
      expect.stringMatching(/^Trust the folder in porto/),
      expect.stringMatching(/^Finish the release notes/),
    ]);
    // A wakeup isn't shown as your message.
    expect(log.queryByText(/\[cos ·/)).not.toBeInTheDocument();
  });

  it("shows the files you sent with your ask", async () => {
    await renderApp({ kind: "chief", id: 1 });
    const sent = within(await screen.findByRole("list", { name: "Files sent" }));
    expect(await sent.findByRole("img", { name: "login-expired.svg" })).toHaveAttribute(
      "src",
      expect.stringMatching(/^data:image\/svg\+xml;base64,/),
    );
    expect(sent.getByText("auth.log")).toBeInTheDocument();
  });

  it("attaches a file, uploads it at once, and sends it with the message", async () => {
    const { user, bridge } = await renderApp({ kind: "chief", id: 1 });
    const input = screen.getByTestId("attach-input");
    const file = new File(["fn main() {}"], "main rs notes.txt", { type: "text/plain" });
    await user.upload(input, file);
    const chips = within(screen.getByRole("list", { name: "Attached files" }));
    expect(await chips.findByText("main-rs-notes.txt")).toBeInTheDocument();
    await user.type(
      screen.getByRole("textbox", { name: "Message the Chief of Staff" }),
      "Read this",
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(screen.queryByRole("list", { name: "Attached files" })).not.toBeInTheDocument();
    const posted = bridge.daemon.requests.find((r) => r.path.endsWith("/staff/message"));
    expect(posted?.body).toEqual({ text: "Read this", attachments: ["main-rs-notes.txt"] });
    const log = within(screen.getByRole("log"));
    expect(await log.findByText("main-rs-notes.txt")).toBeInTheDocument();
  });

  it("sends files without text, and can take one back before sending", async () => {
    const { user, bridge } = await renderApp({ kind: "chief", id: 1 });
    const input = screen.getByTestId("attach-input");
    await user.upload(input, [
      new File(["a"], "a.txt", { type: "text/plain" }),
      new File(["b"], "b.txt", { type: "text/plain" }),
    ]);
    const chips = within(screen.getByRole("list", { name: "Attached files" }));
    await chips.findByText("b.txt");
    await user.click(chips.getByRole("button", { name: "Remove a.txt" }));
    expect(chips.queryByText("a.txt")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    const posted = bridge.daemon.requests.find((r) => r.path.endsWith("/staff/message"));
    expect(posted?.body).toEqual({ text: "", attachments: ["b.txt"] });
  });

  it("expands a tool row and an update row", async () => {
    const { user } = await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    const [read] = log.getAllByRole("button", { name: /Checked on an agent/ });
    expect(read).toHaveAttribute("aria-expanded", "false");
    await user.click(read!);
    expect(read).toHaveAttribute("aria-expanded", "true");
    expect(log.getByText("mcp__cos__agent_read")).toBeInTheDocument();

    const updates = log.getByRole("button", { name: "2 updates from agents" });
    await user.click(updates);
    expect(
      within(updates.parentElement!.parentElement!).getByText("Fix login bug"),
    ).toBeInTheDocument();
    expect(
      log.getByText("Waiting for your approval: npm install left-pad --save"),
    ).toBeInTheDocument();
  });

  it("sends a message: it shows at once and once only after the transcript catches up", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    const box = screen.getByRole("textbox", { name: "Message the Chief of Staff" });
    await user.type(box, "Start on the release notes{Enter}");
    expect(box).toHaveValue("");
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "POST",
      path: "/v1/projects/1/staff/message",
      body: { text: "Start on the release notes" },
    });
    expect(within(screen.getByRole("log")).getAllByText("Start on the release notes")).toHaveLength(
      1,
    );
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  });

  it("replies to one of its messages: the quote shows in the composer and goes along", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    const answer = log
      .getByText(/Here's where things stand/)
      .closest<HTMLElement>(".group\\/message")!;
    await user.click(within(answer).getByRole("button", { name: "Reply" }));
    const quoted = screen.getByRole("group", { name: "Replying to the Chief of Staff" });
    expect(quoted).toHaveTextContent(/Here's where things stand/);
    const box = screen.getByRole("textbox", { name: "Message the Chief of Staff" });
    expect(box).toHaveFocus();
    await user.type(box, "Make it ten{Enter}");
    await act(() => settle());
    const sent = daemon.requests.find((r) => r.path === "/v1/projects/1/staff/message");
    const text = (sent?.body as { text: string }).text;
    expect(text).toMatch(
      /^Replying to your message:\n> Here's where things stand\.\n>\n> \*\*The login/,
    );
    expect(text).toMatch(/\n\nMake it ten$/);
    expect(screen.queryByRole("group", { name: /^Replying to/ })).not.toBeInTheDocument();
    // Your bubble shows what you wrote, with the quote above it.
    const reply = log.getByRole("figure", { name: "Replying to the Chief of Staff" });
    expect(reply).toHaveTextContent(/You replied to the Chief of Staff/);
    expect(log.getByText("Make it ten")).toBeInTheDocument();
    expect(log.queryByText(/Replying to your message:/)).not.toBeInTheDocument();
  });

  it("drops a reply with × or Escape", async () => {
    const { user } = await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    // Your own ask, the first message.
    const [first] = log.getAllByRole("button", { name: "Reply" });
    await user.click(first!);
    expect(screen.getByRole("group", { name: "Replying to yourself" })).toHaveTextContent(
      /Logins expire after five minutes/,
    );
    await user.click(screen.getByRole("button", { name: "Cancel reply" }));
    expect(screen.queryByRole("group", { name: /^Replying to/ })).not.toBeInTheDocument();
    await user.click(first!);
    expect(screen.getByRole("group", { name: /^Replying to/ })).toBeInTheDocument();
    // Escape is the composer's key, and it takes the cursor a frame after Reply.
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Message the Chief of Staff" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: /^Replying to/ })).not.toBeInTheDocument();
  });

  it("shows Sending… while the daemon hasn't answered", async () => {
    const { user, bridge } = await renderApp({ kind: "chief", id: 1 });
    let release = () => undefined as void;
    const original = bridge.daemonRequest.bind(bridge);
    vi.spyOn(bridge, "daemonRequest").mockImplementation(async (method, path, body) => {
      if (path.endsWith("/staff/message")) await new Promise<void>((r) => (release = r));
      return original(method, path, body);
    });
    await user.type(
      screen.getByRole("textbox", { name: "Message the Chief of Staff" }),
      "Hold on{Enter}",
    );
    expect(within(screen.getByRole("log")).getByText("Hold on")).toBeInTheDocument();
    expect(screen.getAllByText("Sending…").length).toBeGreaterThan(0);
    await act(async () => {
      release();
      await settle();
    });
    expect(screen.queryByText("Sending…")).not.toBeInTheDocument();
  });

  it("shows the empty state before it starts, and a suggestion fills the composer", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 2 });
    expect(main().getByText("Not started")).toBeInTheDocument();
    expect(main().getByRole("heading", { name: "Coordinate opal-app" })).toBeInTheDocument();
    const suggestions = [
      "Plan the next feature and split it across agents",
      "Review what every workspace is doing right now",
      "Collect the open questions from running agents",
    ];
    for (const text of suggestions)
      expect(main().getByRole("button", { name: text })).toBeVisible();
    daemon.requests.length = 0;
    await user.click(main().getByRole("button", { name: suggestions[1] }));
    expect(screen.getByRole("textbox", { name: "Message the Chief of Staff" })).toHaveValue(
      suggestions[1],
    );
    // Filling doesn't send.
    expect(daemon.requests.some((r) => r.method === "POST")).toBe(false);
  });

  it("lists the agents it started that wait on you, and answers them there", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    const strip = within(screen.getByRole("region", { name: "Agents waiting on you" }));
    expect(strip.getByText("Add left-pad to the formatter")).toBeInTheDocument();
    expect(strip.getByText("npm install left-pad --save")).toBeInTheDocument();
    await user.click(strip.getByRole("button", { name: "Allow" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "POST",
      path: "/v1/approvals/12",
      body: { decision: "allow" },
    });
    expect(screen.queryByRole("region", { name: "Agents waiting on you" })).not.toBeInTheDocument();
  });

  it("denies the first request with ⌘⌫, but not while you're typing", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    const strip = within(screen.getByRole("region", { name: "Agents waiting on you" }));
    expect(strip.getByRole("button", { name: "Deny" })).toHaveAttribute(
      "aria-keyshortcuts",
      "Meta+Backspace",
    );
    const box = screen.getByRole("textbox", { name: "Message the Chief of Staff" });
    await user.type(box, "hold on");
    await user.keyboard("{Meta>}{Backspace}{/Meta}");
    await act(() => settle());
    expect(daemon.requests.some((r) => r.path === "/v1/approvals/12")).toBe(false);
    await user.clear(box);
    await user.keyboard("{Meta>}{Backspace}{/Meta}");
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "POST",
      path: "/v1/approvals/12",
      body: { decision: "deny" },
    });
  });

  it("opens its terminal in a split and changes its model", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: "Show the chief's terminal" }));
    expect(screen.getByRole("complementary", { name: "The chief's terminal" })).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Hide the chief's terminal", pressed: true }),
    );
    expect(screen.queryByRole("complementary", { name: "The chief's terminal" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Model: Opus" }));
    await user.click(screen.getByRole("menuitem", { name: "Sonnet" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/1/staff",
      body: { model: "sonnet" },
    });
    expect(screen.getByRole("button", { name: "Model: Sonnet" })).toBeInTheDocument();
  });

  it("shows how full its context is, with the exact numbers in the tooltip", async () => {
    await renderApp({ kind: "chief", id: 1 });
    const meter = screen.getByRole("meter", { name: "84,123 of 200,000 tokens in context" });
    expect(meter).toHaveTextContent("42% context");
    expect(meter).toHaveAttribute("aria-valuenow", "42");
  });

  it("pauses coordination from the menu, says so above the composer, and resumes", async () => {
    const { user, daemon } = await renderApp({ kind: "chief", id: 1 });
    expect(screen.queryByRole("region", { name: "Coordination paused" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Chief of Staff actions" }));
    await user.click(screen.getByRole("menuitem", { name: /^Pause coordination/ }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/1/staff",
      body: { paused: true },
    });
    const strip = screen.getByRole("region", { name: "Coordination paused" });
    expect(strip).toHaveTextContent("Coordination paused · no updates waiting");

    await user.click(screen.getByRole("button", { name: "Chief of Staff actions" }));
    expect(screen.getByRole("menuitem", { name: /^Resume coordination/ })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(within(strip).getByRole("button", { name: "Resume" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/1/staff",
      body: { paused: false },
    });
    expect(screen.queryByRole("region", { name: "Coordination paused" })).toBeNull();
  });

  it("starts a new session from the menu, and the chat starts over", async () => {
    const { user, daemon, cos } = await renderApp({ kind: "chief", id: 1 });
    const before = cos.get().agents.find((a) => a.id === 40)?.sessionId;
    expect(screen.getByText(/Logins expire after five minutes/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chief of Staff actions" }));
    await user.click(screen.getByRole("menuitem", { name: /^New session/ }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "POST",
      path: "/v1/projects/1/staff/new-session",
      body: null,
    });
    expect(cos.get().agents.find((a) => a.id === 40)?.sessionId).not.toBe(before);
    expect(screen.queryByText(/Logins expire after five minutes/)).toBeNull();
  });

  it("counts the updates waiting while paused, and they go once it resumes", async () => {
    const { user, cos } = await renderApp({ kind: "chief", id: 1 }, { staffPaused: true });
    const strip = screen.getByRole("region", { name: "Coordination paused" });
    expect(strip).toHaveTextContent("Coordination paused · 3 updates waiting");
    await user.click(within(strip).getByRole("button", { name: "Resume" }));
    await act(() => settle());
    expect(cos.get().staffs[1]).toMatchObject({ paused: false, updatesWaiting: 0 });
  });
});

describe("sessions the chief started", () => {
  it("shows each as a card with its live state, and opens it beside the chat", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    const card = log.getByRole("button", { name: /^Session started: Fix login bug/ });
    expect(card).toHaveTextContent("Fix the login flow · opus");
    expect(card).toHaveTextContent("Working");
    expect(card).toHaveAttribute("aria-pressed", "false");

    await user.click(card);
    expect(ui.store.getState().chiefSession).toBe(7);
    expect(card).toHaveAttribute("aria-pressed", "true");
    const side = within(screen.getByRole("complementary", { name: "Session beside the chat" }));
    expect(side.getByRole("heading", { name: "Fix login bug" })).toBeInTheDocument();
    expect(side.getByRole("textbox", { name: "Message Fix login bug" })).toBeInTheDocument();
    // The chief's page stays: the session is beside it, not instead of it.
    expect(ui.store.getState().page).toEqual({ kind: "chief", id: 1 });

    // Another card swaps it; the chief's terminal takes its place; × closes.
    await user.click(log.getByRole("button", { name: /^Session started: Add left-pad/ }));
    expect(
      side.getByRole("heading", { name: "Add left-pad to the formatter" }),
    ).toBeInTheDocument();
    await user.click(side.getByRole("button", { name: "Close the session" }));
    expect(screen.queryByRole("complementary", { name: "Session beside the chat" })).toBeNull();
  });

  it("shows a message it gave a session as a card that opens it beside the chat", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    const log = within(screen.getByRole("log"));
    const card = log.getByRole("button", { name: /^Messaged Fix login bug/ });
    expect(card).toHaveTextContent("run the whole suite before I call it ready");
    expect(card).not.toHaveTextContent("agent 7:");
    await user.click(card);
    expect(ui.store.getState().chiefSession).toBe(7);
  });

  it("opens a session in a tab from its card", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: "Open Fix login bug in a tab" }));
    expect(ui.store.getState().page).toEqual({ kind: "agent", id: 7 });
  });

  it("gives the chief's terminal the right side, and the session back when it closes", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: /^Session started: Fix login bug/ }));
    await user.click(screen.getByRole("button", { name: "Show the chief's terminal" }));
    expect(screen.queryByRole("complementary", { name: "Session beside the chat" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "The chief's terminal" })).toBeInTheDocument();
    expect(ui.store.getState().chiefSession).toBeNull();
  });

  it("doesn't show one project's session beside another project's chief", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: /^Session started: Fix login bug/ }));
    act(() => ui.navigate({ kind: "chief", id: 2 }));
    expect(screen.queryByRole("complementary", { name: "Session beside the chat" })).toBeNull();
  });
});

describe("identity & memory page", () => {
  it("opens from the chief's header and shows its brief and notes", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: "Identity & memory" }));
    expect(ui.store.getState().page).toEqual({ kind: "chiefMemory", id: 1 });
    await act(() => settle());
    expect(screen.getByRole("textbox", { name: "Brief" })).toHaveValue(
      "Ship 0.2: login fix, left-pad, release notes.",
    );
    const notes = screen.getByRole("list", { name: "Memory notes" });
    expect(
      within(notes)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["release-process", "testing", "user-preferences"]);
    await user.click(within(notes).getByRole("button", { name: "Show testing" }));
    expect(within(notes).getByText(/extend cos-fake-claude/)).toBeInTheDocument();
  });

  it("saves the brief you write, and Revert puts the old one back", async () => {
    const { user, daemon, cos } = await renderApp({ kind: "chiefMemory", id: 1 });
    const brief = screen.getByRole("textbox", { name: "Brief" });
    const save = screen.getByRole("button", { name: "Save brief" });
    expect(save).toBeDisabled();

    await user.clear(brief);
    await user.type(brief, "Only the login fix");
    await user.click(screen.getByRole("button", { name: "Revert" }));
    expect(brief).toHaveValue("Ship 0.2: login fix, left-pad, release notes.");

    await user.clear(brief);
    await user.type(brief, "  Only the login fix this week.  ");
    await user.click(save);
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/1/staff",
      body: { brief: "  Only the login fix this week.  " },
    });
    expect(cos.get().staffs[1]?.brief).toBe("Only the login fix this week.");
    expect(brief).toHaveValue("Only the login fix this week.");
    expect(screen.getByText(/Saved\. It reads the new brief/)).toBeInTheDocument();
  });

  it("saves the identity you write, counting its words", async () => {
    const { user, daemon, cos } = await renderApp({ kind: "chiefMemory", id: 2 });
    const identity = screen.getByRole("textbox", { name: "Identity" });
    expect(identity).toHaveValue("");
    expect(screen.getByText("Only you can change this")).toBeInTheDocument();
    expect(screen.getByText("0 / ~500 words")).toBeInTheDocument();

    await user.type(identity, "You are Ada. Be terse and careful.");
    expect(screen.getByText("7 / ~500 words")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save identity" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/2/staff",
      body: { identity: "You are Ada. Be terse and careful." },
    });
    expect(cos.get().staffs[2]?.identity).toBe("You are Ada. Be terse and careful.");
    expect(screen.getByText(/Saved\. It takes this identity/)).toBeInTheDocument();
  });

  it("refuses an identity over 8 KiB before sending it", async () => {
    const { user } = await renderApp({ kind: "chiefMemory", id: 1 });
    const identity = screen.getByRole("textbox", { name: "Identity" });
    expect((identity as HTMLTextAreaElement).value).toMatch(/^You are Ada/);
    await user.click(identity);
    await user.paste("x".repeat(8200));
    expect(screen.getByText(/\/ 8,192 bytes/)).toHaveClass("text-tone-red");
    expect(screen.getByRole("button", { name: "Save identity" })).toBeDisabled();
  });

  it("refuses a brief over 4 KiB before sending it", async () => {
    const { user } = await renderApp({ kind: "chiefMemory", id: 1 });
    const brief = screen.getByRole("textbox", { name: "Brief" });
    await user.click(brief);
    await user.paste("x".repeat(4100));
    expect(screen.getByText(/\/ 4,096 bytes/)).toHaveClass("text-tone-red");
    expect(screen.getByRole("button", { name: "Save brief" })).toBeDisabled();
  });

  it("adds a note, edits it, deletes it and undoes the delete", async () => {
    const { user, daemon } = await renderApp({ kind: "chiefMemory", id: 1 });
    await user.click(screen.getByRole("button", { name: "Add note" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a memory note" }));
    await user.type(sheet.getByRole("textbox", { name: "Name" }), "Deploys");
    await user.type(sheet.getByRole("textbox", { name: "Description" }), "Where cos deploys");
    await user.type(sheet.getByRole("textbox", { name: "Note" }), "Nowhere yet: releases only.");
    await user.click(sheet.getByRole("button", { name: "Add note" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "PUT",
      path: "/v1/projects/1/staff/memory/deploys",
      body: { description: "Where cos deploys", body: "Nowhere yet: releases only." },
    });
    const notes = () => within(screen.getByRole("list", { name: "Memory notes" }));
    expect(notes().getByRole("listitem", { name: "deploys" })).toHaveTextContent(
      "Where cos deploys",
    );

    await user.click(notes().getByRole("button", { name: "Edit deploys" }));
    const edit = within(screen.getByRole("dialog", { name: "Edit deploys" }));
    expect(edit.getByRole("textbox", { name: "Name" })).toHaveAttribute("readonly");
    const description = edit.getByRole("textbox", { name: "Description" });
    await user.clear(description);
    await user.type(description, "Where cos is deployed");
    await user.click(edit.getByRole("button", { name: "Save" }));
    await act(() => settle());
    expect(notes().getByRole("listitem", { name: "deploys" })).toHaveTextContent(
      "Where cos is deployed",
    );

    await user.click(notes().getByRole("button", { name: "Delete deploys" }));
    await act(() => settle());
    expect(daemon.requests).toContainEqual({
      method: "DELETE",
      path: "/v1/projects/1/staff/memory/deploys",
      body: null,
    });
    expect(notes().queryByRole("listitem", { name: "deploys" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await act(() => settle());
    expect(notes().getByRole("listitem", { name: "deploys" })).toHaveTextContent(
      "Where cos is deployed",
    );
  });

  it("checks a new note before sending it", async () => {
    const { user, daemon } = await renderApp({ kind: "chiefMemory", id: 1 });
    await user.click(screen.getByRole("button", { name: "Add note" }));
    const sheet = within(screen.getByRole("dialog", { name: "Add a memory note" }));
    await user.type(sheet.getByRole("textbox", { name: "Name" }), "-bad-");
    await user.click(sheet.getByRole("button", { name: "Add note" }));
    expect(sheet.getByText(/Use lowercase letters, digits and dashes/)).toBeInTheDocument();
    expect(sheet.getByText(/Say in a line what the note holds/)).toBeInTheDocument();
    expect(sheet.getByText(/Write what the chief should know/)).toBeInTheDocument();
    expect(daemon.requests.some((r) => r.path.includes("/staff/memory/"))).toBe(false);
  });

  it("offers a brief on a chief that hasn't started, and says when there are no notes", async () => {
    const { user, ui } = await renderApp({ kind: "chief", id: 2 });
    await user.click(screen.getByRole("button", { name: /Give it a brief first/ }));
    expect(ui.store.getState().page).toEqual({ kind: "chiefMemory", id: 2 });
    await act(() => settle());
    expect(screen.getByRole("textbox", { name: "Brief" })).toHaveValue("");
    expect(screen.getByText(/No notes yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New session" })).toBeNull();
  });
});

describe("the terminal split", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const pane = () => screen.getByRole("complementary", { name: "The chief's terminal" });
  const divider = () => screen.getByRole("separator", { name: "Resize the chief's terminal" });

  it("keeps the width you set for next time, and double-click resets it", async () => {
    const { user } = await renderApp({ kind: "chief", id: 1 });
    await user.click(screen.getByRole("button", { name: "Show the chief's terminal" }));
    // jsdom lays nothing out, so the default is the floor.
    expect(pane().style.width).toBe("360px");
    divider().focus();
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(pane().style.width).toBe("408px");
    expect(localStorage.getItem(SPLIT_KEY)).toBe("408");

    await user.click(
      screen.getByRole("button", { name: "Hide the chief's terminal", pressed: true }),
    );
    await user.click(screen.getByRole("button", { name: "Show the chief's terminal" }));
    expect(pane().style.width).toBe("408px");
    expect(divider()).toHaveAttribute("aria-valuenow", "408");

    await user.dblClick(divider());
    expect(pane().style.width).toBe("360px");
    expect(localStorage.getItem(SPLIT_KEY)).toBeNull();
  });

  it("still opens and resizes when storage refuses", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { user } = await renderApp({ kind: "chief", id: 1 }, {});
    await user.click(screen.getByRole("button", { name: "Show the chief's terminal" }));
    divider().focus();
    await user.keyboard("{ArrowLeft}");
    expect(pane().style.width).toBe("384px");
  });
});

describe("workspace page", () => {
  it("shows its sessions as cards, the one waiting on you first, with the chief's mark", async () => {
    const { user, ui } = await renderApp({ kind: "workspace", id: 3 });
    const cards = within(main().getByRole("list", { name: "Sessions" })).getAllByRole("article");
    const first = cards[0]!;
    expect(first).toHaveAccessibleName("Add left-pad to the formatter");
    expect(within(first).getByRole("img", { name: "Started by the Chief of Staff" })).toBeVisible();
    expect(within(first).getByText("Claude wants to run")).toBeInTheDocument();
    expect(within(first).getByRole("button", { name: /Allow/ })).toBeInTheDocument();
    const login = cards.find((c) => c.getAttribute("aria-label") === "Fix login bug")!;
    await user.click(within(login).getByRole("button", { name: "Fix login bug" }));
    const page = ui.store.getState().page;
    expect(page.kind).toBe("agent");
  });

  it("creates a workspace without a title", async () => {
    const { user, daemon, ui } = await renderApp({ kind: "chief", id: 2 });
    await user.click(sidebar().getByRole("button", { name: "More for opal-app" }));
    await user.click(screen.getByRole("menuitem", { name: "New workspace…" }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText(/opal-app\/<city>/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Create workspace" }));
    await act(() => settle());
    const created = daemon.requests.find((r) => r.path === "/v1/projects/2/workspaces");
    expect(created?.body).toEqual({ base: "origin" });
    const page = ui.store.getState().page;
    expect(page.kind).toBe("workspace");
    expect(main().getByRole("heading", { level: 1 })).toHaveTextContent("lima");
    expect(main().getByText("opal-app/lima")).toBeInTheDocument();
  });
});
