import type { ALCongestionCounters } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { decodeRallarBlackBoxTestResult } from '../../../../../composite-results.ts';
import {
    computeRoomEntries,
    type RoomEntries
} from '../../../../../distributed-artifact-analysis/room-entries/compute-room-entries.ts';
import type { RallarBlackBoxTestResult } from '../../../../../rallar-black-box-test-contracts.ts';
import { decodeRecord } from '../../../../../runtime/decode-runtime-result-values.ts';
import type { RallarBlackBoxTestAlmUsage } from '../../../../../runtime/runtime-stats-contracts.ts';
import {
    toPublicationWorkloadCommandPrefix,
    type PublicationWorkloadRoleKind
} from '../../create-publication-workload-recipes.ts';

import type { PublicationWorkloadAgentRun } from '../decode-publication-workload-agent-runs.ts';
import {
    computePublicationWorkloadConnectionReport,
    computePublicationWorkloadRelayedBytes,
    type PublicationWorkloadConnectionReport
} from './compute-publication-workload-connection-report.ts';
import {
    decodePublicationWorkloadStatsSamples,
    type PublicationWorkloadStatsSample
} from './decode-publication-workload-stats-samples.ts';

const COMMAND_RESULT_TOPIC = 'rallar.bb.command.result';
const ROLE_KINDS: readonly PublicationWorkloadRoleKind[] = ['publisher', 'subscriber', 'excluded'];
const CONNECT_COMMAND_IDS = ROLE_KINDS.map((kind) => `${toPublicationWorkloadCommandPrefix(kind)}-connect`);

/** What the run's pages recorded of themselves beside their frames. None of it is judged. */
export interface PublicationWorkloadRecordings extends PublicationWorkloadConnectionReport {
    readonly roomEntries: RoomEntries;
    readonly agents: readonly PublicationWorkloadAgentRecording[];
}

/** One agent's recordings; `null` for each the evidence does not hold. */
export interface PublicationWorkloadAgentRecording {
    readonly agentId: string;
    readonly connect: PublicationWorkloadConnect | null;
    /** The stats that hold a page reading: one every 5 s while the page is connected and its recipe runs, by default. */
    readonly samples: number;
    readonly relayedBytes: number | null;
    readonly highestAlm: PublicationWorkloadAlmLevels | null;
    readonly highestCongestion: ALCongestionCounters | null;
}

interface PublicationWorkloadConnect {
    readonly ok: boolean;
    /**
     * The connect command's own time, its room join among it. The sign-in is a command before it. Every connect but the
     * room owner's, the first publisher's, also waits here for one ready RTC peer.
     */
    readonly durationMs: number;
}

/** The highest value each count of the page's session ledger stood at in any sample. */
export interface PublicationWorkloadAlmLevels {
    readonly admissions: number;
    readonly bytes: number;
    readonly oldestAgeMs: number;
    readonly tracks: number;
    /** Whether any sample said so. */
    readonly overloaded: boolean;
    readonly orderingTracks: number;
    readonly deliveredMarkers: number;
    readonly repliesHeld: number;
    readonly replyWaitsOpen: number;
    readonly staged: number;
    readonly stagedBytes: number;
    readonly superseded: number;
    readonly expired: number;
    readonly refused: number;
    readonly openCongestionEpisodes: number;
    readonly evictedEdgeStreams: number;
    readonly heldEdgeMessages: number;
    readonly edgeGaps: number;
    readonly edgeLateDrops: number;
    readonly edgeHeldDropped: number;
}

interface PublicationWorkloadAgentEvidence {
    readonly connect: PublicationWorkloadConnect | null;
    readonly samples: readonly PublicationWorkloadStatsSample[];
}

