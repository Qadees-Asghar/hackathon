import type { Outcome, Strategy, Winner } from "../api/types";
import type { OperationType } from "../api/types";

const OUTCOME_TONE: Record<Outcome, string> = {
  applied: "tone-green",
  merged: "tone-blue",
  conflict_resolved: "tone-amber",
  rejected: "tone-red",
  duplicate: "tone-gray",
  invalid: "tone-red",
};

const OUTCOME_HELP: Record<Outcome, string> = {
  applied: "Base version was current; applied as sent",
  merged: "Base was stale, but no field changed on both sides",
  conflict_resolved: "Base was stale and a field collided; the strategy decided",
  rejected: "Base was stale and the strategy is REJECT; nothing was written",
  duplicate: "This operationId was already processed; the stored result was returned",
  invalid: "The operation could not be applied",
};

export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  return (
    <span className={`badge ${OUTCOME_TONE[outcome]}`} title={OUTCOME_HELP[outcome]}>
      {outcome.replace("_", " ")}
    </span>
  );
}

export const STRATEGY_LABEL: Record<Strategy, string> = {
  FIELD_MERGE_LWW: "Field merge, last write wins",
  FIELD_PRIORITY: "Field merge, client priority",
  REJECT: "Reject stale changes",
};

export const STRATEGY_SHORT: Record<Strategy, string> = {
  FIELD_MERGE_LWW: "Merge + LWW",
  FIELD_PRIORITY: "Merge + Priority",
  REJECT: "Reject",
};

export const STRATEGY_HELP: Record<Strategy, string> = {
  FIELD_MERGE_LWW:
    "Fields changed on one side merge automatically. If both sides changed the same field, the change that reached the server later wins.",
  FIELD_PRIORITY:
    "Fields changed on one side merge automatically. If both sides changed the same field, the client with the higher priority wins; a tie falls back to later arrival.",
  REJECT: "A change based on an old version is not written. The client must pull the latest version and try again.",
};

export function StrategyTag({ strategy }: { strategy: Strategy }) {
  return (
    <span className="tag" title={STRATEGY_LABEL[strategy]}>
      {STRATEGY_SHORT[strategy]}
    </span>
  );
}

const WINNER_TONE: Record<Winner, string> = {
  incoming: "tone-violet",
  server: "tone-gray",
  merged: "tone-blue",
  same: "tone-gray",
};

export function WinnerBadge({ winner }: { winner: Winner }) {
  return <span className={`badge ${WINNER_TONE[winner]}`}>{winner}</span>;
}

const PENDING_LABEL: Record<OperationType, string> = {
  create: "pending create",
  update: "pending update",
  delete: "pending delete",
};

export function PendingBadge({ type }: { type: OperationType }) {
  return <span className="badge tone-amber">{PENDING_LABEL[type]}</span>;
}
