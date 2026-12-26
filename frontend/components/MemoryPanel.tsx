"use client";

// Zone 3 of the shell — the memory side of the negotiation.
//
// ScopePanel, the detection card and <MemoryWorkspace> are moved here from
// page.tsx's right-hand grid column, unchanged. What is new is that the column
// collapses.
//
// Why it collapses: as a permanent half of the viewport it competed with the
// conversation at every moment, including the moments when the conversation was
// the thing to read — and on a projector the transcript is the thing an audience
// can actually follow. Collapsing is not hiding: both toggles carry the memory
// count, so the collapsed state still says there are memories here.
//
// Two things the collapse must not do, and how each is prevented:
//
//   * Lose the graph's selection or the list/graph choice. Those live in
//     <MemoryWorkspace>, so it stays mounted and the panel is hidden with
//     width, transform and visibility rather than by not rendering. Width keeps
//     the inner column at its real 420px, which React Flow needs to measure;
//     `display: none` would report zero and break the canvas on reopen.
//   * Make a memory action unreachable (principle 6). Nothing lives only in
//     here — the panel reopens from the top bar, from the edge rail, and from an
//     attribution chip in the transcript, which opens it on the user's behalf.

import { useEffect, useRef, useState } from "react";
import {
  Brain,
  EyeOff,
  PanelRightClose,
  PanelRightOpen,
  X,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

import { api, type DigestEntry, type DigestResponse, type ScopeReport } from "@/lib/api";
import { useMemoryConsent } from "@/lib/consent";
import { useMemoryActions, useMemoryStore } from "@/lib/memory-store";
import { useAnimateAfterFirstPaint, useFocusTrap } from "@/lib/shell";
import type { PiiFinding, PiiTier } from "@/lib/pii";
import { cn } from "@/lib/utils";
import { MemoryWorkspace } from "@/components/MemoryWorkspace";
import { PrivacyBlocks } from "@/components/PrivacyBlocks";
import { ScopePanel } from "@/components/ScopePanel";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";

export function MemoryPanel({
  open,
  /** True below 1280px, where the panel covers the conversation rather than
   *  sitting beside it — and therefore needs a focus trap and Escape. */
  overlay,
  onToggle,
  scope,
  onScopeChanged,
  findings,
  tier,
  silenced,
  relevance,
  chatId,
  sourceMessageId,
  guest = false,
}: {
  /** F14: while a guest turn is on, the panel shows counts only. */
  guest?: boolean;
  open: boolean;
  overlay: boolean;
  onToggle: () => void;
  scope: ScopeReport | null;
  onScopeChanged: () => void;
  findings: PiiFinding[];
  tier: PiiTier | null;
  silenced: number;
  relevance: Map<string, number> | null;
  /** §12: passed straight through to the workspace's Add-memory button. */
  chatId: string | null;
  sourceMessageId: string | null;
}) {
  const panel = useRef<HTMLElement>(null);
  const animate = useAnimateAfterFirstPaint();
  useFocusTrap(panel, overlay && open, onToggle);

  return (
    <>
      {overlay && open && (
        <div
          aria-hidden="true"
          onClick={onToggle}
          className="fixed inset-0 z-30 bg-sunken/80 xl:hidden"
        />
      )}

      {/* The edge toggle. A rail rather than a button on the panel itself,
          because a collapsed panel has no edge to put a button on. */}
      <div className="hidden w-11 shrink-0 flex-col items-center gap-1 border-l border-outline py-2 lg:flex">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls="memory-panel"
          aria-label={open ? "Collapse the memory panel" : "Open the memory panel"}
          title={open ? "Collapse memory" : "Open memory"}
          className="tap inline-flex items-center justify-center rounded-input text-ink-invert-muted hover:bg-ink-invert/[0.08] hover:text-ink-invert"
        >
          {open ? (
            <PanelRightClose className="size-5" aria-hidden="true" />
          ) : (
            <PanelRightOpen className="size-5" aria-hidden="true" />
          )}
        </button>
      </div>

      <aside
        ref={panel}
        id="memory-panel"
        aria-label="Memory"
        // Focus target for useFocusTrap when the panel is an overlay; never a
        // tab stop when it is a column.
        tabIndex={-1}
        className={cn(
          // Overlay below 1280px: a sheet over the conversation…
          //
          // The width is scoped to `max-xl` rather than left unprefixed because
          // Tailwind v4 sorts arbitrary values *after* named ones of the same
          // utility, so a bare w-[min(…)] outranks xl:w-0 and the panel never
          // collapses. Non-overlapping variants cannot lose that race.
          "fixed inset-y-0 right-0 z-40 max-xl:w-[min(420px,calc(100vw-3rem))] overflow-hidden border-l border-outline bg-bg",
          open ? "visible translate-x-0" : "invisible translate-x-full",
          // …and a column of the shell from 1280px up, where it collapses to
          // nothing rather than sliding away. `invisible` when closed is what
          // keeps a zero-width panel out of the tab order — `overflow: hidden`
          // clips it visually and would otherwise leave fifty focusable
          // controls behind a 0px wall.
          "xl:static xl:z-auto xl:translate-x-0 xl:border-l-0",
          open ? "xl:w-[420px]" : "xl:w-0",
          animate && "transition-[width,transform] duration-[var(--motion-state)]",
        )}
      >
        {/* Fixed width, so collapsing the shell above does not reflow the
            contents to 0 and back — the graph would have to re-measure and
            re-fit every time the panel opened. */}
        <div className="flex h-full w-full flex-col gap-4 overflow-y-auto p-4 xl:w-[420px]">
          <div className="flex shrink-0 items-center justify-end max-xl:-order-2 xl:hidden">
            <button
              type="button"
              onClick={onToggle}
              aria-expanded={open}
              aria-controls="memory-panel"
              aria-label="Close the memory panel"
              title="Close memory"
              className="tap inline-flex items-center justify-center rounded-input text-ink-invert-muted hover:bg-ink-invert/[0.08] hover:text-ink-invert"
            >
              <PanelRightClose className="size-5" aria-hidden="true" />
            </button>
          </div>

          {guest && <GuestCounts />}

          <div className={guest ? "hidden" : "contents"}>
          <SinceYouWereAway />

          <ConsentControl />

          <PrivacyBlocks />

          <ScopePanel key={scope?.chat_id} report={scope} onChanged={onScopeChanged} />

          <div className="shrink-0 rounded-card border border-outline p-4">
            <h2 className="meta mb-2 flex items-center gap-1.5 text-ink-invert-muted">
              {findings.length > 0 ? (
                <ShieldAlert className="size-4" aria-hidden="true" />
              ) : (
                <ShieldCheck className="size-4" aria-hidden="true" />
              )}
              Detection
            </h2>
            <p className="text-body-sm text-ink-invert-muted">
              Pre-send checks run on this device. Open the network tab — nothing
              leaves before you press Send.
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Chip tone={tier === "irreversible" ? "danger" : tier ? "alert" : "neutral"}>
                {tier ? `${findings.length} found` : "clear"}
              </Chip>
              {silenced > 0 && <Chip>{silenced} silenced this session</Chip>}
            </div>
          </div>
          </div>

          {/* On a phone the panel is a full-height sheet, and the memories are why it was
              opened — so they come first there. From xl the panel is a side column where
              the settings above them cost nothing, and the DOM order stands. */}
          {/* Kept mounted but hidden in guest mode so the graph keeps its state; `hidden`
              would give React Flow a zero size on return, so it is clipped instead. */}
          <div
            className={cn("max-xl:-order-1", guest && "invisible -mt-4 h-0 overflow-hidden")}
            inert={guest}
          >
            <MemoryWorkspace
              relevance={relevance}
              chatId={chatId}
              sourceMessageId={sourceMessageId}
            />
          </div>
        </div>
      </aside>
    </>
  );
}

/**
 * Withdrawing or granting the memory opt-in after onboarding.
 *
 * This exists because the consent dialog promises it twice ("you can change this
 * later from the memory panel"), and a promise the interface does not keep is
 * worse than one it never made. It is also the substance of consent rather than a
 * nicety: a choice you cannot revisit is a gate, not consent.
 *
 * Deliberately not a switch. Declining changes how every subsequent turn behaves,
 * so it reads as two labelled states with one action, not as a toggle that could
 * be flipped by a stray click.
 */
function ConsentControl() {
  const [consent, setConsent] = useMemoryConsent();
  // null only before onboarding resolves, where the dialog is covering this anyway.
  if (consent === null) return null;

  const on = consent === "accepted";

  return (
    <section
      aria-label="Memory opt-in"
      className="shrink-0 rounded-card border border-outline bg-raised p-4"
    >
      <h2 className="meta mb-2 flex items-center gap-1.5 text-ink-invert-muted">
        {on ? (
          <Brain className="size-4" aria-hidden="true" />
        ) : (
          <EyeOff className="size-4" aria-hidden="true" />
        )}
        Memory is {on ? "on" : "off"}
      </h2>
      <p className="text-body-sm text-ink-invert-muted">
        {on
          ? "Facts are proposed after each turn and kept once you accept them. Existing memories stay either way."
          : "Every message starts off the record, so nothing new is extracted. Memories kept earlier are still here and still usable."}
      </p>
      <Button
        variant="outline"
        size="sm"
        className="mt-3"
        onClick={() => setConsent(on ? "declined" : "accepted")}
      >
        {on ? "Turn memory off" : "Turn memory on"}
      </Button>
    </section>
  );
}

/**
 * The second toggle, in the conversation's top bar.
 *
 * Labelled with the count rather than with an icon alone: what the collapsed
 * state must not do is imply there is no memory, and "Memory 14" says the
 * opposite of that from across a room.
 */
export function MemoryPanelToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { items } = useMemoryStore();

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="memory-panel"
      // The count is what this button exists to carry to the collapsed state
      // (see the header comment), so it cannot be silently dropped from the
      // accessible name. It would be: the number lives in its own <span>, and
      // Chrome's real accessibility tree gives a button that shape a name of
      // just "Memory" — checked directly, not assumed — losing the count.
      aria-label={`Memory, ${items.length} ${items.length === 1 ? "item" : "items"}`}
      className="tap inline-flex items-center gap-2 rounded-input border border-outline-strong px-3 text-body-sm text-ink-invert-muted hover:text-ink-invert"
    >
      <Brain className="size-4 shrink-0" aria-hidden="true" />
      Memory
      <span className="meta tnum">{items.length}</span>
    </button>
  );
}

