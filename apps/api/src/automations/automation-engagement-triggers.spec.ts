import {
  isSystemLinkPath,
  MAX_CLICK_CHAIN_DEPTH,
  triggerEligibleLink,
} from './automation-engagement-triggers.js';
import { isSelectableTrackedLink, triggerSchema } from './workflow.schemas.js';

describe('automation engagement trigger helpers', () => {
  it('accepts regular tracked links and ignores system links (unsubscribe, preferences, confirmation)', () => {
    expect(triggerEligibleLink('  https://pub.test/articles/hello?a=1  ')).toBe(
      'https://pub.test/articles/hello?a=1',
    );
    expect(triggerEligibleLink('https://pub.test/help/unsubscribe-options')).toBe(
      'https://pub.test/help/unsubscribe-options',
    );
    expect(triggerEligibleLink('https://pub.test/unsubscribe/../guide')).toBe(
      'https://pub.test/unsubscribe/../guide',
    );
    expect(triggerEligibleLink('https://pub.test/blog/confirm-your-plan')).toBe(
      'https://pub.test/blog/confirm-your-plan',
    );

    const ignored = [
      'https://pub.test/unsubscribe',
      'https://pub.test/unsubscribe?token=abc',
      'https://pub.test/v1/public/unsubscribe/one-click',
      'https://pub.test/subscribe/unsubscribe',
      'https://pub.test/x/../unsubscribe',
      'https://pub.test/%75nsubscribe',
      'https://pub.test/preferences',
      'https://pub.test/preferences?id=1',
      'https://pub.test/email-preferences/manage',
      'https://pub.test/subscribe/preferences',
      'https://pub.test/v1/public/preferences',
      'https://pub.test/%70references',
      'https://pub.test/confirm',
      'https://pub.test/confirmation/tok',
      'https://pub.test/confirm-subscription?token=1',
      'https://pub.test/subscribe/confirm',
      'https://pub.test/v1/public/confirm',
      'https://pub.test/v1/public/automation-confirmations',
      'https://pub.test/automation-confirmations',
      'https://pub.test/contact-emails/confirm',
      'https://pub.test/contact-emails/stop',
      'javascript:alert(1)',
      'mailto:reader@pub.test',
      '/relative/path',
      'https://pub.test/has space',
      '',
      null,
    ];
    for (const url of ignored) {
      expect(triggerEligibleLink(url), `expected ignored: ${String(url)}`).toBeNull();
      if (typeof url === 'string') {
        expect(isSelectableTrackedLink(url), `expected unselectable: ${url}`).toBe(false);
      }
    }

    expect(isSystemLinkPath('/unsubscribe')).toBe(true);
    expect(isSystemLinkPath('/preferences')).toBe(true);
    expect(isSystemLinkPath('/confirm')).toBe(true);
    expect(isSystemLinkPath('/articles/welcome')).toBe(false);
  });

  it('caps causal click chains at a fixed positive depth', () => {
    expect(MAX_CLICK_CHAIN_DEPTH).toBe(3);
  });

  it('exposes only SIGNUP_ANNIVERSARY for SPECIAL_DATE triggers', () => {
    expect(
      triggerSchema.safeParse({ type: 'SPECIAL_DATE', occasion: 'SIGNUP_ANNIVERSARY' }).success,
    ).toBe(true);
    expect(
      triggerSchema.safeParse({ type: 'SPECIAL_DATE', occasion: 'BIRTHDAY' }).success,
    ).toBe(false);
    expect(
      triggerSchema.safeParse({ type: 'SPECIAL_DATE', occasion: 'CUSTOM_DATE' }).success,
    ).toBe(false);
  });
});
