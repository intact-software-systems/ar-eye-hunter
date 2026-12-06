import type { CrdtAppendCommand } from './crdt-mutation-contracts.ts';

/** A registered document policy owns its event grammar and bounded per-document projection. */
export interface CrdtAppendPolicy {
    select(command: CrdtAppendCommand): CrdtAppendSelection | null;
    project(command: CrdtAppendCommand, previous: string | null, expectedSequence: number): string | null;
}

export interface CrdtAppendSelection {
    readonly publisherId: string;
    readonly claims: readonly string[];
    readonly terminal: boolean;
}

export interface CrdtAppendProjectionRead {
    readonly selection: CrdtAppendSelection;
    readonly previous: string | null;
    readonly claimed: boolean;
    readonly claimKeysJson: string;
}

export interface CrdtAppendProjectionWrite {
    readonly documentKey: string;
    readonly sequence: number;
    readonly value: string;
    readonly claimKeysJson: string;
}
