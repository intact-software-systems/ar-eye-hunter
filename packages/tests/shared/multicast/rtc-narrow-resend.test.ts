import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { NarrowResendSetting } from '@shared/alm/outbound/narrow-resend/narrow-resend-setting.ts';
import { RtcNarrowResends } from '@shared/multicast/narrow-resend/rtc-narrow-resends.ts';

import {
    acceptMeshLayout,
    createLayoutMesh,
    exchangeInto,
    LATE_PLACED_U_SESSION_IDS,
    toOpenEdgePeerIds,
    toPromotedLayout,
    type LayoutMesh,
    type SessionNextHops,
    type TransportCopy
} from './rtc-layout-mesh-fixture.ts';
import { createOriginSnapshot, ORIGIN_ROOM, useFakeClock } from './rtc-origin-overlay-fixture.ts';

const trial = vi.hoisted(() => ({ narrowResend: undefined as NarrowResendSetting | undefined }));

vi.mock('@shared/alm/outbound/narrow-resend/narrow-resend-setting.ts', () => ({
    get NARROW_RESEND() {
        return trial.narrowResend;
    }
}));

const M: NarrowResendSetting = { wait: undefined };
const M2: NarrowResendSetting = { wait: { initialMs: 500, minMs: 500, maxMs: 8_000, endsAfterMs: 8_000 } };
const SETTLE_MS = 12_000;
const EVERYBODY = ['b', 'c', 'd', 'u'];

const C_BELOW_B: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c'], c: ['b'], d: ['a'] };
const U_BELOW_C: SessionNextHops = { ...C_BELOW_B, c: ['b', 'u'], u: ['c'] };
/** Everybody but the newcomer next to everybody. */
const MESH: SessionNextHops = { a: ['b', 'd'], b: ['a', 'c', 'd'], c: ['b', 'd'], d: ['a', 'b', 'c'] };
const U_IN_MESH: SessionNextHops = { ...MESH, c: ['b', 'd', 'u'], u: ['c'] };

