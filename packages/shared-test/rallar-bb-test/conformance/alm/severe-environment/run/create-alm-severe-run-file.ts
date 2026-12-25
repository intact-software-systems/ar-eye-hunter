import { Either } from '@shared/resilience/Either.ts';

import { RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES } from '../../../../control-protocol.ts';
import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmLaneNetworkRelayTraffic } from '../../lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import type { AlmSevereImpairmentRun } from '../alm-severe-impairment-run.ts';
import type { AlmSevereCellRecord } from '../cells/alm-severe-cell-record.ts';
import type { AlmSevereCondition, AlmSevereEntryLimit } from '../create-alm-severe-conditions.ts';
import type { AlmSevereRunRecord } from '../measures/alm-severe-run-record.ts';
import { computeAlmSevereRunMeasures, type AlmSevereRunMeasures } from '../measures/compute-alm-severe-run-measures.ts';
import { ALM_SEVERE_NORMAL_TOLERANCE_MS } from '../measures/compute-alm-severe-time-until-normal.ts';
import { ALM_SEVERE_REJOIN_TOPIC_PREFIX, decodeAlmSeverePageEvents } from '../record/decode-alm-severe-page-events.ts';
import { validateAlmSevereRunTraffic, type AlmSeverePhaseTraffic } from './alm-severe-phase-traffic.ts';
import type { AlmSevereRunEvidence, AlmSevereServerResendReading } from './alm-severe-run-evidence.ts';
import {
    computeAlmSevereServerResends,
    type AlmSevereServerResendMeasure
} from './compute-alm-severe-server-resends.ts';
import { computeAlmSevereSpentReceipts, type AlmSevereSpentReceipts } from './compute-alm-severe-spent-receipts.ts';
import { computeAlmSevereStanding, type AlmSevereStanding } from './compute-alm-severe-standing.ts';
import {
    ALM_SEVERE_PLAYER_ROLES,
    ALM_SEVERE_STREAM_INTERVALS_MS,
    ALM_SEVERE_STREAM_LIFETIMES_MS,
    type AlmSeverePlayerRole
} from './create-alm-severe-stream-recipes.ts';
import type { AlmSeverePhaseLengths, AlmSevereRunParameters } from './decode-alm-severe-run-parameters.ts';
import { toAlmSevereLinkEstimates, type AlmSevereLinkEstimates } from './to-alm-severe-link-estimates.ts';

export interface CreateAlmSevereRunFileInput {
    readonly runId: string;
    readonly build: AlmSevereRunBuild;
    readonly processor: AlmSevereRunProcessor;
    readonly parameters: AlmSevereRunParameters;
    /** The database the run's API itself answered it runs on. */
    readonly apiMode: string;
    /** The settings the run's API was started with that are not the product's defaults, by variable name. */
    readonly serverSettings: Readonly<Record<string, string>>;
    readonly evidence: AlmSevereRunEvidence;
    readonly applied: readonly AlmSevereImpairmentRun.AppliedChange[];
    /** Of every phase, from the set-up to the tail. */
    readonly traffic: readonly AlmSeverePhaseTraffic[];
    /** What the relays stated at the end of the run. */
    readonly relaysAtEnd: AlmLaneNetworkRelayTraffic;
    /** Where the control server keeps every event the pages forwarded. */
    readonly journalPath: string;
    readonly cells: readonly AlmSevereCellRecord[];
    /** The run as decoded; the left holds every issue of the decoder that refused it. */
    readonly record: Either<readonly string[], AlmSevereRunRecord>;
}

/** What the run was built from. Figures compare only between runs with the same main commit. */
export interface AlmSevereRunBuild {
    /** The branch commit checked out. */
    readonly commit: string;
    /** The newest commit of main that the branch commit holds. */
    readonly mainCommit: string;
    /** Whether the checkout held changes the commit does not. */
    readonly hasUncommittedChanges: boolean;
}

/** Of the machine that ran the pages, the relays and the API together. */
export interface AlmSevereRunProcessor {
    readonly model: string;
    readonly count: number;
}

/** What the file of every run states, whatever became of it. */
interface AlmSevereRunSetup {
    readonly schemaVersion: 1;
    readonly runId: string;
    readonly build: AlmSevereRunBuild;
    /** Figures of two processors differ by the processor too. The baseline's own files, of 9da1c8327, do not have it. */
    readonly processor: AlmSevereRunProcessor;
    readonly entryLimit: AlmSevereEntryLimit;
    /** Each figure beside where it comes from. */
    readonly condition: AlmSevereCondition;
    readonly carrier: AlmConformanceCarrier;
    readonly seed: number;
    readonly phaseLengths: AlmSeverePhaseLengths;
    readonly hasTrialPhases: boolean;
    /** As the API stated it. A run on any other than `postgres` is a trial. */
    readonly apiMode: string;
    readonly serverSettings: Readonly<Record<string, string>>;
    readonly stream: Readonly<{
        intervalsMs: typeof ALM_SEVERE_STREAM_INTERVALS_MS;
        lifetimesMs: typeof ALM_SEVERE_STREAM_LIFETIMES_MS;
    }>;
    readonly applied: readonly Omit<AlmSevereImpairmentRun.AppliedChange, 'trafficBefore'>[];
    readonly relayTraffic: readonly AlmSeverePhaseTraffic[];
    /** Every cell the run was to run after its stream, in that order. */
    readonly cells: readonly AlmSevereCellRecord[];
}

