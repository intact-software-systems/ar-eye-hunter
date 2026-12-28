import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { commitAll, createFormatFixture, repoRoot, runGit, writeFixtureFiles } from '../changed-format/changed-format-fixture.ts';

const commandEntry = path.join(repoRoot, 'scripts/decision-records/check-decision-records.ts');
const temporaryRoots: string[] = [];

const rangeFile = 'docs/decisions/made-up/d1-onwards.md';
const indexFile = 'docs/decisions/made-up.md';
const baseRangeText = '# Sample decisions\n\n### D1\n\n- Status: In force\n\n### D2\n\n- Status: In force\n';
const baseIndexText = '# Sample\n\n- [D1](made-up/d1-onwards.md#d1): First. Status: In force.\n- [D2](made-up/d1-onwards.md#d2): Second. Status: In force.\n';

afterEach(() => {
    for (const root of temporaryRoots.splice(0)) {
        rmSync(root, { recursive: true, force: true });
    }
});

describe('npm run check:decision-records', () => {
    it('passes a new entry in a file of its own', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });

        expect(runCheck(root)).toMatchObject({ status: 0, stdout: 'Decision record: 1 new entries, every id once.\n' });
    });

    it('fails a new entry in a shared file and its index line, and names the file it belongs in', () => {
        const root = createTopic();
        commitFiles(root, toOldLayoutEntry('D3', 'Third.'));

        const checked = runCheck(root);

        expect(checked.status).toBe(1);
        expect(checked.stderr).toContain(`D3 is in ${rangeFile}; a new entry has a file of its own, docs/decisions/made-up/d3.md`);
        expect(checked.stderr).toContain(`${indexFile} lists D3`);
        expect(checked.stderr.trimEnd().split('\n').at(-1)).toBe('  npm run check:decision-records -- --move');
    });

    it('fails an own file that is not named for its entry', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/third.md': toOwnFile('D3', 'Third.') });

        expect(runCheck(root).stderr).toContain('D3 is in docs/decisions/made-up/third.md');
    });

    it('fails an own file without a title', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': '### D3\n\n- Status: In force\n' });

        expect(runCheck(root).stderr).toContain('docs/decisions/made-up/d3.md has no title');
    });

    it('fails a changed line of the closed index', () => {
        const root = createTopic();
        commitFiles(root, { [indexFile]: baseIndexText.replace('First. Status: In force.', 'First. Status: Superseded by D2.') });

        expect(runCheck(root).stderr).toContain(`${indexFile} changes the line of D1`);
    });

    it.each([
        ['a heading after the entry', '### D3\n\n- Status: In force\n\n# Later\n'],
        ['no entry heading', '# D3: third\n\n- Status: In force\n']
    ])('fails an own file with %s', (_name, text) => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': text });

        expect(runCheck(root).status).toBe(1);
        expect(runCheck(root).stderr).toContain('docs/decisions/made-up/d3.md has no');
    });

    it('lets a new area link the decisions of another one', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up-rooms.md': '# Rooms\n\n- [D1](made-up/d1-onwards.md#d1) the first\n\n### RM1\n\n- Status: In force\n' });

        expect(runCheck(root)).toMatchObject({ status: 0, stderr: '' });
    });

    it('lets a new area start with several entries in one file', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up-rooms.md': '# Rooms\n\n### RM1\n\n- Status: In force\n\n### RM2\n\n- Status: In force\n' });

        expect(runCheck(root).status).toBe(0);
    });

    it('fails when an entry is gone', () => {
        const root = createTopic();
        commitFiles(root, { [rangeFile]: baseRangeText.replace('\n### D2\n\n- Status: In force\n', '') });

        const checked = runCheck(root);

        expect(checked.status).toBe(1);
        expect(checked.stderr).toContain(`no line "### D2" is left; it was in ${rangeFile}`);
        expect(checked.stderr).not.toContain('--move');
    });

    it('fails when a file with an entry is gone', () => {
        const root = createTopic({ 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });
        rmSync(path.join(root, 'docs/decisions/made-up/d3.md'));
        commitAll(root, 'change');

        expect(runCheck(root).stderr).toContain('no line "### D3" is left; it was in docs/decisions/made-up/d3.md');
    });

    it.each([
        ['before another entry', baseRangeText.replace('### D1\n\n- Status: In force\n', '### D1\n'), 'D1'],
        ['at the end of the file', baseRangeText.replace('### D2\n\n- Status: In force\n', '### D2\n'), 'D2']
    ])('fails when an entry %s has lost its text', (_where, text, id) => {
        const root = createTopic();
        commitFiles(root, { [rangeFile]: text });

        const checked = runCheck(root);

        expect(checked.status).toBe(1);
        expect(checked.stderr).toContain(`${id} in ${rangeFile} has no text directly below its heading any more`);
    });

    it('reports an own file whose heading broke once', () => {
        const root = createTopic({ 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.').replace('### D3', '### D3: third') });

        const { stderr } = runCheck(root);

        expect(stderr).toContain('docs/decisions/made-up/d3.md has no line "### D3"');
        expect(stderr).toContain('FAIL: decision record: 1 issues');
    });

    it('passes an entry that moved to another file', () => {
        const root = createTopic();
        commitFiles(root, {
            [rangeFile]: baseRangeText.replace('\n### D2\n\n- Status: In force\n', ''),
            'docs/decisions/made-up/d2.md': toOwnFile('D2', 'Second.')
        });

        expect(runCheck(root)).toMatchObject({ status: 0, stderr: '' });
    });

    it('does not miss an entry that only main has', () => {
        const root = createTopic();
        commitFiles(root, { 'src.txt': 'topic\n' });
        runGit(root, ['switch', '--quiet', 'main']);
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });
        runGit(root, ['switch', '--quiet', 'topic']);

        expect(runCheck(root)).toMatchObject({ status: 0, stderr: '' });
    });

    it('fails when a merge of main lost an entry that main had added', () => {
        const root = createTopic();
        commitFiles(root, { 'src.txt': 'topic\n' });
        runGit(root, ['switch', '--quiet', 'main']);
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });
        runGit(root, ['switch', '--quiet', 'topic']);
        runGit(root, ['merge', '--quiet', '--strategy', 'ours', '--message', 'merge', 'main']);

        expect(runCheck(root).stderr).toContain('no line "### D3" is left; it was in docs/decisions/made-up/d3.md');
    });

    it('fails an id that names two entries only once the branch is joined with main', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.') });
        runGit(root, ['switch', '--quiet', 'main']);
        commitFiles(root, toOldLayoutEntry('D3', 'Another third.'));
        runGit(root, ['switch', '--quiet', 'topic']);

        const checked = runCheck(root);

        expect(checked.status).toBe(1);
        expect(checked.stderr).toContain(`D3 names two entries once this branch is joined with the base: ${rangeFile}, docs/decisions/made-up/d3.md`);
    });

    it('still finds the duplicate while the branch conflicts with main elsewhere', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Third.'), 'src.txt': 'topic\n' });
        runGit(root, ['switch', '--quiet', 'main']);
        commitFiles(root, { ...toOldLayoutEntry('D3', 'Another third.'), 'src.txt': 'main\n' });
        runGit(root, ['switch', '--quiet', 'topic']);

        expect(runCheck(root).stderr).toContain('D3 names two entries');
    });

    it('fails an entry of main that the branch copies into a second file', () => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d1.md': toOwnFile('D1', 'First.') });

        const checked = runCheck(root);

        expect(checked.stderr).toContain('D1 names two entries');
        expect(checked.stderr).toContain('delete the copy');
        expect(checked.stderr).not.toContain('--move');
    });

    it('does not take a list in an entry for the index', () => {
        const root = createTopic();
        commitFiles(root, {
            'docs/decisions/made-up/d3.md': `${toOwnFile('D3', 'Third.')}- Beside it:\n\n- [D4](d4.md#d4) the other one\n`,
            'docs/decisions/made-up/d4.md': toOwnFile('D4', 'Fourth.')
        });

        expect(runCheck(root)).toMatchObject({ status: 0, stderr: '' });
    });

    it.each(['### D3\r', '### D3 ', '### D3: Third', '## D3', '#### D3'])('fails the heading %j, which no search for the id finds', (heading) => {
        const root = createTopic();
        commitFiles(root, { 'docs/decisions/made-up/d3.md': `# Third.\n\n${heading}\n\n- Status: In force\n` });

        expect(runCheck(root).stderr).toContain('docs/decisions/made-up/d3.md: the heading of D3 is "### D3" and nothing else');
    });

    it.each([['color.ui', 'always'], ['grep.lineNumber', 'true'], ['grep.column', 'true']])(
        'finds a misplaced entry whatever the Git configuration says: %s=%s',
        (key, value) => {
            const root = createTopic();
            commitFiles(root, toOldLayoutEntry('D3', 'Third.'));
            runGit(root, ['config', key, value]);

            expect(runCheck(root).stderr).toContain(`D3 is in ${rangeFile};`);
        }
    );
});

