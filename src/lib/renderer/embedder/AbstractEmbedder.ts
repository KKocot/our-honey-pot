// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Krzysztof Kocot

/**
 * SECURITY-CRITICAL: This regex is the primary defense against attribute injection.
 *
 * The pattern [\w/?=.-]+ restricts embed IDs to safe characters only.
 * This blocks dangerous characters like " < > ' ; ( ) { } ` that could
 * break out of HTML attribute context.
 *
 * If an embedder extracts a malicious ID (e.g., from a crafted URL),
 * this regex will fail to match, leaving the embed marker as harmless
 * plain text instead of converting it to HTML.
 *
 * DO NOT modify this regex without security review.
 * See: Issue #802, MR #815, MR #816 for security testing context.
 */
const SAFE_EMBED_ID_PATTERN = /^([\w/?=.-]+) ([a-z0-9]+) ~~~/;

const EMBED_TOKEN_BYTES = 16;
const EMBED_TOKEN_PATTERN = /^[0-9a-f]{32}$/;

type MarkupContext = "text" | "tag" | "double-quote" | "single-quote";

/**
 * Per-render random token for embed markers (port of @hiveio/content-renderer 2.3.2).
 * Returns undefined without a CSPRNG, so the render creates no embeds (fail-closed).
 */
export function generateEmbedToken(): string | undefined {
  const cryptoApi = (globalThis as { crypto?: Partial<Crypto> }).crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    return undefined;
  }
  try {
    const bytes = new Uint8Array(EMBED_TOKEN_BYTES);
    cryptoApi.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
      "",
    );
  } catch {
    return undefined;
  }
}

function isValidToken(token: string | undefined): token is string {
  return typeof token === "string" && EMBED_TOKEN_PATTERN.test(token);
}

function markerPrefix(token: string): string {
  return `~~~ embed-${token}:`;
}

// Quote-aware, so a ">" inside an attribute value does not end the tag.
function scanMarkupContext(
  fragment: string,
  context: MarkupContext,
): MarkupContext {
  let current = context;
  for (const char of fragment) {
    if (current === "text") {
      if (char === "<") current = "tag";
    } else if (current === "tag") {
      if (char === ">") current = "text";
      else if (char === '"') current = "double-quote";
      else if (char === "'") current = "single-quote";
    } else if (current === "double-quote") {
      if (char === '"') current = "tag";
    } else if (char === "'") {
      current = "tag";
    }
  }
  return current;
}

function endsInsideTag(context: MarkupContext): boolean {
  return context !== "text";
}

function stripOrphanedToken(output: string, token: string): string {
  return output.replace(
    new RegExp(`(?:~~~ )?embed-${token}:?|${token}`, "g"),
    "",
  );
}

export abstract class AbstractEmbedder {
  public abstract type: string;

  /**
   * Extracts metadata from a text node that represents an embed.
   * This method should analyze the provided text node and return the necessary
   * information to create an embed marker and process the embed later.
   *
   * @param textNode - The text node containing embed information
   * @returns EmbedMetadata object containing id, url, and optional image/link,
   *          or undefined if the node is not a valid embed for this embedder
   */
  public abstract getEmbedMetadata(textNode: Text): EmbedMetadata | undefined;

  /**
   * Process an embed with the given ID and size constraints.
   * This method should be implemented by concrete embedders to handle their specific embed types.
   *
   * @param id - The unique identifier of the embed to process
   * @param size - Object containing width and height dimensions for the embed
   * @returns HTML string representation of the processed embed
   */
  public abstract processEmbed(
    id: string,
    size: { width: number; height: number },
  ): string;

  /**
   * Creates a standardized embed marker string for a given embed ID and type.
   * These markers are used to identify where embeds should be inserted in the text.
   *
   * @param id - The unique identifier for the embed
   * @param type - The type of embed (e.g., 'youtube', 'vimeo', etc.)
   * @param token - Per-render token from generateEmbedToken()
   * @returns A formatted string in the format "~~~ embed-${token}:${id} ${type} ~~~"
   */
  public static getEmbedMarker(id: string, type: string, token: string) {
    return `${markerPrefix(token)}${id} ${type} ~~~`;
  }

  /**
   * Process and insert all embeds found in the input text using the provided embedders.
   * Only markers carrying the token, outside of a tag and with a registered type are replaced;
   * every other occurrence of the token is stripped, so the output never contains it.
   *
   * @param embedders - Array of embedder instances that can process different types of embeds
   * @param input - The input text containing embed markers
   * @param size - Object containing width and height dimensions for the embed
   * @param token - Per-render marker token; an invalid or missing token returns the input unchanged
   * @returns The text with all embed markers replaced with their processed content
   */
  public static insertAllEmbeds(
    embedders: AbstractEmbedder[],
    input: string,
    size: { width: number; height: number },
    token: string | undefined,
  ): string {
    if (!isValidToken(token)) return input;

    const [head = "", ...rest] = input.split(markerPrefix(token));
    const sections: string[] = [head];
    let context = scanMarkupContext(head, "text");

    for (const part of rest) {
      const markerInsideTag = endsInsideTag(context);
      context = scanMarkupContext(part, context);

      const match = markerInsideTag ? null : part.match(SAFE_EMBED_ID_PATTERN);
      const embedder = match
        ? embedders.find((candidate) => candidate.type === match[2])
        : undefined;
      if (!match || !embedder) {
        sections.push(part);
        continue;
      }

      sections.push(embedder.processEmbed(match[1], size));
      sections.push(part.substring(match[0].length));
    }

    return stripOrphanedToken(sections.join(""), token);
  }
}

export interface EmbedMetadata {
  /** The ID of the embed which will be used later on to convert it into rich embed */
  id: string;
  /** The URL from which the embed takes its source */
  url: string;
  /** Optional image to be used as a thumbnail */
  image?: string;
  /** Optional link detected */
  link?: string;
}
