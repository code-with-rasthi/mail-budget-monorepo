import { formBlocks } from '../forms/form-rules.js';
import {
  allBlocks,
  type PuckBlock,
  type PuckDocument,
} from '../documents/puck-document.js';
import { WEBSITE_SPEC } from '../documents/website-documents.js';
import { ONBOARDING_FORM } from '../subscribers/onboarding-fields.js';
import { canonical } from '../templates/template-design.js';
import { subscriberOnboardingDraft } from './subscriber-onboarding-draft.js';

const SPLIT_SECTION = 'subscriber-onboarding-split';
const SIDEBAR_IMAGE = '/templates/onboarding/onboarding-sidebar.png';

export function hasSplitOnboardingTemplate(draft: PuckDocument) {
  const blocks = [...draft.content, ...Object.values(draft.zones ?? {}).flat()];
  for (const block of allBlocks(blocks, WEBSITE_SPEC)) {
    if (block.type === 'Section' && block.props.id === SPLIT_SECTION)
      return true;
  }
  return false;
}

function splitForm(block: PuckBlock): PuckBlock {
  const form = block.props;
  const steps = (form.formSteps as
    { id: string; title: string; description?: string }[] | undefined) ?? [
    { id: 'name', title: 'Name' },
    { id: 'interests', title: 'Interests' },
  ];
  const fields = form.fields as Record<string, unknown>[];
  return {
    ...block,
    props: {
      ...form,
      style: {
        ...(form.style as object),
        styleVersion: 2,
        widthMode: 'Fill',
        maxWidth: 480,
      },
      formMode: 'multi-step',
      formSteps: steps.map((step) => {
        if (step.id === 'name')
          return {
            ...step,
            title:
              step.title === 'Name' ? 'Let’s get to know you.' : step.title,
            description:
              step.description ??
              'Enter your name to personalize your experience.',
          };
        if (step.id === 'interests')
          return {
            ...step,
            title:
              step.title === 'Interests' ? 'What interests you?' : step.title,
            description:
              step.description ?? 'Choose the topics you’d like to hear about.',
          };
        return step;
      }),
      fields: fields.map((field) =>
        field.id === ONBOARDING_FORM.interestsFieldId &&
        field.label === 'What interests you?'
          ? {
              ...field,
              showLabel: field.showLabel ?? false,
              ...(field.helpText ===
                'Choose the topics you’d like to hear about.' && {
                helpText: '',
              }),
            }
          : field,
      ),
      theme: {
        ...(form.theme as object),
        borderColor: '#DDD5D0',
        focusColor: '#76523D',
        fieldColor: '#352720',
        labelColor: '#46342B',
        placeholderColor: '#786D66',
        fontSize: 14,
        labelSize: 12,
        radius: 4,
        gap: 24,
        buttonWidth: 'auto',
        buttonAlign: 'left',
      },
      stepHeading: {
        showTitle: true,
        showDescription: true,
        gap: 8,
        title: {
          font: 'Georgia',
          size: 36,
          weight: 400,
          lineHeight: 1.17,
          color: '#36251E',
        },
        description: {
          font: 'Inherit',
          size: 14,
          weight: 400,
          lineHeight: 1.5,
          color: '#65554D',
        },
      },
      chipStyle: {
        layout: 'grid',
        columns: 3,
        iconPlacement: 'top',
        align: 'left',
        iconSize: 16,
        iconGap: 8,
        gap: 8,
        paddingX: 10,
        paddingY: 10,
        radius: 4,
        background: '#FFFFFF',
        color: '#46342B',
        borderColor: '#E5DDD8',
        selectedBackground: '#F3EBE4',
        selectedBorderColor: '#76523D',
      },
      stepButtons: {
        ...(form.stepButtons as object | undefined),
        backIcon: 'arrow-left',
        nextIcon: 'arrow-right',
        finishIcon: 'arrow-right',
      },
      submitLabel:
        form.submitLabel === 'Finish' ? 'Continue' : form.submitLabel,
      stepButtonStyle: {
        layout: 'spread',
        gap: 12,
        back: {
          background: 'transparent',
          color: '#5D4132',
          fontSize: 13,
          paddingX: 0,
          paddingY: 8,
          iconStyle: { position: 'before', size: 14, gap: 6 },
        },
        primary: {
          background: '#634634',
          color: '#FFFFFF',
          borderWidth: 0,
          radius: 24,
          paddingX: 17,
          paddingY: 10,
          fontSize: 13,
          fontWeight: 600,
          iconStyle: { position: 'after', size: 14, gap: 7 },
          hover: { enabled: true, duration: 150, background: '#4E3628' },
        },
      },
      stepProgress: { mode: 'hidden' },
    },
  };
}

