import { deliveryUrl, parseCloudinaryUrl, signParams } from './cloudinary.js';

describe('parseCloudinaryUrl', () => {
  it('reads key, secret and cloud name', () => {
    expect(parseCloudinaryUrl('cloudinary://1234:s3cr3t@demo-cloud')).toEqual({
      apiKey: '1234',
      apiSecret: 's3cr3t',
      cloudName: 'demo-cloud',
    });
  });

  it('returns null when unset or malformed', () => {
    expect(parseCloudinaryUrl(undefined)).toBeNull();
    expect(parseCloudinaryUrl('')).toBeNull();
    expect(parseCloudinaryUrl('https://1234:s3cr3t@demo')).toBeNull();
    expect(parseCloudinaryUrl('cloudinary://1234@demo')).toBeNull();
  });
});

describe('signParams', () => {
  // The worked example from Cloudinary's signature documentation.
  it('matches the documented signature', () => {
    expect(
      signParams(
        {
          eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
          public_id: 'sample_image',
          timestamp: 1315060510,
        },
        'abcd',
      ),
    ).toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('does not depend on parameter order', () => {
    expect(signParams({ b: 2, a: 1 }, 'x')).toBe(
      signParams({ a: 1, b: 2 }, 'x'),
    );
  });
});

describe('deliveryUrl', () => {
  it('builds an optimised image URL', () => {
    expect(deliveryUrl('demo', 'mail-budget/p/a')).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/mail-budget/p/a',
    );
  });
});
