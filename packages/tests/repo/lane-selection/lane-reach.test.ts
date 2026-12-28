import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
    describe,
    expect,
    it
} from 'vitest';

import {
    LANES_BY_CHANGED_PATH,
    PROVED_ROWS,
    type Lane,
    type LaneRow
} from '../../../../scripts/lane-selection/lanes-by-changed-path.ts';
import { readLaneEntryFiles } from './read-lane-entry-files.ts';
import { readSourceReferences } from './read-source-references.ts';

/** The folder of every app or every package, named to be listed. */
const WHOLE_FOLDER = /'(?:\.\.\/)*(?:apps|packages)\/?'\)/u;

type References = ReadonlyMap<string, ReadonlySet<string>>;

const repoRoot = path.resolve(__dirname, '../../../..');
const files = new Set(
    execFileSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 2 ** 26 }).split('\0').filter(Boolean)
);
const references = readSourceReferences(repoRoot, files);
const laneEntryFiles = readLaneEntryFiles(repoRoot, files);

/** Files that name tests (a coverage list, a failure's owner, a benchmark's command) and open or start none in a lane. */
const FILES_THAT_ONLY_NAME_TESTS = [
    'packages/shared-rtc-bench/baseline/catalog/rtc-baseline-workload-catalog.ts',
    'packages/shared-rtc-bench/baseline/observation/rtc-b06-observation-bun-runtime.ts',
    'packages/shared-test/rallar-bb-test/companion-coverage.ts',
    'packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts',
    'packages/shared-test/rallar-bb-test/distributed-artifact-analysis/distributed-run-failure-vocabulary.ts',
    'packages/tests/rallar-black-box/rallar-testing-skill.test.ts'
];

describe('files that a lane reaches', () => {
    it('have a row that names the lane, so a narrow row leaves out no lane that reads its files', () => {
        expect(toMissingLanes(references)).toEqual([]);
    });

    it('are not listed from the folder of all apps or packages, which only a lane that always runs may read', () => {
        const tests = new Set([...laneEntryFiles.values()].flatMap((entryFiles) => [...entryFiles]).filter((file) => file.endsWith('.test.ts')));
        const listing = [...tests].filter((file) => {
            const source = readFileSync(path.join(repoRoot, file), 'utf8');
            return WHOLE_FOLDER.test(source) && source.includes('readdir');
        });

        expect(listing, 'add the test to TOOLING_TESTS in vitest.config.ts').toEqual([]);
    });

    it.each([
        {
            reference: 'an import of another game',
            from: 'apps/grumpy-town/src/main.ts',
            to: 'apps/dropworks/src/main.ts',
            missing: 'apps/dropworks/src/main.ts is read by the lane grumpy-town, through apps/grumpy-town/src/main.ts. ' +
                'Add \'grumpy-town\' to its row in scripts/lane-selection/lanes-by-changed-path.ts: /^apps\\/dropworks\\//u'
        },
        {
            reference: 'a path to a test that a product file opens',
            from: 'packages/shared-server/mod.ts',
            to: 'packages/tests/repo/task-file-references.test.ts',
            missing: 'packages/tests/repo/task-file-references.test.ts is read by the lane black-box, through packages/shared-server/'
        }
    ])('fail with the file, the lane and the row to change after $reference', ({ from, to, missing }) => {
        expect([files.has(from), files.has(to)]).toEqual([true, true]);
        const changed = new Map(references).set(from, new Set([...references.get(from) ?? [], to]));

        expect(toMissingLanes(changed)).toEqual(expect.arrayContaining([expect.stringContaining(missing)]));
    });
});

function toMissingLanes(from: References): readonly string[] {
    return [...laneEntryFiles].flatMap(([lane, entryFiles]) =>
        [...toReachedFiles(entryFiles, from)].flatMap(([file, through]) => {
            const row = findProvedRow(file);
            return row === undefined || row.lanes.includes(lane) ? [] : [toMissingLane({ file, through, lane, row })];
        })
    );
}

/** Every file the lane reads, with the file that names it. */
function toReachedFiles(entryFiles: ReadonlySet<string>, from: References): ReadonlyMap<string, string> {
    const reached = new Map([...entryFiles].map((file) => [file, 'its own command or configuration']));
    // A map also visits what is added while it is walked, so every reference is followed once.
    for (const [file] of reached) {
        for (const reference of from.get(file) ?? []) {
            const onlyNamed = FILES_THAT_ONLY_NAME_TESTS.includes(file) && findProvedRow(reference) !== undefined;
            if (!onlyNamed && !reached.has(reference)) {
                reached.set(reference, file);
            }
        }
    }
    return reached;
}

function findProvedRow(file: string): LaneRow | undefined {
    const row = LANES_BY_CHANGED_PATH.find(({ paths }) => paths.some((pattern) => pattern.test(file)));
    return row !== undefined && PROVED_ROWS.includes(row) ? row : undefined;
}

function toMissingLane({ file, through, lane, row }: Readonly<{ file: string; through: string; lane: Lane; row: LaneRow; }>): string {
    return `${file} is read by the lane ${lane}, through ${through}. ` +
        `Add '${lane}' to its row in scripts/lane-selection/lanes-by-changed-path.ts: ${row.paths.join(' ')}`;
}