export function computePublicationWorkloadRecordings(
    agentRuns: readonly PublicationWorkloadAgentRun[],
    eventRows: readonly ApiJsonValue[]
): PublicationWorkloadRecordings {
    const agentIds = new Set(agentRuns.map(({ agentId }) => agentId));
    const samples = decodePublicationWorkloadStatsSamples(eventRows).filter(({ agentId }) => agentIds.has(agentId));
    return {
        agents: agentRuns.map((run) =>
            toAgentRecording(run.agentId, {
                connect: resolveConnect(run, eventRows),
                samples: samples.filter(({ agentId }) => agentId === run.agentId)
            })
        ),
        roomEntries: computeRoomEntries([...agentIds], eventRows),
        ...computePublicationWorkloadConnectionReport(samples)
    };
}

/** An agent whose recipe ended without a whole final result still logged the result of its connect. */
function resolveConnect(
    { agentId, results }: PublicationWorkloadAgentRun,
    eventRows: readonly ApiJsonValue[]
): PublicationWorkloadConnect | null {
    const isConnect = ({ commandId }: RallarBlackBoxTestResult): boolean => CONNECT_COMMAND_IDS.includes(commandId);
    const connect = results.find(isConnect) ??
        eventRows.flatMap((row) => decodeLoggedResult(agentId, row)).find(isConnect);
    return connect === undefined ? null : { ok: connect.ok, durationMs: connect.durationMs };
}

function decodeLoggedResult(agentId: string, row: ApiJsonValue): readonly RallarBlackBoxTestResult[] {
    const record = decodeRecord(row);
    const { topic, payload } = decodeRecord(record.value);
    return record.agentId === agentId && topic === COMMAND_RESULT_TOPIC
        ? decodeRallarBlackBoxTestResult(payload).fold(() => [], (result) => [result])
        : [];
}

function toAgentRecording(
    agentId: string,
    { connect, samples }: PublicationWorkloadAgentEvidence
): PublicationWorkloadAgentRecording {
    return {
        agentId,
        connect,
        samples: new Set(samples.map(({ atEpochMs }) => atEpochMs)).size,
        relayedBytes: computePublicationWorkloadRelayedBytes(samples),
        highestAlm: computeHighest(samples.flatMap(({ alm }) => alm === undefined ? [] : [toAlmLevels(alm)])),
        highestCongestion: computeHighest(
            samples.flatMap(({ congestion }) => congestion === undefined ? [] : [congestion])
        )
    };
}

function toAlmLevels(alm: RallarBlackBoxTestAlmUsage): PublicationWorkloadAlmLevels {
    const { usage, publication, edgeOrder } = alm;
    return {
        admissions: usage.admissions,
        bytes: usage.bytes,
        oldestAgeMs: usage.oldestAgeMs,
        tracks: usage.tracks,
        overloaded: alm.overloaded,
        orderingTracks: alm.orderingTracks,
        deliveredMarkers: alm.deliveredMarkers,
        repliesHeld: alm.repliesHeld,
        replyWaitsOpen: alm.replyWaitsOpen,
        staged: publication.staged,
        stagedBytes: publication.stagedBytes,
        superseded: publication.counters.superseded,
        expired: publication.counters.expired,
        refused: publication.counters.refused,
        openCongestionEpisodes: alm.congestionEpisodes.openEpisodes,
        evictedEdgeStreams: edgeOrder.evictedStreams,
        heldEdgeMessages: edgeOrder.heldMessages,
        edgeGaps: edgeOrder.gaps,
        edgeLateDrops: edgeOrder.lateDrops,
        edgeHeldDropped: edgeOrder.heldDropped
    };
}

/** Field by field, a flag as true once any reading has it; `null` where there is no reading. */
function computeHighest<TCounts extends { readonly [Name in keyof TCounts]: number | boolean; }>(
    readings: readonly TCounts[]
): TCounts | null {
    return readings.length === 0 ? null : readings.reduce((highest, reading) => {
        const raised = { ...highest };
        for (const name of Object.keys(reading) as (keyof TCounts)[]) {
            if (reading[name] > raised[name]) {
                raised[name] = reading[name];
            }
        }
        return raised;
    });
}
