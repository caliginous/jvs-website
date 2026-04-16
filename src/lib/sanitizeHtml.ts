import DOMPurify from 'isomorphic-dompurify';

// Allow inline formatting, links, images, headings, lists, tables, and basic styling
// typical for CMS-authored content. Scripts and event handlers are blocked by default.
const DEFAULT_CONFIG: Parameters<typeof DOMPurify.sanitize>[1] = {
  USE_PROFILES: { html: true },
  ALLOWED_ATTR: [
    'href', 'name', 'target', 'rel', 'src', 'alt', 'title', 'width', 'height',
    'class', 'id', 'colspan', 'rowspan', 'style',
  ],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  ADD_ATTR: ['target'],
};

/**
 * Sanitize untrusted HTML from a CMS / external API before rendering with
 * `dangerouslySetInnerHTML`. Returns the sanitized string.
 */
export function sanitizeHtml(input: string | null | undefined): string {
  if (!input) return '';
  return DOMPurify.sanitize(input, DEFAULT_CONFIG) as unknown as string;
}