/** One run of the profile, as its JSON file holds it. */
export interface AlmSevereRunFile extends AlmSevereRunSetup {
    readonly kind: 'run';
    readonly standing: AlmSevereStanding;
    readonly measures: AlmSevereRunMeasures;
    /** Each step of each page's own way back, and of the one the profile triggered. */
    readonly wayBackSteps: readonly AlmSevereWayBackStep[];
    readonly failedRoomReadings: readonly Readonly<{ atEpochMs: number; reason: string; }>[];
    readonly linkEstimates: AlmSevereLinkEstimates;
    readonly spentReceipts: AlmSevereSpentReceipts;
    /** By phase; the tail's holds what the server published again of the last commands of the recovery. */
    readonly serverResends: readonly AlmSevereServerResendMeasure[];
    /** The counts those are the differences of. */
    readonly serverResendReadings: readonly AlmSevereServerResendReading[];
    readonly limits: readonly string[];
    readonly record: AlmSevereRunRecord;
}

/** What a refused run left, to find out why. It holds no record and no measure, so nothing can count it as a run. */
export interface AlmSevereRefusedRunFile extends AlmSevereRunSetup {
    readonly kind: 'refused-run';
    /** Every one. */
    readonly issues: readonly string[];
    /** The rows this file leaves out. */
    readonly journalPath: string;
    readonly evidence: Omit<AlmSevereRunEvidence, 'eventRows'>;
}

export interface AlmSevereWayBackStep {
    readonly playerId: AlmSeverePlayerRole;
    readonly atEpochMs: number;
    readonly step: string;
    /** What the page stated of the step. */
    readonly facts: object;
}

const LIMITS: readonly string[] = [
    'A room of three players stays a star, so the server\'s repair of a dead RTC link, which only a tree follows, is ' +
    'not exercised.',
    'Packet loss is an rtc figure: the relay of the API\'s connections carries TCP, which cannot lose a packet.',
    'A stall holds the bytes of a TCP connection back and drops the packets of UDP.',
    'Nothing here was measured on real phones: every page, both relays and the API ran on one machine.',
    'The TCP relay keeps bytes in order, so under a jittered delay a busy connection\'s delay sits near the longest of ' +
    'the range and not its middle.',
    'The room was joined on a good network: the run says nothing of joining on a bad one.',
    'The figures are of one machine, with PostgreSQL in its own process on that same machine, and are not production ' +
    'figures.',
    'Over ws a `live` message sent just after a `command` is still later than others: the 95th percentile was 42 to 61 ms ' +
    'on a healthy network in two runs, against 16 to 20 ms over rtc in one run. The cause is not known.',
    'A session that fell silent stays listed until its 120 s lease lapses, so listed lags a real drop.',
    'The publishers\' pages recorded every ALM diagnostic, which costs them time a page of an application does not spend.',
    'A retry is counted as the page charged it, when a receipt wait ended. A page whose channel is full holds the copy ' +
    'back, and one whose message had ended or expired sends none, so a retry charged is no copy sent.',
    'Messages whose receipt waits ran out are the pages\' own counts since they last connected, so a phase within which a ' +
    'page connected anew is not measured, unless the page had no connection as the phase began and connected once. A ' +
    'page that relays for another counts that message too, which no phase tells apart. How many of them reached every receiver takes each page for the sender of what ' +
    'it counts, as in a star whose pages all have a link to each other; a publisher that relayed for the other would be ' +
    'counted with it, and a count of the page that sends nothing leaves the figure not measured.',
    'The server\'s copies published again are counted when it published them, for its whole process, which holds this one ' +
    'room, and are `command` sends over ws alone: it publishes no `live` send again, and an rtc send does not pass it.',
    'A link estimate runs on through the phases: what a page answers at the end of one still holds older samples, and its ' +
    'counts are those of the page\'s whole connect.',
    `The control server takes no frame above ${RALLAR_BLACK_BOX_CONTROL_MAX_FRAME_BYTES} bytes, and the result of a page's ` +
    'recipe, which holds every send of the run, ' +
    'can be larger: the page then sends a failure in its place. The record is read from the pages\' logs, where each ' +
    'result stands by itself.',
    '"Back to normal" takes a receiver\'s messages of one kind together, from both publishers at the page that only ' +
    'receives: there the slower publisher of the two can stay late unseen, as long as its messages arrive.',
    '"Back to normal" is told in steps of 1 s and from ten of them in a row, so a shorter return is not seen, and none ' +
    'that began in the last 10 s of the recovery phase.',
    `A second is normal with a median age up to ${ALM_SEVERE_NORMAL_TOLERANCE_MS} ms above the settled median, ` +
    'so a lasting delay smaller than about that reads as back to normal.',
    'The time until back to normal is reported only over ws, for both kinds of message, and judges no mechanism there: on ' +
    'a healthy network its rule failed too often. Over rtc and rtc-with-ws-fallback it may (D1351).',
    'The relays start to count the settled phase when the harness has seen the first send of both publishers, so what ' +
    'they carried in up to about its first 0.3 s is counted as the set-up\'s.',
    'A missing message is told by how far the pages\' logs show it got, and not by why. A channel sends a lost datagram ' +
    'again by itself, and no page logs that, so no message is said to be lost, late or refused because of packet loss.',
    'A message without a trace at its receiver may have ended at its sender, at the server or on the way.',
    'A page refuses a message as expired by its own estimate of the server\'s clock, so it can refuse one before the ' +
    'deadline the message carries.',
    'A failed cell did not meet the limits the conformance lane gives it, which are set for a good network: the feature ' +
    'did not work within them on this one, and that alone is no product bug.',
    'A cell\'s network turns bad once the harness has read that every role is armed, which can be after its first sends; ' +
    'each cell states by how much. One that ends before the first stall of its condition meets none.',
    'The cell that reloads a page has a good network again before the new document loads, so it says nothing of joining ' +
    'a room on a bad one.'
];

