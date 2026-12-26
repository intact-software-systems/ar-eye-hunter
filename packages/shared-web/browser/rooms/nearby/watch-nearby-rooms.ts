import type { NearbyRoom, NearbyRoomObservation } from '@shared/api/nearby/nearby-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { createDefaultElapsedTimers, type Timers } from '@shared/resilience/timers.ts';
import { startRepeating } from '@shared/resilience/timing/start-repeating.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { BrowserActivity } from '../../browser-activity.ts';
import type { RallarAuthFacade } from '../../session/rallar-auth-facade.ts';
import { readNearbyRooms } from './nearby-room-api.ts';

export interface NearbyRoomWatch {
    readonly scope: StateScope;
    readonly auth: Pick<RallarAuthFacade, 'onChange'>;
    readonly onChange: (rooms: readonly NearbyRoom[], error: Error | undefined) => void;
}

export interface NearbyRoomWatchDependencies {
    readonly timers: Timers;
    readonly activity: BrowserActivity;
    readonly read: typeof readNearbyRooms;
}

export function watchNearbyRooms(watch: NearbyRoomWatch, dependencies: NearbyRoomWatchDependencies = {
    timers: createDefaultElapsedTimers(),
    activity: new BrowserActivity(),
    read: readNearbyRooms
}): () => void {
    let stopSearch: (() => void) | undefined;
    let generation: number | null = 0;
    const restart = () => {
        if (generation === null) {
            return;
        }
        const current = ++generation;
        stopSearch?.();
        if (current !== generation) {
            return;
        }
        // Clearing the view can synchronously unsubscribe or trigger a newer auth change.
        watch.onChange([], undefined);
        if (generation !== current || !dependencies.activity.isActive()) {
            return;
        }
        const stop = startSearch(watch, dependencies);
        if (generation === current) {
            stopSearch = stop;
        }
        else {
            stop();
        }
    };
    const endActivity = dependencies.activity.onChange(restart);
    const endAuth = watch.auth.onChange(restart, { emitCurrent: false });
    restart();
    return () => {
        generation = null;
        endActivity();
        endAuth();
        stopSearch?.();
    };
}

function startSearch(watch: NearbyRoomWatch, dependencies: NearbyRoomWatchDependencies): () => void {
    const { timers, read } = dependencies;
    const controller = new AbortController();
    let cancelExpiry: (() => void) | undefined;
    const publish = (observation: NearbyRoomObservation, startedMs: number) => {
        if (controller.signal.aborted) {
            return;
        }
        cancelExpiry?.();
        // Count the full round trip against the lease so a slow response cannot extend its lifetime.
        const now = observation.observedAtEpochMs + (timers.nowMs() - startedMs);
        const current = observation.rooms.filter((room) => room.expiresAtEpochMs > now);
        if (current.length) {
            const earliest = Math.min(...current.map((room) => room.expiresAtEpochMs));
            cancelExpiry = timers.schedule(() => publish(observation, startedMs), earliest - now);
        }
        watch.onChange(current, undefined);
    };
    const stop = startRepeating({
        timers,
        intervalMs: 5000,
        firstRun: 'now',
        run: async () => {
            const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
            const startedMs = timers.nowMs();
            let observation: NearbyRoomObservation;
            try {
                observation = await read(watch.scope, signal);
                signal.throwIfAborted();
            }
            catch (error) {
                if (!controller.signal.aborted) {
                    cancelExpiry?.();
                    watch.onChange([], toError(error));
                }
                return;
            }
            publish(observation, startedMs);
        }
    });
    return () => {
        controller.abort();
        stop();
        cancelExpiry?.();
    };
}
