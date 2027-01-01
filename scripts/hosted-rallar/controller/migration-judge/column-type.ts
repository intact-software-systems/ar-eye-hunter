import { toDepthChange } from './read-sql-parts.ts';
import type { SqlStatement } from './read-sql-statements.ts';

export interface ColumnDefinition {
    /** Undefined for a type that is not one of PostgreSQL's own; such a type can have rules. */
    readonly type: string | undefined;
    /** What stands after the type. */
    readonly rest: SqlStatement;
}

const BUILT_IN_TYPE = new RegExp(
    '^(?:(?:CHARACTER VARYING|VARCHAR|CHARACTER|CHAR|NUMERIC|DECIMAL)(?: \\( \\d+(?: , \\d+)? \\))?' +
        '|(?:TIMESTAMPTZ|TIMESTAMP|TIME)(?: \\( \\d \\))?(?: (?:WITH|WITHOUT) TIME ZONE)?' +
        '|DOUBLE PRECISION|TEXT|BIGSERIAL|SMALLSERIAL|SERIAL|BIGINT|INTEGER|INT|SMALLINT|BOOLEAN|REAL|UUID|JSONB|JSON|DATE|INTERVAL|BYTEA)' +
        '(?: \\[ (?:\\d+ )?\\])*(?= |$)',
    'u'
);
const WORDS_AFTER_A_TYPE = new Set([
    'NULL',
    'NOT',
    'DEFAULT',
    'COLLATE',
    'CONSTRAINT',
    'CHECK',
    'UNIQUE',
    'PRIMARY',
    'REFERENCES',
    'GENERATED'
]);

export function toColumnDefinition(parts: SqlStatement): ColumnDefinition {
    const type = BUILT_IN_TYPE.exec(parts.join(' '))?.[0];
    return { type, rest: type === undefined ? parts : parts.slice(type.split(' ').length) };
}

/** What is wrong, for the build before, with a new column of a table it writes. Undefined when nothing is. */
export function findNewColumnBreak(parts: SqlStatement): string | undefined {
    const { type, rest } = toColumnDefinition(parts);
    if (type === undefined) {
        return 'adds a column of a type that is not built in';
    }
    let hasDefault = type.endsWith('SERIAL');
    let isRequired = false;
    for (let index = 0; index < rest.length;) {
        const end = findEndOfClause(rest, index);
        const clause = rest.slice(index, end);
        if (clause[0] === 'DEFAULT') {
            hasDefault = !clause.includes('NULL');
        }
        else if (clause.join(' ') === 'NOT NULL') {
            isRequired = true;
        }
        else if (clause[0] !== 'COLLATE' && clause.join(' ') !== 'NULL') {
            return 'adds a column with a rule of its own';
        }
        index = end;
    }
    return isRequired && !hasDefault ? 'adds a required column without a default' : undefined;
}

/** NULL after NOT or DEFAULT belongs to that word. */
function findEndOfClause(parts: SqlStatement, start: number): number {
    const first = parts[start] === 'NOT' || parts[start] === 'DEFAULT' ? start + 2 : start + 1;
    let depth = toDepthChange(parts[first - 1] ?? '');
    for (let index = first; index < parts.length; index += 1) {
        if (depth === 0 && WORDS_AFTER_A_TYPE.has(parts[index]!)) {
            return index;
        }
        depth += toDepthChange(parts[index]!);
    }
    return parts.length;
}

/**
 * Only text can hold more without a notice: a wider number reaches the code in another form, such as a bigint as text. A
 * type that the earlier migrations do not tell counts as no.
 */
export function isTextWidened(earlier: string | undefined, later: string | undefined): boolean {
    const [earlierLength, laterLength] = [toTextLength(earlier), toTextLength(later)];
    return earlierLength !== undefined && laterLength !== undefined && laterLength >= earlierLength;
}

function toTextLength(type: string | undefined): number | undefined {
    const match = /^(?:TEXT|(?:VARCHAR|CHARACTER VARYING)(?: \( (\d+) \))?)$/u.exec(type ?? '');
    return match === null ? undefined : Number(match[1] ?? Infinity);
}
