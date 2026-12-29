// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

export const MAX_TAG_DEPTH = 100;
export const TOO_DEEP_HTML =
  '<p>(content hidden: markup nested too deeply)</p>';

const VOID_OR_IMPLICIT_CLOSE_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
  'p',
  'li',
  'dt',
  'dd',
  'tr',
  'td',
  'th',
  'thead',
  'tbody',
  'tfoot',
  'option',
]);
const TAG_PATTERN = /<(\/?)([a-z][a-z0-9]*)/gi;

export class MarkupDepthError extends Error {
  public constructor() {
    super('Markup nested too deeply');
    this.name = 'MarkupDepthError';
  }
}

export function exceeds_tag_depth(html: string): boolean {
  const open_counts = new Map<string, number>();
  let depth = 0;
  for (const [, closing, raw_name] of html.matchAll(TAG_PATTERN)) {
    const name = raw_name.toLowerCase();
    if (VOID_OR_IMPLICIT_CLOSE_TAGS.has(name)) continue;
    const count = open_counts.get(name) ?? 0;
    if (closing) {
      if (count === 0) continue;
      open_counts.set(name, count - 1);
      depth--;
    } else {
      open_counts.set(name, count + 1);
      if (++depth > MAX_TAG_DEPTH) return true;
    }
  }
  return false;
}
