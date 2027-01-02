import { KeyedSerialRuns } from '../../../../packages/shared/resilience/keyed-serial-runs.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import type { TableSnapshotStore } from '../persistence/table-snapshot-store.ts';
import type { Roster } from './compute-roster.ts';
import type { Cup } from './cup.ts';
import { decodeTournamentSnapshot } from './decode-tournament-snapshot.ts';

export interface TournamentSnapshot {
    readonly roster: Roster;
    readonly cup: Cup | null;
}

export interface TournamentStorage {
    readonly game: NightGame;
    readonly tableCount: number;
    readonly lobbyId: string;
    readonly closesAt: number;
    snapshots?(): Promise<TableSnapshotStore>;
}

interface SnapshotOwner {
    snapshot(): TournamentSnapshot | undefined;
    recover(snapshot: TournamentSnapshot | undefined): void;
}

export class TournamentJournal {
    private readonly storage: TournamentStorage;
    private readonly queue = new KeyedSerialRuns<string>();
    private committed: TournamentSnapshot | undefined;
    private storedVersion: number | undefined;

    constructor(storage: TournamentStorage) {
        this.storage = storage;
    }

    // A TV poll runs outside the command queue, including while a candidate awaits persistence.
    getCommitted(owner: SnapshotOwner) {
        return this.storage.snapshots ? this.committed : owner.snapshot();
    }

    run<T>(owner: SnapshotOwner, execute: () => T): Promise<T> {
        const { snapshots, lobbyId, closesAt } = this.storage;
        return this.queue.run(lobbyId, async () => {
            if (!snapshots) {
                return execute();
            }
            // An interrupted grant recall must rehydrate even if opening storage was the failing step.
            let expectedRevision = this.storedVersion;
            this.storedVersion = undefined;
            const store = await snapshots();
            if (expectedRevision === undefined) {
                const saved = await store.read(lobbyId, closesAt);
                const snapshot = saved ? decodeTournamentSnapshot(JSON.parse(saved.value), this.storage) : undefined;
                owner.recover(snapshot);
                this.committed = snapshot;
                expectedRevision = saved?.revision ?? 0;
            }
            const reply = execute();
            const state = owner.snapshot();
            if (!state || this.committed?.roster.revision === state.roster.revision) {
                this.storedVersion = expectedRevision;
                return reply;
            }
            const saved = await store.save({
                lobbyId,
                closesAt,
                expectedRevision,
                value: JSON.stringify(state)
            });
            if (!saved) {
                throw new Error('Tournament changed during save.');
            }
            this.storedVersion = expectedRevision + 1;
            this.committed = state;
            return reply;
        });
    }
}
