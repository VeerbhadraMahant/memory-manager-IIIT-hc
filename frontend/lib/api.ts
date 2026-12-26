// Typed client for the FastAPI backend.
//
// The unions below are hand-mirrored from backend/app/models.py, which is mirrored
// from migrations/001_init.sql. Three places, one vocabulary (CLAUDE.md "Core
// concepts") — a rename is deliberately a three-file change, not silent drift.

import { getAccessToken, notifyUnauthorized, type AuthConfig } from "@/lib/auth";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_BASE ?? "http://127.0.0.1:8000";

export type SourceType = "stated" | "inferred";

export type AssertionStatus =
  | "in_progress"
  | "completed"
  | "planned"
  | "abandoned"
  | "hypothetical"
  | "third_party";

export type Sensitivity = "low" | "medium" | "high" | "special_category";
export type Scope = "session" | "persistent";
export type ReviewState = "pending" | "accepted" | "auto_accepted" | "rejected";
export type ExtractionStatus = "skipped" | "pending" | "done" | "failed";
/** Migration 009: places retrieval feeds a model. A block lists the ones it never reaches. */
export type FlowDestination = "chat" | "draft" | "summary" | "relevance";
/** Migration 011. Only confirmed edges count for cascade and retrieval. */
export type EdgeState = "proposed" | "confirmed" | "rejected";
export type EdgeOrigin = "heuristic" | "extraction" | "user";
/** Migration 012: who worded a memory. null = recorded before tracking existed. */
export type ContentOrigin = "model_worded" | "user_edited" | "user_written";

export interface Block {
  id: string;
  name: string;
  default_sensitivity: Sensitivity;
  restrictive_rank: number;
  is_fallback: boolean;
  /** Private blocks are excluded by retrieval, so the model never receives them. */
  private: boolean;
  /** Destinations this block never reaches. `private` still wins over this. */
  denied_destinations: FlowDestination[];
}

export interface MemoryItem {
  id: string;
  block_id: string | null;
  block_name: string | null;
  content: string;
  evidence: string | null;
  source_type: SourceType;
  status: AssertionStatus;
  sensitivity: Sensitivity;
  scope: Scope;
  confidence: number;
  source_message_id: string;
  session_chat_id: string | null;
  review_state: ReviewState;
  needs_review: boolean;
  review_reason: string | null;
  created_at: string;
  last_confirmed_at: string | null;
  deleted_at: string | null;
  content_origin: ContentOrigin | null;
  /** For a fact about someone else: the same fact with identifying detail removed. */
  abstracted: string | null;
}

export interface Message {
  id: string;
  chat_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  session_ephemeral: boolean;
  created_at: string;
  extraction_status: ExtractionStatus;
  extraction_error: string | null;
  /** Who actually wrote an assistant message. null for user messages and old rows. */
  provider: string | null;
  model: string | null;
}

export interface UsedMemory {
  id: string;
  content: string;
  status: AssertionStatus;
  scope: Scope;
  sensitivity: Sensitivity;
  block_name: string | null;
  distance: number;
  is_stale: boolean;
}

/** One memory the vector search ranked, and what happened to it. */
export interface RetrievalCandidate {
  id: string;
  content: string;
  block_name: string | null;
  distance: number;
  verdict:
    | "injected"
    | "too_distant"
    | "private_block"
    | "revoked"
    | "pinned"
    | "context_denied"
    | "superseded"
    | "guest_withheld";
}

/** How the memories for a turn were chosen. Real numbers from retrieval.py — the
 *  counts distinguish "nothing matched" from "matched but not allowed through". */
export interface RetrievalTrace {
  query: string;
  considered: RetrievalCandidate[];
  injected_count: number;
  withheld_private: number;
  dropped_too_distant: number;
  revoked_count: number;
  fenced_to_another_chat: number;
  awaiting_review: number;
  not_embedded: number;
  max_distance: number;
  embedding_failed: boolean;
  /** Withheld by a block's flow rule for this destination. */
  withheld_by_context: number;
  /** Replaced by a newer fact through a confirmed `updates` edge. */
  superseded_count: number;
  /** Above the sensitivity cap of a guest turn. */
  withheld_by_guest: number;
}

export interface TurnResponse {
  user_message: Message;
  assistant_message: Message;
  used_memories: UsedMemory[];
  extraction_running: boolean;
  // Which model actually answered — not necessarily the one requested, since an
  // unconfigured or stale selection falls back on the server (D32).
  provider: string | null;
  model: string | null;
  /** The model's own <think> scratchpad, verbatim. "" when it emitted none — the UI
   *  then renders no panel rather than inventing one. */
  reasoning: string;
  retrieval: RetrievalTrace | null;
}

/** A chat provider the server has a key for. Memory is shared across all of them. */
export interface Provider {
  id: string;
  label: string;
  model: string;
  configured: boolean;
}

