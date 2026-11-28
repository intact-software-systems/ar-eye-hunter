import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { normalizeALQosPolicy } from '@shared/al-contracts/al-policy.ts';
import { resolveWsQueueBoxServerMessageDeadline } from '@shared/services/ws-queue-box-server/capacity/resolve-ws-queue-box-server-message-deadline.ts';

const NOW_MS = 1_791_883_286_000;
const CREATED_MS = NOW_MS - 1_000;
const THIRTY_MINUTES_MS = 30 * 60_000;
const A_YEAR_MS = 365 * 24 * 60 * 60_000;
/** The end of the ECMAScript and Temporal date range. */
const LATEST_REPRESENTABLE_MS = 8_640_000_000_000_000;

describe('the deadline the WS server admission stores', () => {
    it('reads each of the three places a sender names a deadline', () => {
        const message = toRoomSend();

        expect(resolveAt({ ...message, constraints: { expiresAtMs: NOW_MS + A_YEAR_MS } }).right).toBe(NOW_MS + A_YEAR_MS);
        expect(resolveAt({ ...message, qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: NOW_MS + 45_000 } } } }).right)
            .toBe(NOW_MS + 45_000);
        expect(resolveAt({ ...message, qos: { expiry: { algo: 'fresh-until', opts: { maxStalenessMs: A_YEAR_MS } } } }).right)
            .toBe(CREATED_MS + A_YEAR_MS);
    });

    it('takes the earliest when a message names its deadline in more than one place', () => {
        const message: ALMessage = {
            ...toRoomSend(),
            constraints: { expiresAtMs: NOW_MS + 90_000 },
            qos: { expiry: { algo: 'expires-at', opts: { expiresAtMs: NOW_MS + 60_000 } } }
        };

        expect(resolveAt(message).right).toBe(NOW_MS + 60_000);
    });

    it('gives a message that names no deadline the admission\'s own lifetime from now', () => {
        expect(resolveAt(toRoomSend()).right).toBe(NOW_MS + THIRTY_MINUTES_MS);
    });

    it('refuses a deadline past the date range as a value, and throws for none', () => {
        const message: ALMessage = { ...toRoomSend(), constraints: { expiresAtMs: LATEST_REPRESENTABLE_MS + 1 } };

        expect(resolveAt(message).left).toMatchObject({
            code: 'capacity',
            limit: 'deadline-horizon',
            horizonAtMs: LATEST_REPRESENTABLE_MS
        });
        expect(resolveAt({ ...message, constraints: { expiresAtMs: LATEST_REPRESENTABLE_MS } }).right)
            .toBe(LATEST_REPRESENTABLE_MS);
    });
});

function resolveAt(message: ALMessage): ReturnType<typeof resolveWsQueueBoxServerMessageDeadline> {
    return resolveWsQueueBoxServerMessageDeadline({
        message,
        effective: normalizeALQosPolicy(message).effective,
        nowEpochMs: NOW_MS,
        durableEffectTtlMs: THIRTY_MINUTES_MS
    });
}

function toRoomSend(): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: CREATED_MS,
        senderId: 'sender-session',
        route: { topicId: 'room.chat', resourceId: 'chat-1', contextId: 'room' },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: { groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } }
    });
}
