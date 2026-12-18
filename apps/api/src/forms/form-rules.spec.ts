import {
  checkSubmission,
  definitionOf,
  formBlocks,
  type FormDefinition,
} from './form-rules.js';
import { documentSchema } from '../documents/puck-document.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';

const field = (id: string, type: string, extra: object = {}) => ({
  id,
  type,
  label: id,
  placeholder: '',
  required: false,
  width: 'full',
  options: [],
  ...extra,
});

const def = (...fields: object[]): FormDefinition =>
  ({
    fields,
    submitLabel: 'Send',
    layout: 'stacked',
    theme: {},
  }) as FormDefinition;

const errors = (d: FormDefinition, values: object) => {
  const r = checkSubmission(d, values as Record<string, unknown>);
  return 'errors' in r ? r.errors.map((e) => `${e.path}: ${e.message}`) : [];
};

describe('form submissions', () => {
  it('cleans values and fills in missing optional fields', () => {
    const d = def(
      field('name', 'text', { required: true }),
      field('ok', 'checkbox'),
      field('site', 'url'),
    );
    expect(checkSubmission(d, { name: '  Ada ' })).toEqual({
      values: { name: 'Ada', ok: false, site: '' },
    });
  });

  it('checks types like the editor', () => {
    const d = def(
      field('email', 'email'),
      field('url', 'url'),
      field('tel', 'tel'),
      field('pick', 'select', { options: ['A', 'B'] }),
      field('agree', 'checkbox', { required: true }),
    );
    expect(
      errors(d, {
        email: 'nope',
        url: 'ftp://x',
        tel: 'call me',
        pick: 'C',
        agree: false,
      }),
    ).toEqual([
      'values.email: Enter a valid email address.',
      'values.url: Enter a complete http:// or https:// URL.',
      'values.tel: Enter a valid phone number.',
      'values.pick: Choose one of the available options.',
      'values.agree: agree is required.',
    ]);
    expect(
      errors(d, {
        email: 'a@b.co',
        url: 'https://x.io',
        tel: '+1 (555) 010-2000',
        pick: 'B',
        agree: true,
      }),
    ).toEqual([]);
  });

  it('rejects unknown fields, wrong types and long text', () => {
    const d = def(field('msg', 'textarea'), field('ok', 'checkbox'));
    expect(errors(d, { msg: 'x'.repeat(5001), ok: 'yes', extra: 1 })).toEqual([
      'values.extra: This form has no such field',
      'values.msg: Keep this response under 5,000 characters.',
      'values.ok: ok must be true or false',
    ]);
    expect(errors(d, { msg: 42 })).toEqual(['values.msg: msg must be text']);
  });

  it('validates and preserves multi-select choice IDs independently of labels', () => {
    const d = def(
      field('interests', 'multi-select', {
        required: true,
        maxChoices: 2,
        choices: [
          { id: 'design', label: 'Art & Design' },
          { id: 'business', label: 'Business' },
          { id: 'tech', label: 'Technology' },
        ],
      }),
    );
    expect(checkSubmission(d, { interests: ['design', 'tech'] })).toEqual({
      values: { interests: ['design', 'tech'] },
    });
    expect(errors(d, {})).toEqual([
      'values.interests: Choose at least one option.',
    ]);
    expect(errors(d, { interests: ['Art & Design'] })).toEqual([
      'values.interests: Choose from the available options.',
    ]);
    expect(errors(d, { interests: ['design', 'design'] })).toHaveLength(1);
    expect(
      errors(d, { interests: ['design', 'tech', 'business'] }),
    ).toHaveLength(1);
  });

  it('finds Form blocks anywhere in a page and reads their definition', () => {
    const form = {
      type: 'Form',
      props: {
        id: 'f1',
        name: 'Inquiry',
        fields: [field('a', 'text')],
        submitLabel: 'Go',
        layout: 'stacked',
        theme: { x: 1 },
        style: {},
      },
    };
    const page = {
      root: { props: {} },
      content: [{ type: 'Section', props: { id: 's', content: [form] } }],
    };
    const [found] = formBlocks(page);
    expect(found.props.id).toBe('f1');
    expect(definitionOf(found)).toEqual({
      fields: [field('a', 'text')],
      submitLabel: 'Go',
      layout: 'stacked',
      theme: { x: 1 },
    });
  });

  it('keeps authored step and chip presentation in a published form definition', () => {
    const appearance = {
      chipStyle: { iconPlacement: 'top', selectedBorderColor: '#223344' },
      stepButtons: { nextLabel: 'Choose topics', nextIcon: 'arrow-right' },
      stepButtonStyle: { primary: { background: '#223344' } },
      stepProgress: { mode: 'segmented', placement: 'below' },
    };
    const choices = [{ id: 'culture', label: 'Culture', icon: 'book-open' }];
    const page = {
      root: { props: {} },
      content: [
        {
          type: 'Form',
          props: {
            id: 'form',
            style: {},
            fields: [field('topics', 'multi-select', { choices })],
            layout: 'stacked',
            submitLabel: 'Save',
            theme: {},
            formMode: 'multi-step',
            ...appearance,
          },
        },
      ],
    };
    expect(documentSchema(WEBSITE_SPEC).safeParse(page).success).toBe(true);
    const definition = definitionOf(formBlocks(page)[0]);
    expect(definition).toMatchObject(appearance);
    expect(definition.fields[0].choices).toEqual(choices);
    expect(checkSubmission(definition, { topics: ['culture'] })).toEqual({
      values: { topics: ['culture'] },
    });
  });
});
