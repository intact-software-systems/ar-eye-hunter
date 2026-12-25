import type { AlmConformanceCarrier } from '../../alm-conformance-carriers.ts';
import type { AlmSevereImpairmentRun } from '../alm-severe-impairment-run.ts';
import type { AlmSevereCondition, AlmSevereEntryLimit } from '../create-alm-severe-conditions.ts';
import type { AlmSevereRunRecord } from '../measures/alm-severe-run-record.ts';
import { computeAlmSevereRunMeasures, type AlmSevereRunMeasures } from '../measures/compute-alm-severe-run-measures.ts';
import type { AlmSevereRunEvidence } from './alm-severe-run-evidence.ts';
import {
    ALM_SEVERE_PAYLOAD_BYTES,
    ALM_SEVERE_PLAYER_ROLES,
    ALM_SEVERE_STREAM_INTERVALS_MS,
    ALM_SEVERE_STREAM_LIFETIMES_MS,
    type AlmSeverePlayerRole
} from './create-alm-severe-stream-recipes.ts';
import { decodeAlmSeverePageEvents } from './decode-alm-severe-page-events.ts';
import type { AlmSevereRunParameters } from './decode-alm-severe-run-parameters.ts';
import type { AlmSeverePhaseTraffic } from './run-alm-severe-phases.ts';

export interface CreateAlmSevereRunFileInput {
    readonly runId: string;
    readonly build: AlmSevereRunBuild;
    readonly parameters: AlmSevereRunParameters;
    /** The settings the run's API was started with that are not the product's defaults, by variable name. */
    readonly serverSettings: Readonly<Record<string, string>>;
    readonly evidence: AlmSevereRunEvidence;
    readonly applied: readonly AlmSevereImpairmentRun.AppliedChange[];
    readonly traffic: readonly AlmSeverePhaseTraffic[];
    readonly record: AlmSevereRunRecord;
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

/** One run of the profile, as its JSON file holds it. */
export interface AlmSevereRunFile {
    readonly schemaVersion: 1;
    readonly standing: string;
    readonly runId: string;
    readonly build: AlmSevereRunBuild;
    readonly entryLimit: AlmSevereEntryLimit;
    /** Each figure beside where it comes from. */
    readonly condition: AlmSevereCondition;
    readonly carrier: AlmConformanceCarrier;
    readonly seed: number;
    readonly hasTrialPhases: boolean;
    readonly apiMode: 'memory';
    readonly serverSettings: Readonly<Record<string, string>>;
    readonly stream: Readonly<{
        intervalsMs: typeof ALM_SEVERE_STREAM_INTERVALS_MS;
        lifetimesMs: typeof ALM_SEVERE_STREAM_LIFETIMES_MS;
        payloadBytes: number;
    }>;
    readonly applied: readonly Omit<AlmSevereImpairmentRun.AppliedChange, 'trafficBefore'>[];
    readonly relayTraffic: readonly AlmSeverePhaseTraffic[];
    readonly measures: AlmSevereRunMeasures;
    /** Each step of each page's own way back, and of the one the profile triggered. */
    readonly wayBackSteps: readonly AlmSevereWayBackStep[];
    readonly failedRoomReadings: readonly Readonly<{ atEpochMs: number; reason: string; }>[];
    readonly linkEstimate: Readonly<{ kind: 'not-measured'; reason: string; }>;
    readonly limits: readonly string[];
    readonly record: AlmSevereRunRecord;
}

export interface AlmSevereWayBackStep {
    readonly playerId: AlmSeverePlayerRole;
    readonly atEpochMs: number;
    readonly step: string;
    /** What the page stated of the step. */
    readonly facts: object;
}

const REJOIN_TOPIC_PREFIX = 'rallar.browser.rejoin.';
const STANDING =
    'TRIAL, never a baseline: this build lacks #1268, which changes the entry limit, when a page gives up ' +
    'and so what a bad network does to a room.';
const LIMITS: readonly string[] = [
    'A room of three players stays a star, so the server\'s repair of a dead RTC link, which only a tree follows, is ' +
    'not exercised.',
    'Packet loss is an rtc figure: the relay of the API\'s connections carries TCP, which cannot lose a packet.',
    'A stall holds the bytes of a TCP connection back and drops the packets of UDP.',
    'Nothing here was measured on real phones: every page, both relays and the API ran on one machine.',
    'The TCP relay keeps bytes in order, so under a jittered delay a busy connection\'s delay sits near the longest of ' +
    'the range and not its middle.',
    'The room was joined on a good network: the run says nothing of joining on a bad one.',
    'The API ran in memory, so these figures are a floor set by the network and not production figures.',
    'A session that fell silent stays listed until its 120 s lease lapses, so listed lags a real drop.',
    'The publishers\' pages recorded every ALM diagnostic, which costs them time a page of an application does not spend.',
    'A resend after a receipt timeout is counted when its attempt ran; one that found its message ended or expired sent ' +
    'no copy and is counted too.',
    'The copies the server writes again are not measured.'
];

export function createAlmSevereRunFile(input: CreateAlmSevereRunFileInput): AlmSevereRunFile {
    const { runId, build, parameters, serverSettings, evidence, applied, traffic, record } = input;
    return {
        schemaVersion: 1,
        standing: STANDING,
        runId,
        build,
        entryLimit: parameters.entryLimit,
        condition: parameters.condition,
        carrier: parameters.carrier,
        seed: parameters.seed,
        hasTrialPhases: parameters.hasTrialPhases,
        apiMode: 'memory',
        serverSettings,
        stream: {
            intervalsMs: ALM_SEVERE_STREAM_INTERVALS_MS,
            lifetimesMs: ALM_SEVERE_STREAM_LIFETIMES_MS,
            payloadBytes: ALM_SEVERE_PAYLOAD_BYTES
        },
        applied: applied.map(({ change, changedAtEpochMs }) => ({ change, changedAtEpochMs })),
        relayTraffic: traffic,
        measures: computeAlmSevereRunMeasures(record),
        wayBackSteps: toWayBackSteps(evidence),
        failedRoomReadings: evidence.roomReadings.flatMap(({ atEpochMs, answer }) =>
            answer.left === undefined ? [] : [{ atEpochMs, reason: answer.left }]
        ),
        linkEstimate: {
            kind: 'not-measured',
            reason: 'The page runtime offers no command and no stats field that reads readLinkEstimateDiagnostics().'
        },
        limits: LIMITS,
        record
    };
}

function toWayBackSteps({ agentIds, eventRows }: AlmSevereRunEvidence): readonly AlmSevereWayBackStep[] {
    return decodeAlmSeverePageEvents(eventRows)
        .filter(({ topic }) => topic.startsWith(REJOIN_TOPIC_PREFIX))
        .flatMap(({ agentId, atEpochMs, topic, data }) =>
            ALM_SEVERE_PLAYER_ROLES
                .filter((playerId) => agentIds[playerId] === agentId)
                .map((playerId) => ({
                    playerId,
                    atEpochMs,
                    step: topic.slice(REJOIN_TOPIC_PREFIX.length),
                    facts: data
                }))
        );
}
