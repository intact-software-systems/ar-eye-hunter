import { readFileSync } from 'node:fs';
import path from 'node:path';

import { load } from 'js-yaml';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../../..');

describe('PR-scoped validation reuse workflow', () => {
    it('binds selection and publication to the current PR while keeping evidence transient', () => {
        const workflow = readWorkflow();
        const selection = workflow.jobs['validation-evidence'].steps.find(
            (step: Record<string, any>) => step.name === 'Select same-PR validation evidence'
        );
        const publication = workflow.jobs['publish-validation-evidence'];
        const create = publication.steps.find(
            (step: Record<string, any>) => step.name === 'Create validation evidence'
        );
        const upload = publication.steps.find(
            (step: Record<string, any>) => step.name === 'Upload validation evidence'
        );

        expect(selection.run).toContain(
            '--pull-request-number "${{ github.event.pull_request.number }}"'
        );
        expect(selection.run).toContain('--base-branch "${{ github.event.pull_request.base.ref }}"');
        expect(selection.run).toContain('--base "${{ github.event.pull_request.base.sha }}"');
        expect(selection.run).toContain('--head "${{ github.event.pull_request.head.sha }}"');
        expect(create.run).toContain('--pull-request-number "${{ github.event.pull_request.number }}"');
        expect(create.run).not.toMatch(/run-envelope|jobs-envelope|governance/iu);
        expect(upload).toMatchObject({
            uses: 'actions/upload-artifact@v7',
            with: {
                name: 'validation-evidence-v3',
                path: '.artifacts/validation-evidence/validation-evidence-v3.json',
                'retention-days': 7
            }
        });
    });

    it('records the lanes of the selection that both gates ran, and only when each of them succeeded', () => {
        const { jobs } = readWorkflow();
        const publication = jobs['publish-validation-evidence'];
        const create = publication.steps.find((step: Record<string, any>) => step.name === 'Create validation evidence');

        expect(create.run).toContain(`--lanes '${jobs['release-gate'].with.lanes}'`);
        expect(jobs['games-release-gate'].with.lanes).toBe(jobs['release-gate'].with.lanes);
        expect(publication.needs).toEqual(expect.arrayContaining(['lane-selection', 'release-gate', 'games-release-result']));
        expect(publication.if).toContain('needs.lane-selection.result == \'success\'');
        expect(publication.if).toContain('needs.release-gate.result == \'success\'');
        expect(publication.if).toContain(
            '(needs.games-release-result.outputs.result == \'success\' || needs.games-release-result.outputs.result == \'skipped\')'
        );
    });

    it('routes archive-only changes to RTC integrity and skips broad product validation', () => {
        const workflow = readWorkflow();
        const selection = workflow.jobs['validation-evidence'];
        const release = workflow.jobs['release-gate'];
        const publication = workflow.jobs['publish-validation-evidence'];
        const integrity = workflow.jobs['rtc-observation-integrity'];
        const verify = integrity.steps.find(
            (step: Record<string, any>) => step.name === 'Verify appended RTC observation'
        );

        expect(selection.outputs).toMatchObject({
            mode: '${{ steps.resolution.outputs.mode }}',
            archive_paths_json: '${{ steps.resolution.outputs.archive_paths_json }}',
            index_path: '${{ steps.resolution.outputs.index_path }}'
        });
        expect(release.if).toContain('outputs.mode == \'broad\'');
        expect(publication.if).toContain('outputs.mode == \'broad\'');
        expect(integrity.if).toContain('outputs.mode == \'rtc-observation\'');
        expect(
            selection.steps.find(
                (step: Record<string, any>) => step.name === 'Resolve validation evidence selection'
            ).run
        ).toContain('invalid-rtc-observation');
        expect(verify.run).toContain('npm run perf:rtc-baseline -- verify-observation');
        expect(verify.run).toContain('RTC_OBSERVATION_ARCHIVES_JSON');
        expect(verify.run).toContain('while IFS= read -r archive_path');
        expect(verify.run).toContain('RTC_OBSERVATION_INDEX');
        expect(verify.run).not.toContain('performance-observations/rtc-b05/index.jsonl');
        expect(verify.run).not.toMatch(/build|deploy|test:ci/iu);
    });

    it('runs the documentation lane and the type checks of the joined tree beside reused evidence', () => {
        const checks = readWorkflow().jobs['reused-evidence-checks'];

        expect(checks.if).toContain('outputs.mode == \'reuse\'');
        expect(checks.steps[0].with.ref).toBe('${{ github.event.pull_request.head.sha }}');
        expect(checks.steps.map((step: Record<string, any>) => step.run).filter(Boolean)).toEqual([
            'npm run test:unit:docs',
            'npm run typecheck'
        ]);
    });

    it('compares only with commits of main', () => {
        const selection = readWorkflow().jobs['validation-evidence'].steps.find((step: Record<string, any>) => step.id === 'selection');

        expect(selection.run).toContain('--main-ref refs/remotes/origin/main');
    });

    it('uses only local job outcomes for the stable result', () => {
        const workflow = readWorkflow();
        const result = workflow.jobs['branch-release-result'];
        const conclusion = result.steps.find(
            (step: Record<string, any>) => step.name === 'Conclude Branch Release Gate'
        );

        expect(result.name).toBe('Branch Release Gate result');
        expect(conclusion.run).toContain('--governance-result');
        expect(conclusion.run).toContain('--rtc-observation-result');
        expect(conclusion.run).toContain('--games-result');
        expect(conclusion.run).toContain('--reuse-checks-result "${{ needs.reused-evidence-checks.result }}"');
        expect(result.needs).toContain('reused-evidence-checks');
        expect(conclusion.run).not.toMatch(/governance-status|decision-id|receipt|APP_SLUG/iu);
    });
});

function readWorkflow(): Record<string, any> {
    return load(
        readFileSync(path.join(repoRoot, '.github/workflows/branch-release-gate.yml'), 'utf8')
    ) as Record<string, any>;
}
