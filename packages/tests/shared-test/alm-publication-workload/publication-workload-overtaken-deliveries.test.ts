import { describe, expect, it } from 'vitest';

import { computePublicationWorkloadOvertakenDeliveries } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-overtaken-deliveries.ts';
import type { PublicationWorkloadAdmission } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-admissions.ts';
import type { PublicationWorkloadLayoutEdges } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-routing-evidence.ts';
import type { PublicationWorkloadFrameTrace } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/resolve-publication-workload-frame-skips.ts';

const SENT_AT = 100_000;
const AGENTS = ['pub', 'a', 'b', 'c', 'd', 'e'];

/** Undirected edges, each written `x-y`. */
function toEdges(...pairs: readonly string[]): PublicationWorkloadLayoutEdges {
    const edges = new Map<string, Set<string>>();
    for (const [left, right] of pairs.map((pair) => pair.split('-'))) {
        edges.set(left, (edges.get(left) ?? new Set()).add(right));
        edges.set(right, (edges.get(right) ?? new Set()).add(left));
    }
    return edges;
}

/** pub -> a -> b -> c, pub -> d -> e. */
const TREE = toEdges('pub-a', 'a-b', 'b-c', 'pub-d', 'd-e');

interface AcceptedAt {
    readonly afterSendMs: number;
    readonly edges: PublicationWorkloadLayoutEdges | undefined;
    /** When the page logged that it has no accepted layout any more; it keeps this one until the next where absent. */
    readonly removedAfterMs?: number;
}

interface LoggedAdmission extends Omit<PublicationWorkloadAdmission, 'pageOrder'> {
    readonly msgId: string;
}

interface OvertakenCase {
    /** What every page accepted, unless `layoutsOf` names it. */
    readonly layouts: readonly AcceptedAt[];
    readonly layoutsOf: Readonly<Record<string, readonly AcceptedAt[]>>;
    /** The rows of the pages' admissions, by the message each is of. */
    readonly admissions: readonly LoggedAdmission[];
    readonly admissionLoggers: readonly string[];
    readonly arrivedAfterMs: Readonly<Record<string, number>>;
    readonly carrierOf: Readonly<Record<string, 'ws'>>;
    readonly missing: readonly string[];
    /** The publisher's newer frames each agent's page handed to its application. */
    readonly newerArrived: Readonly<Record<string, readonly string[]>>;
}

/** The page's refusal of the frame for the publisher's next one. */
function toRefusal(agentId: string, afterSendMs: number): LoggedAdmission {
    return {
        agentId,
        msgId: 'frame',
        carrier: 'rtc',
        atEpochMs: SENT_AT + afterSendMs,
        fromAgentId: 'above',
        outcome: 'rejected',
        supersededByMsgId: 'next frame',
        awaitedRoomVersion: false
    };
}

/** A row of the page's admission of the frame that is no refusal of it. */
function toAdmission(agentId: string, outcome: string, carrier = 'rtc'): LoggedAdmission {
    return {
        agentId,
        msgId: 'frame',
        carrier,
        fromAgentId: 'above',
        atEpochMs: SENT_AT + 1_000,
        outcome,
        supersededByMsgId: undefined,
        awaitedRoomVersion: false
    };
}

/** The page held the frame back until it knows the room's version, and takes a copy again later. */
function toWait(agentId: string, afterSendMs: number): LoggedAdmission {
    return { ...toAdmission(agentId, 'rejected'), atEpochMs: SENT_AT + afterSendMs, awaitedRoomVersion: true };
}

/** `b` refuses the frame 900 ms after its send, and `c` below it gets no copy. */
const BELOW_A_REFUSAL: OvertakenCase = {
    layouts: [{ afterSendMs: -60_000, edges: TREE }],
    layoutsOf: {},
    admissions: [toRefusal('b', 900)],
    admissionLoggers: AGENTS,
    arrivedAfterMs: { a: 20, d: 20, e: 40 },
    carrierOf: {},
    missing: ['b', 'c'],
    newerArrived: {}
};

/**
 * `b` holds the frame and the next one back until it knows the room's version, takes both in, and hands on the next one
 * alone, which reaches `c` too.
 */
const TAKEN_IN_AND_DROPPED = [
    toWait('b', 100),
    toNext(toWait('b', 600)),
    toTakenIn('b', 650),
    toNext(toTakenIn('b', 653))
];
const BELOW_A_DROPPED_FRAME: Partial<OvertakenCase> = {
    admissions: TAKEN_IN_AND_DROPPED,
    newerArrived: { b: ['next frame'], c: ['next frame'] }
};

