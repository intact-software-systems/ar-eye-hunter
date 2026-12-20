import type { ALAdmissionBackend } from '../../al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '../../al-admission-work-backend.ts';
import type { ALInboundAdmissionMutation, ALInboundCommitBundle } from '../al-inbound-admission-store.ts';
import type { ALSessionConversationChange } from '../session-conversation/al-session-conversation-read.ts';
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

/** A marker the index knows: its track and the expiry the store last wrote for it. */
export interface ALInboundIndexedMarker {
    readonly trackKey: string;
    readonly expireAtTimestamp: number;
}

/**
 * The delivered markers one capped inbound store holds, in the order their expiry last moved forward, so the least
 * recently admitted track's marker is the head: found, moved and forgotten in O(1).
 *
 * The order is not strictly the expiry order: a marker's expiry also covers its buffered releases, which may outlive
 * the track TTL. An expired marker behind a live head therefore stays counted until it reaches the head, so `count` is
 * an upper bound, and a pass that meets such a marker counts its removal against the excess it inflated.
 *
 * The index learns a marker from the store's own commits. `load` adds the rows the store held before the index
 * existed, earliest expiry first, ahead of every marker a commit already named.
 */
export class ALInboundDeliveredMarkerIndex {
    #loaded = false;
    #markers = new Map<string, number>();

    get loaded(): boolean {
        return this.#loaded;
    }

    /** Called once, before the first eviction. */
    load(held: readonly ALInboundIndexedMarker[]): void {
        const unnamed = held
            .filter((marker) => !this.#markers.has(marker.trackKey))
            .sort((left, right) => left.expireAtTimestamp - right.expireAtTimestamp);
        this.#markers = new Map([
            ...unnamed.map((marker): [string, number] => [marker.trackKey, marker.expireAtTimestamp]),
            ...this.#markers
        ]);
        this.#loaded = true;
    }

    /** A committed marker write; a later expiry moves the marker behind every other marker. */
    record(marker: ALInboundIndexedMarker): void {
        const known = this.#markers.get(marker.trackKey);
        if (known !== undefined && known >= marker.expireAtTimestamp) {
            return;
        }
        this.#markers.delete(marker.trackKey);
        this.#markers.set(marker.trackKey, marker.expireAtTimestamp);
    }

    forget(trackKey: string): void {
        this.#markers.delete(trackKey);
    }

    /**
     * The markers from the least recently admitted, read lazily from the live map after the expired heads are dropped:
     * a marker the caller forgets is not read again, and one it records again is read once more after the others.
     */
    *getOldest(nowMs: number): Generator<ALInboundIndexedMarker> {
        this.#dropExpiredHeads(nowMs);
        for (const [trackKey, expireAtTimestamp] of this.#markers) {
            yield { trackKey, expireAtTimestamp };
        }
    }

    /** The markers the index holds once the expired heads are dropped, so a departed sender's markers leave it. */
    count(nowMs: number): number {
        this.#dropExpiredHeads(nowMs);
        return this.#markers.size;
    }

    #dropExpiredHeads(nowMs: number): void {
        for (const [trackKey, expireAtTimestamp] of this.#markers) {
            if (expireAtTimestamp > nowMs) {
                return;
            }
            this.#markers.delete(trackKey);
        }
    }
}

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
        /** A removal write's place among the store's commits (`ALSessionConversationChange.commitNumber`). */
        readonly takeCommitNumber: () => number;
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

    /** Whether the store keeps a cap on its ordering snapshots: one without evicts none, and reads no evicted row. */
    hasOrderingTrackCap(): boolean {
        return this.dependencies.maxOrderingTracks !== undefined;
    }

    async readTrackEvicted(
        database: Pick<ALAdmissionBackend, 'read'>,
        trackKey: string,
        nowMs: number
    ): Promise<boolean> {
        return await readALInboundOrderingTrackEvicted({ database, key: this.evictedTracksKey, trackKey, nowMs });
    }

    /** Only a bundle that opens a track or writes its track's first marker can take the store past a cap. */
    /** Answers the change of the write that removed ordering tracks' records, if the pass removed any. */
    async evictPastCaps(bundle: ALInboundCommitBundle): Promise<ALSessionConversationChange | undefined> {
        const { backend, maxOrderingTracks, maxDeliveredMarkers, nowMs } = this.dependencies;
        let removed: ALSessionConversationChange | undefined;
        if (maxOrderingTracks !== undefined && opensALInboundOrderingTrack(bundle)) {
            removed = await evictALInboundOrderingTracksPastCap({
                backend,
                orderingPrefix: this.dependencies.orderingPrefix,
                evictedTracksKey: this.evictedTracksKey,
                maxTracks: maxOrderingTracks,
                orderingTrackTtlMs: this.dependencies.orderingTrackTtlMs,
                nowMs: nowMs(),
                report: this.dependencies.reportOrderingTracks,
                takeCommitNumber: this.dependencies.takeCommitNumber
            });
        }
        if (this.deliveredMarkers !== undefined && maxDeliveredMarkers !== undefined) {
            await this.evictDeliveredMarkersPastCap(bundle, this.deliveredMarkers, maxDeliveredMarkers);
        }
        return removed;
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
