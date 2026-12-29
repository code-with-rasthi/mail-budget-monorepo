import { describe, expect, it } from 'vitest';
import type { FormDefinition } from '../forms/form-rules.js';
import { renderFormVerificationEmail } from './automation-form-notice.service.js';
import {
  boundFieldsEqual,
  extractVerifiedSubmissionInput,
  hashProofToken,
  validateLiveFormBinding,
} from './automation-form-trigger.js';

const baseDefinition = (overrides: Partial<FormDefinition> = {}): FormDefinition => ({
  fields: [
    {
      id: 'f_email',
      type: 'email',
      label: 'Email address',
      placeholder: 'you@example.com',
      required: true,
      width: 'full',
      options: [],
    },
    {
      id: 'f_consent',
      type: 'checkbox',
      label: 'Send me the free guide',
      placeholder: '',
      required: false,
      width: 'full',
      options: [],
    },
    {
      id: 'f_notes',
      type: 'textarea',
      label: 'Notes',
      placeholder: '',
      required: false,
      width: 'full',
      options: [],
    },
  ],
  submitLabel: 'Send',
  layout: 'stacked',
  theme: {},
  ...overrides,
});

describe('automation-form-trigger', () => {
  it('validates live form bindings and rejects onboarding or mismatched field types', () => {
    const def = baseDefinition();
    expect(validateLiveFormBinding(def, 'f_email', 'f_consent')).toMatchObject({ ok: true });
    expect(validateLiveFormBinding(def, 'f_notes', 'f_consent')).toEqual({
      ok: false,
      reason: 'form_email_field_invalid',
    });
    expect(validateLiveFormBinding(def, 'f_email', 'f_notes')).toEqual({
      ok: false,
      reason: 'form_consent_field_invalid',
    });
    expect(
      validateLiveFormBinding(
        baseDefinition({ subscriberOnboarding: { fields: {} } }),
        'f_email',
        'f_consent',
      ),
    ).toEqual({ ok: false, reason: 'form_onboarding_not_allowed' });
  });

  it('requires literal boolean true on the bound consent checkbox', () => {
    const def = baseDefinition();
    expect(
      extractVerifiedSubmissionInput(
        def,
        { f_email: ' Reader@Example.COM ', f_consent: true },
        'f_email',
        'f_consent',
      ),
    ).toEqual({ email: 'reader@example.com' });

    for (const nonAffirmative of [false, undefined, null, 'true', 1, 'yes']) {
      expect(
        extractVerifiedSubmissionInput(
          def,
          { f_email: 'reader@example.com', f_consent: nonAffirmative },
          'f_email',
          'f_consent',
        ),
      ).toBeNull();
    }
  });

  it('detects bound field changes while ignoring unrelated field additions', () => {
    const v1 = baseDefinition();
    const withExtraField = baseDefinition({
      fields: [
        ...v1.fields,
        {
          id: 'f_company',
          type: 'text',
          label: 'Company',
          placeholder: '',
          required: false,
          width: 'full',
          options: [],
        },
      ],
    });
    const renamedConsent = baseDefinition({
      fields: v1.fields.map((f) =>
        f.id === 'f_consent' ? { ...f, label: 'Different consent wording' } : f,
      ),
    });

    expect(boundFieldsEqual(v1, withExtraField, 'f_email', 'f_consent')).toBe(true);
    expect(boundFieldsEqual(v1, renamedConsent, 'f_email', 'f_consent')).toBe(false);
  });

  it('renders a plain-English verification notice with fragment token and no form answers', () => {
    const token = 'secret-proof-token-123456';
    const rendered = renderFormVerificationEmail({
      publicationName: 'Weekly Notes',
      confirmationBaseUrl: 'https://app.example.test/automations/confirm',
      token,
    });
    expect(rendered.link).toBe(
      `https://app.example.test/automations/confirm#token=${token}`,
    );
    expect(rendered.text).toContain('Weekly Notes');
    expect(rendered.text).toContain(rendered.link);
    expect(rendered.text).toContain('30 minutes');
    expect(rendered.text).not.toContain('<a ');
    expect(hashProofToken(token)).toHaveLength(64);
    expect(hashProofToken(token)).not.toContain(token);
  });
});
