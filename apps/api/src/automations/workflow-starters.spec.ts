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

/** As a line of its own above the greeting; the footer has the name too. */
function expectNameOnTop(html: string) {
  const name = html.indexOf(`>${publication.name}<`);
  expect(name).toBeGreaterThan(-1);
  expect(name).toBeLessThan(html.indexOf('Hi {{first_name}}'));
}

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
        expectNameOnTop(rendered.html);
        expect(rendered.html).not.toContain('example.com');
      }
    },
  );

  it('configures exact triggers, waits, branches and CTA destinations across all six starters', () => {
    const welcome = createWorkflowStarter('welcome-new-readers', starterPub);
    expect(welcome.graph.trigger).toEqual({ type: 'SIGNUP' });
    expect(
      welcome.graph.steps
        .filter((s) => s.type === 'WAIT')
        .map((s) => ({ id: s.id, amount: s.amount, unit: s.unit })),
    ).toEqual([
      { id: 'wait_1', amount: 2, unit: 'DAY' },
      { id: 'wait_2', amount: 3, unit: 'DAY' },
    ]);
    expect(validateEmailDesign(welcome.emails.email_2.design).linkChecks).toEqual([
      { url: 'https://northstar.mailbudget.app/', blockId: 'bs-cta', status: 'unverified' },
    ]);

    const paid = createWorkflowStarter('thank-new-paid-readers', starterPub);
    expect(paid.graph.trigger).toEqual({ type: 'STARTS_PAYING', planId: null });
    expect(paid.graph.steps.map((s) => s.type)).toEqual(['EMAIL', 'END']);

    const quiet = createWorkflowStarter('win-back-quiet-readers', starterPub);
    expect(quiet.graph.trigger).toEqual({ type: 'QUIET', days: 30 });
    expect(quiet.graph.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'wait_1', type: 'WAIT', amount: 7, unit: 'DAY' }),
        expect.objectContaining({
          id: 'check_1',
          type: 'CHECK',
          rule: { type: 'OPENED', emailStepId: 'email_1', waitStepId: 'wait_1' },
          yes: null,
          no: 'email_2',
        }),
      ]),
    );

    // Upgrade starter checks PAID before each email and points CTAs to /subscribe/plan.
    const upgrade = createWorkflowStarter('turn-free-into-paid', starterPub);
    expect(upgrade.graph.trigger).toEqual({ type: 'FREE_OPEN_THRESHOLD', count: 5 });
    expect(upgrade.graph.first).toBe('check_free_1');
    expect(upgrade.graph.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'check_free_1', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'email_1' }),
        expect.objectContaining({ id: 'wait_1', type: 'WAIT', amount: 4, unit: 'DAY' }),
        expect.objectContaining({ id: 'check_free_2', type: 'CHECK', rule: { type: 'PAID', planId: null }, yes: null, no: 'email_2' }),
      ]),
    );
    expect(validateEmailDesign(upgrade.emails.email_1.design).linkChecks).toEqual([
      { url: 'https://northstar.mailbudget.app/subscribe/plan', blockId: 'up1-cta', status: 'unverified' },
    ]);
    expect(validateEmailDesign(upgrade.emails.email_2.design).linkChecks).toEqual([
      { url: 'https://northstar.mailbudget.app/subscribe/plan', blockId: 'up2-cta', status: 'unverified' },
    ]);

    // Without a site URL, upgrade CTAs stay blank and require configuration rather than pointing at a fake URL.
    const upgradeNoSite = createWorkflowStarter('turn-free-into-paid', { name: publication.name });
    expect(validateEmailDesign(upgradeNoSite.emails.email_1.design).issues).toEqual([
      expect.objectContaining({ code: 'blank_button_link' }),
    ]);

    const gift = createWorkflowStarter('send-free-gift', starterPub);
    expect(gift.graph.trigger).toEqual({
      type: 'FORM_SUBMITTED',
      formId: null,
      emailFieldId: null,
      consentFieldId: null,
    });
    expect(gift.requiresConfiguration).toBe(true);

    const anniv = createWorkflowStarter('celebrate-one-year', starterPub);
    expect(anniv.graph.trigger).toEqual({
      type: 'SPECIAL_DATE',
      occasion: 'SIGNUP_ANNIVERSARY',
    });
  });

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
      expectNameOnTop(rendered.html);
      expect(rendered.html).not.toContain('example.com');
    },
  );
});
