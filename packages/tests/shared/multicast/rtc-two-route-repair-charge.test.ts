import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage, newALRepairControlMessage } from '@shared/al-contracts/al-control.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { AL_OUTBOUND_WORK_LEASE_MS } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { toALOutboundRepairRequesterKey } from '@shared/alm/outbound/to-al-outbound-effect-id.ts';

import { advanceUntil, drainUntil } from '../advance-until.ts';
import { toAcceptedLayout, toPromotedLayout, type RoomLayout } from './rtc-layout-mesh-fixture.ts';
import { ORIGIN_ROOM, type RtcOriginOverlayFixture } from './rtc-origin-overlay-fixture.ts';
import { PUBLISH_ONLY } from './rtc-publication-proof-fixtures.ts';
import { createOriginRelayChain, type OriginRelayChain } from './rtc-relay-chain-test-support.ts';
import { GRANTS } from './rtc-relay-gap-chain-fixture.ts';

import { signTestALReceiptControl, toTestALNackPayload } from '../../al-control-test-payloads.ts';

/** The origin `a` linked to the member `c` directly and through the relay `r`, which is linked to `c` as well. */
const MEMBER_ON_TWO_ROUTES = { a: ['r', 'c'], r: ['a', 'c'], c: ['a', 'r'] } as const;

/** The origin `a` linked to the member `c` directly and through the relays `r` and `b`, each linked to `c` as well. */
const MEMBER_ON_THREE_ROUTES = { a: ['r', 'b', 'c'], r: ['a', 'c'], b: ['a', 'c'], c: ['a', 'r', 'b'] } as const;

/** Sent by the member itself, or carried by the relay `r` or `b` under the member's signature. */
type Route = 'direct' | 'via r' | 'via b';

/** A member's gap report, on one of its routes. */
interface GapReport {
    readonly route: Route;
    readonly requesterPeerId: 'c' | 'r';
    readonly gapRequestNumber: number;
}

/**
 * What one gap report left on the origin: the repair frames each member was sent, the budget its repair-attempt row
 * charges each, the exhaustions stated, and whether the message ended.
 */
interface RepairStep {
    readonly copies: { readonly c: number; readonly r: number; };
    readonly attempts: { readonly c: number; readonly r: number; };
    readonly exhaustedVerdicts: number;
    readonly ended: boolean;
}

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('an RTC origin whose member reports one gap directly and through a relay', () => {
    it('charges the member once for one request reported on both routes, and sends a repair copy to each requester', async () => {
        const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const repairsBefore = readRepairCopies(origin, missing);

        const outcomes = [
            await reportGap(chain, revealing, { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 1 }),
            await reportGap(chain, revealing, { route: 'via r', requesterPeerId: 'c', gapRequestNumber: 1 })
        ];
        await drainUntil(() => readRepairCopies(origin, missing).r > repairsBefore.r);

        expect(outcomes).toEqual(['committed', 'committed']);
        expect(await readRepairAttempts(origin, missing, 'c')).toBe(1);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 1, r: repairsBefore.r + 1 });
    });

    it('settles the member\'s fifth request skipped as exhausted after four requests on both routes spent the budget of four', async () => {
        const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const repairsBefore = readRepairCopies(origin, missing);
        const served = [1, 2, 3, 4].flatMap((gapRequestNumber): readonly GapReport[] => [
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber },
            { route: 'via r', requesterPeerId: 'c', gapRequestNumber }
        ]);
        const attemptsAfterEach: number[] = [];
        for (const gap of served) {
            const peerId = gap.route === 'direct' ? 'c' : 'r';
            const copiesBefore = readRepairCopies(origin, missing)[peerId];
            await reportGap(chain, revealing, gap);
            await drainUntil(() => readRepairCopies(origin, missing)[peerId] > copiesBefore);
            attemptsAfterEach.push(await readRepairAttempts(origin, missing, 'c'));
        }
        expect(attemptsAfterEach).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 4, r: repairsBefore.r + 4 });
        expect(readSkippedVerdicts(origin, missing)).toEqual([]);

        await reportGap(chain, revealing, { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 5 });
        await drainUntil(() => readSkippedVerdicts(origin, missing).length > 0);

        expect(readSkippedVerdicts(origin, missing)).toEqual([{
            kind: 'skipped',
            reason: 'repair-exhausted',
            detail: `The repair of ${missing.id.msgId} ran out of retransmits after 4 of 4.`
        }]);
        expect(readRepairCopies(origin, missing)).toEqual({ c: repairsBefore.c + 4, r: repairsBefore.r + 4 });
        expect(await readMessageEnded(origin, missing)).toBe(true);
    });
});

