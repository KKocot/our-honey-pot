// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { ISLAND_STYLES } from "@astrojs/runtime/_internal/server/astro-island-styles.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../../src/middleware";

vi.mock("astro:middleware", () => ({
  defineMiddleware: (handler: unknown) => handler,
}));

type MiddlewareContext = Parameters<typeof onRequest>[0];
type MiddlewareNext = Parameters<typeof onRequest>[1];

interface Rendered {
  csp: string;
  html: string;
  nonce: string;
}

async function render(page_html: string): Promise<Rendered> {
  const context = { locals: {} } as unknown as MiddlewareContext;
  const next: MiddlewareNext = async () =>
    new Response(page_html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });

  const response = await onRequest(context, next);
  if (!(response instanceof Response))
    throw new Error("middleware returned no Response");

  return {
    csp: response.headers.get("content-security-policy") ?? "",
    html: await response.text(),
    nonce: context.locals.nonce,
  };
}

function directive(csp: string, name: string): string[] | undefined {
  const parts = csp
    .split(";")
    .map((entry) => entry.trim().split(/\s+/))
    .find(([directive_name]) => directive_name === name);
  return parts?.slice(1);
}

const PAGE = [
  "<!doctype html><html><head>",
  "<style>.card{color:red}</style>",
  "</head><body>",
  `<style>${ISLAND_STYLES}</style>`,
  "<article><style>body{display:none}</style></article>",
  "</body></html>",
].join("");

describe("middleware CSP: styles (production)", () => {
  beforeEach(() => {
    vi.stubEnv("DEV", false);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows <style> only with the nonce of the same request", async () => {
    const { csp, nonce } = await render(PAGE);
    const style_src = directive(csp, "style-src");

    expect(nonce).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(style_src).toEqual(["'self'", `'nonce-${nonce}'`]);
    expect(style_src).not.toContain("'unsafe-inline'");
  });

  it("keeps style= attributes working through style-src-attr", async () => {
    const { csp } = await render(PAGE);

    expect(directive(csp, "style-src-attr")).toEqual(["'unsafe-inline'"]);
  });

  it("issues a fresh nonce per request", async () => {
    const first = await render(PAGE);
    const second = await render(PAGE);

    expect(first.nonce).not.toBe(second.nonce);
    expect(directive(second.csp, "style-src")).toContain(
      `'nonce-${second.nonce}'`,
    );
    expect(second.csp).not.toContain(first.nonce);
  });

  it("nonces Astro head styles and the island rule, not <style> injected into the body", async () => {
    const { html, nonce } = await render(PAGE);

    expect(html).toContain(`<style nonce="${nonce}">.card{color:red}</style>`);
    expect(html).toContain(`<style nonce="${nonce}">${ISLAND_STYLES}</style>`);
    expect(html).toContain("<article><style>body{display:none}</style>");
  });
});

describe("middleware CSP: styles (dev server)", () => {
  beforeEach(() => {
    vi.stubEnv("DEV", true);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps style-src-attr and relaxes style-src for unnonced dev tooling styles", async () => {
    const { csp } = await render(PAGE);

    expect(directive(csp, "style-src-attr")).toEqual(["'unsafe-inline'"]);
    expect(directive(csp, "style-src")).toEqual(["'self'", "'unsafe-inline'"]);
  });
});
