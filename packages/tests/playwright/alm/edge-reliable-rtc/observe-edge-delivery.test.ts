import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    EDGE_DELIVERY_CONFIRMATION_TYPE_IDS,
    EDGE_DELIVERY_COPY_TYPE_IDS,
    EDGE_TRIAL_DATA_TYPE_ID
} from '../../../../../tests/playwright/alm/edge-reliable-rtc/edge-trial-contract.ts';
import { ObservedEdgeDelivery } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/observe-edge-delivery.ts';
import type { EdgeProductCopy } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/way-product.ts';

const NOW_MS = 50_000;
const ADMITTED = { kind: 'admitted', durable: false, queuedAttempts: 1 } as const;
const NO_ROUTE = { kind: 'unroutable', reason: 'no-route', detail: 'nobody to b' } as const;
const CIRCUIT_OPEN = { ...NO_ROUTE, reason: 'circuit-open' } as const;

function createMessage(typeId: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: NOW_MS,
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'feed', contextId: 'room' },
        groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
        typeId,
        resource: {}
    });
}

/** The product's classes as far as they are observed, with answers that the test sets. */
function createProduct() {
    const endsAtMs = new Map<string, number>([['m', NOW_MS + 16_500]]);
    const due: string[] = ['m'];
    const reads: string[] = [];
    const verdicts: ALOutboundEnqueueResult['verdict'][] = [];
    const answer = async (message: ALMessage): Promise<ALOutboundEnqueueResult> => ({
        verdict: verdicts.shift()!,
        message,
        entries: [],
        trackedReceiptAlgo: 'none'
    });
    class Delivery {
        async admitSend(message: ALMessage, _carrierGap: string): Promise<ALOutboundEnqueueResult | undefined> {
            return verdicts.length === 0 ? undefined : await answer(message);
        }
        toFrame({ number }: EdgeProductCopy): ALMessage {
            const frame = createMessage(EDGE_DELIVERY_COPY_TYPE_IDS[0]!);
            return { ...frame, id: { ...frame.id, msgId: `frame-${number}` } };
        }
    }
    class SenderLedger {
        acceptRefusal(_msgId: string, _copyNumber: number, _nowMs: number): void {}
        acceptDeparture(_copy: Pick<EdgeProductCopy, 'msgId' | 'number'>, _nowMs: number): boolean {
            return true;
        }
        takeDueWork(_readRoomSessionIds: (message: ALMessage) => ReadonlySet<string> | undefined, _nowMs: number) {
            return { copies: [], movedMsgIds: due };
        }
        readReceipt(msgId: string) {
            reads.push(msgId);
            return endsAtMs.has(msgId) ? { endsAtMs: endsAtMs.get(msgId) } : undefined;
        }
    }
    class Carrier {
        enqueueLegIfAbsent(message: ALMessage) {
            return answer(message);
        }
        enqueueUncharged(message: ALMessage) {
            return answer(message);
        }
        cancel(_frameId: string, _traceId: string) {
            return 'cancelled';
        }
    }
    class Submission {
        async submitConfirmationFrame(): Promise<void> {}
    }
    const product = {
        rtcDefaults: undefined,
        copyTypeIds: EDGE_DELIVERY_COPY_TYPE_IDS,
        confirmationTypeIds: EDGE_DELIVERY_CONFIRMATION_TYPE_IDS,
        delivery: Delivery,
        senderLedger: SenderLedger,
        carrier: Carrier,
        submission: Submission
    };
    return { product, endsAtMs, due, reads, verdicts, Delivery, SenderLedger, Carrier };
}