describe('an RTC origin whose two members each report one gap at the default repair budget', () => {
    // Breaks when a second member's request is charged to the first member's budget, when a member's four charged
    // requests write fewer than four frames, or when `repair-exhausted` is stated before its fifth (D681's default
    // of 4). D573's own condition, one attempt identity meeting a changed copy, is the two-route case above.
    it('writes one frame per charged request to its requester, and states repair-exhausted once, at the fifth request of a spent budget', async () => {
        const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const repairsBefore = readRepairCopies(origin, missing);
        const reports: readonly GapReport[] = [
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 1 },
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 2 },
            { route: 'direct', requesterPeerId: 'r', gapRequestNumber: 1 },
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 3 },
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 4 },
            { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 5 }
        ];
        const steps: RepairStep[] = [];
        for (const gap of reports) {
            const before = readRepairCopies(origin, missing)[gap.requesterPeerId];
            const exhaustedBefore = readSkippedVerdicts(origin, missing).length;
            expect(await reportGap(chain, revealing, gap)).toBe('committed');
            await drainUntil(() =>
                readRepairCopies(origin, missing)[gap.requesterPeerId] > before ||
                readSkippedVerdicts(origin, missing).length > exhaustedBefore
            );
            const copies = readRepairCopies(origin, missing);
            steps.push({
                copies: { c: copies.c - repairsBefore.c, r: copies.r - repairsBefore.r },
                attempts: {
                    c: await readRepairAttempts(origin, missing, 'c'),
                    r: await readRepairAttempts(origin, missing, 'r')
                },
                exhaustedVerdicts: readSkippedVerdicts(origin, missing).length,
                ended: await readMessageEnded(origin, missing)
            });
        }

        // The exhausting commit ends the message, and the end deletes its repair-attempt row.
        expect(steps).toEqual([
            { copies: { c: 1, r: 0 }, attempts: { c: 1, r: 0 }, exhaustedVerdicts: 0, ended: false },
            { copies: { c: 2, r: 0 }, attempts: { c: 2, r: 0 }, exhaustedVerdicts: 0, ended: false },
            { copies: { c: 2, r: 1 }, attempts: { c: 2, r: 1 }, exhaustedVerdicts: 0, ended: false },
            { copies: { c: 3, r: 1 }, attempts: { c: 3, r: 1 }, exhaustedVerdicts: 0, ended: false },
            { copies: { c: 4, r: 1 }, attempts: { c: 4, r: 1 }, exhaustedVerdicts: 0, ended: false },
            { copies: { c: 4, r: 1 }, attempts: { c: 0, r: 0 }, exhaustedVerdicts: 1, ended: true }
        ]);
        expect(readSkippedVerdicts(origin, missing)).toEqual([{
            kind: 'skipped',
            reason: 'repair-exhausted',
            detail: `The repair of ${missing.id.msgId} ran out of retransmits after 4 of 4.`
        }]);
    });
});

/** The origin's layout promoted so `a` reaches `c` directly, and a later one that routes `a` through `r` again. */
const PROMOTED_LAYOUT = toPromotedLayout({ a: ['c'], c: ['a', 'r'], r: ['c'] });
const RE_ROUTED_LAYOUT: RoomLayout = { tree: { a: ['r'], r: ['a', 'c'], c: ['a', 'r'] }, version: PROMOTED_LAYOUT.version + 1 };

/**
 * How a member asks for its missing message, and the layout the origin accepts before each later run of its hint:
 * `undefined` keeps the layout.
 */
interface HintReruns {
    readonly request: 'unnumbered retransmit' | 'numbered gap';
    readonly layoutsBeforeReruns: readonly (RoomLayout | undefined)[];
}

/** What the member's one request left on the origin once its hint ran again. */
interface HintRerunOutcome {
    /** The route of each repair copy the member was sent, in order. */
    readonly repairRoutes: readonly (readonly string[] | undefined)[];
    /** The send rows the message's sent row gained after the request. */
    readonly repairSendRows: number;
    readonly attempts: number;
    readonly reruns: number;
}