/** Reuse the original Form block and field IDs so published field mappings keep their identity. */
export function applySplitOnboardingTemplate(
  draft: PuckDocument,
): PuckDocument {
  if (hasSplitOnboardingTemplate(draft)) return draft;
  const starter = subscriberOnboardingDraft();
  const [starterSection] = starter.content;
  const [starterHeading] = starterSection.props.content as PuckBlock[];
  const [starterForm] = formBlocks(starter);
  let foundForm = false;
  const mapBlocks = (blocks: PuckBlock[]): PuckBlock[] =>
    blocks.flatMap((block) => {
      if (block.props.id === ONBOARDING_FORM.blockId && block.type === 'Form') {
        foundForm = true;
        return [splitForm(block)];
      }
      if (
        block.props.id === starterHeading.props.id &&
        canonical(block) === canonical(starterHeading)
      )
        return [];
      const props = { ...block.props };
      for (const slot of WEBSITE_SPEC.optionalSlots ?? [])
        if (Array.isArray(props[slot]))
          props[slot] = mapBlocks(props[slot] as PuckBlock[]);
      return [{ ...block, props }];
    });

  const [first] = draft.content;
  const unwrapStarter =
    draft.content.length === 1 &&
    first.type === 'Section' &&
    first.props.id === starterSection.props.id &&
    canonical(first.props.style) === canonical(starterSection.props.style) &&
    !Object.keys(draft.zones ?? {}).some((zone) =>
      zone.startsWith(`${first.props.id}:`),
    );
  const rightContent = mapBlocks(
    unwrapStarter ? (first.props.content as PuckBlock[]) : draft.content,
  );
  const zones =
    draft.zones &&
    Object.fromEntries(
      Object.entries(draft.zones).map(([key, blocks]) => [
        key,
        mapBlocks(blocks),
      ]),
    );
  if (!foundForm) rightContent.push(splitForm(starterForm));

  return {
    ...draft,
    root: {
      ...draft.root,
      props: {
        ...draft.root.props,
        fullHeight: true,
        showHeader: false,
        showFooter: false,
        background: '#FFFFFF',
      },
    },
    ...(zones && { zones }),
    content: [
      {
        type: 'Section',
        props: {
          id: SPLIT_SECTION,
          name: 'Onboarding split layout',
          style: {
            styleVersion: 2,
            widthMode: 'Fill',
            heightMode: 'Fill',
            direction: 'Grid',
            columns: 4,
            alignItems: 'stretch',
            gap: 0,
            padding: 0,
            responsive: {
              tablet: { columns: 4 },
              mobile: { direction: 'Vertical', heightMode: 'Hug' },
            },
          },
          content: [
            {
              type: 'Container',
              props: {
                id: 'subscriber-onboarding-artwork',
                name: 'Background and logo',
                style: {
                  styleVersion: 2,
                  widthMode: 'Fill',
                  contentWidth: false,
                  columnSpan: 1,
                  padding: 28,
                  backgroundType: 'image',
                  background: '#EBE7E2',
                  backgroundImage: SIDEBAR_IMAGE,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center center',
                  responsive: {
                    tablet: { columnSpan: 1, padding: 16 },
                    mobile: {
                      minHeight: 126,
                      padding: 20,
                      backgroundPosition: 'center top',
                    },
                  },
                },
                content: [
                  {
                    type: 'Image',
                    props: {
                      id: 'subscriber-onboarding-logo',
                      name: 'Placeholder logo',
                      src: '/editor/assets/publication-logo.svg',
                      style: {
                        styleVersion: 2,
                        widthMode: 'Fixed',
                        width: 142,
                        heightMode: 'Hug',
                        alt: 'Publication logo',
                        radius: 0,
                        responsive: {
                          tablet: { width: 114 },
                          mobile: { width: 128 },
                        },
                      },
                    },
                  },
                ],
              },
            },
            {
              type: 'Container',
              props: {
                id: 'subscriber-onboarding-content',
                name: 'Onboarding form panel',
                style: {
                  styleVersion: 2,
                  widthMode: 'Fill',
                  contentWidth: false,
                  columnSpan: 3,
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 64,
                  gap: 24,
                  background: '#FFFFFF',
                  responsive: {
                    tablet: { columnSpan: 3, padding: 36 },
                    mobile: { padding: 24 },
                  },
                },
                content: rightContent,
              },
            },
          ],
        },
      },
    ],
  };
}
