import { KeyRound, ShieldQuestion, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { useApp, useCanChange } from "../../app/context";
import { approvalDetail, routeExplanation } from "../../domain/approvals";
import type { ChiefRequest } from "../../store/selectors";
import { ApprovalButtons } from "../../screens/shared";
import { Button } from "../../ui/kit";

/**
 * Approvals, trust dialogs and login screens of the agents the chief started (and its
 * own), answerable without leaving the conversation.
 */
export function WaitingStrip({
  requests,
  chiefAgentId,
}: {
  requests: ChiefRequest[];
  chiefAgentId: number | null;
}) {
  if (requests.length === 0) return null;
  // ⌘↩ and ⌘⌫ answer the first permission request in the strip.
  const keyed = requests.find((r) => r.approval)?.approval?.id ?? null;
  return (
    <section
      aria-label="Agents waiting on you"
      className="mb-3 overflow-hidden rounded-2xl border border-accent/25 bg-accent/6"
    >
      <h2 className="px-4 pt-2.5 pb-1 text-[11.5px] font-semibold tracking-wide text-accent-ink uppercase">
        {requests.length === 1
          ? "An agent is waiting on you"
          : `${requests.length} agents waiting on you`}
      </h2>
      <ul className="max-h-[216px] divide-y divide-accent/12 overflow-y-auto">
        {requests.map((request) => (
          <Request
            key={`${request.agent.id}-${request.approval?.id ?? request.agent.state}`}
            request={request}
            isChief={request.agent.id === chiefAgentId}
            keys={request.approval !== undefined && request.approval.id === keyed}
          />
        ))}
      </ul>
    </section>
  );
}

function Request({
  request,
  isChief,
  keys,
}: {
  request: ChiefRequest;
  isChief: boolean;
  keys: boolean;
}) {
  const { cos, ui } = useApp();
  const canChange = useCanChange();
  const [busy, setBusy] = useState(false);
  const { agent, approval } = request;
  const login = !approval && agent.state === "needs_login";
  // Why cos asks: the policy's reason, so you needn't open the session to judge it.
  const why = approval ? routeExplanation(approval) : null;
  return (
    <li className="flex items-center gap-3 px-4 py-2">
      <div className="min-w-0 flex-1">
        <button
          type="button"
          onClick={() => ui.navigate({ kind: "agent", id: agent.id })}
          className="block max-w-full truncate text-left text-[13px] font-medium text-ink hover:underline"
        >
          {isChief ? "The Chief of Staff" : agent.title}
        </button>
        <p
          className="truncate font-mono text-[12px] text-ink-2"
          title={approval ? approvalDetail(approval) : undefined}
        >
          {approval ? (
            <>
              <span className="font-sans text-ink-3">
                {approval.toolName === "Bash"
                  ? "wants to run "
                  : `wants to use ${approval.toolName}: `}
              </span>
              {approvalDetail(approval)}
            </>
          ) : login ? (
            <span className="flex items-center gap-1 font-sans text-ink-3">
              <KeyRound className="size-3.5 text-accent" strokeWidth={1.8} />
              needs a Claude login: log in in its terminal
            </span>
          ) : (
            <span className="flex items-center gap-1 font-sans text-ink-3">
              <ShieldQuestion className="size-3.5 text-accent" strokeWidth={1.8} />
              asks whether to trust its folder
            </span>
          )}
        </p>
        {why ? (
          <p className="truncate text-[11.5px] text-ink-3" title={why}>
            {why}
          </p>
        ) : null}
      </div>
      {approval ? (
        <ApprovalButtons approval={approval} size="sm" keys={keys} />
      ) : login ? (
        <Button
          size="sm"
          variant="accent"
          icon={SquareTerminal}
          onClick={() => ui.navigate({ kind: "agent", id: agent.id })}
        >
          Open terminal
        </Button>
      ) : (
        <Button
          size="sm"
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
      )}
    </li>
  );
}