describe('an RTC origin whose member\'s one repair request runs its hint again after an expired lease', () => {
    // Breaks when a request is charged per execution of its hint rather than once (D573, D1107). A hint that runs again
    // after its owner died before releasing it (the lease expires, and the timeout sweep claims it again) re-plans the
    // copy from the current layout. An un-numbered `retransmit` request has no number its requester's count covers, so
    // only a send of its attempt in the message's sent row tells the re-execution from a first one, whatever copy the
    // new layout plans.
    it('charges an un-numbered request once, and writes the re-planned copy, across a layout change', async () => {
        expect(await rerunRepairHint({ request: 'unnumbered retransmit', layoutsBeforeReruns: [PROMOTED_LAYOUT] })).toEqual({
            repairRoutes: [['a', 'r', 'c'], ['a', 'c']],
            repairSendRows: 2,
            attempts: 1,
            reruns: 1
        });
    });

    it('charges an un-numbered request once, and writes no second copy, in the same layout', async () => {
        expect(await rerunRepairHint({ request: 'unnumbered retransmit', layoutsBeforeReruns: [undefined] })).toEqual({
            repairRoutes: [['a', 'r', 'c']],
            repairSendRows: 1,
            attempts: 1,
            reruns: 1
        });
    });

    it('charges a numbered gap request once, and writes the re-planned copy, across a layout change', async () => {
        expect(await rerunRepairHint({ request: 'numbered gap', layoutsBeforeReruns: [PROMOTED_LAYOUT] })).toEqual({
            repairRoutes: [['a', 'r', 'c'], ['a', 'c']],
            repairSendRows: 2,
            attempts: 1,
            reruns: 1
        });
    });
});

describe('an RTC origin whose member\'s one repair request runs its hint again across two layout changes', () => {
    // Breaks when an attempt writes past two plans' sends (D1107, the maintainer's cap): each run across a changed
    // layout plans a copy no earlier run sent, so without the cap a request draws an uncharged frame and send row per
    // run of its hint, up to the work row's 20 attempts. The third distinct copy is neither sent nor charged; the
    // receiver's next renewal, which is charged, covers the gap. A numbered request is capped the same way.
    it('writes no third distinct copy of an un-numbered request, and charges it once', async () => {
        const layoutsBeforeReruns = [PROMOTED_LAYOUT, RE_ROUTED_LAYOUT];
        expect(await rerunRepairHint({ request: 'unnumbered retransmit', layoutsBeforeReruns })).toEqual({
            repairRoutes: [['a', 'r', 'c'], ['a', 'c']],
            repairSendRows: 2,
            attempts: 1,
            reruns: 2
        });
    });

    it('writes no third distinct copy of a numbered gap request, and charges it once', async () => {
        const layoutsBeforeReruns = [PROMOTED_LAYOUT, RE_ROUTED_LAYOUT];
        expect(await rerunRepairHint({ request: 'numbered gap', layoutsBeforeReruns })).toEqual({
            repairRoutes: [['a', 'r', 'c'], ['a', 'c']],
            repairSendRows: 2,
            attempts: 1,
            reruns: 2
        });
    });
});

describe('an RTC origin whose member reports one gap on three routes', () => {
    // Breaks when the cap on a hint's re-plans counts another route's frame (D1107, the maintainer's second ruling):
    // each route's report of one numbered request is its own hint, under one attempt identity, and each route draws its
    // own frame, as on `main` and as R10 question C's "Serve each route" has it. No hint fails and no layout changes,
    // so no copy is a re-plan, whichever route reports first.
    it.each<readonly Route[]>([
        ['direct', 'via r', 'via b'],
        ['via r', 'via b', 'direct'],
        ['via b', 'direct', 'via r']
    ])('sends a frame on each route, reported in the order %s, %s, %s, and charges the request once', async (...order) => {
        const chain = await createOriginRelayChain({ ...GRANTS, b: PUBLISH_ONLY }, ['a', 'r', 'b', 'c'], MEMBER_ON_THREE_ROUTES);
        const { origin } = chain;
        const [missing, revealing] = await publishUnfrozenFrames(origin);
        const copiesBefore = readRouteCopies(origin, missing);
        const sendRowsBefore = await readSendRows(origin, missing);

        for (const route of order) {
            expect(await reportGap(chain, revealing, { route, requesterPeerId: 'c', gapRequestNumber: 1 })).toBe('committed');
            await drainUntil(() => false, 40);
        }

        const copies = readRouteCopies(origin, missing);
        expect({
            copies: { c: copies.c - copiesBefore.c, r: copies.r - copiesBefore.r, b: copies.b - copiesBefore.b },
            sendRows: await readSendRows(origin, missing) - sendRowsBefore,
            attempts: await readRepairAttempts(origin, missing, 'c')
        }).toEqual({ copies: { c: 1, r: 1, b: 1 }, sendRows: 3, attempts: 1 });
    });
});

