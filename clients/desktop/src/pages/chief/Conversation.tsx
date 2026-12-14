// The chief's conversation: your messages as bubbles, its turns as
// markdown in the reading serif with compact tool rows, and inbox wakeups
// as a small "N updates from agents" row (docs/chief-of-staff.md).

import {
  ArrowDown,
  Check,
  ChevronRight,
  ListChecks,
  CornerUpLeft,
  Inbox,
  RotateCcw,
  SquareTerminal,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { memo, useCallback, useLayoutEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type AttachedFile, sizeLabel } from "../../api/attachments";
import type { InboxItem, TranscriptMessage } from "../../api/staff";
import {
  type ConversationItem,
  type PendingMessage,
  SEND_TOOL,
  SPAWN_TOOL,
  isCosTool,
  itemsForUpdate,
  runSummary,
  toolDetail,
  toolTitle,
  turnParts,
  updateBody,
} from "../../domain/transcript";
import { type Reply, parseReply, quotePreview, replyText } from "../../domain/reply";
import { cx } from "../../ui/cx";
import { clockTime } from "../../ui/format";
import { SentFiles } from "../../ui/attachments";
import { Spinner } from "../../ui/kit";
import { ChiefMark } from "../../screens/sidebar/ProjectSection";
import { MessagedCard } from "./MessagedCard";
import { SpawnedCard } from "./SpawnedCard";

const column = "mx-auto w-full max-w-[740px] px-8";

/** Who answers in a conversation: the chief, or an agent's Claude. */
export interface Speaker {
  name: string;
  /** The small mark beside its name. */
  mark: React.ReactNode;
  /** Classes for its name in the byline. */
  nameClass: string;
  /** Classes for the "Working…" dots. */
  dotClass: string;
}

const chief: Speaker = {
  name: "Chief of Staff",
  mark: <ChiefMark />,
  nameClass: "text-tone-amber",
  dotClass: "bg-tone-amber",
};

/** The speaker in a sentence: "the Chief of Staff", "Claude". */
function speakerName(speaker: Speaker): string {
  return speaker === chief ? "the Chief of Staff" : speaker.name;
}

/**
 * Keeps a scroller pinned to its bottom while the content grows, unless
 * the reader scrolled up; then a button jumps back down.
 */
function useFollowBottom() {
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const follow = useRef(true);
  const [away, setAway] = useState(false);

  /** Back to the bottom, if following. Call after the content changes. */
  const pin = useCallback(() => {
    const el = scroller.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, []);

  useLayoutEffect(() => {
    pin();
    const observer = new ResizeObserver(pin);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, [pin]);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 32;
    follow.current = bottom;
    setAway(!bottom);
  }, []);

  const jump = useCallback(() => {
    follow.current = true;
    setAway(false);
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  return { scroller, content, away, pin, onScroll, jump };
}

export function Conversation({
  items,
  inbox,
  working,
  jumpSignal,
  empty,
  onRetry,
  onDiscard,
  agentId = null,
  speaker = chief,
  onReply,
}: {
  items: ConversationItem[];
  /** The chief's agent, whose attachments the bubbles show. */
  agentId?: number | null;
  inbox: InboxItem[];
  /** Show that the chief is at work, under its last turn. */
  working: boolean;
  /** Changing it scrolls to the bottom and follows again, as after you send. */
  jumpSignal: number;
  /** What shows when there is nothing yet. */
  empty: React.ReactNode;
  onRetry: (pending: PendingMessage) => void;
  onDiscard: (pending: PendingMessage) => void;
  /** Who answers; the chief unless given. */
  speaker?: Speaker;
  /** Picks a message to answer; without it, messages have no Reply button. */
  onReply?: (reply: Reply) => void;
}) {
  const last = items[items.length - 1];
  const { scroller, content, away, pin, onScroll, jump } = useFollowBottom();
  // New messages keep the view at the bottom, unless the reader scrolled up.
  useLayoutEffect(() => pin(), [items, working, pin]);
  useLayoutEffect(() => {
    if (jumpSignal > 0) jump();
  }, [jumpSignal, jump]);
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        onScroll={onScroll}
        // Text fades out under the header instead of being cut by it.
        className="min-h-0 flex-1 overflow-y-auto [mask-image:linear-gradient(to_bottom,transparent,black_24px)]"
        role="log"
        aria-label={`Conversation with ${speakerName(speaker)}`}
      >
        <div ref={content} className={cx(column, "pt-6 pb-8")}>
          {items.length === 0 ? empty : null}
          {items.map((item, index) => {
            const previous = items[index - 1];
            const gap = previous ? (item.type === previous.type ? "mt-5" : "mt-7") : "";
            switch (item.type) {
              case "user":
                return (
                  <UserBubble
                    key={item.key}
                    className={gap}
                    text={item.message.text}
                    files={item.message.attachments}
                    agentId={agentId}
                    speaker={speaker}
                    onReply={item.fromChief ? undefined : onReply}
                  >
                    {item.fromChief ? (
                      <>
                        <span className="text-tone-amber">★</span> From the Chief of Staff
                        {item.message.tsMs ? " · " : ""}
                      </>
                    ) : null}
                    {item.message.tsMs ? clockTime(item.message.tsMs).slice(0, 5) : null}
                  </UserBubble>
                );
              case "pending":
                return (
                  <PendingBubble
                    key={item.key}
                    className={gap}
                    pending={item.pending}
                    speaker={speaker}
                    working={working}
                    onRetry={onRetry}
                    onDiscard={onDiscard}
                  />
                );
              case "turn":
                return (
                  <Turn
                    key={item.key}
                    className={gap}
                    messages={item.messages}
                    speaker={speaker}
                    chiefId={speaker === chief ? agentId : null}
                    onReply={onReply}
                  />
                );
              case "output":
                return <ShellOutput key={item.key} message={item.message} />;
              case "update":
                return (
                  <UpdateRow
                    key={item.key}
                    className={gap}
                    count={item.count}
                    message={item.message}
                    items={itemsForUpdate(inbox, item)}
                  />
                );
            }
          })}
          {working ? <Working afterTurn={last?.type === "turn"} speaker={speaker} /> : null}
        </div>
      </div>
      {away ? (
        <button
          type="button"
          onClick={jump}
          className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-raised px-3.5 py-1.5 text-[12px] text-ink-2 shadow-pop hover:text-ink"
        >
          <ArrowDown className="size-3.5" strokeWidth={2} />
          Jump to latest
        </button>
      ) : null}
    </div>
  );
}

function UserBubble({
  text,
  className,
  children,
  files = [],
  agentId = null,
  previews,
  speaker,
  onReply,
}: {
  text: string;
  className?: string;
  children?: React.ReactNode;
  files?: AttachedFile[];
  agentId?: number | null;
  previews?: Record<string, string | null>;
  speaker: Speaker;
  /** Answer this message; without it, it has no Reply button. */
  onReply?: (reply: Reply) => void;
}) {
  const bubble = useRef<HTMLDivElement>(null);
  const parsed = parseReply(text);
  const body = parsed ? parsed.body : text;
  return (
    <div className={cx("group/message flex flex-col items-end", className)}>
      <SentFiles files={files} agentId={agentId} previews={previews} />
      {parsed ? <QuotedReply reply={parsed.reply} speaker={speaker} /> : null}
      {body ? (
        <div className="flex max-w-full items-center justify-end gap-1.5">
          {onReply ? (
            <ReplyButton
              onReply={() => onReply({ from: "me", text: replyText(bubble.current, body) })}
            />
          ) : null}
          <div
            ref={bubble}
            className="max-w-[82%] min-w-0 rounded-[18px] rounded-br-md bg-subtle-2/80 px-4 py-2.5 text-[14.5px] leading-[1.55] [overflow-wrap:anywhere] whitespace-pre-wrap text-ink select-text"
          >
            {body}
          </div>
        </div>
      ) : null}
      {children ? <div className="mt-1 px-1 text-[11px] text-ink-3">{children}</div> : null}
    </div>
  );
}

/** The message yours answers, small and muted above your bubble. */
function QuotedReply({ reply, speaker }: { reply: Reply; speaker: Speaker }) {
  const whom = reply.from === "me" ? "yourself" : speakerName(speaker);
  return (
    <figure aria-label={`Replying to ${whom}`} className="mb-1 flex max-w-[82%] flex-col items-end">
      <figcaption className="mb-1 flex items-center gap-1 px-1 text-[11px] text-ink-3">
        <CornerUpLeft className="size-3" strokeWidth={2} aria-hidden />
        You replied to {whom}
      </figcaption>
      <blockquote
        title={reply.text}
        className="max-w-full rounded-[14px] border-l-2 border-line-strong bg-subtle/70 px-3 py-1.5 text-[13px] leading-snug text-ink-3 select-text"
      >
        <span className="line-clamp-2">{quotePreview(reply.text)}</span>
      </blockquote>
    </figure>
  );
}

/**
 * Reply, shown when the pointer is on the message (or the button has the
 * focus). It keeps a selection in the message, so that part is quoted.
 */
function ReplyButton({ onReply, className }: { onReply: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-label="Reply"
      title="Reply (select text first to quote part of it)"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onReply}
      className={cx(
        "flex size-7 shrink-0 items-center justify-center rounded-full text-ink-3 opacity-0 transition-opacity hover:bg-subtle hover:text-ink",
        "group-hover/message:opacity-100 focus-visible:opacity-100",
        className,
      )}
    >
      <CornerUpLeft className="size-3.5" strokeWidth={2} aria-hidden />
    </button>
  );
}

/** How many lines of a `!` command's output show before "Show all". */
const OUTPUT_LINES = 8;

/** What a `!` command you ran printed, under your bubble. */
function ShellOutput({ message }: { message: TranscriptMessage }) {
  const [all, setAll] = useState(false);
  const tool = message.tool;
  const output = tool?.output ?? "";
  const lines = output.split("\n");
  const cut = !all && lines.length > OUTPUT_LINES;
  return (
    <div className="mt-1.5 flex flex-col items-end" aria-label="Command output">
      <div
        className={cx(
          "max-w-[82%] min-w-0 overflow-x-auto rounded-xl border border-line bg-subtle/70 px-3 py-2 font-mono text-[11.5px] leading-relaxed whitespace-pre text-ink-2 select-text",
          tool?.isError && "text-tone-red",
        )}
      >
        {output ? (
          cut ? (
            lines.slice(0, OUTPUT_LINES).join("\n")
          ) : (
            output
          )
        ) : (
          <span className="text-ink-3 italic">no output</span>
        )}
      </div>
      {lines.length > OUTPUT_LINES ? (
        <button
          type="button"
          onClick={() => setAll((value) => !value)}
          className="mt-0.5 rounded px-1 text-[11px] text-ink-3 hover:bg-subtle hover:text-ink"
        >
          {all ? "Show less" : `Show all ${lines.length} lines`}
        </button>
      ) : null}
    </div>
  );
}

function PendingBubble({
  pending,
  speaker,
  working,
  className,
  onRetry,
  onDiscard,
}: {
  pending: PendingMessage;
  speaker: Speaker;
  working: boolean;
  className?: string;
  onRetry: (pending: PendingMessage) => void;
  onDiscard: (pending: PendingMessage) => void;
}) {
  return (
    <div className={cx(pending.state === "sending" && "opacity-75", className)}>
      <UserBubble
        text={pending.text}
        speaker={speaker}
        files={(pending.attachments ?? []).map((a) => ({
          name: a.name,
          path: a.path,
          contentType: a.contentType,
          sizeLabel: sizeLabel(a.size),
        }))}
        previews={Object.fromEntries(
          (pending.attachments ?? []).map((a) => [a.name, a.previewUrl ?? null]),
        )}
      >
        {pending.state === "sending" ? (
          <span className="flex items-center gap-1" role="status">
            <Spinner className="size-3" />
            Sending…
          </span>
        ) : pending.state === "sent" ? (
          <span className="flex items-center gap-1" role="status">
            <Check className="size-3" strokeWidth={2.2} />
            {working ? "Sent · it reads this when it's free" : "Sent"}
          </span>
        ) : (
          <span className="flex items-center gap-2 text-tone-red" role="alert">
            Couldn't send{pending.error ? `: ${pending.error}` : ""}
            <button
              type="button"
              onClick={() => onRetry(pending)}
              className="flex items-center gap-1 rounded px-1 font-medium text-ink-2 hover:bg-subtle hover:text-ink"
            >
              <RotateCcw className="size-3" strokeWidth={2} />
              Retry
            </button>
            <button
              type="button"
              onClick={() => onDiscard(pending)}
              className="flex items-center gap-1 rounded px-1 font-medium text-ink-2 hover:bg-subtle hover:text-ink"
            >
              <X className="size-3" strokeWidth={2} />
              Discard
            </button>
          </span>
        )}
      </UserBubble>
    </div>
  );
}

function Byline({ tsMs, speaker }: { tsMs: number; speaker: Speaker }) {
  return (
    <div className="mb-2 flex items-center gap-2 text-[12px] text-ink-3">
      {speaker.mark}
      <span className={cx("font-semibold", speaker.nameClass)}>{speaker.name}</span>
      {tsMs ? (
        <time dateTime={new Date(tsMs).toISOString()}>{clockTime(tsMs).slice(0, 5)}</time>
      ) : null}
    </div>
  );
}

/** One turn of the chief's or an agent's: what it said, and its tool calls as rows. */
const Turn = memo(function Turn({
  messages,
  className,
  speaker,
  chiefId,
  onReply,
}: {
  messages: TranscriptMessage[];
  className?: string;
  speaker: Speaker;
  /** The chief's agent, on its page: sessions it started show as cards. */
  chiefId: number | null;
  onReply?: (reply: Reply) => void;
}) {
  const first = messages[0];
  const byChief = speaker === chief;
  // Long stretches of tool calls fold into one line; the chief's sessions stay cards.
  const parts = turnParts(messages, (message) => byChief && cardKind(message) !== null);
  return (
    <article className={className} aria-label={byChief ? "The Chief of Staff" : speaker.name}>
      <Byline tsMs={first?.tsMs ?? 0} speaker={speaker} />
      <div className="flex flex-col">
        {parts.map((part, index) => {
          const previous = parts[index - 1];
          const wasTool =
            previous !== undefined && (previous.type === "run" || previous.message.kind === "tool");
          if (part.type === "run") {
            return (
              <ToolRun
                key={`r${part.key}`}
                messages={part.messages}
                className={previous ? "mt-3" : ""}
              />
            );
          }
          const message = part.message;
          const tool = message.kind === "tool";
          const spacing = !previous ? "" : tool && wasTool ? "mt-0.5" : "mt-3";
          const card = byChief ? cardKind(message) : null;
          if (card === "spawned") {
            return (
              <SpawnedCard
                key={message.n}
                message={message}
                chiefId={chiefId}
                className={previous ? "mt-2" : ""}
              />
            );
          }
          if (card === "messaged") {
            return (
              <MessagedCard key={message.n} message={message} className={previous ? "mt-2" : ""} />
            );
          }
          return tool ? (
            <ToolRow key={message.n} message={message} className={spacing} />
          ) : (
            <TurnText key={message.n} text={message.text} className={spacing} onReply={onReply} />
          );
        })}
      </div>
    </article>
  );
});

/** Which card a tool call of the chief's shows as; null for a plain row. */
function cardKind(message: TranscriptMessage): "spawned" | "messaged" | null {
  const tool = message.tool;
  if (!tool || tool.isError) return null;
  if (tool.name === SPAWN_TOOL) return "spawned";
  // A message is a card once the daemon says which session got it.
  if (tool.name === SEND_TOOL && tool.agentId !== null) return "messaged";
  return null;
}

/**
 * Tool calls in a row, folded: how many, what they used and whether any
 * failed, with the latest one under it so you see where it is. Opens to all.
 */
function ToolRun({ messages, className }: { messages: TranscriptMessage[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const failed = messages.filter((m) => m.tool?.isError).length;
  const last = messages[messages.length - 1]!;
  return (
    <div className={className}>
      <div className="-mx-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] text-ink-3 hover:bg-subtle/80"
        >
          <ListChecks className="size-3.5 shrink-0" strokeWidth={1.9} aria-hidden />
          <span className="shrink-0 font-medium text-ink-2">{messages.length} steps</span>
          <span className="min-w-0 truncate">{runSummary(messages)}</span>
          {failed > 0 ? <span className="shrink-0 text-tone-red">{failed} failed</span> : null}
          <ChevronRight
            className={cx("ml-auto size-3.5 shrink-0 transition", open && "rotate-90")}
            strokeWidth={2}
            aria-hidden
          />
        </button>
      </div>
      <div className="ml-[5px] flex flex-col gap-0.5 border-l border-line pl-3">
        {(open ? messages : [last]).map((message) => (
          <ToolRow key={message.n} message={message} />
        ))}
      </div>
    </div>
  );
}

/** What the chief or Claude said, in markdown, with Reply on the right. */
function TurnText({
  text,
  className,
  onReply,
}: {
  text: string;
  className?: string;
  onReply?: (reply: Reply) => void;
}) {
  const prose = useRef<HTMLDivElement>(null);
  return (
    <div className={cx("group/message relative", className)}>
      <div ref={prose} className="prose-cos chief-prose select-text">
        <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
      </div>
      {onReply ? (
        <ReplyButton
          onReply={() => onReply({ from: "them", text: replyText(prose.current, text) })}
          className="absolute top-0 -right-8"
        />
      ) : null}
    </div>
  );
}

function ToolRow({ message, className }: { message: TranscriptMessage; className?: string }) {
  const [open, setOpen] = useState(false);
  const tool = message.tool ?? { name: "tool", summary: message.text, isError: false };
  const detail = toolDetail(tool.summary);
  const Icon = isCosTool(tool.name) ? Users : tool.name === "Bash" ? SquareTerminal : Wrench;
  return (
    <div className={cx("-mx-2", className)}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12.5px] text-ink-3 hover:bg-subtle/80"
      >
        <Icon
          className={cx("size-3.5 shrink-0", tool.isError ? "text-tone-red" : "text-ink-3")}
          strokeWidth={1.9}
          aria-hidden
        />
        <span className="shrink-0 font-medium text-ink-2">{toolTitle(tool.name)}</span>
        {detail ? <span className="min-w-0 truncate font-mono text-[11.5px]">{detail}</span> : null}
        {tool.isError ? <span className="shrink-0 text-tone-red">failed</span> : null}
        <ChevronRight
          className={cx(
            "ml-auto size-3.5 shrink-0 opacity-0 transition group-hover:opacity-100",
            open && "rotate-90 opacity-100",
          )}
          strokeWidth={2}
          aria-hidden
        />
      </button>
      {open ? (
        <div className="mx-2 mt-0.5 mb-1.5 rounded-lg bg-subtle px-3 py-2 font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap text-ink-2 select-text">
          <div className="text-[11px] text-ink-3">{tool.name}</div>
          {detail || "No details."}
        </div>
      ) : null}
    </div>
  );
}

const inboxKinds: Record<string, string> = {
  stop: "Finished a turn",
  exit: "Exited",
  approval: "Waiting for you",
};

/** A wakeup: the reports from agents that the chief was handed. */
function UpdateRow({
  count,
  message,
  items,
  className,
}: {
  count: number;
  message: TranscriptMessage;
  items: InboxItem[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const body = updateBody(message.text);
  return (
    <div className={className}>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-line" />
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] text-ink-3 hover:bg-subtle hover:text-ink-2"
        >
          <Inbox className="size-3.5" strokeWidth={1.8} aria-hidden />
          {count} {count === 1 ? "update" : "updates"} from agents
          <ChevronRight
            className={cx("size-3 transition-transform", open && "rotate-90")}
            strokeWidth={2.2}
            aria-hidden
          />
        </button>
        <span className="h-px flex-1 bg-line" />
      </div>
      {open ? (
        <div className="mt-2 rounded-xl border border-line bg-surface px-4 py-3 text-[13px] shadow-card">
          {items.length > 0 ? (
            <ul className="flex flex-col gap-2.5">
              {items.map((item) => (
                <li key={item.key} className="flex flex-col gap-0.5">
                  <span className="text-[12px] text-ink-3">
                    <span className="font-medium text-ink-2">
                      {item.title ?? (item.agentId !== null ? `Agent ${item.agentId}` : "cos")}
                    </span>
                    {" · "}
                    {inboxKinds[item.kind] ?? item.kind.replaceAll("_", " ")}
                  </span>
                  <span className="leading-snug [overflow-wrap:anywhere] whitespace-pre-wrap text-ink select-text">
                    {item.text}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="prose-cos text-[13px] select-text">
              <Markdown remarkPlugins={[remarkGfm]}>{body || message.text}</Markdown>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Working({ afterTurn, speaker }: { afterTurn: boolean; speaker: Speaker }) {
  return (
    <div
      className={cx(
        "flex items-center gap-2.5 text-[13px] text-ink-3",
        afterTurn ? "mt-4" : "mt-7",
      )}
      role="status"
    >
      {afterTurn ? null : speaker.mark}
      <span className="flex gap-1" aria-hidden>
        <span className={cx("size-1.5 animate-breathe rounded-full", speaker.dotClass)} />
        <span
          className={cx(
            "size-1.5 animate-breathe rounded-full [animation-delay:200ms]",
            speaker.dotClass,
          )}
        />
        <span
          className={cx(
            "size-1.5 animate-breathe rounded-full [animation-delay:400ms]",
            speaker.dotClass,
          )}
        />
      </span>
      Working…
    </div>
  );
}