function toTakenIn(agentId: string, afterSendMs: number): LoggedAdmission {
    return { ...toAdmission(agentId, 'committed'), atEpochMs: SENT_AT + afterSendMs };
}

function toNext(admission: LoggedAdmission): LoggedAdmission {
    return { ...admission, msgId: 'next frame' };
}

function overtaken(changes: Partial<OvertakenCase>): Readonly<Record<string, string>> {
    const { layouts, layoutsOf, admissions, admissionLoggers, arrivedAfterMs, carrierOf, missing, newerArrived } = { ...BELOW_A_REFUSAL, ...changes };
    const frame: PublicationWorkloadFrameTrace = {
        publisherAgentId: 'pub',
        msgId: 'frame',
        sentAtEpochMs: SENT_AT,
        newerMsgIds: new Set(['next frame', 'last frame']),
        handOnWithinMs: 500,
        expiresAtEpochMs: SENT_AT + 5_000,
        arrivals: new Map(
            Object.entries(arrivedAfterMs).map(([agentId, afterMs]) => [
                agentId,
                { atEpochMs: SENT_AT + afterMs, carrier: carrierOf[agentId] ?? 'rtc' }
            ])
        ),
        missingAgentIds: missing,
        newerArrivedMsgIds: new Map(Object.entries(newerArrived).map(([agentId, msgIds]) => [agentId, new Set(msgIds)]))
    };
    return Object.fromEntries(computePublicationWorkloadOvertakenDeliveries(frame, {
        admissionLoggingAgentIds: new Set(admissionLoggers),
        admissionsByMsgId: Map.groupBy(admissions.map((admission, pageOrder) => ({ ...admission, pageOrder })), ({ msgId }) => msgId),
        acceptedLayouts: new Map([...new Set([...AGENTS, ...Object.keys(layoutsOf)])].map((agentId) => [
            agentId,
            (layoutsOf[agentId] ?? layouts).map(({ afterSendMs, edges, removedAfterMs }) => ({
                acceptedAtEpochMs: SENT_AT + afterSendMs,
                removedAtEpochMs: removedAfterMs === undefined ? undefined : SENT_AT + removedAfterMs,
                neighborsByAgentId: edges
            }))
        ]))
    }));
}

