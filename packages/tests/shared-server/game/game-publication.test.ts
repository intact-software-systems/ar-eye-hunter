import { describe, expect, it } from 'vitest';

import { computePublicationChange, toPublicationSettings, type PublicationRecord } from '@shared-server/game/game-publication-policy.ts';
import type { GamePublicationIntent } from '@shared/api/discovery/game-publication.ts';

const match = {
    key: 'app=game:ws=main:group=one',
    occurrence: 'a'.repeat(64),
    players: ['seat-one', 'seat-two'],
    host: 'seat-one',
    online: true
};
const id = 'a4123456-abcd-4000-b000-000000000000';
const published: PublicationRecord = {
    key: match.key,
    revision: 3,
    occurrence: match.occurrence,
    consents: [
        { sessionId: 'seat-one', principalId: 'a', alias: null },
        { sessionId: 'seat-two', principalId: 'b', alias: 'Fox' }
    ],
    id,
    watch: true,
    exhibition: false
};

function request(intent: GamePublicationIntent) {
    return { sessionId: 'seat-one', principalId: 'a', intent, id };
}

describe('standalone game publication', () => {
    it('requires a distinct verified account per player, explicit consent and host publication', () => {
        const state = toPublicationSettings(match, null, 'seat-one');
        expect(state).toMatchObject({ alias: null, consented: false, published: false, watch: false, exhibition: false });
        const consent = request({ action: 'consent', alias: null, version: state.version });
        const first = computePublicationChange(match, null, consent).right!;
        expect(first).toMatchObject({ id: null, consents: [{ sessionId: 'seat-one', principalId: 'a', alias: null }] });
        expect(computePublicationChange(match, first, consent).left).toBeTruthy();
        const { version } = toPublicationSettings(match, first, 'seat-two');
        const next = { ...request({ action: 'consent', alias: 'Fox', version }), sessionId: 'seat-two' };
        expect(computePublicationChange(match, first, next).left).toBeTruthy();
        const publish = request({ action: 'publish', watch: true, exhibition: false, version });
        expect(computePublicationChange(match, first, publish).left).toBeTruthy();
        const ready = computePublicationChange(match, first, { ...next, principalId: 'b' }).right!;
        expect(ready.id).toBeNull();
        const update = request({ action: 'publish', watch: true, exhibition: false, version: toPublicationSettings(match, ready, 'seat-one').version });
        expect(computePublicationChange(match, ready, { ...update, sessionId: 'seat-two', principalId: 'b' }).left).toBeTruthy();
        expect(computePublicationChange(match, ready, { ...update, principalId: 'c' }).left).toBeTruthy();
        expect(computePublicationChange(match, ready, update).right).toEqual(published);
    });

    it('lets a guest remove only their alias or stop disclosure while offline, without account proof', () => {
        const offline = { ...match, online: false };
        const { version } = toPublicationSettings(offline, published, 'seat-two');
        const remove = { ...request({ action: 'remove-alias', version }), sessionId: 'seat-two', principalId: null };
        const anonymous = computePublicationChange(offline, published, remove).right!;
        expect(anonymous).toMatchObject({ id, watch: true, consents: [{ alias: null }, { alias: null }] });
        const withdraw = {
            ...request({ action: 'withdraw', version: toPublicationSettings(offline, anonymous, 'seat-two').version }),
            sessionId: 'seat-two',
            principalId: null
        };
        expect(computePublicationChange(offline, anonymous, withdraw).right).toMatchObject({
            id: null,
            watch: false,
            exhibition: false,
            consents: [{ principalId: 'a' }]
        });
    });

    it('never carries publication or permits a delayed grant into a different occurrence', () => {
        const { version } = toPublicationSettings(match, published, 'seat-one');
        const next = { ...match, occurrence: 'b'.repeat(64) };
        expect(toPublicationSettings(next, published, 'seat-one')).toMatchObject({ consents: 0, published: false });
        expect(computePublicationChange(next, published, request({ action: 'publish', version, watch: true, exhibition: true })).left).toBeTruthy();
    });
});
