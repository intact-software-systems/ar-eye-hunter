import { readFileSync } from 'node:fs';
import path from 'node:path';

import { load } from 'js-yaml';
import {
    describe,
    expect,
    it
} from 'vitest';

const repoRoot = path.resolve(__dirname, '../../../..');

describe('governance gate workflow', () => {
    it('runs the canonical local gate in a bounded reusable workflow', () => {
        const workflowPath = path.join(repoRoot, '.github/workflows/governance-gate.yml');

        const workflow = load(readFileSync(workflowPath, 'utf8'));

        expect(workflow).toMatchObject({
            name: 'Governance Gate',
            permissions: { contents: 'read' },
            on: {
                workflow_call: {
                    inputs: {
                        candidate_ref: { required: true, type: 'string' }
                    }
                }
            },
            jobs: {
                'governance-gate': {
                    name: 'Governance Gate',
                    'runs-on': 'ubuntu-latest',
                    'timeout-minutes': 10,
                    steps: [
                        {
                            uses: 'actions/checkout@v7',
                            with: { ref: '${{ inputs.candidate_ref }}', 'fetch-depth': 0 }
                        },
                        {
                            uses: 'actions/setup-node@v7',
                            with: { 'node-version': 26, cache: 'npm' }
                        },
                        { name: 'Install dependencies', run: 'npm ci --ignore-scripts' },
                        { name: 'Install shfmt', run: expect.stringContaining('sha256sum --check') },
                        { name: 'Run governance gate', run: 'npm run check:governance-gate' }
                    ]
                }
            }
        });
        expect(workflow).not.toHaveProperty('on.workflow_call.outputs');
    });

    it('binds every phase to the real owner-focused package command', () => {
        const packageJson = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));

        expect(packageJson.scripts).toMatchObject({
            'check:repo-structure': 'node scripts/repo-structure-check.mjs',
            'check:repo-style': 'node scripts/repo-style-check.mjs --cognitive-metrics',
            'check:retained-legacy': 'node scripts/review-legacy.mjs origin/main HEAD --registry docs/production-legacy-exceptions.md',
            'check:transaction-writes': 'node scripts/transaction-write-check/check-transaction-writes.mjs',
            'check:direct-writes': 'node scripts/direct-write-check/check-direct-writes.mjs',
            'check:changed-format': 'node scripts/check-changed-format.mjs',
            'check:decision-records': 'node scripts/decision-records/check-decision-records.ts',
            'check:migrations': 'node scripts/migration-check/check-migrations.ts'
        });
    });

    it('passes the exact deployment revision to the required release-gate input', () => {
        const deployWorkflowPath = path.join(repoRoot, '.github/workflows/deploy.yml');
        const releaseGateWorkflowPath = path.join(repoRoot, '.github/workflows/release-gate.yml');

        const deployWorkflow = load(readFileSync(deployWorkflowPath, 'utf8'));
        const releaseGateWorkflow = load(readFileSync(releaseGateWorkflowPath, 'utf8'));

        expect(releaseGateWorkflow).toMatchObject({
            on: {
                workflow_call: {
                    inputs: {
                        candidate_ref: { required: true, type: 'string' }
                    }
                }
            }
        });
        expect(deployWorkflow).toMatchObject({
            jobs: {
                'release-gate': {
                    uses: './.github/workflows/release-gate.yml',
                    with: { candidate_ref: '${{ github.sha }}' }
                }
            }
        });
    });

    it('runs governance beside the broad branch release job, requires it in the result, and copies no checks', () => {
        const workflowPath = path.join(repoRoot, '.github/workflows/branch-release-gate.yml');

        const workflow = load(readFileSync(workflowPath, 'utf8'));

        expect(workflow).toMatchObject({
            jobs: {
                'governance-gate': {
                    name: 'Governance Gate',
                    uses: './.github/workflows/governance-gate.yml',
                    with: { candidate_ref: '${{ github.event.pull_request.head.sha }}' }
                },
                'release-gate': {
                    name: 'Release Gate',
                    needs: ['validation-evidence', 'lane-selection'],
                    uses: './.github/workflows/release-gate.yml',
                    with: {
                        candidate_ref: '${{ github.event.pull_request.head.sha }}',
                        lanes: '${{ needs.lane-selection.outputs.lanes }}',
                        changed_repo_style_base: '${{ contains(github.event.pull_request.labels.*.name, \'skip-changed-gates\')' +
                            ' && \'\' || github.event.pull_request.base.sha }}'
                    }
                }
            }
        });
        expect(workflow).toHaveProperty('jobs.branch-release-result.needs', expect.arrayContaining(['governance-gate']));
        expect(workflow).not.toHaveProperty('jobs.release-gate.steps');
    });
});
