import { KeyedSerialRuns } from '../../../../packages/shared/resilience/keyed-serial-runs.ts';

import type { NightGame } from '../../src/game-night/round.ts';
import type { TableSnapshotStore } from '../persistence/table-snapshot-store.ts';
import type { Roster } from './compute-roster.ts';
import type { Cup } from './cup.ts';
import { decodeTournamentSnapshot, toStoredCup } from './decode-tournament-snapshot.ts';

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

interface CommittedTournament {
    readonly revision: number;
    readonly snapshot: TournamentSnapshot | undefined;
}

export class TournamentJournal {
    private readonly storage: TournamentStorage;
    private readonly queue = new KeyedSerialRuns<string>();
    private committed: CommittedTournament | undefined;
    private needsRecovery = true;

    constructor(storage: TournamentStorage) {
        this.storage = storage;
    }

    // A TV poll runs outside the command queue, including while a candidate awaits persistence.
    getCommitted(owner: SnapshotOwner) {
        return this.storage.snapshots ? this.committed?.snapshot : owner.snapshot();
    }

    run<T>(owner: SnapshotOwner, execute: () => T, afterCommit?: (reply: T) => void): Promise<T> {
        const { snapshots, lobbyId, closesAt } = this.storage;
        return this.queue.run(lobbyId, async () => {
            if (!snapshots) {
                const reply = execute();
                afterCommit?.(reply);
                return reply;
            }
            // An interrupted grant recall must rehydrate even if opening storage was the failing step.
            const recover = this.needsRecovery;
            this.needsRecovery = true;
            const store = await snapshots();
            if (recover || !this.committed) {
                const committed = await this.readCommitted(store);
                owner.recover(committed.snapshot);
                this.committed = committed;
            }
            const reply = execute();
            const state = owner.snapshot();
            if (!state || this.committed.snapshot?.roster.revision === state.roster.revision) {
                this.needsRecovery = false;
                return reply;
            }
            const expectedRevision = this.committed.revision;
            const saved = await store.save({
                lobbyId,
                closesAt,
                expectedRevision,
                value: serializeTournamentSnapshot(state)
            });
            if (!saved) {
                throw new Error('Tournament changed during save.');
            }
            this.committed = { revision: expectedRevision + 1, snapshot: state };
            this.needsRecovery = false;
            afterCommit?.(reply);
            return reply;
        });
    }

    private async readCommitted(store: TableSnapshotStore): Promise<CommittedTournament> {
        const { lobbyId, closesAt } = this.storage;
        const saved = await store.read(lobbyId, closesAt);
        if (!saved) {
            return { revision: 0, snapshot: undefined };
        }
        // Only this exact commit can carry the public boards omitted from the durable snapshot.
        if (
            saved.revision === this.committed?.revision && this.committed.snapshot &&
            saved.value === serializeTournamentSnapshot(this.committed.snapshot)
        ) {
            return this.committed;
        }
        return { revision: saved.revision, snapshot: decodeTournamentSnapshot(JSON.parse(saved.value), this.storage) };
    }
}

function serializeTournamentSnapshot({ roster, cup }: TournamentSnapshot) {
    return JSON.stringify({ roster, cup: cup && toStoredCup(cup) });
}