describe('the narrow resend of a room message that a newcomer misses', () => {
    useFakeClock();
    beforeEach(() => {
        trial.narrowResend = undefined;
    });

    it('as shipped, a newcomer below a confirmed relay gets no resend', async () => {
        const { mesh } = await sendBeforeUIsPlaced();

        expect(readDelivered(mesh, 'u')).toEqual([]);
        expect(readLastReceipt(mesh)).toMatchObject({ complete: false, unconfirmedRecipientPeerIds: ['u'] });
    }, 60_000);

    it.each([{ name: 'M', setting: M, atMs: 2_000 }, { name: 'M2', setting: M2, atMs: 500 }])(
        '$name: it gets the message once along one path, the receipt completes, and no other page gets a copy',
        async ({ setting, atMs }) => {
            trial.narrowResend = setting;
            const { mesh, sent, message, sentAtMs } = await sendBeforeUIsPlaced();

            expect(readDelivered(mesh, 'u')).toEqual([message.id.msgId]);
            expect(EVERYBODY.map((peerId) => readDelivered(mesh, peerId).length)).toEqual([1, 1, 1, 1]);
            const resends = sent.filter(({ message: { id } }) => id.resendsMsgId === message.id.msgId);
            expect(resends.map(({ fromPeerId, toPeerId }) => `${fromPeerId}>${toPeerId}`)).toEqual(['a>b', 'b>c', 'c>u']);
            expect(resends[0]!.carriedAtMs - sentAtMs).toBeGreaterThanOrEqual(atMs);
            expect(resends[0]!.carriedAtMs - sentAtMs).toBeLessThan(atMs + 400);
            expect(readLastReceipt(mesh)).toMatchObject({ complete: true, unconfirmedRecipientPeerIds: [] });
            expect(mesh.origin.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([]);
        },
        60_000
    );

    it('in a mesh, each resend goes one way to the one that is missing, whoever else it could go through', async () => {
        trial.narrowResend = M;
        const { sent, message, mesh } = await sendBeforeUIsPlaced({ before: MESH, after: U_IN_MESH, deafPeerId: 'u' });

        const resendIds = [...new Set(readResends(sent, message).map(({ message: { id } }) => id.msgId))];
        expect(resendIds).toHaveLength(3);
        for (const resendId of resendIds) {
            expect(readResends(sent, message).filter(({ message: { id } }) => id.msgId === resendId).map(toEdge))
                .toEqual(['a>b', 'b>c', 'c>u']);
        }
        expect(mesh.origin.settlements.filter(({ kind }) => kind === 'receipt-exhausted')).toEqual([
            expect.objectContaining({ msgId: message.id.msgId, unconfirmedPeerIds: ['u'] })
        ]);
    }, 60_000);

    it.each([{ heldForMs: 0 }, { heldForMs: 1_300 }])(
        'M2 resends 0.5, 1.5 and 3.5 s after the first copy left and ends 8 s after it, also when a full channel held that copy for $heldForMs ms',
        async ({ heldForMs }) => {
            trial.narrowResend = M2;
            const { sent, message, mesh } = await sendBeforeUIsPlaced({ before: MESH, after: U_IN_MESH, deafPeerId: 'u', heldForMs });

            const settlements = mesh.origin.settlements;
            const leftAtMs =
                settlements.find(({ kind, msgId, ...rest }) =>
                    kind === 'attempt-settled' && msgId === message.id.msgId && 'outcome' in rest && rest.outcome === 'sent'
                )!.atMs;
            const resendIds = new Set(readResends(sent, message).map(({ message: { id } }) => id.msgId));
            const triedAtMs = [...resendIds].map((resendId) => settlements.find(({ kind, msgId }) => kind === 'attempt-started' && msgId === resendId)!.atMs);
            const endedAtMs = settlements.find(({ kind }) => kind === 'receipt-exhausted')!.atMs;
            expect(leftAtMs - message.id.ts).toBeGreaterThanOrEqual(heldForMs);
            // The receipt looks for the copy once in each first window, so a held one starts it up to 0.5 s early, as today.
            const firstWaitMs = triedAtMs[0]! - leftAtMs;
            expect(firstWaitMs).toBeGreaterThan(heldForMs === 0 ? 450 : 0);
            expect(firstWaitMs).toBeLessThan(600);
            expect([...triedAtMs, endedAtMs].map((atMs) => Math.round((atMs - triedAtMs[0]!) / 500) / 2)).toEqual([0, 1, 3, 7.5]);
        },
        60_000
    );

    it.each(['cancel', 'hand-over'] as const)('goes out no more after the %s of its message', async (end) => {
        trial.narrowResend = M;
        const { sent, message, mesh } = await sendBeforeUIsPlaced({
            fillsChannels: true,
            endMessage: async (ending, message) => await endAtOrigin(ending, message, end)
        });

        expect(readResends(sent, message)).toEqual([]);
        expect(readDelivered(mesh, 'u')).toEqual([]);
    }, 60_000);

    it.each([
        { end: 'completes', setting: M, hearsAgainMs: 2_400, fullForMs: 2_400 },
        { end: 'completes', setting: M2, hearsAgainMs: 2_400, fullForMs: 2_400 },
        { end: 'runs out', setting: M, hearsAgainMs: undefined, fullForMs: 9_500 },
        { end: 'runs out', setting: M2, hearsAgainMs: undefined, fullForMs: 9_500 }
    ])('goes out no more once the receipt $end while it waits for a full channel ($setting)', async ({ setting, hearsAgainMs, fullForMs }) => {
        trial.narrowResend = setting;
        const ends: string[] = [];
        const { sent, message, freedAtMs } = await sendBeforeUIsPlaced({
            before: U_IN_MESH,
            after: U_IN_MESH,
            deafPeerId: 'u',
            hearsAgainMs,
            fillsChannels: true,
            fullForMs,
            endMessage: async ({ origin }) => {
                ends.push(
                    ...origin.settlements.filter((settlement) =>
                        settlement.kind === 'receipt-exhausted' ||
                        (settlement.kind === 'acknowledgement' && settlement.complete)
                    ).map(({ kind }) => kind)
                );
            }
        });

        expect(ends).toContain(hearsAgainMs === undefined ? 'receipt-exhausted' : 'acknowledgement');
        expect(readResends(sent, message).filter(({ carriedAtMs }) => carriedAtMs >= freedAtMs)).toEqual([]);
    }, 60_000);

    it.each(['cancel', 'hand-over'] as const)('is not made when the %s comes between the read of its message and its plan', async (end) => {
        trial.narrowResend = M;
        const planResend = RtcNarrowResends.prototype.toResend;
        const spy = vi.spyOn(RtcNarrowResends.prototype, 'toResend');
        onTestFinished(() => spy.mockRestore());
        const { sent, message } = await sendBeforeUIsPlaced({
            prepare: (mesh) => {
                spy.mockImplementationOnce(function (this: RtcNarrowResends, input) {
                    void endAtOrigin(mesh, input.msg, end);
                    return planResend.call(this, input);
                });
            }
        });

        expect(spy).toHaveBeenCalled();
        expect(readResends(sent, message)).toEqual([]);
    }, 60_000);

    it.each(
        [
            { kind: 'an ordered message', options: { ordering: { orderingKey: 'feed', seq: 1 } } },
            { kind: 'a value that a newer one replaces', options: { qos: { supersedence: { algo: 'latest-wins' } } } }
        ] as const
    )('leaves $kind to today\'s resend and its times, in M and M2', async ({ options }) => {
        const readTimes = async (setting: NarrowResendSetting | undefined) => {
            trial.narrowResend = setting;
            const { sent, message, mesh, sentAtMs } = await sendBeforeUIsPlaced({ options });
            expect(readResends(sent, message)).toEqual([]);
            const copies = sent.filter((copy) => toEdge(copy) === 'a>b' && copy.message.id.msgId === message.id.msgId);
            expect(copies.length).toBeGreaterThan(1);
            const end = mesh.origin.settlements.find(({ kind }) => kind === 'receipt-exhausted')!;
            return [...copies.map(({ carriedAtMs }) => carriedAtMs), end.atMs].map((atMs) => Math.round((atMs - sentAtMs) / 500));
        };
        const today = await readTimes(undefined);

        expect(await readTimes(M)).toEqual(today);
        expect(await readTimes(M2)).toEqual(today);
    }, 60_000);
});

async function endAtOrigin({ origin: { manager } }: LayoutMesh, { id }: ALMessage, end: 'cancel' | 'hand-over'): Promise<void> {
    await (end === 'cancel' ? manager.cancel(id.msgId, id.traceId) : manager.handOver(id.msgId));
}

interface SendBeforeUIsPlacedInput {
    readonly before?: SessionNextHops;
    readonly after?: SessionNextHops;
    /** Whose confirmations are lost. */
    readonly deafPeerId?: string;
    readonly options?: Partial<Parameters<typeof newALBroadcastMessage>[0]['options']>;
    /** How long after the newer layout the deaf peer is heard again; absent, never. */
    readonly hearsAgainMs?: number;
    readonly prepare?: (mesh: LayoutMesh) => void;
    /** How long a full channel of the origin keeps the first copy. */
    readonly heldForMs?: number;
    /** Every channel of the origin is full from after the first copy until `endMessage` ran. */
    readonly fillsChannels?: boolean;
    /** How long after the newer layout `endMessage` runs. */
    readonly fullForMs?: number;
    /** Runs while the first resend waits. */
    readonly endMessage?: (mesh: LayoutMesh, message: ALMessage) => Promise<void>;
}

async function sendBeforeUIsPlaced(input: SendBeforeUIsPlacedInput = {}) {
    const { before = C_BELOW_B, after = U_BELOW_C, deafPeerId, fillsChannels, fullForMs = 2_400, hearsAgainMs = fullForMs, endMessage } = input;
    const created = createLayoutMesh({
        snapshot: createOriginSnapshot(LATE_PLACED_U_SESSION_IDS, 4),
        initialTree: before,
        sessionIds: LATE_PLACED_U_SESSION_IDS,
        openEdgePeerIds: (sessionId) => toOpenEdgePeerIds(sessionId, [before, after]),
        copyBudget: 400
    });
    const edges = new Map(created.edges);
    const mesh = { ...created, edges };
    if (deafPeerId !== undefined) {
        edges.set(deafPeerId, []);
    }
    input.prepare?.(mesh);
    const sent: TransportCopy[] = [];
    const sentAtMs = Date.now();
    const { heldForMs = 0 } = input;
    const release = heldForMs === 0 ? undefined : fillOriginChannels(mesh);
    const { message, verdict } = await mesh.origin.manager.enqueueLegIfAbsent(createReceiverSend(input.options), 'hold');
    expect(verdict.kind).toBe('admitted');
    await exchangeInto(mesh, { totalMs: heldForMs, stepMs: 50, carried: sent });
    release?.();
    await exchangeInto(mesh, { totalMs: 200, stepMs: 50, carried: sent });
    for (const sessionId of LATE_PLACED_U_SESSION_IDS) {
        acceptMeshLayout(mesh, sessionId, toPromotedLayout(after));
    }
    const freeChannels = fillsChannels ? fillOriginChannels(mesh) : undefined;
    await exchangeInto(mesh, { totalMs: hearsAgainMs, stepMs: 50, carried: sent });
    if (deafPeerId !== undefined && input.hearsAgainMs !== undefined) {
        edges.set(deafPeerId, created.edges.get(deafPeerId)!);
    }
    await exchangeInto(mesh, { totalMs: fullForMs - hearsAgainMs, stepMs: 50, carried: sent });
    await endMessage?.(mesh, message);
    const freedAtMs = Date.now();
    freeChannels?.();
    await exchangeInto(mesh, { totalMs: SETTLE_MS, stepMs: 50, carried: sent });
    return { mesh, sent, message, sentAtMs, freedAtMs };
}

function fillOriginChannels(mesh: LayoutMesh): () => void {
    const healths = Object.values(mesh.origin.channels).map(({ channel }) => {
        const health = channel.readHealth();
        vi.mocked(channel.readHealth).mockReturnValue({ ...health, bufferedAmount: health.flowControl.highWatermarkBytes });
        return { channel, health };
    });
    return () => healths.forEach(({ channel, health }) => vi.mocked(channel.readHealth).mockReturnValue(health));
}

function readResends(sent: readonly TransportCopy[], { id: { msgId } }: ALMessage): readonly TransportCopy[] {
    return sent.filter(({ message: { id } }) => id.resendsMsgId === msgId);
}

function toEdge({ fromPeerId, toPeerId }: TransportCopy): string {
    return `${fromPeerId}>${toPeerId}`;
}

function readDelivered(mesh: LayoutMesh, peerId: string): readonly string[] {
    return mesh.peers.get(peerId)!.delivered.map(({ id }) => id.msgId);
}

function readLastReceipt(mesh: LayoutMesh) {
    return mesh.origin.settlements.findLast(({ kind }) => kind === 'acknowledgement');
}

function createReceiverSend(options: SendBeforeUIsPlacedInput['options'] = {}): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'feed-1', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            traceId: 'trace-feed-1',
            groupRef: ORIGIN_ROOM,
            recipientPeerIds: EVERYBODY,
            ...options
        }
    });
}
