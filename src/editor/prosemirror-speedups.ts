import { Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

/**
 * Two of ProseMirror's lookups made logarithmic, with the same
 * answers. Both were linear in the document's top-level blocks and run once
 * per block or per decoration, so a keystroke in a document of millions of
 * characters cost seconds:
 *
 * - `Fragment.findIndex` walked the children from the start. Node
 *   decorations are checked with it every time a decoration set is mapped,
 *   so mapping thousands of them over a long document was quadratic.
 * - `DecorationSet.forChild` scanned every top-level decoration for each
 *   child the view redraws, though only inline ones pass to a child, and
 *   found the child's own set by a linear walk.
 *
 * Measured by `npm run bench:large-doc`. Installed once, from
 * editor-extensions.ts.
 */

/** Below this many children the original walk is as fast. */
const SMALL = 64;

type IndexFound = { index: number; offset: number };

/** Each fragment's children's end positions, built on first use; fragments
 *  never change. */
const ends = new WeakMap<Fragment, Int32Array>();

function endsOf(fragment: Fragment): Int32Array {
  let list = ends.get(fragment);
  if (!list) {
    list = new Int32Array(fragment.childCount);
    let pos = 0;
    for (let i = 0; i < fragment.childCount; i++) {
      pos += fragment.child(i).nodeSize;
      list[i] = pos;
    }
    ends.set(fragment, list);
  }
  return list;
}

/** Fragment.findIndex by binary search over the children's ends. */
export function fastFindIndex(
  fragment: Fragment,
  pos: number,
  original: (pos: number) => IndexFound,
): IndexFound {
  if (fragment.childCount < SMALL || pos <= 0 || pos >= fragment.size)
    return original.call(fragment, pos);
  const list = endsOf(fragment);
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] >= pos) hi = mid;
    else lo = mid + 1;
  }
  const end = list[lo];
  if (end === pos) return { index: lo + 1, offset: end };
  return { index: lo, offset: lo === 0 ? 0 : list[lo - 1] };
}

type SetInternals = DecorationSet & {
  local: { inline: boolean }[];
  children: (number | DecorationSet)[];
};

/** Whether each set holds an inline decoration at its own level. */
const hasInline = new WeakMap<DecorationSet, boolean>();

/** DecorationSet.forChild: the child's own set found by binary search, and
 *  the walk over top-level decorations skipped when none is inline (node
 *  and widget decorations never pass to a child). */
export function fastForChild(
  set: DecorationSet,
  offset: number,
  node: ProseNode,
  original: (offset: number, node: ProseNode) => DecorationSet,
): DecorationSet {
  const inner = set as SetInternals;
  if (set === DecorationSet.empty || node.isLeaf || !inner.children)
    return original.call(set, offset, node);
  let inline = hasInline.get(set);
  if (inline === undefined) {
    inline = inner.local.some((deco) => deco.inline);
    hasInline.set(set, inline);
  }
  if (inline) return original.call(set, offset, node);
  const children = inner.children;
  let lo = 0;
  let hi = children.length / 3;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((children[mid * 3] as number) < offset) lo = mid + 1;
    else hi = mid;
  }
  const at = lo * 3;
  return at < children.length && children[at] === offset
    ? (children[at + 2] as DecorationSet)
    : DecorationSet.empty;
}

let installed = false;

/**
 * ProseMirror's `buildTree` (behind `DecorationSet.create`) picks each
 * block's decorations by scanning the WHOLE array for every child block:
 * `node.forEach(child => takeSpansForNode(spans, child, ...))` where
 * `takeSpansForNode` loops over every `spans[i]` not yet taken. With
 * thousands of blocks and tens of thousands of inline decorations that is
 * hundreds of millions of comparisons (measured: 108,000 decorations took
 * 4.2 s in Node).
 *
 * `fastDecorationSetCreate` buckets each level's spans once by walking the
 * document's children left to right with one cursor over `from`-sorted
 * spans, so each span is looked at a constant number of times per level.
 * It mirrors `buildTree` exactly (leaf children never take a bucket, and
 * spans touching a child boundary stay in `local`), so the resulting tree
 * and what `find` returns are the same. Small sets keep `create` directly.
 */
export function fastDecorationSetCreate(
  doc: ProseNode,
  decorations: Decoration[],
  original: (doc: ProseNode, decorations: Decoration[]) => DecorationSet,
): DecorationSet {
  if (doc.childCount < 32 || decorations.length < 256)
    return original(doc, decorations);
  const sorted = decorations
    .filter((d): d is Decoration => d != null)
    .slice()
    .sort((a, b) => a.from - b.from || a.to - b.to);
  return buildPartitioned(doc, sorted, 0);
}

