import { describe, expect, it } from 'vitest';

import {
    decodeShowState,
    startShow,
    toNextShow
} from '../../../apps/rallar-stage/src/show/show-state.ts';

const INVITATION = 'a'.repeat(64);
const show = startShow('Friday quiz', INVITATION);

describe('the state of a show', () => {
    it('starts at revision 1 with an empty screen', () => {
        expect(show).toEqual({
            revision: 1,
            phase: 'live',
            showName: 'Friday quiz',
            line: '',
            invitationSecret: INVITATION
        });
    });

    it('takes the next revision with every change and keeps the rest', () => {
        const changed = toNextShow(show, { line: 'Welcome!' });
        expect(changed).toEqual({ ...show, revision: 2, line: 'Welcome!' });
        expect(toNextShow(changed, { phase: 'ended' })).toEqual({ ...changed, revision: 3, phase: 'ended' });
    });

    it('reads back what was sent', () => {
        expect(decodeShowState(JSON.parse(JSON.stringify(show)))).toEqual(show);
    });

    it.each([
        ['text', 'Welcome!'],
        ['a list', []],
        ['a missing field', { revision: 1, phase: 'live', showName: 'Quiz', line: '' }],
        ['an unknown field', { ...show, votes: 3 }],
        ['revision 0', { ...show, revision: 0 }],
        ['a broken revision', { ...show, revision: 1.5 }],
        ['an unknown phase', { ...show, phase: 'paused' }],
        ['an empty name', { ...show, showName: '' }],
        ['a name that is too long', { ...show, showName: 'x'.repeat(61) }],
        ['a line that is too long', { ...show, line: 'x'.repeat(161) }],
        ['something else than an invitation', { ...show, invitationSecret: 'short' }]
    ])('refuses %s', (_, payload) => {
        expect(decodeShowState(payload)).toBeUndefined();
    });
});