describe('an RTC origin whose member reports one gap on two routes, and whose direct hint runs again', () => {
    // Breaks when the cap counts the relayed route's frame against the direct hint's one re-plan (D1107): the relayed
    // report's frame and the direct report's first frame are each their route's first plan, so the direct hint, run again
    // after an expired lease across a layout change, still sends its one re-planned copy. A second re-plan of the same
    // hint is capped.
    it('sends the direct hint\'s one re-planned copy', async () => {
        expect(await rerunDirectHintBesideRelayedRoute([PROMOTED_LAYOUT])).toEqual({
            memberRoutes: [['a', 'r', 'c'], ['a', 'c']],
            relayCopies: 1,
            sendRows: 3,
            attempts: 1
        });
    });

    it('sends no second re-planned copy of the direct hint', async () => {
        expect(await rerunDirectHintBesideRelayedRoute([PROMOTED_LAYOUT, RE_ROUTED_LAYOUT])).toEqual({
            memberRoutes: [['a', 'r', 'c'], ['a', 'c']],
            relayCopies: 1,
            sendRows: 3,
            attempts: 1
        });
    });
});

/** What the member's one request, reported directly and through `r`, left on the origin once its direct hint ran again. */
interface TwoRouteRerunOutcome {
    /** The route of each repair copy the member was sent directly, in order. */
    readonly memberRoutes: readonly (readonly string[] | undefined)[];
    readonly relayCopies: number;
    readonly sendRows: number;
    readonly attempts: number;
}

/**
 * The member `c` reports seq 2 through `r`, whose hint completes, then directly: the direct hint's release is lost once per
 * entry of `layoutsBeforeReruns`, so the sweep runs it again past its lease, each time after the origin accepts that
 * entry's layout.
 */
async function rerunDirectHintBesideRelayedRoute(layoutsBeforeReruns: readonly RoomLayout[]): Promise<TwoRouteRerunOutcome> {
    const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
    const { origin } = chain;
    const [missing, revealing] = await publishUnfrozenFrames(origin);
    const copiesBefore = readRepairCopies(origin, missing);
    const sendRowsBefore = await readSendRows(origin, missing);
    expect(await reportGap(chain, revealing, { route: 'via r', requesterPeerId: 'c', gapRequestNumber: 1 })).toBe('committed');
    await drainUntil(() => readRepairCopies(origin, missing).r > copiesBefore.r);
    await drainUntil(() => false, 20);

    const readHintRuns = dropRepairHintReleases(origin, layoutsBeforeReruns.length);
    expect(await reportGap(chain, revealing, { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 1 })).toBe('committed');
    await drainUntil(() => readRepairCopies(origin, missing).c > copiesBefore.c && readHintRuns() > 0);
    for (const [rerun, layout] of layoutsBeforeReruns.entries()) {
        const accepted = toAcceptedLayout(chain.snapshot, layout, 'a');
        origin.groups.accept('room', accepted.snapshot);
        origin.acceptOverlay(accepted.overlay);
        await advanceUntil(() => readHintRuns() > rerun + 1, 1_000, AL_OUTBOUND_WORK_LEASE_MS / 1_000 + 10);
        await drainUntil(() => false, 20);
    }

    const memberCopies = origin.channels.c!.sent.filter((copy) => copy.id.msgId === missing.id.msgId).slice(copiesBefore.c);
    return {
        memberRoutes: memberCopies.map((copy) => copy.diagnostics?.visitedPeerIds),
        relayCopies: readRepairCopies(origin, missing).r - copiesBefore.r,
        sendRows: await readSendRows(origin, missing) - sendRowsBefore,
        attempts: await readRepairAttempts(origin, missing, 'c')
    };
}

/**
 * The member `c` asks once for seq 2. The release of each of the hint's first runs is lost, one per entry of
 * `layoutsBeforeReruns`, so the sweep runs the hint again past its lease, each time after the origin accepts that
 * entry's layout.
 */