const LAST_SEEN_KEY = "negotiated-memory:last-seen";

const CHANGE_LABEL: Record<DigestEntry["change"], string> = {
  created: "added",
  auto_accepted: "kept without asking you",
  edited: "edited",
  stale: "not confirmed in a while",
  flagged_for_review: "flagged for your review",
  deleted: "deleted",
};

/**
 * F12. One summary at session start, never a per-item consent prompt. "Last seen" is
 * a per-browser convenience in localStorage; with nothing stored (first visit, or
 * storage blocked) there is no baseline, so nothing is shown.
 */
function SinceYouWereAway() {
  const { announce } = useMemoryStore();
  const actions = useMemoryActions();
  const [digest, setDigest] = useState<DigestResponse | null>(null);
  const [confirmed, setConfirmed] = useState<Set<string>>(new Set());
  const [dismissed, setDismissed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Stamped with the request's start, so changes made while it runs show next time.
    const startedAt = new Date().toISOString();
    const remember = () => {
      try {
        localStorage.setItem(LAST_SEEN_KEY, startedAt);
      } catch {
        /* storage unavailable: no baseline, show nothing */
      }
    };
    let since: string | null = null;
    try {
      since = localStorage.getItem(LAST_SEEN_KEY);
    } catch {
      /* same */
    }
    if (!since) {
      remember();
      return;
    }
    api
      .digest(since)
      .then((d) => {
        remember();
        if (d.entries.length === 0) return;
        setDigest(d);
        announce(`Since you were away: ${d.entries.length} memory changes.`);
      })
      .catch(() => {});
  }, [announce]);

  if (!digest || dismissed) return null;

  const groups = new Map<DigestEntry["change"], DigestEntry[]>();
  for (const e of digest.entries) groups.set(e.change, [...(groups.get(e.change) ?? []), e]);

  return (
    <section
      aria-label="Since you were away"
      className="shrink-0 rounded-card border border-outline bg-raised p-4"
    >
      <div className="flex items-start gap-2">
        <h2 className="meta flex-1 text-ink-invert-muted">Since you were away</h2>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss the summary of changes since you were away"
          className="tap inline-flex items-center justify-center rounded-input text-ink-invert-muted hover:text-ink-invert"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="mt-2 space-y-3">
        {[...groups].map(([change, entries]) => (
          <li key={change}>
            <p className="text-body-sm text-ink-invert">
              {entries.length} {CHANGE_LABEL[change]}
            </p>
            <ul className="mt-1 space-y-1">
              {entries.slice(0, 5).map((e) => (
                <li key={`${e.memory_item_id}-${e.at}`} className="flex items-start gap-2 text-body-sm text-ink-invert-muted">
                  <span className="min-w-0 flex-1">{e.content}</span>
                  {change === "stale" &&
                    (confirmed.has(e.memory_item_id) ? (
                      <span className="meta shrink-0">confirmed</span>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            await actions.confirm(e.memory_item_id);
                            setConfirmed((c) => new Set(c).add(e.memory_item_id));
                          } catch {
                            // Button stays, so the user can try again.
                          }
                        }}
                      >
                        Still true
                      </Button>
                    ))}
                </li>
              ))}
            </ul>
            {entries.length > 5 && (
              <p className="meta text-ink-invert-muted">and {entries.length - 5} more in the list</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function GuestCounts() {
  const { items } = useMemoryStore();
  const low = items.filter((i) => i.sensitivity === "low").length;
  return (
    <section
      aria-label="Guest turn"
      className="shrink-0 rounded-card border border-outline bg-raised p-4"
    >
      <h2 className="meta mb-2 text-ink-invert-muted">Guest turn is on</h2>
      <p className="text-body-sm text-ink-invert-muted">
        Memory details are hidden while someone else may be looking. Stored:{" "}
        <span className="tnum">{items.length}</span> in total, of which{" "}
        <span className="tnum">{low}</span> are low-sensitivity and could be used on a guest turn.
        Turn the guest toggle off beside the message box to see them.
      </p>
    </section>
  );
}
