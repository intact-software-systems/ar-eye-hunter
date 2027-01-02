import { load } from 'js-yaml';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { classifyDistributedValidationRisk } from '../../../scripts/hosted-rallar/distributed-validation-risk/distributed-validation-risk.mjs';

import { createMainHistory, runAgainstMain, type MainHistory, type MainRun } from './create-main-history.ts';
import { readUncountedServerSources } from './read-uncounted-server-sources.ts';

interface SupportedManifestsWorkflow {
    readonly env: { readonly API_SERVER_PATHS: string; };
}

interface DecisionInput {
    readonly history: MainHistory;
    readonly deployed: string;
    readonly running: string;
}

const repoRoot = path.resolve(__dirname, '../../..');
const workflow = 'hetzner-supported-distributed-manifests.yml';
const apiHost = 'api.rallar.intactss.com';
const apiAddress = `https://${apiHost}/api/time`;
const pageFile = 'apps/ar-eye-hunter-v1/src/app.tsx';
const apiFile = 'packages/shared-server/rallar-system/group-state/mutation/presence/compute-disconnect-group-presence.ts';

async function readApiServerPaths(): Promise<string> {
    const document = load(await readFile(path.join(repoRoot, '.github/workflows', workflow), 'utf8')) as SupportedManifestsWorkflow;
    return document.env.API_SERVER_PATHS;
}

async function readDecision(context: TestContext, input: DecisionInput): Promise<MainRun> {
    return await runAgainstMain(context, input.history, {
        workflow,
        job: 'selection',
        stepNames: ['Compare the API with this commit'],
        expressions: { 'github.sha': input.deployed, 'github.run_attempt': '1' },
        deployed: input.deployed,
        running: { [apiAddress]: [input.running] }
    });
}

function isTestSelected(files: readonly string[]): boolean {
    return classifyDistributedValidationRisk({
        eventName: 'push',
        changedPathRecords: files.map((file) => ({ status: 'M', paths: [file] }))
    }).selected;
}

