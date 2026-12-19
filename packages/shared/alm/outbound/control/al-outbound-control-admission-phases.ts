export namespace ALOutboundControlAdmissionPhases {
    export interface Input {
        readonly nowMs: () => number;
        readonly getReadOperationCount: () => number;
    }

    /** One control admission's duration split by phase; the six durations sum to the admission's `durationMs`. */
    export interface Fields {
        /** The repair authority's reads: the message the control names and, for a room send, its repair plan. */
        readonly authorityReadDurationMs: number;
        /** Every attempt's decision surface and effect slots, read outside its commit. */
        readonly decisionReadDurationMs: number;
        /** The proof of who spoke a recipient's control, read once for the admission. */
        readonly recipientProofDurationMs: number;
        /** Every conditional write the attempts opened, from its start to its settlement, lost ones included. */
        readonly commitDurationMs: number;
        /** The work row a control that lost every commit is retained as, and the answer read from it. */
        readonly retainDurationMs: number;
        /** What no phase covers: decoding, compute, validate, settlement statements, and turns between awaits. */
        readonly otherDurationMs: number;
        /** Admission-store round trips observed while the read phases ran, as `commit-phases` counts them. */
        readonly readOperationCount: number;
        /** The conditional writes the attempts opened: above one, an attempt lost its write race. */
        readonly commitAttemptCount: number;
    }
}

type ALOutboundControlAdmissionPhase = 'authorityRead' | 'decisionRead' | 'recipientProof' | 'commit' | 'retain';

/**
 * Splits one control admission's duration into the phases it awaited, so a slow admission says whether its store's
 * reads, its commits, its retained row or its repair plan spent the time. It times and counts only: no phase's result
 * passes through it changed.
 */
export class ALOutboundControlAdmissionPhases {
    private readonly input: ALOutboundControlAdmissionPhases.Input;
    private readonly durationsMs: Record<ALOutboundControlAdmissionPhase, number> = {
        authorityRead: 0,
        decisionRead: 0,
        recipientProof: 0,
        commit: 0,
        retain: 0
    };
    private readOperationCount = 0;
    private commitAttemptCount = 0;

    constructor(input: ALOutboundControlAdmissionPhases.Input) {
        this.input = input;
    }

    async withAuthorityRead<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('authorityRead', read);
    }

    async withDecisionRead<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('decisionRead', read);
    }

    async withRecipientProof<T>(read: () => Promise<T>): Promise<T> {
        return await this.withReadPhase('recipientProof', read);
    }

    async withCommit<T>(commit: () => Promise<T>): Promise<T> {
        this.commitAttemptCount += 1;
        return await this.withPhase('commit', commit);
    }

    async withRetain<T>(retain: () => Promise<T>): Promise<T> {
        return await this.withPhase('retain', retain);
    }

    /** The phases of an admission that took `durationMs` in all; what they do not cover is `otherDurationMs`. */
    toFields(durationMs: number): ALOutboundControlAdmissionPhases.Fields {
        const { authorityRead, decisionRead, recipientProof, commit, retain } = this.durationsMs;
        return {
            authorityReadDurationMs: authorityRead,
            decisionReadDurationMs: decisionRead,
            recipientProofDurationMs: recipientProof,
            commitDurationMs: commit,
            retainDurationMs: retain,
            otherDurationMs: Math.max(0, durationMs - authorityRead - decisionRead - recipientProof - commit - retain),
            readOperationCount: this.readOperationCount,
            commitAttemptCount: this.commitAttemptCount
        };
    }

    private async withReadPhase<T>(phase: ALOutboundControlAdmissionPhase, read: () => Promise<T>): Promise<T> {
        const operationsBefore = this.input.getReadOperationCount();
        try {
            return await this.withPhase(phase, read);
        }
        finally {
            this.readOperationCount += this.input.getReadOperationCount() - operationsBefore;
        }
    }

    private async withPhase<T>(phase: ALOutboundControlAdmissionPhase, run: () => Promise<T>): Promise<T> {
        const startedAtMs = this.input.nowMs();
        try {
            return await run();
        }
        finally {
            this.durationsMs[phase] += Math.max(0, this.input.nowMs() - startedAtMs);
        }
    }
}