export interface ProvidersResponse {
  providers: Provider[];
  default: string;
}

export interface CandidatesResponse {
  status: ExtractionStatus;
  error: string | null;
  candidates: MemoryItem[];
  auto_accepted: MemoryItem[];
}

export interface RegenerateResponse {
  previous: string;
  regenerated: string;
  revoked: UsedMemory[];
  used_memories: UsedMemory[];
  assistant_message: Message;
}

export interface DraftClaim {
  text: string;
  asserted_as: AssertionStatus | null;
  sources: UsedMemory[];
  overstates: boolean;
  stale_source: boolean;
  problem: string | null;
}

export interface VerifiedDraft {
  instruction: string;
  draft: string;
  claims: DraftClaim[];
  needs_confirmation: boolean;
}

export interface Chat {
  id: string;
  user_id: string;
  title: string | null;
  created_at: string;
}

/** What deleting a chat did. The split is the point — see migration 006. */
export interface ChatDeleted {
  chat_id: string;
  session_memories_removed: number;
  persistent_memories_kept: number;
}

/** Who the request is acting as. `is_demo_user` is true until sign-in exists. */
export interface Me {
  id: string;
  handle: string;
  email: string | null;
  name: string | null;
  avatar_url: string | null;
  created_at: string;
  is_demo_user: boolean;
}

export interface HiddenItem {
  id: string;
  content: string;
  block_name: string | null;
  origin_chat_title: string | null;
}

export interface ScopeReport {
  chat_id: string;
  visible_persistent: number;
  visible_session: number;
  hidden_session_items: HiddenItem[];
  ephemeral_turns: number;
  items_from_ephemeral_turns_global: number;
}

// ------------------------------------------------------- P5 provenance graph

export type EdgeRelation =
  | "derived_from"
  | "summarized_from"
  | "contradicts"
  | "updates";

/** Deliberately narrower than MemoryItem — see the backend's GraphNode. */
export interface GraphNode {
  id: string;
  content: string;
  source_type: SourceType;
  status: AssertionStatus;
  sensitivity: Sensitivity;
  scope: Scope;
  block_name: string | null;
  review_state: ReviewState;
  needs_review: boolean;
  confidence: number;
  last_confirmed_at: string | null;
  deleted_at: string | null;
  content_origin: ContentOrigin | null;
}

/** `from` is the source, `to` is derived from it. Inverting this inverts the
 *  cascade, so the direction is restated here rather than inferred from a name. */
export interface GraphEdge {
  from_item_id: string;
  to_item_id: string;
  relation: EdgeRelation;
  id: string | null;
  state: EdgeState;
  origin: EdgeOrigin | null;
}

/** A proposed edge awaiting the user's decision. Both contents are included so the
 *  review card can say "this looks like it updates X" without a second fetch. */
export interface EdgeProposal {
  id: string;
  from_item_id: string;
  to_item_id: string;
  from_content: string;
  to_content: string;
  relation: EdgeRelation;
  origin: EdgeOrigin | null;
  created_at: string;
}

export interface MemoryInfluence {
  memory_item_id: string;
  /** Distance without this memory, minus the noise floor. null when the call failed. */
  score: number | null;
  verdict: "changed_answer" | "no_measurable_effect" | "within_noise" | "failed";
}

/** Measured by regenerating k + repeats times on the same model. Not a causal proof. */
export interface InfluenceResponse {
  message_id: string;
  provider: string | null;
  model: string | null;
  noise_floor: number;
  calls_made: number;
  results: MemoryInfluence[];
}

export interface DigestEntry {
  memory_item_id: string;
  content: string;
  block_name: string | null;
  change: "created" | "auto_accepted" | "edited" | "stale" | "flagged_for_review" | "deleted";
  at: string;
}

export interface DigestResponse {
  since: string;
  entries: DigestEntry[];
  counts: Record<string, number>;
}

export interface CascadePreview {
  root_id: string;
  /** No other source. These die with the root. */
  cascade_delete: string[];
  /** Another source survives. Flagged for review — NOT re-derived (§4.5). */
  flag_for_review: string[];
  /** The other end of a contradicts/updates edge. The fact survives; the claim
   *  that the two relate loses one of its ends. */
  relationship_affected: string[];
  attribution_count: number;
}

export interface ProvenanceGraph {
  root_id: string | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  cascade: CascadePreview | null;
  truncated: boolean;
}

