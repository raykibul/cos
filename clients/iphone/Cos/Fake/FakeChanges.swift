import CosKit
import Foundation

/// What the fake workspaces changed. Lisbon, where the timeout fix happens,
/// has a file of each kind: one edited, one new, one renamed, one deleted,
/// and a screenshot git can't diff. Porto has one edit, and the others have
/// changed nothing yet.
extension FakeData {
    static let changes: [Int: [(file: ChangedFile, diff: String)]] = [
        3: [
            (ChangedFile(path: "docs/timeout.png", status: .untracked), screenshot),
            (ChangedFile(path: "src/auth/legacy.ts", status: .deleted, added: 0, removed: 4), deleted),
            (ChangedFile(path: "src/auth/session.test.ts", status: .added, added: 9, removed: 0), sessionTest),
            (ChangedFile(path: "src/auth/session.ts", status: .modified, added: 7, removed: 2), session),
            (ChangedFile(path: "src/auth/sign-in.ts", oldPath: "src/auth/login.ts", status: .renamed, added: 1, removed: 1), renamed),
        ],
        4: [
            (ChangedFile(path: "src/format.ts", status: .modified, added: 2, removed: 1), format),
        ],
    ]

    private static let format = """
        diff --git a/src/format.ts b/src/format.ts
        index 71c0a3e..b92d6f4 100644
        --- a/src/format.ts
        +++ b/src/format.ts
        @@ -1,4 +1,5 @@
        -// Pads a column to `width` with spaces.
        +// Pads a column to `width`.
        +// TODO: use left-pad here, in the table and in the gutter.
         export function pad(text: string, width: number): string {
           return " ".repeat(Math.max(0, width - text.length)) + text;
         }
        """

    private static let session = """
        diff --git a/src/auth/session.ts b/src/auth/session.ts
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

        """

    private static let sessionTest = """
        diff --git a/src/auth/session.test.ts b/src/auth/session.test.ts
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

        """

    private static let renamed = """
        diff --git a/src/auth/login.ts b/src/auth/sign-in.ts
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

        """

    private static let deleted = """
        diff --git a/src/auth/legacy.ts b/src/auth/legacy.ts
        deleted file mode 100644
        index 9b0d2c4..0000000
        --- a/src/auth/legacy.ts
        +++ /dev/null
        @@ -1,4 +0,0 @@
        -// The cookie login, kept for the old mobile app.
        -export function cookieLogin(cookie: string) {
        -  return authenticate(cookie, "");
        -}

        """

    private static let screenshot = """
        diff --git a/docs/timeout.png b/docs/timeout.png
        new file mode 100644
        index 0000000..e9b0d2c
        Binary files /dev/null and b/docs/timeout.png differ

        """
}