async function rerunRepairHint({ request, layoutsBeforeReruns }: HintReruns): Promise<HintRerunOutcome> {
    const chain = await createOriginRelayChain(GRANTS, ['a', 'r', 'c'], MEMBER_ON_TWO_ROUTES);
    const { origin } = chain;
    const [missing, revealing] = await publishUnfrozenFrames(origin);
    const copiesBefore = readRepairCopies(origin, missing).c;
    const sendRowsBefore = await readSendRows(origin, missing);
    const readHintRuns = dropRepairHintReleases(origin, layoutsBeforeReruns.length);

    const outcome = request === 'unnumbered retransmit'
        ? await requestRetransmit(origin, missing)
        : await reportGap(chain, revealing, { route: 'direct', requesterPeerId: 'c', gapRequestNumber: 1 });
    expect(outcome).toBe('committed');
    await drainUntil(() => readRepairCopies(origin, missing).c > copiesBefore && readHintRuns() > 0);
    expect(await readRepairAttempts(origin, missing, 'c')).toBe(1);

    for (const [rerun, layout] of layoutsBeforeReruns.entries()) {
        if (layout !== undefined) {
            const accepted = toAcceptedLayout(chain.snapshot, layout, 'a');
            origin.groups.accept('room', accepted.snapshot);
            origin.acceptOverlay(accepted.overlay);
        }
        await advanceUntil(() => readHintRuns() > rerun + 1, 1_000, AL_OUTBOUND_WORK_LEASE_MS / 1_000 + 10);
        await drainUntil(() => false, 20);
    }

    const repairCopies = origin.channels.c!.sent.filter((copy) => copy.id.msgId === missing.id.msgId).slice(copiesBefore);
    return {
        repairRoutes: repairCopies.map((copy) => copy.diagnostics?.visitedPeerIds),
        repairSendRows: await readSendRows(origin, missing) - sendRowsBefore,
        attempts: await readRepairAttempts(origin, missing, 'c'),
        reruns: readHintRuns() - 1
    };
}

/** The member's gap NACK for seq 2 revealed by seq 3: its own, or a relay's copy carrying the member's signature. */
async function reportGap(chain: OriginRelayChain, revealing: ALMessage, { route, requesterPeerId, gapRequestNumber }: GapReport): Promise<string> {
    const fromPeerId = route === 'direct' ? requesterPeerId : route === 'via r' ? 'r' : 'b';
    const nack = {
        type: 'nack',
        payload: toTestALNackPayload({
            msgId: revealing.id.msgId,
            fromPeerId,
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: requesterPeerId,
            reason: 'gap',
            orderingKey: toALOrderingTrackKey(revealing),
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }],
            gapRequestNumber,
            observedAtEpochMs: Date.now()
        })
    } as const;
    const payload = route === 'direct' ? nack.payload : (await signTestALReceiptControl(chain.keys[requesterPeerId]!, nack)).payload;
    const result = await chain.origin.manager.acceptControlMessage(newALNackControlMessage(
        { v: 4, msgId: `gap-${fromPeerId}-${requesterPeerId}-${gapRequestNumber}`, ts: Date.now(), senderId: fromPeerId, traceId: revealing.id.traceId },
        payload
    ));
    return result.kind;
}

