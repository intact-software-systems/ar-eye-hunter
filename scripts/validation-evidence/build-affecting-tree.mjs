import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

import { commandOutputMaxBuffer } from '../command-output-max-buffer.mjs';

const markdownDocumentation = /\.mdx?$/u;
// A document is here when a build, a checker, or a test outside the documentation lane reads it, or when it binds agents.
// The documentation lane also runs beside reused evidence, so what only that lane reads is not here (TOOL7).
export const exactBuildContractPaths = new Set([
    '.github/PULL_REQUEST_TEMPLATE.md',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/app-inbox-direct-write-registry.md',
    'docs/github-actions-black-box-headless-runbook.md',
    'docs/production-deployment.md',
    'docs/production-legacy-exceptions.md',
    'docs/repo-code-style-exceptions.md',
    'docs/repo-human-style-guide.md',
    'docs/test-structure-coupling-exceptions.md',
    'packages/shared-rtc-bench/README.md',
    'packages/shared-test/rallar-bb-test/docs/schema-compatibility-guide.md',
    'tests/playwright/README.md'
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

/** Every file counts except documents and the append-only measurement archive, so a kind of file nobody named counts. */
export function isBuildAffectingPath(repositoryPath) {
    if (repositoryPath.startsWith('performance-observations/')) {
        return false;
    }
    return !markdownDocumentation.test(repositoryPath) || isBuildContractDocument(repositoryPath);
}

/** The files that decide what a run installs and which Node it installs it on. */
export function isDependencyPath(repositoryPath) {
    return lockfilePattern.test(repositoryPath) || repositoryPath === '.nvmrc';
}

function isBuildContractDocument(repositoryPath) {
    return (
        exactBuildContractPaths.has(repositoryPath) ||
        repositoryPath.startsWith('.agents/') ||
        repositoryPath.startsWith('.codex-plugin/') ||
        repositoryPath.startsWith('.github/actions/') ||
        repositoryPath.startsWith('.github/workflows/') ||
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