describe('publication workload overtaken deliveries', () => {
    it('explains the subscriber that refused the frame, and each one below it that got no copy', () => {
        expect(overtaken({})).toEqual({ b: 'b', c: 'b' });
        expect(overtaken({ admissions: [toRefusal('a', 900)], arrivedAfterMs: { d: 20, e: 40 }, missing: ['a', 'b', 'c'] }))
            .toEqual({ a: 'a', b: 'a', c: 'a' });
    });

    it('explains nothing without a refusal', () => {
        expect(overtaken({ admissions: [] })).toEqual({});
    });

    it('explains only the refusing subscriber where a page the frame did not concern alone held an edge to the other', () => {
        const own = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-other', 'other-c') }];
        expect(overtaken({ layoutsOf: { other: own } })).toEqual({ b: 'b' });
        expect(overtaken({ layoutsOf: { other: [{ afterSendMs: -60_000, edges: TREE }] } })).toEqual({ b: 'b', c: 'b' });
    });

    it('explains nothing by the refusal of a different frame', () => {
        expect(overtaken({ admissions: [{ ...toRefusal('b', 900), msgId: 'another frame' }] })).toEqual({});
    });

    it.each([
        ['an older frame of the publisher, or a frame of another sender', 'previous frame'],
        ['a frame it does not name', undefined]
    ])('explains nothing by a refusal for %s', (_, supersededByMsgId) => {
        expect(overtaken({ admissions: [{ ...toRefusal('b', 900), supersededByMsgId }] })).toEqual({});
    });

    it('explains nothing by a page that admitted the frame it refused a copy of', () => {
        expect(overtaken({ admissions: [toRefusal('b', 900), toAdmission('b', 'committed')] })).toEqual({});
    });

    describe('by a page with more than one admission row of the frame', () => {
        const at = (admission: LoggedAdmission, afterSendMs: number) => ({ ...admission, atEpochMs: SENT_AT + afterSendMs });

        it.each([
            ['refused for another reason', toAdmission('b', 'rejected')],
            ['refused as unauthorized', toAdmission('b', 'unauthorized')],
            ['not handled', toAdmission('b', 'not-handled')],
            ['refused for a frame that is no newer one of the publisher', { ...toRefusal('b', 0), supersededByMsgId: 'previous frame' }]
        ])('explains nothing where an earlier copy was %s: that copy was no skip', (_, earlier) => {
            expect(overtaken({ admissions: [at(earlier, 20), toRefusal('b', 900)] })).toEqual({});
            expect(overtaken({ admissions: [at(earlier, 900), toRefusal('b', 900)] })).toEqual({});
            // A page's rows stand in its own order: its clock can have been stepped back between two of them.
            expect(overtaken({ admissions: [at(earlier, 1_100), toRefusal('b', 900)] })).toEqual({});
        });

        it('explains the loss where the page only waited for the room\'s version before a newer frame came', () => {
            expect(overtaken({ admissions: [toWait('b', 512), toRefusal('b', 860)] })).toEqual({ b: 'b', c: 'b' });
            expect(overtaken({ admissions: [toWait('b', 512), toWait('b', 612), toRefusal('b', 860)] })).toEqual({ b: 'b', c: 'b' });
        });

        it('explains nothing where the wait is not all that came before the skip, or no skip followed it', () => {
            expect(overtaken({ admissions: [toWait('b', 512)] })).toEqual({});
            expect(overtaken({ admissions: [toWait('b', 512), at(toAdmission('b', 'rejected'), 700), toRefusal('b', 860)] })).toEqual({});
            const forOlder = { ...toRefusal('b', 860), supersededByMsgId: 'previous frame' };
            expect(overtaken({ admissions: [toWait('b', 512), forOlder] })).toEqual({});
            expect(overtaken({ admissions: [toWait('b', 512), toRefusal('b', 860), toAdmission('b', 'committed')] })).toEqual({});
        });

        it('explains the loss where every copy was refused for a newer frame, and where only a later one was not', () => {
            expect(overtaken({ admissions: [toRefusal('b', 20), toRefusal('b', 900)] })).toEqual({ b: 'b', c: 'b' });
            expect(overtaken({ admissions: [toRefusal('b', 900), at(toAdmission('b', 'not-handled'), 901)] })).toEqual({ b: 'b', c: 'b' });
        });

        it('takes the page to have forwarded its first copy, not one that came once it had another edge', () => {
            const withoutEdge = toEdges('pub-a', 'a-b', 'pub-d', 'd-e');
            expect(overtaken({
                layoutsOf: { b: [{ afterSendMs: -60_000, edges: withoutEdge }, { afterSendMs: 1_000, edges: TREE }] },
                admissions: [toRefusal('b', 100), toRefusal('b', 1_100)]
            })).toEqual({ b: 'b' });
        });
    });

    describe('of a page whose accepted layout was removed', () => {
        it.each([
            ['the subscriber', 'c', -1_000],
            ['the subscriber', 'c', 4_999],
            ['the refusing page', 'b', 901],
            ['an agent that held the frame', 'e', 100]
        ])('explains only the refusing subscriber where %s had none in the frame\'s window', (_, agentId, removedAfterMs) => {
            const layoutsOf = { [agentId]: [{ afterSendMs: -60_000, edges: TREE, removedAfterMs }] };
            expect(overtaken({ layoutsOf })).toEqual({ b: 'b' });
            const accepted = { afterSendMs: Math.max(removedAfterMs + 400, 1), edges: TREE };
            expect(overtaken({ layoutsOf: { [agentId]: [...layoutsOf[agentId], accepted] } })).toEqual({ b: 'b' });
        });

        it('explains nothing by the refusal of a churner that had none', () => {
            expect(overtaken({
                layoutsOf: {
                    churner: [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-d', 'd-e', 'pub-churner', 'churner-c'), removedAfterMs: 899 }]
                },
                layouts: [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-d', 'd-e', 'pub-churner', 'churner-c') }],
                admissions: [toRefusal('churner', 900)],
                arrivedAfterMs: { a: 20, b: 30, d: 20, e: 40 },
                missing: ['c']
            })).toEqual({});
        });

        it('explains the loss where the gap closed before the send, or opened after the expiry', () => {
            const closed = [{ afterSendMs: -60_000, edges: TREE, removedAfterMs: -2_000 }, { afterSendMs: -1_000, edges: TREE }];
            expect(overtaken({ layoutsOf: { c: closed } })).toEqual({ b: 'b', c: 'b' });
            const opened = [{ afterSendMs: -60_000, edges: TREE, removedAfterMs: 5_001 }];
            expect(overtaken({ layoutsOf: { c: opened } })).toEqual({ b: 'b', c: 'b' });
        });

        it('still takes a holder to forward over the layout it lost', () => {
            const withEdge = toEdges('pub-a', 'a-b', 'b-c', 'pub-d', 'd-e', 'a-c');
            const layouts = [{ afterSendMs: -60_000, edges: withEdge, removedAfterMs: -3_000 }, { afterSendMs: -1_000, edges: TREE }];
            expect(overtaken({ layoutsOf: { a: layouts } })).toEqual({ b: 'b' });
        });
    });

    it('explains nothing by a page that logged a copy of the frame it refused a second one of', () => {
        // `b` got the edge to `c` once it had passed its copy on: a loss of the re-plan.
        const withoutEdge = toEdges('pub-a', 'a-b', 'pub-d', 'd-e');
        expect(overtaken({
            layoutsOf: { b: [{ afterSendMs: -60_000, edges: withoutEdge }, { afterSendMs: 700, edges: TREE }] },
            arrivedAfterMs: { ...BELOW_A_REFUSAL.arrivedAfterMs, b: 40 },
            missing: ['c']
        })).toEqual({});
    });

    it.each([
        ['has no layout on record', { churner: [] }],
        ['accepted a layout whose edges no page logged', { churner: [{ afterSendMs: -60_000, edges: undefined }] }]
    ])('explains nothing by the refusal of a churner that %s', (_, layoutsOf) => {
        expect(overtaken({
            layouts: [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-d', 'd-e') }],
            layoutsOf,
            admissions: [toRefusal('churner', 900)],
            arrivedAfterMs: { a: 20, b: 30, d: 20, e: 40 },
            missing: ['c']
        })).toEqual({});
    });

    it.each(['committed', 'not-handled', 'pending', 'unauthorized', 'rejected'])(
        'leaves out a subscriber below a refusal whose own page logged the frame as %s: a copy came',
        (outcome) => {
            expect(overtaken({ admissions: [toRefusal('b', 900), toAdmission('c', outcome)] })).toEqual({ b: 'b' });
        }
    );

    it.each([
        ['the subscriber', 'c'],
        ['an agent that held the frame', 'e']
    ])('explains only the refusing subscriber where the page of %s logs no admission, so cannot show no copy came', (_, silent) => {
        expect(overtaken({ admissionLoggers: AGENTS.filter((agentId) => agentId !== silent) })).toEqual({ b: 'b' });
    });

    describe('beside an agent whose page logs no admissions, which could have had the frame and lost it on its edge', () => {
        const BRANCHES = ['pub-a', 'a-b', 'pub-d', 'd-e'];
        /** `a` refused the frame, `b` below it got no copy, and `e` two steps down the other side did. */
        const refusedAtA = { admissions: [toRefusal('a', 900)], arrivedAfterMs: { d: 20, e: 40 }, missing: ['a', 'b'] };
        const withoutC = AGENTS.filter((agentId) => agentId !== 'c');

        it.each([
            ['a second publisher', 'c'],
            ['a member outside the judged roles', 'member']
        ])('explains only the refusing subscriber where %s stands between the subscriber and a holder, farther from the publisher', (_, silent) => {
            const ring = [{ afterSendMs: -60_000, edges: toEdges(...BRANCHES, `e-${silent}`, `${silent}-b`) }];
            expect(overtaken({ ...refusedAtA, layouts: ring, admissionLoggers: withoutC })).toEqual({ a: 'a' });
        });

        it('explains only the refusing subscriber where that agent stood below it in a layout pages still forward over', () => {
            const replacedAt = (afterSendMs: number) =>
                overtaken({
                    ...refusedAtA,
                    layouts: [
                        { afterSendMs: -60_000, edges: toEdges(...BRANCHES, 'b-c') },
                        { afterSendMs, edges: toEdges(...BRANCHES, 'e-c') }
                    ],
                    admissionLoggers: withoutC
                });
            expect(replacedAt(-1_000)).toEqual({ a: 'a' });
            expect(replacedAt(-7_501)).toEqual({ a: 'a', b: 'a' });
        });

        it('explains the subscriber where that agent has an edge to others alone', () => {
            const layouts = [{ afterSendMs: -60_000, edges: toEdges(...BRANCHES, 'e-c', 'a-member') }];
            expect(overtaken({ ...refusedAtA, layouts, admissionLoggers: withoutC })).toEqual({ a: 'a', b: 'a' });
        });
    });

    it('leaves a longer way round out of account below a refusal (D1181), unlike below a dropped frame (D1418)', () => {
        const ring = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-d', 'd-e', 'e-c', 'c-b') }];
        expect(overtaken({ layouts: ring, admissions: [toRefusal('a', 900)], arrivedAfterMs: { d: 20, e: 40 }, missing: ['a', 'b', 'c'] }))
            .toEqual({ a: 'a', b: 'a' });
    });

    it('explains nothing by a refusal at an agent not above the subscriber', () => {
        expect(overtaken({ admissions: [toRefusal('e', 900)], arrivedAfterMs: { a: 20, b: 30, d: 20 }, missing: ['c', 'e'] }))
            .toEqual({ e: 'e' });
        // `b` had the frame before it had the edge to `c`: a loss of the re-plan, and `e` is on no path to `c`.
        expect(overtaken({
            layouts: [
                { afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'pub-d', 'd-e') },
                { afterSendMs: 100, edges: TREE }
            ],
            admissions: [toRefusal('e', 900)],
            arrivedAfterMs: { a: 20, b: 30, d: 20 },
            missing: ['c', 'e']
        })).toEqual({ e: 'e' });
        // `c` refused it, and `b` stands above `c`.
        expect(overtaken({ admissions: [toRefusal('c', 900)] })).toEqual({ c: 'c' });
    });

    it('explains nothing by a page that refused a second copy of a frame it had', () => {
        expect(overtaken({ arrivedAfterMs: { a: 20, b: 30, d: 20, e: 40 }, missing: ['c'] })).toEqual({});
    });

    describe('during a layout change', () => {
        /** `c` moves from below `b` to below `e`. */
        const MOVED = toEdges('pub-a', 'a-b', 'pub-d', 'd-e', 'e-c');

        it('fails a loss below a refusal when another agent held the frame with an edge to the subscriber in force', () => {
            expect(overtaken({
                layouts: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs: 100, edges: MOVED }],
                arrivedAfterMs: { a: 20, d: 20, e: 200 }
            })).toEqual({ b: 'b' });
        });

        it.each([
            { afterSendMs: 540, expected: { b: 'b' } },
            { afterSendMs: 541, expected: { b: 'b', c: 'b' } }
        ])('takes an agent that held the frame to hand it on until one interval after its copy: edge at $afterSendMs ms', ({ afterSendMs, expected }) => {
            // `e` logged its copy 40 ms after the send, and alone accepts the edge to `c`.
            expect(overtaken({
                layoutsOf: { e: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs, edges: MOVED }] }
            })).toEqual(expected);
        });

        it('counts the publisher among the agents that held the frame', () => {
            const direct = toEdges('pub-a', 'a-b', 'pub-d', 'd-e', 'pub-c');
            const changedAt = (afterSendMs: number) =>
                overtaken({ layoutsOf: { pub: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs, edges: direct }] } });
            expect(changedAt(500)).toEqual({ b: 'b' });
            expect(changedAt(501)).toEqual({ b: 'b', c: 'b' });
        });

        it('counts an agent whose page admitted the frame and logged no copy among those that held it', () => {
            expect(overtaken({
                layoutsOf: { e: [{ afterSendMs: -60_000, edges: MOVED }] },
                arrivedAfterMs: { a: 20, d: 20 },
                admissions: [toRefusal('b', 900), toAdmission('e', 'committed')]
            })).toEqual({ b: 'b' });
        });

        it('takes a holder to forward over the layout it replaced for 7.5 s, and no longer', () => {
            const replacedAt = (afterSendMs: number) => overtaken({ layoutsOf: { e: [{ afterSendMs: -60_000, edges: MOVED }, { afterSendMs, edges: TREE }] } });
            expect(replacedAt(-7_459)).toEqual({ b: 'b' });
            expect(replacedAt(-7_460)).toEqual({ b: 'b', c: 'b' });
        });

        it.each([
            ['only replaced', -6_000, { b: 'b' }],
            ['replaced within one interval of the refusal', 1_400, { b: 'b' }],
            ['replaced later', 1_401, { b: 'b', c: 'b' }]
        ])('takes the refusing page to have forwarded over the layout it accepted alone: the edge %s', (_, afterSendMs, expected) => {
            const withoutEdge = toEdges('pub-a', 'a-b', 'pub-d', 'd-e');
            expect(overtaken({
                layoutsOf: { b: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs, edges: withoutEdge }] }
            })).toEqual(expected);
        });

        it('takes no edge that only the layout the refusing page replaced lacks', () => {
            const withoutEdge = toEdges('pub-a', 'a-b', 'pub-d', 'd-e');
            expect(overtaken({
                layoutsOf: { b: [{ afterSendMs: -60_000, edges: withoutEdge }, { afterSendMs: 800, edges: TREE }] }
            })).toEqual({ b: 'b', c: 'b' });
        });

        it('takes a holder to forward over no layout older than the one it replaced', () => {
            const withEdge = toEdges('pub-a', 'a-b', 'b-c', 'pub-d', 'd-e', 'a-c');
            const toHolderLayouts = (replacedEdges: PublicationWorkloadLayoutEdges) => ({
                a: [
                    { afterSendMs: -60_000, edges: withEdge },
                    { afterSendMs: -2_000, edges: replacedEdges },
                    { afterSendMs: -1_000, edges: TREE }
                ]
            });
            expect(overtaken({ layoutsOf: toHolderLayouts(TREE) })).toEqual({ b: 'b', c: 'b' });
            expect(overtaken({ layoutsOf: toHolderLayouts(withEdge) })).toEqual({ b: 'b' });
        });

        it('fails a loss whose other path runs through an agent that missed the frame unexplained', () => {
            expect(overtaken({
                layouts: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs: 100, edges: MOVED }],
                arrivedAfterMs: { a: 20, d: 20 },
                missing: ['b', 'c', 'e']
            })).toEqual({ b: 'b' });
        });
    });

    it('fails a loss in a mesh beside an unexplained one that could have passed the frame on', () => {
        const mesh = toEdges('pub-a', 'pub-d', 'a-c', 'd-e', 'c-e');
        const input = { layouts: [{ afterSendMs: -60_000, edges: mesh }], admissions: [toRefusal('a', 900)], missing: ['a', 'c', 'e'] };
        // `d` had the frame, so the loss at `e` is a real one, and `e` would have passed the frame to `c`.
        expect(overtaken({ ...input, arrivedAfterMs: { b: 20, d: 20 } })).toEqual({ a: 'a' });
        expect(overtaken({ ...input, admissions: [toRefusal('a', 900), toRefusal('d', 900)], arrivedAfterMs: { b: 20 }, missing: ['a', 'c', 'd', 'e'] }))
            .toEqual({ a: 'a', c: 'a', d: 'd', e: 'd' });
    });

    it('explains only the refusing subscriber where a layout is missing from the record', () => {
        expect(overtaken({ layouts: [{ afterSendMs: -60_000, edges: undefined }] })).toEqual({ b: 'b' });
        expect(overtaken({ layoutsOf: { d: [] } })).toEqual({ b: 'b' });
        expect(overtaken({ layoutsOf: { d: [{ afterSendMs: 100, edges: TREE }] } })).toEqual({ b: 'b' });
        expect(overtaken({ layoutsOf: { e: [{ afterSendMs: -60_000, edges: TREE }, { afterSendMs: 2_000, edges: undefined }] } }))
            .toEqual({ b: 'b' });
    });

    it('explains only the refusing subscriber where a copy came over the server, which reaches every page itself', () => {
        expect(overtaken({ carrierOf: { e: 'ws' } })).toEqual({ b: 'b' });
        expect(overtaken({ admissions: [{ ...toRefusal('b', 900), carrier: 'ws' }] })).toEqual({ b: 'b' });
        // The page's second copy, and one whose carrier the row does not name.
        expect(overtaken({ admissions: [toRefusal('b', 900), toAdmission('a', 'not-handled', 'ws')] })).toEqual({ b: 'b' });
        expect(overtaken({ admissions: [toRefusal('b', 900), { ...toAdmission('a', 'not-handled'), carrier: undefined }] }))
            .toEqual({ b: 'b' });
    });

    describe('by a page that took the frame in and dropped it for a newer one before it handed it on', () => {
        const dropped = (changes: Partial<OvertakenCase> = {}) => overtaken({ ...BELOW_A_DROPPED_FRAME, ...changes });
        const [wait, nextWait, takenIn, nextTakenIn] = TAKEN_IN_AND_DROPPED;

        it('explains that page and the one below it that got the newer frame', () => {
            expect(dropped()).toEqual({ b: 'b', c: 'b' });
        });

        it.each([
            ['the newer frame came only after it took this one in', [wait, takenIn, toNext(toTakenIn('b', 653))]],
            ['the newer frame waited there only after it took this one in', [wait, takenIn, { ...nextWait, atEpochMs: SENT_AT + 651 }, nextTakenIn]],
            ['it never took the newer frame in', [wait, nextWait, takenIn]],
            ['it took the newer frame in first', [wait, nextWait, nextTakenIn, takenIn]],
            ['it first refused this one for another reason', [toAdmission('b', 'rejected'), nextWait, takenIn, nextTakenIn]],
            ['another copy came after it took this one in', [...TAKEN_IN_AND_DROPPED, toAdmission('b', 'not-handled')]],
            ['the other frame is an older one', TAKEN_IN_AND_DROPPED.map((row) => row.msgId === 'frame' ? row : { ...row, msgId: 'previous frame' })],
            ['it has no row of this frame', [nextWait, nextTakenIn]],
            ['it refused this one for a reason that is no skip', [wait, nextWait, { ...takenIn, outcome: 'rejected' }, nextTakenIn]],
            ['the newer frame waited at another page alone', [wait, { ...nextWait, agentId: 'a' }, takenIn, nextTakenIn]],
            ['only another page took the newer frame in', [wait, nextWait, takenIn, { ...nextTakenIn, agentId: 'a' }]],
            ['the newer frame was there but was refused for another reason', [wait, toNext(toAdmission('b', 'rejected')), takenIn, nextTakenIn]],
            ['its clock went back before it took the newer frame in', [wait, nextWait, takenIn, toNext(toTakenIn('b', 649))]],
            ['it had longer than 20 ms to hand this one on', [wait, nextWait, takenIn, toNext(toTakenIn('b', 671))]]
        ])('explains nothing where %s', (_, admissions) => {
            expect(dropped({ admissions, newerArrived: { b: ['next frame', 'previous frame'], c: ['next frame', 'previous frame'] } })).toEqual({});
        });

        it('explains nothing where the newer frame did not reach the page\'s application either', () => {
            expect(dropped({ newerArrived: { c: ['next frame'] } })).toEqual({});
        });

        it('explains nothing where the page is not known to log every admission', () => {
            expect(dropped({ admissionLoggers: AGENTS.filter((agentId) => agentId !== 'b') })).toEqual({});
        });

        it('explains that page and the one below it where it had no more than 20 ms to hand this one on', () => {
            expect(dropped({ admissions: [wait, nextWait, takenIn, toNext(toTakenIn('b', 670))] })).toEqual({ b: 'b', c: 'b' });
        });

        it('explains nothing by a page that logged a copy of the frame', () => {
            expect(dropped({ arrivedAfterMs: { ...BELOW_A_REFUSAL.arrivedAfterMs, b: 652 }, missing: ['c'] })).toEqual({});
        });

        it.each([['that page', 'b'], ['a page the row does not name', undefined]])(
            'explains only that page where another one got the frame from %s: it passed the frame on',
            (_, fromAgentId) => {
                const forked = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'b-c', 'b-e', 'pub-d') }];
                const got = { ...toTakenIn('e', 670), fromAgentId };
                expect(dropped({ layouts: forked, admissions: [...TAKEN_IN_AND_DROPPED, got] })).toEqual({ b: 'b' });
            }
        );

        it('explains only that page where one beside it that logs no admissions could have got the frame from it', () => {
            const forked = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'b-c', 'b-member', 'pub-d') }];
            expect(dropped({ layouts: forked })).toEqual({ b: 'b' });
        });

        it('explains only that page where a longer way round could have brought the frame and lost it', () => {
            const other = { admissions: TAKEN_IN_AND_DROPPED, arrivedAfterMs: { a: 20, d: 30 }, missing: ['b', 'c', 'e'] };
            const ring = [{ afterSendMs: -60_000, edges: toEdges('pub-b', 'b-c', 'pub-a', 'a-d', 'd-e', 'e-c') }];
            expect(dropped({ ...other, layouts: ring })).toEqual({ b: 'b' });
            // One edge of the way in each layout.
            const replaced = [
                { afterSendMs: -60_000, edges: toEdges('pub-b', 'b-c', 'pub-a', 'a-d', 'd-e') },
                { afterSendMs: -1_000, edges: toEdges('pub-b', 'b-c', 'pub-a', 'a-d', 'e-c') }
            ];
            expect(dropped({ ...other, layouts: replaced })).toEqual({ b: 'b' });
        });

        it('leaves what a refusal explains as it is where a page on another branch dropped the frame', () => {
            const branches = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-c', 'pub-b', 'pub-d', 'd-e') }];
            expect(dropped({
                layouts: branches,
                admissions: [toRefusal('a', 900), ...TAKEN_IN_AND_DROPPED],
                arrivedAfterMs: { d: 20, e: 40 },
                missing: ['a', 'b', 'c'],
                newerArrived: { b: ['next frame'] }
            })).toEqual({ a: 'a', b: 'b', c: 'a' });
        });

        it('explains nothing below a page that dropped the frame and one that refused it where another way could have lost it', () => {
            const joined = { arrivedAfterMs: { d: 20 }, missing: ['a', 'b', 'c', 'e'], admissions: [toRefusal('a', 900), ...TAKEN_IN_AND_DROPPED] };
            const layouts = [
                { afterSendMs: -60_000, edges: toEdges('pub-a', 'a-c', 'pub-b', 'b-c', 'pub-d', 'd-e') },
                { afterSendMs: -1_000, edges: toEdges('pub-a', 'a-c', 'pub-b', 'b-c', 'pub-d', 'e-c') }
            ];
            expect(dropped({ ...joined, layouts })).toEqual({ a: 'a', b: 'b' });
        });

        describe('beside another page with another newer frame, which the one below did not get', () => {
            const toLast = (admission: LoggedAdmission) => ({ ...admission, msgId: 'last frame' });
            const other = [toWait('d', 590), toLast(toWait('d', 600)), toTakenIn('d', 650), toLast(toTakenIn('d', 653))];
            const beside = {
                admissions: [...TAKEN_IN_AND_DROPPED, ...other],
                newerArrived: { b: ['next frame'], c: ['next frame'], d: ['last frame'] }
            };

            it('explains the one below where that page dropped the frame and has no edge to it', () => {
                expect(dropped({ ...beside, arrivedAfterMs: { a: 20 }, missing: ['b', 'c', 'd'] })).toEqual({ b: 'b', c: 'b', d: 'd' });
            });

            it('explains the one below where that page showed the frame once it no longer forwarded over its edge to it', () => {
                const layouts = [
                    { afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'b-c', 'pub-d', 'd-c') },
                    { afterSendMs: -7_000, edges: toEdges('pub-a', 'a-b', 'b-c', 'pub-d') }
                ];
                expect(dropped({ ...beside, layouts, arrivedAfterMs: { a: 20, d: 652 } })).toEqual({ b: 'b', c: 'b' });
            });
        });

        it('explains nothing below a refusal beside a page that dropped the frame and whose newer one did not arrive there', () => {
            const diamond = [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-c', 'pub-b', 'b-c', 'pub-d', 'd-e') }];
            const both = {
                layouts: diamond,
                admissions: [toRefusal('a', 900), ...TAKEN_IN_AND_DROPPED],
                arrivedAfterMs: { d: 20, e: 40 },
                missing: ['a', 'b', 'c']
            };
            expect(dropped({ ...both, newerArrived: { b: ['next frame'] } })).toEqual({ a: 'a', b: 'b' });
            expect(dropped(both)).toEqual({ a: 'a', b: 'b', c: 'a' });
        });

        it('explains only that page where the one below did not get the newer frame', () => {
            expect(dropped({ newerArrived: { b: ['next frame'], c: ['last frame'] } })).toEqual({ b: 'b' });
        });

        it('explains a page two steps below only where the newer frame reached it too', () => {
            const chain = {
                layouts: [{ afterSendMs: -60_000, edges: toEdges('pub-a', 'a-b', 'b-c', 'c-e', 'pub-d') }],
                arrivedAfterMs: { a: 20, d: 20 },
                missing: ['b', 'c', 'e']
            };
            expect(dropped(chain)).toEqual({ b: 'b', c: 'b' });
            expect(dropped({ ...chain, newerArrived: { b: ['next frame'], c: ['next frame'], e: ['next frame'] } })).toEqual({ b: 'b', c: 'b', e: 'b' });
        });

        it('explains only that page where another agent had the frame and an edge to the one below', () => {
            const both = toEdges('pub-a', 'a-b', 'b-c', 'pub-d', 'd-e', 'e-c');
            expect(dropped({ layouts: [{ afterSendMs: -60_000, edges: both }] })).toEqual({ b: 'b' });
        });
    });
});
