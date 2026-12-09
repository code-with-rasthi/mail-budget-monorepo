import { documentIssues } from './puck-document.js';
import { WEBSITE_SPEC } from './website-documents.js';

const style = {};
const doc = (content: unknown[], zones?: unknown) => ({
  root: { props: { title: 'Home' } },
  content,
  ...(zones ? { zones } : {}),
});
const paths = (d: unknown) =>
  documentIssues(d, WEBSITE_SPEC).map((i) => i.path.join('.'));

describe('website documents', () => {
  it('accepts nested sections and blocks in zones', () => {
    const d = doc(
      [
        {
          type: 'Section',
          props: {
            id: 's',
            style,
            content: [
              { type: 'Heading', props: { id: 'h', style, text: 'Hi' } },
            ],
          },
        },
      ],
      { 's:extra': [{ type: 'Text', props: { id: 't', style, text: 'x' } }] },
    );
    expect(documentIssues(d, WEBSITE_SPEC)).toEqual([]);
  });

  it('checks every link and image, however deeply nested', () => {
    const d = doc([
      {
        type: 'Menu',
        props: {
          id: 'm',
          style,
          items: [{ label: 'Bad', href: 'javascript:alert(1)' }],
        },
      },
      {
        type: 'Button',
        props: { id: 'b', style: { url: 'https://ok.example' }, href: '/fine' },
      },
      {
        type: 'Image',
        props: { id: 'i', style, src: 'data:image/svg+xml,<svg/>' },
      },
    ]);
    expect(paths(d)).toEqual([
      'content.0.props.items.0.href',
      'content.2.props.src',
    ]);
  });

  it('rejects email blocks and unknown types', () => {
    expect(
      paths(doc([{ type: 'EmailFooter', props: { id: 'f', style } }])),
    ).toEqual(['content.0.type']);
  });

  it('applies the editor’s form limits', () => {
    const field = {
      id: 'email',
      type: 'email',
      label: 'Email',
      placeholder: '',
      required: true,
      width: 'full',
      options: [],
    };
    const form = (fields: unknown[]) =>
      doc([
        {
          type: 'Form',
          props: {
            id: 'f',
            style,
            fields,
            layout: 'stacked',
            theme: {},
            submitLabel: 'Send',
          },
        },
      ]);
    expect(paths(form([field]))).toEqual([]);
    expect(paths(form([field, field]))).toEqual(['content.0.props.fields.1']);
    expect(
      paths(
        form(Array.from({ length: 31 }, (_, i) => ({ ...field, id: `f${i}` }))),
      ),
    ).toEqual(['content.0.props.fields']);
  });

  it('requires a content slot on container blocks', () => {
    expect(
      paths(doc([{ type: 'Container', props: { id: 'c', style } }])),
    ).toEqual(['content.0.props.content']);
  });
});
