// What a session's workspace changed against its base: the files that
// differ, committed or not, each opening to its diff. The daemon reads git
// when asked and sends no event when a file changes, so this reads again when
// the session's state changes, every few seconds while it works, and on
// Refresh.

import { ChevronRight, GitCompareArrows, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangedFile, FileDiff, WorkspaceChanges } from "../../api/changes";
import { messageOf } from "../../api/errors";
import { useApp } from "../../app/context";
import { type DiffRow, diffRows } from "../../domain/diff";
import { cx } from "../../ui/cx";
import { Button, EmptyState, IconButton, Spinner } from "../../ui/kit";

/** How often the list is read again while the session works. */
const WORKING_MS = 5000;
/** The rows of a diff shown before "Show all". */
const ROWS_SHOWN = 800;

interface Loaded {
  changes: WorkspaceChanges | null;
  error: string | null;
  /** Counts the reads, so an open diff reads again with the list. */
  version: number;
  loading: boolean;
}

function useChanges(workspaceId: number, stamp: string, live: boolean) {
  const { cos } = useApp();
  const [state, setState] = useState<Loaded>({
    changes: null,
    error: null,
    version: 0,
    loading: true,
  });
  const latest = useRef(0);

  // Reads the list; the newest read wins when two overlap.
  const read = useCallback(() => {
    const mine = ++latest.current;
    cos.client.workspaceChanges(workspaceId).then(
      (changes) => {
        if (mine !== latest.current) return;
        setState((s) => ({ changes, error: null, version: s.version + 1, loading: false }));
      },
      (error: unknown) => {
        if (mine !== latest.current) return;
        setState((s) => ({ ...s, error: messageOf(error), loading: false }));
      },
    );
  }, [cos, workspaceId]);

  const reload = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    read();
  }, [read]);

  useEffect(read, [read, stamp]);

  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== "hidden") read();
    }, WORKING_MS);
    return () => clearInterval(timer);
  }, [read, live]);

  return { ...state, reload };
}

export function ChangesView({
  workspaceId,
  stamp,
  live = false,
  className,
}: {
  workspaceId: number;
  /** Anything that changes when the files may have: the session's state. */
  stamp: string;
  /** The session is working, so the files are changing. */
  live?: boolean;
  className?: string;
}) {
  const { changes, error, version, loading, reload } = useChanges(workspaceId, stamp, live);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (path: string) =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  if (!changes) {
    return (
      <div className={cx("flex min-h-0 flex-1 flex-col items-center justify-center", className)}>
        {error ? (
          <EmptyState icon={GitCompareArrows} title="Couldn't read the changes">
            <span className="block">{error}</span>
            <Button className="mt-3" onClick={reload}>
              Try again
            </Button>
          </EmptyState>
        ) : (
          <Spinner />
        )}
      </div>
    );
  }

  const count = changes.files.length;
  return (
    <section aria-label="Changes" className={cx("flex min-h-0 flex-1 flex-col", className)}>
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-[12px] text-ink-2">
        <span className="shrink-0 font-medium text-ink">
          {count === 0
            ? "No changes"
            : `${count}${changes.truncated ? "+" : ""} ${count === 1 ? "file" : "files"} changed`}
        </span>
        {count > 0 ? <Counts added={changes.added} removed={changes.removed} /> : null}
        <span className="min-w-0 truncate text-ink-3" title={changes.base}>
          against {changes.baseRef || changes.base.slice(0, 7)}
        </span>
        <IconButton
          icon={RefreshCw}
          size="sm"
          label="Refresh the changes"
          className={cx("ml-auto", loading && "animate-spin")}
          onClick={reload}
        />
      </div>
      {error ? (
        <p role="alert" className="shrink-0 px-3 py-1.5 text-[12px] text-tone-red">
          {error}
        </p>
      ) : null}
      {count === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <EmptyState icon={GitCompareArrows} title="Nothing has changed yet">
            {changes.branch || "This workspace"} matches{" "}
            {changes.baseRef || changes.base.slice(0, 7)}.
          </EmptyState>
        </div>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto" aria-label="Changed files">
          {changes.files.map((file) => (
            <li key={file.path} className="border-b border-line/70">
              <FileRow file={file} open={open.has(file.path)} onToggle={() => toggle(file.path)} />
              {open.has(file.path) ? (
                <FileDiffBody workspaceId={workspaceId} path={file.path} version={version} />
              ) : null}
            </li>
          ))}
          {changes.truncated ? (
            <li className="px-3 py-2 text-[12px] text-ink-3">
              Only the first {count} files are listed.
            </li>
          ) : null}
        </ul>
      )}
    </section>
  );
}

const STATUS: Record<string, { letter: string; label: string; tone: string }> = {
  added: { letter: "A", label: "added", tone: "text-tone-green" },
  untracked: { letter: "N", label: "new", tone: "text-tone-green" },
  modified: { letter: "M", label: "modified", tone: "text-tone-amber" },
  deleted: { letter: "D", label: "deleted", tone: "text-tone-red" },
  renamed: { letter: "R", label: "renamed", tone: "text-tone-blue" },
};

function statusOf(file: ChangedFile) {
  return STATUS[file.status] ?? { letter: "?", label: file.status, tone: "text-ink-3" };
}

/** "+7 −2", or "binary" for a file git can't count. */
function countsText(added: number | null, removed: number | null): string {
  if (added === null && removed === null) return "binary";
  return `+${added ?? 0} −${removed ?? 0}`;
}

