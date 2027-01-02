import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { computeBeaconRanks, replayBeaconRace } from '../../../apps/rallar-party/src/replay-beacon-race.ts';

export const openedAtEpochMs = 1_000_000;
export const firstCutoff = openedAtEpochMs + 30_000;

/** A room's move list as the server keeps it: it numbers and stamps every move and judges none. */
export class RaceList {
    readonly list: Pick<RoomMoveList, 'listId' | 'openedAtEpochMs' | 'seats'>;
    readonly moves: RoomMoveList.Move[] = [];

    constructor(players: number) {
        const seats = Array.from({ length: players }, (_, index) => ({ seat: index + 1, principalId: `guest-${index + 1}` }));
        this.list = { listId: 'race-1', openedAtEpochMs, seats };
    }

    add(seat: number, acceptedAtEpochMs: number, value: ApiJsonValue): void {
        this.moves.push({ number: this.moves.length + 1, seat, acceptedAtEpochMs, value });
    }

    score(heat: number, at: number, counts: readonly number[]): void {
        counts.forEach((count, index) => this.add(index + 1, at + index, { kind: 'score', heat, count }));
    }

    replay() {
        return replayBeaconRace('en', this.list, this.moves);
    }

    ranks() {
        return computeBeaconRanks('en', this.list, this.moves);
    }
}

/** Five heats in which every seat scores its count right after the cutoff and seat one goes on two seconds later. */
export function playWholeRace(counts: readonly number[]): RaceList {
    const race = new RaceList(counts.length);
    let cutoff = firstCutoff;
    for (let heat = 1; heat <= 5; heat += 1) {
        race.score(heat, cutoff, counts);
        if (heat < 5) {
            race.add(1, cutoff + 2_000, { kind: 'next', heat });
            cutoff += 2_000 + 3_000 + 20_000;
        }
    }
    return race;
}
