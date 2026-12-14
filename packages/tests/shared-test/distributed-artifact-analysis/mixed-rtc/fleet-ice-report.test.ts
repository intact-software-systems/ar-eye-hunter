import { expect, it } from 'vitest';

import { computeFleetIceReport } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-ice-report.ts';
import { computeIceSummary } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-ice-summary.ts';
import { decodeObservation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts';

it('counts observers once, retaining selected samples in input order and separating unknown routes from absent RTTs', () => {
    const roster = { github: ['b', 'a'], cloudflare: ['d', 'c'] };
    const direct = { runId: 'trial', agentId: 'a', selected: true, local: 'host', remote: 'srflx', currentRoundTripTime: 0, address: 'private' };
    const relay = { ...direct, remote: 'relay', currentRoundTripTime: 0.01 };
    const samples = [
        direct,
        { ...direct, agentId: 'd', local: null },
        { ...direct, agentId: 'b', currentRoundTripTime: -1 },
        relay,
        relay,
        { ...direct, selected: false },
        { ...direct, agentId: 'other' },
        { ...direct, runId: 'foreign' },
        null
    ];
    const observations = samples.flatMap((sample) => decodeObservation('trial', sample, roster));
    const report = computeFleetIceReport('trial', roster, observations);
    const turn = { route: 'TURN', samples: 2, measured: 2, medianMs: 10, p95Ms: 10 };
    const unknownRoute = { route: 'unknown', samples: 1, measured: 1, medianMs: 0, p95Ms: 0 };
    expect(report).toEqual({
        runId: 'trial',
        observations: [
            { agentId: 'a', route: 'direct', iceRttMs: 0 },
            { agentId: 'd', route: 'unknown', iceRttMs: 0 },
            { agentId: 'b', route: 'direct', iceRttMs: undefined },
            { agentId: 'a', route: 'TURN', iceRttMs: 10 },
            { agentId: 'a', route: 'TURN', iceRttMs: 10 }
        ],
        routes: [{ route: 'direct', samples: 2, measured: 1, medianMs: 0, p95Ms: 0 }, turn, unknownRoute],
        coverage: {
            planned: 4,
            sampled: 3,
            measured: 1,
            observers: [
                { agentId: 'b', provider: 'github', measured: false, routes: [{ route: 'direct', samples: 1, measured: 0, medianMs: null, p95Ms: null }] },
                { agentId: 'a', provider: 'github', measured: true, routes: [{ route: 'direct', samples: 1, measured: 1, medianMs: 0, p95Ms: 0 }, turn] },
                { agentId: 'd', provider: 'cloudflare', measured: false, routes: [unknownRoute] },
                { agentId: 'c', provider: 'cloudflare', measured: false, routes: [] }
            ]
        }
    });
});

it('publishes only observation fields even when a normalized row carries extra properties', () => {
    const row = { agentId: 'g', route: 'direct' as const, iceRttMs: 0, extra: 'private' };
    const report = computeFleetIceReport('trial', { github: ['g'], cloudflare: ['c'] }, [row]);
    expect(report.observations).toEqual([{ agentId: 'g', route: 'direct', iceRttMs: 0 }]);
});

it('keeps large finite RTT medians numeric in both pooled and observer JSON', () => {
    const sample = { agentId: 'g', route: 'direct' as const, iceRttMs: 1e308 };
    const report = computeFleetIceReport('trial', { github: ['g'], cloudflare: ['c'] }, [sample, sample]);
    const serialized = JSON.parse(JSON.stringify(report));
    expect([serialized.routes[0].medianMs, serialized.coverage.observers[0].routes[0].medianMs]).toEqual([1e308, 1e308]);
});

it('summarizes measured ICE samples per route with a median and nearest-rank p95', () => {
    const agentId = 'github-01';
    const relay = Array.from({ length: 20 }, (_, index) => ({ agentId, route: 'TURN' as const, iceRttMs: 20 - index }));
    const summary = computeIceSummary([...relay, { agentId, route: 'TURN', iceRttMs: undefined }, { agentId, route: 'unknown', iceRttMs: undefined }, {
        agentId,
        route: 'direct',
        iceRttMs: 0
    }]);
    expect(summary).toEqual([
        { route: 'direct', samples: 1, measured: 1, medianMs: 0, p95Ms: 0 },
        { route: 'TURN', samples: 21, measured: 20, medianMs: 10.5, p95Ms: 19 },
        { route: 'unknown', samples: 1, measured: 0, medianMs: null, p95Ms: null }
    ]);
    expect(computeIceSummary([])).toEqual([]);
});
