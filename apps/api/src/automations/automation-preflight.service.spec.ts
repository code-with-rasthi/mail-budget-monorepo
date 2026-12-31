import { stepsForFreeReaders } from './automation-preflight.service.js';
import type { WorkflowGraph, WorkflowStep, WorkflowTrigger } from './workflow.schemas.js';

const email = (id: string, next: string | null = null): WorkflowStep => ({ id, type: 'EMAIL', emailRevisionId: null, next });
const wait = (id: string, next: string): WorkflowStep => ({ id, type: 'WAIT', amount: 1, unit: 'DAY', next });
const paid = (id: string, yes: string, no: string | null): WorkflowStep => ({ id, type: 'CHECK', rule: { type: 'PAID' }, yes, no });
const reached = (trigger: WorkflowTrigger, steps: WorkflowStep[]) =>
  [...stepsForFreeReaders({ schemaVersion: 1, trigger, audience: { type: 'EVERYONE' }, reEntry: 'ONCE', first: steps[0].id, steps } satisfies WorkflowGraph)].toSorted();

describe('stepsForFreeReaders', () => {
  it('trusts that someone pays only until the next wait', () => {
    const starts = { type: 'STARTS_PAYING', planId: null } as const;
    expect(reached({ type: 'SIGNUP' }, [email('a', 'b'), email('b')])).toEqual(['a', 'b']);
    expect(reached(starts, [email('a', 'w'), wait('w', 'b'), email('b')])).toEqual(['b']);
    expect(reached(starts, [email('a', 'w'), wait('w', 'c'), paid('c', 'b', null), email('b')])).toEqual([]);
  });

  it('follows both sides of a paid check, also when they meet again', () => {
    expect(reached({ type: 'SIGNUP' }, [paid('c', 'a', 'b'), email('a', 'end'), email('b', 'end'), email('end')])).toEqual(['b', 'end']);
  });
});
