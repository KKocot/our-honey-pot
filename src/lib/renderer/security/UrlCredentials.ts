// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

const RELATIVE_HOST = 'relative.invalid';
const LINK_SCHEMES = ['http:', 'https:', 'hive:'];
const AUTHORITY_RE = /^(?:[a-z][a-z\d+.-]*:)?[\\/]*([^\\/?#]*)/i;
// "@", its fullwidth/small forms (IDNA maps them to "@") and percent-encoded "@"
const AT_SIGN_RE = /[@\uFF20\uFE6B]|%(?:25)*40/i;

function tryParse(href: string, base?: string): URL | null {
  try {
    return new URL(href, base);
  } catch {
    return null;
  }
}

/**
 * Removes "user:pass@" from a link, so "https://bank.com@evil.com" cannot pose as bank.com.
 * Returns "" when the host part has an "@" but the URL cannot be parsed; other links are returned unchanged.
 */
export function stripUrlCredentials(href: string): string {
  // URL parsers skip control characters, so "ht\ttps://a@b" has a host too
  const authority =
    href
      .replace(/\p{Cc}/gu, '')
      .trimStart()
      .match(AUTHORITY_RE)?.[1] ?? '';
  const url = tryParse(href) ?? tryParse(href, `https://${RELATIVE_HOST}/`);

  if (!url) return AT_SIGN_RE.test(authority) ? '' : href;
  if (!LINK_SCHEMES.includes(url.protocol)) return href;
  const hasCredentials = url.username !== '' || url.password !== '';
  if (
    !hasCredentials &&
    (url.host === RELATIVE_HOST || !AT_SIGN_RE.test(authority))
  ) {
    return href;
  }

  url.username = '';
  url.password = '';
  return url.href;
}