describe('what the trial notes of the product\'s edge delivery', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'], now: NOW_MS });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('tells a refused copy once with the carrier\'s verdict, and counts the first ones alone as refusals', async () => {
        const { product, verdicts, Delivery, SenderLedger, Carrier } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        const [delivery, ledger, carrier] = [new Delivery(), new SenderLedger(), new Carrier()];
        for (const [number, verdict] of [[1, NO_ROUTE], [2, CIRCUIT_OPEN]] as const) {
            verdicts.push(verdict);
            const result = await carrier.enqueueUncharged(delivery.toFrame({ msgId: 'm', number, recipients: ['b'] }));
            expect(result.verdict).toBe(verdict);
            ledger.acceptRefusal('m', number, NOW_MS);
            ledger.acceptRefusal('m', number, NOW_MS);
        }
        ledger.acceptRefusal('ended', 1, NOW_MS);

        const { refusedCopies, withdrawnCopies } = observed.readRecord();
        expect(refusedCopies).toEqual([
            { atMs: NOW_MS, msgId: 'm', number: 1, reason: '{"kind":"unroutable","reason":"no-route"}' },
            { atMs: NOW_MS, msgId: 'm', number: 2, reason: '{"kind":"unroutable","reason":"circuit-open"}' }
        ]);
        expect(withdrawnCopies).toEqual([]);
        expect(observed.refusals).toEqual({ '{"kind":"unroutable","reason":"no-route"}': 1 });
    });

    it('tells a copy that a newer one replaced from one that the carrier gave up, and neither as refused', async () => {
        const { product, verdicts, Delivery, SenderLedger, Carrier } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        const [delivery, ledger, carrier] = [new Delivery(), new SenderLedger(), new Carrier()];
        for (const number of [1, 2, 3]) {
            verdicts.push(ADMITTED);
            await carrier.enqueueUncharged(delivery.toFrame({ msgId: 'm', number, recipients: ['b'] }));
        }
        ledger.acceptDeparture({ msgId: 'm', number: 2 }, NOW_MS);
        expect([1, 2].map((number) => carrier.cancel(`frame-${number}`, 'trace'))).toEqual(['cancelled', 'cancelled']);
        carrier.cancel('a frame of another message', 'trace');
        [1, 2, 3].forEach((number) => ledger.acceptRefusal('m', number, NOW_MS));

        expect(observed.readRecord()).toMatchObject({
            refusedCopies: [],
            withdrawnCopies: [
                { atMs: NOW_MS, msgId: 'm', number: 1, by: 'newer-copy', hadLeft: false },
                { atMs: NOW_MS, msgId: 'm', number: 2, by: 'newer-copy', hadLeft: true },
                { atMs: NOW_MS, msgId: 'm', number: 3, by: 'carrier', hadLeft: false }
            ]
        });
        expect(observed.refusals).toEqual({});
    });

    it.each(
        [
            ['delivery', 'admitSend'],
            ['delivery', 'toFrame'],
            ['senderLedger', 'acceptRefusal'],
            ['senderLedger', 'acceptDeparture'],
            ['senderLedger', 'takeDueWork'],
            ['senderLedger', 'readReceipt'],
            ['carrier', 'enqueueLegIfAbsent'],
            ['carrier', 'enqueueUncharged'],
            ['carrier', 'cancel'],
            ['submission', 'submitConfirmationFrame']
        ] as const
    )('refuses a product whose %s has no %s, which would read as one never called', (owner, method) => {
        const { product } = createProduct();
        Reflect.deleteProperty(product[owner].prototype, method);

        expect(() => new ObservedEdgeDelivery(product)).toThrow(method);
    });

    it('counts a refused confirmation apart, and no frame of another type', async () => {
        const { product, verdicts, Carrier } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        verdicts.push(NO_ROUTE, NO_ROUTE);
        await new Carrier().enqueueUncharged(createMessage(EDGE_DELIVERY_CONFIRMATION_TYPE_IDS[1]!));
        await new Carrier().enqueueUncharged(createMessage('chat.message.v1'));

        expect([observed.refusals, observed.confirmationRefusals]).toEqual([{}, { '{"kind":"unroutable","reason":"no-route"}': 1 }]);
    });

    it('tells each copy after the first with whom it names and how many copies had left before it', () => {
        const { product, Delivery, SenderLedger } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        const [delivery, ledger] = [new Delivery(), new SenderLedger()];
        delivery.toFrame({ msgId: 'm', number: 1, recipients: ['b', 'c'] });
        delivery.toFrame({ msgId: 'm', number: 2, recipients: ['b', 'c'] });
        ledger.acceptDeparture({ msgId: 'm', number: 2 }, NOW_MS);
        delivery.toFrame({ msgId: 'm', number: 3, recipients: ['c'] });

        expect(observed.resends).toEqual([
            { atMs: NOW_MS, msgId: 'm', recipients: ['b', 'c'], departuresBefore: 0 },
            { atMs: NOW_MS, msgId: 'm', recipients: ['c'], departuresBefore: 1 }
        ]);
    });

    it('names the trial\'s messages that went today\'s way', async () => {
        const { product, verdicts, Delivery } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        const messages = [EDGE_TRIAL_DATA_TYPE_ID, 'chat.message.v1', EDGE_TRIAL_DATA_TYPE_ID].map(createMessage);
        for (const message of messages.slice(0, 2)) {
            expect(await new Delivery().admitSend(message, 'hold')).toBeUndefined();
        }
        verdicts.push(ADMITTED);
        await new Delivery().admitSend(messages[2]!, 'hold');

        expect(observed.readRecord().todaysWayMsgIds).toEqual([messages[0]!.id.msgId]);
    });

    it('tells by how much an end moved, since the page had stood still', () => {
        const { product, endsAtMs, SenderLedger } = createProduct();
        const observed = new ObservedEdgeDelivery(product);
        const ledger = new SenderLedger();
        ledger.acceptDeparture({ msgId: 'm', number: 1 }, NOW_MS);
        ledger.takeDueWork(() => undefined, NOW_MS);
        expect(observed.readRecord().movedEnds).toEqual([]);

        endsAtMs.set('m', NOW_MS + 20_000);
        ledger.takeDueWork(() => undefined, NOW_MS);
        expect(observed.readRecord().movedEnds).toEqual([{ msgId: 'm', byMs: 3_500 }]);
    });

    it('reads no message when nothing was due, as after most frames that arrive', () => {
        const { product, due, reads, SenderLedger } = createProduct();
        new ObservedEdgeDelivery(product);
        const ledger = new SenderLedger();
        ledger.acceptDeparture({ msgId: 'm', number: 1 }, NOW_MS);
        reads.length = 0;
        ledger.takeDueWork(() => undefined, NOW_MS);
        expect(reads).toEqual(['m']);

        due.length = 0;
        ledger.takeDueWork(() => undefined, NOW_MS);
        expect(reads).toEqual(['m']);
    });

    it('refuses a product whose frames have other names, which would seem to send none', () => {
        const { product } = createProduct();

        expect(() => new ObservedEdgeDelivery({ ...product, copyTypeIds: ['al.edge.copy.v2'] })).toThrow('al.edge.copy.v2');
    });
});
