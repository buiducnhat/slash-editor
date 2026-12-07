import { Extension, type JSONContent } from "@tiptap/core";
import { renderMarker } from "./markdown-syntax.ts";

/*
 * What a document holds beyond its blocks — comment anchors and block ids —
 * written as slash markers, which GitHub and other renderers hide.
 *
 * `Hello <!-- slash:comment {"threadId":"T"} -->world<!-- /slash:comment {"threadId":"T"} -->!`
 *
 * An open marker and the next close of the same thread enclose the text, so
 * overlapping threads need nothing more. A pair stays inside one textblock; a
 * thread spanning blocks has a pair in each. A marker is never written where
 * it would start a paragraph's line, where CommonMark reads raw HTML: it moves
 * right and records `back`, the number of UTF-16 units it moved past.
 */

const COMMENT_EDGE = "slashCommentEdge";
const BLOCK_ID = "slashBlockId";
// Cannot occur in rendered markdown, so it splits a rendering back into nodes.
const BOUNDARY = "\u0000";

interface Edge {
  threadId: string;
  open: boolean;
  pos: number;
}

/** @internal Reads comment markers as placeholders `applyCommentEdges` resolves. */
export const CommentMarker = Extension.create({
  name: COMMENT_EDGE,
  markdownTokenName: COMMENT_EDGE,
  markdownTokenizer: {
    name: COMMENT_EDGE,
    level: "inline",
    start: (src) => src.search(/<!-- \/?slash:comment /),
    tokenize(src) {
      const match = /^<!-- (\/?)slash:comment (\{.*?\}) -->/.exec(src);

      if (!match) {
        return undefined;
      }

      try {
        const { threadId, back = 0 } = JSON.parse(match[2]!);

        // A payload that cannot be used is left for the catch-all to swallow.
        if (typeof threadId !== "string" || !threadId || !Number.isInteger(back) || back < 0) {
          return undefined;
        }

        return { type: COMMENT_EDGE, raw: match[0], threadId, back, open: !match[1] };
      } catch {
        return undefined;
      }
    },
  },
  parseMarkdown: (token) => ({
    type: COMMENT_EDGE,
    attrs: { threadId: token.threadId, back: token.back, open: token.open },
  }),
});

/** @internal Reads a block id line as a placeholder `applyBlockIds` resolves. */
export const BlockIdMarker = Extension.create({
  name: BLOCK_ID,
  markdownTokenName: BLOCK_ID,
  markdownTokenizer: {
    name: BLOCK_ID,
    level: "block",
    start: (src) => src.search(/(?<=\n) {0,3}<!-- slash:block /),
    tokenize(src) {
      const match = /^ {0,3}<!-- slash:block (\{.*?\}) -->[ \t]*(?:\n|$)/.exec(src);

      if (!match) {
        return undefined;
      }

      try {
        const { id } = JSON.parse(match[1]!);

        return typeof id === "string" && id ? { type: BLOCK_ID, raw: match[0], id } : undefined;
      } catch {
        return undefined;
      }
    },
  },
  parseMarkdown: (token) => ({ type: BLOCK_ID, attrs: { id: token.id } }),
});

/** @internal A top-level block's rendering, led by its id when it has one. */
export function renderBlockId(node: JSONContent, rendered: string): string {
  const id = node.attrs?.id;

  // An empty paragraph is spelled as blank space, which a marker would change.
  if (typeof id !== "string" || !rendered.replaceAll("&nbsp;", "").trim()) {
    return rendered;
  }

  return `${renderMarker("block", { id })}\n${rendered}`;
}

/** @internal Gives each id placeholder's following block its id. */
export function applyBlockIds(node: JSONContent): JSONContent {
  if (!node.content) {
    return node;
  }

  const content: JSONContent[] = [];
  let id: string | undefined;

  for (const child of node.content) {
    if (child.type === BLOCK_ID) {
      id = child.attrs?.id;
      continue;
    }

    const next = applyBlockIds(child);
    content.push(id ? { ...next, attrs: { ...next.attrs, id } } : next);
    id = undefined;
  }

  return { ...node, content };
}

const threadIds = (node: JSONContent): string[] => [
  ...new Set<string>(
    (node.marks ?? [])
      .filter((mark) => mark.type === "comment" && mark.attrs?.threadId)
      .map((mark) => mark.attrs!.threadId),
  ),
];

/** @internal */
export function hasCommentMarks(nodes: JSONContent[]): boolean {
  return nodes.some((node) => node.type === "text" && threadIds(node).length > 0);
}

const withoutCommentMarks = (node: JSONContent): JSONContent => ({
  ...node,
  ...(node.marks && { marks: node.marks.filter((mark) => mark.type !== "comment") }),
  ...(node.content && { content: node.content.map(withoutCommentMarks) }),
});

// A pipe the table renderer wrote as a column edge, not an escaped one.
const CELL_EDGE = /(?<!\\)\|/;

/**
 * @internal Renders a table whose columns are padded as if it held no markers:
 * they are invisible, and would otherwise widen every row of their column.
 */
export function renderCommentedTable(
  table: JSONContent,
  render: (table: JSONContent) => string,
): string {
  const marked = render(table);

  if (!marked.includes("slash:comment")) {
    return marked;
  }

  const lines = marked.split("\n");

  return render(withoutCommentMarks(table))
    .split("\n")
    .map((plain, row) => {
      if (!lines[row]?.includes("slash:comment")) {
        return plain;
      }

      const cells = lines[row].split(CELL_EDGE);

      return plain
        .split(CELL_EDGE)
        .map((cell, i) => cells[i]!.trimEnd() + cell.slice(cell.trimEnd().length))
        .join("|");
    })
    .join("\n");
}

