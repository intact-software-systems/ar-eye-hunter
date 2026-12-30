import { readFileSync } from 'node:fs';

/**
 * What the server wrote to the weak player's connection, or another's, in the bad time, by class: how many copies, how many into a
 * connection that already held `FULL_BYTES`, how many were second copies, and their characters.
 * Usage: node read-server-writes.ts <run file>...
 */
const FULL_BYTES = 8192;

/** How many sends the server refused in the bad time, and how many of them it left without an answer. */
export function readRefusals(file: string): { readonly refused: number; readonly unanswered: number; } {
    const { badStartedAt, badEndedAt } = JSON.parse(readFileSync(file, 'utf8'));
    const outcomes = readFileSync(`${file}.server.jsonl`, 'utf8').trimEnd().split('\n').map((line) => JSON.parse(line))
        .filter(([at, what]) => what === 'refusal' && at >= badStartedAt && at < badEndedAt)
        .map(([, , outcome]) => outcome);
    return { refused: outcomes.length, unanswered: outcomes.filter((outcome) => outcome === 'withheld').length };
}

export interface WriteCounts {
    copies: number;
    intoFull: number;
    again: number;
    againIntoFull: number;
    characters: number;
}

export function readServerWrites(
    file: string,
    player?: number
): Partial<Record<string, WriteCounts>> & { readonly unsentKiB: Readonly<Record<'p10' | 'p50' | 'max', number>>; } {
    const { run, badStartedAt, badEndedAt } = JSON.parse(readFileSync(file, 'utf8'));
    const address = `10.77.${1 + run.lane * 64 + (player ?? run.weak[0])}.2`;
    const counts: Record<string, WriteCounts> = {};
    const unsent: number[] = [];
    for (const line of readFileSync(`${file}.server.jsonl`, 'utf8').trimEnd().split('\n')) {
        const [at, to, name, copy, characters, unsentBefore] = JSON.parse(line);
        if (!String(to).endsWith(address) || at < badStartedAt || at >= badEndedAt) {
            continue;
        }
        const count = counts[name] ??= { copies: 0, intoFull: 0, again: 0, againIntoFull: 0, characters: 0 };
        const isFull = unsentBefore >= FULL_BYTES;
        count.copies += 1;
        count.intoFull += isFull ? 1 : 0;
        count.again += copy === 'again' ? 1 : 0;
        count.againIntoFull += copy === 'again' && isFull ? 1 : 0;
        count.characters += characters;
        unsent.push(unsentBefore);
    }
    const sorted = unsent.toSorted((left, right) => left - right);
    const at = (share: number) => Math.round((sorted[Math.floor(share * (sorted.length - 1))] ?? 0) / 1024);
    return { ...counts, unsentKiB: { p10: at(0.1), p50: at(0.5), max: at(1) } } as ReturnType<typeof readServerWrites>;
}

if (import.meta.main) {
    for (const file of process.argv.slice(2)) {
        console.log(file.split('/').slice(-2).join('/'));
        console.table(readServerWrites(file));
    }
}
