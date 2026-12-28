import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { RallarLiveNoneKept, RallarRoomMessageChannelDefinition } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ALNackRefusedChannel } from '@shared/al-contracts/al-control.ts';
import type { ALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createEdgeOrderPage, EDGE_ORDER_TEST_ROOM, type EdgeOrderPage } from '../edge-order/edge-order-page-fixture.ts';

const LIVE_POSES: RallarRoomMessageChannelDefinition = {
    roomRef: EDGE_ORDER_TEST_ROOM,
    topicId: 'room.live',
    typeId: 'pose',
    purpose: 'live',
    access: 'members',
    publication: { cadenceMs: 50, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } }
};

describe('a live channel\'s onNoneKept', () => {
    it('hears who keeps none of its values, and how far past its deadline the refused one came', () => {
        const page = createSenderPage();
        const losses: RallarLiveNoneKept[] = [];
        page.messages.room({ ...LIVE_POSES, onNoneKept: (loss) => losses.push(loss) });

        page.hearNoneKept(toReport());

        expect(losses).toEqual([{ peerId: 'receiver', lateByMs: 110 }]);
    });

    it('is each channel\'s own, and a channel without one hears nothing', () => {
        const page = createSenderPage();
        const onNoneKept = vi.fn();
        page.messages.room({ ...LIVE_POSES, onNoneKept });
        page.messages.room({ ...LIVE_POSES, topicId: 'room.silent' });

        page.hearNoneKept(toReport({ refusedChannel: { ...REFUSED_CHANNEL, topicId: 'room.silent' } }));

        expect(onNoneKept).not.toHaveBeenCalled();
    });

    it('is the latest one declared for the topic and type', () => {
        const page = createSenderPage();
        const earlier = vi.fn();
        const latest = vi.fn();
        page.messages.room({ ...LIVE_POSES, onNoneKept: earlier });
        page.messages.room({ ...LIVE_POSES, onNoneKept: latest });
        page.messages.room(LIVE_POSES);

        page.hearNoneKept(toReport());

        expect([earlier.mock.calls.length, latest.mock.calls.length]).toEqual([0, 1]);
    });

    it('is called for each report, and what it throws is logged and stops nothing', () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => logged.mockRestore());
        const page = createSenderPage();
        const onNoneKept = vi.fn(() => {
            throw new Error('application failure');
        });
        page.messages.room({ ...LIVE_POSES, onNoneKept });

        page.hearNoneKept(toReport());
        page.hearNoneKept(toReport({ fromPeerId: 'receiver-2', logicalRecipientPeerId: 'receiver-2' }));

        expect(onNoneKept).toHaveBeenCalledTimes(2);
        expect(logged).toHaveBeenCalledTimes(2);
    });
});

describe('onNoneKept in a channel\'s definition', () => {
    it.each(['command', 'notification'] as const)('is refused unsupported on a %s channel', (purpose) => {
        const { messages } = createSenderPage();

        expect(() => messages.room({ ...LIVE_POSES, purpose, publication: undefined, onNoneKept: () => {} }))
            .toThrow(refusing('unsupported'));
    });

    it('is refused when it is no function', () => {
        const { messages } = createSenderPage();
        const define = messages.room as (definition: object) => ReturnType<EdgeOrderPage['messages']['room']>;

        expect(() => define({ ...LIVE_POSES, onNoneKept: 'callback' })).toThrow(refusing('invalid-none-kept-handler'));
    });
});

function createSenderPage(): EdgeOrderPage {
    return createEdgeOrderPage({ sessionId: 'sender', queueEngine: new InboxOutboxEngine() });
}

const REFUSED_CHANNEL: ALNackRefusedChannel = {
    groupRef: EDGE_ORDER_TEST_ROOM,
    topicId: 'room.live',
    typeId: 'pose',
    origins: [{ peerId: 'sender', lateByMs: 110 }]
};

function toReport(fields: Partial<ALNoneKeptReport> = {}): ALNoneKeptReport {
    return {
        msgId: 'value-1',
        fromPeerId: 'receiver',
        toPeerId: 'sender',
        logicalRecipientPeerId: 'receiver',
        originPeerId: 'sender',
        reason: 'none-kept',
        observedAtEpochMs: 1_760_000_000_000,
        refusedChannel: REFUSED_CHANNEL,
        proof: null,
        ...fields
    };
}

function refusing(code: string) {
    return expect.objectContaining({ issues: [expect.objectContaining({ path: '$.onNoneKept', code })] });
}
