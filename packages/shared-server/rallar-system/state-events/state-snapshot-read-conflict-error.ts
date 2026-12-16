export class StateSnapshotReadConflictError extends Error {
    readonly status = 503;
    readonly code = 'state-snapshot-read-conflict';

    readonly snapshotKey: string;

    constructor(snapshotKey: string) {
        super(`State snapshot changed during read: ${snapshotKey}`);
        this.snapshotKey = snapshotKey;
        this.name = 'StateSnapshotReadConflictError';
    }
}
