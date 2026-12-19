import { describe, expect, it } from 'vitest';

import type { GroupSnapshot } from '@shared/api/group-types.ts';
import {
    computeRtcRepairTargetAdmission,
    type RtcRepairTargetAdmissionInput
} from '@shared/multicast/publication/compute-rtc-repair-target-admission.ts';

import {
    createPublicationRoomSnapshot,
    PUBLICATION_TOPIC_ID,
    PUBLISH_AND_SUBSCRIBE,
    PUBLISH_ONLY,
    SUBSCRIBE_ONLY
} from '../rtc-publication-proof-fixtures.ts';

const NOW_MS = Date.now();

/** `a` froze its send to `b` and `c`; `d` joined after the freeze. */
const FROZEN_RECIPIENT_PEER_IDS = ['b', 'c'];

describe('computeRtcRepairTargetAdmission for a granted publication', () => {
    it('admits a frozen recipient whose principal still holds subscribe', () => {
        expect(computeRtcRepairTargetAdmission(toInput(createRoom({ c: SUBSCRIBE_ONLY }), 'c')).right).toBe('admitted');
    });

    // A witness (frozen in while its token was pending) would be served by this rule; it is never served only because
    // its witnessed position asks for nothing below it.
    it('admits a frozen recipient by its grant alone, reading no token it held at the freeze', () => {
        expect(computeRtcRepairTargetAdmission(toInput(createRoom({ b: SUBSCRIBE_ONLY, c: SUBSCRIBE_ONLY }), 'b')).right)
            .toBe('admitted');
    });

    it('refuses a target outside the frozen audience of a receiver receipt, a subscriber included: a repair never widens it', () => {
        expect(computeRtcRepairTargetAdmission(toInput(createRoom({ d: PUBLISH_AND_SUBSCRIBE }), 'd')).left)
            .toEqual({ kind: 'outside-frozen-audience' });
    });

    it.each(['subtree', 'hop'] as const)(
        'admits a pure relay outside the frozen audience under a %s receipt whose copy serves a frozen recipient below it',
        (receiptMode) => {
            const input = { ...toInput(createRoom({ c: SUBSCRIBE_ONLY }), 'd'), receiptMode, servedRecipientPeerIds: ['c'] };
            expect(computeRtcRepairTargetAdmission(input).right).toBe('admitted');
        }
    );

    it.each(['subtree', 'hop'] as const)(
        'refuses a hop outside the frozen audience under a %s receipt whose copy serves no frozen recipient',
        (receiptMode) => {
            const input = { ...toInput(createRoom({ d: PUBLISH_AND_SUBSCRIBE }), 'd'), receiptMode, servedRecipientPeerIds: [] };
            expect(computeRtcRepairTargetAdmission(input).left).toEqual({ kind: 'outside-frozen-audience' });
        }
    );

    it('refuses any target of a message that carries no frozen audience under a receiver receipt, a subscriber included', () => {
        const input = { ...toInput(createRoom({ d: PUBLISH_AND_SUBSCRIBE }), 'd'), frozenRecipientPeerIds: undefined };
        expect(computeRtcRepairTargetAdmission(input).left).toEqual({ kind: 'outside-frozen-audience' });
    });

    it.each(['subtree', 'hop'] as const)(
        'admits a hop of a message that carries no frozen audience under a %s receipt, reading no subscribe grant',
        (receiptMode) => {
            const input = { ...toInput(createRoom({}), 'd'), frozenRecipientPeerIds: undefined, servedRecipientPeerIds: undefined, receiptMode };
            expect(computeRtcRepairTargetAdmission(input).right).toBe('admitted');
        }
    );

    it('keeps both recipient checks for a repair that tracks no receipt: only hop receipts target relays', () => {
        expect(computeRtcRepairTargetAdmission({ ...toInput(createRoom({ c: SUBSCRIBE_ONLY }), 'd'), receiptMode: 'none' }).left)
            .toEqual({ kind: 'outside-frozen-audience' });
    });

    it.each<[string, GroupSnapshot]>([
        ['subscribe revoked after the freeze', createRoom({ c: PUBLISH_ONLY })],
        ['no grant row any more', createRoom({ b: SUBSCRIBE_ONLY })],
        ['a lapsed session lease', toLapsedSession(createRoom({ c: SUBSCRIBE_ONLY }), 'c')]
    ])('refuses no-subscribe-grant a frozen recipient with %s', (_name, snapshot) => {
        expect(computeRtcRepairTargetAdmission(toInput(snapshot, 'c')).left).toEqual({ kind: 'no-subscribe-grant' });
    });

    it.each<[string, GroupSnapshot | null]>([
        ['no readable snapshot', null],
        ['an expired room', toExpiredRoom(createRoom({ c: SUBSCRIBE_ONLY }))]
    ])('refuses no-authority with %s', (_name, snapshot) => {
        expect(computeRtcRepairTargetAdmission(toInput(snapshot, 'c')).left).toEqual({ kind: 'no-authority' });
    });
});

