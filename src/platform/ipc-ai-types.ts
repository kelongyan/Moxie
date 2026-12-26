import type { WebSearchStatus_Serialize } from "./bindings/ai";
import type {
  GeneratedImageData as GeneratedImage,
  StreamEvent_Serialize,
} from "./bindings/ai-agent";
import type {
  LibraryUse as LibraryUseAnswer,
  Remembering_Serialize,
} from "./bindings/ai-memory";
import type {
  AgentWorkspace_Serialize,
  LibraryEntry_Serialize,
  MemoryKind as Kind,
  Memory_Serialize,
  Remembered_Serialize,
  Scope,
} from "./bindings/ai-project";

/**
 * What the AI commands send and return. Rust's answers are generated types,
 * renamed here; requests keep their own narrower types where they have one.
 */

/// The error ai_agent_message rejects with when stop() won the race. Not a
/// real failure, so callers treat it apart from other errors.
export const AI_CANCELLED = "cancelled";

/** A picture waiting for a decision. */
export type GeneratedImageData = GeneratedImage;

/** Whether the provider searches by itself, and otherwise the search
 *  service web_search uses, null when none is set up. */
export type WebSearchStatus = WebSearchStatus_Serialize;

/** One live fragment of an in-flight ai_agent_message. Display only: the
 *  command still resolves with the authoritative turn list. */
export type StreamEvent = StreamEvent_Serialize;

/** Where the cursor sits, beyond the raw text around it, so a completion
 *  fits the document. Narrower than the Rust type. */
export interface CompletionHints {
  /** The document's first heading, when it has one. */
  title: string | null;
  /** Headings enclosing the cursor, outermost first. */
  section: string[];
  /** What the cursor is in: "paragraph", "heading", "list item", ... */
  block: string;
  /** "short" for the as-you-type nudge, "long" for an explicit request. */
  length: "short" | "long";
  /** How many alternatives to write (the manual trigger asks for three). */
  candidates?: number;
  /** The context's text without code, diagram and math source, which the
   *  backend reads the language from. */
  prose?: string;
  /** The app's language, for when the prose is too short to tell. */
  uiLanguage?: string | null;
}

/** A project library entry; `remembered` is set on one Moxie AI wrote. */
export type LibraryEntry = LibraryEntry_Serialize;

/** Where and when Moxie AI remembered something. */
export type Remembered = Remembered_Serialize;

/** One thing Moxie AI remembered by itself. `id` is
 *  `<scope>/memory/<file stem>`. */
export type Memory = Memory_Serialize;

export type MemoryScope = Scope;
export type MemoryKind = Kind;

/** One change the memory pass made, with `previous`, the file before, for
 *  Undo to put back. */
export type RememberedChange = Remembering_Serialize;

/** Which library entries reached Moxie AI. */
export type LibraryUse = LibraryUseAnswer;

/** What shapes Moxie AI for one document. */
export type AgentWorkspaceInfo = AgentWorkspace_Serialize;
