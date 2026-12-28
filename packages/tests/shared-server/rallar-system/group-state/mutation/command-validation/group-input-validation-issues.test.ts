import { validateGroupInputJson } from '@shared-server/rallar-system/group-state/mutation/command-validation/group-input-validation-issues.ts';
import { expect, it } from 'vitest';

it('accepts nested plain values', () => {
    expect(validateGroupInputJson({ courts: [{ name: 'A', size: 2 }, null], open: true }, 'Group metadata')).toEqual([]);
});

it.each([
    ['a negative zero', { count: -0 }],
    ['a number without end', { count: Number.POSITIVE_INFINITY }],
    ['a field without a value', { name: undefined }],
    ['a function', { run: () => 1 }],
    ['a class instance', { at: new Date(0) }],
    ['a value inside itself', createCycle()]
])('refuses %s', (_name, value) => {
    expect(validateGroupInputJson(value, 'Group metadata')).toEqual([expect.any(TypeError)]);
});

function createCycle(): object {
    const cycle: { self?: object; } = {};
    cycle.self = cycle;
    return cycle;
}
