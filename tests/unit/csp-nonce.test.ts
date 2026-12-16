// @vitest-environment jsdom
// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import { afterEach, describe, expect, it, vi } from "vitest";
import { get_csp_nonce } from "../../src/lib/csp_nonce";

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

function add_script(nonce?: string): HTMLScriptElement {
  const script = document.createElement("script");
  script.type = "application/json";
  if (nonce !== undefined) {
    // Mirrors browsers: blank attribute after parse, value only in the IDL property.
    script.setAttribute("nonce", "");
    Object.defineProperty(script, "nonce", {
      value: nonce,
      configurable: true,
    });
  }
  document.head.append(script);
  return script;
}

describe("get_csp_nonce", () => {
  it("returns the nonce property of the first script[nonce]", () => {
    add_script();
    add_script("first-nonce");
    add_script("second-nonce");
    expect(get_csp_nonce()).toBe("first-nonce");
  });

  it("reads the property even when the attribute was blanked by the browser", () => {
    const script = add_script("hidden-nonce");
    expect(script.getAttribute("nonce")).toBe("");
    expect(get_csp_nonce()).toBe("hidden-nonce");
  });

  it("returns undefined when no script carries a nonce", () => {
    add_script();
    expect(get_csp_nonce()).toBeUndefined();
  });

  it("returns undefined on the server where document is missing", () => {
    vi.stubGlobal("document", undefined);
    expect(get_csp_nonce()).toBeUndefined();
  });
});
