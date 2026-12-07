---
"@slash-editor/core": minor
---

Markdown keeps what it used to lose.

- Comment anchors are now written as `<!-- slash:comment {"threadId":…} -->` marker pairs and read back as `comment` marks. Before, `serializeMarkdown` dropped them; strip the markers if you relied on that.
- `serializeMarkdown(doc, extensions, { blockIds: true })` writes each top-level block's id, and `parseMarkdown` reads it back.
- Fixed: the space before a mention or page link that followed formatted text was dropped.
- Fixed: a single character before a mention, page link or other marker on the same line (`x @Ann`) parsed as `x\n \n`.
