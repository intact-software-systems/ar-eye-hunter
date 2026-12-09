import { describe, expect, it } from 'vitest';

import type { ALMessage, ALTargets } from '@shared/al-contracts/al-contract.ts';
import {
    validateALOutboundAdmittedMessage,
    validateALOutboundPlannedMessage,
    validateALOutboundPlannedServedRecipients
} from '@shared/alm/outbound/validate-al-outbound-dispatch.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const UNFROZEN: ALTargets = { mode: 'multicast', groupRef: ROOM };
const FROZEN: ALTargets = { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['b', 'c'], snapshotVersion: 4 };
const PROOF = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 'Q'.repeat(86) } as const;

describe('planned outbound message authority', () => {
    it('accepts the origin freezing an unfrozen multicast audience', () => {
        expect(validateALOutboundPlannedMessage(withTargets(UNFROZEN), withTargets(FROZEN))).toEqual([]);
        expect(validateALOutboundPlannedMessage(withTargets(FROZEN), withTargets(FROZEN))).toEqual([]);
    });

    it.each(
        [
            { label: 'drops a frozen audience', original: FROZEN, planned: UNFROZEN },
            {
                label: 're-freezes a different audience',
                original: FROZEN,
                planned: { ...FROZEN, recipientPeerIds: ['b', 'd'], snapshotVersion: 6 }
            },
            {
                label: 'freezes while changing the room',
                original: UNFROZEN,
                planned: { ...FROZEN, groupRef: { ...ROOM, groupId: 'other' } }
            }
        ] satisfies ReadonlyArray<{ label: string; original: ALTargets; planned: ALTargets; }>
    )(
        'refuses a plan that $label',
        ({ original, planned }) => {
            expect(validateALOutboundPlannedMessage(withTargets(original), withTargets(planned))).toEqual([
                { code: 'malformed', message: 'Outbound planned message changes original authority or deadline' }
            ]);
        }
    );

    it('accepts in an admitted copy the record and the proof its admission added to a request that carried neither', () => {
        const request = withOrdering(withTargets(FROZEN), { orderingKey: 'feed', epoch: 1, seq: 2 });
        const admitted = { ...withOrdering(request, { ...request.ordering, priorSeqByRecipient: { c: 0 } }), proof: PROOF };

        expect(validateALOutboundAdmittedMessage(request, admitted)).toEqual([]);
    });

    it.each([
        {
            label: 'a record',
            change: (message: ALMessage) => withOrdering(message, { ...message.ordering, priorSeqByRecipient: { c: 0 } })
        },
        { label: 'a proof', change: (message: ALMessage) => ({ ...message, proof: PROOF }) }
    ])('refuses a planner that adds $label to a bare request, which only an admission adds', ({ change }) => {
        const request = withOrdering(withTargets(FROZEN), { orderingKey: 'feed', epoch: 1, seq: 2 });

        expect(validateALOutboundPlannedMessage(request, change(request))).toHaveLength(1);
    });

    it.each([
        {
            label: 'rewrites the record its request stated',
            change: (message: ALMessage) => withOrdering(message, { ...message.ordering, priorSeqByRecipient: { c: 1 } })
        },
        { label: 'replaces the proof its request carried', change: (message: ALMessage) => ({ ...message, proof: { ...PROOF, signature: 'g'.repeat(86) } }) }
    ])('refuses a plan that $label', ({ change }) => {
        const request = withOrdering(withTargets(FROZEN), { orderingKey: 'feed', epoch: 1, seq: 2, priorSeqByRecipient: { c: 0 } });
        const signed = { ...request, proof: PROOF };

        expect(validateALOutboundAdmittedMessage(signed, change(signed))).toHaveLength(1);
    });

    it('refuses any other change beside a freeze', () => {
        const planned = { ...withTargets(FROZEN), payload: { typeId: 'chat', resource: '{"changed":true}' } };

        expect(validateALOutboundPlannedMessage(withTargets(UNFROZEN), planned)).toHaveLength(1);
    });
});

describe('the recipients a plan states each copy serves', () => {
    it('accepts a plan that states none, or one set for each copy it prepares', () => {
        expect(validateALOutboundPlannedServedRecipients({ preparedMessages: ['b', 'c'] })).toEqual([]);
        expect(validateALOutboundPlannedServedRecipients({
            preparedMessages: ['b', 'c'],
            servedRecipientPeerIds: [['b', 'd'], ['c']]
        })).toEqual([]);
    });

    it('refuses a plan that states served recipients for a copy it does not prepare', () => {
        expect(validateALOutboundPlannedServedRecipients({
            preparedMessages: ['b'],
            servedRecipientPeerIds: [['b'], ['c']]
        })).toEqual([
            { code: 'malformed', message: 'Outbound plan states served recipients for a copy it does not prepare' }
        ]);
    });
});

function withOrdering(message: ALMessage, ordering: NonNullable<ALMessage['ordering']>): ALMessage {
    return { ...message, ordering };
}

function withTargets(targets: ALTargets): ALMessage {
    return {
        id: { v: 4, msgId: 'message', senderId: 'a', ts: 1, traceId: 'trace-validate-al-outbound-dispatch' },
        route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
        targets,
        constraints: { expiresAtMs: 10_000 },
        payload: { typeId: 'chat', resource: '{}' }
    };
}
