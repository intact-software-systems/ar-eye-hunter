import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, type TestContext } from 'vitest';

import { commitAll, createFormatFixture, repoRoot, runGit, writeFixtureFiles } from '../changed-format/changed-format-fixture.ts';

const commandEntry = path.join(repoRoot, 'scripts/check-migrations.ts');
const toFile = (name: string) => `apps/api-v1/prisma/migrations/${name}/migration.sql`;
const historyFile = toFile('20260101000000_first');
const newFile = toFile('20270101000000_more');

/** A branch whose `main` has one migration that would fail today, and the merge of pull request 12. */
function createBranch(context: TestContext): string {
    const root = createFormatFixture({ [historyFile]: 'CREATE TABLE rooms (title varchar(36)); DROP TABLE halls;\n' });
    context.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    writeFixtureFiles(root, { 'reader.txt': 'gone\n' });
    commitAll(root, 'Nothing reads the halls (#12)');
    runGit(root, ['switch', '--quiet', '--create', 'branch']);
    return root;
}

function runCheck(root: string) {
    return spawnSync(process.execPath, [commandEntry, '--base', 'main'], { cwd: root, encoding: 'utf8' });
}

describe('npm run check:migrations', () => {
    it('leaves the migrations on main alone', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { 'apps/api-v1/prisma/migrations/notes.txt': 'DROP TABLE rooms;\n' });

        expect(runCheck(root)).toMatchObject({ status: 0, stdout: 'Migrations: 0 new, each one keeps the way back to the build before.\n' });
    });

    it('passes a new one that only adds, committed or not, and knows the columns of the earlier ones', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [newFile]: 'ALTER TABLE rooms ALTER title TYPE varchar(40);\n' });

        expect(runCheck(root)).toMatchObject({ status: 0, stdout: expect.stringContaining('Migrations: 1 new') });
        commitAll(root, 'more');
        expect(runCheck(root)).toMatchObject({ status: 0, stdout: expect.stringContaining('Migrations: 1 new') });
    });

    it('fails a new one that takes something away, and says how to go on', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [newFile]: 'ALTER TABLE rooms DROP COLUMN title;\n' });
        commitAll(root, 'more');

        const { status, stderr } = runCheck(root);

        expect(status).toBe(1);
        expect(stderr).toContain('20270101000000_more:\n  removes something: DROP COLUMN TITLE (rooms)\nFAIL: migrations: 1 ');
        expect(stderr).toContain('-- Works with every build since #<pull request>: <why>');
    });

    it('passes one that names a merged pull request, and shows the reviewer what that is for', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [newFile]: '-- Works with every build since #12: nothing reads it.\nDROP TABLE rooms;\n' });

        const { status, stdout } = runCheck(root);

        expect(status).toBe(0);
        expect(stdout).toContain('20270101000000_more says that every build since #12 works with it. Check that for:\n  removes something: DROP TABLE ROOMS\n');
    });

    it('fails one that names a pull request that is not merged, such as its own', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [newFile]: '-- Works with every build since #13: nothing reads it.\nDROP TABLE rooms;\n' });
        commitAll(root, 'Nothing reads the rooms (#13)');

        expect(runCheck(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('names #13, which is not merged') });
    });

    it('fails a change of a migration that is on main', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [historyFile]: 'CREATE TABLE rooms (title varchar(40));\n' });

        expect(runCheck(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('write a new migration') });
    });

    it('fails a rename of a migration that is on main', (context) => {
        const root = createBranch(context);
        runGit(root, ['mv', path.dirname(historyFile), path.dirname(newFile)]);
        commitAll(root, 'renamed');

        expect(runCheck(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('is 20260101000000_first on main under another name') });
    });

    it('passes the removal of a migration, which a revert needs', (context) => {
        const root = createBranch(context);
        runGit(root, ['rm', '--quiet', historyFile]);
        commitAll(root, 'reverted');

        expect(runCheck(root)).toMatchObject({ status: 0 });
    });

    it('fails a new one that sorts before the newest one on main, also one that came to main later', (context) => {
        const root = createBranch(context);
        runGit(root, ['switch', '--quiet', 'main']);
        writeFixtureFiles(root, { [toFile('20260601000000_longer')]: 'ALTER TABLE rooms ALTER title TYPE varchar(128);\n' });
        commitAll(root, 'Longer titles (#14)');
        runGit(root, ['switch', '--quiet', 'branch']);
        writeFixtureFiles(root, { [toFile('20260301000000_long')]: 'ALTER TABLE rooms ALTER title TYPE varchar(64);\n' });
        commitAll(root, 'long');

        expect(runCheck(root)).toMatchObject({
            status: 1,
            stderr: expect.stringContaining('sorts before 20260601000000_longer, the newest on main; rename its folder to a later time')
        });
    });

    it('fails a reason in another form and says that it saw it, also beside a good one', (context) => {
        const root = createBranch(context);
        const reasons = '-- Works with every build since #12: nothing reads it.\n-- works with every build since #12: nor writes it.\n';
        writeFixtureFiles(root, { [newFile]: `${reasons}DROP TABLE rooms;\n` });

        expect(runCheck(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('has a reason that is not in the right form: works with every') });
    });

    it('names the two ways on that are not about a removal', (context) => {
        const root = createBranch(context);
        writeFixtureFiles(root, { [newFile]: 'ALTER TABLE rooms ADD COLUMN size int NOT NULL;\n' });

        const { stderr } = runCheck(root);

        expect(stderr).toContain('A required column needs a default.');
        expect(stderr).toContain('If the change is harmless to every older build, name the oldest pull request you can vouch for.');
    });

    it('leaves alone what a stacked branch has from a pull request that main took in one commit', (context) => {
        const root = createBranch(context);
        const first = toFile('20260401000000_a');
        const firstSql = 'CREATE TABLE a (b text);\n';
        writeFixtureFiles(root, { [first]: firstSql, [toFile('20260501000000_c')]: 'CREATE TABLE c (d text);\n' });
        commitAll(root, 'stacked');
        runGit(root, ['switch', '--quiet', 'main']);
        writeFixtureFiles(root, { [first]: firstSql, [toFile('20260501000000_c')]: 'CREATE TABLE c (d text);\n' });
        commitAll(root, 'Two tables (#14)');
        runGit(root, ['switch', '--quiet', 'branch']);

        expect(runCheck(root)).toMatchObject({ status: 0, stdout: expect.stringContaining('Migrations: 0 new') });
        writeFixtureFiles(root, { [first]: 'CREATE TABLE a (b text, e text);\n' });
        expect(runCheck(root)).toMatchObject({ status: 1, stderr: expect.stringContaining('databases that ran it will not see the change') });
    });

    it.for([
        { case: 'as it was', sql: 'CREATE TABLE a (b text);\n', status: 0 },
        { case: 'changed', sql: 'CREATE TABLE a (c text);\n', status: 1 }
    ])('judges a migration that comes back after a revert, $case', ({ sql, status }, context) => {
        const root = createBranch(context);
        const reverted = toFile('20260401000000_a');
        runGit(root, ['switch', '--quiet', 'main']);
        writeFixtureFiles(root, { [reverted]: 'CREATE TABLE a (b text);\n' });
        commitAll(root, 'A table (#14)');
        runGit(root, ['rm', '--quiet', reverted]);
        writeFixtureFiles(root, { [toFile('20260601000000_newest')]: 'CREATE TABLE n (b text);\n' });
        commitAll(root, 'Revert and go on (#15)');
        runGit(root, ['switch', '--quiet', '--force-create', 'branch']);
        writeFixtureFiles(root, { [reverted]: sql });
        commitAll(root, 'again');

        const checked = runCheck(root);

        expect(checked.status).toBe(status);
        expect(checked.stderr.includes('databases that ran it will not see the change; write a new migration')).toBe(status === 1);
    });

    it('passes a removal beside a new migration that is much like it', (context) => {
        const root = createBranch(context);
        const removed = toFile('20260401000000_a');
        const columns = Array.from({ length: 12 }, (_, index) => `column_${index} text`).join(',\n');
        runGit(root, ['switch', '--quiet', 'main']);
        writeFixtureFiles(root, { [removed]: `CREATE TABLE a (\n${columns}\n);\n` });
        commitAll(root, 'A table (#14)');
        runGit(root, ['switch', '--quiet', '--force-create', 'branch']);
        runGit(root, ['rm', '--quiet', removed]);
        writeFixtureFiles(root, { [newFile]: `CREATE TABLE b (\n${columns}\n);\n` });
        commitAll(root, 'repaired');

        expect(runCheck(root)).toMatchObject({ status: 0, stdout: expect.stringContaining('Migrations: 1 new') });
    });
});
