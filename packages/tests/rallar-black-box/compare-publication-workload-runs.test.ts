import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    comparePublicationWorkloadRuns,
    PUBLICATION_WORKLOAD_AGREEMENT_EXIT_CODES
} from '../../../apps/rallar-black-box/scripts/publication-workload-verdict/compare-publication-workload-runs.ts';
import { toStatsRow, type RunEvidenceInput } from '../shared-test/alm-publication-workload/publication-workload-run-evidence.ts';
import { findManifest, STEADY_MANIFEST_NAME, writeArtifacts } from './publication-workload-run-artifacts.ts';

async function writeRun(change: Partial<RunEvidenceInput>, replicaBuilds: object) {
    const files = await writeArtifacts(findManifest(STEADY_MANIFEST_NAME), (run) => ({ ...run, ...change }));
    await writeFile(path.join(files.artifactDir, 'api-host-figures.json'), JSON.stringify({ replicaBuilds }));
    return files;
}

async function readRecords(outDir: string) {
    return {
        record: JSON.parse(await readFile(path.join(outDir, 'publication-workload-agreement.json'), 'utf8')),
        markdown: await readFile(path.join(outDir, 'publication-workload-agreement.md'), 'utf8')
    };
}

describe('publication workload run comparison command', () => {
    it('compares two runs from their artifacts: outside, over different routes, and of two builds', async () => {
        const first = await writeRun({}, { 'api-1': 'build-1', 'api-2': 'build-1' });
        const { outDir } = first;
        const slower = await writeRun({ toArrivalAgeMs: () => 121 }, { 'api-1': 'build-1', 'api-2': null });

        expect((await comparePublicationWorkloadRuns({ first, second: slower, outDir })).outcome).toBe('outside');
        const outside = await readRecords(outDir);
        expect(outside.record).toEqual({
            outcome: 'outside',
            medianDifferenceMs: 101,
            percentile95DifferenceMs: 101,
            limits: { medianMs: 100, percentile95Ms: 150, relayedBytes: 100_000 },
            first: {
                pointName: 'first-rung-rtc',
                apiBuild: 'build-1',
                figures: { deliveries: 8_400, medianMs: 20, percentile95Ms: 20, relayedPairs: 0, relayedBytes: 0 }
            },
            second: {
                pointName: 'first-rung-rtc',
                apiBuild: null,
                figures: { deliveries: 8_400, medianMs: 121, percentile95Ms: 121, relayedPairs: 0, relayedBytes: 0 }
            }
        });
        expect(outside.markdown).toContain('**OUTSIDE**');
        expect(outside.markdown).toContain('| second | first-rung-rtc | not recorded | 8400 | 121 ms | 121 ms | 0 | 0 |');

        const relay = { connectionState: 'connected', candidatePairId: 'CP1', localCandidateType: 'relay', remoteCandidateType: 'host' };
        const relayed = await writeRun({
            toArrivalAgeMs: () => 900,
            extraRows: {
                'agent-2': [toStatsRow('agent-2', 1, [{ peerId: 'session-agent-3', ...relay }])],
                'agent-3': [toStatsRow('agent-3', 1, [])]
            }
        }, { 'api-1': 'build-1' });
        expect((await comparePublicationWorkloadRuns({ first, second: relayed, outDir })).outcome).toBe('different-routes');
        expect((await readRecords(outDir)).markdown).toContain('**DIFFERENT ROUTES, NOT COMPARABLE**');

        const rebuilt = await writeRun({}, { 'api-1': 'build-2' });
        expect(await comparePublicationWorkloadRuns({ first, second: rebuilt, outDir })).toEqual({
            outcome: 'not-comparable',
            reasons: ['the runs are of two builds: build-1 and build-2']
        });
        expect((await readRecords(outDir)).markdown).toContain('- the runs are of two builds: build-1 and build-2');
    });

    it('exits 0 for a pair that agrees, 1 for one outside and 2 for one that says neither', () => {
        expect(PUBLICATION_WORKLOAD_AGREEMENT_EXIT_CODES).toEqual({ agree: 0, outside: 1, 'different-routes': 2, 'not-comparable': 2 });
    });
});
