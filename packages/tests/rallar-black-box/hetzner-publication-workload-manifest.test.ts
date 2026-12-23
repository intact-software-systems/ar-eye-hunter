import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER } from '../../../apps/rallar-black-box/src/hetzner/hetzner-manifest-entry.ts';
import { toHetznerRunManifestPrincipalAgentIds } from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { expectAdmittedRecipe } from '../shared-test/alm-publication-workload/publication-workload-test-point.ts';
import {
    materializeCommittedHetznerManifest,
    MATERIALIZED_MANIFEST_PATH,
    toDecodedHetznerManifest,
    type HetznerManifestTestMaterialization
} from './hetzner-manifest-test-materialization.ts';

const repoRoot = path.resolve(__dirname, '../../..');
const MANIFEST_PATH = HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER.find((filePath) => filePath.includes('/25-publication-workload-'))!;

/** The committed manifest materialized for a hosted run of its own, as the runner workflow asks for one. */
function materialize(principalsText: string | undefined): Promise<HetznerManifestTestMaterialization> {
    return materializeCommittedHetznerManifest({
        filePath: MANIFEST_PATH,
        agentSource: 'hetzner',
        operatorPhase: 'run',
        roomId: '',
        principalsText
    });
}

describe('the hosted publication workload manifest', () => {
    it('materializes with the run\'s principals into a manifest every recipe of which a posted run admits', async () => {
        const source = JSON.parse(await readFile(path.join(repoRoot, MANIFEST_PATH), 'utf8'));
        const agentIds = toHetznerRunManifestPrincipalAgentIds(source);
        const principalIdsByAgentId = Object.fromEntries(
            agentIds.map((agentId, index) => [agentId, `00000000-0000-4000-8000-00000000000${index + 1}`])
        );

        const { outcome, writtenTextByPath } = await materialize(JSON.stringify(principalIdsByAgentId));
        const manifestText = writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH)!;
        const manifest = toDecodedHetznerManifest(manifestText);
        const recipes = manifest.recipes.flatMap((selection) => selection.recipe === undefined ? [] : [selection.recipe]);

        expect(outcome.left).toBeUndefined();
        expect(outcome.right?.resolvedPrincipalAgentIds).toEqual(agentIds);
        expect(manifestText).not.toContain('{principal:');
        expect(Object.values(principalIdsByAgentId).every((principalId) => manifestText.includes(`/${principalId}/`))).toBe(true);
        expect(recipes).toHaveLength(manifest.recipes.length);
        for (const recipe of recipes) {
            expectAdmittedRecipe(recipe);
        }
    });

    it('is refused without the run\'s principals, naming the agents it needs and writing nothing', async () => {
        const { outcome, writtenTextByPath } = await materialize(undefined);

        expect(outcome.left).toEqual({
            kind: 'validation',
            message: 'The manifest needs the principals of agents controller-02, controller-03, controller-04 (--principals); ' +
                'the runner\'s step that reads each agent\'s principal is not built yet.'
        });
        expect([...writtenTextByPath.keys()]).toEqual([]);
    });
});
