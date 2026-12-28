import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import vitestConfig from '../../../../vitest.config.ts';

import {
    exactBuildContractPaths,
    isBuildAffectingPath
} from '../../../../scripts/validation-evidence/build-affecting-tree.mjs';

interface MarkdownReference {
    readonly testPath: string;
    readonly markdownPath: string;
}

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const scannerTestPath = path.relative(repoRoot, fileURLToPath(import.meta.url));
const testSourcePattern = /^(?:packages\/tests\/|packages\/shared-rtc-bench\/tests\/|apps\/[^/]+\/test\/).+\.[cm]?[jt]sx?$/u;
const productSourcePattern = /^(?:apps|packages|scripts)\/.+\.[cm]?[jt]sx?$/u;
const markdownPattern = /\.mdx?$/u;
const stringLiteralPattern = /(['"`])((?:(?!\1)[^\\\n]|\\.)*?)\1/gu;
// These tests name the document only for a file they write into a temporary repository.
const fixtureOnlyMarkdownReferences: readonly MarkdownReference[] = [
    { testPath: 'packages/tests/repo/decision-records/check-decision-records.test.ts', markdownPath: 'docs/decisions/rooms.md' },
    { testPath: 'packages/tests/repo/repo-style-reviewed-dispositions.test.ts', markdownPath: 'README.md' },
    { testPath: 'packages/tests/repo/validation-evidence/build-affecting-tree.test.ts', markdownPath: 'docs/rallar-api-reference.md' }
];

// Only the ALM carrier matrix test, which is in the documentation lane, reads the documents this source names.
const documentationLaneSource = 'packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts';

describe('build-affecting markdown coverage', () => {
    it('treats every tracked markdown file a test outside the documentation lane names by path as build-affecting', () => {
        const documentationTests = readDocumentationTestPatterns();
        const uncovered = readTestMarkdownReferences(readTrackedPaths())
            .filter((reference) => !isBuildAffectingPath(reference.markdownPath))
            .filter(({ testPath }) => !documentationTests.some((pattern) => path.matchesGlob(testPath, pattern)))
            .filter((reference) => !fixtureOnlyMarkdownReferences.some((fixture) => isSameReference(fixture, reference)))
            .map((reference) => `${reference.markdownPath} named by ${reference.testPath}`);

        expect(
            uncovered,
            'move a test of the document\'s text to DOCUMENTATION_TESTS in vitest.config.ts, or add the path to exactBuildContractPaths, or to fixtureOnlyMarkdownReferences when the test only writes a fixture'
        ).toEqual([]);
    });

    it('treats every tracked markdown file that product source names by its full path as build-affecting', () => {
        const uncovered = readProductMarkdownReferences(readTrackedPaths())
            .filter(({ sourcePath, markdownPath }) => sourcePath !== documentationLaneSource && !isBuildAffectingPath(markdownPath))
            .map(({ sourcePath, markdownPath }) => `${markdownPath} named by ${sourcePath}`);

        expect(uncovered, 'add the path to exactBuildContractPaths').toEqual([]);
    });

    it('keeps each fixture-only exemption tied to a current test reference', () => {
        const references = readTestMarkdownReferences(readTrackedPaths());

        const stale = fixtureOnlyMarkdownReferences.filter(
            (fixture) => !references.some((reference) => isSameReference(fixture, reference))
        );

        expect(stale).toEqual([]);
    });

    it('lists only exact build contract paths that exist in the repository', () => {
        const trackedPaths = new Set(readTrackedPaths());

        expect([...exactBuildContractPaths].filter((contractPath) => !trackedPaths.has(contractPath))).toEqual([]);
    });

    it.each([
        {
            name: 'relative to the test file',
            testPath: 'apps/example/test/a.test.ts',
            source: 'new URL("../../../docs/a.md", import.meta.url)',
            expected: ['docs/a.md']
        },
        {
            name: 'relative to the repository root',
            testPath: 'packages/tests/a.test.ts',
            source: 'readRepo("docs/a.md")',
            expected: ['docs/a.md']
        },
        {
            name: 'relative to a package root',
            testPath: 'packages/tests/a.test.ts',
            source: 'path.join(packageRoot, "docs/guide.md")',
            expected: ['packages/example/docs/guide.md']
        },
        {
            name: 'as a bare name in the nearest ancestor',
            testPath: 'packages/example/tests/a.test.ts',
            source: 'path.join(packageRoot, "README.md")',
            expected: ['packages/example/README.md']
        },
        {
            name: 'inside a command line',
            testPath: 'packages/tests/a.test.ts',
            source: '`node check.mjs --registry docs/a.md`',
            expected: ['docs/a.md']
        },
        {
            name: 'only when a tracked file matches',
            testPath: 'packages/tests/a.test.ts',
            source: 'writeFileSync("docs/fixture.md", "")',
            expected: []
        },
        {
            name: 'only outside interpolated templates',
            testPath: 'packages/tests/a.test.ts',
            source: '`${root}/docs/a.md`',
            expected: []
        }
    ])('resolves a markdown path $name', ({ testPath, source, expected }) => {
        const trackedMarkdownPaths = new Set([
            'README.md',
            'docs/a.md',
            'packages/example/README.md',
            'packages/example/docs/guide.md'
        ]);

        expect(computeMarkdownReferences(testPath, source, trackedMarkdownPaths)).toEqual(expected);
    });
});

/** The documentation lane also runs beside reused evidence, so a document that only it reads needs no broad run. */
function readDocumentationTestPatterns(): readonly string[] {
    const project = vitestConfig.test?.projects?.find((candidate) =>
        typeof candidate === 'object' && !(candidate instanceof Promise) && candidate.test?.name === 'docs'
    );
    return typeof project === 'object' && !(project instanceof Promise) ? project.test?.include ?? [] : [];
}

function isSameReference(left: MarkdownReference, right: MarkdownReference): boolean {
    return left.testPath === right.testPath && left.markdownPath === right.markdownPath;
}

function computeMarkdownReferences(
    testPath: string,
    source: string,
    trackedMarkdownPaths: ReadonlySet<string>
): readonly string[] {
    const tokens = [...source.matchAll(stringLiteralPattern)]
        .filter((match) => !match[2].includes('${'))
        .flatMap((match) => match[2].split(/\s+/u))
        .filter((token) => markdownPattern.test(token));
    return [...new Set(tokens.flatMap((token) => resolveMarkdownToken(testPath, token, trackedMarkdownPaths)))];
}

function resolveMarkdownToken(
    testPath: string,
    token: string,
    trackedMarkdownPaths: ReadonlySet<string>
): readonly string[] {
    if (token.startsWith('./') || token.startsWith('../')) {
        const resolved = path.posix.join(path.posix.dirname(testPath), token);
        return trackedMarkdownPaths.has(resolved) ? [resolved] : [];
    }
    if (token.includes('/')) {
        return trackedMarkdownPaths.has(token)
            ? [token]
            : [...trackedMarkdownPaths].filter((markdownPath) => markdownPath.endsWith(`/${token}`));
    }
    return resolveNearestAncestorPath(testPath, token, trackedMarkdownPaths);
}

function resolveNearestAncestorPath(
    testPath: string,
    fileName: string,
    trackedMarkdownPaths: ReadonlySet<string>
): readonly string[] {
    for (let directory = path.posix.dirname(testPath); directory !== '.'; directory = path.posix.dirname(directory)) {
        const candidate = `${directory}/${fileName}`;
        if (trackedMarkdownPaths.has(candidate)) {
            return [candidate];
        }
    }
    return trackedMarkdownPaths.has(fileName) ? [fileName] : [];
}

function readTestMarkdownReferences(trackedPaths: readonly string[]): readonly MarkdownReference[] {
    const trackedMarkdownPaths = new Set(trackedPaths.filter((trackedPath) => markdownPattern.test(trackedPath)));
    return trackedPaths
        .filter((trackedPath) => testSourcePattern.test(trackedPath) && trackedPath !== scannerTestPath)
        .flatMap((testPath) =>
            computeMarkdownReferences(testPath, readFileSync(path.join(repoRoot, testPath), 'utf8'), trackedMarkdownPaths)
                .map((markdownPath) => ({ testPath, markdownPath }))
        );
}

/** Quoted strings only: a path between backticks is a mention in a comment. */
function readProductMarkdownReferences(trackedPaths: readonly string[]) {
    const trackedMarkdownPaths = new Set(trackedPaths.filter((trackedPath) => markdownPattern.test(trackedPath)));
    return trackedPaths
        .filter((trackedPath) => productSourcePattern.test(trackedPath) && !testSourcePattern.test(trackedPath))
        .flatMap((sourcePath) =>
            [...readFileSync(path.join(repoRoot, sourcePath), 'utf8').matchAll(/(['"])([^'"\s]+\.mdx?)\1/gu)]
                .map((match) => ({ sourcePath, markdownPath: match[2] }))
        )
        .filter(({ markdownPath }) => trackedMarkdownPaths.has(markdownPath));
}

// A tracked file deleted in the working tree is gone from the tree this test validates.
function readTrackedPaths(): readonly string[] {
    return execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
        .split('\0')
        .filter((trackedPath) => trackedPath !== '' && existsSync(path.join(repoRoot, trackedPath)));
}
