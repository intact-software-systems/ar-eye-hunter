import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const checkerPath = path.join(repoRoot, 'scripts/check-changed-repo-style.mjs');
const fixtureRoots: string[] = [];

afterEach(() => {
    for (const fixtureRoot of fixtureRoots.splice(0)) {
        rmSync(fixtureRoot, { recursive: true, force: true });
    }
});

describe('changed repository style checker', () => {
    it('passes when a changed file retains an existing finding without worsening it', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': wideInputSource(0)
        });
        commitAll(fixture, 'base');
        appendSource(fixture, 'apps/example/legacy-file.ts', 'const added = true;\n');

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when a touched file still carries boundary.unknown', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': 'const previousValue: unknown = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/legacy-file.ts', 'const renamedValue: unknown = true;\n');

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('apps/example/legacy-file.ts [boundary.unknown]');
    });

    it('fails when a touched file keeps one of two boundary.unknown bindings', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': 'const first: unknown = true;\nconst second: unknown = false;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/legacy-file.ts', 'const first: unknown = true;\nconst second = false;\n');

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('apps/example/legacy-file.ts [boundary.unknown]');
    });

    it('fails when unknown moves between functions without changing the file total', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': [
                'export function alpha(value: unknown): string {',
                '  return String(value);',
                '}',
                'export function bravo(value: string): string {',
                '  return value;',
                '}'
            ].join('\n')
        });
        commitAll(fixture, 'base');
        writeFixture(
            fixture,
            'apps/example/legacy-file.ts',
            [
                'export function alpha(value: string): string {',
                '  return value;',
                '}',
                'export function bravo(value: unknown): string {',
                '  return String(value);',
                '}'
            ].join('\n')
        );

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('apps/example/legacy-file.ts [boundary.unknown]');
    });

    it('fails when a renamed file still carries boundary.unknown', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': 'const previousValue: unknown = true;\n'
        });
        commitAll(fixture, 'base');
        runGit(fixture, ['mv', 'apps/example/legacy-file.ts', 'apps/example/renamed-file.ts']);

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('apps/example/renamed-file.ts [boundary.unknown]');
    });

    it('does not fail an untouched file that still carries boundary.unknown', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': 'const previousValue: unknown = true;\n',
            'apps/example/other.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');
        appendSource(fixture, 'apps/example/other.ts', 'export const added = true;\n');

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when a touched file still carries a forward capture', () => {
        const fixture = createGitFixture({
            'apps/example/runtime.ts': forwardCaptureSource()
        });
        commitAll(fixture, 'base');
        appendSource(fixture, 'apps/example/runtime.ts', '\nexport const added = true;\n');

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('construction.forward-capture');
    });

    it('fails when a changed file introduces a forward capture', () => {
        const fixture = createGitFixture({
            'apps/example/runtime.ts': constructedDependencySource()
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/runtime.ts', forwardCaptureSource());

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('construction.forward-capture');
    });

    it('passes when a changed file removes a forward capture', () => {
        const fixture = createGitFixture({
            'apps/example/runtime.ts': forwardCaptureSource()
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/runtime.ts', constructedDependencySource());

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('does not enforce opt-in construction detail findings', () => {
        const fixture = createGitFixture({
            'apps/example/construction-details.ts': 'export const value = createValue();\n'
        });
        commitAll(fixture, 'base');
        writeFixture(
            fixture,
            'apps/example/construction-details.ts',
            [
                'let value!: Value;',
                'value = createValue();',
                '',
                'export function forward(input: Input): Output {',
                '  return target(input);',
                '}'
            ].join('\n')
        );

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when a change introduces a cognitive-load finding', () => {
        const fixture = createGitFixture({
            'apps/example/decision-dense.ts': 'export const placeholderValue = 0;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/decision-dense.ts', decisionDenseSource(120));

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('file.cognitive-load');
    });

    it('tolerates same-tier cognitive growth inside the band', () => {
        const fixture = createGitFixture({
            'apps/example/decision-dense.ts': decisionDenseSource(60)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/decision-dense.ts', decisionDenseSource(70));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when same-tier cognitive growth exceeds the tolerance band', () => {
        const fixture = createGitFixture({
            'apps/example/decision-dense.ts': decisionDenseSource(60)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/decision-dense.ts', decisionDenseSource(90));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('file.cognitive-load');
    });

    it('fails when tolerated cognitive growth crosses a tier', () => {
        const fixture = createGitFixture({
            'apps/example/decision-dense.ts': decisionDenseSource(100)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/decision-dense.ts', decisionDenseSource(115));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('file.cognitive-load');
    });

    it('fails a new responsibility finding and tolerates in-band export growth', () => {
        const crossing = createGitFixture({
            'apps/example/wide-surface.ts': valueExportSource(11)
        });
        commitAll(crossing, 'base');
        writeFixture(crossing, 'apps/example/wide-surface.ts', valueExportSource(12));

        const crossingResult = runChangedChecker(crossing);

        expect(crossingResult.status, crossingResult.stdout).toBe(1);
        expect(crossingResult.stdout).toContain('file.responsibility-count');

        const growing = createGitFixture({
            'apps/example/wide-surface.ts': valueExportSource(12)
        });
        commitAll(growing, 'base');
        writeFixture(growing, 'apps/example/wide-surface.ts', valueExportSource(13));

        const growingResult = runChangedChecker(growing);

        expect(growingResult.status, growingResult.stdout).toBe(0);
    });

    it('discounts behavior-free data literals before the navigation backstop', () => {
        const fixture = createGitFixture({
            'apps/example/navigation-table.ts': 'export const placeholderValue = 0;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/navigation-table.ts', dataLiteralSource(1400));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when a changed file introduces a finding', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', wideInputSource(0));

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('has 4 parameters');
    });

    it('fails when a change introduces a function above the length limit', () => {
        const fixture = createGitFixture({ 'apps/example/feature.ts': functionSource('compute', 60) });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', functionSource('compute', 61));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('apps/example/feature.ts [function.length]');
        expect(result.stdout).toContain('Function compute has 61 lines');
    });

    it('keeps an existing long function warning-only until it grows', () => {
        const fixture = createGitFixture({ 'apps/example/feature.ts': functionSource('compute', 80) });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', `${functionSource('compute', 75)}const added = true;\n`);

        const shortened = runChangedChecker(fixture);

        expect(shortened.status, shortened.stdout).toBe(0);

        writeFixture(fixture, 'apps/example/feature.ts', functionSource('compute', 81));

        const grown = runChangedChecker(fixture);

        expect(grown.status, grown.stdout).toBe(1);
        expect(grown.stdout).toContain('Function compute has 81 lines');
    });

    it('does not let one shortened function pay for another that grows', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': functionSource('first', 100) + functionSource('second', 70)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', functionSource('first', 65) + functionSource('second', 75));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('FAIL: 1 new or worsened repository style finding');
        expect(result.stdout).toContain('Function second has 75 lines');
    });

    it('keeps a long function in a renamed file and does not block a long test helper', () => {
        const fixture = createGitFixture({ 'apps/example/renamed-feature-source.ts': functionSource('renamedFeature', 80) });
        commitAll(fixture, 'base');
        runGit(fixture, ['mv', 'apps/example/renamed-feature-source.ts', 'apps/example/renamed-feature.ts']);
        writeFixture(fixture, 'packages/tests/example/support.ts', functionSource('createFixture', 80));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
    });

    it('fails when a change introduces high-confidence registration indirection', () => {
        const fixture = createGitFixture({
            'apps/example/group-registration.ts': concreteNavigationRegistrationSource()
        });
        commitAll(fixture, 'base');
        writeFixture(
            fixture,
            'apps/example/group-registration.ts',
            indirectNavigationRegistrationSource()
        );

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('navigation.registration-indirection');
        expect(result.stdout).toContain('new or worsened repository style finding');
    });

    it('does not gate a pre-existing high-confidence navigation finding', () => {
        const fixture = createGitFixture({
            'apps/example/group-registration.ts': indirectNavigationRegistrationSource()
        });
        commitAll(fixture, 'base');
        appendSource(
            fixture,
            'apps/example/group-registration.ts',
            '\nconst unrelatedValue = true;\n'
        );

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('does not gate a pre-existing navigation finding that only another file leads to', () => {
        const fixture = createGitFixture({
            'apps/example/group-registration.ts': 'import { handleGroupUpdate } from \'./group-operations.ts\';\n' +
                concreteNavigationRegistrationSource().replace('function handleGroupUpdate(): void {}\n', ''),
            'apps/example/group-operations.ts': [
                'const operations: Record<string, () => void> = {};',
                'export function handleGroupUpdate(): void {',
                '    operations[\'join\']();',
                '}',
                ''
            ].join('\n')
        });
        commitAll(fixture, 'base');
        appendSource(fixture, 'apps/example/group-operations.ts', '\nconst unrelatedValue = true;\n');

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when a change erases a fixed operation inventory behind mountRest', () => {
        const fixture = createGitFixture({
            'apps/example/rest-routes.ts': concreteRestMountSource()
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/rest-routes.ts', erasedRestMountSource());

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('navigation.unnamed-deferred-edge');
        expect(result.stdout).toContain('fixed operation inventory');
    });

    it('keeps unknown navigation classifications observational in changed code', () => {
        const fixture = createGitFixture({
            'apps/example/rest-routes.ts': 'export const before = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/rest-routes.ts', unresolvedRestMountSource());

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('keeps interface pivots observational in changed code', () => {
        const fixture = createGitFixture({
            'apps/example/group-registration.ts': concreteNavigationRegistrationSource()
        });
        commitAll(fixture, 'base');
        writeFixture(
            fixture,
            'apps/example/group-registration.ts',
            interfacePivotRegistrationSource()
        );

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('limits navigation enforcement to product code under apps and packages', () => {
        const fixture = createGitFixture({
            'scripts/rest-routes.ts': concreteRestMountSource()
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'scripts/rest-routes.ts', erasedRestMountSource());

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('tolerates in-band growth of a file over the navigation backstop', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-large.ts': linesSource(1300)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/legacy-large.ts', linesSource(1400));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });

    it('fails when backstop growth exceeds the tolerance band', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-large.ts': linesSource(1300)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/legacy-large.ts', linesSource(1450));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('file.length');
    });

    it('fails when a file crosses the navigation backstop within the growth band', () => {
        const fixture = createGitFixture({
            'apps/example/growing-file.ts': linesSource(1150)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/growing-file.ts', linesSource(1210));

        const result = runChangedChecker(fixture);

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('file.length');
    });

    it('fails when an existing finding becomes measurably worse', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': wideInputSource(0)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', wideInputSource(20));

        const result = runChangedChecker(fixture);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('new or worsened repository style finding');
    });

    it('fails when a grouped layout finding affects another file', () => {
        const fixture = createGitFixture({
            'apps/example/BadOne.ts': ''
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/BadTwo.ts', '');
        commitAll(fixture, 'add another invalid filename');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('layout.filename-style');
        expect(result.stdout).toContain('2 TypeScript filenames are not kebab-case');
    });

    it('fails when an over-dense directory gains another production file', () => {
        const files = Object.fromEntries(
            Array.from({ length: 21 }, (_, index) => [`apps/example/feature-${index}.ts`, ''])
        );
        const fixture = createGitFixture(files);
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature-21.ts', '');
        commitAll(fixture, 'increase directory density');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('layout.directory-density');
        expect(result.stdout).toContain('directory has 22 direct production TypeScript files');
    });

    it('compares feature-prefix cluster growth by prefix identity', () => {
        const files = Object.fromEntries([
            ...Array.from({ length: 5 }, (_, index) => [`apps/example/alpha-${index}.ts`, '']),
            ...Array.from({ length: 4 }, (_, index) => [`apps/example/beta-${index}.ts`, '']),
            ...Array.from({ length: 12 }, (_, index) => [`apps/example/filler${index}-entry.ts`, ''])
        ]);
        const fixture = createGitFixture(files);
        commitAll(fixture, 'base');
        runGit(fixture, ['mv', 'apps/example/alpha-4.ts', 'apps/example/beta-4.ts']);
        commitAll(fixture, 'move one file between feature prefixes');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain('layout.feature-prefix-cluster');
        expect(result.stdout).toContain('prefix \'beta\' appears in 5 direct files');
    });

    it('passes when a finding is removed', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': wideInputSource(0)
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', 'const value = true;\n');

        expect(runChangedChecker(fixture).status).toBe(0);
    });

    it('preserves content finding identity across a rename but checks the new filename', () => {
        const fixture = createGitFixture({
            'apps/example/legacy-file.ts': wideInputSource(0)
        });
        commitAll(fixture, 'base');
        runGit(fixture, ['mv', 'apps/example/legacy-file.ts', 'apps/example/renamed-file.ts']);

        expect(runChangedChecker(fixture).status).toBe(0);

        runGit(fixture, ['mv', 'apps/example/renamed-file.ts', 'apps/example/BadName.ts']);
        const invalidRename = runChangedChecker(fixture);

        expect(invalidRename.status).toBe(1);
        expect(invalidRename.stdout).toContain('layout.filename-style');
    });

    it('checks untracked production files and ignores deleted findings', () => {
        const fixture = createGitFixture({
            'apps/example/deleted.ts': wideInputSource(0)
        });
        commitAll(fixture, 'base');
        runGit(fixture, ['rm', 'apps/example/deleted.ts']);

        expect(runChangedChecker(fixture).status).toBe(0);

        writeFixture(fixture, 'apps/example/untracked.ts', wideInputSource(0));
        expect(runChangedChecker(fixture).status).toBe(1);
    });

    it('rejects an invalid base revision', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');

        const result = spawnChecker(fixture, 'missing-base');

        expect(result.status).toBe(2);
        expect(`${result.stdout}${result.stderr}`).toContain('Could not resolve base reference');
    });

    it('runs against an explicit clean HEAD target', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', wideInputSource(0));
        commitAll(fixture, 'introduce finding');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('has 4 parameters');
    });

    it('reads explicit HEAD content instead of dirty working-tree content', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'apps/example/feature.ts', wideInputSource(0));
        commitAll(fixture, 'introduce finding');
        writeFixture(fixture, 'apps/example/feature.ts', 'export const dirtyValue = true;\n');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status).toBe(1);
        expect(result.stdout).toContain('has 4 parameters');
    });

    it('ignores non-code files when scanning an explicit commit', () => {
        const fixture = createGitFixture({
            'apps/example/feature.ts': 'export const value = true;\n'
        });
        commitAll(fixture, 'base');
        writeFixture(fixture, 'plans/large-plan.md', `${'unknown guidance\n'.repeat(500)}`);
        commitAll(fixture, 'add documentation');

        const result = spawnChecker(fixture, 'HEAD^', 'HEAD');

        expect(result.status).toBe(0);
        expect(result.stdout).toContain('PASS: no new repository style findings');
    });
});

function createGitFixture(files: Readonly<Record<string, string>>): string {
    const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'repo-style-changed-fixture-'));
    fixtureRoots.push(fixtureRoot);
    runGit(fixtureRoot, ['init', '--initial-branch=main']);
    runGit(fixtureRoot, ['config', 'user.name', 'Repo Style Test']);
    runGit(fixtureRoot, ['config', 'user.email', 'repo-style@example.invalid']);

    for (const [relativePath, source] of Object.entries(files)) {
        writeFixture(fixtureRoot, relativePath, source);
    }
    return fixtureRoot;
}

function writeFixture(fixtureRoot: string, relativePath: string, source: string): void {
    const filePath = path.join(fixtureRoot, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, source);
}

function appendSource(fixtureRoot: string, relativePath: string, source: string): void {
    const filePath = path.join(fixtureRoot, relativePath);
    writeFileSync(filePath, `${readFileSync(filePath, 'utf8')}${source}`);
}

function commitAll(fixtureRoot: string, message: string): void {
    runGit(fixtureRoot, ['add', '.']);
    runGit(fixtureRoot, ['commit', '-m', message]);
}

function runChangedChecker(fixtureRoot: string) {
    return spawnChecker(fixtureRoot, 'HEAD');
}

function spawnChecker(fixtureRoot: string, ...args: string[]) {
    return spawnSync(process.execPath, [checkerPath, ...args], {
        cwd: fixtureRoot,
        encoding: 'utf8'
    });
}

function runGit(fixtureRoot: string, args: readonly string[]): void {
    const result = spawnSync('git', args, { cwd: fixtureRoot, encoding: 'utf8' });
    expect(result.status, result.stderr).toBe(0);
}

function decisionDenseSource(decisionCount: number): string {
    const branches = Array.from(
        { length: decisionCount },
        (_, index) => `if (input > ${index}) { total += ${index}; }`
    );
    return [
        'export function computeDecisionDenseTotal(input: number): number {',
        '  let total = 0;',
        // One line, so that the function length rule has nothing to report.
        branches.join(' '),
        '  return total;',
        '}'
    ].join('\n');
}

function wideInputSource(extraParameters: number): string {
    const parameters = Array.from({ length: 4 + extraParameters }, (_, index) => `p${index}: string`);
    return `function value(${parameters.join(', ')}): string {\n  return '';\n}\n`;
}

function functionSource(name: string, lineCount: number): string {
    const body = Array.from({ length: lineCount - 2 }, (_, index) => `    void ${index};`);
    return [`export function ${name}(): void {`, ...body, '}', ''].join('\n');
}

function valueExportSource(valueCount: number): string {
    return Array.from(
        { length: valueCount },
        (_, index) => `export const surfaceValue${index} = ${index};`
    ).join('\n');
}

function dataLiteralSource(rowCount: number): string {
    return [
        'export const navigationTable = [',
        ...Array.from({ length: rowCount }, (_, index) => `  'navigation-row-${index}',`),
        '];'
    ].join('\n');
}

function linesSource(lineCount: number): string {
    return Array.from({ length: lineCount }, (_, index) => `const value${index} = true;`).join('\n');
}

function forwardCaptureSource(): string {
    return [
        'export function createRuntime() {',
        '  let service!: Service;',
        '  const consumer = createConsumer(() => service);',
        '  service = createService();',
        '  return consumer;',
        '}'
    ].join('\n');
}

function concreteNavigationRegistrationSource(): string {
    return [
        'type Handler = () => void;',
        'interface AppInboxHandlerRegistry {',
        '  registerHandler(input: { readonly type: string; readonly writeQueuedCommand: Handler }): void;',
        '}',
        'declare const registry: AppInboxHandlerRegistry;',
        'function handleGroupUpdate(): void {}',
        'registry.registerHandler({ type: \'GROUP_UPDATE\', writeQueuedCommand: handleGroupUpdate });'
    ].join('\n');
}

function indirectNavigationRegistrationSource(): string {
    return [
        'type Handler = () => void;',
        'interface AppInboxHandlerRegistry {',
        '  registerHandler(input: { readonly type: string; readonly writeQueuedCommand: Handler }): void;',
        '}',
        'declare const registry: AppInboxHandlerRegistry;',
        'function handleGroupUpdate(): void {}',
        'for (const type of [\'GROUP_UPDATE\']) {',
        '  registry.registerHandler({ type, writeQueuedCommand: handleGroupUpdate });',
        '}'
    ].join('\n');
}

function interfacePivotRegistrationSource(): string {
    return [
        'interface MutationInput { readonly value: string; }',
        'interface MutationResult { readonly value: string; }',
        'type Handler = (input: MutationInput) => Promise<MutationResult>;',
        'interface AppInboxHandlerRegistry {',
        '  registerHandler(input: { readonly type: string; readonly writeQueuedCommand: Handler }): void;',
        '}',
        'interface GroupMutationService {',
        '  compute(input: MutationInput): Promise<MutationResult>;',
        '}',
        'async function computeFirst(input: MutationInput): Promise<MutationResult> { return input; }',
        'async function computeSecond(input: MutationInput): Promise<MutationResult> { return input; }',
        'const firstService: GroupMutationService = { compute: computeFirst };',
        'const secondService: GroupMutationService = { compute: computeSecond };',
        'declare const registry: AppInboxHandlerRegistry;',
        'declare const service: GroupMutationService;',
        'async function handleGroupUpdate(input: MutationInput): Promise<MutationResult> {',
        '  return service.compute(input);',
        '}',
        'registry.registerHandler({ type: \'GROUP_UPDATE\', writeQueuedCommand: handleGroupUpdate });'
    ].join('\n');
}

function concreteRestMountSource(): string {
    return [
        'interface App {}',
        'declare const app: App;',
        'function registerGroupRoutes(_app: App): void {}',
        'function registerClientRoutes(_app: App): void {}',
        'function mountRest(target: App): void {',
        '  registerGroupRoutes(target);',
        '  registerClientRoutes(target);',
        '}',
        'mountRest(app);'
    ].join('\n');
}

function erasedRestMountSource(): string {
    return [
        'interface App {}',
        'type RouteInstaller = (app: App) => void;',
        'declare const app: App;',
        'function registerGroupRoutes(_app: App): void {}',
        'function registerClientRoutes(_app: App): void {}',
        'function mountRest(target: App, installers: readonly RouteInstaller[]): void {',
        '  for (const install of installers) install(target);',
        '}',
        'mountRest(app, [',
        '  (target) => registerGroupRoutes(target),',
        '  (target) => registerClientRoutes(target)',
        ']);'
    ].join('\n');
}

function unresolvedRestMountSource(): string {
    return [
        'interface App {}',
        'type RouteInstaller = (app: App) => void;',
        'declare const app: App;',
        'declare const installers: readonly RouteInstaller[];',
        'function mountRest(): void {',
        '  for (const install of installers) install(app);',
        '}',
        'mountRest();'
    ].join('\n');
}

function constructedDependencySource(): string {
    return [
        'export function createRuntime() {',
        '  const service = createService();',
        '  return createConsumer(() => service);',
        '}'
    ].join('\n');
}
