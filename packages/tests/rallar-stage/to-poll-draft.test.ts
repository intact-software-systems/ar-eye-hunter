import { expect, it } from 'vitest';

import { toPollDraft } from '../../../apps/rallar-stage/src/host/poll/to-poll-draft.ts';

const fields = { question: ' Farthest north? ', answers: ['Oslo ', '', 'Helsinki', ''], rightField: 2 };

it('leaves out the empty fields and keeps the right answer right', () => {
    expect(toPollDraft(fields)).toEqual({ question: 'Farthest north?', choices: ['Oslo', 'Helsinki'], rightChoice: 1 });
    expect(toPollDraft({ ...fields, rightField: null })).toMatchObject({ rightChoice: null });
});

it('makes no vote without a question or with fewer than two answers', () => {
    expect(toPollDraft({ ...fields, question: ' ' })).toBe('too-few');
    expect(toPollDraft({ ...fields, answers: ['Oslo', ' ', '', ''] })).toBe('too-few');
});

it('makes no vote when the right answer is an empty field', () => {
    expect(toPollDraft({ ...fields, rightField: 1 })).toBe('empty-right');
});
