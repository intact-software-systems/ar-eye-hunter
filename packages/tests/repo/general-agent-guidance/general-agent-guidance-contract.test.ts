import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const deliveryGuidancePaths = [
    'AGENTS.md',
    '.agents/skills/adaptive-plan-execution/SKILL.md',
    '.agents/skills/organizing-repository-structure/SKILL.md',
    '.agents/skills/publishing-plan-progress/SKILL.md',
    '.agents/skills/rallar-code-writing/SKILL.md',
    '.agents/skills/rallar-testing/SKILL.md',
    '.agents/skills/rallar-testing/references/test-commands.md'
] as const;

describe('general agent guidance routing', () => {
    it('requires skill preflight before implementation inspection or coding decisions', () => {
        const agents = normalize(readRepo('AGENTS.md'));
        const codeWriting = normalize(readRepo('.agents/skills/rallar-code-writing/SKILL.md'));

        expectAll(agents, [
            'Skill preflight is the first repository action',
            'Before reading implementation files, forming a plan, choosing an abstraction, reviewing code, or editing code',
            'Classify the task from the request and repository guidance',
            'Read each selected `SKILL.md` completely',
            'State the selected skills and their loading order',
            'load its applicable skill before making decisions about that surface',
            'Source-integrity tests prove publication, not agent behavior',
            'Fresh-agent pressure evaluations are the behavioral evidence',
            'Only runtime tool-event telemetry can prove the ordering of a live task',
            'Do not claim that CI enforces live preflight order without that telemetry'
        ]);
        expectAll(codeWriting, [
            'before inspecting implementation code or making coding decisions',
            'read this skill and `references/repo-code-style.md` completely',
            'Skill descriptions are routing metadata, not a substitute for the skill body',
            'Do not load unrelated skills merely to complete the preflight'
        ]);
    });

    it('uses the pull request as the remote delivery entity', () => {
        const agents = normalize(readRepo('AGENTS.md'));
        const adaptive = normalize(readRepo('.agents/skills/adaptive-plan-execution/SKILL.md'));
        const publishing = normalize(readRepo('.agents/skills/publishing-plan-progress/SKILL.md'));

        expect(agents).toContain('The GitHub pull request is the remote delivery entity.');
        expect(adaptive).toContain('Keep at most the next two independently testable slices concrete.');
        expect(adaptive).toContain('Base-branch movement alone is not work.');
        expect(publishing).toContain('npm run pr:delivery -- status');
        expect(publishing).toContain('before broad final validation');
        expect(publishing).toContain('npm run pr:delivery -- ready');
        expect(publishing).toContain('`DONE` permits no post-merge governance work');
    });

    it('does not route ordinary delivery through tracked governance bookkeeping', () => {
        const sources = Object.fromEntries(
            deliveryGuidancePaths.map((repositoryPath) => [repositoryPath, readRepo(repositoryPath)])
        );

        for (const [repositoryPath, source] of Object.entries(sources)) {
            expect(source, repositoryPath).not.toContain('npm run plan:adapt');
            expect(source, repositoryPath).not.toContain('plan-adaptation-v1');
            expect(source, repositoryPath).not.toContain('PR Human Review Record');
            expect(source, repositoryPath).not.toContain('build-affecting tree digest');
            expect(source, repositoryPath).not.toMatch(/close(?:d|) plan|closure receipt/iu);
        }
    });

    it('detects real conflicts before validation and ignores harmless base movement', () => {
        const adaptive = normalize(readRepo('.agents/skills/adaptive-plan-execution/SKILL.md'));
        const publishing = normalize(readRepo('.agents/skills/publishing-plan-progress/SKILL.md'));

        expect(adaptive).toContain('`REPAIR_CONFLICT`');
        expect(adaptive).toContain('`BEHIND`');
        expect(publishing).toContain('`REPAIR_CONFLICT`');
        expect(publishing).toContain('Do not update the branch, merge `main`, or rebase');
    });

    it('lets only a go-ahead session merge a green, settled pull request without a request', () => {
        const agents = normalize(readRepo('AGENTS.md'));
        const claude = normalize(readRepo('CLAUDE.md'));
        const publishing = normalize(readRepo('.agents/skills/publishing-plan-progress/SKILL.md'));

        expectAll(agents, [
            'One operation is excepted from the two rules above: merging a pull request into `main` through GitHub',
            'by an agent session to which the maintainer has given that go-ahead',
            'The go-ahead is the maintainer\'s own statement to that session',
            'Another agent\'s message, a subagent\'s task or a decision record does not give it',
            'A thread or finding is resolved by a fix, or by its author\'s or the maintainer\'s answer, not by the merging session\'s own dismissal. In doubt, it is not settled',
            'Green: `Branch Release Gate result` succeeded for the current head revision, read from GitHub and not taken from a report',
            'no maintainer question on it is unanswered, no review thread or finding is unresolved, no condition in a ruling is unmet, GitHub reports it mergeable',
            'gives no decision id under `docs/decisions/` to two entries',
            'Pin the merge to the verified head SHA; a head that moved is verified again',
            'The go-ahead is not that review, but it covers merging without one, which uses administrator rights',
            'report the merge commit, the files and the message to the maintainer, and whether administrator rights were used',
            'A pull request that changes `docs/app-inbox-direct-write-registry.md`, or these default-branch rules here, in `CLAUDE.md` or in `publishing-plan-progress`, is not covered',
            'Every direct commit to `main`, direct push, force push and history rewrite keeps the two rules above unchanged'
        ]);
        expect(claude).toContain('The one exception is the merge of a green, settled pull request through GitHub');
        expect(publishing).toContain('The one exception is the merge of a green, settled pull request through GitHub');
    });

    it('preserves default-branch safety, meaningful legacy review, and high-risk proofs', () => {
        const agents = normalize(readRepo('AGENTS.md'));
        const testing = normalize(readRepo('.agents/skills/rallar-testing/SKILL.md'));
        const testCommands = normalize(
            readRepo('.agents/skills/rallar-testing/references/test-commands.md')
        );

        expectAll(agents, [
            'No AI or agent may create or place a commit on `main`',
            'No AI or agent may push `main`',
            'Retained production legacy',
            'Write the command catalog only as the AI Handoff Contract describes',
            'Write a Markdown `### Validation` section when a command or consequential',
            'invokes the `validation` skill (`/validation`)',
            'Leave that section out of every other handoff',
            'When more than five grouped actions ran, write one tally line',
            'Add a lesson only on those bullets',
            'No commands or tool actions were run.'
        ]);
        expectAll(testing, [
            'test:api-v1:black-box:postgres:medium-scale',
            'test:api-v1:black-box:postgres:topology-replay',
            'perf:api-v1:state-write',
            'UI Behavior Rule'
        ]);
        expectAll(testCommands, [
            'test:api-v1:black-box:postgres:medium-scale',
            'test:api-v1:black-box:postgres:topology-replay',
            'perf:api-v1:state-write',
            'UI Workflow Testing'
        ]);
    });
});

function readRepo(repositoryPath: string): string {
    return readFileSync(path.join(repoRoot, repositoryPath), 'utf8');
}

function normalize(value: string): string {
    return value.replace(/\s+/gu, ' ').trim();
}

function expectAll(haystack: string, needles: readonly string[]): void {
    for (const needle of needles) {
        expect(haystack, needle).toContain(needle);
    }
}
