import { expect, test } from 'vitest';

import { beaconGame } from '../../../apps/rallar-party/server/beacon-game.ts';
import {
    enqueueBeaconWord,
    nextBeaconBatch,
    reconcileBeaconQueue,
    type BeaconQueue
} from '../../../apps/rallar-party/src/beacon-queue.ts';
import {
    begin,
    lobby,
    occurrence,
    present,
    view
} from './beacon-race-fixture.ts';

test('a delayed acknowledgement removes only the contiguous confirmed prefix', () => {
    let queue: BeaconQueue = { index: 4, words: [] };
    for (const word of ['bay', 'sail', 'oar', 'sea', 'fog', 'sun', 'wind', 'tide', 'wave']) {
        queue = enqueueBeaconWord(queue, word);
    }
    expect(queue.words).toHaveLength(8);
    expect(nextBeaconBatch(queue)).toEqual({ index: 4, words: ['bay', 'sail', 'oar', 'sea'] });
    expect(nextBeaconBatch(reconcileBeaconQueue(queue, 6))).toEqual({
        index: 6,
        words: ['oar', 'sea', 'fog', 'sun']
    });
    expect(reconcileBeaconQueue(queue, 15)).toEqual({ index: 15, words: [] });
});

interface Typist {
    readonly sessionId: string;
    queue: BeaconQueue;
    due: number;
    maximum: number;
    pauses: number;
    retried: boolean;
}

function typeWord(client: Typist, targets: readonly string[]) {
    const { index, words } = client.queue;
    if (words.length === 8) {
        client.pauses++;
        return;
    }
    client.queue = enqueueBeaconWord(client.queue, targets[(index + words.length) % targets.length]);
    client.maximum = Math.max(client.maximum, client.queue.words.length);
}

test.each([
    { delay: 0, depth: 2, pauses: 0, losses: 0, stale: 300 },
    { delay: 350, depth: 4, pauses: 0, losses: 0, stale: 280 },
    { delay: 1000, depth: 7, pauses: 0, losses: 1, stale: 100 },
    { delay: 1200, depth: 8, pauses: 1, losses: 0, stale: 85 }
])('six racers share a referee at three words per second, $delay ms replies and a lost reply', ({ delay, depth, pauses, losses, stale }) => {
    const sessionIds = ['host', 'guest', 'late', 'new', 'e', 'f'];
    const clients: Typist[] = sessionIds.map((sessionId) => ({
        sessionId,
        queue: { index: 0, words: [] },
        due: 0,
        maximum: 0,
        pauses: 0,
        retried: false
    }));
    const race = { ...lobby, snapshot: present(...sessionIds) };
    let state = begin(race);
    const targets = view({ ...race, state, now: 3100 }).round!.words.map((word) => word.target);
    let conflicts = 0;
    for (let ms = 0; ms < 20000; ms += 10) {
        const now = 3100 + ms;
        const previous = state;
        for (const client of clients) {
            const turn = { ...race, sessionId: client.sessionId, now, state: previous };
            if (now >= client.due && client.queue.words.length) {
                client.queue = reconcileBeaconQueue(client.queue, view(turn).round!.confirmed);
            }
            if ([0, 330, 670].includes(ms % 1000)) {
                typeWord(client, targets);
            }
            if (now < client.due || !client.queue.words.length) {
                continue;
            }
            // All submissions this tick observed one revision. Recompute stale proposals against the winner.
            const action = { ...occurrence, kind: 'words', ...nextBeaconBatch(client.queue) };
            const proposal = beaconGame.compute(turn, action, null).right;
            expect(proposal).toBeDefined();
            if (previous !== state) {
                expect(beaconGame.acceptConcurrent!(action)).toBe(true);
                state = beaconGame.compute({ ...turn, state }, action, null).right!;
                conflicts++;
            }
            else {
                state = proposal!;
            }
            client.due = now + delay;
            if (!client.retried && ms >= 3000) {
                // Lose one acknowledgement. An overlapping retry must never earn double credit.
                client.retried = true;
                client.due += 500;
                expect(beaconGame.compute({ ...turn, state }, action, null).left).toBeDefined();
            }
        }
    }
    const final = { ...race, now: 23100, state };
    const closed = beaconGame.clock!.close(state, race.snapshot)!;
    const standings = view({ ...final, state: closed }).round!.standings;
    expect(standings).toHaveLength(6);
    expect(conflicts).toBe(stale);
    for (const client of clients) {
        const turn = { ...final, sessionId: client.sessionId };
        const confirmed = view(turn).round!.confirmed;
        const lost = reconcileBeaconQueue(client.queue, confirmed).words.length;
        const points = Array.from({ length: confirmed }, (_, i) => targets[i % targets.length]).join('').length;
        expect(client.retried).toBe(true);
        expect(confirmed + client.pauses + lost).toBe(60);
        expect(standings.every((row) => row.rank === 1 && row.points === points)).toBe(true);
        const late = { ...occurrence, kind: 'words', index: confirmed, words: [targets[confirmed % targets.length]] };
        expect(beaconGame.compute(turn, late, null).left).toBeDefined();
        expect({ depth: client.maximum, pauses: client.pauses, losses: lost }).toEqual({ depth, pauses, losses });
    }
});
