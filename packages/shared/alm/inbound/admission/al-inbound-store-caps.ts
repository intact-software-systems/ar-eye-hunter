import type { ALAdmissionBackend } from '../../al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '../../al-admission-work-backend.ts';
import type { ALInboundAdmissionMutation, ALInboundCommitBundle } from '../al-inbound-admission-store.ts';
import { ALInboundDeliveredMarkerIndex } from './al-inbound-delivered-marker-index.ts';
import { toALInboundDeliveredMarkers } from './al-inbound-delivery-progress.ts';
import { readALInboundOrderingTrackEvicted } from './al-inbound-evicted-ordering-tracks.ts';
import {
    evictALInboundDeliveredMarkersPastCap,
    type ALInboundDeliveredMarkersReport
} from './evict-al-inbound-delivered-markers-past-cap.ts';
import {
    evictALInboundOrderingTracksPastCap,
    type ALInboundOrderingTracksReport
} from './evict-al-inbound-ordering-tracks-past-cap.ts';

export namespace ALInboundStoreCaps {
    export interface Dependencies {
        readonly backend: ALAdmissionWorkBackend;
        readonly namespace: string;
        readonly orderingPrefix: string;
        readonly deliveredPrefix: string;
        readonly orderingTrackTtlMs: number;
        readonly nowMs: () => number;
        /** `undefined` keeps every track until its TTL and runs no eviction pass (D191). */
        readonly maxOrderingTracks: number | undefined;
        readonly reportOrderingTracks: ALInboundOrderingTracksReport | undefined;
        readonly maxDeliveredMarkers: number | undefined;
        readonly reportDeliveredMarkers: ALInboundDeliveredMarkersReport | undefined;
    }
}

/** An inbound store's caps on ordering snapshots and delivered markers (D191): the passes a commit runs past them. */
export class ALInboundStoreCaps {
    private readonly dependencies: ALInboundStoreCaps.Dependencies;
    /** Beside the ordering prefix, not under it: the eviction pass lists that prefix as snapshots. */
    private readonly evictedTracksKey: string;
    /** Absent for a store without a marker cap. */
    private readonly deliveredMarkers: ALInboundDeliveredMarkerIndex | undefined;

    constructor(dependencies: ALInboundStoreCaps.Dependencies) {
        this.dependencies = dependencies;
        this.evictedTracksKey = `${dependencies.namespace}:ordering-evicted`;
        this.deliveredMarkers = dependencies.maxDeliveredMarkers === undefined
            ? undefined
            : new ALInboundDeliveredMarkerIndex();
    }

    /** A store without a cap evicts nothing, so it reads no row. */
    async readTrackEvicted(
        database: Pick<ALAdmissionBackend, 'read'>,
        trackKey: string,
        nowMs: number
    ): Promise<boolean> {
        return this.dependencies.maxOrderingTracks !== undefined && await readALInboundOrderingTrackEvicted({
            database,
            key: this.evictedTracksKey,
            trackKey,
            nowMs
        });
    }

    /** Only a bundle that opens a track or writes its track's first marker can take the store past a cap. */
    async evictPastCaps(bundle: ALInboundCommitBundle): Promise<void> {
        const { backend, maxOrderingTracks, maxDeliveredMarkers, nowMs } = this.dependencies;
        if (maxOrderingTracks !== undefined && opensALInboundOrderingTrack(bundle)) {
            await evictALInboundOrderingTracksPastCap({
                backend,
                orderingPrefix: this.dependencies.orderingPrefix,
                evictedTracksKey: this.evictedTracksKey,
                maxTracks: maxOrderingTracks,
                orderingTrackTtlMs: this.dependencies.orderingTrackTtlMs,
                nowMs: nowMs(),
                report: this.dependencies.reportOrderingTracks
            });
        }
        if (this.deliveredMarkers !== undefined && maxDeliveredMarkers !== undefined) {
            await this.evictDeliveredMarkersPastCap(bundle, this.deliveredMarkers, maxDeliveredMarkers);
        }
    }

    recordDeliveredMarkers(mutations: readonly ALInboundAdmissionMutation[]): void {
        toALInboundDeliveredMarkers(mutations).forEach((marker) => this.deliveredMarkers?.record(marker));
    }

    /** Every committed marker write reaches the index; only a track's first marker runs the pass. */
    private async evictDeliveredMarkersPastCap(
        bundle: ALInboundCommitBundle,
        index: ALInboundDeliveredMarkerIndex,
        maxMarkers: number
    ): Promise<void> {
        this.recordDeliveredMarkers(bundle.mutations);
        if (writesALInboundFirstDeliveredMarker(bundle)) {
            await evictALInboundDeliveredMarkersPastCap({
                backend: this.dependencies.backend,
                deliveredPrefix: this.dependencies.deliveredPrefix,
                namespace: this.dependencies.namespace,
                index,
                maxMarkers,
                nowMs: this.dependencies.nowMs(),
                report: this.dependencies.reportDeliveredMarkers
            });
        }
    }
}

/** A bundle that writes the first snapshot of its track: the only commit that can take the store past its cap. */
function opensALInboundOrderingTrack(bundle: ALInboundCommitBundle): boolean {
    return bundle.observations.ordering?.snapshot === undefined &&
        bundle.mutations.some((mutation) => mutation.kind === 'set-ordering');
}

/** A bundle that writes a marker its track did not hold: the only commit that can take the markers past their cap. */
function writesALInboundFirstDeliveredMarker(bundle: ALInboundCommitBundle): boolean {
    return bundle.observations.deliveryProgress?.value === undefined &&
        bundle.mutations.some((mutation) => mutation.kind === 'set-delivery-progress');
}
