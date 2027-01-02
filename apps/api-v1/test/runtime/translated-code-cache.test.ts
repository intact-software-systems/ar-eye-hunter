import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// This runs Bun alone and none of our code: it is the guard for a Bun upgrade. The API servers start from code that Bun
// translated before (D1524), so a file that does not fit must cost time and nothing else.
const padding = Array.from({ length: 120 }, (_, index) => `export const value${index}: number = ${index};`).join('\n');
let directory: string;
let whole: Uint8Array;
let fileName: string;

function runProgram(cacheDir: string) {
    const run = Bun.spawnSync([process.execPath, 'run', 'main.ts'], {
        cwd: directory,
        env: { PATH: process.env.PATH, BUN_RUNTIME_TRANSPILER_CACHE_PATH: cacheDir }
    });
    return { exitCode: run.exitCode, stdout: run.stdout.toString() };
}

async function runWithFile(content: Uint8Array) {
    const cacheDir = await mkdtemp(path.join(directory, 'cache-'));
    await Bun.write(path.join(cacheDir, fileName), content);
    return { outcome: runProgram(cacheDir), replaced: await Bun.file(path.join(cacheDir, fileName)).bytes() };
}

beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'rallar-translated-code-'));
    await Bun.write(path.join(directory, 'module.ts'), `export const answer: string = 'from the source';\n${padding}\n`);
    await Bun.write(path.join(directory, 'main.ts'), `import { answer } from './module.ts';\nconsole.log(answer);\n`);
    const cacheDir = path.join(directory, 'written');
    runProgram(cacheDir);
    fileName = (await readdir(cacheDir))[0]!;
    whole = await Bun.file(path.join(cacheDir, fileName)).bytes();
});

afterAll(() => rm(directory, { recursive: true, force: true }));

function withChange(change: (content: Buffer) => void): Uint8Array {
    const content = Buffer.from(whole);
    change(content);
    return content;
}

describe('a Bun upgrade keeps what the servers need of the code that Bun translated before', () => {
    const fits = { exitCode: 0, stdout: 'from the source\n' };

    it('is not translated again when it fits', async () => {
        const file = path.join(directory, 'written', fileName);
        const before = await stat(file);
        expect(runProgram(path.join(directory, 'written'))).toEqual(fits);
        const after = await stat(file);
        expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    });

    it.each(
        [
            ['is empty', () => new Uint8Array()],
            ['ends in its first part', () => whole.slice(0, 40)],
            ['ends in the code', () => whole.slice(0, whole.length / 2)],
            ['lacks its last byte', () => whole.slice(0, -1)],
            ['is only zeros', () => new Uint8Array(whole.length)],
            ['has other code', () => withChange((content) => content.write('from the change', content.indexOf('from the source')))],
            ['is of another Bun', () => withChange((content) => content.writeUInt32LE(content.readUInt32LE(0) + 1, 0))]
        ] as const
    )('is translated again when the file %s', async (_case, createContent) => {
        const { outcome, replaced } = await runWithFile(createContent());
        expect(outcome).toEqual(fits);
        expect(Buffer.from(replaced).equals(whole)).toBe(true);
    });

    it('is missed by nobody where nothing can be written', () => {
        // Nobody can write there, root neither.
        const cacheDir = '/proc/no-folder';
        expect(runProgram(cacheDir)).toEqual(fits);
        expect(existsSync(cacheDir)).toBe(false);
    });
});
