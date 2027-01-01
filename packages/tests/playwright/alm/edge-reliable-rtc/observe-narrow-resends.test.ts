import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';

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
        const message = createRoomMessage(['b', 'c']);
        const answers: (ALMessage | 'none' | undefined)[] = [createRoomMessage(['c']), 'none', undefined];
        class Resends {
            toResend(_input: { readonly msg: ALMessage; }) {
                return answers.shift();
            }
        }
        const noted = observeNarrowResends(Resends);
        const resends = new Resends();
        const [resend] = answers;

        expect([1, 2, 3].map(() => resends.toResend({ msg: message }))).toEqual([resend, 'none', undefined]);
        expect(noted).toEqual([{
            atMs: NOW_MS,
            msgId: message.id.msgId,
            resendMsgId: (resend as ALMessage).id.msgId,
            recipients: ['c']
        }]);
    });

    it('is undefined where the product makes none', () => {
        expect(observeNarrowResends(undefined)).toBeUndefined();
    });

    it('keeps the tries of a resend beside those of the trial\'s own messages, and no other', () => {
        const settlements = ['first', 'first-over-ws', 'passed-on', 'resend', 'control'].map((msgId) => ({
            atMs: 1,
            carrier: 'rtc',
            kind: 'attempt-settled',
            msgId
        } as const));

        const kept = toTrialSettlements(settlements, {
            sends: [{ msgId: 'first', serverMsgId: 'first-over-ws' }, { msgId: undefined, serverMsgId: undefined }],
            framesArrived: [{ frameId: 'passed-on' }],
            narrowResends: [{ resendMsgId: 'resend' }]
        });
        expect(kept.map(({ msgId }) => msgId)).toEqual(['first', 'first-over-ws', 'passed-on', 'resend']);
    });
});

function createRoomMessage(recipientPeerIds: readonly string[]): ALMessage {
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
        { recipientPeerIds, snapshotVersion: 1 }
    );
}
