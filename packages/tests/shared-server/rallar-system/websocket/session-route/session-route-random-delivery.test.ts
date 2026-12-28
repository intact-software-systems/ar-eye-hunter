import { describe, expect, it } from 'vitest';

import type { TestWebSocket } from '../../../../shared/websocket/test-web-socket.ts';
import { LinkedTestCluster } from './session-route-linked-test-cluster.ts';
import { settle, type TestProcess } from './session-route-test-cluster.ts';

const RUNS = 200;
const MOVES = 6;
const DELAYS_MS = [0, 200, 1_100, 3_000, 20_000];
const PAUSES_MS = [0, 250, 1_000];
const STEP_MS = 250;
/** Longer than a claim is repeated after, and than any copy is late. */
const END_MS = 60_000;

/** The Park-Miller generator, so a run that fails is the same run when it is repeated. */
function createRandom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 48_271) % 2_147_483_647;
        return state / 2_147_483_647;
    };
}

interface MovedSocket {
    readonly generationVersion: number;
    readonly process: TestProcess;
    readonly socket: TestWebSocket;
}

/** One session that moves between three processes, whose notices arrive late, twice, in any order, or never. */
class RandomMoves {
    readonly #cluster = new LinkedTestCluster();
    readonly #processes = ['a', 'b', 'c'].map((holderId) => this.#cluster.add(holderId));
    readonly #random: () => number;
    readonly #lossShare: number;
    readonly #sockets: MovedSocket[] = [];
    readonly violations = new Set<string>();

    constructor(seed: number) {
        this.#random = createRandom(seed);
        this.#lossShare = this.#pick([0, 0.3]);
    }

    async run(): Promise<void> {
        for (let generationVersion = 1; generationVersion <= MOVES; generationVersion += 1) {
            const process = this.#pick(this.#processes);
            const socket = await process.connect(generationVersion);
            this.#sockets.push({ generationVersion, process, socket: socket! });
            await this.#advance(this.#pick(PAUSES_MS));
        }
        await this.#advance(END_MS);
        const newest = this.#sockets.at(-1)!;
        if (newest.process.route(newest.generationVersion) !== 'here') {
            this.violations.add('the newest connection is not served at the end');
        }
        if (this.#sockets.some((older) => older !== newest && !older.socket.closedWith)) {
            this.violations.add('an older socket is open at the end');
        }
    }

    async #advance(forMs: number): Promise<void> {
        await this.#sendOnTheirWay();
        for (let passedMs = 0; passedMs < forMs; passedMs += STEP_MS) {
            await this.#cluster.timers.advance(STEP_MS);
            await this.#sendOnTheirWay();
        }
    }

    /** Gives each copy sent since the last call its own arrivals, and judges the sockets as they are now. */
    async #sendOnTheirWay(): Promise<void> {
        await settle();
        const { notices, overLinks } = this.#cluster;
        notices.splice(0).forEach((notice) => this.#schedule(() => this.#cluster.deliver(notice)));
        overLinks.splice(0).forEach((sent) => this.#schedule(() => this.#cluster.deliverLinked(sent)));
        this.#judge();
    }

    #schedule(arrive: () => void): void {
        const arrivals = this.#random() < this.#lossShare ? 0 : this.#pick([1, 1, 2]);
        for (let arrival = 0; arrival < arrivals; arrival += 1) {
            this.#cluster.timers.schedule(arrive, this.#pick(DELAYS_MS));
        }
    }

    #judge(): void {
        const newest = this.#sockets.at(-1)!;
        if (newest.socket.closedWith) {
            this.violations.add('the newest socket was closed');
        }
        const isServed = newest.process.route(newest.generationVersion) === 'here';
        if (isServed && this.#sockets.some((older) => older !== newest && !older.socket.closedWith)) {
            this.violations.add('the newest connection was served while an older socket was open');
        }
    }

    #pick<Choice>(choices: readonly Choice[]): Choice {
        return choices[Math.floor(this.#random() * choices.length)]!;
    }
}

describe('A session that moves while its notices come late, twice, in any order, or never', () => {
    it('ends on its newest connection, which is served only once every older socket is closed', async () => {
        const failed = [];
        for (let seed = 1; seed <= RUNS; seed += 1) {
            const moves = new RandomMoves(seed * 7_919);
            await moves.run();
            failed.push(...[...moves.violations].map((violation) => `seed ${seed}: ${violation}`));
        }

        expect(failed).toEqual([]);
    });
});
