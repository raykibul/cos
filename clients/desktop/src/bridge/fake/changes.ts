// Canned changes for the fake daemon (`/v1/workspaces/{id}/changes`). Lisbon,
// where the login fix happens, has a file of each kind: one edited, one new,
// one renamed, one deleted, and a screenshot git can't diff. The other
// workspaces have changed nothing yet.

import type { Raw } from "./fixtures";

export interface FakeChange {
  path: string;
  old_path: string | null;
  status: string;
  added: number | null;
  removed: number | null;
  diff: string;
}

const session = `diff --git a/src/auth/session.ts b/src/auth/session.ts
index 3f2c9a1..8d4e0b7 100644
--- a/src/auth/session.ts
+++ b/src/auth/session.ts
@@ -12,9 +12,12 @@ export async function refresh(session: Session): Promise<Session> {
   const now = Date.now();
-  if (session.expiresAt > now) {
+  // A token that expires within the minute is refreshed now, so a request
+  // already on its way doesn't arrive with a dead one.
+  if (session.expiresAt - now > REFRESH_MARGIN_MS) {
     return session;
   }
-  const token = await exchange(session.refreshToken);
+  const token = await exchange(session.refreshToken, { retries: 2 });
   return { ...session, token: token.value, expiresAt: token.expiresAt };
 }
@@ -40,3 +43,5 @@ export function signOut(session: Session): void {
   store.remove(session.id);
   emit("signed-out", session.userId);
 }
+
+const REFRESH_MARGIN_MS = 60_000;
`;

const sessionTest = `diff --git a/src/auth/session.test.ts b/src/auth/session.test.ts
new file mode 100644
index 0000000..b1c4d2e
--- /dev/null
+++ b/src/auth/session.test.ts
@@ -0,0 +1,9 @@
+import { expect, it } from "vitest";
+import { refresh } from "./session";
+
+it("refreshes a token about to expire", async () => {
+  const soon = Date.now() + 5_000;
+  const next = await refresh({ ...session, expiresAt: soon });
+  expect(next.token).not.toBe(session.token);
+  expect(next.expiresAt).toBeGreaterThan(soon);
+});
`;

const renamed = `diff --git a/src/auth/login.ts b/src/auth/sign-in.ts
similarity index 92%
rename from src/auth/login.ts
rename to src/auth/sign-in.ts
index 5b7d4c8..0a6e2b9 100644
--- a/src/auth/login.ts
+++ b/src/auth/sign-in.ts
@@ -1,5 +1,5 @@
 import { refresh } from "./session";

-export async function login(name: string, password: string) {
+export async function signIn(name: string, password: string) {
   const session = await authenticate(name, password);
   return refresh(session);
`;

const deleted = `diff --git a/src/auth/legacy.ts b/src/auth/legacy.ts
deleted file mode 100644
index 9b0d2c4..0000000
--- a/src/auth/legacy.ts
+++ /dev/null
@@ -1,4 +0,0 @@
-// The cookie login, kept for the old mobile app.
-export function cookieLogin(cookie: string) {
-  return authenticate(cookie, "");
-}
`;

const screenshot = `diff --git a/docs/login.png b/docs/login.png
new file mode 100644
index 0000000..e9b0d2c
Binary files /dev/null and b/docs/login.png differ
`;

const LISBON: FakeChange[] = [
  {
    path: "docs/login.png",
    old_path: null,
    status: "untracked",
    added: null,
    removed: null,
    diff: screenshot,
  },
  {
    path: "src/auth/legacy.ts",
    old_path: null,
    status: "deleted",
    added: 0,
    removed: 4,
    diff: deleted,
  },
  {
    path: "src/auth/session.test.ts",
    old_path: null,
    status: "added",
    added: 9,
    removed: 0,
    diff: sessionTest,
  },
  {
    path: "src/auth/session.ts",
    old_path: null,
    status: "modified",
    added: 7,
    removed: 2,
    diff: session,
  },
  {
    path: "src/auth/sign-in.ts",
    old_path: "src/auth/login.ts",
    status: "renamed",
    added: 1,
    removed: 1,
    diff: renamed,
  },
];

/** What each fake workspace changed; tests may set a workspace's list. */
export class FakeChanges {
  private readonly byWorkspace = new Map<number, FakeChange[]>([[3, LISBON]]);

  /** Replaces a workspace's changes. */
  set(workspaceId: number, changes: FakeChange[]): void {
    this.byWorkspace.set(workspaceId, changes);
  }

  list(workspace: Raw): Raw {
    const changes = this.byWorkspace.get(workspace.id as number) ?? [];
    const sum = (key: "added" | "removed") => changes.reduce((n, c) => n + (c[key] ?? 0), 0);
    return {
      base: workspace.base_commit,
      base_ref: workspace.base_ref,
      branch: workspace.branch,
      files: changes.map(({ diff: _diff, ...file }) => file),
      added: sum("added"),
      removed: sum("removed"),
      truncated: false,
    };
  }

  /** A changed file with its diff; null when it isn't among the changes. */
  diff(workspace: Raw, path: string): Raw | null {
    const change = (this.byWorkspace.get(workspace.id as number) ?? []).find(
      (c) => c.path === path,
    );
    return change ? { ...change, truncated: false } : null;
  }
}
