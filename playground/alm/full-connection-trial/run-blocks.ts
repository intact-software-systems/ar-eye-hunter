import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

import type { Carrier, Kind, Stream, TextKind } from './page.ts';
import type { TrialRun } from './run-trial.ts';

/**
 * Runs blocks of a condition one after the other, each block one run of every way, the order turned by one place from
 * block to block; blocks 6 to 10 are the second runs of 1 to 5, each in the reverse order of its first. A run whose file
 * exists is not repeated.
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
    badMs: 150_000,
    recoveryMs: 30_000
};

/** Nobody's path is narrowed; every player is judged. */
const GOOD: Condition = { ...NARROW, weak: [], badMs: 60_000 };

/** Every stream has the same reserved rate, just what a `command` stream sends, so its sends are refused now and then. */
const LOW_SEND_RATES = { sendRate: { perSecond: 5, burst: 10 }, streamSendRate: { perSecond: 1, burst: 1 } };
const toCapacityEnvironment = (limits: object) => ({ RALLAR_WS_CAPACITY_LIMITS_JSON: JSON.stringify(limits) });

/**
 * For the compression fault, outside the trial's marks: only the upload of the weak player is capped, and every frame of
 * its WebSocket is kept. `upload-<kbit/s>-<live per second>`; `free` caps nothing.
 */
function toUploadConditions(): Record<string, Condition> {
    return Object.fromEntries(
        [40, 60, 100, 160, 250, 'free' as const].flatMap((speed) =>
            [5, 10].map((perSecond) => [
                `upload-${speed}-${perSecond}`,
                {
                    ...NARROW,
                    streams: toStreams('game', [['live', perSecond, 2600], ['notification', 1, 600], [
                        'command',
                        1,
                        600
                    ]]),
                    bytesPerSecond: speed === 'free' ? 125_000_000 : speed * 125,
                    isUploadOnly: true,
                    isCaptured: true,
                    badMs: 60_000,
                    recoveryMs: 10_000
                }
            ])
        )
    );
}

const CONDITIONS: Readonly<Record<string, Condition>> = {
    narrow: NARROW,
    'narrow-game-text': { ...NARROW, streams: toStreams('game', MOSTLY_LIVE), bytesPerSecond: 5000 },
    'too-much': { ...NARROW, streams: toStreams('hard', TOO_MUCH) },
    'short-queue': { ...NARROW, queueMs: 300 },
    'room-of-8': { ...NARROW, players: 8 },
    lossy: { ...NARROW, bytesPerSecond: 125_000, lossShare: 0.05 },
    good: GOOD,
    'slow-page': { ...GOOD, slowPage: { player: 2, times: 6 } },
    refusing: { ...GOOD, serverEnvironment: toCapacityEnvironment({ sender: LOW_SEND_RATES }) },
    'refusing-silently': {
        ...GOOD,
        serverEnvironment: toCapacityEnvironment({
            sender: LOW_SEND_RATES,
            connection: { refusalNackRate: { perSecond: 1, burst: 1 } }
        })
    },
    /** As many senders as four processors carry; together they send the weak player three times what its path takes. */
    'many-senders': {
        ...NARROW,
        players: 6,
        weak: [5],
        senders: [0, 1, 2, 3, 4],
        streams: toStreams('hard', [['live', 4, 2600], ['notification', 1, 600], ['command', 1, 600]])
    },
    reconnects: { ...GOOD, badMs: 120_000, cutSocket: { player: 2, everyMs: 15_000, silentMs: 4000 } },
    'burst-after-reconnect': {
        ...GOOD,
        badMs: 120_000,
        cutSocket: { player: 2, everyMs: 15_000, silentMs: 4000 },
        burstOnOpen: 60
    },
    ...toUploadConditions(),
    'captured-narrow': { ...NARROW, isCaptured: true },
    'captured-game-text': {
        ...NARROW,
        streams: toStreams('game', MOSTLY_LIVE),
        bytesPerSecond: 5000,
        isCaptured: true
    },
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
        const firstRunsOrder = (block - 1) % 5;
        const place = block > 5 ? ways.length - 1 - index : index;
        const way = ways[(place + firstRunsOrder) % ways.length]!;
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
            process.exit(1);
        }
    }
}
