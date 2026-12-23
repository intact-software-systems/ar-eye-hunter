import {
    RELIC_PROTOCOL_VERSION,
    RELIC_TOPICS,
    RELIC_TYPES,
    type RelicCommand
} from '@ar-eye-hunter/relic-hunters/mod.ts';
import type {
    RallarMessageDeliveryOutcome,
    RallarMessageHandle,
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageChannel
} from '@ar-eye-hunter/shared-web/browser/rallar.ts';
import type { ALNackReason } from '@shared/al-contracts/al-control.ts';
import type { ALDeliveryFailure } from '@shared/alm/delivery/al-delivery-failure.ts';
import { createInitialALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { describe, expect, it, vi } from 'vitest';
import {
    RELIC_COMMAND_RECEIPT_WAIT_MS,
    sendRelicWsCommand
} from '../src/game/send-relic-ws-command.ts';

const COMMAND: RelicCommand = {
    protocolVersion: RELIC_PROTOCOL_VERSION,
    kind: 'start-expedition',
    gameId: 'room-42',
    username: 'Alice'
};

type RelicCommandFacade = Parameters<typeof sendRelicWsCommand>[0];

const ACKNOWLEDGED: RallarMessageDeliveryOutcome = {
    status: 'settled',
    lifecycle: {
        ...createInitialALDeliveryLifecycle({
            msgId: 'command-1',
            typeId: RELIC_TYPES.command,
            ackMode: 'receiver',
            receiptAlgo: 'receiver',
            expiresAtMs: undefined,
            submittedAtMs: 0
        }),
        state: 'acknowledged'
    }
};

describe('a Relic command to the server (D57 as applied, D72)', () => {
    it('sends on the command channel to the server peer and reports the end of its receipt', async () => {
        const { facade, roomDefinitions, sendWs, wait } = createFacadeDouble('default-qbox-server');

        const delivery = await sendRelicWsCommand(facade, 'room-42', COMMAND);

        expect(roomDefinitions).toEqual([{
            topicId: RELIC_TOPICS.command,
            typeId: RELIC_TYPES.command,
            purpose: 'command',
            access: 'members',
            roomId: 'room-42',
            durability: 'local-checkpoint',
            onStorageUnavailable: 'refuse'
        }]);
        expect(sendWs).toHaveBeenCalledWith(COMMAND, { peerId: 'default-qbox-server' });
        expect(wait).toHaveBeenCalledWith({ timeoutMs: RELIC_COMMAND_RECEIPT_WAIT_MS });
        expect(delivery).toEqual({ state: 'acknowledged', reason: undefined, unanswered: false });
    });

    it.each<[string, ALDeliveryFailure, boolean]>([
        ['used-up retries', { kind: 'receipt-exhausted', cause: 'budget' }, true],
        ['an elapsed deadline', { kind: 'expired' }, true],
        ['a server that refuses the sender', hopRefused('unauthorized'), false],
        ['a server that is out of step', hopRefused('resync-required'), false],
        ['a page with no connection to send on', { kind: 'unroutable', reason: 'no-route' }, false],
        ['a page that sends too fast', { kind: 'unroutable', reason: 'rate-limited' }, false]
    ])('says whether %s left the command without an answer', async (_case, failure, unanswered) => {
        const { lifecycle } = ACKNOWLEDGED;
        const { facade } = createFacadeDouble('default-qbox-server', {
            status: 'settled',
            lifecycle: { ...lifecycle, state: 'failed', evidence: { ...lifecycle.evidence, failure } }
        });

        expect(await sendRelicWsCommand(facade, 'room-42', COMMAND)).toMatchObject({ unanswered });
    });

    it('leaves a command without an answer when the wait for its receipt ends first', async () => {
        const { facade } = createFacadeDouble('default-qbox-server', {
            status: 'timeout',
            lifecycle: { ...ACKNOWLEDGED.lifecycle, state: 'transport-accepted' }
        });

        expect(await sendRelicWsCommand(facade, 'room-42', COMMAND)).toMatchObject({ unanswered: true });
    });

    it('sends nothing before the server id is known, so the runtime falls back to REST (C13)', async () => {
        const { facade, roomDefinitions } = createFacadeDouble(undefined);

        expect(await sendRelicWsCommand(facade, 'room-42', COMMAND)).toBeUndefined();
        expect(roomDefinitions).toEqual([]);
    });
});

function hopRefused(reason: ALNackReason): ALDeliveryFailure {
    return { kind: 'receipt-exhausted', cause: 'hop-refused', refusals: [{ peerId: 'default-qbox-server', reason }] };
}

function createFacadeDouble(serverPeerId: string | undefined, outcome = ACKNOWLEDGED) {
    const wait = vi.fn(async () => outcome);
    const handle: RallarMessageHandle = {
        msgId: ACKNOWLEDGED.lifecycle.msgId,
        typeId: ACKNOWLEDGED.lifecycle.typeId,
        lifecycle: () => ACKNOWLEDGED.lifecycle,
        onEvent: () => () => {},
        wait,
        cancel: () => {}
    };
    const sendWs = vi.fn(async () => handle);
    const roomDefinitions: RallarRoomMessageChannelDefinition[] = [];
    function room<T>(definition: RallarRoomMessageChannelDefinition): RallarTypedMessageChannel<T> {
        roomDefinitions.push(definition);
        return { send: unusedByACommand, sendRtc: unusedByACommand, sendWs, onRtc: unusedByACommand, onWs: unusedByACommand };
    }
    const unusedLane = { send: unusedByACommand, onMessage: unusedByACommand };
    const facade: RelicCommandFacade = {
        serverPeerId: () => serverPeerId,
        messages: { rtc: unusedLane, ws: unusedLane, channel: unusedByACommand, room }
    };
    return { facade, roomDefinitions, sendWs, wait };
}

function unusedByACommand(): never {
    throw new Error('A Relic command sends on the room channel\'s sendWs alone.');
}
