import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';

import { SimulatedWebSocket } from '../../native-websocket-fixture.ts';
import {
    createCapacityService,
    dispatchFrame,
    readNacks,
    toMessage,
    TWO_FRAME_LIMITS
} from './socket-ingress-capacity-fixture.ts';

describe('the NACK the WS server answers a capacity refusal with', () => {
    it('writes at most ten a second to one connection and counts the rest as withheld', async () => {
        const fixture = await createCapacityService({});

        for (let index = 0; index < 15; index += 1) {
            await dispatchFrame(fixture, toOverKeyMessage(`refused-${index}`));
        }

        expect(readNacks(fixture.socket).map(({ msgId }) => msgId)).toEqual(
            Array.from({ length: 10 }, (_, index) => `refused-${index}`)
        );
        expect(fixture.counts.getCounts().refused.idLength).toBe(15);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 10, withheld: 5, unaddressed: 0 });

        fixture.clock.epochMs += 99;
        await dispatchFrame(fixture, toOverKeyMessage('refused-at-99-ms'));
        fixture.clock.epochMs += 1;
        await dispatchFrame(fixture, toOverKeyMessage('refused-at-100-ms'));

        expect(readNacks(fixture.socket).map(({ msgId }) => msgId).slice(10)).toEqual(['refused-at-100-ms']);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 11, withheld: 6, unaddressed: 0 });
    });

    it('answers no refusal on a closing connection, and writes no row for it, even with a cluster publisher installed', async () => {
        const fixture = await createCapacityService({ limits: TWO_FRAME_LIMITS });
        let publications = 0;
        fixture.service.onOutboxClusterPublishDo(async () => {
            publications += 1;
        });
        await dispatchFrame(fixture, toMessage('first'));
        await dispatchFrame(fixture, toMessage('second'));
        // The socket is closing: its close event has not reached the server yet.
        fixture.socket.readyState = SimulatedWebSocket.CLOSED;

        await dispatchFrame(fixture, toMessage('refused-frame'));

        expect(fixture.counts.getCounts().refused.frameRate).toBe(1);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 0, withheld: 0, unaddressed: 1 });
        expect(readNacks(fixture.socket)).toEqual([]);
        expect(await fixture.outbound.workQueue.getAllKeys()).toEqual([]);
        expect(fixture.outbound.data.size).toBe(0);
        expect(publications).toBe(0);
    });

    it('writes no row and spends no budget for a peer whose connection is open but whose socket the server cannot find', async () => {
        const reachable = { value: false };
        const fixture = await createCapacityService({
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: (peerId) => reachable.value ? [{ peerId, connectionId: peerId }] : []
            }
        });
        let publications = 0;
        fixture.service.onOutboxClusterPublishDo(async () => {
            publications += 1;
        });

        for (let index = 0; index < 15; index += 1) {
            await dispatchFrame(fixture, toOverKeyMessage(`unreachable-${index}`));
        }

        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 0, withheld: 0, unaddressed: 15 });
        expect(readNacks(fixture.socket)).toEqual([]);
        expect(await fixture.outbound.workQueue.getAllKeys()).toEqual([]);
        expect(fixture.outbound.data.size).toBe(0);
        expect(publications).toBe(0);
        reachable.value = true;
        for (let index = 0; index < 10; index += 1) {
            await dispatchFrame(fixture, toOverKeyMessage(`reachable-${index}`));
        }
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 10, withheld: 0, unaddressed: 15 });
    });

    it('spends no budget on a NACK it cannot build', async () => {
        const fixture = await createCapacityService({});

        for (let index = 0; index < 15; index += 1) {
            await dispatchFrame(fixture, toMessage(`${index}-`.padEnd(AL_MESSAGE_RESOURCE_LIMITS.payloadBytes, 'm')));
        }
        for (let index = 0; index < 10; index += 1) {
            await dispatchFrame(fixture, toOverKeyMessage(`buildable-${index}`));
        }

        expect(fixture.counts.getCounts().refused.idLength).toBe(25);
        expect(fixture.counts.getCounts().refusalNacks).toEqual({ sent: 10, withheld: 0, unaddressed: 15 });
        expect(readNacks(fixture.socket).map(({ msgId }) => msgId)).toEqual(
            Array.from({ length: 10 }, (_, index) => `buildable-${index}`)
        );
    });
});

/** A send the id rule refuses whatever the buckets hold: its semantic key is one character over the limit. */
function toOverKeyMessage(msgId: string): ALMessage {
    return {
        ...toMessage(msgId),
        qos: { dedup: { algo: 'semantic-key', opts: { windowMs: 60_000, semanticKey: 'k'.repeat(129) } } }
    };
}
