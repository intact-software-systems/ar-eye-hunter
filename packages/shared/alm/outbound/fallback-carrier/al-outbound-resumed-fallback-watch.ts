import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALStorageReadiness } from '../../storage/al-storage-readiness.ts';
import {
    ALHeldDurableWorkOwnership,
    awaitALDurableWorkOwned,
    type ALDurableWorkOwnership
} from '../../work/al-durable-work-ownership.ts';
import type { ALOutboundResumedSendRefusedDiagnostic } from './al-outbound-resumed-send-diagnostics.ts';
import type { ALOutboundResumedFallbacks } from './read-al-outbound-resumed-fallbacks.ts';

export namespace ALOutboundResumedFallbackWatch {
    export interface Input {
        /** The session's durable work ownership, which the watch waits for before it reads. */
        readonly ownership: ALDurableWorkOwnership;
        /** Whether the durable lane claims nothing until the first watch has handed its resumed sends over. */
        readonly holdsLane: boolean;
        readonly readResumedFallbacks: () => Promise<ALOutboundResumedFallbacks>;
        readonly nowMs: () => number;
        readonly diagnose: (event: ALOutboundResumedSendRefusedDiagnostic) => void;
    }

    /** The durable lane, ready before the watch reads its rows. */
    export interface DurableLane {
        ready(): Promise<ALStorageReadiness.Outcome>;
    }

    /** The runtime's state the watch reads at the time it runs. */
    export interface Runtime {
        readonly sendSignal: AbortSignal;
        readonly durable: DurableLane;
        readonly isDisposed: () => boolean;
    }
}

/**
 * Hands a watcher the resumed sends of the durable pair that hand over to WS (P4), once the page owns the durable work,
 * and only then lets a held durable lane claim: a settlement of a resumed send never goes out before its watch exists.
 */
export class ALOutboundResumedFallbackWatch {
    /** The ownership the durable lane claims under: held until the first watch has run, when the lane is held. */
    readonly laneOwnership: ALDurableWorkOwnership;
    private readonly hold: ALHeldDurableWorkOwnership | undefined;
    private readonly input: ALOutboundResumedFallbackWatch.Input;

    constructor(input: ALOutboundResumedFallbackWatch.Input) {
        this.input = input;
        this.hold = input.holdsLane ? new ALHeldDurableWorkOwnership(input.ownership) : undefined;
        this.laneOwnership = this.hold ?? input.ownership;
    }

    /**
     * A row the read refuses, such as one another build wrote, is skipped and stated as a `resumed-send-refused`
     * diagnostic; every other row is still handed over. A read that fails, or a runtime disposed first, hands over
     * nothing and still lets the lane claim.
     */
    async watch(
        runtime: ALOutboundResumedFallbackWatch.Runtime,
        watch: (resumed: readonly ALMessage[]) => void
    ): Promise<void> {
        try {
            if (!await awaitALDurableWorkOwned(this.input.ownership, runtime.sendSignal)) {
                return;
            }
            await runtime.durable.ready();
            const read = runtime.isDisposed() ? undefined : await this.input.readResumedFallbacks();
            if (read !== undefined && !runtime.isDisposed()) {
                const atMs = this.input.nowMs();
                for (const refusal of read.refused) {
                    const reason = toError(refusal.cause).message;
                    this.input.diagnose({ kind: 'resumed-send-refused', key: refusal.key, reason, atMs });
                }
                watch(read.resumed);
            }
        }
        finally {
            this.hold?.release();
        }
    }
}
