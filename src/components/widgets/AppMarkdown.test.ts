import { describe, expect, it } from "vitest";
import { renderMarkdownHtml } from "./AppMarkdown";

describe("renderMarkdownHtml", () => {
  it("renders headings, paragraphs, lists and inline formatting", () => {
    const html = renderMarkdownHtml("# Title\n\nSome **bold** and `code`.\n\n- one\n- two");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<p>Some <strong>bold</strong> and <code>code</code>.</p>");
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
  });

  it("escapes raw HTML in the source", () => {
    const html = renderMarkdownHtml('<script>alert("x")</script>');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("returns an empty string for empty input", () => {
    expect(renderMarkdownHtml("")).toBe("");
  });
});
