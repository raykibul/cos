// The choices the last message offered, as buttons above the composer: a
// click answers with that one (domain/options.ts).

import { type Option, optionMessage } from "../../domain/options";

export function QuickReplies({
  options,
  disabled = false,
  onPick,
}: {
  options: Option[] | null;
  disabled?: boolean;
  /** Sends the answer. */
  onPick: (text: string) => void;
}) {
  if (!options) return null;
  return (
    <div role="group" aria-label="Quick replies" className="mb-2.5 flex flex-wrap gap-1.5">
      {options.map((option) => (
        <button
          key={option.n}
          type="button"
          disabled={disabled}
          aria-label={`${option.n}. ${option.title}`}
          title={`Sends "${optionMessage(option)}"`}
          onClick={() => onPick(optionMessage(option))}
          className="flex h-7 max-w-full items-center gap-1.5 rounded-full border border-line-strong bg-surface pr-3 pl-1 text-[12.5px] text-ink transition-colors outline-none hover:border-accent/50 hover:bg-accent/8 focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-50"
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-subtle-2 font-mono text-[11px] text-ink-2">
            {option.n}
          </span>
          <span className="truncate">{option.title}</span>
        </button>
      ))}
    </div>
  );
}