/**
 * The run's file: the left when its pages' logs left no record, or when the relays do not show that the run went through
 * them, with the issues of both.
 */
export function createAlmSevereRunFile(
    input: CreateAlmSevereRunFileInput
): Either<AlmSevereRefusedRunFile, AlmSevereRunFile> {
    const { parameters, evidence, build, traffic, relaysAtEnd, journalPath, record } = input;
    const issues = [
        ...(record.left ?? []),
        ...validateAlmSevereRunTraffic({ phases: traffic, atEnd: relaysAtEnd, carrier: parameters.carrier })
    ];
    if (record.right === undefined || issues.length > 0) {
        const { eventRows: _, ...kept } = evidence;
        return Either.ofLeft({ kind: 'refused-run', ...toSetup(input), issues, journalPath, evidence: kept });
    }
    return Either.ofRight({
        kind: 'run',
        ...toSetup(input),
        standing: computeAlmSevereStanding({
            entryLimit: parameters.entryLimit,
            hasTrialPhases: parameters.hasTrialPhases,
            apiMode: input.apiMode,
            hasUncommittedChanges: build.hasUncommittedChanges
        }),
        measures: computeAlmSevereRunMeasures(record.right),
        wayBackSteps: toWayBackSteps(evidence),
        failedRoomReadings: evidence.roomReadings.flatMap(({ atEpochMs, answer }) =>
            answer.left === undefined ? [] : [{ atEpochMs, reason: answer.left }]
        ),
        linkEstimates: toAlmSevereLinkEstimates(evidence.linkEstimates),
        spentReceipts: computeAlmSevereSpentReceipts(evidence.linkEstimates, record.right),
        serverResends: computeAlmSevereServerResends(evidence.serverResends),
        serverResendReadings: evidence.serverResends,
        limits: LIMITS,
        record: record.right
    });
}

/** A refused run's name says so too, for a reader that takes the files of a directory by their names. */
export function toAlmSevereRunFileName({ kind, runId }: AlmSevereRunFile | AlmSevereRefusedRunFile): string {
    return kind === 'run' ? `${runId}.json` : `${runId}.refused.json`;
}

function toSetup(
    { runId, build, processor, parameters, apiMode, serverSettings, applied, traffic, cells }:
        CreateAlmSevereRunFileInput
): AlmSevereRunSetup {
    return {
        schemaVersion: 1,
        runId,
        build,
        processor,
        entryLimit: parameters.entryLimit,
        condition: parameters.condition,
        carrier: parameters.carrier,
        seed: parameters.seed,
        phaseLengths: parameters.phaseLengths,
        hasTrialPhases: parameters.hasTrialPhases,
        apiMode,
        serverSettings,
        stream: {
            intervalsMs: ALM_SEVERE_STREAM_INTERVALS_MS,
            lifetimesMs: ALM_SEVERE_STREAM_LIFETIMES_MS
        },
        applied: applied.map(({ change, changedAtEpochMs }) => ({ change, changedAtEpochMs })),
        relayTraffic: traffic,
        cells
    };
}

function toWayBackSteps({ agentIds, eventRows }: AlmSevereRunEvidence): readonly AlmSevereWayBackStep[] {
    return decodeAlmSeverePageEvents(eventRows)
        .filter(({ topic }) => topic.startsWith(ALM_SEVERE_REJOIN_TOPIC_PREFIX))
        .flatMap(({ agentId, atEpochMs, topic, data }) =>
            ALM_SEVERE_PLAYER_ROLES
                .filter((playerId) => agentIds[playerId] === agentId)
                .map((playerId) => ({
                    playerId,
                    atEpochMs,
                    step: topic.slice(ALM_SEVERE_REJOIN_TOPIC_PREFIX.length),
                    facts: data
                }))
        );
}
