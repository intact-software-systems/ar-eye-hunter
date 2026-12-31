import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { computeEdgeTrialFigures } from '../run/compute-edge-trial-figures.ts';
import { toJudgedEdgeTrialRun } from '../run/compute-edge-trial-verdict.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeReplayedFigures, computeTodaysFigures } from './compute-first-look-figures.ts';
import { computeSenderHistories } from './compute-message-histories.ts';

/** `npx tsx tests/playwright/alm/edge-reliable-rtc/resend-wait/main.ts <run files>` prints one JSON line for each run. */
for (const path of process.argv.slice(2)) {
    const run = JSON.parse(readFileSync(path, 'utf8')) as EdgeTrialRun;
    const senders = computeSenderHistories(run);
    const { pairs, missed, falselyAcknowledged, falselyFailed, failedByLeaver, duplicates, states } =
        computeEdgeTrialFigures(run);
    console.log(JSON.stringify({
        run: basename(path, '.json'),
        voidReasons: toJudgedEdgeTrialRun('', run).voidReasons,
        hostBusyShare: run.hostBusyShare,
        busiestSecond: Math.max(...run.load.map(({ hostBusyShare }) => hostBusyShare)),
        truth: { pairs, missed, duplicates, falselyAcknowledged, falselyFailed, failedByLeaver, states },
        today: computeTodaysFigures(run),
        replayed: Object.fromEntries((['arrival', 'every-later'] as const).map((reading) => [
            reading,
            Object.fromEntries((['today', 'F', 'W', 'WH'] as const).map((rule) => [
                rule,
                computeReplayedFigures(senders, rule, reading)
            ]))
        ]))
    }));
}
