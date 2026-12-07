# iPhone app

The iPhone app is SwiftUI in `clients/iphone`, built on `clients/shared/CosKit`. It reaches a cos daemon on a Mac or a server over Tailscale, the same way `cos --host` and the desktop app's hosts do. How to build it and put it on your phone is in [its README](../clients/iphone/README.md).

Version 1 has **no push notifications**: it is current while it is open, and catches up when it comes back to the foreground. The plan for push is at the end, along with what the daemon needs for it.

## Hosts

- **Adding:** by Tailscale name (`my-mac`, `my-mac.tail1234.ts.net`) or address (`100.101.102.103`, `[fd7a:…]`), with an optional `:port` (default 7700). The address is read as the CLI's `--host` reads it (`CosEndpoint.parse`, mirroring `cos-bridge`'s `parse_address`), so a URL, a path or a space is refused with the same message. Once one host is saved, the add screen also lists the rest of the tailnet (below).
- **First run:** with no host saved, the add screen says "Add your first machine by its Tailscale name (for example `my-mac`) or `100.x` address. After that, cos lists the rest of your tailnet here." above the address field.
- **Saved:** names and addresses in `UserDefaults`, plus which one is current. Nothing secret: Tailscale identifies the phone, and the host approves it.
- **Hosts tab:** switch by tapping, rename or remove by swiping, reorder with Edit. "Found on your tailnet" lists machines running cos that aren't saved yet, each with Connect. It shows the current host's address, status, cos version and event count, and the setup steps.
- **Switching** stops the old host's session and starts a new one, so nothing from the previous host stays on screen. A host is followed only while the app is in the foreground (`scenePhase`).

## Your tailnet

An iPhone app can't ask Tailscale who is on the tailnet: there's no CLI and no shared API. A host can, so the app asks every saved host that answers (reachable and approved) for `GET /v1/tailnet/peers`, all at once with a 5 s limit each, and merges the lists by Tailscale node ID (`TailnetListing.merge` in `Cos/Model/Tailnet.swift`). `running` from any host wins, as does online, and the latest "last seen".

The add screen shows **On your tailnet** above the manual name/address field, with "via build-box and studio" under the title, and pull to refresh. Each row has an OS icon, the name, `os · 100.x`, and a chip:

| Chip | When | Action |
|---|---|---|
| **cos running** (green) | Online, cos answers on its port, not saved. | **Connect** saves it by its `address` under its Tailscale name and switches to it. The host there then asks you to approve the phone as usual. |
| **Online** | Online, no cos. | |
| **Offline · seen 3h ago** | Offline (the time when Tailscale knows it). | |
| **Added** | Already saved, matched by address (its IPs, MagicDNS name or `address`) or by name. | |

The phone itself (`is_you`) is never listed. Machines of other Tailscale users and tagged ones (`mine: false`) can't be approved, so they sit behind "Show N other devices". The hosts tab's **Found on your tailnet** shows just the unsaved machines running cos.

A host with an older cos answers 403 `host_only` for the peer list over the tailnet: it adds nothing, and the section says "Update cos on <host> to list your tailnet here." A host whose Tailscale isn't usable says why. Hosts that can't be reached or refuse the phone are skipped silently; their own screens say why.

## Connection states

Each state fills the screen in place of the tab's content. Once the lists have loaded, a lost connection shows a banner over what was loaded instead.

| State | Shown as |
|---|---|
| `403 device_pending` | "Approve this iPhone on <host>", the command from the daemon's message (`cos devices approve <n>`) with Copy, the daemon's own words, and "Checking again every few seconds…". The event follower retries with backoff (0.5 s doubling to 5 s), so approving it on the host lets the app in by itself. |
| `403 device_denied` | "<host> denied this iPhone", with the daemon's message on how to start over. |
| `403 wrong_user`, `unknown_peer`, `tagged_device`, `host_only` | What the code means and what to do, with the daemon's message. |
| `503 tailscale_unavailable` | Tailscale isn't usable on the host; retried. |
| Can't reach | The name doesn't resolve, the port is closed, or there's no route: the error's detail, and three checks (Tailscale on both devices, `cos status`, `cos remote status`). Retried. |