describe('the automatic update of the API', () => {
    it.for([
        {
            name: '#1465, a queue row released again after an outage',
            files: [
                'packages/shared-server/rallar-system/app-inbox/app-inbox-retry-finalization.ts',
                'packages/shared/queuebox/dequeue/dequeue-controller.ts',
                'packages/shared/services/inbox-queue-reader.ts'
            ]
        },
        { name: '#1453, a player who leaves after the server ended their presence', files: ['apps/api-v1/resources/api-v1-openapi.yaml', apiFile] },
        { name: 'a private game handler', files: ['apps/api-v1/src/game/hosted-games.ts'] },
        { name: 'Game Night destinations', files: ['apps/rallar-game-night/night-event-policy.ts'] },
        { name: 'the rules version of Hearts', files: ['apps/rallar-cards/public-description.ts'] },
        { name: 'the rules version of Trivia', files: ['apps/rallar-party/public-description.ts'] },
        { name: 'a migration', files: ['apps/api-v1/prisma/migrations/1/migration.sql'] },
        { name: 'a setting of the API', files: ['apps/api-v1/resources/configuration/defaults-config.json'] }
    ])('rolls out $name, for which no test is selected', async ({ files }, context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(pageFile);
        const deployed = await history.commit(...files);

        expect(isTestSelected(files)).toBe(false);
        const decision = await readDecision(context, { history, deployed, running });
        expect(decision.jobOutputs.rollout_only).toBe('true');
        expect(decision.summary).toContain(running);
    });

    it.for([
        pageFile,
        'apps/rallar-cards/src/hearts-entry.tsx',
        'apps/rallar-cards/src/hearts/hearts-rules.ts',
        'apps/rallar-party/local-api.ts',
        'apps/rallar-party/src/trivia/trivia-pack.ts',
        'packages/shared-web/browser/rallar.ts',
        'packages/shared/README.md',
        'packages/shared/alm/a.test.ts',
        'apps/api-v1/test/a.ts'
    ])(
        'leaves the API running when only %s changed, and says so',
        async (file, context) => {
            const history = await createMainHistory(context);
            const running = await history.commit(apiFile);
            const deployed = await history.commit(file);

            const decision = await readDecision(context, { history, deployed, running });
            expect(decision.jobOutputs.rollout_only).toBe('false');
            expect(decision.jobOutputs).toMatchObject({ compare_outcome: 'success', rollout_reason: 'No code the API servers run changed.' });
        }
    );

    it.for([apiFile, 'package-lock.json', 'scripts/hosted-rallar/controller/08-rollout-controller.sh'])(
        'makes up for a rollout of %s that failed or never ran, with a next push that changes only a page',
        async (file, context) => {
            const history = await createMainHistory(context);
            const running = await history.commit(pageFile);
            await history.commit(file);
            const deployed = await history.commit(pageFile);

            expect((await readDecision(context, { history, deployed, running })).jobOutputs.rollout_only).toBe('true');
        }
    );

    it('rolls several waiting merges out once, at the newest one', async (context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(pageFile);
        const first = await history.commit(apiFile);
        const second = await history.commit(apiFile, 'packages/shared/queuebox/dequeue/dequeue-controller.ts');
        const newest = await history.commit(pageFile);

        for (const waiting of [first, second]) {
            const decision = await readDecision(context, { history, deployed: waiting, running });
            expect(decision.jobOutputs.rollout_only).toBe('false');
            expect(decision.jobOutputs.rollout_reason).toContain(`Left to the run of a newer commit on main, ${newest}.`);
        }
        expect((await readDecision(context, { history, deployed: newest, running })).jobOutputs.rollout_only).toBe('true');
    });

    it('does not wait for a newer commit that gets no run of its own', async (context) => {
        const history = await createMainHistory(context);
        const running = await history.commit(pageFile);
        const deployed = await history.commit(apiFile);
        await history.commit('performance-observations/rtc-b05/record.json');

        expect((await readDecision(context, { history, deployed, running })).jobOutputs.rollout_only).toBe('true');
    });

    it.for(['newer', 'unreachable', 'unstated'])('never takes the API back to an older commit when it answers %s', async (answer, context) => {
        const history = await createMainHistory(context);
        const deployed = await history.commit(apiFile);
        const newer = await history.commit(apiFile);

        const decision = await readDecision(context, { history, deployed, running: answer === 'newer' ? newer : answer });
        expect(decision.jobOutputs.rollout_only).toBe('false');
    });

    it.for(['unreachable', 'unstated', 'f'.repeat(40)])(
        'rolls the newest commit out when the API answers %s, because nothing on main is newer',
        async (answer, context) => {
            const history = await createMainHistory(context);
            const deployed = await history.commit(pageFile);

            const decision = await readDecision(context, { history, deployed, running: answer });
            expect(decision.jobOutputs.rollout_only).toBe('true');
            expect(decision.jobOutputs.rollout_reason).toBe(`${apiHost} does not state a commit on main.`);
        }
    );

    it('confirms a rollout once the API states the commit, also when it does not answer at first', async (context) => {
        const history = await createMainHistory(context);
        const before = await history.commit(pageFile);
        const deployed = await history.commit(apiFile);
        const confirm = (answers: readonly string[]) =>
            runAgainstMain(context, history, {
                workflow,
                job: 'distributed-validation-result',
                stepNames: ['Confirm the API runs this commit'],
                expressions: { 'github.sha': deployed },
                deployed,
                running: { [apiAddress]: answers }
            });

        expect((await confirm(['unreachable', 'unreachable', before, before, deployed])).summary).toContain(`after this run: \`${deployed}\``);
        await expect(confirm([before])).rejects.toMatchObject({ stderr: expect.stringContaining('does not run the requested commit') });
    });

    it('counts every source file the API loads as its code', async (context) => {
        const { loaded, uncounted } = await readUncountedServerSources(
            context,
            ['apps/api-v1/src/main.ts', 'apps/api-v1/src/check-configuration.ts'],
            await readApiServerPaths()
        );

        expect(loaded.length).toBeGreaterThan(1_000);
        expect(uncounted).toEqual([]);
        // Every game runs in its players' pages. The API only knows their descriptions, for its rooms and Game Night.
        expect(loaded.filter((file) => file.startsWith('apps/') && !file.startsWith('apps/api-v1/')).sort()).toEqual([
            'apps/rallar-cards/public-description.ts',
            'apps/rallar-game-night/night-activities.ts',
            'apps/rallar-game-night/night-event-policy.ts',
            'apps/rallar-party/public-description.ts',
            'apps/rallar-table/public-description.ts',
            'apps/rallar-table/src/games.ts'
        ]);
    }, 30_000);
});