function Counts({ added, removed }: { added: number | null; removed: number | null }) {
  if (added === null && removed === null) {
    return <span className="shrink-0 text-[11.5px] text-ink-3">binary</span>;
  }
  return (
    <span className="flex shrink-0 gap-1.5 font-mono text-[11.5px]">
      <span className="text-tone-green">+{added ?? 0}</span>
      <span className="text-tone-red">−{removed ?? 0}</span>
    </span>
  );
}

function FileRow({
  file,
  open,
  onToggle,
}: {
  file: ChangedFile;
  open: boolean;
  onToggle: () => void;
}) {
  const status = statusOf(file);
  const slash = file.path.lastIndexOf("/");
  const folder = file.path.slice(0, slash + 1);
  const name = file.path.slice(slash + 1);
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${file.path}, ${status.label}, ${countsText(file.added, file.removed)}`}
      title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
      onClick={onToggle}
      className={cx(
        "flex h-8 w-full items-center gap-2 px-2.5 text-left text-[12.5px] outline-none hover:bg-subtle focus-visible:bg-subtle",
        open && "bg-subtle/60",
      )}
    >
      <ChevronRight
        className={cx("size-3.5 shrink-0 text-ink-3 transition-transform", open && "rotate-90")}
        strokeWidth={2}
        aria-hidden
      />
      <span
        className={cx("w-3 shrink-0 text-center font-mono text-[11px] font-semibold", status.tone)}
      >
        {status.letter}
      </span>
      {/* The name keeps its room; the folder gives way first. */}
      <span className="flex min-w-0 flex-1 font-mono text-[12px]">
        <span className="min-w-0 shrink truncate text-ink-3" dir="rtl">
          <bdi>{folder}</bdi>
        </span>
        <span
          className={cx(
            "shrink-0 text-ink",
            file.status === "deleted" && "text-ink-2 line-through",
          )}
        >
          {name}
        </span>
      </span>
      <Counts added={file.added} removed={file.removed} />
    </button>
  );
}

function FileDiffBody({
  workspaceId,
  path,
  version,
}: {
  workspaceId: number;
  path: string;
  version: number;
}) {
  const { cos } = useApp();
  // What was read last stays while the next read is on its way.
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  useEffect(() => {
    let stale = false;
    cos.client.workspaceDiff(workspaceId, path).then(
      (next) => {
        if (stale) return;
        setDiff(next);
        setError(null);
      },
      (failure: unknown) => {
        if (!stale) setError(messageOf(failure));
      },
    );
    return () => {
      stale = true;
    };
  }, [cos, workspaceId, path, version]);

  const rows = useMemo(() => (diff ? diffRows(diff.diff) : []), [diff]);
  if (error && !diff) {
    return <p className="px-3 py-2 text-[12px] text-tone-red">{error}</p>;
  }
  if (!diff) {
    return (
      <div className="flex justify-center py-3">
        <Spinner />
      </div>
    );
  }
  if (rows.length === 0) {
    return <p className="px-3 py-2 text-[12px] text-ink-3">Nothing to show for this file.</p>;
  }
  const shown = all ? rows : rows.slice(0, ROWS_SHOWN);
  return (
    <div className="border-t border-line/70 bg-surface">
      <div
        role="group"
        aria-label={`Diff of ${path}`}
        className="overflow-x-auto font-mono text-[11.5px] leading-[1.55] select-text"
      >
        <div className="w-max min-w-full py-1">
          {shown.map((row, index) => (
            <Row key={index} row={row} />
          ))}
        </div>
      </div>
      {rows.length > shown.length ? (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full border-t border-line/70 px-3 py-1.5 text-left text-[12px] text-accent-strong hover:bg-subtle"
        >
          Show all {rows.length} lines
        </button>
      ) : null}
      {diff.truncated ? (
        <p className="border-t border-line/70 px-3 py-1.5 text-[12px] text-ink-3">
          This diff is long, so it stops here. The rest is in the worktree.
        </p>
      ) : null}
    </div>
  );
}

const number = "w-9 shrink-0 pr-1.5 text-right text-ink-3/80 select-none";

function Row({ row }: { row: DiffRow }) {
  if (row.kind === "hunk") {
    return (
      <div className="flex bg-subtle text-ink-3">
        <span className="w-[4.5rem] shrink-0 pr-1.5 text-right select-none">···</span>
        <span className="pr-3 pl-5 whitespace-pre">{row.text}</span>
      </div>
    );
  }
  if (row.kind === "note") {
    return <div className="px-3 py-0.5 font-sans text-[12px] text-ink-3 italic">{row.text}</div>;
  }
  const sign = row.kind === "added" ? "+" : row.kind === "removed" ? "−" : " ";
  return (
    <div
      data-kind={row.kind}
      className={cx(
        "flex",
        row.kind === "added" && "bg-tone-green/12",
        row.kind === "removed" && "bg-tone-red/12",
      )}
    >
      <span className={number}>{row.kind === "added" ? "" : row.old}</span>
      <span className={number}>{row.kind === "removed" ? "" : row.new}</span>
      <span
        aria-hidden
        className={cx(
          "w-5 shrink-0 text-center select-none",
          row.kind === "added" && "text-tone-green",
          row.kind === "removed" && "text-tone-red",
        )}
      >
        {sign}
      </span>
      <span className="pr-3 whitespace-pre text-ink">{row.text}</span>
    </div>
  );
}
