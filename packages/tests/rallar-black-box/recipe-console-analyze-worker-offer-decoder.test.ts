import { describe, expect, it } from 'vitest';

import { createAnalyzeControlIdentityDigest } from '../../../apps/rallar-black-box/src/recipe-console/analyze/analyze-control-identity-digest.ts';
import type { AnalyzeWorkerControlOffer } from '../../../apps/rallar-black-box/src/recipe-console/analyze/analyze-worker-contract.ts';
import { decodeAnalyzeWorkerArtifactOffer } from '../../../apps/rallar-black-box/src/recipe-console/analyze/analyze-worker-offer-decoder.ts';
import type { ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

const CONTROL_FILES = {
    'distributed-run.json': '{}',
    'manifest.json': '{}',
    'control-run.json': '{}'
};

async function controlOffer(envelope: ApiJsonValue): Promise<AnalyzeWorkerControlOffer> {
    return {
        source: 'control',
        label: 'Control run',
        expectedControlIdentity: await createAnalyzeControlIdentityDigest({ distributedRunId: 'run-1' }),
        controlEnvelope: new TextEncoder().encode(JSON.stringify(envelope)).buffer as ArrayBuffer
    };
}

describe('decodeAnalyzeWorkerArtifactOffer for a Control envelope', () => {
    it('decodes a schema 2 envelope into its files and declared run', async () => {
        const decoded = decodeAnalyzeWorkerArtifactOffer(
            await controlOffer({
                artifactSchemaVersion: 2,
                distributedRunId: 'run-1',
                generatedAtEpochMs: 7,
                files: CONTROL_FILES
            })
        );

        expect(decoded).toEqual({
            files: CONTROL_FILES,
            sourceFileCount: 3,
            sourceBytes: 6,
            generatedAtEpochMs: 7,
            artifactSchemaVersion: 2,
            declaredDistributedRunId: 'run-1'
        });
    });

    it.each([
        ['an array', []],
        ['another schema version', { artifactSchemaVersion: 1, distributedRunId: 'run-1', generatedAtEpochMs: 7, files: CONTROL_FILES }],
        ['a missing run file', { artifactSchemaVersion: 2, distributedRunId: 'run-1', generatedAtEpochMs: 7, files: { 'manifest.json': '{}' } }],
        ['a non-text file', { artifactSchemaVersion: 2, distributedRunId: 'run-1', generatedAtEpochMs: 7, files: { ...CONTROL_FILES, 'extra.json': 1 } }]
    ])('refuses %s', async (_label, envelope) => {
        const offer = await controlOffer(envelope);

        expect(() => decodeAnalyzeWorkerArtifactOffer(offer)).toThrow();
    });
});