/** The member `c`'s request to resend `message`, as a receiver that misses a child it owns sends one: no range, no number. */
async function requestRetransmit(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<string> {
    const result = await origin.manager.acceptControlMessage(newALRepairControlMessage(
        { v: 4, msgId: 'retransmit-c', ts: Date.now(), senderId: 'c', traceId: message.id.traceId },
        { msgId: message.id.msgId, fromPeerId: 'c', toPeerId: 'a', reason: 'retransmit', observedAtEpochMs: Date.now() }
    ));
    return result.kind;
}

/**
 * The origin's work queue loses the first `count` releases that name a repair hint, as an owner that committed the
 * hint's dispatch and died before its release does: the row stays reserved until its lease expires, and the sweep runs
 * the hint again. Returns a reader of the hint's runs so far, as the releases that named it, lost or not.
 */
function dropRepairHintReleases(origin: RtcOriginOverlayFixture, count: number): () => number {
    const { workQueue } = origin.resources;
    const release = workQueue.releaseEntries.bind(workQueue);
    let runs = 0;
    vi.spyOn(workQueue, 'releaseEntries').mockImplementation(async (releases) => {
        const isHint = (candidate: (typeof releases)[number]) => JSON.stringify(candidate.entry.key).includes('repair-hint');
        if (!releases.some(isHint)) {
            return await release(releases);
        }
        runs++;
        return await release(runs > count ? releases : releases.filter((candidate) => !isHint(candidate)));
    });
    return () => runs;
}

/** The origin's seq 2 and 3 of a room broadcast that asks for no receipt and froze no audience. */
async function publishUnfrozenFrames(origin: RtcOriginOverlayFixture): Promise<readonly [ALMessage, ALMessage]> {
    const frames = [toUnfrozenFrame(2), toUnfrozenFrame(3)] as const;
    for (const frame of frames) {
        const sentBeforeFrame = origin.channels.r!.sent.length;
        expect((await origin.manager.enqueueLegIfAbsent(frame, 'hold')).verdict.kind).toBe('admitted');
        await drainUntil(() => origin.channels.r!.sent.length > sentBeforeFrame);
    }
    return frames;
}

function toUnfrozenFrame(seq: number): ALMessage {
    return newALBroadcastMessage({
        scope: 'room',
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: `two-route-${seq}`, contextId: ORIGIN_ROOM.groupId },
        typeId: 'room.chat.v1',
        resource: { text: `two route ${seq}` },
        options: {
            groupRef: ORIGIN_ROOM,
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            ordering: { orderingKey: 'chat', epoch: 1, seq }
        }
    });
}

function readRepairCopies(origin: RtcOriginOverlayFixture, message: ALMessage): { readonly c: number; readonly r: number; } {
    const count = (peerId: string) => origin.channels[peerId]!.sent.filter((copy) => copy.id.msgId === message.id.msgId).length;
    return { c: count('c'), r: count('r') };
}

/** The copies of `message` the origin sent each of the member `c` and the relays `r` and `b`. */
function readRouteCopies(origin: RtcOriginOverlayFixture, message: ALMessage): { readonly c: number; readonly r: number; readonly b: number; } {
    const count = (peerId: string) => origin.channels[peerId]!.sent.filter((copy) => copy.id.msgId === message.id.msgId).length;
    return { c: count('c'), r: count('r'), b: count('b') };
}

function readSkippedVerdicts(
    origin: RtcOriginOverlayFixture,
    message: ALMessage
): readonly ALDeliveryAdmissionVerdict[] {
    return origin.settlements.flatMap((settlement) =>
        settlement.kind === 'admission' && settlement.msgId === message.id.msgId && settlement.verdict.kind === 'skipped'
            ? [settlement.verdict]
            : []
    );
}

/** The attempts the origin's repair-attempt row charges `requesterPeerId`, from whichever pair holds the send. */
async function readRepairAttempts(origin: RtcOriginOverlayFixture, message: ALMessage, requesterPeerId: string): Promise<number> {
    const read = {
        msg: message,
        planner: (planned: ALMessage) => ({ msg: planned, dropReasonCode: undefined, lane: 'volatile' as const, preparedMessages: [] }),
        observedCanonicalEntry: undefined,
        intent: 'enqueue' as const,
        stampsAppliedSupersedence: false
    };
    const requesterKey = toALOutboundRepairRequesterKey({ requestedByPeerId: requesterPeerId });
    for (const store of [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore]) {
        const attempt = store === undefined ? undefined : (await store.readOutgoingMessage(read)).repairAttempt;
        if (attempt !== undefined) {
            return attempt.attemptsByRequester[requesterKey] ?? 0;
        }
    }
    return 0;
}

/** The send rows the message's sent row names, in whichever pair holds it. */
async function readSendRows(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<number> {
    for (const store of [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore]) {
        const stored = store === undefined ? undefined : await store.readStoredMessage(message.id.msgId);
        if (stored !== undefined) {
            return stored.sendEffectIds.length;
        }
    }
    return 0;
}

/** Whether the origin ended the message, in whichever pair holds it. */
async function readMessageEnded(origin: RtcOriginOverlayFixture, message: ALMessage): Promise<boolean> {
    for (const store of [origin.resources.admissionStore, origin.resources.volatileStores?.admissionStore]) {
        const stored = store === undefined ? undefined : await store.readStoredMessage(message.id.msgId);
        if (stored !== undefined) {
            return stored.ended;
        }
    }
    return false;
}