export interface Health {
  status: string;
  pgvector: string | null;
  embedding_dim: number;
  live_memory_items: number;
  llm_key_loaded: boolean;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  // Supabase mode: a fresh access token per request (supabase-js refreshes it).
  // Google mode: no token here — the session is an HttpOnly cookie, sent below.
  const token = await getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const res = await fetch(`${API_BASE}${path}`, {
    cache: "no-store",
    // Required for the cookie to travel cross-origin (localhost:3000 -> :8000). The
    // backend allows credentials only for its explicit CORS origin list.
    credentials: "include",
    ...init,
    headers,
  });
  if (res.status === 401) notifyUnauthorized();
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.detail) detail = typeof body.detail === "string" ? body.detail : detail;
    } catch {
      /* response had no JSON body */
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

const post = <T,>(path: string, body?: unknown) =>
  req<T>(path, { method: "POST", body: body ? JSON.stringify(body) : undefined });

export interface MemorySubnode {
  id: string;
  memory_item_id: string;
  content: string;
  confidence: number;
  category: string | null;
  created_at: string;
}

export interface NodeSummaryResponse {
  memory_item_id: string;
  title: string;
  summary: string;
  key_points: string[];
  subnode_count: number;
}

export interface PruneResponse {
  pruned_count: number;
  message: string;
}

export interface RelevanceResponse {
  scores: Record<string, number>;
}

/**
 * A memory the user wrote themselves (§12).
 *
 * Mirrors the backend's existing `MemoryItemCreate` — this is a wrapper over
 * `POST /memory/items`, which has existed since P0 as the escape hatch for
 * manual entry, not a new endpoint. Two constraints the backend enforces and
 * this type cannot: `session_chat_id` is required when scope is `session` and
 * rejected when it is `persistent`, and `block_name` must already exist in the
 * blocks table.
 */
export interface MemoryItemCreate {
  content: string;
  source_type: SourceType;
  status: AssertionStatus;
  sensitivity: Sensitivity;
  scope: Scope;
  confidence: number;
  source_message_id: string;
  block_name?: string | null;
  session_chat_id?: string | null;
  review_state?: ReviewState;
  needs_review?: boolean;
}

export const api = {
  health: () => req<Health>("/health"),
  providers: () => req<ProvidersResponse>("/chats/providers"),
  blocks: () => req<Block[]>("/memory/blocks"),

  /** Withhold a whole block from every prompt. Enforced in retrieval's SQL, not in
   *  the UI, so a frontend bug cannot leak it. */
  setBlockPrivacy: (name: string, isPrivate: boolean) =>
    req<Block>(`/memory/blocks/${encodeURIComponent(name)}/privacy`, {
      method: "PATCH",
      body: JSON.stringify({ private: isPrivate }),
    }),

  /** Replace a block's deny-list of destinations (migration 009). */
  setBlockFlows: (name: string, deniedDestinations: FlowDestination[]) =>
    req<Block>(`/memory/blocks/${encodeURIComponent(name)}/flows`, {
      method: "PATCH",
      body: JSON.stringify({ denied_destinations: deniedDestinations }),
    }),

  items: (params: Record<string, string> = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req<MemoryItem[]>(`/memory/items${qs ? `?${qs}` : ""}`);
  },

  /** Every memory, page by page: the list view promises to be complete. */
  allItems: async () => {
    const page = 1000;
    const all: MemoryItem[] = [];
    for (;;) {
      const rows = await api.items({ limit: String(page), offset: String(all.length) });
      all.push(...rows);
      if (rows.length < page) return all;
    }
  },

  /** §12: a memory the user wrote rather than one the extractor proposed. The
   *  route is the pre-existing manual-entry path; nothing new was added
   *  server-side for this. */
  createItem: (payload: MemoryItemCreate) =>
    post<MemoryItem>("/memory/items", payload),

  me: () => req<Me>("/me"),

  // ---- auth. `authConfig` is public; the rest need (or establish) a session.
  authConfig: () => req<AuthConfig>("/auth/config"),
  /** Exchanges a Google ID token for the backend's session cookie. */
  googleSignIn: (credential: string) =>
    post<{ user: { id: string } }>("/auth/google", { credential }),
  signOutServer: () => post<{ status: string }>("/auth/logout"),
  /** Right to portability: everything stored about the caller. */
  exportData: () => req<Record<string, unknown[]>>("/me/export"),
  deleteAccount: () => req<{ status: string }>("/me", { method: "DELETE" }),

  createChat: (title?: string) => post<Chat>("/chats", { title }),
  chats: () => req<Chat[]>("/chats"),

  renameChat: (chatId: string, title: string) =>
    req<Chat>(`/chats/${chatId}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),

  /** Tombstones the chat and the memories confined to it; persistent ones survive.
   *  The reply carries both counts so the UI reports what happened rather than
   *  guessing at it. */
  deleteChat: (chatId: string) =>
    req<ChatDeleted>(`/chats/${chatId}`, { method: "DELETE" }),
  messages: (chatId: string) => req<Message[]>(`/chats/${chatId}/messages`),
  scopeReport: (chatId: string) => req<ScopeReport>(`/chats/${chatId}/scope-report`),
  purgeEphemeral: (chatId: string) =>
    post<{ redacted_turns: number }>(`/chats/${chatId}/purge-ephemeral`),

  sendTurn: (
    chatId: string,
    content: string,
    sessionEphemeral: boolean,
    provider?: string,
    guest = false,
    keepToSession = false,
  ) =>
    post<TurnResponse>(`/chats/${chatId}/message`, {
      content,
      session_ephemeral: sessionEphemeral,
      provider: provider || undefined,
      guest,
      keep_to_session: keepToSession,
    }),

  candidates: (chatId: string, messageId: string) =>
    req<CandidatesResponse>(
      `/chats/${chatId}/candidates?message_id=${messageId}`,
    ),

  regenerate: (
    chatId: string,
    messageId: string,
    revokeItemIds: string[],
    excludeAll = false,
    guest = false,
  ) =>
    post<RegenerateResponse>(`/chats/${chatId}/regenerate`, {
      message_id: messageId,
      revoke_item_ids: revokeItemIds,
      exclude_all: excludeAll,
      guest,
    }),

  /** On demand only: costs k + repeats model calls for k injected memories. */
  measureInfluence: (chatId: string, messageId: string, repeats = 2) =>
    post<InfluenceResponse>(`/chats/${chatId}/messages/${messageId}/influence`, { repeats }),

  verifiedDraft: (chatId: string, instruction: string) =>
    post<VerifiedDraft>(`/chats/${chatId}/verified-draft`, { instruction }),

  /** Every live item plus every edge between them. Backs the graph view. */
  graph: () => req<ProvenanceGraph>("/memory/graph"),

  /** The deletion preview for one item, as data. Same object the DELETE returns,
   *  so what the user was shown and what the server did cannot diverge. */
  itemGraph: (id: string) => req<ProvenanceGraph>(`/memory/items/${id}/graph`),

  remove: (id: string) =>
    req<CascadePreview>(`/memory/items/${id}`, { method: "DELETE" }),

  accept: (id: string) => post<MemoryItem>(`/memory/items/${id}/accept`),
  confirm: (id: string) => post<MemoryItem>(`/memory/items/${id}/confirm`),
  reject: (id: string) => post<MemoryItem>(`/memory/items/${id}/reject`),
  rescope: (id: string, scope: Scope) =>
    post<MemoryItem>(`/memory/items/${id}/rescope`, { scope }),
  edit: (
    id: string,
    patch: Partial<{
      content: string;
      status: AssertionStatus;
      sensitivity: Sensitivity;
      block_name: string;
    }>,
  ) =>
    req<MemoryItem>(`/memory/items/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  // Graph & Subnode API
  getSubnodes: (itemId: string) => req<MemorySubnode[]>(`/memory/items/${itemId}/subnodes`),
  createSubnode: (itemId: string, content: string, confidence = 0.9, category?: string) =>
    post<MemorySubnode>(`/memory/items/${itemId}/subnodes`, { content, confidence, category }),
  editSubnode: (subnodeId: string, patch: Partial<{ content: string; confidence: number; category: string }>) =>
    req<MemorySubnode>(`/memory/subnodes/${subnodeId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteSubnode: (subnodeId: string) =>
    req<{ status: string; id: string }>(`/memory/subnodes/${subnodeId}`, {
      method: "DELETE",
    }),
  pruneSubnodes: (itemId: string) => post<PruneResponse>(`/memory/items/${itemId}/prune`),
  getNodeSummary: (itemId: string) => req<NodeSummaryResponse>(`/memory/items/${itemId}/summary`),
  computeRelevance: (prompt: string) => post<RelevanceResponse>("/memory/relevance", { prompt }),

  edgeProposals: () => req<EdgeProposal[]>("/memory/edges?state=proposed"),
  decideEdge: (edgeId: string, state: "confirmed" | "rejected") =>
    req<GraphEdge>(`/memory/edges/${edgeId}`, {
      method: "PATCH",
      body: JSON.stringify({ state }),
    }),
  digest: (since: string) =>
    req<DigestResponse>(`/memory/digest?since=${encodeURIComponent(since)}`),
};

// ---------------------------------------------------------------- labels
// User-facing wording lives here, not scattered through components. The vocabulary
// is exact in the data model and plain in the interface — "in progress", not
// "in_progress", and never a raw enum on screen.

export const STATUS_LABEL: Record<AssertionStatus, string> = {
  in_progress: "in progress",
  completed: "completed",
  planned: "planned",
  abandoned: "abandoned",
  hypothetical: "hypothetical",
  third_party: "about someone else",
};

export const SENSITIVITY_LABEL: Record<Sensitivity, string> = {
  low: "low",
  medium: "medium",
  high: "sensitive",
  special_category: "special category",
};

export const SCOPE_LABEL: Record<Scope, string> = {
  session: "this chat only",
  persistent: "remembered",
};
