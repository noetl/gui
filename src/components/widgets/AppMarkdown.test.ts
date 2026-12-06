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

  it("does not let a quote in a link URL break out of the href attribute", () => {
    const html = renderMarkdownHtml('[x](https://a"onmouseover=alert(1))');
    for (const match of html.matchAll(/href="([^"]*)"/g)) {
      expect(match[1]).not.toContain('"');
    }
    expect(html).not.toMatch(/href="[^"]*"\s*onmouseover/i);
    expect(html).not.toMatch(/<a[^>]*\sonmouseover=/i);
  });

  it("does not render javascript: links as anchors", () => {
    const html = renderMarkdownHtml("[x](javascript:alert(1))");
    expect(html).not.toMatch(/<a[^>]*href="\s*javascript:/i);
  });

  it("returns an empty string for empty input", () => {
    expect(renderMarkdownHtml("")).toBe("");
  });
});
