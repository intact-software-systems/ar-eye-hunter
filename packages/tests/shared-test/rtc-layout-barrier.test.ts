import { expect, it, vi } from 'vitest';

import {
    RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC,
    RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type { LayoutObservation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import { createBrowserRallarRequiredMethodsTestDouble } from './browser-rallar-required-methods-test-double.ts';

function startSend(budgetMs = 3000) {
    const sent: LayoutObservation[] = [];
    let version = 0;
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        readSession: () => undefined,
        rallarRuntime: {
            ...createBrowserRallarRequiredMethodsTestDouble(),
            connect: async () => undefined,
            send: async (_input, _deadline, signal, waitForLayout) => {
                if (!waitForLayout || !signal) {
                    throw new Error('Missing layout coordination');
                }
                sent.push(
                    await waitForLayout(
                        'room',
                        () => ({
                            agentId: 'a',
                            state: 'open',
                            desiredPeerIds: ['b'],
                            readyPeerIds: ['b'],
                            acceptedLayoutIdentity: { groupRevision: 1, presenceRevision: 1, version: ++version, state: 'active' }
                        }),
                        Date.now() + budgetMs,
                        signal
                    )
                );
                return { status: 'sent', transport: 'realtime', results: [] };
            },
            refreshRoom: async () => undefined,
            close: async () => undefined,
            health: async () => undefined
        }
    });
    const result = runtime.run({
        kind: 'rtc.send',
        commandId: 'send',
        transport: 'realtime',
        timeoutMs: 4000,
        send: { data: 'frame', layoutBarrierId: 'room', waitForReadyPeersMs: budgetMs }
    });
    const arrivals = () => runtime.state().events.filter((event) => event.topic === RALLAR_BLACK_BOX_BARRIER_ARRIVED_TOPIC);
    async function resolveRound(round: number, layoutStatus?: string) {
        await vi.waitFor(() => expect(arrivals()).toHaveLength(round));
        const payload = arrivals()[round - 1].payload;
        expect(payload).toMatchObject({ layout: { agentId: 'a', acceptedLayoutIdentity: { version: round } } });
        if (typeof payload !== 'object' || !payload || !('barrierId' in payload)) {
            throw new Error('No barrier identity');
        }
        runtime.recordEvent({
            kind: 'event',
            topic: RALLAR_BLACK_BOX_BARRIER_RESOLVED_TOPIC,
            payload: { barrierId: payload.barrierId, resolution: { outcome: 'released', arrivedAgentIds: ['a', 'b'], layoutStatus } }
        });
        return payload.barrierId;
    }
    return { sent, result, resolveRound, arrivals };
}

it('samples a new layout each round and sends only on the observation the controller accepted', async () => {
    const run = startSend();
    const first = await run.resolveRound(1, 'incomplete');
    const second = await run.resolveRound(2, 'diverged');
    expect(second).not.toBe(first);
    expect(run.sent).toEqual([]);
    await run.resolveRound(3, 'ready');
    expect(await run.result).toMatchObject({ ok: true });
    expect(run.sent).toMatchObject([{ acceptedLayoutIdentity: { version: 3 } }]);
});

it('rejects an arrival-count-only release', async () => {
    const run = startSend();
    await run.resolveRound(1);
    expect((await run.result).ok).toBe(false);
    expect(run.sent).toEqual([]);
});

it('expires a missing participant without sending and retains the attempted layout', async () => {
    const run = startSend(80);
    expect((await run.result).ok).toBe(false);
    expect(run.sent).toEqual([]);
    expect(run.arrivals()).toHaveLength(1);
});
