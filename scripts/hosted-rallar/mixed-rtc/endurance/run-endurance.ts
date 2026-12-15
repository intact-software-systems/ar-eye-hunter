import { closeSync, openSync, writeFileSync } from 'node:fs';

import { withBrowserCommandAbort } from '../../../../packages/shared-test/rallar-bb-test/browser/browser-command-cancellation.ts';
import {
    computeConvergence,
    ConvergenceTimeline,
    type EnduranceObservation
} from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-convergence.ts';
import { computeProbeDelivery } from '../../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-probe-delivery.ts';
import { sleepWithAbort } from '../../../../packages/shared-test/rallar-bb-test/runtime/sleep-with-abort.ts';

import type { EndurancePage } from './endurance-page.ts';

interface EnduranceRun {
    readonly activation: 'active' | 'passive';
    readonly runId: string;
    readonly agents: readonly Pick<EndurancePage, 'agentId' | 'read' | 'send' | 'receipts'>[];
    readonly signal: AbortSignal;
    readonly output: string;
}

// A frozen page must neither hold the observer nor accumulate outstanding calls.
class BrowserRounds {
    readonly #pending = new Set<string>();
    readonly #run: EnduranceRun;

    constructor(run: EnduranceRun) {
        this.#run = run;
    }

    async collect<T>(
        request: (agent: EnduranceRun['agents'][number], index: number) => Promise<T>
    ): Promise<(T | undefined)[]> {
        const { agents, signal } = this.#run;
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
        const values = await Promise.all(agents.map(async (agent, index) => {
            const { agentId } = agent;
            if (this.#pending.has(agentId) || deadline.aborted) {
                return undefined;
            }
            this.#pending.add(agentId);
            const work = request(agent, index).finally(() => this.#pending.delete(agentId));
            return withBrowserCommandAbort(work, deadline).catch(() => undefined);
        }));
        signal.throwIfAborted();
        return values;
    }
}

export async function runEndurance(run: EnduranceRun): Promise<void> {
    const { agents, signal, runId, output } = run;
    const expected = agents.map((agent) => agent.agentId);
    const rounds = new BrowserRounds(run);
    const stableMs = 30000;
    const timeline = new ConvergenceTimeline(stableMs);
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    const file = openSync(output, 'wx', 0o600);
    let round = 0;
    let status: ConvergenceTimeline.Status | undefined;
    try {
        writeFileSync(
            file,
            JSON.stringify({ kind: 'started', runId, expected, activation: run.activation, stableMs }) + '\n'
        );
        for (;;) {
            signal.throwIfAborted();
            round++;
            const readings = await rounds.collect((agent) => agent.read());
            const rows = readings.flatMap((reading, i) =>
                reading?.observation?.agentId === expected[i] ? [reading.observation] : []
            );
            const convergence = computeConvergence(expected, rows);
            const { topology, targets, ...summary } = convergence;
            const labels = new Map(rows.map((row) => [row.sessionId, row.agentId]));
            const pages = readings.map((reading, i) => {
                const row = reading?.observation;
                return {
                    agentId: expected[i],
                    sampled: !!reading,
                    lifecycle: reading?.lifecycle,
                    counters: reading?.counters,
                    state: row?.state,
                    visible: row?.visible,
                    connected: row?.connected,
                    layout: row?.acceptedLayoutIdentity,
                    desired: row?.desiredPeerIds.map((id) => labels.get(id) ?? null),
                    ready: row?.readyPeerIds.map((id) => labels.get(id) ?? null)
                };
            });
            const elapsedMs = elapsed();
            status = timeline.observe(elapsedMs, convergence, undefined);
            writeFileSync(
                file,
                JSON.stringify({ kind: 'sample', round, elapsedMs, ...summary, pages, timeline: status }) + '\n'
            );
            if (!summary.ready) {
                await sleepWithAbort(2000, signal);
                continue;
            }
            const delivery = await probe(rounds, round, rows, signal);
            const verifiedMs = elapsed();
            status = timeline.observe(verifiedMs, convergence, delivery.passed);
            writeFileSync(
                file,
                JSON.stringify({ kind: 'probe', round, elapsedMs: verifiedMs, ...delivery, timeline: status }) + '\n'
            );
        }
    }
    catch (error) {
        if (!signal.aborted || error !== signal.reason) {
            writeFileSync(file, JSON.stringify({ kind: 'interrupted', round, elapsedMs: elapsed() }) + '\n');
            throw error;
        }
        const reason = signal.reason?.name === 'TimeoutError' ? 'budget' : 'operator';
        writeFileSync(
            file,
            JSON.stringify({ kind: 'stopped', round, elapsedMs: elapsed(), reason, timeline: status }) + '\n'
        );
    }
    finally {
        closeSync(file);
    }
}

async function probe(rounds: BrowserRounds, round: number, rows: readonly EnduranceObservation[], signal: AbortSignal) {
    const sent = await rounds.collect((agent, i) => agent.send(round, rows[i]));
    await sleepWithAbort(2000, signal);
    const receipts = await rounds.collect((agent) => agent.receipts(round));
    return computeProbeDelivery(
        rows.map((observer, i) => ({ observer, sent: sent[i] === true, receipts: receipts[i] }))
    );
}
