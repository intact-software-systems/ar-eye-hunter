import { expect, it } from 'vitest';

import type { SessionRouteNotice } from '@shared-server/rallar-system/websocket/session-route/session-route-notice.ts';
import { SessionRouteView } from '@shared-server/rallar-system/websocket/session-route/session-route-view.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

const SESSION = 'session-1';
const HOLDER_IDS = ['p1', 'p2', 'p3'] as const;
const SCHEDULES = 4_000;
const STEPS_PER_SCHEDULE = 60;
/** Republish rounds without loss after a schedule: more than the holders one connection can come to await. */
const SETTLING_ROUNDS = 8;

/** A committed connect. Its holder record stands from the commit until its disconnect commits, as in the database. */
interface Generation {
    readonly holderId: string;
    readonly generationId: string;
    readonly generationVersion: number;
    readonly predecessorHolderIds: readonly string[];
    readonly startedAtMs: number;
    state: 'committed' | 'open' | 'closed' | 'disconnected';
}

interface InFlightNotice {
    readonly to: string;
    readonly notice: SessionRouteNotice;
}

/** Three API processes, one session, the holder records of the database and a network that loses, repeats and reorders. */
class HandoverModel {
    nowMs = 0;
    readonly random: () => number;
    readonly views = new Map<string, SessionRouteView>(
        HOLDER_IDS.map((holderId) => [holderId, new SessionRouteView({ holderId, nowMs: () => this.nowMs })])
    );
    readonly generations: Generation[] = [];
    readonly inFlight: InFlightNotice[] = [];
    /** Each move with its share of the steps; together they make one. */
    readonly moves: readonly (readonly [share: number, move: () => void])[] = [
        [0.14, () => this.commitConnect()],
        [0.16, () => this.register(this.pickIn('committed'))],
        [0.30, () => this.deliver(this.takeInFlight())],
        [0.10, () => this.takeInFlight()],
        [0.08, () => this.deliver(this.pick(this.inFlight))],
        [0.05, () => this.close(this.pickIn('open'))],
        [0.06, () => this.disconnect(this.pickIn('closed'))],
        [0.05, () => this.republish()],
        [0.04, () => this.advanceClock()],
        [0.005, () => this.crash()],
        [0.015, () => this.pollLeases()]
    ];

    constructor(seed: number) {
        this.random = createSeededRandom(seed);
    }

    pick<T>(values: readonly T[]): T | undefined {
        return values[Math.floor(this.random() * values.length)];
    }

    pickIn(state: Generation['state']): Generation | undefined {
        return this.pick(this.generations.filter((generation) => generation.state === state));
    }

    publish(notice: SessionRouteNotice | undefined): void {
        if (notice) {
            this.inFlight.push(...[...this.views.keys()].map((to) => ({ to, notice })));
        }
    }

    commitConnect(): void {
        const holderId = this.pick([...this.views.keys()])!;
        const generationVersion = (this.generations.at(-1)?.generationVersion ?? 0) + 1 + Math.floor(this.random() * 3);
        this.generations.push({
            holderId,
            generationId: `g${generationVersion}`,
            generationVersion,
            predecessorHolderIds: this.generations
                .filter((generation) => generation.state !== 'disconnected')
                .map((generation) => generation.holderId),
            startedAtMs: this.nowMs,
            state: 'committed'
        });
    }

    register(generation: Generation | undefined): void {
        if (!generation) {
            return;
        }
        const registered = this.views.get(generation.holderId)!.registerConnect({ sessionId: SESSION, ...generation });
        if (registered.status !== 'registered') {
            generation.state = 'closed';
            return;
        }
        for (const replaced of this.generations) {
            if (replaced.holderId === generation.holderId && replaced.state === 'open') {
                replaced.state = 'closed';
            }
        }
        generation.state = 'open';
        this.publish(registered.claim);
    }

    close(generation: Generation | undefined): void {
        if (generation) {
            generation.state = 'closed';
            this.views.get(generation.holderId)!.closeGeneration(SESSION, generation.generationId);
        }
    }

    disconnect(generation: Generation | undefined): void {
        if (generation) {
            generation.state = 'disconnected';
        }
    }

    deliver(sent: InFlightNotice | undefined): void {
        const view = sent && this.views.get(sent.to);
        if (!view) {
            return;
        }
        if (sent.notice.kind === 'session-route-release') {
            view.applyRelease(sent.notice);
            return;
        }
        const superseded = view.applyClaim(sent.notice);
        this.close(this.generations.find(({ generationId }) => generationId === superseded.closeGenerationId));
        this.publish(superseded.release);
    }

    takeInFlight(): InFlightNotice | undefined {
        return this.inFlight.splice(Math.floor(this.random() * this.inFlight.length), 1)[0];
    }

    republish(): void {
        for (const view of this.views.values()) {
            view.getUnansweredClaims().forEach((claim) => this.publish(claim));
        }
    }

    /** Far enough, now and then, for a remembered version to be forgotten while an older connect is still pending. */
    advanceClock(): void {
        this.nowMs += Math.floor(this.random() * 90_000);
    }

    /** The process ends with its sockets; its records stay until a survivor finds its lease lapsed. */
    crash(): void {
        const holderId = this.pick([...this.views.keys()])!;
        if (this.views.size === 1) {
            return;
        }
        this.views.delete(holderId);
        for (const generation of this.generations) {
            if (generation.holderId === holderId && generation.state !== 'disconnected') {
                generation.state = 'closed';
            }
        }
    }

    pollLeases(): void {
        for (const view of this.views.values()) {
            view.getAwaitedHolderIds().filter((holderId) => !this.views.has(holderId))
                .forEach((holderId) => view.removeLapsedHolder(holderId));
        }
    }

    step(): void {
        let draw = this.random();
        for (const [share, move] of this.moves) {
            draw -= share;
            if (draw < 0) {
                move();
                return;
            }
        }
    }

    settle(): void {
        this.generations.filter(({ state }) => state === 'committed').forEach((generation) => this.register(generation));
        for (let round = 0; round < SETTLING_ROUNDS; round += 1) {
            this.nowMs += 1_000;
            this.pollLeases();
            this.republish();
            while (this.inFlight.length > 0) {
                this.deliver(this.takeInFlight());
                this.assertOneHere();
            }
        }
    }

    getHere(): readonly string[] {
        return this.generations
            .filter(({ holderId, generationId }) => this.views.get(holderId)?.resolveRoute(SESSION, generationId) === 'here')
            .map(({ generationId }) => generationId);
    }

    assertOneHere(): void {
        expect(this.getHere().length).toBeLessThanOrEqual(1);
    }
}

it('never answers here on two processes, and settles on the newest generation, whatever the network does', () => {
    let settledOnNewest = 0;
    for (let seed = 0; seed < SCHEDULES; seed += 1) {
        const model = new HandoverModel(seed);
        for (let step = 0; step < STEPS_PER_SCHEDULE; step += 1) {
            model.step();
            model.assertOneHere();
        }
        model.settle();
        const newest = model.generations.at(-1);
        if (newest?.state === 'open') {
            expect({ seed, here: model.getHere() }).toEqual({ seed, here: [newest.generationId] });
            settledOnNewest += 1;
        }
    }
    expect(settledOnNewest).toBeGreaterThan(SCHEDULES / 4);
});
