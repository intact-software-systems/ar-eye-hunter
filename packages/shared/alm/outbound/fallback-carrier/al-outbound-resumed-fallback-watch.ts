import type { ALMessage } from '../../../al-contracts/al-contract.ts';
import type { Unsubscribe } from '../../../cache/RepositoryInterfaces.ts';
import { toError } from '../../../resilience/to-error.ts';
import type { ALStorageReadiness } from '../../storage/al-storage-readiness.ts';
import {
    ALHeldDurableWorkOwnership,
    awaitALDurableWorkOwned,
    type ALDurableWorkOwnership
} from '../../work/al-durable-work-ownership.ts';
import type { ALWorkHold } from '../../work/al-work-loop.ts';
import type { ALOutboundResumedSendRefusedDiagnostic } from './al-outbound-resumed-send-diagnostics.ts';
import type { ALOutboundResumedFallbacks } from './read-al-outbound-resumed-fallbacks.ts';

export namespace ALOutboundResumedFallbackWatch {
    export interface Input {
        /** The session's durable work ownership, which the watch waits for before it reads. */
        readonly ownership: ALDurableWorkOwnership;
        /** Whether the durable and checkpoint lanes claim nothing until the first watch has handed its sends over. */
        readonly holdsLane: boolean;
        readonly nowMs: () => number;
        readonly diagnose: (event: ALOutboundResumedSendRefusedDiagnostic) => void;
    }

    /** A lane whose pair a reload resumes: the durable lane, and the checkpoint lane where the runtime has one. */
    export interface ResumedLane {
        ready(): Promise<ALStorageReadiness.Outcome>;
        readResumedFallbacks(): Promise<ALOutboundResumedFallbacks>;
    }

    /** The checkpoint lane's hold, and how its lane learns that the hold was released. */
    export interface CheckpointHold extends ALWorkHold {
        onReleaseDo(listener: () => void): Unsubscribe;
    }

    /** The runtime's state the watch reads at the time it runs. */
    export interface Runtime {
        readonly sendSignal: AbortSignal;
        readonly lanes: readonly ResumedLane[];
        readonly isDisposed: () => boolean;
    }
}

/**
 * Hands a watcher the resumed sends that hand over to WS (P4), of the durable pair and of the checkpoint pair a reload
 * restored, once the page owns the durable work, and only then lets a held lane claim: a settlement of a resumed send
 * never goes out before its watch exists.
 */
export class ALOutboundResumedFallbackWatch {
    /** The ownership the durable lane claims under: held until the first watch has run, when the lanes are held. */
    readonly laneOwnership: ALDurableWorkOwnership;
    /**
     * Holds the checkpoint lane's work while the page owns the durable work and the first watch has not run, when the
     * lanes are held: a page that owns the work restores its checkpoint, and the restored rows wait for their watch. The
     * lane of a page that does not own the work runs its own sends from memory meanwhile.
     */
    readonly checkpointHold: ALOutboundResumedFallbackWatch.CheckpointHold | undefined;
    private readonly hold: ALHeldDurableWorkOwnership | undefined;
    private readonly input: ALOutboundResumedFallbackWatch.Input;

    constructor(input: ALOutboundResumedFallbackWatch.Input) {
        this.input = input;
        const hold = input.holdsLane ? new ALHeldDurableWorkOwnership(input.ownership) : undefined;
        this.hold = hold;
        this.laneOwnership = hold ?? input.ownership;
        this.checkpointHold = hold === undefined ? undefined : {
            isHeld: () => input.ownership.isOwned() && !hold.isOwned(),
            onReleaseDo: (listener) => hold.owned.onChangeDo(listener)
        };
    }

    /**
     * A row the read refuses, such as one another build wrote, is skipped and stated as a `resumed-send-refused`
     * diagnostic; every other row is still handed over. A read of any lane that fails, or a runtime disposed first,
     * hands over nothing and still lets the lanes claim.
     */
    async watch(
        runtime: ALOutboundResumedFallbackWatch.Runtime,
        watch: (resumed: readonly ALMessage[]) => void
    ): Promise<void> {
        try {
            if (!await awaitALDurableWorkOwned(this.input.ownership, runtime.sendSignal)) {
                return;
            }
            await Promise.all(runtime.lanes.map((lane) => lane.ready()));
            const reads = runtime.isDisposed()
                ? undefined
                : await Promise.all(runtime.lanes.map((lane) => lane.readResumedFallbacks()));
            if (reads !== undefined && !runtime.isDisposed()) {
                const atMs = this.input.nowMs();
                for (const refusal of reads.flatMap((read) => read.refused)) {
                    const reason = toError(refusal.cause).message;
                    this.input.diagnose({ kind: 'resumed-send-refused', key: refusal.key, reason, atMs });
                }
                watch(reads.flatMap((read) => read.resumed));
            }
        }
        finally {
            this.hold?.release();
        }
    }
}
