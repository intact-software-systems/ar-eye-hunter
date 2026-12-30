import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import { readMeasures, toNamedPlayers } from './read-measures.ts';

/**
 * Writes the small table of a run that goes into the repository; the full file stays outside. Times are milliseconds
 * from the start of the bad time. `sends`: kind, sender, due, how late offered (null: not), for each receiver the wait from
 * due to the first arrival (null: never; a dash: a pair without the named player), state, ended. Pairs without the named
 * player are carried by `measures` alone.
 * Usage: node export-table.ts <run file> <output .json.gz>
 */
const [file, output] = process.argv.slice(2);
const full = readFileSync(file!);
const { run, names, logs, roster, sessionIds, commit, badStartedAt, badEndedAt, processorBusy, readyPeers } = JSON
    .parse(full.toString());
const named = toNamedPlayers(run);
const isJudged = (sender: number, receiver: number) =>
    named.length === 0 || named.includes(sender) || named.includes(receiver);
const since = (at: number) => Math.round(at - badStartedAt);

const arrivedAt = new Map<string, number>();
for (const [receiver, log] of logs.entries()) {
    for (const [kind, from, seq, , at] of log.arrivals) {
        const key = `${kind}/${from}/${seq}/${receiver}`;
        arrivedAt.set(key, Math.min(at, arrivedAt.get(key) ?? Infinity));
    }
}
const players: readonly number[] = [...names.keys()];
const toWaits = (kind: string, sender: number, seq: number, due: number) =>
    players.filter((receiver) => receiver !== sender).map((receiver) => {
        const at = arrivedAt.get(`${kind}/${names[sender]}/${seq}/${receiver}`);
        return !isJudged(sender, receiver) ? '-' : at === undefined ? null : Math.round(at - due);
    });
const isExported = (sender: number) => players.some((receiver) => receiver !== sender && isJudged(sender, receiver));
const sends = logs.flatMap((log: any, sender: number) =>
    log.sends.filter(([kind, , due]: any) => kind !== 'live' && due >= badStartedAt && isExported(sender))
        .map(([kind, seq, due, offeredAt, handle]: any) => {
            const [state, , endedAt] = log.states[handle] ?? ['', '', 0];
            const delay = offeredAt === 0 ? null : Math.round(offeredAt - due);
            return [
                kind,
                sender,
                since(due),
                delay,
                toWaits(kind, sender, seq, due),
                state,
                endedAt ? since(endedAt) : null
            ];
        })
);
/** A `live` stream runs by the clock, so its first due time and its interval give all the others. */
const live = logs.flatMap((log: any, sender: number) => {
    const values = log.sends.filter(([kind, , due]: any) => kind === 'live' && due >= badStartedAt);
    const intervalMs = run.streams.find(({ kind }: any) => kind === 'live')!.intervalMs;
    return values.length === 0 || !isExported(sender) ? [] : [{
        sender,
        firstDue: values[0][2] - badStartedAt,
        intervalMs,
        waits: values.map(([kind, seq, due]: any) => toWaits(kind, sender, seq, due))
    }];
});
writeFileSync(
    output!,
    gzipSync(
        JSON.stringify({
            sha256: createHash('sha256').update(full).digest('hex'),
            label: run.label,
            carrier: run.carrier,
            commit,
            named,
            badMs: badEndedAt - badStartedAt,
            processorBusy,
            readyPeers,
            away: named.map((player) =>
                logs[player].lifecycle.filter(([, kind]: any) => kind.startsWith('app-')).map((
                    [at, kind]: any
                ) => [since(at), kind])
            ),
            told: logs.map((log: any) => log.noneKept.map(([at]: any) => since(at))),
            listed: roster.filter(([at, ids]: any) => ids !== null && at >= badStartedAt && at < badEndedAt)
                .map(([at, ids]: any) => [since(at), named.map((player) => ids.includes(sessionIds[player]) ? 1 : 0)]),
            measures: readMeasures(file!),
            sends,
            live
        }),
        { level: 9 }
    )
);
