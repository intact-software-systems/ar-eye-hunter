import { computePatchedWayLines, readLineCounts, type WayLines } from './compute-way-lines.ts';
import { JOINT_TRIAL_WAYS } from './to-joint-trial-runs.ts';
import { JOINT_TRIAL_TREE_RULES, runGit, withOwnIndex } from './way-trees.ts';

/**
 * `node --import tsx tests/playwright/alm/edge-reliable-rtc/joint-trial/print-way-lines.ts` prints for each way, and for
 * each patch of it, one JSON line: the lines that it adds to the `main` of all ways and takes out, product, tests and
 * documents apart. It reads the patches of `HEAD`.
 */
const rules = JOINT_TRIAL_TREE_RULES;
const { mainCommit, edgeCommit, patchPathsByWay } = rules;
const repository = await runGit(import.meta.dirname, ['rev-parse', '--show-toplevel']);
const commit = await runGit(repository, ['rev-parse', 'HEAD']);
const edgeBase = await runGit(repository, ['merge-base', mainCommit, edgeCommit]);
if (edgeBase !== mainCommit) {
    throw new Error(`Edge stands on ${edgeBase} and the other ways on ${mainCommit}`);
}
for (const way of JOINT_TRIAL_WAYS) {
    const lines: readonly WayLines[] = way === 'Edge'
        ? [{
            of: 'way',
            countByKind: await withOwnIndex(
                repository,
                async (git) => await readLineCounts(git, mainCommit, edgeCommit)
            )
        }]
        : await computePatchedWayLines({ repository, commit, rules }, patchPathsByWay[way] ?? []);
    lines.forEach(({ of, countByKind }) => console.log(JSON.stringify({ way, of, ...countByKind })));
}
