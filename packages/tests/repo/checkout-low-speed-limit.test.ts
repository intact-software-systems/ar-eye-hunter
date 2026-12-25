import { load } from 'js-yaml';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface WorkflowJob {
    readonly steps?: readonly { readonly uses?: string; }[];
}

interface Workflow {
    readonly on: Readonly<Record<string, object | null>>;
    readonly env?: Readonly<Record<string, string>>;
    readonly jobs: Readonly<Record<string, WorkflowJob>>;
}

const workflowRoot = path.resolve(__dirname, '../../../.github/workflows');
const automaticTriggers = ['pull_request', 'push', 'workflow_call'];

function isAutomaticCheckout(workflow: Workflow): boolean {
    return automaticTriggers.some((trigger) => trigger in workflow.on) &&
        Object.values(workflow.jobs).some((job) => job.steps?.some((step) => step.uses?.startsWith('actions/checkout@')));
}

describe('checkout low-speed limit', () => {
    // A called workflow does not take over its caller's environment, so each one states the limit itself.
    it('ends a git transfer that crawls for a minute in every workflow that checks out on a pull request, a push or a call', async () => {
        const fileNames = (await readdir(workflowRoot)).filter((name) => name.endsWith('.yml'));
        const workflows = await Promise.all(fileNames.map(async (fileName) => ({
            fileName,
            workflow: load(await readFile(path.join(workflowRoot, fileName), 'utf8')) as Workflow
        })));
        const checkouts = workflows.filter(({ workflow }) => isAutomaticCheckout(workflow));
        const unlimited = checkouts.filter(({ workflow }) =>
            workflow.env?.GIT_HTTP_LOW_SPEED_LIMIT !== '1000000' || workflow.env.GIT_HTTP_LOW_SPEED_TIME !== '60'
        );

        expect(checkouts.map(({ fileName }) => fileName)).toContain('release-gate.yml');
        expect(unlimited.map(({ fileName }) => fileName)).toEqual([]);
    });
});
