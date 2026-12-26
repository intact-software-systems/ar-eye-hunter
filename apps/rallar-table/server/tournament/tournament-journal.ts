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
    private committed: number | undefined;
    private storedVersion = 0;

    constructor(storage: TournamentStorage) {
        this.storage = storage;
    }

    run<T>(owner: SnapshotOwner, execute: () => T): Promise<T> {
        const { snapshots, lobbyId, closesAt } = this.storage;
        return this.queue.run(lobbyId, async () => {
            if (!snapshots) {
                return execute();
            }
            const store = await snapshots();
            if (this.committed === undefined) {
                const saved = await store.read(lobbyId, closesAt);
                const snapshot = saved ? decodeTournamentSnapshot(JSON.parse(saved.value), this.storage) : undefined;
                owner.recover(snapshot);
                this.committed = snapshot?.roster.revision ?? 0;
                this.storedVersion = saved?.revision ?? 0;
            }
            const reply = execute();
            const state = owner.snapshot();
            if (!state || this.committed === state.roster.revision) {
                return reply;
            }
            this.committed = undefined;
            const saved = await store.save({
                lobbyId,
                closesAt,
                expectedRevision: this.storedVersion,
                value: JSON.stringify(state)
            });
            if (!saved) {
                throw new Error('Tournament changed during save.');
            }
            this.storedVersion++;
            this.committed = state.roster.revision;
            return reply;
        });
    }
}
