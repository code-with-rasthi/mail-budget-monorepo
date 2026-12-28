import { editorModule } from '../documents/editor-source.js';
import type { WelcomeRenderInput } from '../email/newsletter-renderer.js';
import { designSchema, saveProblems } from '../templates/template-design.js';
import {
  EMAIL_STARTER_KEYS,
  WORKFLOW_STARTER_KEYS,
  createEmailStarter,
  createWorkflowStarter,
} from './workflow-starters.js';
import { validateEmailDesign } from './workflow-validation.js';

const web = await editorModule<{
  renderWelcomeEmail: (
    saved: WelcomeRenderInput['welcome'],
    publication: WelcomeRenderInput['publication'],
    baseUrl: string,
  ) => { html: string; subject: string; preheader: string };
}>('content/welcome-email.ts');

const publication = {
  name: 'North Star Dispatch',
  logoUrl: null,
  mailingAddress: '100 Harbor Way\nPortland, OR 97201\nUSA',
};
const starterPub = {
  name: publication.name,
  brandColor: '#2F5BEA',
  siteUrl: 'https://northstar.mailbudget.app',
};

describe('automation starter fixtures & real NewsletterRenderer contract', () => {
  it.each(WORKFLOW_STARTER_KEYS)(
    'workflow starter "%s" builds valid designs that render through the real renderer',
    (key) => {
      const starter = createWorkflowStarter(key, starterPub);
      const emailSteps = starter.graph.steps.filter((s) => s.type === 'EMAIL');
      expect(emailSteps.length).toBeGreaterThan(0);

      for (const step of emailSteps) {
        const doc = starter.emails[step.id];
        expect(doc, `${key}:${step.id}`).toBeDefined();
        expect(step.emailRevisionId).toBe(doc.id);
        expect(designSchema.safeParse(doc.design).success).toBe(true);
        expect(saveProblems(doc.design)).toEqual([]);

        const validation = validateEmailDesign(doc.design, step.id);
        if (key === 'send-free-gift') {
          // Gift starter must require publisher configuration, never ship a fake link.
          expect(validation.valid).toBe(false);
          expect(validation.issues).toEqual([
            expect.objectContaining({
              code: 'blank_button_link',
              stepId: step.id,
            }),
          ]);
        } else {
          expect(validation.valid, JSON.stringify(validation.issues)).toBe(true);
        }

        const rendered = web.renderWelcomeEmail(
          { subject: doc.subject, body: '', design: doc.design },
          publication,
          'http://localhost:3000',
        );
        expect(rendered.subject).toBe(doc.subject);
        expect(rendered.preheader).toBe(doc.preheader);
        expect(rendered.html).toContain('{{unsubscribe_url}}');
        expect(rendered.html).toContain('North Star Dispatch');
        expect(rendered.html).not.toContain('example.com');
      }
    },
  );

  it.each(EMAIL_STARTER_KEYS)(
    'standalone email starter "%s" validates and renders through the real renderer',
    (key) => {
      const starter = createEmailStarter(key, starterPub);
      expect(designSchema.safeParse(starter.design).success).toBe(true);
      expect(saveProblems(starter.design)).toEqual([]);

      const validation = validateEmailDesign(starter.design);
      expect(validation.valid, JSON.stringify(validation.issues)).toBe(true);

      const rendered = web.renderWelcomeEmail(
        { subject: starter.subject, body: '', design: starter.design },
        publication,
        'http://localhost:3000',
      );
      expect(rendered.subject).toBe(starter.subject);
      expect(rendered.preheader).toBe(starter.preheader);
      expect(rendered.html).toContain('{{unsubscribe_url}}');
      expect(rendered.html).not.toContain('example.com');
    },
  );
});
