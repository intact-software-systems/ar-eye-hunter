import type { CupAttempt, CupCommand } from '../../src/tournament/cup.ts';
import type { Cup } from './cup.ts';

// Grant bindings live only on this referee. Reusing a station number never restores the previous grant.
export class StationAssignments {
    private readonly paired = new Map<1 | 2, CupAttempt | null>();
    private readonly retiring = new Set<1 | 2>();

    pair(station: 1 | 2) {
        if (this.paired.has(station) || this.retiring.has(station)) {
            return false;
        }
        this.paired.set(station, null);
        return true;
    }

    bindCall(command: Extract<CupCommand, { type: 'call'; }>) {
        if (command.station !== null && this.paired.has(command.station)) {
            this.paired.set(command.station, { slot: command.slot, attempt: command.attempt });
        }
    }

    startRecall(station: 1 | 2) {
        if (!this.paired.delete(station)) {
            return false;
        }
        this.retiring.add(station);
        return true;
    }

    endRecall(station: 1 | 2) {
        this.retiring.delete(station);
    }

    unboundStations(cup: Cup | undefined) {
        const unbound: (1 | 2)[] = [];
        for (const { station, slot, attempt } of cup?.assignments ?? []) {
            if (station === null) {
                continue;
            }
            const called = this.paired.get(station);
            if (called?.slot !== slot || called.attempt !== attempt) {
                unbound.push(station);
            }
        }
        return unbound;
    }

    getCall(station: 1 | 2) {
        return this.paired.get(station);
    }

    has(station: 1 | 2) {
        return this.paired.has(station);
    }

    numbers() {
        return [...this.paired.keys()];
    }
}
