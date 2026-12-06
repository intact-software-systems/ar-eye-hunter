import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { PersistedALValue } from '@shared/al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

interface MalformedOrderingValue {
    readonly label: string;
    readonly value: PersistedALValue;
}

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

/** A browser origin's WS-leg send at seq 5 of its track. */
const WS_LEG: ALMessage = newALBroadcastMessage(
    {
        createdAtEpochMs: Date.now(),
        senderId: 'session-a',
        route: newALRoute('room.app.event', 'room-1', 'game-1:2'),
        scope: 'room',
        typeId: 'app.event.v1',
        resource: {},
        options: { groupRef: ROOM, ordering: { orderingKey: 'game-1', epoch: 2, seq: 5 } }
    }
);

function withOrdering(changes: Readonly<Record<string, PersistedALValue>>): object {
    return { ...WS_LEG, ordering: { ...WS_LEG.ordering, ...changes } };
}

describe('the origin\'s record and carrier prior on a browser origin\'s WS-leg send', () => {
    it('decodes the origin\'s unfiltered record and the last sequence it sent the track over WS', () => {
        const message = withOrdering({ originPriorSeqByRecipient: { 'session-b': 4, 'session-c': 0 }, carrierPriorSeq: 2 });

        expect(decodeALMessageValue(message).right).toEqual(message);
    });

    it('decodes an empty origin record and a carrier prior of 0: the origin says nothing, and sent no WS copy before', () => {
        const message = withOrdering({ originPriorSeqByRecipient: {}, carrierPriorSeq: 0 });

        expect(decodeALMessageValue(message).right).toEqual(message);
    });

    it.each<MalformedOrderingValue>([
        { label: 'a fractional sequence', value: { 'session-b': 1.5 } },
        { label: 'a negative sequence', value: { 'session-b': -1 } },
        { label: 'a sequence at the copy\'s own', value: { 'session-b': 5 } },
        { label: 'a sequence past the safe integers', value: { 'session-b': Number.MAX_SAFE_INTEGER + 1 } },
        { label: 'a string sequence', value: { 'session-b': '3' } },
        { label: 'an empty recipient', value: { '': 3 } },
        { label: 'an array', value: [3] },
        { label: 'null', value: null }
    ])('refuses an origin record with $label as malformed', ({ value }) => {
        expect(decodeALMessageValue(withOrdering({ originPriorSeqByRecipient: value, carrierPriorSeq: 0 })).left)
            .toMatchObject({ code: 'malformed' });
    });

    it.each<MalformedOrderingValue>([
        { label: 'a fractional sequence', value: 1.5 },
        { label: 'a negative sequence', value: -1 },
        { label: 'the copy\'s own sequence', value: 5 },
        { label: 'a sequence past the copy\'s', value: 6 },
        { label: 'a string', value: '2' },
        { label: 'null', value: null }
    ])('refuses a carrier prior of $label as malformed', ({ value }) => {
        expect(decodeALMessageValue(withOrdering({ originPriorSeqByRecipient: {}, carrierPriorSeq: value })).left)
            .toMatchObject({ code: 'malformed' });
    });

    it('refuses the origin\'s word on a copy that names no sequence', () => {
        const { seq: _seq, ...unsequenced } = WS_LEG.ordering!;
        const ordering = { ...unsequenced, originPriorSeqByRecipient: {}, carrierPriorSeq: 0 };

        expect(decodeALMessageValue({ ...WS_LEG, ordering }).left).toMatchObject({ code: 'malformed' });
    });

    it.each<{ readonly label: string; readonly changes: Readonly<Record<string, PersistedALValue>>; }>([
        { label: 'a record without a carrier prior', changes: { originPriorSeqByRecipient: { 'session-b': 4 } } },
        { label: 'a carrier prior without a record', changes: { carrierPriorSeq: 2 } }
    ])('refuses $label as malformed: the origin states both or neither', ({ changes }) => {
        expect(decodeALMessageValue(withOrdering(changes)).left).toMatchObject({ code: 'malformed' });
    });

    it('decodes the origin\'s ask for the dequeue\'s audience report beside its word', () => {
        const message = withOrdering({ originPriorSeqByRecipient: {}, carrierPriorSeq: 0, reportAudience: true });

        expect(decodeALMessageValue(message).right).toEqual(message);
    });

    it.each<MalformedOrderingValue>([
        { label: 'false', value: false },
        { label: 'a string', value: 'true' },
        { label: 'null', value: null }
    ])('refuses a report ask of $label as malformed: the origin asks with true or not at all', ({ value }) => {
        expect(
            decodeALMessageValue(withOrdering({ originPriorSeqByRecipient: {}, carrierPriorSeq: 0, reportAudience: value }))
                .left
        ).toMatchObject({ code: 'malformed' });
    });

    it('refuses a report ask without the origin\'s word: only a browser origin\'s WS leg asks', () => {
        expect(decodeALMessageValue(withOrdering({ reportAudience: true })).left).toMatchObject({ code: 'malformed' });
    });

    it('refuses an origin record past the collection limit before any field decodes', () => {
        const record = Object.fromEntries(
            Array.from({ length: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1 }, (_, index) => [`session-${index}`, 0])
        );

        expect(decodeALMessageValue(withOrdering({ originPriorSeqByRecipient: record, carrierPriorSeq: 0 })).left)
            .toMatchObject({ code: 'oversized' });
    });
});
