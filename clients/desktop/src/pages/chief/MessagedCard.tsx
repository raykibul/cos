// A message the chief gave a session (cos's `agent_send`), as a small card
// in its chat: who got it, how that session is doing now, and what it was
// told. Clicking it shows the session beside the chat.

import { Send } from "lucide-react";
import type { TranscriptMessage } from "../../api/staff";
import { useApp, useCos, useUi } from "../../app/context";
import { agentLabel } from "../../domain/labels";
import { toolDetail } from "../../domain/transcript";
import { agent as agentOf } from "../../store/selectors";
import { cx } from "../../ui/cx";
import { StateIcon } from "../../ui/StateIcon";

export function MessagedCard({
  message,
  className,
}: {
  message: TranscriptMessage;
  className?: string;
}) {
  const { ui } = useApp();
  const tool = message.tool;
  const agent = useCos((s) => (tool?.agentId != null ? agentOf(s, tool.agentId) : undefined));
  const beside = useUi((s) => agent !== undefined && s.chiefSession === agent.id);
  if (!tool) return null;

  const title = agent?.title ?? (tool.agentId !== null ? `Agent ${tool.agentId}` : "an agent");
  const label = agent ? agentLabel(agent.state) : null;
  // An older daemon's summary starts with "agent 7: ".
  const told = toolDetail(tool.summary).replace(/^agent \d+:\s*/, "");

  return (
    <div
      className={cx(
        "my-1 flex max-w-[560px] overflow-hidden rounded-xl border bg-surface transition-colors",
        beside ? "border-accent/50 ring-2 ring-accent/15" : "border-line hover:border-ink-3/35",
        className,
      )}
    >
      <button
        type="button"
        disabled={!agent}
        aria-pressed={beside}
        aria-label={`Messaged ${title}${label ? `, ${label.title}` : ""}`}
        title={agent ? "Show this session beside the chat" : "This session is gone"}
        onClick={() => agent && ui.showChiefSession(beside ? null : agent.id)}
        className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2 text-left disabled:cursor-default"
      >
        <Send className="mt-[3px] size-3.5 shrink-0 text-tone-blue" strokeWidth={1.9} aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
            <span className="shrink-0 text-ink-3">Messaged</span>
            <span className="min-w-0 truncate font-semibold text-ink">{title}</span>
            {agent && label ? (
              <span
                className={cx(
                  "ml-auto flex shrink-0 items-center gap-1.5 pl-2",
                  label.attention ? "text-accent-ink" : "text-ink-3",
                )}
              >
                <StateIcon state={agent.state} />
                {label.title}
              </span>
            ) : null}
          </span>
          {told ? <span className="line-clamp-2 text-[12.5px] text-ink-2">{told}</span> : null}
        </span>
      </button>
    </div>
  );
}
