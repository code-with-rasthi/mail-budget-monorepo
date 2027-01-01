import { splitByline } from './local-data.js';
import { blankUnsafeUrls } from './sanitize.js';

describe('import helpers', () => {
  it('blanks unsafe links and embedded images, keeping the rest', () => {
    const doc = {
      content: [
        {
          type: 'BodyImage',
          props: { id: 'a', src: 'data:image/png;base64,xx', alt: 'x' },
        },
        {
          type: 'BodyButton',
          props: { id: 'b', href: 'javascript:alert(1)', label: 'Go' },
        },
        {
          type: 'BodyImage',
          props: { id: 'c', src: '/templates/cloudline/a.png', alt: '' },
        },
      ],
    };
    const { doc: clean, blanked } = blankUnsafeUrls(doc);
    expect(blanked).toEqual(['content.0.props.src', 'content.1.props.href']);
    expect(clean.content[2].props.src).toBe('/templates/cloudline/a.png');
    expect(doc.content[0].props.src).toMatch(/^data:/); // original untouched
  });

  it('splits legacy bylines like the local fixtures', () => {
    expect(splitByline('Parveen Jaffery / Mohd Haideri')).toEqual([
      'Parveen Jaffery',
      'Mohd Haideri',
    ]);
    expect(splitByline('Ada & Bob, Cy, Ada')).toEqual(['Ada', 'Bob', 'Cy']);
    expect(splitByline('  ')).toEqual([]);
  });

  it('blanks unsafe image fields while preserving named icons and safe URLs', () => {
    const doc = {
      icon: 'arrow-right',
      style: {
        icon: '/\\other.test',
        backgroundImage: 'javascript:alert(1)',
        backgroundImageMobile: 'data:image/svg+xml,invalid',
        logoUrl: 'blob:https://example.test/logo',
      },
      videos: [{ thumbnail: '/cover.png' }, { thumbnail: 'data:image/svg+xml,invalid' }],
      profiles: { x: 'javascript:alert(1)', instagram: 'https://example.test/profile' },
    };
    expect(blankUnsafeUrls(doc)).toEqual({
      doc: {
        icon: 'arrow-right',
        style: { icon: '', backgroundImage: '', backgroundImageMobile: '', logoUrl: '' },
        videos: [{ thumbnail: '/cover.png' }, { thumbnail: '' }],
        profiles: { x: '', instagram: 'https://example.test/profile' },
      },
      blanked: [
        'style.icon', 'style.backgroundImage', 'style.backgroundImageMobile', 'style.logoUrl', 'videos.1.thumbnail', 'profiles.x',
      ],
    });
  });
});
