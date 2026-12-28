import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';

export interface LiveArenaSnapshotFixture {
    readonly arenaSnapshotRef: { readonly current: ArenaSnapshot | undefined; };
    readonly holdsOwnArenaRef: { current: boolean; };
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
}

/** A page's live arena snapshot as `useArenaRuntimeState` owns it: a write is readable at once, before any render. */
export function createLiveArenaSnapshotFixture(initial: ArenaSnapshot | undefined): LiveArenaSnapshotFixture {
    const arenaSnapshotRef = { current: initial };
    return {
        arenaSnapshotRef,
        holdsOwnArenaRef: { current: false },
        setArenaSnapshot: (snapshot) => {
            arenaSnapshotRef.current = snapshot;
        }
    };
}
