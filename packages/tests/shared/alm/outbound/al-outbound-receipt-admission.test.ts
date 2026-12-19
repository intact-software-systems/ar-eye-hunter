import { Temporal } from '@js-temporal/polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTestALOutboundOrderingReportAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';

import {
    newALBroadcastMessage,
    newALRoute,
    type ALAckMode,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import type { ALOutboundAdmissionMutation } from '@shared/alm/outbound/admission/al-outbound-admission-mutations.ts';
import {
    toALOutboundRoomSentFloorKey,
    toALOutboundSentPositionKey
} from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import { decodeALOutboundTrackPositionRow } from '@shared/alm/outbound/admission/decode-al-outbound-track-position-row.ts';
import { decodeALOutboundRoomSentFloorRow } from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';

import { ORIGIN_ROOM } from '../../multicast/rtc-origin-overlay-fixture.ts';
import {
    createFirstServerReceipt,
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createServerReceipt,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    readOutboundTestAdmission,
    type SharedHeadCarrierStores
} from '../outbound-runtime-test-fixture.ts';

/** The browser session whose WS leg sends; the WS server names the recipients it routed each send to. */
const SESSION_ID = 'origin';
const WS_CLIENT_PLANNER = createWsClientMintingPlanner(SESSION_ID);

/** One commit the WS pair's store attempted: the mutations it carried and how it ended. */
interface RecordedCommit {
    readonly kinds: readonly ALOutboundAdmissionMutation['kind'][];
    readonly status: 'committed' | 'conflict' | 'expired';
}

interface ReceiptAdmissionFixture {
    readonly backend: ALAdmissionWorkBackend;
    readonly stores: SharedHeadCarrierStores;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    readonly commits: RecordedCommit[];
    /** Runs once, just before the WS pair's next commit: another writer landing between its read and its commit. */
    readonly beforeNextCommit: (() => Promise<void>)[];
    /** How many of the WS pair's next commits lose, as a commit whose fence moved does, writing nothing. */
    readonly lostCommits: { remaining: number; };
}

describe('the WS leg\'s ordering report admission on a head both carriers share', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('moves each recipient a report says the server sent to its sequence and stops the floor waiting on it', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first', 'second', 'third']);
        const trackKey = toALOrderingTrackKey(sends[2]!)!;
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([1, 2, 3]);

        expect(await fixture.ws.acceptServerControl(createServerOrderingReport(sends[2]!, ['a', 'b', 'c'], ['c'])))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.at(-1)).toEqual({
            kinds: ['set-sent-position', 'set-sent-position', 'set-room-sent-floor'],
            status: 'committed'
        });
        // c was dropped by the dequeue: the server sent it nothing.
        expect(await readSharedPositions(fixture, trackKey, ['a', 'b', 'c'])).toEqual({ a: 3, b: 3, c: undefined });
        // 1 and 2 are still on their way to an audience no report has named.
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([1, 2]);
    });

    it('keeps a recipient a later report already moved further, and the floor empties as each report lands', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first', 'second'], 'none');
        const trackKey = toALOrderingTrackKey(sends[0]!)!;
        await fixture.ws.acceptServerControl(createServerOrderingReport(sends[1]!, ['a']));
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([1]);

        await fixture.ws.acceptServerControl(createServerOrderingReport(sends[0]!, ['a', 'b']));

        expect(await readSharedPositions(fixture, trackKey, ['a', 'b'])).toEqual({ a: 2, b: 1 });
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([]);
    });

    it('re-reads the floor when the other carrier moved it between the report\'s read and its commit', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first', 'second']);
        const trackKey = toALOrderingTrackKey(sends[0]!)!;
        fixture.beforeNextCommit.push(() => commitRtcPairMint(fixture.stores, createRoomBroadcast('rtc-3', 'chat')));

        expect(await fixture.ws.acceptServerControl(createServerOrderingReport(sends[1]!, ['a'])))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.slice(-2).map((commit) => commit.status)).toEqual(['conflict', 'committed']);
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([1, 3]);
    });

    it('keeps the higher sent position when a later sequence\'s report commits between an earlier one\'s read and its commit', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first', 'second']);
        const trackKey = toALOrderingTrackKey(sends[0]!)!;
        // The later report is admitted by another runtime of the store: this runtime's own arrivals take turns.
        const otherRuntime = createTestALOutboundOrderingReportAdmission({
            ...fixture.stores.ws,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        });
        fixture.beforeNextCommit.push(async () => {
            expect(await otherRuntime.admit(createServerOrderingReport(sends[1]!, ['a']), Date.now()))
                .toEqual({ kind: 'committed' });
        });

        expect(await fixture.ws.acceptServerControl(createServerOrderingReport(sends[0]!, ['a'])))
            .toEqual({ kind: 'committed' });

        // The earlier report read `a` at 0 and would write 1; the sender fence makes it read `a` at 2 again.
        expect(await readSharedPositions(fixture, trackKey, ['a'])).toEqual({ a: 2 });
        expect(fixture.commits.slice(-3).map((commit) => commit.status)).toEqual(['committed', 'conflict', 'committed']);
    });

    it.each(['admitted', 'complete'] as const)('writes no shared-head row for a %s receipt: only the report names whom the server sent', async (phase) => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);
        const trackKey = toALOrderingTrackKey(send!)!;

        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase, expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.at(-1)).toEqual({ kinds: ['set-pending-ack'], status: 'committed' });
        expect(await readSharedPositions(fixture, trackKey, ['a', 'b'])).toEqual({ a: undefined, b: undefined });
        expect(await readPendingSeqs(fixture, trackKey)).toEqual([1]);
    });

    it('refuses the report of a send with no sequence, which holds no track', async () => {
        const fixture = createReceiptAdmissionFixture();
        const unsequenced = createRoomBroadcast('unsequenced', undefined);
        expect((await fixture.ws.enqueueIfAbsent(unsequenced)).message.ordering?.seq).toBeUndefined();
        const committed = fixture.commits.length;

        expect(
            await fixture.ws.acceptServerControl(createServerOrderingReport({
                ...unsequenced,
                ordering: { orderingKey: 'chat', seq: 1 }
            }, ['a', 'b']))
        ).toMatchObject({ kind: 'rejected' });

        expect(fixture.commits).toHaveLength(committed);
    });
});

