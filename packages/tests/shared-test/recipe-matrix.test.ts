import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import type { ApiJsonObject } from '@shared/api/api-json-value.ts';

interface MatrixEntry {
    id: string;
    recipe: string;
    category: string;
    mode: string;
    tier?: number;
    profiles: string[];
    expectedExitCode: number;
    artifactName?: string;
    requires?: {
        env?: string[];
        httpServices?: Array<{ name: string; env: string; default?: string; }>;
        playwright?: boolean;
        livePreflight?: {
            timeoutMs?: number;
        };
    };
}

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const runnerRoot = path.join(repoRoot, 'packages/shared-test/black-box-runner');
const examplesRoot = path.join(runnerRoot, 'examples');
const testsRoot = path.join(runnerRoot, 'tests');
const matrixPath = path.join(runnerRoot, 'recipe-matrix.json');

function readMatrix(): { entries: MatrixEntry[]; } {
    return JSON.parse(readFileSync(matrixPath, 'utf8'));
}

function readRecipe(relativePath: string): ApiJsonObject {
    return JSON.parse(readFileSync(path.join(runnerRoot, relativePath), 'utf8'));
}

/** A `fragments/` folder holds the step snippets recipes `include`; they run only inside the recipes that include them. */
function listJsonRecipes(root: string, prefix: string): string[] {
    return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
        const entryPrefix = prefix + entry.name;
        const entryPath = path.join(root, entry.name);

        if (entry.isDirectory()) {
            return entry.name === 'fragments' ? [] : listJsonRecipes(entryPath, entryPrefix + '/');
        }

        return entry.isFile() && entry.name.endsWith('.json') ? [entryPrefix] : [];
    });
}

function rtcProviders(recipe: ApiJsonObject): string[] {
    const connections = recipe.connections as Record<string, { type?: string; provider?: string; }>;
    return Object.values(connections)
        .filter((connection) => connection.type === 'rtc')
        .map((connection) => connection.provider ?? '');
}

const NOT_PORTABLE_ENTRY_IDS: readonly string[] = [
    'api-v1-black-box-control-auth',
    'api-v1-ice-config',
    'api-v1-server-time-build'
];
const STANDALONE_API_V1_PROFILES: readonly string[] = [
    'api-v1-black-box-cluster',
    'api-v1-black-box-crdt',
    'api-v1-black-box-crdt-append-history',
    'api-v1-black-box-medium-scale',
    'api-v1-black-box-formation-large'
];

const strictDebtPath = path.join(runnerRoot, 'preflight/strict-expectation-debt.json');

/**
 * Expectation keys the runner never compares. A recipe carrying one reads as
 * though it asserts something and asserts nothing, which is the failure mode
 * this ratchet exists to stop spreading: the debt file records what is already
 * there, and a new finding fails.
 */
function readStrictExpectationFindings(recipeRelativePath: string): number {
    // The runner prefixes its `-c` argument with './', so an absolute path
    // becomes './/Users/...' and cannot be opened. Pass repo-relative paths.
    const result = spawnSync('bun', [
        'run',
        'packages/shared-test/black-box-runner/scenario-black-box.ts',
        '-c',
        path.posix.join('packages/shared-test/black-box-runner', recipeRelativePath),
        '--validate',
        '--strict'
    ], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });

    expect(result.stdout, `strict preflight produced no output for ${recipeRelativePath}: ${result.stderr}`)
        .not.toBe('');
    const issues = (JSON.parse(result.stdout) as {
        issues?: Array<{ code: string; }>;
    }).issues ?? [];

    return issues.filter((issue) => issue.code === 'STRICT_EXPECT_VACUOUS' || issue.code === 'STRICT_EXPECT_IGNORED').length;
}