describe('npm run check:decision-records -- --move', () => {
    it('moves the entry with its title and links, leaves the shared files as main has them, and then passes', () => {
        const root = createTopic({ 'docs/made-up-limits.md': '# Limits\n\nSee [D1](decisions/made-up/d1-onwards.md#d1).\n' });
        commitFiles(root, {
            [rangeFile]: baseRangeText.replace('### D2', '### D3\n\n- Amends [D1](#d1), see [the README](../README.md)\n\n### D2'),
            [indexFile]: `${baseIndexText}- [D3](made-up/d1-onwards.md#d3): Third, or not? "Yes". Status: In force.\n`,
            'docs/made-up-limits.md': '# Limits\n\nSee [D1](decisions/made-up/d1-onwards.md#d1) and [D3](decisions/made-up/d1-onwards.md#d3).\n'
        });

        expect(runCheck(root, ['--move']).status).toBe(0);

        expect(readFixture(root, 'docs/decisions/made-up/d3.md'))
            .toBe('# Third, or not? "Yes".\n\n### D3\n\n- Amends [D1](d1-onwards.md#d1), see [the README](../README.md)\n');
        expect(readFixture(root, 'docs/made-up-limits.md'))
            .toBe('# Limits\n\nSee [D1](decisions/made-up/d1-onwards.md#d1) and [D3](decisions/made-up/d3.md#d3).\n');
        expect(runGit(root, ['diff', '--name-only', 'main', '--', rangeFile, indexFile])).toBe('');
        commitAll(root, 'moved');
        expect(runCheck(root).status).toBe(0);
    });

    it('moves an entry out of a file that is also the index, and links it from the folder below', () => {
        const toolingText =
            '# Notes\n\n| Id | Decision | Status |\n| --- | --- | --- |\n| [TOOL1](#tool1) | One | In force |\n\n### TOOL1\n\n- Status: In force\n';
        const root = createTopic({ 'docs/decisions/made-up-notes.md': toolingText });
        commitFiles(root, {
            'docs/decisions/made-up-notes.md': toolingText.replace('\n\n### TOOL1', '\n| [TOOL2](#tool2) | Two | In force |\n\n### TOOL1')
                .concat('\n### TOOL2\n\n- Amends [TOOL1](#tool1), in [`src`](../../src/a.ts)\n')
        });

        expect(runCheck(root, ['--move']).status).toBe(0);

        expect(readFixture(root, 'docs/decisions/made-up-notes.md')).toBe(toolingText);
        expect(readFixture(root, 'docs/decisions/made-up-notes/tool2.md'))
            .toBe('# Two\n\n### TOOL2\n\n- Amends [TOOL1](../made-up-notes.md#tool1), in [`src`](../../../src/a.ts)\n');
    });

    it('gives an own file its title from the index line, and restores the lines of older entries', () => {
        const root = createTopic();
        const changedLine = '- [D1](made-up/d1-onwards.md#d1): First. Status: Superseded by D3.';
        commitFiles(root, {
            [indexFile]: `${baseIndexText.replace(/^- \[D1\].*$/mu, changedLine)}- [D3](made-up/d3.md#d3): Third. Status: In force.\n`,
            'docs/decisions/made-up/d3.md': '### D3\n\n- Status: In force\n'
        });

        const moved = runCheck(root, ['--move']);

        expect(moved.status).toBe(0);
        expect(moved.stdout).toContain(changedLine);
        expect(readFixture(root, 'docs/decisions/made-up/d3.md')).toBe('# Third.\n\n### D3\n\n- Status: In force\n');
        expect(runGit(root, ['diff', '--name-only', 'main', '--', indexFile])).toBe('');
    });

    it('writes nothing when an entry has no index line to take its title from', () => {
        const root = createTopic();
        commitFiles(root, { [rangeFile]: `${baseRangeText}\n### D3\n\n- Status: In force\n` });

        const moved = runCheck(root, ['--move']);

        expect(moved.status).toBe(1);
        expect(moved.stderr).toContain('no index line to take the title from: D3');
        expect(existsSync(path.join(root, 'docs/decisions/made-up/d3.md'))).toBe(false);
        expect(runGit(root, ['status', '--porcelain'])).toBe('');
    });

    it.each([
        ['in its own file and in the shared one', { ...toOldLayoutEntry('D3', 'Third.'), 'docs/decisions/made-up/d3.md': toOwnFile('D3', 'Other.') }],
        ['twice in the shared file', {
            ...toOldLayoutEntry('D3', 'Third.'),
            [rangeFile]: `${baseRangeText}\n### D3\n\n- One\n\n### D3\n\n- Two\n`
        }]
    ])('writes nothing while an id is there %s', (_name, files) => {
        const root = createTopic();
        commitFiles(root, files);

        const moved = runCheck(root, ['--move']);

        expect(moved.status).toBe(1);
        expect(moved.stderr).toContain('D3 is there more than once');
        expect(runGit(root, ['status', '--porcelain'])).toBe('');
    });

    it.each([
        ['- [D3](made-up/d1-onwards.md#d3): The bound — first the retention. Status: In force; amended by D4 — in part.', 'The bound — first the retention.'],
        ['- [D3](made-up/d1-onwards.md#d3) The bound — first the retention — In force', 'The bound — first the retention']
    ])('keeps a dash in the title of %s', (indexLine, title) => {
        const root = createTopic();
        commitFiles(root, { ...toOldLayoutEntry('D3', 'Third.'), [indexFile]: `${baseIndexText}${indexLine}\n` });

        runCheck(root, ['--move']);

        expect(readFixture(root, 'docs/decisions/made-up/d3.md')).toMatch(`# ${title}\n`);
    });

    it('leaves code and absolute links of the entry as they are', () => {
        const root = createTopic();
        commitFiles(root, {
            ...toOldLayoutEntry('D3', 'Third.'),
            [rangeFile]: `${baseRangeText}\n### D3\n\n- \`m[0]()\`, [x](/docs/made-up.md)\n`
        });

        runCheck(root, ['--move']);

        expect(readFixture(root, 'docs/decisions/made-up/d3.md')).toBe('# Third.\n\n### D3\n\n- `m[0]()`, [x](/docs/made-up.md)\n');
    });

    it.each([
        [
            'its own file is there with another text',
            { ...toOldLayoutEntry('D3', 'Third.'), 'docs/decisions/made-up/d3.md': '# Notes\n\nText.\n' },
            'docs/decisions/made-up/d3.md is there already'
        ],
        [
            'a section heading leaves its end unclear',
            { ...toOldLayoutEntry('D3', 'Third.'), [rangeFile]: `${baseRangeText}\n### D3\n\n- One\n\n## Why\n\nText.\n` },
            'D3 is followed by the section "## Why"'
        ],
        [
            'an index line has no entry',
            { [indexFile]: `${baseIndexText}- [D3](made-up/d3.md#d3): Third. Status: In force.\n` },
            `${indexFile} lists D3, which has no entry`
        ]
    ])('writes nothing when %s', (_name, files, message) => {
        const root = createTopic();
        commitFiles(root, files);

        const moved = runCheck(root, ['--move']);

        expect(moved.status).toBe(1);
        expect(moved.stderr).toContain(message);
        expect(runGit(root, ['status', '--porcelain'])).toBe('');
    });

    it('prints each index line it takes out, resolves the links in a title, and says what comes next', () => {
        const root = createTopic();
        const indexLine = '- [D3](made-up/d1-onwards.md#d3): Third, after [D1](made-up/d1-onwards.md#d1). Status: In force; one clause dropped.';
        commitFiles(root, { ...toOldLayoutEntry('D3', 'Third.'), [indexFile]: `${baseIndexText}${indexLine}\n` });

        const moved = runCheck(root, ['--move']);

        expect(moved.stdout).toContain(indexLine);
        expect(moved.stdout).toContain('format and commit');
        expect(readFixture(root, 'docs/decisions/made-up/d3.md')).toMatch('# Third, after [D1](d1-onwards.md#d1).\n');
    });

    it('says so when there is nothing to move', () => {
        const root = createTopic();

        expect(runCheck(root, ['--move'])).toMatchObject({ status: 0, stdout: 'Decision record: nothing to move.\n' });
    });

    it('refuses to move while any document whose links it would rewrite has uncommitted edits', () => {
        const root = createTopic({ 'docs/made-up-limits.md': '# Limits\n' });
        commitFiles(root, toOldLayoutEntry('D3', 'Third.'));
        writeFixtureFiles(root, { 'docs/made-up-limits.md': '# Limits, half written\n' });

        expect(runCheck(root, ['--move'])).toMatchObject({ status: 1, stderr: expect.stringContaining('docs/made-up-limits.md') });
        expect(runGit(root, ['status', '--porcelain']).trim()).toBe('M docs/made-up-limits.md');
    });

    it('refuses to move while the record has uncommitted edits', () => {
        const root = createTopic();
        commitFiles(root, toOldLayoutEntry('D3', 'Third.'));
        writeFixtureFiles(root, { [indexFile]: baseIndexText });

        expect(runCheck(root, ['--move']).stderr).toContain('commit these files first');
        expect(existsSync(path.join(root, 'docs/decisions/made-up/d3.md'))).toBe(false);
    });
});

