import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import type { EdgeTrialHop } from '../edge-trial-contract.ts';
import type { EdgeTrialRun } from '../run/run-edge-trial.ts';
import { computeNarrowSendPath, type EdgeTrialPair } from './narrow-send-path.ts';

/**
 * Prints, hop by hop, the sends of one stored run from one page to one other alone:
 * `trace-narrow-sends.ts --from p3 --to p7 [--type confirmation] [--after 0] [--until 12] run.json`, seconds counted
 * from the closing of the link. Without `--from` and `--to` it prints the pairs that the closed link leaves no way.
 */
const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        from: { type: 'string' },
        to: { type: 'string' },
        type: { type: 'string', default: '' },
        after: { type: 'string', default: '0' },
        until: { type: 'string', default: '12' }
    }
});
const run: EdgeTrialRun = JSON.parse(await readFile(positionals[0]!, 'utf8'));
const nameBySession = new Map(run.participants.map(({ sessionId, name }) => [sessionId, name]));
const { effect, closedAtMs, probePair } = run.closedLink!;
const toNames = (sessionIds: readonly string[]) => sessionIds.map((id) => nameBySession.get(id) ?? id).join(' > ');

console.log(`Closed link ${toNames(effect.link)}, probe ${toNames([probePair.from, probePair.to])}`);
if (values.from === undefined || values.to === undefined) {
    effect.deadEndPairs.forEach(printDeadEnd);
}
else {
    printSends(values.from, values.to);
}

function printDeadEnd({ from, to }: EdgeTrialPair): void {
    const layout = run.participants.find(({ sessionId }) => sessionId === effect.link[0])!.linkObservation!
        .roomViews.findLast(({ atMs }) => atMs <= closedAtMs)!.nextHopsBySessionId;
    const open = computeNarrowSendPath({ layout, from, to, closedLink: undefined });
    const closed = computeNarrowSendPath({ layout, from, to, closedLink: effect.link });
    const toRoute = (hops: typeof open.hops) => hops.map(toNames).join(', ') || 'none';
    console.log(`${toNames([from, to])}: open ${toRoute(open.hops)}; closed ${toRoute(closed.hops)}`);
}

function printSends(from: string, to: string): void {
    const sends = run.participants.flatMap(({ linkObservation }) => linkObservation!.hops)
        .filter((hop) =>
            nameBySession.get(hop.originSessionId) === from && hop.onlyRecipient !== undefined &&
            nameBySession.get(hop.onlyRecipient) === to && hop.typeId.includes(values.type)
        );
    for (const hops of Object.values(Object.groupBy(sends, ({ messageId }) => messageId))) {
        const ordered = hops!.toSorted((left, right) => left.atMs - right.atMs);
        const startSeconds = (ordered[0]!.atMs - closedAtMs) / 1_000;
        if (startSeconds >= Number(values.after) && startSeconds <= Number(values.until)) {
            console.log(`${startSeconds.toFixed(2)} s ${ordered[0]!.typeId} ${ordered[0]!.key ?? ''}`);
            ordered.forEach((hop) => console.log(`    ${toHopLine(hop, ordered[0]!.atMs)}`));
        }
    }
}

function toHopLine({ atMs, direction, fromSessionId, toSessionId }: EdgeTrialHop, sentAtMs: number): string {
    return `+${atMs - sentAtMs} ms ${toNames([fromSessionId, toSessionId])} ${direction}`;
}
