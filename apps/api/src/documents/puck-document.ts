import { z } from 'zod';

/** A Puck document as stored: `{ root: { props }, content: [blocks], zones? }`. */
export interface PuckDocument {
  root: { props: Record<string, unknown> };
  content: PuckBlock[];
  zones?: Record<string, PuckBlock[]>;
}

export interface PuckBlock {
  type: string;
  props: { id: string } & Record<string, unknown>;
}

type Path = (string | number)[];
type Report = (field: string, message: string) => void;

export interface BlockSpec {
  /** Props that hold nested blocks (Puck slots). */
  slots?: string[];
  /** Slots added to existing blocks whose older documents may omit them. */
  optionalSlots?: string[];
  /** Extra checks on this block's props. */
  check?: (
    props: Record<string, unknown>,
    report: Report,
    context: { depth: number },
  ) => void;
}

export interface DocumentSpec {
  name: string;
  blocks: Record<string, BlockSpec>;
  maxDepth: number;
  maxBlocks: number;
  root?: (props: Record<string, unknown>, report: Report) => void;
  /** Props that hold nested blocks on any block type that has them (website documents). */
  optionalSlots?: string[];
  /** Allow Puck's legacy `zones` map (website documents); its blocks are checked too. */
  allowZones?: boolean;
  /** Checks across the whole document, after every block passed. */
  whole?: (
    doc: PuckDocument,
    report: (path: Path, message: string) => void,
  ) => void;
}

export interface DocumentIssue {
  path: Path;
  message: string;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every problem in `doc`, with a path to it. Empty means valid. */
export function documentIssues(
  doc: unknown,
  spec: DocumentSpec,
): DocumentIssue[] {
  const issues: DocumentIssue[] = [];
  const add = (path: Path, message: string) => {
    if (issues.length < 50) issues.push({ path, message });
  };

  if (!isObject(doc))
    return [{ path: [], message: `${spec.name} must be a document object` }];
  if (!isObject(doc.root) || !isObject(doc.root.props)) {
    add(['root', 'props'], 'Missing root.props');
  } else {
    spec.root?.(doc.root.props, (field, message) =>
      add(['root', 'props', field], message),
    );
  }
  const zones = doc.zones;
  if (spec.allowZones) {
    if (
      zones !== undefined &&
      (!isObject(zones) || !Object.values(zones).every(Array.isArray))
    ) {
      add(['zones'], 'zones must map names to block lists');
    }
  } else if (
    zones !== undefined &&
    !(isObject(zones) && Object.keys(zones).length === 0)
  ) {
    add(['zones'], 'Use slots instead of zones');
  }
  if (!Array.isArray(doc.content)) {
    add(['content'], 'Missing content list');
    return issues;
  }

  const ids = new Set<string>();
  let count = 0;
  const walk = (blocks: unknown[], path: Path, depth: number) => {
    if (depth > spec.maxDepth) {
      add(path, `Blocks can be nested at most ${spec.maxDepth} levels deep`);
      return;
    }
    blocks.forEach((block, index) => {
      const at = [...path, index];
      if (++count === spec.maxBlocks + 1)
        add(
          at,
          `A ${spec.name.toLowerCase()} can have at most ${spec.maxBlocks} blocks`,
        );
      if (
        !isObject(block) ||
        typeof block.type !== 'string' ||
        !isObject(block.props)
      ) {
        add(at, 'Each block needs a type and props');
        return;
      }
      const blockSpec = spec.blocks[block.type];
      if (!blockSpec) {
        add(
          [...at, 'type'],
          `"${block.type}" blocks can't be used in a ${spec.name.toLowerCase()}`,
        );
        return;
      }
      const props = block.props;
      if (typeof props.id !== 'string' || !props.id || props.id.length > 100) {
        add([...at, 'props', 'id'], 'Each block needs an id');
      } else if (ids.has(props.id)) {
        add([...at, 'props', 'id'], `Duplicate block id "${props.id}"`);
      } else {
        ids.add(props.id);
      }
      blockSpec.check?.(
        props,
        (field, message) => add([...at, 'props', field], message),
        { depth },
      );
      const required = blockSpec.slots ?? [];
      for (const slot of new Set([
        ...required,
        ...(blockSpec.optionalSlots ?? []),
        ...(spec.optionalSlots ?? []),
      ])) {
        const children = props[slot];
        if (Array.isArray(children)) {
          walk(children, [...at, 'props', slot], depth + 1);
        } else if (required.includes(slot) || children !== undefined) {
          add([...at, 'props', slot], `Missing ${slot} slot`);
        }
      }
    });
  };
  walk(doc.content, ['content'], 0);
  if (spec.allowZones && isObject(zones)) {
    for (const [name, blocks] of Object.entries(zones)) {
      if (Array.isArray(blocks)) walk(blocks, ['zones', name], 1);
    }
  }
  if (!issues.length) spec.whole?.(doc as unknown as PuckDocument, add);
  return issues;
}

/** A Zod schema that accepts a document only if `documentIssues` finds nothing. */
export function documentSchema(spec: DocumentSpec) {
  return z.unknown().superRefine((value, ctx) => {
    for (const issue of documentIssues(value, spec)) {
      ctx.addIssue({
        code: 'custom',
        message: issue.message,
        path: issue.path,
      });
    }
  }) as unknown as z.ZodType<PuckDocument>;
}

/** Walks every block, including nested slots. */
export function* allBlocks(
  blocks: PuckBlock[],
  spec: DocumentSpec,
): Generator<PuckBlock> {
  for (const block of blocks) {
    yield block;
    const { slots = [], optionalSlots = [] } = spec.blocks[block.type] ?? {};
    for (const slot of [...slots, ...optionalSlots]) {
      yield* allBlocks((block.props[slot] as PuckBlock[]) ?? [], spec);
    }
  }
}

/** Text and headings keep a plain fallback for readers of older drafts. */
export function checkInlineCopy(props: Record<string, unknown>, report: Report) {
  check.string(props, 'text', report, 100_000);
  if (props.inlineContent === undefined) return;
  check.object(props, 'inlineContent', report);
  if (isObject(props.inlineContent)) {
    check.string(props.inlineContent, 'html',
      (field, message) => report(`inlineContent.${field}`, message), 100_000);
  }
}

// Small helpers for block checks.
export const check = {
  string(
    props: Record<string, unknown>,
    field: string,
    report: Report,
    max: number,
  ) {
    const v = props[field];
    if (typeof v !== 'string') report(field, `${field} must be text`);
    else if (v.length > max)
      report(field, `${field} must be at most ${max} characters`);
  },
  oneOf(
    props: Record<string, unknown>,
    field: string,
    report: Report,
    values: readonly string[],
  ) {
    if (!values.includes(props[field] as string))
      report(field, `${field} must be one of ${values.join(', ')}`);
  },
  object(props: Record<string, unknown>, field: string, report: Report) {
    if (!isObject(props[field])) report(field, `${field} must be an object`);
  },
  boolean(props: Record<string, unknown>, field: string, report: Report) {
    if (typeof props[field] !== 'boolean')
      report(field, `${field} must be true or false`);
  },
};
