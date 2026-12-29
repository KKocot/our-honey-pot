// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

import MarkdownIt from "markdown-it";
import DOMPurify from "dompurify";
import {
  ensure_image_proxied,
  get_hive_blog_url,
  get_hive_images_endpoint,
} from "./config";
import { Phishing } from "./renderer/security/Phishing";
import { TOO_DEEP_HTML, exceeds_tag_depth } from "./renderer/security/TagDepth";
import { stripUrlCredentials } from "./renderer/security/UrlCredentials";
import {
  SecurityChecker,
  SecurityError,
} from "./renderer/security/SecurityChecker";
import { PreliminarySanitizer } from "./renderer/sanitization/PreliminarySanitizer";
import { escape_html } from "../shared/formatters/html";

const IMAGE_EXTENSION_PATTERN =
  /\.(?:jpe?g|png|gif|webp|svg|ico|tiff?)(?:\?[^"]*)?$/i;

const md = new MarkdownIt({
  html: true,
  breaks: true,
  typographer: false,
  linkify: true,
});

// linkify-it 6 turned off links without a scheme; keep them on as in v5.
// urlAuth stays off: "https://bank.com@evil.com" links are a phishing vector.
md.linkify.set({ fuzzyLink: true, fuzzyEmail: true, fuzzyIP: false });

const HLJS_PREFIX_PATTERN = /^hljs(-[a-z_]+)?$/;
const HLJS_SUBSCOPE_WHITELIST = new Set([
  "function_",
  "class_",
  "inherited__",
  "invoke__",
  "language_",
  "constant_",
]);

const DIV_CLASS_WHITELIST = [
  "pull-right",
  "pull-left",
  "text-justify",
  "text-rtl",
  "text-center",
  "text-right",
  "videoWrapper",
];

const ALLOWED_TAGS = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "em",
  "strong",
  "b",
  "i",
  "s",
  "del",
  "ul",
  "ol",
  "li",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "span",
  "div",
  "sup",
  "sub",
  "center",
  "details",
  "summary",
  "strike",
];

const ALLOWED_ATTR = [
  "href",
  "target",
  "rel",
  "class",
  "src",
  "alt",
  "width",
  "height",
  "loading",
  "align",
];

const SELF_ORIGIN = "https://self.invalid";

function origin_of(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

function internal_origins(): Set<string> {
  return new Set(
    [
      SELF_ORIGIN,
      origin_of(get_hive_blog_url()),
      origin_of(get_hive_images_endpoint()),
    ].filter((origin): origin is string => origin !== null),
  );
}

function is_internal_link(href: string): boolean {
  if (href.includes("\\")) return false;
  try {
    return internal_origins().has(new URL(href, SELF_ORIGIN).origin);
  } catch {
    return false;
  }
}

// DOMPurify recurses per nesting level, so deep unclosed markup overflows the stack or blocks for seconds (S12)
const MAX_BODY_LENGTH = 100_000;

function apply_node_rules(node: Element): void {
  if (node.tagName === "A") {
    const raw_href = node.getAttribute("href") || "";
    const href = stripUrlCredentials(raw_href);
    if (!href) node.removeAttribute("href");
    else if (href !== raw_href) node.setAttribute("href", href);

    if (Phishing.looksPhishy(href)) {
      const span = document.createElement("span");
      span.textContent = node.textContent || "";
      node.replaceWith(span);
      return;
    }

    if (!is_internal_link(href)) {
      node.setAttribute("target", "_blank");
      node.setAttribute("rel", "noopener nofollow");
      node.classList.add("link-external");
    }
  }

  if (node.tagName === "IMG") {
    node.setAttribute(
      "src",
      ensure_image_proxied(node.getAttribute("src") || "", 768),
    );
    node.setAttribute("loading", "lazy");
  }

  if (node.tagName === "SPAN") {
    const cls = node.getAttribute("class");
    if (cls) {
      const allowed_classes = cls
        .split(/\s+/)
        .filter(
          (c) => HLJS_PREFIX_PATTERN.test(c) || HLJS_SUBSCOPE_WHITELIST.has(c),
        );
      if (allowed_classes.length > 0) {
        node.setAttribute("class", allowed_classes.join(" "));
      } else {
        node.removeAttribute("class");
      }
    }
  }

  if (node.tagName === "DIV") {
    const cls = node.getAttribute("class");
    if (cls) {
      const valid_class = DIV_CLASS_WHITELIST.find((e) => cls === e);
      if (valid_class) {
        node.setAttribute("class", valid_class);
      } else {
        node.removeAttribute("class");
      }
    }
  }
}

// Without a DOM (SSR on Node) DOMPurify is unsupported and sanitize() returns its input unchanged
const purify = DOMPurify();
if (purify.isSupported) {
  purify.addHook("afterSanitizeAttributes", apply_node_rules);
}

/**
 * Convert <a> tags that are bare image URLs into <img> tags.
 * Matches links where the text content equals the href and the URL ends with an image extension.
 * This handles the common Hive pattern where users paste raw image URLs as plain text.
 */
function convert_image_links(html: string): string {
  return html.replace(
    /<a\s[^>]*href="(https?:\/\/[^"]+)"[^>]*>\1<\/a>/gi,
    (_match, url: string) => {
      if (IMAGE_EXTENSION_PATTERN.test(url)) {
        return `<img src="${ensure_image_proxied(url, 768)}" alt="Embedded Image" loading="lazy" />`;
      }
      return _match;
    },
  );
}

export function render_comment_body(body: string): string {
  if (!body || !body.trim()) return "";

  if (body.length > MAX_BODY_LENGTH) {
    return "<p>(content hidden: comment too long)</p>";
  }

  if (!purify.isSupported) return escape_html(body);

  const sanitized_input = PreliminarySanitizer.preliminarySanitize(body);
  const raw_html = md.render(sanitized_input);
  if (exceeds_tag_depth(raw_html)) {
    return TOO_DEEP_HTML;
  }
  const clean_html = purify.sanitize(raw_html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: /^(?:(?:https?|hive):)/i,
  });

  try {
    SecurityChecker.checkSecurity(clean_html, { allowScriptTag: false });
  } catch (error: unknown) {
    if (error instanceof SecurityError) {
      return "<p>(content hidden: security violation detected)</p>";
    }
    throw error;
  }

  return convert_image_links(clean_html);
}