describe('a server receipt and the end of its message', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it.each(
        [
            { phase: 'complete', confirmed: ['a', 'b'] },
            { phase: 'timed-out', confirmed: ['a'] }
        ] as const
    )('a $phase receipt ends the message: the row is marked and the repair count goes in its commit', async ({ phase, confirmed }) => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);

        expect(
            await fixture.ws.acceptServerControl(createServerReceipt({
                message: send!,
                phase,
                expectedRecipientPeerIds: ['a', 'b'],
                answer: {
                    controlMsgId: `receipt-${phase}`,
                    confirmedRecipientPeerIds: confirmed
                }
            }))
        ).toEqual({ kind: 'committed' });

        expect(fixture.commits.at(-1)).toEqual({
            kinds: ['set-pending-ack', 'end-sent-message', 'delete-repair-attempt'],
            status: 'committed'
        });
        expect((await fixture.stores.ws.admissionStore.readStoredMessage(send!.id.msgId))?.ended).toBe(true);
    });

    it('an admitted receipt that leaves a recipient unconfirmed leaves the message open', async () => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);

        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'admitted', expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });

        expect((await fixture.stores.ws.admissionStore.readStoredMessage(send!.id.msgId))?.ended).toBe(false);
    });

    it('a timed-out receipt that confirms nobody after the admitted one ends the message as it stands', async () => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);
        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'admitted', expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });

        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'timed-out', expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.at(-1)).toEqual({
            kinds: ['set-pending-ack', 'end-sent-message', 'delete-repair-attempt'],
            status: 'committed'
        });
        expect((await fixture.stores.ws.admissionStore.readStoredMessage(send!.id.msgId))?.ended).toBe(true);
        expect(
            await fixture.ws.acceptServerControl(createServerReceipt({
                message: send!,
                phase: 'timed-out',
                expectedRecipientPeerIds: ['a', 'b'],
                answer: {
                    controlMsgId: 'receipt-timed-out-again',
                    confirmedRecipientPeerIds: []
                }
            }))
        ).toEqual({ kind: 'rejected', reason: 'AL receipt names a message that has ended' });
    });

    it.each(['admitted', 'complete', 'timed-out'] as const)('a %s receipt after a terminal one is refused: the message has ended', async (phase) => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);
        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'timed-out', expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });
        const committed = fixture.commits.length;

        expect(
            await fixture.ws.acceptServerControl(createServerReceipt({
                message: send!,
                phase,
                expectedRecipientPeerIds: ['a', 'b'],
                answer: {
                    controlMsgId: `receipt-after-end-${phase}`,
                    confirmedRecipientPeerIds: ['a', 'b']
                }
            }))
        ).toEqual({ kind: 'rejected', reason: 'AL receipt names a message that has ended' });
        expect(fixture.commits).toHaveLength(committed);
    });
});

