import type { PuckBlock, PuckDocument } from '../documents/puck-document.js';
import type { WebsiteContent } from '../templates/catalog.js';

function document(title: string, content: PuckBlock[] = []): PuckDocument {
  return {
    root: {
      props: { title, background: '#FFFFFF', contentWidth: 1120, gutter: 24 },
    },
    content,
  };
}

function sitePart(part: 'header' | 'footer'): PuckBlock {
  return {
    type: 'SitePart',
    props: { id: 'blank-' + part, name: 'Global ' + part, part, style: {} },
  };
}

export function blankWebsiteContent(): WebsiteContent {
  return {
    pages: [
      {
        key: 'home',
        title: 'Home',
        path: '/',
        data: document('Home', [
          sitePart('header'),
          {
            type: 'Section',
            props: {
              id: 'blank-content',
              name: 'Your content',
              style: { styleVersion: 2, padding: 32, minHeight: 350, gap: 18 },
              content: [],
            },
          },
          sitePart('footer'),
        ]),
      },
    ],
    parts: {
      header: document('Global header'),
      footer: document('Global footer'),
      articleLayout: document('Article', [
        sitePart('header'),
        {
          type: 'ArticleTitle',
          props: {
            id: 'blank-article-title',
            name: 'Article title',
            style: { styleVersion: 2, fontSize: 46, lineHeight: 1.15, weight: 'Bold' },
          },
        },
        {
          type: 'ArticleBody',
          props: { id: 'blank-article-body', name: 'Article body', style: { styleVersion: 2 } },
        },
        sitePart('footer'),
      ]),
    },
  };
}