/**
 * @internal Renders inline content without its comment marks, then inserts the
 * markers between the rendered nodes, outside any emphasis or link delimiters.
 */
export function renderCommented(
  nodes: JSONContent[],
  parent: JSONContent | undefined,
  render: (stripped: JSONContent[], boundary: string) => string,
): string {
  const stripped = nodes.map(withoutCommentMarks);
  const pieces = render(stripped, BOUNDARY).split(BOUNDARY);
  const count = nodes.length;
  const offsets = [0];

  for (const node of nodes) {
    offsets.push(offsets.at(-1)! + (node.type === "text" ? (node.text?.length ?? 0) : 0));
  }

  const isCode = (node: JSONContent) =>
    node.type === "text" && Boolean(node.marks?.some((mark) => mark.type === "code"));
  const safe = (k: number) => {
    if (k === 0) {
      return parent?.type !== "paragraph";
    }

    return (
      !pieces[k - 1]!.endsWith("\n") && !(k < count && isCode(nodes[k - 1]!) && isCode(nodes[k]!))
    );
  };
  const slots = Array.from({ length: count + 1 }, () => "");
  const place = (edge: Edge, from: number) => {
    let k = from;

    while (k < count && !safe(k)) {
      k += 1;
    }

    const back = offsets[k]! - edge.pos;
    const marker = renderMarker("comment", { threadId: edge.threadId, back: back || undefined });

    slots[k] += edge.open ? marker : marker.replace("<!-- ", "<!-- /");
  };

  let active: string[] = [];
  // The slot right after the last text node.
  let after = 0;

  nodes.forEach((node, k) => {
    if (node.type !== "text") {
      return;
    }

    const ids = threadIds(node);
    const pos = offsets[k]!;

    for (const threadId of active.toReversed()) {
      if (!ids.includes(threadId)) {
        place({ threadId, open: false, pos }, after);
      }
    }

    active = active.filter((id) => ids.includes(id));

    for (const threadId of ids) {
      if (!active.includes(threadId)) {
        place({ threadId, open: true, pos }, after);
        active.push(threadId);
      }
    }

    after = k + 1;
  });

  for (const threadId of active.toReversed()) {
    place({ threadId, open: false, pos: offsets[count]! }, after);
  }

  // A literal "!" right before a link would reparse as an image. The renderer
  // escapes it itself only when it joins the pieces with nothing.
  const escaped = pieces.map((piece, i) =>
    pieces[i + 1]?.startsWith("[") && !slots[i + 1]
      ? piece.replace(/(\\*)!$/, (found, slashes) => (slashes.length % 2 ? found : `${slashes}\\!`))
      : piece,
  );

  return slots.map((markers, k) => markers + (escaped[k] ?? "")).join("");
}

/** @internal Turns the marker placeholders of each textblock into comment marks. */
export function applyCommentEdges(node: JSONContent): JSONContent {
  if (!node.content) {
    return node;
  }

  if (!node.content.some((child) => child.type === COMMENT_EDGE)) {
    return { ...node, content: node.content.map(applyCommentEdges) };
  }

  const inline: JSONContent[] = [];
  const spans: { threadId: string; from: number; to: number }[] = [];
  const pending = new Map<string, number>();
  let offset = 0;

  for (const child of node.content) {
    if (child.type !== COMMENT_EDGE) {
      inline.push(child);
      offset += child.type === "text" ? child.text!.length : 0;
      continue;
    }

    const { threadId, back, open } = child.attrs!;
    const pos = Math.max(0, offset - back);
    const from = pending.get(threadId);

    if (open) {
      if (from === undefined) {
        pending.set(threadId, pos);
      }
    } else if (from !== undefined) {
      pending.delete(threadId);

      if (pos > from) {
        spans.push({ threadId, from, to: pos });
      }
    }
  }

  spans.sort((a, b) => a.from - b.from || (a.threadId < b.threadId ? -1 : 1));

  const content: JSONContent[] = [];
  const push = (next: JSONContent) => {
    const last = content.at(-1);

    // The markers split text the renderer would otherwise have read as one run.
    if (
      last?.type === "text" &&
      next.type === "text" &&
      JSON.stringify(last.marks ?? []) === JSON.stringify(next.marks ?? [])
    ) {
      content[content.length - 1] = { ...last, text: last.text! + next.text! };
    } else {
      content.push(next);
    }
  };

  offset = 0;

  for (const child of inline) {
    if (child.type !== "text") {
      push(child);
      continue;
    }

    const start = offset;
    const end = start + child.text!.length;
    offset = end;

    // The code mark excludes every other mark.
    if (child.marks?.some((mark) => mark.type === "code")) {
      push(child);
      continue;
    }

    const inside = spans
      .flatMap(({ from, to }) => [from, to])
      .filter((at) => at > start && at < end);
    const cuts = [...new Set([start, ...inside, end])].sort((a, b) => a - b);

    for (let i = 0; i + 1 < cuts.length; i += 1) {
      const [a, b] = [cuts[i]!, cuts[i + 1]!];
      const ids = new Set(spans.filter((s) => s.from <= a && b <= s.to).map((s) => s.threadId));
      const marks = [
        ...(child.marks ?? []),
        ...[...ids].map((threadId) => ({ type: "comment", attrs: { threadId } })),
      ];

      push({
        type: "text",
        text: child.text!.slice(a - start, b - start),
        ...(marks.length ? { marks } : {}),
      });
    }
  }

  return { ...node, content };
}
