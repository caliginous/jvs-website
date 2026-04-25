import sanitize from 'sanitize-html';

// Allow inline formatting, links, images, headings, lists, tables, and basic styling
// typical for CMS-authored content. Scripts and event handlers are blocked by default.
const DEFAULT_CONFIG: sanitize.IOptions = {
  allowedTags: sanitize.defaults.allowedTags.concat([
    'img',
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'table',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
  ]),
  allowedAttributes: {
    ...sanitize.defaults.allowedAttributes,
    a: ['href', 'name', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    '*': ['class', 'id'],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  transformTags: {
    a: sanitize.simpleTransform('a', {
      rel: 'noopener noreferrer',
    }),
  },
};

/**
 * Sanitize untrusted HTML from a CMS / external API before rendering with
 * `dangerouslySetInnerHTML`. Returns the sanitized string.
 */
export function sanitizeHtml(input: string | null | undefined): string {
  if (!input) return '';
  return sanitize(input, DEFAULT_CONFIG);
}
