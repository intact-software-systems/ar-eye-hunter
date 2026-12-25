import { load } from 'js-yaml';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Workflow {
    readonly env?: Readonly<Record<string, string>>;
}

const workflowRoot = path.resolve(__dirname, '../../../.github/workflows');

describe('checkout low-speed limit', () => {
    // A called workflow does not take over its caller's environment, so each one states the limit itself.
    it.each([
        'alm-conformance-observation.yml',
        'api-v1-formation-gate.yml',
        'api-v1-medium-scale-gate.yml',
        'branch-release-gate.yml',
        'deploy.yml',
        'games-release-gate.yml',
        'governance-gate.yml',
        'release-gate.yml'
    ])('%s ends a crawling git transfer within a minute', async (fileName) => {
        const workflow = load(await readFile(path.join(workflowRoot, fileName), 'utf8')) as Workflow;

        expect(workflow.env).toMatchObject({ GIT_HTTP_LOW_SPEED_LIMIT: '1000000', GIT_HTTP_LOW_SPEED_TIME: '60' });
    });
});
