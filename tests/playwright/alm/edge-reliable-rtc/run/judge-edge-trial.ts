import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';

import type { EdgeTrialArm } from '../edge-trial-contract.ts';
import {
    computeEdgeTrialRounds,
    computeLateShare,
    computeSentAndLost,
    computeSignFlipPValue,
    toJudgedEdgeTrialRun,
    type EdgeTrialRound,
    type JudgedEdgeTrialRun
} from './compute-edge-trial-verdict.ts';
import { toEdgeTrialTable } from './to-edge-trial-table.ts';

/** The room size the plan's one-sided test was set for. */
const TESTED_PAGE_COUNT = 7;

/** Judges stored runs: `judge-edge-trial.ts --arms today,ends-only [--late 4000] [--include-void] <directory of run JSON files>...` */
const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        /** The first is the one the others are tested against. */
        arms: { type: 'string', default: 'today,ends-only' },
        /** The delay in ms past which a pair is late in the comparison by round. */
        late: { type: 'string', default: '500' },
        'include-void': { type: 'boolean', default: false }
    }
});

const arms = values.arms.split(',') as EdgeTrialArm[];
const runs = (await Promise.all(positionals.map(readJudgedRuns))).flat();
const rounds = computeEdgeTrialRounds(runs, arms);
for (const round of rounds.filter(({ verdict }) => verdict !== 'counted')) {
    console.log(toRefusedRoundLine(round));
}
const judged = rounds.filter(({ verdict }) => verdict === 'counted' || (verdict === 'void' && values['include-void']));
for (const [setting, settingRounds] of Object.entries(Object.groupBy(judged, (round) => round.setting))) {
    console.log(`\n${setting}, ${settingRounds!.length} rounds`);
    console.log(toEdgeTrialTable(settingRounds!).join('\n'));
    arms.slice(1).forEach((_, index) => console.log(toLateLine(settingRounds!, index + 1, Number(values.late))));
}
arms.slice(1).forEach((arm, index) => console.log(`\n${toTestLine(judged, index + 1)} (${arms[0]} minus ${arm})`));

async function readJudgedRuns(directory: string): Promise<readonly JudgedEdgeTrialRun[]> {
    const names = (await readdir(directory)).filter((name) => name.endsWith('.json')).sort();
    const judgedRuns: JudgedEdgeTrialRun[] = [];
    for (const name of names) {
        // One at a time: a run of thirty pages is tens of megabytes.
        judgedRuns.push(
            toJudgedEdgeTrialRun(basename(directory), JSON.parse(await readFile(join(directory, name), 'utf8')))
        );
    }
    return judgedRuns;
}

function toRefusedRoundLine({ setting, seed, verdict, runs: roundRuns }: EdgeTrialRound): string {
    const causes = roundRuns.map(({ arm, voidReasons }) => `${arm}: ${voidReasons.join(', ') || 'fit'}`);
    return `${verdict.toUpperCase()} ${setting}, seed ${seed} (${causes.join('; ')})`;
}

/** Each round's share of late pairs under the first arm and another, and whether the other's is lower beyond chance. */
function toLateLine(settingRounds: readonly EdgeTrialRound[], armIndex: number, lateMs: number): string {
    const shares = settingRounds.map(({ runs: roundRuns }) =>
        [roundRuns[0]!, roundRuns[armIndex]!].map(({ pairDelaysMs }) => computeLateShare(pairDelaysMs, lateMs))
    );
    const byRound = shares.map((pair) => pair.map((share) => (share * 100).toFixed(2)).join('/')).join(' ');
    const pValue = computeSignFlipPValue(shares.map(([first, other]) => first! - other!));
    return `Later than ${lateMs} ms by round, % ${arms[0]}/${arms[armIndex]}: ${byRound}; ` +
        `one-sided sign-flip test that ${arms[armIndex]} is lower: p = ${pValue}`;
}

/** Tests by round, since the pairs of one message, and the messages of one run, are not independent. */
function toTestLine(testedRounds: readonly EdgeTrialRound[], armIndex: number): string {
    const differences = testedRounds.filter(({ pageCount }) => pageCount === TESTED_PAGE_COUNT)
        .map(({ runs: roundRuns }) => computeLossRate(roundRuns[0]!) - computeLossRate(roundRuns[armIndex]!));
    const lower = differences.filter((difference) => difference > 0).length;
    return `Sent and lost at ${TESTED_PAGE_COUNT} pages, one-sided sign-flip test: p = ${
        computeSignFlipPValue(differences) ?? '-'
    }, lower in ${lower} of ${differences.length} rounds`;
}

function computeLossRate({ figures }: JudgedEdgeTrialRun): number {
    return computeSentAndLost(figures) / figures.pairs;
}