Any other error code is shown with its daemon message: `RefusalCode` is an open type.

## Screens

Two tabs: **Chiefs** (the home tab, with a badge of what waits on you) and **Hosts**. The host chip at the top left switches hosts from Chiefs. The layout follows a messaging app: one chat per project's Chief of Staff, and a project's workspaces and sessions one menu away.

- **Chiefs:** every project's Chief of Staff as a chat row, the most recently active first; chiefs that never started go last. Each row has the project's avatar (its initial on a colour picked from its name), the time of its last activity, and a preview: "2 sessions working…" while the agents it started work (as a chat app shows "typing…"), else what it last said as one plain line, or "Not started". An orange count is what waits on you in that project; an orange dot means it did something since you last opened its chat on this phone (`ReadMarks`, kept per host in `UserDefaults`; a chat never opened here isn't marked).
  - Above the rows: chips for All, Needs you and Working, search by name or preview, and two sections that show only when they have something.
  - **Needs you · N:** the first thing that waits on you as its whole card, so an approval is answered from the home screen: the command, the policy's reason, Deny and Allow, and "Details, or deny with a note" (the approval sheet, below). Under it, "Then: 1 trust dialog · 1 login" opens Waiting on you, as See all does.
  - **Running now · N:** the sessions at work on this host (`working` or `starting`, chiefs left out), the most recently active first, as cards that scroll sideways: the title, the last thing it said as a plain line, and "atlas · lisbon · 4m". A card opens the session's chat.
  - Swipe a row (or long-press it) for its workspaces and sessions, or the chief's terminal.
- **Waiting on you** (`-screen waiting`, from See all): pending approvals with the command, the policy's reason, Deny, Allow and Details; agents at Claude's trust dialog (Trust folder); agents on Claude's login screen (`needs_login`, with `cos agent attach <id>` to log in on the host). Each card opens its agent.
- **Approval sheet** (`ApprovalSheet`, from Details on a waiting card or a waiting message in a chat): what you need to decide without opening the terminal. It has when it was asked, the session's title, project, workspace and model, the command and the policy's reason, what the session said just before (its `last_message`), and "So far in porto: 1 file changed +2 −1", which opens Changes. **Deny and say what to do instead** is a note that goes with the denial (`message` on `POST /v1/approvals/{id}`), which Claude reads as the reason; with a note typed the button reads "Deny with note" and Allow is off. The sheet closes when the approval is answered somewhere else.
- **Chief of Staff chat:** read from its transcript (`GET /v1/agents/{id}/transcript?after=N`) over a dotted wallpaper. Your messages are bubbles on the right, its replies are markdown bubbles on the left, each with its time; tool calls are slim rows (the `cos` tools in words: "Started an agent"; a tool's JSON arguments never show: the row has its message, command or prompt, or the agent a `cos` tool is about, from CosKit's `ToolCall.detail`); a `[cos · N updates]` wakeup is an "N updates from sessions" chip that expands. A session the chief started (`mcp__cos__agent_spawn`) is a **Session started** card with its title, branch, model and live state; tapping it opens the session's chat, and its Chat and Terminal buttons open either; it finds the agent by the `agent_id` the daemon adds to the tool row, else by title. Claude's `<task-notification>` (a subagent or background command the chief ran inside its own session finished) is an **Agent finished** card with the time it took and the first lines of its result, never a raw bubble; Read the report opens the whole result as markdown in a sheet, with Copy and Reply to the chief about it. Agents it started that wait on you come last, as messages with their buttons in them: Allow and Deny for an approval, Trust folder for the trust dialog, and Open its terminal. The composer posts to `/staff/message`, which starts the chief if needed; a failed message offers Retry and Discard. It reads again on each `agent.transcript` event for its agent. An unstarted chief shows three suggestions.
  - **Shell mode (`!`):** a command you ran in Claude's terminal with `!` shows once, as your `! cmd` bubble, with what it printed under it in a code box (red when it printed only errors; long output folds to 8 lines with Show all). The daemon sends the output as a `shell_output` tool row; an older daemon's raw `<bash-input>` and `<bash-stdout>` tags are read the same way (CosKit, `TranscriptMessage`). In the chief's chat and sessions'.
  - **Scrolling** (`ChatScroll`, in the chief's chat and sessions'): a chat opens at its end and stays there as rows arrive, as a reply grows and as the keyboard comes up, for as long as you are reading the end (within 80 points of it). Once you scroll up it leaves you where you are, with a round **jump to latest** button over the composer that counts the rows that came meanwhile ("3 new"); the button or a message you send brings you back. A chat shorter than the screen starts at the top. Whether you are at the end changes only when a scroll of your own comes to rest, so the keyboard or a new row is never read as you scrolling away. The composer's background is opaque down to the screen's edge, and the tab bar is hidden on every pushed screen (chats, Waiting, a workspace, Changes), so nothing shows through or sits over the last row.
  - **Sessions strip:** under the chief's title, its project's sessions that need you (orange, first) and the ones working, as chips; a chip opens that session's chat. It isn't there when none does either.
  - **Folded steps:** three or more tool calls in a row fold into one row, "5 steps · searched once, read 3 files, ran 1 command · 1m 50s", which opens to the calls (`Chat.folded`, `StepKind`). Fewer stay rows of their own, and so do Session started cards. In the chief's chat and sessions'.
  - **Quick replies:** when the last message lists two to six numbered choices and asks which one, they show as buttons over the message box while it is empty; a tap sends "Go with 2: <its title>". The rules are the desktop's (`domain/options.ts`), ported to CosKit as `ReplyOption.options(in:)` with the same test cases. In the chief's chat and sessions'.
  - **Stop:** while Claude is mid-turn and the message box is empty, the send button is a stop button. It presses Esc in the agent's terminal (`POST /v1/agents/{id}/keys`), so the turn stops and the session stays. Typing brings Send back.
  - **Replying to a message**, as in Messenger, in the chief's chat and a session's: long-press a reply (or one of your messages) for Reply. The quote shows on top of the composer, "Replying to the Chief of Staff" (or Claude, or yourself), with × to drop it, and the composer takes the cursor. The quote goes in the message's text, so the chief and Claude read it and the daemon needs nothing new: `Replying to your message:` (or `Replying to my earlier message:`), the quote as a Markdown blockquote (cut to about 400 characters at a word), a blank line, then what you wrote (CosKit's `ChatReply`, the same shape as the desktop's `domain/reply.ts`). The app finds that shape again in the transcript and shows "↩ You replied to the Chief of Staff" with the quote, muted, at the top of your bubble. Replying to your own reply quotes what you wrote, not its quote.
  - **Ticks** on your messages, as a messaging app has them: a clock while the phone sends it; ✓ once cos has it (while the chief is mid-task it waits in cos's inbox and goes in when the chief pauses); ✓✓ once it is in the transcript (Claude has it); blue ✓✓ once Claude has started on it (its next transcript entry is Claude's own, or the chief is working right after your message). Long-press a message for Info (when each happened; the Sent time is known only for what this phone sent while the app ran) and Copy.
  - **Files:** the paperclip left of the message box offers Photos (the system picker, up to 20; HEIC and other kinds go as JPEG, PNG, JPEG, GIF and WebP as they are) and Files (iCloud Drive, On My iPhone, any file provider). Each file uploads into the chief's worktree as soon as you pick it (`POST /v1/projects/{id}/staff/attachments`) and sits above the box as a chip with a thumbnail, "Uploading…", its size or why it failed (over 32 MB, more than 20), and × to take it off. Send waits for the uploads, and a message may be files only; a failed message keeps its files for Retry. In your bubble, pictures show above the text (tap one for the whole picture) and other files as a row with their size. Pictures you picked show at once; others come from `GET /v1/agents/{id}/attachments/{name}`, fetched once per chat.
  - **Typing:** while the chief works (`working` or `starting`), the title says "typing…" and the chat ends with moving dots and its latest tool call with how long ago it started ("cargo test · 12s"), unless it has written since. Tapping it opens the chief's terminal. The chiefs list shows "typing…" too.
  - The title (avatar, name, "2 sessions working…" or its state) opens its info page. The terminal button opens the chief's terminal.
  - The **⋯ menu:** Workspaces and Sessions (each with a count, opening the info page on that tab), Identity & memory, the chief's terminal, New shell in the project (below), New session (once it has started) and Stop Chief of Staff (with a confirmation; its sessions keep running and your next message starts it again).
  - **New session** (`POST /v1/projects/{id}/staff/new-session`, after a confirmation that also offers Identity & memory) starts the chief in a fresh Claude session with its identity, brief and notes; the chat starts over, since the transcript's `next` drops to 0. See "New session" in [chief-of-staff.md](chief-of-staff.md#new-session).
  - Before it starts, without a brief or identity, the empty chat has a **Give it a brief first** card that opens Identity & memory.
- **Identity & memory** (`-screen chief-memory`): from the chat's ⋯ menu, the info page's Memory button and the empty chat's card.
  - **Identity**, marked "Only you can change this" (`PUT /v1/projects/{id}/staff {identity}`): who the chief is and how it works, in an editor counting words against about 500 and bytes against 8 KiB, with Save and Revert once you change it. The chief has no tool for it.
  - **Brief** (`PUT …/staff {brief}`, at most 4 KiB, counted as you type): what it's working on now. It keeps the brief itself too, so it may rewrite yours.
  - **Memory notes** (`GET …/staff/memory` while the page shows, again on `staff.changed`): each note's name, description and when it changed, unfolding to its body. + and Add note open a sheet that checks the name (lowercase letters, digits and dashes), the one-line description (200 characters) and the body (8 KiB) as the daemon does, and says when a name replaces a note; swipe or long-press a note to Edit or Delete it (`PUT`/`DELETE …/staff/memory/{name}`), and Undo puts a deleted note back for a few seconds. At 50 notes, adding is off. A daemon older than notes says so; one older than editable briefs or identities keeps the old text, which the page reports.
  - Changes reach the chief from its next start, so once it has started the page ends with New session, which goes back to the chat.
- **Chief info:** the project's avatar, name, root and the chief's state and model; Chat, Terminal and Memory; then a segmented control, and under it **Shells on <host>** (below):
  - **Workspaces:** each workspace, newest first, as a section: the workspace (name, branch, base, what waits on you) with its sessions under it.
  - **Sessions:** the project's agents, what needs you first.
  - A session row opens its chat; swipe it for its terminal or details, or long-press it for Chat, Terminal, Details, **New session in <folder>** and **Remove session…** (below).
- **Workspace:** the branch and base, a Changes row, and its agents (state, role, last message). An agent opens its chat; swipe it for its terminal or details, or long-press it as on the info page.
- **Changes** (`-screen changes`, `-screen diff`): what a workspace changed against its base (`GET /v1/workspaces/{id}/changes`, see "Changes" in [daemon.md](daemon.md#changes)), so you can read a session's work on the phone. It opens from a session's chat ⋯ menu, its long-press menu, and the workspace's screen. The list has the branch, "5 files · +17 −7 against origin/main", and a row per file: its status letter (A, N for new and untracked, M, D, R), its name over its folder (a renamed file says where it was), and its counts, or "binary". A file opens its diff (`GET …/changes/diff?path=`): the hunks with line numbers on both sides, added lines green and removed ones red, scrolling both ways. The daemon sends no event when a file changes, so the list is read again when a session there changes state, when the app comes back, when the stream reconnects, and on a pull. The diff parsing is CosKit's (`DiffRow`).
  - **Reviewing:** a file is marked viewed from the diff's bar or by swiping its row, and the list's header counts "2 of 5 viewed". The marks stay on this phone (`ViewedFiles`, in `UserDefaults` per host and workspace), and a file whose status or counts change loses its mark, since Claude edited it again. The diff's title says "4 of 5 · src/auth · +7 −2"; the arrows, and **Next: sign-in.ts** in the bar (which marks this file viewed), open the neighbouring file in place.
  - **Asking about a line:** long-press a line of a diff for "Ask about line 14" and Copy line. Ask goes back to the workspace's session (its newest live one, else its newest) with the message box holding the file, the line number and the line as a quote, for you to finish.
- **Shells** (`-screen shell`): login shells on the machine in use, the Mac's Ctrl-J terminals, which the daemon now opens for approved devices over the tailnet too (`POST /v1/shells`, see "Shells" in [agents-api.md](agents-api.md#shells)). They run as the daemon's user, in a folder, with that project's environment. **New shell** opens one in the project's root (the chat's ⋯ menu, the info page), in a session's folder (its long-press menu and its chat's ⋯ menu, as "New shell in lisbon"; a chief's in its worktree), or in a workspace's (its page's toolbar). The screen is the agent terminal's: Ghostty (`GET /v1/shells/{id}/terminal`), the key bar, typing through `POST …/keys` and the size through `POST …/resize`, driven by the same `TerminalSession` through CosKit's `ShellTerminal`. Its title is "Shell 2" in the project's root (numbered by start), else "lisbon shell", over "on <host> · <folder>". Leaving the screen leaves the shell running: the info page lists the project's shells (`GET /v1/shells`, the ones the Mac opened included) to go back to, and its ⋯ menu's Close shell or a swipe ends it (`DELETE /v1/shells/{id}`). An older daemon refuses shells over the tailnet (`host_only`), which the app words as "The cos on <host> is too old to open shells from this iPhone"; one without shells (404) shows no shell entries.
- **New session in <folder>** (a session's long-press menu or its chat's ⋯ menu), as the desktop's right-click: a sheet with a prompt that starts another session in the same workspace (`POST /v1/workspaces/{id}/agents`), naming the sessions already there, then opens its chat.
- **Remove session…** (the same menus), as the desktop's sheet: a running session is stopped first (`POST /v1/agents/{id}/stop`, then the app waits up to 15 s for it to exit), so the button reads "Stop and remove". When no other session works in its folder, "Delete its folder, <name>, too" is on and the folder goes with it (`DELETE /v1/workspaces/{id}`, which also forgets the agent and keeps the branch); a folder with uncommitted changes stays, the daemon's 409 shows in the sheet, and unticking removes just the session (`DELETE /v1/agents/{id}`). When other sessions share the folder, only the session goes and the sheet names the ones that keep it. The removed session's screens (and its workspace's, with the folder) leave the navigation stack.
- **Session chat** (`-screen session`, `-screen session-approval`), as the desktop shows a session: its conversation from its transcript (`GET /v1/agents/{id}/transcript`), the same bubbles, tool rows and ticks as the chief's chat. The first prompt of a session the chief started shows without cos's `[cos] The Chief of Staff of … started you` line, marked "★ From the Chief of Staff" (CosKit: `TranscriptMessage.spawnedPrompt`). What it waits on comes last as a message with its buttons (Allow and Deny, Trust folder, the login hint), and while it works the chat ends with the typing dots and its latest tool call. It folds steps, offers quick replies and stops a turn as the chief's chat does.
  - **Changes bar:** once its workspace differs from its base, "5 files changed +17 −7 · View changes" sits over the message box and opens Changes. It is read again when the session changes state and after each tool call.
  - The composer types into it (`POST /v1/agents/{id}/input`, several lines as one paste), with files uploaded into its folder (`POST /v1/agents/{id}/attachments`); a stopped session says "Resume it with a message" and is resumed first. Typing goes through its terminal, so while a prompt would catch the text the composer waits and says why: "Answer the request above first", "Trust the folder first", "Log in to Claude first" or "Claude is starting…".
  - The title (its name, and its state and workspace, or "typing…") opens its details. The terminal button is the iPhone's Transcript | Terminal switch: it opens the live terminal, whose ⋯ menu has Chat to come back. The ⋯ menu: details, terminal, Chat with the chief, and Resume or Stop session.
- **Agents** (session details, from a chat's title or a row's swipe): state, title, project and workspace, model, "Started by the Chief of Staff"; the approval it waits on (Allow, Deny), the trust dialog or the login hint; the last message as markdown; Chat; Open its terminal; Screen, a plain-text snapshot of its terminal (`GET /v1/agents/{id}/screen`) loaded on request; Stop; and a message box that types into the agent, resuming it first when it has exited.

- **Terminal** (full screen, for the chief and every session): the agent's live Claude Code terminal, drawn by Ghostty (libghostty, through [libghostty-spm](https://github.com/Lakr233/libghostty-spm)'s `GhosttyTerminal`, pinned to an exact version since libghostty's C API isn't stable) from `GET /v1/agents/{id}/terminal`. The stream goes into an in-memory session (`InMemoryTerminalSession`): it starts from the daemon's snapshot, follows the stream, and reconnects to a fresh snapshot. Ghostty keeps the scrollback; a drag scrolls it, with momentum. Typing goes to `POST …/keys`. Ghostty's grid always fits the view, and the PTY is resized to it (`POST …/resize`), so it reflows on rotation; the app turns to landscape for it. A resize from another client isn't mirrored; the phone takes the size back when you type.
  - Chips along the top switch between the project's chief (★) and its live sessions without leaving the screen.
  - When this agent waits on you, a bar shows the approval (Deny, Allow), the trust dialog (Trust) or the login hint; when another of the project's sessions does, it says so with Show.
  - With the keyboard down, a key bar has esc, ^C, tab, ⇧⇥, the arrows, ⏎, paste (bracketed) and a keyboard key; with it up, Ghostty's own key bar does the same.
  - The ⋯ menu: Larger and Smaller text (kept on this phone), Chat (a session's, back to it when it's the screen below), Chat with the chief, Session details, and Stop session (with a confirmation). An exited agent offers Resume.

There's no environment editing on the phone. Markdown is rendered by blocks (headings, paragraphs, lists, quotes, code, rules) with inline styles from `AttributedString`.

The look follows the desktop app: warm neutral pages, Claude orange (#d97757) only for actions and what waits on you, SF Symbols, light and dark. Chats add a warm wallpaper (`Wall`, `WallDot`) and a light orange for your bubbles (`Outgoing`).

## Contract

The app uses CosKit's `CosService` protocol, which `CosClient` implements over HTTP/1.1, on a Unix socket or TCP. `FakeCos` implements it in memory for `-fakeData` and the tests.

| Route | Used for |
|---|---|
| `GET /v1/status`, `GET /v1/events` (SSE, `Last-Event-ID`) | Connecting, and following. Resumes after the last `seq`; `log_reset` reloads. |
| `GET /v1/projects` | Projects and workspaces. |
| `GET /v1/agents`, `GET /v1/agents/{id}`, `POST …/input`, `…/trust`, `…/stop`, `…/resume`, `GET …/screen` | Agents, and typing into a session's chat. |
| `POST /v1/workspaces/{id}/agents`, `DELETE /v1/agents/{id}`, `DELETE /v1/workspaces/{id}` | New session in a folder, and Remove session. |
| `GET /v1/workspaces/{id}/changes`, `GET …/changes/diff?path=` | Changes, and a file's diff. |
| `GET /v1/agents/{id}/terminal` (SSE), `POST …/keys`, `POST …/resize` | The live terminal. |
| `GET /v1/agents/{id}/transcript?after=N` | The Chief of Staff's chat and sessions' chats. |
| `GET /v1/approvals?state=pending`, `POST /v1/approvals/{id}` | Approvals. |
| `GET /v1/projects/{id}/staff`, `POST …/staff/start`, `POST …/staff/message`, `GET …/staff/inbox` | The Chief of Staff. |
| `PUT /v1/projects/{id}/staff {brief?, identity?}`, `POST …/staff/new-session`, `GET …/staff/memory`, `PUT`/`DELETE …/staff/memory/{name}` | Identity & memory, and New session. |
| `POST /v1/projects/{id}/staff/attachments?name=`, `POST /v1/agents/{id}/attachments?name=`, `GET /v1/agents/{id}/attachments/{name}` | Files you send the chief or a session, and pictures to show ([agents-api.md](agents-api.md#attachments)). |
| `GET /v1/shells`, `POST /v1/shells`, `GET /v1/shells/{id}/terminal` (SSE), `POST …/keys`, `POST …/resize`, `DELETE /v1/shells/{id}` | Shells on the host. |
| `GET /v1/tailnet/peers` | The tailnet, from every saved host (`is_you`, `self`). |

Each event refreshes only what it touches, and refreshes of one kind fold together while one is under way:

| Events | Reloads |
|---|---|
| `project.*`, `workspace.*` | projects, chiefs |
| `agent.*`, `approval.*` | agents, approvals |
| `staff.*`, agent state changes | chiefs |
| `staff.changed` | the memory notes of that project, if its page is open |
| `agent.transcript` | the chat of that agent (the chief's or a session's), if open |

Since an event can be missed (a connection that died quietly, a reply Claude wrote after its turn ended, which an older daemon never logs), a chat on screen, the chief's or a session's, also catches up: every 15 s while it shows, 2.5 s after its agent goes idle, when the app comes back to the foreground, and each time the event stream connects again (`Chat.keepInSync`, `HostSession.connects`). Each catch-up reads only what's new (`after=next`). Over the tailnet a stream that brings nothing for 45 s, not even the daemon's 15 s keep-alive, counts as dropped and reconnects (`SocketConnection.tcpReadTimeout`), as the Mac app now does too.

Decoding is lenient: unknown fields are ignored, a bad row in a list is dropped rather than failing the list, numbers sent as strings are read, and titles may be `null` (workspaces then show their city).

## Push, later

Everything that would raise a notification already goes through one seam, `Notifications` (`clients/iphone/Cos/Model/Notifications.swift`): `start()`, `notify(_:)` and `setBadge(_:)`. Version 1 uses `NoNotifications`. `HostSession` calls it when something new waits on you, never for what already waited at launch, and sets the badge to the waiting count.

**Note:** push needs a paid Apple Developer account. A free Personal Team can't sign the Push Notifications capability.

### On the phone

1. Add the Push Notifications capability and the `aps-environment` entitlement (development for Xcode builds, production for TestFlight).
2. An `APNsNotifications` in place of `NoNotifications`: `start()` asks for permission and calls `registerForRemoteNotifications()`; the app delegate gets the device token and sends it to every saved host (`PUT /v1/push/token`) whenever it changes or a host is added.
3. Categories with actions: Allow and Deny on approvals. Actions post to the same routes the cards use, through Tailscale's VPN on demand.
4. A notification's `thread-id` is the host, and tapping one opens its card (`Navigator.open`).

### On the daemon (changes wanted)

- **Device token route:** `PUT /v1/push/token` with `{"token": "<hex>", "environment": "development" | "production", "bundle_id": "…"}`, tailnet only, saved against the approved device that sent it; `DELETE` to stop. Removing or denying a device drops its token. APNs answering `410 Unregistered` drops it too.
- **APNs key:** a `.p8` auth key with its Key ID and Team ID, set on the host (for example `cos push setup --key AuthKey_ABC123.p8 --key-id ABC123 --team-id XYZ987`), kept in `~/.cos` with mode 0600 and never sent over the API. The daemon signs an ES256 JWT, refreshes it within the hour, and posts over HTTP/2 to `api.push.apple.com` or `api.sandbox.push.apple.com` by the token's environment.
- **What notifies:**
  - `approval.requested`;
  - `agent.state_changed` to `needs_trust` or `needs_login`;
  - optionally, the Chief of Staff ending a turn that answered your message (`staff.changed` to idle after `staff/message`).
- **Payload:** `alert` (title and body as the cards word them), `badge` (the count of what waits on you), `thread-id` (the host), `category` (approval, trust, login), and the ids (`approval_id`, `agent_id`) as custom keys. `apns-collapse-id` per item, so a decided approval can be replaced or withdrawn.
- **Not for every event:** at most one push per item, and none while the phone is following the event stream (the daemon knows which devices have a stream open).