describe('computeRtcRepairTargetAdmission for an ordinary room send', () => {
    it('refuses a target outside the frozen audience: a repair never widens it', () => {
        expect(computeRtcRepairTargetAdmission(toOrdinaryInput('d')).left).toEqual({ kind: 'outside-frozen-audience' });
    });

    it('refuses a target outside the frozen audience of a repair that tracks no receipt', () => {
        expect(computeRtcRepairTargetAdmission({ ...toOrdinaryInput('d'), receiptMode: 'none' }).left)
            .toEqual({ kind: 'outside-frozen-audience' });
    });

    it('admits a frozen recipient by the audience alone, reading neither the snapshot nor a grant', () => {
        expect(computeRtcRepairTargetAdmission(toOrdinaryInput('c')).right).toBe('admitted');
    });

    it.each(['subtree', 'hop'] as const)(
        'admits a pure relay outside the frozen audience under a %s receipt whose copy serves a frozen recipient below it',
        (receiptMode) => {
            const input = { ...toOrdinaryInput('d'), receiptMode, servedRecipientPeerIds: ['b'] };
            expect(computeRtcRepairTargetAdmission(input).right).toBe('admitted');
        }
    );

    it.each(['subtree', 'hop'] as const)(
        'refuses a hop outside the frozen audience under a %s receipt whose copy serves no frozen recipient',
        (receiptMode) => {
            const input = { ...toOrdinaryInput('d'), receiptMode, servedRecipientPeerIds: [] };
            expect(computeRtcRepairTargetAdmission(input).left).toEqual({ kind: 'outside-frozen-audience' });
        }
    );

    it.each(['subtree', 'hop'] as const)(
        'refuses a hop outside the frozen audience under a %s receipt whose copy names only peers outside that audience',
        (receiptMode) => {
            const input = { ...toOrdinaryInput('d'), receiptMode, servedRecipientPeerIds: ['d'] };
            expect(computeRtcRepairTargetAdmission(input).left).toEqual({ kind: 'outside-frozen-audience' });
        }
    );

    it.each(['subtree', 'hop'] as const)(
        'refuses a hop outside the frozen audience under a %s receipt whose copy states no recipients it serves',
        (receiptMode) => {
            const input = { ...toOrdinaryInput('d'), receiptMode, servedRecipientPeerIds: undefined };
            expect(computeRtcRepairTargetAdmission(input).left).toEqual({ kind: 'outside-frozen-audience' });
        }
    );

    it('admits any target of a message that carries no frozen audience: its repair planning checks room membership', () => {
        const input = { ...toOrdinaryInput('d'), frozenRecipientPeerIds: undefined, servedRecipientPeerIds: undefined };
        expect(computeRtcRepairTargetAdmission(input).right).toBe('admitted');
    });
});

function toOrdinaryInput(targetPeerId: string): RtcRepairTargetAdmissionInput {
    return { ...toInput(null, targetPeerId), granted: false };
}

function createRoom(grants: Parameters<typeof createPublicationRoomSnapshot>[0]['grants']): GroupSnapshot {
    return createPublicationRoomSnapshot({ sessionIds: ['a', 'b', 'c', 'd'], snapshotVersion: 4, keys: {}, grants });
}

function toInput(snapshot: GroupSnapshot | null, targetPeerId: string): RtcRepairTargetAdmissionInput {
    return {
        granted: true,
        snapshot,
        frozenRecipientPeerIds: FROZEN_RECIPIENT_PEER_IDS,
        targetPeerId,
        servedRecipientPeerIds: FROZEN_RECIPIENT_PEER_IDS.filter((peerId) => peerId === targetPeerId),
        topicId: PUBLICATION_TOPIC_ID,
        receiptMode: 'receiver',
        nowEpochMs: NOW_MS
    };
}

function toLapsedSession(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => session.sessionId === sessionId ? { ...session, expiresAtEpochMs: NOW_MS } : session)
    };
}

function toExpiredRoom(snapshot: GroupSnapshot): GroupSnapshot {
    return { ...snapshot, group: { ...snapshot.group, expiresAtEpochMs: NOW_MS } };
}
