import type { SqlStatement } from './read-sql-statements.ts';

export interface SqlName {
    /** As PostgreSQL stores it, without the schema `public`. */
    readonly name: string;
    /** The index after the name. */
    readonly next: number;
}

/** Reads the name at an index, after any of the words that may stand before it. */
export function readSqlName(parts: SqlStatement, start: number, ...skippedWords: readonly string[]): SqlName {
    let index = start;
    while (skippedWords.includes(parts[index] ?? '')) {
        index += 1;
    }
    const names = [toStoredName(parts[index] ?? '')];
    while (parts[index + 1] === '.') {
        index += 2;
        names.push(toStoredName(parts[index] ?? ''));
    }
    return { name: (names.length > 1 && names[0] === 'public' ? names.slice(1) : names).join('.'), next: index + 1 };
}

/** Splits at the commas that stand outside of every parenthesis. */
export function splitAtCommas(parts: SqlStatement): readonly SqlStatement[] {
    const split: string[][] = [[]];
    let depth = 0;
    for (const part of parts) {
        depth += toDepthChange(part);
        if (part === ',' && depth === 0) {
            split.push([]);
        }
        else {
            split.at(-1)!.push(part);
        }
    }
    return split;
}

/** The index of the parenthesis that closes the one at the start, or -1. */
export function findClosingParenthesis(parts: SqlStatement, start: number): number {
    let depth = 0;
    return parts.findIndex((part, index) => {
        depth += index < start ? 0 : toDepthChange(part);
        return index >= start && depth === 0;
    });
}

export function toDepthChange(part: string): number {
    return part === '(' ? 1 : part === ')' ? -1 : 0;
}

function toStoredName(part: string): string {
    return part.startsWith('"') ? part.slice(1, -1).replaceAll('""', '"') : part.toLowerCase();
}
