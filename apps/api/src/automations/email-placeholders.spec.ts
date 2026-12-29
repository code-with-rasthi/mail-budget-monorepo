import { personalize } from '../email/subscriber-mailer.js';
import { normalizePlaceholders, sendableEmail, sendableText } from './email-placeholders.js';

describe('email placeholders', () => {
  it('keeps what SubscriberMailer fills in, and removes the rest', () => {
    expect(normalizePlaceholders('{{ First_Name }} {{first_name | dear friend }} {{first_name|}} {{UNSUBSCRIBE_URL}} {{company}}{{company|50% off}}'))
      .toBe('{{first_name}} {{first_name|dear friend}} {{first_name}} {{unsubscribe_url}} ');
    expect(normalizePlaceholders('https://a.test/%7B%7Bfirst_name%7D%7D?c=%7B%7Bcompany%7D%7D')).toBe('https://a.test/{{first_name}}?c=');
    const css = '@media{.a{color:red}}{.b{color:blue}}';
    expect(normalizePlaceholders(css)).toBe(css);
    expect(personalize(normalizePlaceholders('Hi {{ first_name|50% friend }}'), null, true)).toBe('Hi 50% friend');
    expect(sendableText(' {{company}} {{unsubscribe_url}} ')).toBe('');
  });

  it('leaves the unsubscribe address out of the title and preview text only', () => {
    const email = { subject: 'Hi {{unsubscribe_url}}', html: '<title>{{unsubscribe_url}}</title><div>{{x}}</div><table class="email-frame"><a href="{{unsubscribe_url}}">Stop</a></table>' };
    expect(sendableEmail(email)).toEqual({ subject: 'Hi', html: '<title></title><div></div><table class="email-frame"><a href="{{unsubscribe_url}}">Stop</a></table>' });
  });
});
