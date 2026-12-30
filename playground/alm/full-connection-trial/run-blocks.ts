import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import type { Carrier, Kind, Stream, TextKind } from './page.ts';
import type { TrialRun } from './run-trial.ts';

/**
 * Runs blocks of a condition one after the other, each block one run of every way, the order turned by one place from
 * block to block. A run whose file exists is not repeated.
 * Usage: tsx run-blocks.ts <directory> <condition> <carrier> <way,way,...> <first block> <last block>
 */
type Condition = Omit<TrialRun, 'lane' | 'carrier' | 'rule' | 'label'>;
type Way = Pick<TrialRun, 'rule' | 'serverEnvironment'>;

const toStreams = (text: TextKind, streams: readonly (readonly [Kind, number, number])[]): readonly Stream[] =>
    streams.map(([kind, perSecond, bytes]) => ({ kind, text, intervalMs: 1000 / perSecond, bytes }));
const MOSTLY_LIVE = [['live', 8, 2600], ['notification', 1, 600], ['command', 1, 600]] as const;
const TOO_MUCH = [['live', 8, 1400], ['notification', 2, 1400], ['command', 2, 1400]] as const;

const NARROW: Condition = {
    players: 3,
    weak: [2],
    senders: [0, 1, 2],
    bytesPerSecond: 20_000,
    queueMs: 1000,
    lossShare: 0,
    streams: toStreams('hard', MOSTLY_LIVE),
    settledMs: 15_000,
    badMs: 120_000,
    recoveryMs: 30_000
};

/** Nobody's path is narrowed; every player is judged. */
const GOOD: Condition = { ...NARROW, weak: [], badMs: 60_000 };

const CONDITIONS: Readonly<Record<string, Condition>> = {
    narrow: NARROW,
    'narrow-game-text': { ...NARROW, streams: toStreams('game', MOSTLY_LIVE) },
    'narrower-game-text': { ...NARROW, streams: toStreams('game', MOSTLY_LIVE), bytesPerSecond: 5000 },
    'too-much': { ...NARROW, streams: toStreams('hard', TOO_MUCH) },
    'short-queue': { ...NARROW, queueMs: 300 },
    'room-of-8': { ...NARROW, players: 8 },
    lossy: { ...NARROW, bytesPerSecond: 125_000, lossShare: 0.05 },
    good: GOOD,
    'slow-page': { ...GOOD, slowPage: { player: 2, times: 6 } },
    refusing: {
        ...GOOD,
        serverEnvironment: {
            RALLAR_WS_CAPACITY_LIMITS_JSON: JSON.stringify({
                sender: {
                    sendRate: { perSecond: 5, burst: 10 },
                    streamSendRate: { perSecond: 1, burst: 1 },
                    streams: 1
                }
            })
        }
    },
    reconnects: { ...GOOD, cutSocket: { player: 2, everyMs: 15_000 } },
    smoke: { ...NARROW, settledMs: 5000, badMs: 20_000, recoveryMs: 5000 }
};

const S = { TRIAL_SERVER_LIVE_LIMIT: '1' };
const N = { TRIAL_NO_SECOND_COPY: '1' };
/** The switches exist on this trial's branch only; without them the build does what `main` does. */
const WAYS: Readonly<Record<string, Way>> = {
    A: { rule: {} },
    S: { rule: {}, serverEnvironment: S },
    N: { rule: { noSecondCopy: true }, serverEnvironment: N },
    NS: { rule: { noSecondCopy: true }, serverEnvironment: { ...N, ...S } },
    RS: { rule: { ackTimeoutMs: 10_000 }, serverEnvironment: S }
};

const [directory, conditionName, carrier, wayNames, first, last] = process.argv.slice(2);
const condition = CONDITIONS[conditionName!]!;
const ways = wayNames!.split(',');
for (let block = Number(first); block <= Number(last); block += 1) {
    for (const index of ways.keys()) {
        const way = ways[(index + block - 1) % ways.length]!;
        const output = path.join(directory!, conditionName!, `${carrier}-${way}-${block}.json`);
        if (existsSync(output)) {
            continue;
        }
        const run: TrialRun = {
            ...condition,
            ...WAYS[way]!,
            serverEnvironment: { ...condition.serverEnvironment, ...WAYS[way]!.serverEnvironment },
            lane: 0,
            carrier: carrier as Carrier,
            label: `${conditionName} ${way} ${block}`
        };
        const { status } = spawnSync(
            process.execPath,
            [path.join(import.meta.dirname, 'run-trial.ts'), output, JSON.stringify(run)],
            { stdio: 'inherit' }
        );
        if (status !== 0) {
            console.log(`failed ${output} status ${status}`);
        }
    }
}
