import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { RtcNarrowResends } from '@shared/multicast/narrow-resend/rtc-narrow-resends.ts';

import { observeNarrowResends } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-narrow-resends.ts';
import { toTrialSettlements } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-outbound-settlements.ts';

const NOW_MS = 50_000;

describe('what the trial notes of the product\'s narrow resends', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('names each resend with its first message and its recipients, and none where nothing goes out', () => {
        const { toResend } = RtcNarrowResends.prototype;
        const noted = observeNarrowResends();
        try {
            const msg = createRoomMessage();
            const resends = new RtcNarrowResends({ selfPeerId: 'a', clock: { nowMs: () => NOW_MS }, setting: { wait: undefined } });
            const resendTo = (failedPeerIds: readonly string[]) =>
                resends.toResend({
                    msg,
                    effective: normalizeALQosPolicy(msg).effective,
                    request: {
                        trigger: 'ack-timeout',
                        failedPeerIds,
                        refusedPeerIds: [],
                        confirmedPeerIds: [],
                        completedHopPeerIds: [],
                        missingRanges: [],
                        repair: { enabled: false, algo: 'none', maxAttempts: 0 }
                    },
                    isRecipientAdmitted: (peerId) => peerId !== 'gone'
                });
            const resend = resendTo(['c', 'gone']);
            expect(resendTo(['gone'])).toBe('none');

            expect(resend).toBeTypeOf('object');
            expect(noted).toEqual([{
                atMs: NOW_MS,
                msgId: msg.id.msgId,
                resendMsgId: typeof resend === 'object' ? resend.id.msgId : undefined,
                recipients: ['c']
            }]);
        }
        finally {
            RtcNarrowResends.prototype.toResend = toResend;
        }
    });

    it('keeps the tries of a resend beside those of the trial\'s own messages, and no other', () => {
        const refusedTry = { atMs: 1, carrier: 'rtc', kind: 'attempt-settled', outcome: 'not-ready' } as const;
        const settlements = ['first', 'first-over-ws', 'passed-on', 'resend', 'control'].map((msgId) => ({ ...refusedTry, msgId }));

        const kept = toTrialSettlements(settlements, {
            sends: [{ msgId: 'first', serverMsgId: 'first-over-ws' }, { msgId: undefined, serverMsgId: undefined }],
            framesArrived: [{ frameId: 'passed-on' }],
            narrowResends: [{ resendMsgId: 'resend' }]
        });
        expect(kept.map(({ msgId }) => msgId)).toEqual(['first', 'first-over-ws', 'passed-on', 'resend']);
    });
});

function createRoomMessage() {
    return toALFrozenMulticastMessage(
        newALMulticastMessage({
            createdAtEpochMs: NOW_MS,
            senderId: 'a',
            route: { topicId: 'chat', resourceId: 'feed', contextId: 'room' },
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            typeId: 'chat.message.v1',
            resource: {},
            options: { ack: 'receiver', reliability: 'at-least-once', ttlMs: 30_000 }
        }),
        { recipientPeerIds: ['b', 'c', 'gone'], snapshotVersion: 1 }
    );
}
