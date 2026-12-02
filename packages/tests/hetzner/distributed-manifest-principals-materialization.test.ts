import {
    mkdtemp,
    readdir,
    readFile,
    rm,
    writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { runOwnedTestProcess, type OwnedTestProcessOutcome } from './owned-test-process.ts';

interface PrincipalMaterializationInput {
    readonly sourceText: string;
    /** Absent when the run passes no --principals file. */
    readonly principalsText?: string;
}

interface PrincipalMaterializationOutcome extends OwnedTestProcessOutcome {
    readonly outputText: string;
    readonly recordText: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const SMOKE_MANIFEST_PATH = path.join(repoRoot, 'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json');
const GROUP_PATH = '/api/state/apps/rallar-server/workspaces/default/groups/hetzner-headless-room';

async function createDirectory(context: TestContext): Promise<string> {
    const directory = await mkdtemp(path.join(tmpdir(), 'rallar-materializer-principals-'));
    context.onTestFinished(() => rm(directory, { recursive: true, force: true }));
    return directory;
}

/** Runs the materializer's command line in `directory` the way the runner workflow does, with an isolated group. */
async function runPrincipalMaterializer(
    context: TestContext,
    directory: string,
    input: PrincipalMaterializationInput
): Promise<PrincipalMaterializationOutcome> {
    await writeFile(path.join(directory, 'source.json'), input.sourceText);
    const principalArguments = input.principalsText === undefined ? [] : ['--principals', path.join(directory, 'principals.json')];
    if (input.principalsText !== undefined) {
        await writeFile(path.join(directory, 'principals.json'), input.principalsText);
    }
    const flags = {
        source: path.join(directory, 'source.json'),
        output: path.join(directory, 'output.json'),
        'record-output': path.join(directory, 'record.json'),
        'agent-source': 'hetzner',
        'operator-phase': 'run',
        'control-run-id': 'principals-control',
        'distributed-run-id': 'principals-distributed',
        repository: 'intact-software-systems/ar-eye-hunter',
        'workflow-run-id': 'principals-workflow',
        'workflow-run-attempt': '1',
        'application-id': '',
        'workspace-id': '',
        'room-id': ''
    };
    const outcome = await runOwnedTestProcess(context, {
        executable: 'node',
        args: [
            '--import',
            'tsx',
            path.join(repoRoot, 'scripts/hosted-rallar/actions/materialize-hetzner-run-manifest.mjs'),
            ...Object.entries(flags).flatMap(([name, value]) => [`--${name}`, value]),
            ...principalArguments
        ],
        options: { cwd: repoRoot, env: { PATH: process.env.PATH, TMPDIR: directory, TSX_DISABLE_CACHE: '1' } }
    });
    return {
        ...outcome,
        outputText: await readFile(flags.output, 'utf8'),
        recordText: await readFile(flags['record-output'], 'utf8')
    };
}

/** The smoke manifest whose recipe also grants two other agents by their principals, as a granted point's owner does. */
async function readGrantingSourceText(placeholders: readonly string[]): Promise<string> {
    const manifest = JSON.parse(await readFile(SMOKE_MANIFEST_PATH, 'utf8'));
    const [selection] = manifest.recipes;
    const grants = placeholders.map((placeholder, index) => ({
        kind: 'http.request',
        commandId: `grant-${index}`,
        request: { method: 'POST', path: `${GROUP_PATH}/publication-grants/${placeholder}/grant/requests/grant-${index}`, body: {} }
    }));
    const recipe = { ...selection.recipe, commands: [...selection.recipe.commands, ...grants] };
    return `${JSON.stringify({ ...manifest, recipes: [{ ...selection, recipe }] }, null, 2)}\n`;
}

async function expectRefused(context: TestContext, input: PrincipalMaterializationInput, message: string): Promise<void> {
    const directory = await createDirectory(context);

    await expect(runPrincipalMaterializer(context, directory, input)).rejects.toMatchObject({
        stderr: expect.stringContaining(message)
    });
    expect((await readdir(directory)).filter((name) => name.startsWith('output') || name.startsWith('record'))).toEqual([]);
}

describe('materializing a hosted manifest that names its agents\' principals', () => {
    it('materializes a manifest that names no principal alike with or without a principals file', async (context) => {
        const sourceText = await readFile(SMOKE_MANIFEST_PATH, 'utf8');
        const without = await runPrincipalMaterializer(context, await createDirectory(context), { sourceText });
        const withFile = await runPrincipalMaterializer(context, await createDirectory(context), {
            sourceText,
            principalsText: JSON.stringify({ 'controller-01': 'client-one' })
        });

        expect(withFile.outputText).toBe(without.outputText);
        expect(withFile.recordText).toBe(without.recordText);
        expect(JSON.parse(without.recordText)).not.toHaveProperty('resolvedPrincipalAgentIds');
    });

    it('refuses a manifest that names principals when the run passes no principals file', async (context) => {
        await expectRefused(
            context,
            { sourceText: await readGrantingSourceText(['{principal:controller-02}', '{principal:controller-03}']) },
            'The manifest needs the principals of agents controller-02, controller-03 (--principals); ' +
                'the runner\'s step that reads each agent\'s principal is not built yet.'
        );
    });

    it('resolves each named agent from the principals file and records which agents it resolved', async (context) => {
        const outcome = await runPrincipalMaterializer(context, await createDirectory(context), {
            sourceText: await readGrantingSourceText(['{principal:controller-03}', '{principal:controller-02}']),
            principalsText: JSON.stringify({
                'controller-01': 'client-one',
                'controller-02': 'client-two',
                'controller-03': 'client-three'
            })
        });
        const output = JSON.parse(outcome.outputText);
        const grantPaths = output.recipes[0].recipe.commands
            .filter((command: { commandId?: string; }) => command.commandId?.startsWith('grant-') === true)
            .map((command: { request: { path: string; }; }) => command.request.path);

        expect(outcome.outputText).not.toContain('{principal:');
        expect(grantPaths).toEqual([
            `/api/state/apps/rallar-server/workspaces/default/groups/${output.group.groupId}/publication-grants/client-three/grant/requests/grant-0`,
            `/api/state/apps/rallar-server/workspaces/default/groups/${output.group.groupId}/publication-grants/client-two/grant/requests/grant-1`
        ]);
        expect(output.group.groupId).toMatch(/^hetzner-run-[a-f0-9]{64}$/);
        expect(JSON.parse(outcome.recordText)).toMatchObject({ resolvedPrincipalAgentIds: ['controller-02', 'controller-03'] });
        expect(outcome.stdout).toContain('"resolvedPrincipalAgentIds":["controller-02","controller-03"]');
    });

    it('refuses a principals file that lacks a named agent or gives one a principal id it cannot use', async (context) => {
        await expectRefused(
            context,
            {
                sourceText: await readGrantingSourceText(['{principal:controller-02}', '{principal:controller-03}', '{principal:controller-04}']),
                principalsText: JSON.stringify({ 'controller-02': '{auth.clientId}', 'controller-04': 'client-four' })
            },
            'The principals file lacks agents controller-03 and gives agents controller-02 no principal id ' +
                '(a non-blank string without "{").'
        );
    });

    it('refuses a principals file that is not an object of agent ids', async (context) => {
        await expectRefused(
            context,
            { sourceText: await readGrantingSourceText(['{principal:controller-02}']), principalsText: '["client-two"]' },
            'The principals file must hold a JSON object of agent id to principal id.'
        );
    });

    it('refuses a manifest that still holds a principal placeholder once it is materialized', async (context) => {
        await expectRefused(
            context,
            {
                sourceText: await readGrantingSourceText(['{principal:controller-02}', '{principal:Controller_03}']),
                principalsText: JSON.stringify({ 'controller-02': 'client-two' })
            },
            'The materialized manifest still holds a {principal: placeholder.'
        );
    });
});
