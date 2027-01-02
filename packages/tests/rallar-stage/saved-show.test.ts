import { expect, it } from 'vitest';

import { decodeSavedShow } from '../../../apps/rallar-stage/src/host/saved-show.ts';
import { startShow } from '../../../apps/rallar-stage/src/show/show-state.ts';

const secret = 'a'.repeat(64);
const saved = {
    roomId: 'show-room',
    show: startShow('Friday quiz', secret),
    invitation: { secret, verifier: 'b'.repeat(64), issuedAtEpochMs: 1_000 }
};

it('reads back the show the host saved', () => {
    expect(decodeSavedShow(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
});

it.each([
    ['no room', { ...saved, roomId: '' }],
    ['a broken show', { ...saved, show: { ...saved.show, revision: 0 } }],
    ['a broken invitation', { ...saved, invitation: { ...saved.invitation, verifier: 'b' } }],
    ['a field of another version', { ...saved, votes: 1 }]
])('does not go on with a copy that has %s', (_, copy) => {
    expect(decodeSavedShow(JSON.parse(JSON.stringify(copy)))).toBeUndefined();
});
