import { expect, type Page } from '@playwright/test';
import { setTimeout as delay } from 'node:timers/promises';

import { decodeBarrierArrival } from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { parseControlClientMessage } from '@shared-test/rallar-bb-test/control-protocol.ts';
import { isJsonRecordValue } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { FULL_STACK_CONTROL_WS_URL } from '../full-stack-helpers.ts';

export namespace LocalMembershipSchedule {
    export type Mode = 'synchronized' | 'staggered' | 'two waves';

    export interface Timing {
        readonly released: number;
        readonly releaseSpanMs: number | undefined;
        readonly waiting: number;
        readonly waitStartSpanMs: number | undefined;
        readonly connectedBeforeSecondWave: number;
    }
}

/** Pace the real room joins of the recipe's connects. Neither transport messages nor results are modified. */
export class LocalMembershipSchedule {
    private readonly mode: LocalMembershipSchedule.Mode;
    private readonly runId: string;
    private readonly count: number;
    private readonly pending = new Set<string>();
    private readonly allRequested = Promise.withResolvers<void>();
    private readonly firstWave = new Set<string>();
    private readonly firstWaveConnected = Promise.withResolvers<void>();
    private readonly releases: number[] = [];
    private readonly waitStarts = new Map<string, number>();

    constructor(mode: LocalMembershipSchedule.Mode, runId: string, count: number) {
        this.mode = mode;
        this.runId = runId;
        this.count = count;
    }

    async register(page: Page, agentId: string, index: number): Promise<void> {
        const control = new URL(FULL_STACK_CONTROL_WS_URL);
        page.on('websocket', (socket) => {
            const url = new URL(socket.url());
            if (url.host === control.host && url.pathname === control.pathname) {
                socket.on('framesent', ({ payload }) => this.observe(payload.toString(), agentId, index));
            }
        });
        await page.route(`**/groups/${this.runId}/join/requests/*`, async (route) => {
            if (route.request().method() === 'POST' && !this.pending.has(agentId)) {
                this.pending.add(agentId);
                if (this.pending.size === this.count) {
                    this.allRequested.resolve();
                }
                await this.allRequested.promise;
                if (this.mode === 'staggered') {
                    await delay(Math.round(24_084 * index / (this.count - 1)));
                }
                if (this.mode === 'two waves' && index >= this.count / 2) {
                    await this.firstWaveConnected.promise;
                }
                this.releases.push(performance.now());
            }
            await route.continue();
        });
    }

    computeTiming(): LocalMembershipSchedule.Timing {
        const starts = [...this.waitStarts.values()];
        return {
            released: this.releases.length,
            releaseSpanMs: spanMs(this.releases),
            waiting: starts.length,
            waitStartSpanMs: spanMs(starts),
            connectedBeforeSecondWave: this.firstWave.size
        };
    }

    private observe(frame: string, agentId: string, index: number): void {
        if (!frame.includes('readiness_wait_started') && !frame.includes('barrier.arrived')) {
            return;
        }
        const message = parseControlClientMessage(frame);
        if (!message.ok || message.envelope.agentId !== agentId || message.envelope.runId !== this.runId) {
            return;
        }
        const { envelope } = message;
        if (
            envelope.kind === 'diagnostic' && isJsonRecordValue(envelope.payload) &&
            envelope.payload.topic === 'rallar.bb.rtc.readiness_wait_started'
        ) {
            this.waitStarts.set(agentId, envelope.atEpochMs);
        }
        if (
            this.mode === 'two waves' && index < this.count / 2 && envelope.kind === 'event' &&
            decodeBarrierArrival(envelope.payload).right?.barrierId === 'mixed-connected'
        ) {
            this.firstWave.add(agentId);
            if (this.firstWave.size === this.count / 2) {
                this.firstWaveConnected.resolve();
            }
        }
    }
}

function spanMs(timestamps: number[]): number | undefined {
    return timestamps.length ? Math.round(Math.max(...timestamps) - Math.min(...timestamps)) : undefined;
}

export function expectMembershipSchedule(
    schedule: LocalMembershipSchedule.Mode,
    count: number,
    joins: LocalMembershipSchedule.Timing | undefined
): void {
    expect(joins?.released).toBe(count);
    expect(joins?.waiting).toBe(count);
    if (schedule === 'staggered') {
        expect(joins?.releaseSpanMs).toBeGreaterThanOrEqual(24_000);
    }
    if (schedule === 'two waves') {
        expect(joins?.connectedBeforeSecondWave).toBe(count / 2);
    }
}
