import { describe, expect, it } from 'vitest';

import { DequeueLaneFlight } from '@shared/queuebox/dequeue/dequeue-lane-flight.ts';

interface KeyedFlight {
    readonly flight: DequeueLaneFlight<string, string, string>;
    /** Resolves once the entries that need not wait have started. */
    add(entries: Readonly<Record<string, string>>): Promise<void>;
    /** Ends the entry's compute and resolves once it is released. */
    finish(name: string): Promise<void>;
}

describe('DequeueLaneFlight.getWaitingInTurn', () => {
    it('names the entries that wait behind the running one of their exclusion key, oldest first', async () => {
        const { flight, add, finish } = createKeyedFlight();
        await add({ first: 'room-1:aggregate', other: 'room-2:aggregate', second: 'room-1:aggregate' });
        await add({ third: 'room-1:aggregate' });

        expect(flight.getWaitingInTurn('room-1:aggregate')).toEqual(['second', 'third']);
        expect(flight.getWaitingInTurn('room-2:aggregate')).toEqual([]);

        await finish('first');
        expect(flight.getWaitingInTurn('room-1:aggregate')).toEqual(['third']);
    });

    it('ends at a waiting entry whose key only overlaps, because that entry computes before those behind it', async () => {
        const { flight, add } = createKeyedFlight();
        await add({ running: 'room-1:aggregate', next: 'room-1:aggregate', room: 'room-1', later: 'room-1:aggregate' });

        expect(flight.getWaitingInTurn('room-1:aggregate')).toEqual(['next']);
    });
});

function createKeyedFlight(): KeyedFlight {
    const exclusionKeys = new Map<string, string>();
    const computes = new Map<string, PromiseWithResolvers<string>>();
    const settlements = new Map<string, Promise<DequeueLaneFlight.Settlement<string, string, string>>>();
    const flight = new DequeueLaneFlight<string, string, string>({
        maxConcurrentComputes: 4,
        maxUnreleased: 16,
        keyedChainsFirst: true,
        toExclusionKey: (key) => exclusionKeys.get(key),
        failedReleases: undefined,
        retainSettlement: undefined
    });
    return {
        flight,
        add: async (entries) => {
            for (const [name, exclusionKey] of Object.entries(entries)) {
                exclusionKeys.set(name, exclusionKey);
                computes.set(name, Promise.withResolvers());
            }
            const names = Object.keys(entries);
            const added = flight.add(new Map(names.map((name) => [name, name])), {
                computer: (name) => computes.get(name)!.promise,
                log: console,
                release: {
                    successReleaser: async (entries) => entries,
                    failureReleaser: async (entries) => entries,
                    onCompleted: undefined,
                    onFailed: undefined
                }
            });
            names.forEach((name, index) => settlements.set(name, added[index]!));
            await new Promise((resolve) => setTimeout(resolve, 0));
        },
        finish: async (name) => {
            computes.get(name)!.resolve(name);
            await settlements.get(name);
        }
    };
}
