import { llms, loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";

/**
 * Macro API: `defineDocs()` is rewritten by the `fumadocs-mdx` bundler
 * plugin (see `next.config.mjs`) into the compiled collection, and carries a
 * real `PageData` shape (`body`, `toc`, `full`, …) at the type level, so
 * `tsc --noEmit` needs no generated `.source/` output. `async: false` keeps
 * pages eagerly compiled so `page.data.body` stays directly usable.
 */
const docs = defineDocs({
  dir: "content/docs",
  docs: {
    async: false,
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
});

export const source = loader({
  baseUrl: "/docs",
  source: docs.toFumadocsSource(),
});

/**
 * Renders docs pages as Markdown for LLMs/AI agents — `/llms.txt` (page
 * index), `/llms-full.txt` (every page concatenated), and per-page
 * `/docs/*.md`. `getText('processed')` reads the postprocessed Markdown
 * `includeProcessedMarkdown` exports per page, not
 * the raw MDX source, so JSX/component syntax in prose doesn't leak
 * through verbatim.
 */
export const docsLlms = llms(source, {
  renderPage: async (page) =>
    `# ${page.data.title} (${page.url})\n\n${await page.data.getText("processed")}`,
});
