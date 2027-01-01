import {
  AlreadyExistsException,
  CreateEmailIdentityCommand,
  GetEmailIdentityCommand,
  PutEmailIdentityMailFromAttributesCommand,
  SESv2Client,
} from '@aws-sdk/client-sesv2';
import { describe, expect, it, vi } from 'vitest';
import { formatFrom, parseFrom } from './newsletters.service.js';
import { fromSes, SesIdentities } from './sender-identities.js';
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

describe('registering an SES identity', () => {
  const domain = 'writer.example';
  const publicationId = 'writer-publication';
  const alreadyExists = new AlreadyExistsException({
    $metadata: {},
    message: 'The identity already exists',
  });

  function existingIdentity(owner?: string) {
    const client = new SESv2Client({ region: 'eu-west-1' });
    const send = vi.spyOn(client, 'send').mockImplementation((command) => {
      if (command instanceof CreateEmailIdentityCommand)
        return Promise.reject(alreadyExists);
      if (command instanceof GetEmailIdentityCommand)
        return Promise.resolve({
          VerifiedForSendingStatus: true,
          DkimAttributes: { Status: 'SUCCESS' },
          Tags: owner ? [{ Key: 'publinn:publication-id', Value: owner }] : [],
        });
      return Promise.resolve({});
    });
    return { identities: new SesIdentities('eu-west-1', 'test', client), send };
  }

  it.each([undefined, 'another-publication'])(
    'refuses to adopt a verified identity with owner %s',
    async (owner) => {
      const { identities, send } = existingIdentity(owner);
      await expect(identities.create(domain, publicationId)).rejects.toBe(alreadyExists);
      expect(send.mock.calls.map(([command]) => command.constructor)).toEqual([
        CreateEmailIdentityCommand,
        GetEmailIdentityCommand,
      ]);
    },
  );

  it('tags the create request and can retry an identity owned by this publication', async () => {
    const { identities, send } = existingIdentity(publicationId);
    await expect(identities.create(domain, publicationId)).resolves.toMatchObject({
      verified: true,
    });
    expect(send).toHaveBeenNthCalledWith(1, expect.objectContaining({
      input: expect.objectContaining({
        Tags: [{ Key: 'publinn:publication-id', Value: publicationId }],
      }),
    }), expect.anything());
    expect(send).toHaveBeenNthCalledWith(3, expect.any(PutEmailIdentityMailFromAttributesCommand), expect.anything());
  });
});
