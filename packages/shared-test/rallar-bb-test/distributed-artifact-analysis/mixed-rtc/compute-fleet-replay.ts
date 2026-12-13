import type { JsonValue } from '../../../json-compare/compare-json-values.ts';

import { computeFleetIceReport, type FleetIceReport } from './compute-fleet-ice-report.ts';
import { computeFleetReceipts, type FleetReport } from './compute-fleet-receipts.ts';
import type { MixedRtcObservation } from './compute-mixed-rtc-receipts.ts';
import type { FleetEvidence } from './compute-participants.ts';
import { isJsonObject } from './decode-mixed-rtc-evidence.ts';

export function computeFleetReplay(
    evidence: FleetEvidence,
    artifact: JsonValue
): (FleetReport & FleetIceReport) | undefined {
    const { runId, roster } = evidence;
    if (
        !isJsonObject(artifact) || artifact.runId !== runId || !isJsonObject(artifact.coverage) ||
        !Array.isArray(artifact.coverage.observers) || !Array.isArray(artifact.observations)
    ) {
        return undefined;
    }

    const observations: MixedRtcObservation[] = [];
    const planned = new Set([...roster.github, ...roster.cloudflare]);
    for (const sample of artifact.observations) {
        if (!isJsonObject(sample)) {
            return undefined;
        }
        const { agentId, route, iceRttMs } = sample;
        if (
            typeof agentId !== 'string' || !planned.has(agentId) ||
            (route !== 'direct' && route !== 'TURN' && route !== 'unknown') ||
            (iceRttMs !== undefined && (typeof iceRttMs !== 'number' || !Number.isFinite(iceRttMs) || iceRttMs < 0))
        ) {
            return undefined;
        }
        observations.push({ agentId, route, iceRttMs });
    }

    const ice = computeFleetIceReport(runId, roster, observations);
    const recorded = artifact.coverage.observers;
    const expected = ice.coverage.observers;
    if (
        recorded.length !== expected.length || !expected.every(({ agentId, provider }, index) => {
            const observer = recorded[index];
            return isJsonObject(observer) && observer.agentId === agentId && observer.provider === provider;
        })
    ) {
        return undefined;
    }
    return { ...computeFleetReceipts(evidence), ...ice };
}
