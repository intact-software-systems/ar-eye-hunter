import { describe, expect, it } from 'vitest';

import { toPublicationWorkloadFigures } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/to-publication-workload-figures.ts';
import { computePublicationWorkloadPublisherDeliveries } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-publisher-deliveries.ts';
import { computePublicationWorkloadRoomVerdict } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-room-verdict.ts';
import {
    computePublicationWorkloadVerdict,
    type PublicationWorkloadVerdictInput
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/compute-publication-workload-verdict.ts';
import { decodePublicationWorkloadAgentRuns } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/decode-publication-workload-agent-runs.ts';
import { toPublicationWorkloadRun } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/to-publication-workload-run.ts';
import { decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';
import type { ApiJsonObject, ApiJsonValue } from '@shared/api/api-json-value.ts';

import { toArrivalRow } from './publication-workload-arrival-rows.ts';
import {
    ALL_SEQS,
    EXACT_RUN,
    PUBLISHER_SESSION,
    toAdmissionRow,
    toDiagnosticRow,
    toExactRun,
    toSentAtApiEpochMs,
    toSeveralRoomVerdictInput,
    toVerdictInput,
    VERDICT_POINT,
    without,
    type RunEvidenceInput
} from './publication-workload-run-evidence.ts';
import { GROUP } from './publication-workload-test-point.ts';

/** The subscribers' clocks run 1,200 ms ahead of the API's. */
const SUBSCRIBER_AHEAD_MS = 1_200;
const FOUR_AGENTS = { ...VERDICT_POINT, participantCount: 4 };

/** agent-1 publishes to agent-2, which relays to agent-3 and refused frame 31, and to agent-4, which got it. */
function toRelayRun(carrier: 'rtc' | 'ws', extraRows: readonly ApiJsonObject[] = []): RunEvidenceInput {
    const agentIds = ['agent-1', 'agent-2', 'agent-3', 'agent-4'];
    return {
        ...toExactRun(FOUR_AGENTS),
        layoutEvents: agentIds.map((agentId) => ({ agentId, kind: 'layoutAccepted', version: 4, atEpochMs: toSentAtApiEpochMs(0) - 10_000 })),
        nextHops: { 'agent-1': ['agent-2', 'agent-4'], 'agent-2': ['agent-1', 'agent-3'], 'agent-3': ['agent-2'], 'agent-4': ['agent-1'] },
        refusedSeqs: { 'agent-2': [31] },
        arrivedSeqs: { 'agent-2': without(31), 'agent-3': without(31), 'agent-4': without(31) },
        extraRows: {
            'agent-4': [
                toAdmissionRow({ agentId: 'agent-4', seq: 31, afterSendMs: 19, outcome: 'committed', reason: 'admitted' }),
                toArrivalRow({
                    agentId: 'agent-4',
                    senderId: PUBLISHER_SESSION,
                    seq: 31,
                    sentAtEpochMs: toSentAtApiEpochMs(31),
                    atEpochMs: toSentAtApiEpochMs(31) + 20 + SUBSCRIBER_AHEAD_MS,
                    carrier
                }),
                ...extraRows
            ]
        }
    };
}

const LAYOUT_5 = { groupRevision: 2, presenceRevision: 1, version: 5 };

function toAcceptedRow(agentId: string, afterSendMs: number): ApiJsonObject {
    const detail = { kind: 'layoutAccepted', role: 'accepted', identity: LAYOUT_5 };
    return toDiagnosticRow(agentId, toSentAtApiEpochMs(31) + afterSendMs, 'formation.layout', detail);
}

/** `agentId` accepts an edge to agent-3 this long after the send of frame 31. */
function toNewEdgeRows(agentId: string, afterSendMs: number): readonly ApiJsonObject[] {
    const sessionId = agentId === 'agent-1' ? PUBLISHER_SESSION : `session-${agentId}`;
    const nextHopsBySessionId = {
        [PUBLISHER_SESSION]: ['session-agent-2', 'session-agent-4'],
        'session-agent-2': [PUBLISHER_SESSION],
        'session-agent-4': [PUBLISHER_SESSION],
        'session-agent-3': [sessionId]
    };
    const overlay = {
        nextHopsBySessionId: {
            ...nextHopsBySessionId,
            [sessionId]: [...nextHopsBySessionId[sessionId as keyof typeof nextHopsBySessionId], 'session-agent-3']
        }
    };
    return [
        toAcceptedRow(agentId, afterSendMs),
        toDiagnosticRow(agentId, toSentAtApiEpochMs(31) + afterSendMs, 'formation.changed', { accepted: { identity: LAYOUT_5, overlay } })
    ];
}

const AGENT_3_LOST = 'agent-3 lost 1 of the 60 frames of agent-1 it was owed: 31';

/** The run's failures, or its issues where it cannot be judged. */
function computeFailures(input: PublicationWorkloadVerdictInput): readonly string[] {
    const verdict = computePublicationWorkloadVerdict(input);
    return verdict.outcome === 'unusable' ? verdict.issues : verdict.failures;
}

describe('publication workload room verdict', () => {
    it.each(
        [
            ['rtc', []],
            ['ws', [AGENT_3_LOST]]
        ] as const
    )('reads the carrier of another agent\'s first copy from its row: %s', (carrier, failures) => {
        expect(computeFailures(toVerdictInput(toRelayRun(carrier)))).toEqual(failures);
    });

    it.each([
        ['after it could hand its copy on', 521, []],
        ['before', 519, [AGENT_3_LOST]]
    ])('reads an agent\'s copy and its layouts on one clock: it got the edge %s', (_, afterSendMs, failures) => {
        expect(computeFailures(toVerdictInput(toRelayRun('rtc', toNewEdgeRows('agent-4', afterSendMs))))).toEqual(failures);
    });

    it.each([
        ['after it could hand the frame on', 501, []],
        ['before', 499, [AGENT_3_LOST]]
    ])('reads the publisher\'s send and its layouts on one clock: it got the edge %s', (_, afterSendMs, failures) => {
        const run = toRelayRun('rtc');
        const extraRows = { ...run.extraRows, 'agent-1': toNewEdgeRows('agent-1', afterSendMs) };
        expect(computeFailures(toVerdictInput({ ...run, extraRows }))).toEqual(failures);
    });

    it.each([
        ['a newer frame of the publisher', 32, []],
        ['an older one, which is no skip', 30, ['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31', AGENT_3_LOST]]
    ])('reads a refusal for %s', (_, supersedingSeq, failures) => {
        const { evidence, ...input } = toVerdictInput(toRelayRun('rtc'));
        const eventRows = evidence.eventRows.map((row) =>
            JSON.parse(JSON.stringify(row).replace(/Message superseded by msg-\d+/, `Message superseded by msg-${supersedingSeq}`))
        );
        expect(computeFailures({ ...input, evidence: { ...evidence, eventRows } })).toEqual(failures);
    });

    it.each([
        ['the room\'s version, as frame 317 of a local fault run', 'Awaiting the required room snapshot version', []],
        ['the session\'s authority', 'Awaiting room session authority', ['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31', AGENT_3_LOST]]
    ])('reads a skip after a wait for %s', (_, awaited, failures) => {
        const run = toRelayRun('rtc');
        const wait = toAdmissionRow({ agentId: 'agent-2', seq: 31, afterSendMs: 512, outcome: 'rejected', reason: `not-yet-in-sync: ${awaited}` });
        expect(computeFailures(toVerdictInput({ ...run, extraRows: { ...run.extraRows, 'agent-2': [wait] } }))).toEqual(failures);
    });

    it('takes the first copy of a page by the order of its log, though its clock was stepped back after it', () => {
        const run = toRelayRun('rtc');
        const sync = toAdmissionRow({ agentId: 'agent-2', seq: 31, afterSendMs: 1_100, outcome: 'rejected', reason: 'not-yet-in-sync: Awaiting' });
        const input = toVerdictInput({ ...run, extraRows: { ...run.extraRows, 'agent-2': [sync] } });
        const place = (reason: string) => {
            const row = input.evidence.eventRows.find((candidate) => JSON.stringify(candidate).includes(reason));
            return JSON.stringify(decodeRecord(decodeRecord(row).value).history);
        };
        const [refused, unsynced] = [place('Message superseded by'), place('not-yet-in-sync')];
        const eventRows = input.evidence.eventRows.map((row) => {
            const text = JSON.stringify(row);
            const isEither = text.includes('Message superseded by') || text.includes('not-yet-in-sync');
            return isEither ? JSON.parse(text.includes(refused) ? text.replace(refused, unsynced) : text.replace(unsynced, refused)) : row;
        });
        expect(computeFailures(input)).toEqual([]);
        expect(computeFailures({ ...input, evidence: { ...input.evidence, eventRows } }))
            .toEqual(['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31', AGENT_3_LOST]);
    });

    describe('where a page took a frame in and handed only the next one on (D1418)', () => {
        const intervalMs = toSentAtApiEpochMs(32) - toSentAtApiEpochMs(31);
        const waitOf = (seq: number) =>
            toAdmissionRow({
                agentId: 'agent-2',
                seq,
                afterSendMs: 10,
                outcome: 'rejected',
                reason: 'not-yet-in-sync: Awaiting the required room snapshot version'
            });
        // Its page takes frame 32 in 19 ms after that was sent.
        const takenIn = toAdmissionRow({ agentId: 'agent-2', seq: 31, afterSendMs: intervalMs + 15, outcome: 'committed', reason: 'admitted' });
        const judgeWith = (...rows: readonly ApiJsonObject[]) => {
            const run = toRelayRun('rtc');
            return computeFailures(toVerdictInput({ ...run, refusedSeqs: {}, extraRows: { ...run.extraRows, 'agent-2': rows } }));
        };

        it('counts the frame as overtaken there and below it where the next one was there already', () => {
            expect(judgeWith(waitOf(31), waitOf(32), takenIn)).toEqual([]);
        });

        it('loses the frame below the page where another page got it from there', () => {
            const run = toRelayRun('rtc');
            const extraRows = {
                ...run.extraRows,
                'agent-2': [waitOf(31), waitOf(32), takenIn],
                'agent-4': [
                    ...run.extraRows['agent-4'],
                    toAdmissionRow({
                        agentId: 'agent-4',
                        seq: 31,
                        afterSendMs: intervalMs + 40,
                        outcome: 'not-handled',
                        reason: 'duplicate',
                        fromPeerId: 'session-agent-2'
                    })
                ]
            };
            expect(computeFailures(toVerdictInput({ ...run, refusedSeqs: {}, extraRows }))).toEqual([AGENT_3_LOST]);
        });

        it('loses the frame where nothing shows that the next one was there already', () => {
            expect(judgeWith(waitOf(31), takenIn)).toEqual(['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31', AGENT_3_LOST]);
        });

        it('loses the frame where the page did not log that it took it in', () => {
            const refused = toAdmissionRow({
                agentId: 'agent-2',
                seq: 31,
                afterSendMs: intervalMs + 15,
                outcome: 'rejected',
                reason: 'not-yet-in-sync: Awaiting room session authority'
            });
            expect(judgeWith(waitOf(31), waitOf(32), refused)).toEqual(['agent-2 lost 1 of the 60 frames of agent-1 it was owed: 31', AGENT_3_LOST]);
        });
    });

    describe('with a row that could show that a missing frame was no skip', () => {
        const removal = (role: string) => ({ kind: 'layoutRemoved', role, identity: { groupRevision: 2, presenceRevision: 1, version: 4 } });
        const judgeWith = (row: ApiJsonObject) => {
            const run = toRelayRun('rtc');
            return computeFailures(toVerdictInput({ ...run, extraRows: { ...run.extraRows, 'agent-3': [row] } }));
        };
        const admission = toAdmissionRow({ agentId: 'agent-3', seq: 1, afterSendMs: 20, outcome: 'not-handled', reason: 'duplicate' });
        const at = toSentAtApiEpochMs(31) - 1_000;
        const layoutRow = (detail: ApiJsonObject) => toDiagnosticRow('agent-3', at, 'formation.layout', detail);
        const connectRow = toDiagnosticRow('agent-3', at, 'connect_completed', { sessionId: 'session-agent-3', almDiagnostics: false });
        const phaseRow = toDiagnosticRow('agent-3', at, 'connect.phase_completed', { phase: 'rallar-connect', almDiagnostics: false });
        const edgesRow = (hopsOfAgent2: ApiJsonValue) =>
            toDiagnosticRow('agent-3', at, 'formation.changed', {
                accepted: { identity: LAYOUT_5, overlay: { nextHopsBySessionId: { 'session-agent-2': hopsOfAgent2 } } }
            });
        const copy = toArrivalRow({ agentId: 'agent-3', senderId: PUBLISHER_SESSION, seq: 30, sentAtEpochMs: 1, atEpochMs: at });
        const withoutTypeId = (row: ApiJsonObject): ApiJsonObject => JSON.parse(JSON.stringify(row, (key, value) => key === 'typeId' ? undefined : value));

        it.each([
            ['an admission with no time', { ...admission, atEpochMs: null }, 'alm.inbound_diagnostics', 'atEpochMs'],
            ['an admission of no message', JSON.parse(JSON.stringify(admission).replace('"msg-1"', 'null')), 'alm.inbound_diagnostics', 'msgId'],
            ['an admission with no outcome', JSON.parse(JSON.stringify(admission).replace('"not-handled"', 'null')), 'alm.inbound_diagnostics', 'outcome'],
            ['a diagnostic of no kind', JSON.parse(JSON.stringify(admission).replace('"admission-outcome"', 'null')), 'alm.inbound_diagnostics', 'kind'],
            ['a removal with no time', { ...layoutRow(removal('accepted')), atEpochMs: null }, 'formation.layout', 'atEpochMs'],
            ['a removal of no version', layoutRow({ ...removal('accepted'), identity: {} }), 'formation.layout', 'version'],
            ['a removal of no role and no version', layoutRow({ kind: 'layoutRemoved', identity: {} }), 'formation.layout', 'role, version'],
            ['a layout event of no kind', layoutRow({ ...removal('accepted'), kind: null }), 'formation.layout', 'kind'],
            ['a connection with no time', { ...connectRow, atEpochMs: null }, 'connect_completed', 'atEpochMs'],
            ['a connection of no session', toDiagnosticRow('agent-3', at, 'connect_completed', { almDiagnostics: true }), 'connect_completed', 'sessionId'],
            ['a connect phase with no time', { ...phaseRow, atEpochMs: null }, 'connect.phase_completed', 'atEpochMs'],
            ['a connect phase of no name', toDiagnosticRow('agent-3', at, 'connect.phase_completed', {}), 'connect.phase_completed', 'phase'],
            ['a layout with an unreadable hop', edgesRow([PUBLISHER_SESSION, null]), 'formation.changed', 'accepted.overlay.nextHopsBySessionId'],
            ['a layout whose hops are no list', edgesRow(null), 'formation.changed', 'accepted.overlay.nextHopsBySessionId'],
            ['an inbound message of no type', withoutTypeId(copy), 'messages.rtc.message', 'typeId']
        ])('refuses the evidence where %s cannot be read, and names it', (_, row, topic, fields) => {
            expect(judgeWith(row)).toEqual([
                expect.stringMatching(
                    new RegExp(`^events\\.jsonl holds a rallar\\.browser\\.${topic} row of agent-3, event \\d+, whose ${fields} cannot be read$`)
                )
            ]);
        });

        it('refuses the evidence where a row the page numbered has no topic, and names it', () => {
            const topicless = JSON.parse(JSON.stringify(admission, (key, value) => key === 'topic' ? undefined : value));
            expect(judgeWith(topicless)).toEqual([
                expect.stringMatching(/^events\.jsonl holds a row of agent-3, event \d+, whose topic cannot be read$/)
            ]);
        });

        it('refuses the evidence where two pages logged different edges of one layout, whichever came last', () => {
            const { evidence, ...input } = toVerdictInput(toRelayRun('rtc'));
            const disagreeing = evidence.eventRows.map((row) =>
                decodeRecord(row).agentId === 'agent-4'
                    ? JSON.parse(JSON.stringify(row).replace('"session-agent-3":["session-agent-2"]', '"session-agent-3":["session-publisher"]'))
                    : row
            );
            for (const eventRows of [disagreeing, disagreeing.toReversed()]) {
                expect(computeFailures({ ...input, evidence: { ...evidence, eventRows } }))
                    .toEqual(['events.jsonl holds 2 different sets of edges for the layout [2,1,4], which agent-1, agent-2, agent-3, agent-4 logged']);
            }
        });

        it('takes edges logged in another order for the same', () => {
            const reordered = {
                accepted: {
                    identity: { groupRevision: 2, presenceRevision: 1, version: 4 },
                    overlay: {
                        nextHopsBySessionId: {
                            'session-agent-4': [PUBLISHER_SESSION],
                            'session-agent-3': ['session-agent-2'],
                            'session-agent-2': ['session-agent-3', PUBLISHER_SESSION],
                            [PUBLISHER_SESSION]: ['session-agent-4', 'session-agent-2']
                        }
                    }
                }
            };
            expect(judgeWith(toDiagnosticRow('agent-3', at, 'formation.changed', reordered))).toEqual([]);
        });

        it.each([
            ['a planned layout', layoutRow({ ...removal('planned'), identity: {} })],
            ['another diagnostic', toDiagnosticRow('agent-3', at, 'alm.inbound_diagnostics', { kind: 'effect-drain' })]
        ])('reads no such row in one of %s', (_, row) => {
            expect(judgeWith(row)).toEqual([]);
        });

        it('reads no such row in one of an agent of another room', () => {
            const { evidence, ...input } = toVerdictInput(toRelayRun('rtc'));
            const eventRows = [...evidence.eventRows, { ...admission, agentId: 'agent-of-another-room', atEpochMs: null }];
            expect(computeFailures({ ...input, evidence: { ...evidence, eventRows } })).toEqual([]);
        });
    });

    it('fails the loss of a subscriber whose page had no accepted layout when the frame was sent', () => {
        const run = toRelayRun('rtc');
        const removed = { kind: 'layoutRemoved', role: 'accepted', identity: { groupRevision: 2, presenceRevision: 1, version: 4 } };
        const extraRows = { ...run.extraRows, 'agent-3': [toDiagnosticRow('agent-3', toSentAtApiEpochMs(31) - 1_000, 'formation.layout', removed)] };
        expect(computeFailures(toVerdictInput({ ...run, extraRows }))).toEqual([AGENT_3_LOST]);
    });

    it.each([
        ['before the frame expired', 4_999, [AGENT_3_LOST]],
        ['after it', 5_001, []]
    ])('asks for the edges of a layout accepted %s', (_, afterSendMs, failures) => {
        expect(computeFailures(toVerdictInput(toRelayRun('rtc', [toAcceptedRow('agent-4', afterSendMs)])))).toEqual(failures);
    });

    describe('of a room whose agent-4 churns', () => {
        /** `senderId` is the one of agent-4's copy of frame 31, whose admission its page did not log. */
        const computeDeliveries = (senderId: string, carrier: 'rtc' | 'ws', newEdgeRows: readonly ApiJsonObject[]) => {
            const { parameters, rooms, evidence } = toVerdictInput(toRelayRun(carrier, newEdgeRows));
            const eventRows = evidence.eventRows
                .filter((row) => !/"agentId":"agent-4".*"admission-outcome".*"msg-31"/.test(JSON.stringify(row)))
                .map((row) =>
                    /"agentId":"agent-4".*"seq":31\b/.test(JSON.stringify(row))
                        ? JSON.parse(JSON.stringify(row).replaceAll(PUBLISHER_SESSION, senderId))
                        : row
                );
            const agentRuns = decodePublicationWorkloadAgentRuns(evidence).foldRight((runs) => runs) ?? [];
            const run = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows });
            const [figures] = toPublicationWorkloadFigures(run).foldRight(({ measured }) => measured.rooms) ?? [];
            const [results] = run.rooms;
            const isChurner = ({ agentId }: { readonly agentId: string; }) => agentId === 'agent-4';
            const isStable = ({ agentId }: { readonly agentId: string; }) => agentId !== 'agent-4';
            // The figures of a churner's own split say nothing of another agent's loss.
            const churn = { owedSampleAgeMs: figures.delivered.sampleAgeMs } as typeof figures.churners[number]['churn'];
            return computePublicationWorkloadRoomVerdict(
                {
                    ...figures,
                    subscribers: figures.subscribers.filter(isStable),
                    churners: figures.subscribers.filter(isChurner).map((subscriber) => ({ ...subscriber, churn }))
                },
                {
                    ...results,
                    subscribers: results.subscribers.filter(isStable),
                    churners: results.subscribers.filter(isChurner).map((subscriber) => ({ ...subscriber, cycles: [] }))
                },
                { parameters, eventRows }
            ).right?.deliveries;
        };

        it('counts the churner, which got an edge to agent-3 as it had the frame, among those that held it', () => {
            expect(computeDeliveries(PUBLISHER_SESSION, 'rtc', toNewEdgeRows('agent-4', 400))).toMatchObject([
                { subscriberAgentId: 'agent-2', overtakenFrames: 1, lostFrames: 0 },
                { subscriberAgentId: 'agent-3', overtakenFrames: 0, lostFrames: 1 }
            ]);
        });

        it('takes another sender\'s frame of that number for no copy of it', () => {
            expect(computeDeliveries('session-other', 'ws', [])).toMatchObject([
                { subscriberAgentId: 'agent-2', overtakenFrames: 1, lostFrames: 0 },
                { subscriberAgentId: 'agent-3', overtakenFrames: 1, lostFrames: 0 }
            ]);
        });
    });

    it('counts no frame of another publisher as one of this one', () => {
        const { parameters, rooms, evidence } = toVerdictInput({ ...EXACT_RUN, arrivedSeqs: { 'agent-2': without(31), 'agent-3': ALL_SEQS } });
        const other = toArrivalRow({ agentId: 'agent-2', senderId: 'session-other', seq: 31, sentAtEpochMs: 1, atEpochMs: 2 });
        const agentRuns = decodePublicationWorkloadAgentRuns(evidence).foldRight((runs) => runs) ?? [];
        const run = toPublicationWorkloadRun({ parameters, rooms, agentRuns, eventRows: [...evidence.eventRows, other] });
        const [figures] = toPublicationWorkloadFigures(run).foldRight(({ measured }) => measured.rooms) ?? [];
        const deliveries = computePublicationWorkloadPublisherDeliveries({
            figures: figures.publishers[0],
            results: run.rooms[0].publishers[0],
            subscribers: run.rooms[0].subscribers,
            parameters
        });
        expect(deliveries.right?.map(({ missing }) => missing.map(({ seq }) => seq))).toEqual([[31], []]);
    });

    it('refuses a loop whose result keeps fewer sends than it ran', () => {
        const input = toVerdictInput(EXACT_RUN);
        const resultRows = input.evidence.resultRows.map((row) =>
            JSON.parse(JSON.stringify(row, (_, value) => Array.isArray(value) ? value.filter((child) => child?.iteration !== 60) : value))
        );
        expect(computeFailures({ ...input, evidence: { ...input.evidence, resultRows } }))
            .toEqual(['the loop of agent-1 ran 60 sends and its result keeps 59']);
    });

    it('refuses a frame its publisher never submitted', () => {
        expect(computeFailures(toVerdictInput({ ...EXACT_RUN, arrivedSeqs: { 'agent-2': [...without(5), 61], 'agent-3': without(5) } })))
            .toEqual(['agent-2 logged frames agent-1 never submitted: 61']);
    });

    describe('of a point with two rooms', () => {
        const toTwoRooms = (first: Partial<RunEvidenceInput>, second: Partial<RunEvidenceInput>): PublicationWorkloadVerdictInput => {
            const parameters = { ...VERDICT_POINT, groups: [GROUP, { ...GROUP, groupId: 'second-room' }] };
            return toSeveralRoomVerdictInput([first, second].map((change) => ({ ...EXACT_RUN, parameters, ...change })));
        };

        it('judges each room by its own publisher and subscribers', () => {
            expect(computeFailures(toTwoRooms({}, {}))).toEqual([]);
            expect(computeFailures(toTwoRooms({}, { arrivedSeqs: { 'agent-2': without(7), 'agent-3': ALL_SEQS } })))
                .toEqual(['second-room: agent-of-second-2 lost 1 of the 60 frames of agent-of-second-1 it was owed: 7']);
            expect(computeFailures(toTwoRooms({ arrivedSeqs: { 'agent-2': ALL_SEQS, 'agent-3': without(8) } }, {})))
                .toEqual([`${GROUP.groupId}: agent-3 lost 1 of the 60 frames of agent-1 it was owed: 8`]);
        });

        it('refuses a frame of the other room\'s publisher', () => {
            const stray = toArrivalRow({ agentId: 'agent-2', senderId: 'session-of-second-publisher', seq: 7, sentAtEpochMs: 1, atEpochMs: 2 });
            expect(computeFailures(toTwoRooms({ extraRows: { 'agent-2': [stray] } }, {})))
                .toEqual(['agent-2 logged 1 frames of session-of-second-publisher, which is no publisher of its room']);
        });
    });
});
