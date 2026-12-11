/** Who gives the content of `![[note]]` embeds. */

export type EmbedKind = "note" | "heading" | "block";

/** What an embed points at, resolved as a click would. */
export interface EmbedTarget {
  path: string;
  heading?: string;
  block?: string;
  alias?: string;
}

export interface EmbedContent {
  /** Drawn read-only; links and pictures read from `target.path`'s folder. */
  markdown: string;
  title?: string | null;
}

export interface EmbedProvider {
  /** The owner's id. */
  owner: string;
  id: string;
  kinds: readonly EmbedKind[];
  provide(
    target: EmbedTarget,
    signal: AbortSignal,
  ): Promise<EmbedContent | null>;
}

const providers: EmbedProvider[] = [];
/** Told when embeds must be asked again: those showing `path`, or all. */
type Listener = (path?: string) => void;
const listeners = new Set<Listener>();

const changed = (path?: string) =>
  listeners.forEach((listener) => listener(path));

export function addEmbedProvider(provider: EmbedProvider): () => void {
  providers.push(provider);
  changed();
  return () => {
    const at = providers.indexOf(provider);
    if (at < 0) return;
    providers.splice(at, 1);
    changed();
  };
}

/** The provider that draws embeds of `kind`; null leaves them as source. */
export function embedProvider(kind: EmbedKind): EmbedProvider | null {
  return providers.find((p) => p.kinds.includes(kind)) ?? null;
}

export function onEmbedsChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
