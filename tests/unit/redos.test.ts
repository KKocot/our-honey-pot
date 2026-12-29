// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { renderPostBody } from "../../src/lib/renderer";
import { render_comment_body } from "../../src/lib/comment_renderer";
import { SecurityChecker } from "../../src/lib/renderer/security/SecurityChecker";
import { TOO_DEEP_HTML } from "../../src/lib/renderer/security/TagDepth";
import { elapsed_ms } from "./helpers/html-assert";

// Linear passes take ~10-50 ms but spike past 250 ms under full-suite load; the
// pre-fix quadratic/cubic paths took 5-8 s, so 1500 ms (best of 3) still separates them.
const LIMIT_MS = 1_500;
const RUNS = 3;

function best_ms(fn: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < RUNS; i++) best = Math.min(best, elapsed_ms(fn));
  return best;
}

// Payloads from the S12/S13 audit repro (quadratic/cubic before the fix: 5-8 s).
const PAYLOADS: Array<[string, string]> = [
  ["single tag + 60k spaces (S13)", "<a" + " ".repeat(60_000)],
  ["4000 open tags (S13)", "<a ".repeat(4_000)],
  ["2000 details/pre (S12)", "<details></pre>".repeat(2_000)],
  ["4000 p/details (S12)", "<p><details>".repeat(4_000)],
  ["4000 p/center (S12)", "<p><center>".repeat(4_000)],
];

// The blog domain as link text makes every link phishy; "ł" doubles the size of each text copy.
const LINK = "<a href=b>";
const BAIT = "bard-dev.com ";
const long_text = (length: number): string =>
  BAIT + "x".repeat(length) + "<b>ł</b>";

describe("renderPostBody: cost of link checks in posts by any account", () => {
  const MAX_LOG_CHARS = 10_000;
  let logged_chars = 0;

  const count_log = (...args: unknown[]): void => {
    logged_chars += JSON.stringify(args).length;
  };

  beforeEach(() => {
    logged_chars = 0;
    vi.spyOn(console, "warn").mockImplementation(count_log);
    vi.spyOn(console, "error").mockImplementation(count_log);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ["never closed", LINK.repeat(2_000) + long_text(40_000)],
    ["closed once", LINK.repeat(2_000) + long_text(40_000) + "</a>"],
    [
      "nested for xmldom only, a browser closes them",
      "<a href=b><p></a>".repeat(2_000) + "x".repeat(28_000) + "</p></a>",
    ],
  ])("rejects 2000 nested links: %s", (_case, body) => {
    expect(best_ms(() => renderPostBody(body))).toBeLessThan(LIMIT_MS);
    expect(renderPostBody(body)).toBe(TOO_DEEP_HTML);
    expect(logged_chars).toBe(0);
  });

  it.each([
    [
      "just below the nesting limit",
      LINK.repeat(99) + long_text(60_000) + "</a>".repeat(99),
    ],
    [
      "nested for xmldom only",
      "<a href=b><p></a>".repeat(2_000) + long_text(28_000) + "</p></a>",
    ],
  ])("keeps the log short for phishy links %s", (_case, body) => {
    expect(best_ms(() => renderPostBody(body))).toBeLessThan(LIMIT_MS);
    expect(logged_chars).toBeLessThan(MAX_LOG_CHARS);
    expect(renderPostBody(body)).toContain('class="phishy"');
  });

  it("renders harmless links just below the nesting limit", () => {
    const body = LINK.repeat(99) + "x".repeat(60_000) + "</a>".repeat(99);
    expect(best_ms(() => renderPostBody(body))).toBeLessThan(LIMIT_MS);
    expect(renderPostBody(body)).toContain("x".repeat(60_000));
    expect(logged_chars).toBe(0);
  });

  it.each([
    ["links", '<a href="//steemil.com">c</a> '.repeat(2_000), 2_000],
    ["bare URLs", "https://steemil.com/ ".repeat(2_500), 2_500],
  ])("logs only the first of thousands of flat %s", (_case, body, count) => {
    expect(best_ms(() => renderPostBody(body))).toBeLessThan(LIMIT_MS);
    expect(logged_chars).toBeGreaterThan(0);
    expect(logged_chars).toBeLessThan(MAX_LOG_CHARS);
    expect(renderPostBody(body).split('class="phishy"')).toHaveLength(
      count + 1,
    );
  });

  it("logs again in the next document after the cap was reached", () => {
    renderPostBody("https://steemil.com/ ".repeat(50));
    logged_chars = 0;
    renderPostBody("https://steemil.com/");
    expect(logged_chars).toBeGreaterThan(0);
  });
});

describe("ReDoS regression (best of 3 < 1500 ms)", () => {
  beforeAll(() => {
    renderPostBody("warm up **renderer**");
    render_comment_body("warm up **renderer**");
  });

  it.each(PAYLOADS)("SecurityChecker: %s", (_name, payload) => {
    const ms = best_ms(() => {
      try {
        SecurityChecker.checkSecurity(payload, { allowScriptTag: false });
      } catch {
        // rejecting is fine, only the time matters
      }
    });
    expect(ms).toBeLessThan(LIMIT_MS);
  });

  it.each(PAYLOADS)("renderPostBody: %s", (_name, payload) => {
    expect(best_ms(() => renderPostBody(payload))).toBeLessThan(LIMIT_MS);
  });

  it.each(PAYLOADS)("render_comment_body: %s", (_name, payload) => {
    expect(best_ms(() => render_comment_body(payload))).toBeLessThan(LIMIT_MS);
  });

  it("render_comment_body hides deeply nested markup", () => {
    expect(render_comment_body("<details>".repeat(500))).toContain(
      "content hidden",
    );
  });

  it("render_comment_body keeps moderately nested markup", () => {
    const html = render_comment_body(
      "<div>".repeat(20) + "kept" + "</div>".repeat(20),
    );
    expect(html).toContain("kept");
    expect(html).not.toContain("content hidden");
  });

  it("renderPostBody keeps moderately nested markup", () => {
    const html = renderPostBody(
      "<div>".repeat(20) + "kept" + "</div>".repeat(20),
    );
    expect(html).toContain("kept");
    expect(html).not.toContain("content hidden");
  });

  it("SecurityChecker still detects handlers after the linear rewrite", () => {
    expect(() =>
      SecurityChecker.checkSecurity('<img src=x onerror="alert(1)">', {
        allowScriptTag: false,
      }),
    ).toThrow();
    expect(() =>
      SecurityChecker.checkSecurity("<svg/onload=alert(1)>", {
        allowScriptTag: false,
      }),
    ).toThrow();
    expect(() =>
      SecurityChecker.checkSecurity("<p>online = fine</p>", {
        allowScriptTag: false,
      }),
    ).not.toThrow();
  });
});