describe('black-box runner recipe matrix', () => {
    it('adds no expectation the runner would silently ignore', () => {
        const debt = (JSON.parse(readFileSync(strictDebtPath, 'utf8')) as {
            debtByRecipe: Record<string, number>;
        }).debtByRecipe;
        const recipes = listJsonRecipes(path.join(testsRoot, 'api-v1'), 'tests/api-v1/');

        const worsened = recipes
            .map((recipe) => {
                const name = path.basename(recipe, '.json');
                return { name, found: readStrictExpectationFindings(recipe), allowed: debt[name] ?? 0 };
            })
            .filter((entry) => entry.found > entry.allowed);

        expect(worsened).toEqual([]);
    }, 240_000);
    it('has unique entry ids and artifact names', () => {
        const { entries } = readMatrix();
        const ids = entries.map((entry) => entry.id);
        const artifactNames = entries.map((entry) => entry.artifactName ?? entry.id);

        expect(new Set(ids).size).toBe(ids.length);
        expect(new Set(artifactNames).size).toBe(artifactNames.length);
    });

    it('points every entry at a catalog recipe file', () => {
        const { entries } = readMatrix();
        const recipeRoots = ['examples/', 'tests/'];

        entries.forEach((entry) => {
            expect(recipeRoots.some((root) => entry.recipe.startsWith(root))).toBe(true);
            expect(entry.recipe.endsWith('.json')).toBe(true);
            expect(() => readFileSync(path.join(runnerRoot, entry.recipe), 'utf8')).not.toThrow();
        });
    });

    it('covers every example recipe at least once', () => {
        const { entries } = readMatrix();
        const covered = new Set(entries.map((entry) => entry.recipe));
        const examples = listJsonRecipes(examplesRoot, 'examples/');

        expect([...covered].sort()).toEqual(expect.arrayContaining(examples.sort()));
    });

    it('covers every test recipe at least once', () => {
        const { entries } = readMatrix();
        const covered = new Set(entries.map((entry) => entry.recipe));
        const tests = listJsonRecipes(testsRoot, 'tests/');

        expect(tests.length).toBeGreaterThan(0);
        expect([...covered].sort()).toEqual(expect.arrayContaining(tests.sort()));
    });

    it('uses rallar-signaling for signaling recipe examples', () => {
        const { entries } = readMatrix();
        const signalingEntries = entries.filter((entry) => entry.category === 'rallar-signaling');

        expect(signalingEntries.map((entry) => entry.id).sort()).toEqual([
            'rallar-signaling-two-peer-chat-dry',
            'rallar-signaling-two-peer-chat-live'
        ]);

        signalingEntries.forEach((entry) => {
            expect(rtcProviders(readRecipe(entry.recipe))).toEqual(['rallar-signaling', 'rallar-signaling']);
        });
    });

    it('classifies profiles and execution modes explicitly', () => {
        const { entries } = readMatrix();
        const profiles = new Set(entries.flatMap((entry) => entry.profiles));

        expect(profiles.has('quick')).toBe(true);
        expect(profiles.has('dry')).toBe(true);
        expect(profiles.has('deterministic')).toBe(true);
        expect(profiles.has('soak')).toBe(true);
        expect(profiles.has('traffic')).toBe(true);
        expect(profiles.has('parallel')).toBe(true);
        expect(profiles.has('live')).toBe(true);
        expect(profiles.has('live-soak')).toBe(true);
        expect(profiles.has('live-traffic')).toBe(true);
        expect(profiles.has('live-parallel')).toBe(true);
        expect(profiles.has('api-v1-black-box')).toBe(true);
        expect(profiles.has('api-v1-black-box-recipes')).toBe(true);

        entries.forEach((entry) => {
            expect(['dry-run', 'run']).toContain(entry.mode);
            expect(entry.profiles.length).toBeGreaterThan(0);
            expect([0, 1]).toContain(entry.expectedExitCode);
        });
    });

    it('offers an offline validation profile that lists recipes without live preflight gates', () => {
        const result = spawnSync('bun', ['run', path.join(runnerRoot, 'recipe-matrix.mts'), '--profile=validation', '--list'], {
            cwd: repoRoot,
            encoding: 'utf8'
        });

        expect(result.status).toBe(0);
        expect(result.stderr).toBe('');

        const lines = result.stdout.trim().split('\n').filter(Boolean);
        const recipes = lines.map((line) => line.split('|')[2]?.trim());

        expect(lines.length).toBeGreaterThan(0);
        expect(new Set(recipes).size).toBe(recipes.length);
        expect(recipes).toContain('examples/rtc-rallar-browser-connect.json');
        expect(recipes).toContain('examples/rtc-rallar-two-peer-chat.json');
    });

    it('gates live browser and remote entries', () => {
        const { entries } = readMatrix();
        const liveEntries = entries.filter((entry) => entry.profiles.includes('live'));

        liveEntries.forEach((entry) => {
            expect(entry.requires).toBeTruthy();
        });

        const browserLiveEntries = entries.filter((entry) => entry.profiles.includes('browser-live'));
        browserLiveEntries.forEach((entry) => {
            expect(entry.requires?.playwright).toBe(true);
        });

        const remoteLiveEntries = entries.filter((entry) => entry.profiles.includes('remote-live'));
        remoteLiveEntries.forEach((entry) => {
            expect(entry.requires?.env).toContain('RALLAR_BLACK_BOX_CONTROL_BASE_URL');
            expect(entry.requires?.env).toContain('RALLAR_BLACK_BOX_AGENT_ID');
        });
    });

    it('gives AppInbox-backed API cluster preflight checks a realistic deadline', () => {
        const { entries } = readMatrix();
        const clusterEntries = entries.filter((entry) => entry.profiles.includes('api-v1-black-box-cluster'));

        expect(clusterEntries.length).toBeGreaterThan(0);
        clusterEntries.forEach((entry) => {
            expect(entry.requires?.livePreflight?.timeoutMs).toBe(10_000);
        });
    });

    it('gives the scope-isolation auth preflight a realistic deadline', () => {
        const { entries } = readMatrix();
        const scopeIsolation = entries.find((entry) => entry.id === 'api-v1-scope-isolation');

        expect(scopeIsolation?.requires?.livePreflight?.timeoutMs).toBe(10_000);
    });

    it('includes gated live-provider baselines for soak, traffic, and parallel RTC patterns', () => {
        const { entries } = readMatrix();
        const byProfile = (profile: string) => entries.filter((entry) => entry.profiles.includes(profile));

        expect(
            byProfile('live-soak')
                .map((entry) => entry.id)
                .sort()
        ).toEqual(['browser-messages-rtc-same-connection-soak-live', 'remote-messages-rtc-same-connection-soak-live']);
        expect(
            byProfile('live-traffic')
                .map((entry) => entry.id)
                .sort()
        ).toEqual(['browser-messages-rtc-seeded-traffic-live', 'remote-messages-rtc-seeded-traffic-live']);
        expect(
            byProfile('live-parallel')
                .map((entry) => entry.id)
                .sort()
        ).toEqual(['browser-messages-rtc-parallel-groups-live', 'remote-messages-rtc-parallel-groups-live']);

        for (const entry of [...byProfile('live-soak'), ...byProfile('live-traffic'), ...byProfile('live-parallel')]) {
            expect(entry.mode).toBe('run');
            expect(entry.expectedExitCode).toBe(0);
            expect(entry.profiles).toContain('live');
            expect(entry.requires?.env).toContain('RALLAR_API_BASE_URL');
            expect(entry.requires?.env).toContain('RALLAR_ALICE_USERNAME');
            expect(entry.requires?.env).toContain('RALLAR_BOB_USERNAME');
        }
    });

    it('includes a dedicated live-crdt profile for CRDT validation rows', () => {
        const { entries } = readMatrix();
        const crdtLiveEntries = entries.filter((entry) => entry.profiles.includes('live-crdt'));

        expect(crdtLiveEntries.map((entry) => entry.id).sort()).toEqual([
            'crdt-admin-http-integrity-live',
            'crdt-browser-durable-late-join-catchup-live',
            'crdt-browser-local-persistence-reopen-live',
            'crdt-browser-rtc-with-ws-fallback-live',
            'crdt-browser-ws-convergence-live'
        ]);

        crdtLiveEntries.forEach((entry) => {
            expect(entry.category).toBe('rallar-crdt');
            expect(entry.mode).toBe('run');
            expect(entry.expectedExitCode).toBe(0);
            expect(entry.profiles).toContain('live');
            expect(entry.requires?.env).toContain('RALLAR_API_BASE_URL');
        });

        crdtLiveEntries
            .filter((entry) => entry.id !== 'crdt-admin-http-integrity-live')
            .forEach((entry) => {
                expect(entry.requires?.playwright).toBe(true);
                expect(entry.requires?.env).toContain('RALLAR_ALICE_USERNAME');
            });

        const adminEntry = crdtLiveEntries.find((entry) => entry.id === 'crdt-admin-http-integrity-live');
        expect(adminEntry?.requires?.env).toContain('RALLAR_ADMIN_ACCESS_TOKEN');
        expect(adminEntry?.requires?.env).toContain('RALLAR_CRDT_DOCUMENT_KEY');
    });

    it('labels every api-v1 entry with an honest evidence tier', () => {
        const { entries } = readMatrix();
        const apiEntries = entries.filter((entry) => entry.category === 'api-v1-black-box');

        expect(apiEntries.length).toBeGreaterThan(0);
        apiEntries.forEach((entry) => {
            const recipeText = readFileSync(path.join(runnerRoot, entry.recipe), 'utf8');
            const usesSqlEvidence = recipeText.includes('state-write-evidence');

            expect([1, 2]).toContain(entry.tier);
            expect(entry.tier).toBe(usesSqlEvidence ? 2 : 1);
        });

        entries
            .filter((entry) => entry.category !== 'api-v1-black-box')
            .forEach((entry) => {
                expect(entry.tier).toBeUndefined();
            });
    });

    it('defines a no-browser API-v1 black-box profile', () => {
        const { entries } = readMatrix();
        const apiEntries = entries.filter((entry) => entry.profiles.includes('api-v1-black-box'));

        expect(apiEntries.length).toBeGreaterThan(0);

        apiEntries.forEach((entry) => {
            expect(entry.category).toBe('api-v1-black-box');
            expect(entry.recipe).toMatch(/^tests\/api-v1\/api-v1-.*\.json$/);
            expect(entry.mode).toBe('run');
            expect(entry.expectedExitCode).toBe(0);
            expect(entry.profiles).toContain('api-v1-black-box');
            expect(entry.profiles).not.toContain('browser-live');
            expect(entry.profiles).not.toContain('remote-live');
            expect(entry.requires?.playwright).not.toBe(true);
            expect(entry.requires?.httpServices).toEqual([
                {
                    name: 'Rallar API',
                    env: 'RALLAR_API_BASE_URL',
                    default: 'http://127.0.0.1:18080'
                }
            ]);
        });
    });

    it('runs every API-v1 recipe in the standard profile or in a named standalone profile', () => {
        const { entries } = readMatrix();
        const recipeFiles = listJsonRecipes(path.join(testsRoot, 'api-v1'), 'tests/api-v1/').filter((file) => /^tests\/api-v1\/api-v1-.*\.json$/u.test(file));
        const unplaced = recipeFiles.filter((file) => {
            const profiles = entries.filter((entry) => entry.recipe === file).flatMap((entry) => entry.profiles);
            return !profiles.includes('api-v1-black-box') && !profiles.some((profile) => STANDALONE_API_V1_PROFILES.includes(profile));
        });

        expect(recipeFiles.length).toBeGreaterThan(0);
        expect(unplaced).toEqual([]);
    });

    it('defines a portable recipes-only API-v1 black-box profile', () => {
        const { entries } = readMatrix();
        const apiRecipeEntries = entries.filter((entry) => entry.profiles.includes('api-v1-black-box-recipes'));

        const standardIds = entries
            .filter((entry) => entry.profiles.includes('api-v1-black-box'))
            .map((entry) => entry.id);

        expect(standardIds).toEqual(expect.arrayContaining([...NOT_PORTABLE_ENTRY_IDS]));
        expect(apiRecipeEntries.map((entry) => entry.id).sort()).toEqual(
            standardIds.filter((id) => !NOT_PORTABLE_ENTRY_IDS.includes(id)).sort()
        );

        apiRecipeEntries.forEach((entry) => {
            expect(entry.category).toBe('api-v1-black-box');
            expect(entry.recipe).toMatch(/^tests\/api-v1\/api-v1-.*\.json$/);
            expect(entry.profiles).toContain('api-v1-black-box');
            expect(entry.requires?.playwright).not.toBe(true);
        });
    });

    it('covers client-state generation fencing and public idempotency conflicts', () => {
        const recipe = readRecipe('tests/api-v1/api-v1-client-state.json');
        const steps = recipe.steps as Array<{
            name?: string;
            request?: { body?: ApiJsonObject; };
            expect?: { status?: number; };
        }>;
        const step = (name: string) => steps.find((candidate) => candidate.name === name);

        const first = step('upsertAlicePrincipal');
        const equivalent = step('replayEquivalentAlicePrincipal');
        const conflict = step('rejectConflictingAlicePrincipalReplay');
        expect(steps.indexOf(first!)).toBeLessThan(steps.indexOf(equivalent!));
        expect(steps.indexOf(equivalent!)).toBeLessThan(steps.indexOf(conflict!));
        expect(equivalent?.request?.body?.requestId).toBe(first?.request?.body?.requestId);
        expect(Object.keys(equivalent?.request?.body ?? {})).not.toEqual(Object.keys(first?.request?.body ?? {}));
        expect(conflict?.request?.body?.requestId).toBe(first?.request?.body?.requestId);
        expect(conflict?.request?.body?.displayName).not.toBe(first?.request?.body?.displayName);
        expect(conflict?.expect?.status).toBe(409);

        for (const name of ['connectAliceClientSession', 'heartbeatAliceClientSession', 'disconnectAliceClientSession']) {
            expect(step(name)?.request?.body?.generationId).toBe('{clientGenerationId}');
        }
    });

    it('runs the publication-grant recipes standalone and across the three-node cluster', () => {
        const { entries } = readMatrix();
        const standard = entries.find((entry) => entry.id === 'api-v1-group-publication-grants');
        const cluster = entries.find((entry) => entry.id === 'api-v1-group-publication-grants-cluster');

        expect(standard?.recipe).toBe('tests/api-v1/api-v1-group-publication-grants.json');
        expect(standard?.profiles).toEqual(['api-v1-black-box', 'api-v1-black-box-recipes']);
        expect(standard?.requires?.livePreflight?.timeoutMs).toBe(10_000);
        expect(cluster?.recipe).toBe('tests/api-v1/api-v1-group-publication-grants-cluster.json');
        expect(cluster?.profiles).toEqual(['api-v1-black-box-cluster']);
        expect(cluster?.requires?.httpServices?.map((service) => service.env)).toEqual([
            'RALLAR_API_BASE_URL',
            'RALLAR_API_BASE_URL_SECONDARY',
            'RALLAR_API_BASE_URL_TERTIARY'
        ]);
    });

    it('runs the reshape gate recipe across the three-node cluster only', () => {
        const { entries } = readMatrix();
        const entry = entries.find((candidate) => candidate.id === 'api-v1-cluster-reshape-gate');

        expect(entry?.recipe).toBe('tests/api-v1/api-v1-cluster-reshape-gate.json');
        expect(entry?.profiles).toEqual(['api-v1-black-box-cluster']);
        expect(entry?.tier).toBe(1);
        expect(entry?.requires?.httpServices?.map((service) => service.env)).toEqual([
            'RALLAR_API_BASE_URL',
            'RALLAR_API_BASE_URL_SECONDARY',
            'RALLAR_API_BASE_URL_TERTIARY'
        ]);
    });

    it('runs the topic subscription recipe standalone on the Rallar API', () => {
        const { entries } = readMatrix();
        const entry = entries.find((candidate) => candidate.id === 'api-v1-group-topic-subscriptions');

        expect(entry?.recipe).toBe('tests/api-v1/api-v1-group-topic-subscriptions.json');
        expect(entry?.profiles).toEqual(['api-v1-black-box', 'api-v1-black-box-recipes']);
        expect(entry?.requires?.livePreflight?.timeoutMs).toBe(10_000);
        expect(entry?.requires?.httpServices?.map((service) => service.env)).toEqual(['RALLAR_API_BASE_URL']);
    });

    it('keeps API-v1 black-box recipes free of RTC connections', () => {
        const { entries } = readMatrix();
        const apiEntries = entries.filter((entry) => entry.profiles.includes('api-v1-black-box'));

        apiEntries.forEach((entry) => {
            const recipe = readRecipe(entry.recipe);
            const connections = recipe.connections as Record<string, { type?: string; }> | undefined;
            const connectionTypes = Object.values(connections ?? {}).map((connection) => connection.type);

            expect(connectionTypes).not.toContain('rtc');
            expect(JSON.stringify(recipe)).not.toContain('rallar-browser');
            expect(JSON.stringify(recipe)).not.toContain('rallar-remote-browser');
        });
    });

    it('advertises the API-v1 profile in recipe-matrix CLI usage', () => {
        const source = readFileSync(path.join(runnerRoot, 'recipe-matrix.mts'), 'utf8');

        expect(source).toContain('api-v1-black-box');
    });
});
