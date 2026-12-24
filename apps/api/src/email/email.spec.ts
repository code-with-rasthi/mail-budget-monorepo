import { describe, expect, it } from 'vitest';
import { formatFrom, parseFrom } from './newsletters.service.js';
import { fromSes } from './sender-identities.js';
import { personalize } from './subscriber-mailer.js';

describe('newsletter helpers', () => {
  it('fills in the first name, escaped in HTML only', () => {
    expect(personalize('Hi {{first_name}}', 'Ada<b>', true)).toBe(
      'Hi Ada&lt;b&gt;',
    );
    expect(personalize('Hi {{first_name}}', 'Ada<b>', false)).toBe('Hi Ada<b>');
    expect(personalize('Hi {{first_name}}', null, true)).toBe('Hi there');
    // The first-name field in the editor brings its own word for a missing name.
    expect(personalize('Hi {{first_name|dear &amp; kind reader}}', null, true)).toBe('Hi dear &amp; kind reader');
    expect(personalize('Hi {{first_name|friend}}', '$& <Ada>', true)).toBe('Hi $&amp; &lt;Ada&gt;');
    expect(personalize('Hi {{first_name|}}', null, true)).toBe('Hi there');
  });

  it('stores the sender as a From header and reads it back', () => {
    const header = formatFrom({
      name: 'Jane "J" Doe\n',
      address: 'j@x.example',
      replyTo: null,
      own: true,
    });
    expect(header).toBe('"Jane \\"J\\" Doe " <j@x.example>');
    expect(parseFrom(header)).toEqual({
      name: 'Jane "J" Doe ',
      address: 'j@x.example',
    });
  });
});

describe('fromSes', () => {
  it('is verified once DKIM succeeds, with the MAIL FROM state alongside', () => {
    expect(
      fromSes({
        $metadata: {},
        VerifiedForSendingStatus: true,
        DkimAttributes: { Status: 'SUCCESS', Tokens: ['a', 'b', 'c'] },
        MailFromAttributes: {
          MailFromDomain: 'mail.x.example',
          MailFromDomainStatus: 'PENDING',
          BehaviorOnMxFailure: 'USE_DEFAULT_VALUE',
        },
      }),
    ).toEqual({
      verified: true,
      dkim: 'verified',
      dkimTokens: ['a', 'b', 'c'],
      mailFrom: 'pending',
    });
  });

  it('treats a temporary DNS failure as still waiting', () => {
    expect(
      fromSes({
        $metadata: {},
        DkimAttributes: { Status: 'TEMPORARY_FAILURE' },
      }),
    ).toMatchObject({ verified: false, dkim: 'pending' });
  });
});
