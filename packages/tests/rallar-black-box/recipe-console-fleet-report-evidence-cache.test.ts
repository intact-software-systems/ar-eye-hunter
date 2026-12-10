import { describe, expect, it } from 'vitest';
import { createFleetReportEvidenceCache } from '../../../apps/rallar-black-box/src/recipe-console/fleet/fleet-report-evidence-cache.ts';
import type { ControlFleetRunReport } from '../../../packages/shared-test/rallar-bb-test/fleet-report.ts';

function report(distributedRunId: string, generatedAtEpochMs: number): ControlFleetRunReport {
    return {
        fleetReportSchemaVersion: 1,
        distributedRunId,
        controlRunId: `control-${distributedRunId}`,
        generatedAtEpochMs,
        state: 'passed',
        ok: true,
        group: { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'group-a' },
        recipeIds: ['rtc-smoke'],
        summary: {
            agents: 0,
            regions: 0,
            passed: 0,
            failed: 0,
            missing: 0,
            flaky: 0,
            stale: 0,
            passRate: 1,
            failureGroups: 0
        },
        timing: { run: { count: 1 }, commands: { count: 0 } },
        agents: [],
        regions: [],
        failureSignatures: [],
        artifactRefs: {
            distributedRun: `distributed-run:${distributedRunId}`,
            controlRun: `control-run:control-${distributedRunId}`,
            fleetReport: `fleet-report:${distributedRunId}`
        }
    };
}

describe('Recipe Console Fleet report evidence cache', () => {
    it('reuses the decoded evidence while every report revision is unchanged', () => {
        const cache = createFleetReportEvidenceCache();

        const first = cache.decode([report('run-a', 2_000)]);
        const unchanged = cache.decode([report('run-a', 2_000)]);
        const revised = cache.decode([report('run-a', 3_000)]);

        expect(unchanged).toBe(first);
        expect(revised).not.toBe(first);
        expect(first.evidence).toMatchObject({
            collection: 'present',
            reports: [report('run-a', 2_000)]
        });
    });

    it('reuses the absent evidence and decodes a refused collection afresh every time', () => {
        const cache = createFleetReportEvidenceCache();
        const refused = [{ ...report('run-a', 2_000), state: 'not-a-state' }];

        const absent = cache.decode(undefined);
        const firstRefusal = cache.decode(refused);
        const secondRefusal = cache.decode(refused);

        expect(absent.evidence).toEqual({ collection: 'absent' });
        expect(cache.decode(undefined)).not.toBe(absent);
        expect(cache.decode(undefined)).toBe(cache.decode(undefined));
        expect(firstRefusal.evidence.collection === 'present' && firstRefusal.evidence.decoded.left?.acceptedReports)
            .toEqual([]);
        expect(secondRefusal).not.toBe(firstRefusal);
    });
});
