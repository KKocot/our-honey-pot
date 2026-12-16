// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

/** Per-request CSP nonce from a middleware-stamped script; undefined on the server or without one. */
export function get_csp_nonce(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const script = document.querySelector<HTMLScriptElement>("script[nonce]");
  // Browsers blank the nonce attribute after parsing; only the IDL property keeps the value.
  return script?.nonce || undefined;
}
