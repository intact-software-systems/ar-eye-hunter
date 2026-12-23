import type { RelicHunterEvent, RelicRoundTransitionEvent } from '@relic-hunters/mod.ts';
import type { RallarSubscriptionScope, RallarUnsubscribe } from '@shared-web/browser/rallar.ts';
import type { Timers } from '@shared/resilience/timers.ts';
import { ThrottledFlush } from '@shared/resilience/timing/throttled-flush.ts';

import type { RelicHunterEventSubscription } from '../subscribe-relic-hunter-events.ts';
import type { RelicRoundTransitionSubscription } from '../subscribe-relic-round-transitions.ts';

export namespace RelicRoomSubscription {
    export interface Dependencies {
        readonly timers: Timers;
        onSnapshotRecovery(listener: () => void): RallarUnsubscribe;
        onRoundTransitionMessage(roomId: string, subscription: RelicRoundTransitionSubscription): RallarUnsubscribe;
        onHunterEventMessage(roomId: string, subscription: RelicHunterEventSubscription): RallarUnsubscribe;
    }

    export interface Input {
        readonly deps: Dependencies;
        /** Ends every listener added here. */
        readonly listeners: RallarSubscriptionScope;
        readonly roomId: string;
        readonly principalId: string;
        readonly playerId: string;
        isCurrent(): boolean;
        recover(): Promise<void>;
        onTransition(event: RelicRoundTransitionEvent): void;
        onHunterEvent(event: RelicHunterEvent): void;
    }
}

/** Listens to one room's rounds, hunters and lost messages; several lost messages at once make one recovery. */
export function subscribeRelicRoom(input: RelicRoomSubscription.Input): void {
    const { deps, listeners, roomId } = input;
    const recovery = new ThrottledFlush({
        timers: deps.timers,
        write: async () => {
            if (input.isCurrent()) {
                await input.recover();
            }
        }
    }, { minIntervalMs: 0, firstMarkDelayMs: 0 });
    const changed = () => {
        void recovery.mark(true);
    };
    listeners.add(() => {
        void recovery.stop();
    });
    listeners.add(deps.onSnapshotRecovery(changed));
    listeners.add(deps.onRoundTransitionMessage(roomId, {
        onTransition: (event) => input.onTransition(event),
        onResyncRequired: changed
    }));
    if (!input.isCurrent()) {
        return;
    }
    listeners.add(deps.onHunterEventMessage(roomId, {
        principalId: input.principalId,
        playerId: input.playerId,
        onEvent: (event) => input.onHunterEvent(event)
    }));
}
