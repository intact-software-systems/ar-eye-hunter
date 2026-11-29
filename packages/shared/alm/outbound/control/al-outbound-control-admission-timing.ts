import {
    indexedDbTransactionTimings,
    type IndexedDbTransactionMark,
    type IndexedDbTransactionWindow
} from '../../../persistence/indexed-db-transaction-timings.ts';
import type { ALAdmissionBackendConflictError } from '../../ALAdmissionBackendConflictError.ts';

/**
 * Measurement build only (plan P4). Where one control admission's wall time went:
 * - `authority`: the repair-authority read, and a room send's repair plan, before the admission proper;
 * - `read`: the admission's decision surface and its effect slots;
 * - `proof`: the recipient proof, which may re-read the sent copy and verify a signature;
 * - `commit`: the conditional write, from its fence snapshot to its readwrite's end;
 * - `retain`: the work row a parked control leaves.
 */
export type ALOutboundControlAdmissionPhase = 'authority' | 'read' | 'proof' | 'commit' | 'retain';

/**
 * Why an admission parked:
 * - `owner-moved` / `version-moved`: the message's owner row or version row moved between its decision read and its
 *   commit's fence snapshot (another commit for the same message landed in between);
 * - `work-moved`: an effect slot its decision read was written since;
 * - `write-fence`: the fence snapshot matched, but a fenced row moved before the readwrite re-read it
 *   (`parkConflictKey` names the row);
 * - `receipt-conflicts`: a server receipt lost all of its commit attempts.
 */
export type ALOutboundControlParkReason =
    | 'owner-moved'
    | 'version-moved'
    | 'work-moved'
    | 'write-fence'
    | 'receipt-conflicts';

export interface ALOutboundControlAdmissionTimingFields {
    /** The work row id a parked control is retained under: the `effectId` of the drain claim that replays it. */
    readonly effectId: string;
    readonly startedAtMs: number;
    readonly totalMs: number;
    readonly authorityMs: number;
    readonly readMs: number;
    readonly proofMs: number;
    readonly commitMs: number;
    readonly retainMs: number;
    /** What no phase covers: decoding, compute and validate, settlement statements, and turns spent between awaits. */
    readonly otherMs: number;
    /** Admission-store reads counted while the admission ran; a concurrent read of the same store counts too. */
    readonly readOperationCount: number;
    readonly commitAttemptCount: number;
    readonly parkReason?: ALOutboundControlParkReason;
    readonly parkConflictKey?: string;
    /** Every IndexedDB transaction of the page created while the admission ran, by lane. */
    readonly idb: IndexedDbTransactionWindow;
}

export namespace ALOutboundControlAdmissionTiming {
    export interface Input {
        readonly effectId: string;
        readonly nowMs: () => number;
        readonly getReadOperationCount: () => number;
    }
}

export class ALOutboundControlAdmissionTiming {
    private readonly input: ALOutboundControlAdmissionTiming.Input;
    private readonly startedAtMs: number;
    private readonly startedAtMonotonicMs: number;
    private readonly readOperationsBefore: number;
    private readonly transactionMark: IndexedDbTransactionMark;
    private readonly phaseMs: Record<ALOutboundControlAdmissionPhase, number> = {
        authority: 0,
        read: 0,
        proof: 0,
        commit: 0,
        retain: 0
    };
    private commitAttemptCount = 0;
    private parkReason: ALOutboundControlParkReason | undefined;
    private parkConflictKey: string | undefined;

    constructor(input: ALOutboundControlAdmissionTiming.Input) {
        this.input = input;
        this.startedAtMs = input.nowMs();
        this.startedAtMonotonicMs = readMonotonicNowMs();
        this.readOperationsBefore = input.getReadOperationCount();
        this.transactionMark = indexedDbTransactionTimings.mark();
    }

    async withPhase<T>(phase: ALOutboundControlAdmissionPhase, run: () => Promise<T>): Promise<T> {
        const startedAtMs = readMonotonicNowMs();
        if (phase === 'commit') {
            this.commitAttemptCount += 1;
        }
        try {
            return await run();
        }
        finally {
            this.phaseMs[phase] += readMonotonicNowMs() - startedAtMs;
        }
    }

    /** The first reason stated wins: it is the condition that decided the attempt. */
    park(reason: ALOutboundControlParkReason): void {
        this.parkReason ??= reason;
    }

    /** A conflict a backend raised without a reason of the admission's own is the readwrite's fence re-read. */
    parkOnConflict(error: ALAdmissionBackendConflictError): void {
        if (this.parkReason === undefined) {
            this.parkReason = 'write-fence';
            this.parkConflictKey = error.conflictKey;
        }
    }

    toFields(): ALOutboundControlAdmissionTimingFields {
        const totalMs = readMonotonicNowMs() - this.startedAtMonotonicMs;
        const phasedMs = Object.values(this.phaseMs).reduce((sum, value) => sum + value, 0);
        return {
            effectId: this.input.effectId,
            startedAtMs: this.startedAtMs,
            totalMs: roundMs(totalMs),
            authorityMs: roundMs(this.phaseMs.authority),
            readMs: roundMs(this.phaseMs.read),
            proofMs: roundMs(this.phaseMs.proof),
            commitMs: roundMs(this.phaseMs.commit),
            retainMs: roundMs(this.phaseMs.retain),
            otherMs: roundMs(Math.max(0, totalMs - phasedMs)),
            readOperationCount: this.input.getReadOperationCount() - this.readOperationsBefore,
            commitAttemptCount: this.commitAttemptCount,
            ...(this.parkReason === undefined ? {} : { parkReason: this.parkReason }),
            ...(this.parkConflictKey === undefined ? {} : { parkConflictKey: this.parkConflictKey }),
            idb: indexedDbTransactionTimings.summarize(this.transactionMark)
        };
    }
}

/** Runs one phase on a timing when there is one. */
export async function withALOutboundControlAdmissionPhase<T>(
    timing: ALOutboundControlAdmissionTiming | undefined,
    phase: ALOutboundControlAdmissionPhase,
    run: () => Promise<T>
): Promise<T> {
    return timing === undefined ? await run() : await timing.withPhase(phase, run);
}

function roundMs(value: number): number {
    return Math.round(value * 10) / 10;
}

function readMonotonicNowMs(): number {
    return globalThis.performance?.now() ?? Date.now();
}