/**
 * Exactly ProseMirror's `buildTree` partition, in O(spans + children) rather
 * than O(spans × children): `takeSpansForNode` gives child `i` a span iff
 * child `i` is not a leaf and `start_i < from` and `to < end_i`, which can
 * hold for at most one child (children's interiors are disjoint). Scanning
 * `spans` sorted by `from` with one cursor over children, the moment
 * `from < end_ci` we either put the span in `ci`'s bucket (if `ci` isn't a
 * leaf and the span is strictly inside) or in `local` — for every child
 * `j > ci` has `start_j >= end_ci > from`, so `from > start_j` can't hold.
 */
function buildPartitioned(
  node: ProseNode,
  spans: Decoration[],
  baseOffset: number,
): DecorationSet {
  const local: Decoration[] = [];
  const buckets: (Decoration[] | null)[] = new Array(node.childCount).fill(
    null,
  );
  const starts: number[] = [];
  const ends: number[] = [];
  const leaf: boolean[] = [];
  node.forEach((c, pos) => {
    starts.push(baseOffset + pos);
    ends.push(baseOffset + pos + c.nodeSize);
    leaf.push(c.isLeaf);
  });
  let ci = 0;
  for (const s of spans) {
    while (ci < ends.length && ends[ci] <= s.from) ci++;
    if (
      ci < ends.length &&
      !leaf[ci] &&
      s.from > starts[ci] &&
      s.to < ends[ci]
    ) {
      (buckets[ci] ??= []).push(s);
    } else {
      local.push(s);
    }
  }
  const children: (number | DecorationSet)[] = [];
  node.forEach((c, pos, i) => {
    const b = buckets[i];
    if (!b || b.length === 0) return;
    // Child's local base offset: child's content starts at start_i + 1.
    const sub = buildPartitioned(c, b, starts[i] + 1);
    if (sub !== DecorationSet.empty) children.push(pos, pos + c.nodeSize, sub);
  });
  const validLocal = local
    .map((s) =>
      baseOffset === 0
        ? s
        : makeDecorationFromType(
            (s as unknown as { type: unknown }).type,
            s.from - baseOffset,
            s.to - baseOffset,
          ),
    )
    .filter((s) =>
      (
        s as unknown as {
          type: { valid: (n: ProseNode, span: Decoration) => boolean };
        }
      ).type.valid(node, s),
    )
    .sort((a, b) => a.from - b.from || a.to - b.to);
  return validLocal.length || children.length
    ? makeSetInstance(validLocal, children)
    : DecorationSet.empty;
}

function makeDecorationFromType(
  type: unknown,
  from: number,
  to: number,
): Decoration {
  return new (
    Decoration as unknown as new (
      from: number,
      to: number,
      type: unknown,
    ) => Decoration
  )(from, to, type);
}

function makeSetInstance(
  local: Decoration[],
  children: (number | DecorationSet)[],
): DecorationSet {
  const ctor = Object.getPrototypeOf(DecorationSet.empty)
    .constructor as unknown as new (
    local: Decoration[],
    children: (number | DecorationSet)[],
  ) => DecorationSet;
  return new ctor(local.length ? local : [], children);
}

const originalCreate = (
  DecorationSet as unknown as {
    create: (doc: ProseNode, decorations: Decoration[]) => DecorationSet;
  }
).create;

export function installProseMirrorSpeedups() {
  if (installed) return;
  installed = true;
  (DecorationSet as unknown as { create: unknown }).create = (
    doc: ProseNode,
    decorations: Decoration[],
  ) =>
    fastDecorationSetCreate(
      doc,
      decorations,
      originalCreate as unknown as (
        d: ProseNode,
        decos: Decoration[],
      ) => DecorationSet,
    );
  const fragment = Fragment.prototype as unknown as {
    findIndex: (pos: number) => IndexFound;
  };
  const findIndex = fragment.findIndex;
  fragment.findIndex = function (this: Fragment, pos: number) {
    return fastFindIndex(this, pos, findIndex);
  };
  const decorations = DecorationSet.prototype as unknown as {
    forChild: (offset: number, node: ProseNode) => DecorationSet;
  };
  const forChild = decorations.forChild;
  decorations.forChild = function (
    this: DecorationSet,
    offset: number,
    node: ProseNode,
  ) {
    return fastForChild(this, offset, node, forChild);
  };
}