function createTopic(files: Readonly<Record<string, string>> = {}): string {
    const root = createFormatFixture({ [rangeFile]: baseRangeText, [indexFile]: baseIndexText, 'src.txt': 'base\n', ...files });
    temporaryRoots.push(root);
    runGit(root, ['switch', '--quiet', '-c', 'topic']);
    return root;
}

function commitFiles(root: string, files: Readonly<Record<string, string>>): void {
    writeFixtureFiles(root, files);
    commitAll(root, 'change');
}

function toOwnFile(id: string, title: string): string {
    return `# ${title}\n\n### ${id}\n\n- Status: In force\n`;
}

function toOldLayoutEntry(id: string, title: string): Readonly<Record<string, string>> {
    return {
        [rangeFile]: `${baseRangeText}\n### ${id}\n\n- Status: In force\n`,
        [indexFile]: `${baseIndexText}- [${id}](made-up/d1-onwards.md#${id.toLowerCase()}): ${title} Status: In force.\n`
    };
}

function readFixture(root: string, file: string): string {
    return readFileSync(path.join(root, file), 'utf8');
}

function runCheck(root: string, args: readonly string[] = []) {
    return spawnSync(process.execPath, [commandEntry, '--base', 'main', ...args], { cwd: root, encoding: 'utf8' });
}
