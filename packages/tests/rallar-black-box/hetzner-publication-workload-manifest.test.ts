import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { validateRallarBlackBoxTestCommand } from '@shared-test/rallar-bb-test/control/validate-rallar-black-box-test-command.ts';
import { distributedRecipePreflight } from '@shared-test/rallar-bb-test/distributed-recipe-preflight/distributed-recipe-preflight.ts';
import { decodeDistributedRunManifest, toDistributedRunManifestValidationText } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';
import { RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA } from '@shared-test/rallar-bb-test/schema.ts';
import { validateJsonSchema } from '@shared-test/rallar-bb-test/schema/json-schema-validation.ts';

import { HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER } from '../../../apps/rallar-black-box/src/hetzner/hetzner-manifest-entry.ts';
import { materializeHetznerRunManifest } from '../../../scripts/hosted-rallar/actions/materialize-hetzner-run-manifest.mjs';
import { toHetznerRunManifestPrincipalAgentIds } from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { toNestedCommands } from '../shared-test/to-nested-commands.ts';

interface Materialization {
    readonly outcome: Awaited<ReturnType<typeof materializeHetznerRunManifest>>;
    /** The text written to each path, the manifest's and the record's, once each write is renamed into place. */
    readonly writtenTextByPath: ReadonlyMap<string, string>;
}

const repoRoot = path.resolve(__dirname, '../../..');
const MANIFEST_PATH = HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER.find((filePath) => filePath.includes('/25-publication-workload-'))!;
const PRINCIPALS_PATH = 'principals.json';

/** The committed manifest materialized for a hosted run of its own, as the runner workflow asks for one. */
async function materialize(principalsText: string | undefined): Promise<Materialization> {
    const sourceText = await readFile(path.join(repoRoot, MANIFEST_PATH), 'utf8');
    const temporaryText = new Map<string, string>();
    const writtenTextByPath = new Map<string, string>();
    const outcome = await materializeHetznerRunManifest({
        sourcePath: MANIFEST_PATH,
        outputPath: 'out/manifest.json',
        recordOutputPath: 'out/record.json',
        agentSource: 'hetzner',
        operatorPhase: 'run',
        controlRunId: 'publication-workload-control',
        distributedRunId: 'publication-workload-distributed',
        repository: 'intact-software-systems/ar-eye-hunter',
        workflowRunId: 'publication-workload-workflow',
        workflowRunAttempt: '1',
        applicationId: '',
        workspaceId: '',
        roomId: '',
        principalsPath: principalsText === undefined ? undefined : PRINCIPALS_PATH
    }, {
        readSourceText: async (filePath) => filePath === PRINCIPALS_PATH ? principalsText! : sourceText,
        output: {
            mkdir: async () => {},
            writeFile: async (filePath, contents) => {
                temporaryText.set(filePath, contents);
            },
            rename: async (source, destination) => {
                writtenTextByPath.set(destination, temporaryText.get(source)!);
            },
            removeTemporary: async () => {},
            temporaryIdentity: () => 'test'
        }
    });
    return { outcome, writtenTextByPath };
}

function toDecodedManifest(text: string): RallarBlackBoxDistributedRunManifest {
    return decodeDistributedRunManifest(JSON.parse(text)).fold((issues) => {
        throw new Error(toDistributedRunManifestValidationText(issues));
    }, (manifest) => manifest);
}

describe('the hosted publication workload manifest', () => {
    it('materializes with the run\'s principals into a manifest every recipe of which a posted run admits', async () => {
        const source = JSON.parse(await readFile(path.join(repoRoot, MANIFEST_PATH), 'utf8'));
        const agentIds = toHetznerRunManifestPrincipalAgentIds(source);
        const principalIdsByAgentId = Object.fromEntries(
            agentIds.map((agentId, index) => [agentId, `00000000-0000-4000-8000-00000000000${index + 1}`])
        );

        const { outcome, writtenTextByPath } = await materialize(JSON.stringify(principalIdsByAgentId));
        const manifestText = writtenTextByPath.get('out/manifest.json')!;
        const manifest = toDecodedManifest(manifestText);
        const recipes = manifest.recipes.flatMap((selection) => selection.recipe === undefined ? [] : [selection.recipe]);

        expect(outcome.left).toBeUndefined();
        expect(outcome.right?.resolvedPrincipalAgentIds).toEqual(agentIds);
        expect(manifestText).not.toContain('{principal:');
        expect(Object.values(principalIdsByAgentId).every((principalId) => manifestText.includes(`/${principalId}/`))).toBe(true);
        expect(recipes).toHaveLength(manifest.recipes.length);
        for (const recipe of recipes) {
            expect(validateJsonSchema(RALLAR_BLACK_BOX_TEST_RECIPE_SCHEMA, recipe), recipe.recipeId).toEqual({ ok: true, errors: [] });
            expect(toNestedCommands(recipe.commands).map((command) => validateRallarBlackBoxTestCommand(command)), recipe.recipeId)
                .toEqual(toNestedCommands(recipe.commands).map(() => ({ ok: true })));
            expect(distributedRecipePreflight(recipe).errors, recipe.recipeId).toEqual([]);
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
