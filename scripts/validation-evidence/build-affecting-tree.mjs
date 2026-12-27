import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

const authoredRoots = ['apps/', 'examples/', 'packages/', 'scripts/', 'tests/'];
const markdownDocumentation = /\.mdx?$/u;
// A document is here when a build, a checker, or a test outside the documentation lane reads it, or when it binds agents.
// The documentation lane also runs beside reused evidence, so what only that lane reads is not here (TOOL7).
export const exactBuildContractPaths = new Set([
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.nvmrc',
    'AGENTS.md',
    'CLAUDE.md',
    'docker-compose.yml',
    'docs/app-inbox-direct-write-registry.md',
    'docs/github-actions-black-box-headless-runbook.md',
    'docs/production-deployment.md',
    'docs/production-legacy-exceptions.md',
    'docs/repo-code-style-exceptions.md',
    'docs/repo-human-style-guide.md',
    'docs/test-structure-coupling-exceptions.md',
    'no-js-files-outside-dist.sh',
    'packages/shared-rtc-bench/README.md',
    'packages/shared-test/rallar-bb-test/docs/schema-compatibility-guide.md',
    'tests/playwright/README.md',
    'tsconfig.json',
    'vitest.config.ts'
]);
const lockfilePattern = /(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock)$/u;

export function computeBuildAffectingTreeDigest({ repoRoot, headSha }) {
    const entries = readTreeEntries(repoRoot, headSha)
        .filter((entry) => isBuildAffectingPath(entry.path))
        .sort((left, right) => Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)));
    const hash = createHash('sha256');
    for (const entry of entries) {
        hash.update(entry.path);
        hash.update('\0');
        hash.update(entry.mode);
        hash.update('\0');
        hash.update(entry.objectId);
        hash.update('\0');
    }
    return hash.digest('hex');
}

export function isBuildAffectingPath(repositoryPath) {
    return (
        isAuthoredBuildPath(repositoryPath) ||
        repositoryPath.startsWith('.github/actions/') ||
        repositoryPath.startsWith('.github/workflows/') ||
        repositoryPath.startsWith('.agents/') ||
        repositoryPath.startsWith('.codex-plugin/') ||
        exactBuildContractPaths.has(repositoryPath) ||
        /(?:^|\/)package\.json$/u.test(repositoryPath) ||
        lockfilePattern.test(repositoryPath)
    );
}

/** The files that decide what a run installs and which Node it installs it on. */
export function isDependencyPath(repositoryPath) {
    return lockfilePattern.test(repositoryPath) || repositoryPath === '.nvmrc';
}

function isAuthoredBuildPath(repositoryPath) {
    if (!authoredRoots.some((root) => repositoryPath.startsWith(root))) {
        return false;
    }
    return (
        !markdownDocumentation.test(repositoryPath) ||
        (repositoryPath.startsWith('scripts/') && repositoryPath.endsWith('/README.md'))
    );
}

function readTreeEntries(repoRoot, headSha) {
    const source = execFileSync(
        'git',
        ['ls-tree', '-r', '-z', '--full-tree', '--end-of-options', headSha],
        { cwd: repoRoot, encoding: 'utf8', maxBuffer: commandOutputMaxBuffer }
    );
    return source
        .split('\0')
        .filter(Boolean)
        .map((line) => {
            const tab = line.indexOf('\t');
            const [mode, _type, objectId] = line.slice(0, tab).split(' ');
            return { mode, objectId, path: line.slice(tab + 1) };
        });
}
