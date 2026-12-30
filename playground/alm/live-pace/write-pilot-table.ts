import path from 'node:path';

import { readInTime, readPairs, readTrialFile } from './read-live-pace.ts';

/**
 * One line a run and pair of players, for the bad time of each run file (the whole time on a good network).
 * Usage: tsx write-pilot-table.ts <file>... > pilots.csv
 */
const COLUMNS = [
    'batch',
    'run',
    'form',
    'carrier',
    'players',
    'path',
    'delay_ms',
    'cadence_ms',
    'slowest_ms',
    'sender',
    'receiver',
    'younger_500_pct',
    'younger_1000_pct',
    'mean_age_ms',
    'sender_values_out_per_s',
    'sender_up_kB_per_s',
    'command_in_time_pct',
    'processor_pct'
];
const FORM_OF_BATCH: Readonly<Record<string, string>> = { p6d: 'first', p7d: 'second', p10d: 'third', p11d: 'third' };

console.log(COLUMNS.join(','));
for (const file of process.argv.slice(2)) {
    const trial = readTrialFile(file);
    const { run, badStartedAt, badEndedAt } = trial;
    const seconds = (badEndedAt - badStartedAt) / 1000;
    const batch = path.basename(path.dirname(file));
    const slowest = (run.publication as { slowestCadenceMs?: number; }).slowestCadenceMs;
    const form = slowest === undefined
        ? (run.label.includes('server') || run.label.includes('SF200') ? '#1514' : 'none')
        : FORM_OF_BATCH[batch];
    const paths = run.paths.map(({ player, upBytesPerSecond: up, downBytesPerSecond: down, lossShare }) =>
        `p${player}${up ? ` up ${up / 125}` : ''}${down ? ` down ${down / 125}` : ''}${
            lossShare ? ` loss ${lossShare}` : ''
        }`
    ).join(' ');
    const busy = trial.processorBusy.filter(([at]) => at >= badStartedAt && at < badEndedAt).map(([, share]) => share);
    const inTime = readInTime(trial, 'command', 30_000, badStartedAt, badEndedAt).inTime;
    for (const pair of readPairs(trial, badStartedAt, badEndedAt)) {
        const out = trial.logs[pair.sender]!.liveOut.filter(([at]) => at >= badStartedAt && at < badEndedAt);
        console.log([
            batch,
            run.label,
            form,
            run.carrier,
            run.players,
            paths || 'good',
            run.delayMs ?? 0,
            run.publication.cadenceMs,
            slowest ?? '',
            pair.sender,
            pair.receiver,
            (pair.younger[500]! * 100).toFixed(1),
            (pair.younger[1000]! * 100).toFixed(1),
            pair.meanMs.toFixed(0),
            (new Set(out.map(([, seq]) => seq)).size / seconds).toFixed(1),
            (trial.bytes[pair.sender]!.up / seconds / 1000).toFixed(1),
            (inTime * 100).toFixed(1),
            (busy.reduce((sum, share) => sum + share, 0) / busy.length * 100).toFixed(0)
        ].join(','));
    }
}
