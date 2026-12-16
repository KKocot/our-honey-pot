// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { renderPostBody } from "../../src/lib/renderer";
import { AbstractEmbedder } from "../../src/lib/renderer/embedder/AbstractEmbedder";
import { YoutubeEmbedder } from "../../src/lib/renderer/embedder/YoutubeEmbedder";

const TAG_RE =
  /<([a-z][^\s/>]*)((?:\s*[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/gi;
const ATTR_RE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g;

interface Tag {
  name: string;
  attrs: Record<string, string>;
}

function tags(html: string): Tag[] {
  const out: Tag[] = [];
  for (const m of html.matchAll(TAG_RE)) {
    const attrs: Record<string, string> = {};
    for (const a of (m[2] ?? "").matchAll(ATTR_RE)) {
      const eq = a[0].indexOf("=");
      const name = (eq === -1 ? a[0] : a[0].slice(0, eq)).trim().toLowerCase();
      attrs[name] =
        eq === -1
          ? ""
          : a[0]
              .slice(eq + 1)
              .trim()
              .replace(/^["']|["']$/g, "");
    }
    out.push({ name: (m[1] ?? "").toLowerCase(), attrs });
  }
  return out;
}

function iframes(html: string): Tag[] {
  return tags(html).filter((t) => t.name === "iframe");
}

function links(html: string): Tag[] {
  return tags(html).filter((t) => t.name === "a");
}

function video_wrappers(html: string): number {
  return tags(html).filter((t) =>
    (t.attrs.class ?? "").split(/\s+/).includes("videoWrapper"),
  ).length;
}

const YT_ID = "dQw4w9WgXcQ";
const YT_URL = `https://www.youtube.com/watch?v=${YT_ID}`;
const FIXED_BYTE = 0xab;
const FIXED_TOKEN = FIXED_BYTE.toString(16).repeat(16);
const MARKER_PREFIX = "~~~ embed";
const SIZE = { width: 640, height: 480 };
const UNIT_TOKEN = "0123456789abcdef".repeat(2);

let console_error: MockInstance<typeof console.error>;

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  console_error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("embed marker: honest content", () => {
  beforeEach(() => {
    const fill_fixed = (array: Uint8Array): Uint8Array =>
      array.fill(FIXED_BYTE);
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(
      fill_fixed as unknown as typeof globalThis.crypto.getRandomValues,
    );
  });

  it("embeds a standalone YouTube URL as one iframe without leaking the token", () => {
    const html = renderPostBody(`Watch this:\n\n${YT_URL}\n\nnice`);
    expect(console_error).not.toHaveBeenCalled();
    expect(iframes(html)).toHaveLength(1);
    expect(iframes(html)[0]?.attrs.src).toContain(YT_ID);
    expect(video_wrappers(html)).toBe(1);
    expect(html).not.toContain(FIXED_TOKEN);
    expect(html).not.toContain(MARKER_PREFIX);
  });

  it("draws randomness per render, never at import of the embedder modules", async () => {
    const random = vi.mocked(globalThis.crypto.getRandomValues);
    vi.resetModules();
    random.mockClear();
    await import("../../src/lib/renderer/embedder/AbstractEmbedder");
    await import("../../src/lib/renderer/embedder/AssetEmbedder");
    expect(random).not.toHaveBeenCalled();

    renderPostBody(YT_URL);
    const after_first = random.mock.calls.length;
    renderPostBody(YT_URL);
    expect(after_first).toBeGreaterThanOrEqual(1);
    expect(random.mock.calls.length).toBeGreaterThan(after_first);
  });

  it.each([
    [
      "URL inside a URL query",
      `see https://evil.tld/?u=https://youtu.be/${YT_ID} now`,
    ],
    ["URL in parentheses", `(${YT_URL})`],
    ["URL after #", `#${YT_URL}`],
    ["URL after @", `@${YT_URL}`],
    [
      "URL inside <details>",
      `<details><summary>s</summary>${YT_URL}</details>`,
    ],
    ["URL inside <center>", `<center>${YT_URL}</center>`],
  ])("never leaks the token or a raw marker for %s", (_case, body) => {
    const html = renderPostBody(body);
    expect(html).not.toContain(FIXED_TOKEN);
    expect(html).not.toContain(MARKER_PREFIX);
  });

  it("keeps rel and class on an external link wrapping a nested YouTube URL", () => {
    const html = renderPostBody(
      `see https://evil.tld/?u=https://youtu.be/${YT_ID} now`,
    );
    const evil = links(html).filter((a) =>
      (a.attrs.href ?? "").startsWith("https://evil.tld/"),
    );
    expect(evil.length).toBeGreaterThan(0);
    for (const a of evil) {
      expect(a.attrs.rel ?? "").toContain("noopener");
      expect(a.attrs.class ?? "").toContain("link-external");
    }
  });
});

describe("embed marker: crypto unavailable (fail-closed)", () => {
  const original_crypto = globalThis.crypto;

  it("imports the renderer and renders the link without embeds or exceptions", async () => {
    vi.stubGlobal("crypto", undefined);
    expect(globalThis.crypto).toBeUndefined();
    vi.resetModules();

    const fresh = await import("../../src/lib/renderer");
    let html = "";
    expect(() => {
      html = fresh.renderPostBody(`Watch this:\n\n${YT_URL}\n\nnice`);
    }).not.toThrow();

    expect(console_error).not.toHaveBeenCalled();
    expect(links(html).some((a) => (a.attrs.href ?? "").includes(YT_ID))).toBe(
      true,
    );
    expect(iframes(html)).toEqual([]);
    expect(video_wrappers(html)).toBe(0);
    expect(html).not.toContain(MARKER_PREFIX);
  });

  it("restores globalThis.crypto after the stub", () => {
    expect(globalThis.crypto).toBe(original_crypto);
    expect(typeof globalThis.crypto.getRandomValues).toBe("function");
  });
});

describe("embed marker: author-controlled content", () => {
  it.each([
    ["img alt", `<img src="https://images.hive.blog/x.png" alt="${YT_URL}">`],
    ["link title", `<a href="https://example.com/" title="${YT_URL}">x</a>`],
    ["link href", `<a href="${YT_URL}">x</a>`],
    ["img src", `<img src="${YT_URL}">`],
    ["markdown image alt", `![${YT_URL}](https://images.hive.blog/x.png)`],
    ["markdown link title", `[x](https://example.com/ "${YT_URL}")`],
  ])(
    "YouTube URL in %s produces no iframe and no videoWrapper",
    (_case, body) => {
      const html = renderPostBody(body);
      expect(iframes(html)).toEqual([]);
      expect(video_wrappers(html)).toBe(0);
      expect(html).not.toContain(MARKER_PREFIX);
    },
  );

  it.each([
    ["legacy marker", `~~~ embed:${YT_ID} youtube ~~~`],
    [
      "nonce-style marker, wrong token",
      `~~~ embed-${"0".repeat(32)}:${YT_ID} youtube ~~~`,
    ],
    [
      "marker in img alt",
      `<img src="https://images.hive.blog/x.png" alt="~~~ embed:${YT_ID} youtube ~~~">`,
    ],
    [
      "marker in link title",
      `<a href="https://example.com/" title="~~~ embed:${YT_ID} youtube ~~~">x</a>`,
    ],
    [
      "marker inside <details>",
      `<details><summary>s</summary>~~~ embed:${YT_ID} youtube ~~~</details>`,
    ],
    [
      "gist id carrying a marker",
      `<script src="https://gist.github.com/u/${YT_ID} youtube ~~~ x.js"></script>`,
    ],
  ])("literal %s produces no iframe", (_case, body) => {
    const html = renderPostBody(body);
    expect(iframes(html)).toEqual([]);
    expect(video_wrappers(html)).toBe(0);
  });
});

describe("AbstractEmbedder.insertAllEmbeds", () => {
  const embedders = [new YoutubeEmbedder()];
  const marker = (type = "youtube"): string =>
    `~~~ embed-${UNIT_TOKEN}:${YT_ID} ${type} ~~~`;
  const insert_with = (input: string, token: string | undefined): string =>
    AbstractEmbedder.insertAllEmbeds(embedders, input, SIZE, token);
  const insert = (input: string): string => insert_with(input, UNIT_TOKEN);

  it("expands a tokened marker in text", () => {
    const html = insert(`<p>${marker()}</p>`);
    expect(iframes(html)).toHaveLength(1);
    expect(html).not.toContain(UNIT_TOKEN);
  });

  it("expands a marker that follows a closed tag", () => {
    const html = insert(`<img alt="a > b"/> <p>${marker()}</p>`);
    expect(iframes(html)).toHaveLength(1);
  });

  it.each([
    ["double-quoted attribute", `<img alt="${marker()}">`],
    ["single-quoted attribute", `<img alt='${marker()}'>`],
    ["attribute with > before the marker", `<img alt="a > b ${marker()}">`],
    ["tag body", `<a ${marker()}>x</a>`],
  ])("does not expand a marker ending inside a tag (%s)", (_case, input) => {
    const html = insert(input);
    expect(iframes(html)).toEqual([]);
    expect(video_wrappers(html)).toBe(0);
    expect(html).not.toContain(UNIT_TOKEN);
    expect(html).not.toContain(MARKER_PREFIX);
  });

  it.each([
    ["unregistered type", "gist"],
    ["type outside [a-z0-9]+", "YOUTUBE"],
    ["type with a dash", "you-tube"],
  ])("does not expand an %s and strips the orphaned marker", (_case, type) => {
    const html = insert(`<p>${marker(type)}</p>`);
    expect(iframes(html)).toEqual([]);
    expect(html).not.toContain(UNIT_TOKEN);
    expect(html).not.toContain(MARKER_PREFIX);
  });

  it.each([
    ["missing token", undefined],
    ["token outside the expected format", "not-a-token"],
  ])("returns the input unchanged for a %s", (_case, token) => {
    const input = `<p>${marker()}</p>`;
    expect(insert_with(input, token)).toBe(input);
  });
});
