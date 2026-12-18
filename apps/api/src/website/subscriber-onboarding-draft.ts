import type { PuckDocument } from '../documents/puck-document.js';
import { ONBOARDING_FORM } from '../subscribers/onboarding-fields.js';

export const SUBSCRIBER_ONBOARDING_TITLE = 'Subscriber onboarding';

export function subscriberOnboardingDraft(): PuckDocument {
  return {
    root: {
      props: {
        title: SUBSCRIBER_ONBOARDING_TITLE,
        background: '#FFFFFF',
        contentWidth: 640,
        gutter: 24,
        showHeader: false,
        showFooter: false,
      },
    },
    content: [
      {
        type: 'Section',
        props: {
          id: 'subscriber-onboarding-section',
          name: SUBSCRIBER_ONBOARDING_TITLE,
          style: {
            styleVersion: 2,
            paddingTop: 48,
            paddingBottom: 48,
            gap: 24,
          },
          content: [
            {
              type: 'Heading',
              props: {
                id: 'subscriber-onboarding-heading',
                name: 'Page heading',
                text: 'Personalize your subscription',
                level: 'h1',
                style: {
                  styleVersion: 2,
                  fontSize: 36,
                  lineHeight: 1.15,
                  weight: 'Bold',
                },
              },
            },
            {
              type: 'Form',
              props: {
                id: ONBOARDING_FORM.blockId,
                name: 'Subscriber onboarding form',
                style: { styleVersion: 2 },
                formMode: 'multi-step',
                formSteps: [
                  { id: 'name', title: 'Name' },
                  { id: 'interests', title: 'Interests' },
                ],
                fields: [
                  {
                    id: ONBOARDING_FORM.nameFieldId,
                    stepId: 'name',
                    type: 'text',
                    label: 'Full name',
                    placeholder: 'Your name',
                    required: true,
                    width: 'full',
                    options: [],
                  },
                  {
                    id: ONBOARDING_FORM.interestsFieldId,
                    stepId: 'interests',
                    type: 'multi-select',
                    label: 'What interests you?',
                    placeholder: '',
                    helpText: 'Choose the topics you’d like to hear about.',
                    required: true,
                    width: 'full',
                    options: [],
                    choices: [
                      {
                        id: 'art-design',
                        label: 'Art & Design',
                        icon: 'pencil',
                      },
                      { id: 'business', label: 'Business', icon: 'briefcase' },
                      { id: 'technology', label: 'Technology', icon: 'laptop' },
                      { id: 'culture', label: 'Culture', icon: 'book-open' },
                      { id: 'lifestyle', label: 'Lifestyle', icon: 'heart' },
                      {
                        id: 'innovation',
                        label: 'Innovation',
                        icon: 'lightbulb',
                      },
                    ],
                  },
                ],
                layout: 'stacked',
                submitLabel: 'Finish',
                theme: {},
                chipStyle: { layout: 'wrap', iconPlacement: 'left' },
                stepProgress: { mode: 'segmented', placement: 'below' },
              },
            },
          ],
        },
      },
    ],
  };
}