// A server control whose commit loses reads, decides and writes again in the same call, three attempts in all, and
// parks only once all three lost: the transport admission path's in-call retries.
describe('a server control\'s in-call attempts', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('commits a server receipt on its third in-call attempt when its first two commits lose, parking nothing', async () => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);
        const committed = fixture.commits.length;
        fixture.lostCommits.remaining = 2;

        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'admitted', expectedRecipientPeerIds: ['a', 'b'] })))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.slice(committed).map((commit) => commit.status)).toEqual(['conflict', 'conflict', 'committed']);
    });

    it('parks a server receipt only after all its in-call attempts lose their commits', async () => {
        const fixture = createReceiptAdmissionFixture();
        const [send] = await sendRoomBroadcasts(fixture, ['first']);
        const committed = fixture.commits.length;
        fixture.lostCommits.remaining = 3;

        expect(await fixture.ws.acceptServerControl(createFirstServerReceipt({ message: send!, phase: 'admitted', expectedRecipientPeerIds: ['a', 'b'] })))
            .toMatchObject({ kind: 'pending-control' });

        expect(fixture.commits.slice(committed).map((commit) => commit.status)).toEqual(['conflict', 'conflict', 'conflict']);
    });

    it('commits an ordering report on its third in-call attempt when its first two commits lose, parking nothing', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first']);
        const committed = fixture.commits.length;
        fixture.lostCommits.remaining = 2;

        expect(await fixture.ws.acceptServerControl(createServerOrderingReport(sends[0]!, ['a'])))
            .toEqual({ kind: 'committed' });

        expect(fixture.commits.slice(committed).map((commit) => commit.status)).toEqual(['conflict', 'conflict', 'committed']);
    });

    it('parks an ordering report only after all its in-call attempts lose their commits', async () => {
        const fixture = createReceiptAdmissionFixture();
        const sends = await sendRoomBroadcasts(fixture, ['first']);
        const committed = fixture.commits.length;
        fixture.lostCommits.remaining = 3;

        expect(await fixture.ws.acceptServerControl(createServerOrderingReport(sends[0]!, ['a'])))
            .toEqual({ kind: 'pending-control' });

        expect(fixture.commits.slice(committed).map((commit) => commit.status)).toEqual(['conflict', 'conflict', 'conflict']);
    });
});

function createReceiptAdmissionFixture(): ReceiptAdmissionFixture {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const commits: RecordedCommit[] = [];
    const beforeNextCommit: (() => Promise<void>)[] = [];
    const lostCommits = { remaining: 0 };
    const commitBundle = stores.ws.admissionStore.commitBundle.bind(stores.ws.admissionStore);
    vi.spyOn(stores.ws.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
        await beforeNextCommit.shift()?.();
        if (lostCommits.remaining > 0) {
            lostCommits.remaining -= 1;
            commits.push({ kinds: bundle.mutations.map((mutation) => mutation.kind), status: 'conflict' });
            return 'conflict';
        }
        const status = await commitBundle(bundle, observation);
        commits.push({ kinds: bundle.mutations.map((mutation) => mutation.kind), status });
        return status;
    });
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: WS_CLIENT_PLANNER,
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
    return { backend, stores, ws, commits, beforeNextCommit, lostCommits };
}

/** Each WS room broadcast admitted in order, as its minted copy: the WS leg records nobody, so each moves the floor. */
async function sendRoomBroadcasts(
    fixture: ReceiptAdmissionFixture,
    names: readonly string[],
    ack: ALAckMode = 'all-logical-recipients'
): Promise<readonly ALMessage[]> {
    const sent: ALMessage[] = [];
    for (const name of names) {
        const result = await fixture.ws.enqueueIfAbsent(createRoomBroadcast(name, 'chat', ack));
        expect(result.verdict.kind, result.reason).toBe('admitted');
        sent.push(result.message);
    }
    return sent;
}

/** A receipted send the RTC pair mints on the shared head and records nobody for, committed outside any runtime. */
async function commitRtcPairMint(stores: SharedHeadCarrierStores, message: ALMessage): Promise<void> {
    const bundle = await readOutboundTestAdmission({
        store: stores.rtc.admissionStore,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: WS_CLIENT_PLANNER
    });
    expect(await stores.rtc.admissionStore.commitBundle(bundle)).toBe('committed');
}

async function readSharedPositions(
    fixture: ReceiptAdmissionFixture,
    trackKey: string,
    recipientPeerIds: readonly string[]
): Promise<Readonly<Record<string, number | undefined>>> {
    const positions = await fixture.backend.readWithin((session) =>
        Promise.all(recipientPeerIds.map((recipientPeerId) =>
            session.read(
                toALOutboundSentPositionKey(fixture.stores.headNamespace, trackKey, recipientPeerId),
                decodeALOutboundTrackPositionRow
            )
        ))
    );
    return Object.fromEntries(recipientPeerIds.map((recipientPeerId, index) => [recipientPeerId, positions[index]?.seq]));
}

/** The sequences the track's room-wide floor still waits on a report for. */
async function readPendingSeqs(fixture: ReceiptAdmissionFixture, trackKey: string): Promise<readonly number[] | undefined> {
    const row = await fixture.backend.readWithin((session) =>
        session.read(
            toALOutboundRoomSentFloorKey(fixture.stores.headNamespace, trackKey),
            decodeALOutboundRoomSentFloorRow
        )
    );
    return row?.pendingReportSeqs.map((pending) => pending.seq);
}

/** A WS room broadcast with the receipt mode given, on the ordering key given or on none. */
function createRoomBroadcast(
    name: string,
    orderingKey: string | undefined,
    ack: ALAckMode = 'all-logical-recipients'
): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { name },
            options: {
                groupRef: ORIGIN_ROOM,
                ttlMs: 30_000,
                ack,
                ...(orderingKey === undefined ? {} : { ordering: { orderingKey } })
            }
        }
    );
}
