import { findNewColumnBreak, isTextWidened, toColumnDefinition } from './column-type.ts';
import { isNewInDatabase, noteColumnTypes, toDatabaseShape, type DatabaseShape } from './database-shape.ts';
import { findClosingParenthesis, readSqlName, splitAtCommas } from './read-sql-parts.ts';
import { toSqlText, type SqlStatement } from './read-sql-statements.ts';

export interface MigrationJudgement {
    /** What the build before the migration may not stand, in words; empty when it notices nothing. */
    readonly breaks: readonly string[];
    /**
     * The pull requests the migration names as those since which every build works with it. Empty when it names none, or when
     * nobody can tell where its statements end.
     */
    readonly worksSince: readonly number[];
    /** Comments that look like such a line and are not in its form, so they count for nothing. */
    readonly misspelledReasons: readonly string[];
}

export const WORKS_SINCE_FORM = '-- Works with every build since #<pull request>: <why>';
const WORKS_SINCE = /^Works with every build since #(\d+): \S/u;
const LIKE_WORKS_SINCE = /^(?=.*(?:#|\bsince\b)).*\bworks? with\b.*\bbuilds?\b/iu;

/** Judges one migration for the builds before it. `earlierSql` are the migrations that ran before it, in their order. */
export function judgeMigration(sql: string, earlierSql: readonly string[]): MigrationJudgement {
    const text = toSqlText(sql);
    if (text === undefined) {
        return {
            breaks: ['holds text whose end or form this check cannot tell'],
            worksSince: [],
            misspelledReasons: []
        };
    }
    const shape = toDatabaseShape(earlierSql);
    const breaks = text.statements.flatMap((statement) => {
        const found = findStatementBreaks(statement, shape);
        noteColumnTypes(shape, statement);
        return found;
    });
    const worksSince = text.comments.flatMap((comment) => WORKS_SINCE.exec(comment)?.[1] ?? []).map(Number);
    // A quoted name may hold a line end, and the callers print one line for each.
    return {
        breaks: [...new Set(breaks.map((text) => text.replaceAll(/\s+/gu, ' ')))],
        worksSince,
        misspelledReasons: text.comments.filter((comment) =>
            LIKE_WORKS_SINCE.test(comment) && !WORKS_SINCE.test(comment)
        )
    };
}

function findStatementBreaks(statement: SqlStatement, shape: DatabaseShape): readonly string[] {
    const text = statement.join(' ');
    if (
        /^(?:CREATE SEQUENCE|CREATE STATISTICS|ANALYZE|COMMENT ON) ?/u.test(text) ||
        /^ALTER SEQUENCE [^ ]+(?: \. [^ ]+)? CACHE \d+$/u.test(text)
    ) {
        return [];
    }
    if (/^CREATE (?:UNLOGGED )?TABLE /u.test(text)) {
        return findNewTableBreaks(statement, shape);
    }
    if (/^CREATE (?:UNIQUE )?INDEX /u.test(text)) {
        return findNewIndexBreaks(statement, shape);
    }
    if (text.startsWith('ALTER TABLE ')) {
        return findTableChangeBreaks(statement, shape);
    }
    if (text.startsWith('UPDATE ')) {
        return fillsOnlyNewColumns(statement, shape) ? [] : ['rewrites rows'];
    }
    return [toBreakOfOtherStatement(statement)];
}

function toBreakOfOtherStatement(statement: SqlStatement): string {
    const beginning = statement.join(' ').slice(0, 80);
    switch (statement[0]) {
        case 'DROP':
            return `removes something: ${beginning}`;
        case 'INSERT':
        case 'DELETE':
        case 'TRUNCATE':
        case 'MERGE':
            return 'adds or removes rows';
        default:
            return `has a statement that this check cannot judge: ${beginning}`;
    }
}

function findNewTableBreaks(statement: SqlStatement, { added, ...shape }: DatabaseShape): readonly string[] {
    const { name, next } = readSqlName(statement, statement.indexOf('TABLE') + 1, 'IF', 'NOT', 'EXISTS');
    if (statement[next] !== '(' || findClosingParenthesis(statement, next) !== statement.length - 1) {
        return ['creates a table that is more than its own list of columns, such as a part of another table'];
    }
    if (isNewInDatabase({ added, ...shape }, name, statement)) {
        added.add(name);
    }
    return findReferenceBreaks(statement, added);
}

/** A row that refers to another table stops the build before from deleting what it refers to. */
function findReferenceBreaks(parts: SqlStatement, added: ReadonlySet<string>): readonly string[] {
    return parts.flatMap((part, index) => {
        const referred = readSqlName(parts, index + 1).name;
        return part === 'REFERENCES' && !added.has(referred)
            ? [`refers to ${referred}, which the build before may delete from`]
            : [];
    });
}

function findNewIndexBreaks(statement: SqlStatement, { added }: DatabaseShape): readonly string[] {
    const { name } = readSqlName(statement, statement.indexOf('ON') + 1, 'ONLY');
    if (added.has(name)) {
        return [];
    }
    return [
        ...(statement[1] === 'UNIQUE'
            ? [`adds a unique index on ${name}, which rows of the build before can break`]
            : []),
        ...(statement.some((part) => part === '::' || part === 'CAST')
            ? [`adds an index on ${name} with a cast that can fail`]
            : []),
        ...(statement.some(isCalculation) ? [`adds an index on ${name} with a calculation that can fail`] : [])
    ];
}

/** Such as a division by zero or a number that gets too large. An arrow into a JSON value, `~*` and a negative number do not fail. */
function isCalculation(part: string, index: number, parts: SqlStatement): boolean {
    const [before = '', after = ''] = [parts[index - 1], parts[index + 1]];
    if (part === '-') {
        return after !== '>' && !(/^\d/u.test(after) && /^[-+*/<>=~!@#%^&|?(,]$/u.test(before));
    }
    return /^[+*/%^]$/u.test(part) && !(part === '*' && before === '~');
}

function findTableChangeBreaks(statement: SqlStatement, shape: DatabaseShape): readonly string[] {
    const { name: table, next } = readSqlName(statement, 2, 'IF', 'EXISTS', 'ONLY');
    return splitAtCommas(statement.slice(next)).flatMap((change) => {
        if (shape.added.has(table) && (change[0] === 'ADD' || change[0] === 'ALTER')) {
            return findReferenceBreaks(change, shape.added);
        }
        const found = findColumnChangeBreak(change, { table, shape });
        return found === undefined ? [] : [`${found} (${table})`];
    });
}

function findColumnChangeBreak(
    change: SqlStatement,
    { table, shape }: { readonly table: string; readonly shape: DatabaseShape; }
): string | undefined {
    const text = change.join(' ');
    if (/^ADD (?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|EXCLUDE) /u.test(text)) {
        return 'adds a rule that rows of the build before can break';
    }
    const column = readSqlName(change, 1, 'COLUMN', 'IF', 'NOT', 'EXISTS');
    const definition = change.slice(column.next);
    switch (change[0]) {
        case 'ADD':
            if (isNewInDatabase(shape, column.name, change)) {
                shape.added.add(`${table}.${column.name}`);
            }
            return findNewColumnBreak(definition);
        case 'DROP':
            return `removes something: ${text}`;
        case 'RENAME':
            return `renames something: ${text}`;
        case 'ALTER':
            return findColumnAlterationBreak(definition, shape.columnTypes.get(`${table}.${column.name}`));
        default:
            return `changes a table in a way that this check cannot judge: ${text}`;
    }
}

function findColumnAlterationBreak(alteration: SqlStatement, earlierType: string | undefined): string | undefined {
    const text = alteration.join(' ');
    if (text === 'SET NOT NULL') {
        return 'makes a column required';
    }
    const typeStart = /^(?:SET DATA )?TYPE /u.exec(text)?.[0].trim().split(' ').length;
    if (typeStart === undefined) {
        return `changes a column in a way that this check cannot judge: ${text}`;
    }
    const { type, rest } = toColumnDefinition(alteration.slice(typeStart));
    return rest.length === 0 && isTextWidened(earlierType, type)
        ? undefined
        : `changes a type to one that is not known to be wider text: ${text}`;
}

/** Each comma outside of parentheses must begin another new column, so a second table after FROM counts as no. */
function fillsOnlyNewColumns(statement: SqlStatement, { added }: DatabaseShape): boolean {
    const { name: table } = readSqlName(statement, 1, 'ONLY');
    const set = statement.indexOf('SET');
    return set > 0 &&
        splitAtCommas(statement.slice(set + 1)).every((assignment) =>
            assignment[1] === '=' && added.has(`${table}.${readSqlName(assignment, 0).name}`)
        );
}
