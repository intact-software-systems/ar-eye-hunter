import { toColumnDefinition } from './column-type.ts';
import { findClosingParenthesis, readSqlName, splitAtCommas } from './read-sql-parts.ts';
import { toSqlText, type SqlStatement } from './read-sql-statements.ts';

/** What the migrations before one of them made, as far as the judge needs it. */
export interface DatabaseShape {
    /** Keyed by `table.column`. */
    readonly columnTypes: Map<string, string | undefined>;
    readonly earlierText: string;
    /** Tables and `table.column`s that the migration itself makes, so no earlier build knows them. */
    readonly added: Set<string>;
}

export function toDatabaseShape(earlierSql: readonly string[]): DatabaseShape {
    const shape: DatabaseShape = {
        columnTypes: new Map(),
        earlierText: earlierSql.join('\n').toLowerCase(),
        added: new Set()
    };
    for (const sql of earlierSql) {
        const text = toSqlText(sql);
        if (text === undefined) {
            shape.columnTypes.clear();
        }
        text?.statements.forEach((statement) => noteColumnTypes(shape, statement));
    }
    return shape;
}

/** With IF NOT EXISTS a thing counts as new only when no earlier migration holds its name anywhere. */
export function isNewInDatabase(shape: DatabaseShape, name: string, statement: SqlStatement): boolean {
    return !statement.join(' ').includes('IF NOT EXISTS') || !shape.earlierText.includes(name.toLowerCase());
}

export function noteColumnTypes({ columnTypes }: DatabaseShape, statement: SqlStatement): void {
    if (statement[0] === 'DO') {
        columnTypes.clear();
    }
    if (statement[1] !== 'TABLE') {
        return;
    }
    const { name: table, next } = readSqlName(statement, 2, 'IF', 'NOT', 'EXISTS', 'ONLY');
    if (statement[0] === 'CREATE' && statement[next] === '(') {
        for (const column of splitAtCommas(statement.slice(next + 1, findClosingParenthesis(statement, next)))) {
            noteColumnType(columnTypes, table, column);
        }
        return;
    }
    for (const change of statement[0] === 'ALTER' ? splitAtCommas(statement.slice(next)) : []) {
        const column = readSqlName(change, 1, 'COLUMN', 'IF', 'NOT', 'EXISTS');
        if (change[0] === 'ADD') {
            noteColumnType(columnTypes, table, change.slice(column.next - 1));
        }
        else if (change[0] === 'ALTER' && change.includes('TYPE')) {
            columnTypes.set(
                `${table}.${column.name}`,
                toKnownType(change.slice(change.indexOf('TYPE') + 1))
            );
        }
        else if (change[0] === 'RENAME') {
            columnTypes.clear();
        }
    }
}

/** A column that is made twice, as with IF NOT EXISTS, has either type. */
function noteColumnType(columnTypes: DatabaseShape['columnTypes'], table: string, column: SqlStatement): void {
    const key = `${table}.${readSqlName(column, 0).name}`;
    columnTypes.set(key, columnTypes.has(key) ? undefined : toKnownType(column.slice(1)));
}

/** A new type drops a sort order that the column has of its own, so the type of such a column counts as unknown. */
function toKnownType(definition: SqlStatement): string | undefined {
    const { type, rest } = toColumnDefinition(definition);
    return rest.includes('COLLATE') ? undefined : type;
}
