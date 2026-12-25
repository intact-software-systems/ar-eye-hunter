import type { ALOutboundLinkEstimates } from '@shared/alm/outbound/link-estimate/al-outbound-link-estimates.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { ALM_SEVERE_JUDGED_PHASES } from '../measures/compute-alm-severe-delivery-measures.ts';
import type { AlmSeverePhaseTraffic } from './alm-severe-phase-traffic.ts';
import type {
    AlmSevereLinkEstimateReading,
    AlmSevereRunEvidence,
    AlmSevereServerResendCounts,
    AlmSevereServerResendReading
} from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES, type AlmSeverePlayerRole } from './create-alm-severe-stream-recipes.ts';

export interface AlmSeverePhaseEndReadDependencies {
    /** Answers `undefined` for a page that is not connected. */
    readonly readLinkEstimates: (playerId: AlmSeverePlayerRole) => Promise<ALOutboundLinkEstimates.Figures | undefined>;
    /** What the API process has counted since it started. */
    readonly readServerResends: () => Promise<AlmSevereServerResendCounts>;
    /** The wall clock the pages share. */
    readonly nowEpochMs: () => number;
}

export interface AlmSeverePhaseEndReadings {
    /** Starts the reads of the phase that ends now and returns at once: no change of the network waits for an answer. */
    startReads(phase: AlmSeverePhaseTraffic['phase']): void;
    /** Resolves once every read started has its answer. A read that failed is one of the readings and rejects nothing. */
    readAll(): Promise<Pick<AlmSevereRunEvidence, 'linkEstimates' | 'serverResends'>>;
}

/**
 * One read of each page's link estimates at the end of each judged phase, and one of the server's counts at the end of
 * every phase, the set-up's and the tail's too, so that each phase has a count before and after it.
 */
export function createAlmSeverePhaseEndReadings(
    { readLinkEstimates, readServerResends, nowEpochMs }: AlmSeverePhaseEndReadDependencies
): AlmSeverePhaseEndReadings {
    const linkEstimates: Promise<AlmSevereLinkEstimateReading>[] = [];
    const serverResends: Promise<AlmSevereServerResendReading>[] = [];
    return {
        startReads: (phase) => {
            serverResends.push(
                readServerResends()
                    .then((counts) => ({ kind: 'read', counts }) as const, (error) => toFailure(toError(error)))
                    .then((answer) => ({ phase, atEpochMs: nowEpochMs(), answer }))
            );
            const judged = ALM_SEVERE_JUDGED_PHASES.find((candidate) => candidate === phase);
            if (judged === undefined) {
                return;
            }
            linkEstimates.push(...ALM_SEVERE_PLAYER_ROLES.map((playerId) =>
                readLinkEstimates(playerId)
                    .then((figures) =>
                        figures === undefined
                            ? { kind: 'not-connected' } as const
                            : { kind: 'read', figures } as const, (error) => toFailure(toError(error)))
                    .then((answer) => ({ phase: judged, playerId, atEpochMs: nowEpochMs(), answer }))
            ));
        },
        readAll: async () => ({
            linkEstimates: await Promise.all(linkEstimates),
            serverResends: await Promise.all(serverResends)
        })
    };
}

interface FailedAnswer {
    readonly kind: 'failed';
    readonly reason: string;
}

function toFailure(error: Error): FailedAnswer {
    return { kind: 'failed', reason: error.message };
}
