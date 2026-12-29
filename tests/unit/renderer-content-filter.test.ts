// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render_comment_body } from "../../src/lib/comment_renderer";
import { renderPostBody } from "../../src/lib/renderer";
import { Localization } from "../../src/lib/renderer/Localization";
import { stripUrlCredentials } from "../../src/lib/renderer/security/UrlCredentials";
import { parse_fragment } from "./helpers/html-assert";

const PROXY = "https://images.hive.blog/";
const PAGE_URL = "https://blog.example/some/page";
const YT_ID = "dQw4w9WgXcQ";
const YT_POLICY = "strict-origin-when-cross-origin";
const PHISHING_URL = "https://steemil.com/login";

function attr_values(html: string, tag: string, attr: string): string[] {
  return Array.from(parse_fragment(html).querySelectorAll(tag)).map(
    (el) => el.getAttribute(attr) ?? "",
  );
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("iframe referrer policy", () => {
  it.each([
    ["bare URL", `https://www.youtube.com/watch?v=${YT_ID}`],
    ["short URL", `https://youtu.be/${YT_ID}`],
    [
      "author iframe",
      `<iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe>`,
    ],
    [
      "author iframe with its own policy",
      `<iframe src="https://www.youtube.com/embed/${YT_ID}" referrerpolicy="unsafe-url"></iframe>`,
    ],
  ])("lets YouTube see the origin: %s", (_case, body) => {
    expect(
      attr_values(renderPostBody(body), "iframe", "referrerpolicy"),
    ).toEqual([YT_POLICY]);
  });

  it.each([
    ["vimeo URL", "https://vimeo.com/123456"],
    [
      "vimeo iframe",
      '<iframe src="https://player.vimeo.com/video/123456" referrerpolicy="unsafe-url"></iframe>',
    ],
    [
      "twitch iframe",
      '<iframe src="https://player.twitch.tv/?channel=somechan"></iframe>',
    ],
    [
      "spotify iframe",
      '<iframe src="https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC"></iframe>',
    ],
    [
      "3speak iframe",
      '<iframe src="https://3speak.tv/embed?v=alice/abc-123"></iframe>',
    ],
    [
      "twitter iframe",
      '<iframe src="https://x.com/alice/status/1234567890"></iframe>',
    ],
  ])("sends no referrer to other providers: %s", (_case, body) => {
    expect(
      attr_values(renderPostBody(body), "iframe", "referrerpolicy"),
    ).toEqual(["no-referrer"]);
  });

  it("keeps comments free of iframes", () => {
    const html = render_comment_body(
      `https://www.youtube.com/watch?v=${YT_ID}`,
    );
    expect(attr_values(html, "iframe", "src")).toEqual([]);
  });

  it("leaves an author iframe between its neighbours", () => {
    const html = renderPostBody(
      `before <iframe src="https://www.youtube.com/embed/${YT_ID}"></iframe> after`,
    );
    expect(html).toMatch(/before <iframe[^>]*><\/iframe> after/);
  });
});

describe("phishing links written as HTML or markdown", () => {
  const LISTED_DOMAINS: [string, string][] = [
    ["markdown", `[click](${PHISHING_URL})`],
    ["html", `<a href="${PHISHING_URL}">click</a>`],
    ["upper-case tag and attribute", `<A HREF="${PHISHING_URL}">click</A>`],
    ["upper-case host", '<a href="https://STEEMIL.com/login">click</a>'],
    [
      "duplicate attribute",
      `<a HREF="${PHISHING_URL}" href="https://example.com">click</a>`,
    ],
    [
      "tab inside the host",
      '<a href="https://steem&#9;il.com/login">click</a>',
    ],
    [
      "encoded dot in the host",
      '<a href="https://steemil%2Ecom/login">click</a>',
    ],
    ["protocol-relative", '<a href="//steem&#10;il.com/login">click</a>'],
  ];

  it.each([
    ...LISTED_DOMAINS,
    [
      "blog domain as the link text",
      '<a href="https://evil.example/">beeyard.bard-dev.com</a>',
    ],
    [
      "blog post address as the link text",
      "[beeyard.bard-dev.com/@a/p](https://evil.com/@a/p)",
    ],
    [
      "hive frontend in the path only",
      "[beeyard.bard-dev.com/@a/p](https://evil.com/peakd.com/@a/p)",
    ],
    [
      "hive frontend as a host prefix",
      "[beeyard.bard-dev.com/@a/p](https://peakd.com.evil.com/@a/p)",
    ],
    [
      "hive frontend as credentials",
      "[beeyard.bard-dev.com/@a/p](https://peakd.com@evil.com/@a/p)",
    ],
  ])("replaces a post link with a warning: %s", (_case, body) => {
    const html = renderPostBody(body);
    expect(attr_values(html, "a", "href")).toEqual([]);
    expect(attr_values(html, "div.phishy", "title")).toEqual([
      Localization.DEFAULT.phishingWarning,
    ]);
  });

  it.each(LISTED_DOMAINS)("comment link leads nowhere: %s", (_case, body) => {
    const html = render_comment_body(body);
    expect(attr_values(html, "a[href]", "href")).toEqual([]);
    expect(parse_fragment(html).textContent).toContain("click");
  });

  it.each([
    [
      "external",
      "[x](https://example.com/page?a=1)",
      "https://example.com/page?a=1",
    ],
    ["site path", "[x](/@alice/post)", "/@alice/post"],
    [
      "site path named like the blog domain",
      "[beeyard.bard-dev.com](/@alice)",
      "/@alice",
    ],
    ["relative path", "[x](page/other)", "page/other"],
    ["relative path starting with @", "[x](@alice/post)", "@alice/post"],
    ["query", "[x](?page=2)", "?page=2"],
    ["hash", "[x](#section)", "#section"],
    ["hive scheme", "[x](hive://sign/op/abc)", "hive://sign/op/abc"],
    ["hive frontend", "[x](https://peakd.com/@alice/post)", "/@alice/post"],
    [
      "hive frontend community",
      "[x](https://peakd.com/c/hive-123456)",
      "/hive-123456",
    ],
    [
      "hive frontend named like the blog",
      "[beeyard.bard-dev.com/@alice/p](https://peakd.com/@alice/p)",
      "/@alice/p",
    ],
    ["mention", "hi @alice", "https://beeyard.bard-dev.com/@alice"],
    ["hashtag", "about #hive", "https://beeyard.bard-dev.com/trending/hive"],
    [
      "community",
      "join hive-123456",
      "https://beeyard.bard-dev.com/hive-123456",
    ],
  ])("keeps a regular link: %s", (_case, body, href) => {
    const html = renderPostBody(body);
    expect(attr_values(html, "a", "href")).toEqual([href]);
    expect(html).not.toContain("phishy");
  });

  it.each([
    ["plain", "[mail](mailto:foo@example.com)"],
    [
      "address in the blog domain",
      "[foo@bard-dev.com](mailto:foo@bard-dev.com)",
    ],
    ["slash in the subject", "[mail](mailto:foo@example.com?subject=a/b)"],
  ])("neither rewrites nor flags a mailto: link: %s", (_case, body) => {
    const html = renderPostBody(body);
    expect(attr_values(html, "a", "href")).toEqual([""]);
    expect(html).not.toMatch(/https:|phishy/);
  });
});

describe("images never bypass the proxy", () => {
  it.each([
    [
      "duplicate, upper case first",
      '<img SRC="https://evil.example/a.png" src="https://ok.example/b.png">',
    ],
    [
      "duplicate, lower case first",
      '<img src="https://ok.example/b.png" SRC="https://evil.example/a.png">',
    ],
    [
      "duplicate, mixed case",
      '<img sRc="https://evil.example/a.png" SrC="https://ok.example/b.png">',
    ],
    ["upper-case tag", '<IMG SRC="https://evil.example/a.png">'],
    ["upper-case tag over http", '<IMG SRC="http://evil.example/a.png">'],
    [
      "srcset",
      '<img src="https://ok.example/b.png" srcset="https://evil.example/a.png 2x" SRCSET="https://evil.example/a.png">',
    ],
    [
      "proxy host as a prefix",
      '<img src="https://images.hive.blog.evil.example/a.png">',
    ],
    [
      "proxy host as credentials",
      '<img src="https://images.hive.blog@evil.example/a.png">',
    ],
    ['"hive.blog" in the path', '<img src="https://evil.example/x.hive.blog">'],
    ["other hive.blog host", '<img src="https://hive.blog/x.png">'],
    ["localhost", '<img src="http://localhost/a.png">'],
    ["markdown", "![x](https://evil.example/a.png)"],
    ["bare URL", "https://evil.example/a.png"],
    [
      "proxy URL without slashes",
      '<img src="https:images.hive.blog/../../admin">',
    ],
    ["proxy URL with one slash", '<img src="https:/images.hive.blog/a.png">'],
  ])("%s", (_case, body) => {
    for (const html of [renderPostBody(body), render_comment_body(body)]) {
      const sources = attr_values(html, "img", "src");
      expect(sources).toHaveLength(1);
      // Resolved like a browser does: without "//" the URL would lead to this blog
      expect(new URL(sources[0], PAGE_URL).href.startsWith(PROXY)).toBe(true);
      expect(html).not.toMatch(/srcset/i);
    }
  });

  it.each([
    ["lower-case tag", '<img src="//evil.example/a.png">'],
    ["upper-case tag", '<IMG SRC="//evil.example/a.png">'],
  ])("protocol-relative: %s", (_case, body) => {
    expect(attr_values(renderPostBody(body), "img", "src")).toEqual([
      `${PROXY}768x0/https://evil.example/a.png`,
    ]);
    // DOMPurify in comments accepts absolute URLs only
    expect(attr_values(render_comment_body(body), "img", "src")).toEqual([""]);
  });

  it.each([
    ["https://e.example/a.png", `${PROXY}768x0/https://e.example/a.png`],
    ["//e.example/a.png", `${PROXY}768x0/https://e.example/a.png`],
    ["ipfs://QmX/a.png", `${PROXY}768x0/https://ipfs.io/ipfs/QmX/a.png`],
    [`${PROXY}DQm/a.png`, `${PROXY}DQm/a.png`],
    ["http://images.hive.blog/DQm/a.png", `${PROXY}DQm/a.png`],
    [
      `${PROXY}0x0/https://e.example/a%20b%2Fc.png?x=1&y=%26`,
      `${PROXY}0x0/https://e.example/a%20b%2Fc.png?x=1&y=%26`,
    ],
  ])("proxies %s exactly once", (src, expected) => {
    expect(
      attr_values(renderPostBody(`<img src="${src}">`), "img", "src"),
    ).toEqual([expected]);
  });

  it.each([
    ["https://images.hive.blog/DQm/a.png", `${PROXY}DQm/a.png`],
    ["https:images.hive.blog/../../admin", `${PROXY}admin`],
    ["https:/images.hive.blog/a.png", `${PROXY}a.png`],
  ])("normalizes the proxy URL %s in a comment", (src, expected) => {
    expect(
      attr_values(render_comment_body(`<img src="${src}">`), "img", "src"),
    ).toEqual([expected]);
  });
});

describe("credentials in link hosts", () => {
  const ABSOLUTE: [string, string, string][] = [
    ["markdown", "[bank](https://bank.com@evil.com)", "https://evil.com/"],
    [
      "html with a password",
      '<a href="https://user:pass@host.example/x">x</a>',
      "https://host.example/x",
    ],
    [
      "upper-case scheme and attribute",
      '<A HREF="HTTPS://bank.com@evil.com/x">x</A>',
      "https://evil.com/x",
    ],
    [
      "HTML entity",
      '<a href="https://bank.com&#64;evil.com/x">x</a>',
      "https://evil.com/x",
    ],
    [
      "backslashes",
      '<a href="https:\\\\bank.com@evil.com/x">x</a>',
      "https://evil.com/x",
    ],
    [
      "encoded @ inside the user name",
      '<a href="https://a%40bank.com@evil.com/x">x</a>',
      "https://evil.com/x",
    ],
    [
      "empty user name",
      '<a href="https://@evil.com/x">x</a>',
      "https://evil.com/x",
    ],
    [
      "duplicate attribute",
      '<a HREF="https://bank.com@evil.com/x" href="https://ok.example">x</a>',
      "https://evil.com/x",
    ],
    [
      "host equal to the internal placeholder",
      "[bank](https://bank.com@relative.invalid/x)",
      "https://relative.invalid/x",
    ],
    [
      "image proxy host as the user name",
      "[x](https://images.hive.blog@evil.com/x)",
      "https://evil.com/x",
    ],
  ];

  it.each(ABSOLUTE)("drops them: %s", (_case, body, href) => {
    for (const html of [renderPostBody(body), render_comment_body(body)]) {
      expect(attr_values(html, "a", "href")).toEqual([href]);
      expect(attr_values(html, "a", "class")).toEqual(["link-external"]);
      expect(attr_values(html, "a", "target")).toEqual(["_blank"]);
    }
  });

  it("drops them: protocol-relative", () => {
    const body = '<a href="//bank.com@evil.com/x">x</a>';
    expect(attr_values(renderPostBody(body), "a", "href")).toEqual([
      "https://evil.com/x",
    ]);
    // DOMPurify in comments accepts absolute URLs only
    expect(attr_values(render_comment_body(body), "a[href]", "href")).toEqual(
      [],
    );
  });

  it.each([
    "https://bank.com%40evil.com/x",
    "https://bank.com%2540evil.com/x",
    "https://bank.com\uFF20evil.com/x",
  ])("leaves no target in %s, which no browser can open", (href) => {
    const body = `<a href="${href}">x</a>`;
    expect(attr_values(renderPostBody(body), "a", "href")).toEqual([""]);
    expect(attr_values(render_comment_body(body), "a[href]", "href")).toEqual(
      [],
    );
  });

  it.each([
    "mailto:foo@example.com",
    "https://example.com/@alice/post",
    "https://example.com/?q=a@b",
    "https://example.com/#a@b",
    "https://example.com",
    "/@alice",
    "@alice/post",
    "#a@b",
    "hive://sign/op/abc",
    "",
  ])("returns %j unchanged", (href) => {
    expect(stripUrlCredentials(href)).toBe(href);
  });

  it("strips credentials hidden behind control characters", () => {
    expect(stripUrlCredentials("ht\ttps:/\n/bank.com@evil.com/")).toBe(
      "https://evil.com/",
    );
  });
});
