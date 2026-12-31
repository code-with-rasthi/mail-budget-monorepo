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

  const visible = (html: string) => sendableEmail({ subject: 'Hi', html: `<table class="email-frame">${html}</table>` }).html.slice(27, -8);

  it('keeps the unsubscribe address only as the whole destination of a link', () => {
    expect(visible('<a class="x" href=" {{ Unsubscribe_URL }} " title="{{unsubscribe_url}}">Stop</a>')).toBe('<a class="x" href="{{unsubscribe_url}}" title="">Stop</a>');
    for (const url of ['https://o.test/?r={{unsubscribe_url}}', 'https://o.test/?r=%7B%7Bunsubscribe_url%7D%7D', 'https://o.test/?r={{unsub{{x}}scribe_url}}', 'https://o.test/?r={{unsub{{unsubscribe_url}}scribe_url}}'])
      expect(visible(`<a href="${url}">x</a>`)).toBe('<a href="https://o.test/?r=">x</a>');
    expect(visible('<p>{{unsubscribe_url}} href="{{unsubscribe_url}}"</p><img src="{{unsubscribe_url}}">')).toBe('<p> href=""</p><img src="">');
  });

  it('joins a placeholder that is split by markup', () => {
    expect(visible('{{first_<b>name</b>}} {<i>{first_name|dear <u>friend</u>}</i>} &#123;&#x7B;first_name&#125;}')).toBe('{{first_name}}<b></b> {{first_name|dear friend}}<i><u></u></i> {{first_name}}');
    expect(visible('{{comp<b>any</b>}}!')).toBe('<b></b>!');
    expect(visible('<p>Use {{</p><p>and }} here</p>')).toBe('<p>Use {{</p><p>and }} here</p>');
  });
});
