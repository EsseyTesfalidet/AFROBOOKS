import sanitizeHtml from 'sanitize-html';
import { freeIllustrationUrl } from '@/lib/free/catalog';

// Shared by both readers; sanitize old records too, not only editor submissions.
export function sanitizeChapter(content: string, publicIllustrations = false): string {
  return sanitizeHtml(content, {
    allowedTags: ['p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u', 's', 'blockquote', 'ul', 'ol', 'li', 'hr', 'pre', 'code', 'a', ...(publicIllustrations ? ['figure', 'img', 'figcaption'] : [])],
    allowedAttributes: { a: ['href', 'title'], ol: ['start'], p: [{ name: 'data-preserve-breaks', values: ['true'] }], ...(publicIllustrations ? { img: ['src', 'alt'] } : {}) },
    exclusiveFilter: frame => frame.tag === 'img' && !freeIllustrationUrl(frame.attribs.src || ''),
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
  });
}
