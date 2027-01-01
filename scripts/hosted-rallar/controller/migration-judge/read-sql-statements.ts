/**
 * One statement as its parts, in one spelling: a word in capitals, a quoted name as `"name"`, any text as `''`, every other
 * character by itself. So a part with a quote in front is never a word of SQL.
 */
export type SqlStatement = readonly string[];

export interface SqlText {
    readonly statements: readonly SqlStatement[];
    /** What stands after the `--` of each line comment. */
    readonly comments: readonly string[];
}

interface SqlPart {
    readonly kind: 'space' | 'comment' | 'text' | 'name' | 'word' | 'symbol';
    readonly text: string;
}

const ESCAPED = String.raw`'(?:[^'\\]|\\[\s\S]|'')*'`;
/** A text goes on in the quotes after a line end, with only spaces and line comments between, and keeps its escapes there. */
const ESCAPED_TEXT = new RegExp(
    String
        .raw`[eE]${ESCAPED}(?:(?:[ \t\f\v]|--[^\n\r]*(?=[\n\r]))*[\n\r](?:[ \t\n\r\f\v]|--[^\n\r]*(?=[\n\r]))*${ESCAPED})*`,
    'y'
);

const PARTS: readonly (readonly [kind: SqlPart['kind'], pattern: RegExp])[] = [
    ['space', /[ \t\n\r\f\v]+/y],
    // PostgreSQL also ends a comment at a carriage return.
    ['comment', /--[^\n\r]*/y],
    ['text', ESCAPED_TEXT],
    ['text', /'(?:[^']|'')*'/y],
    ['text', /\$((?:[A-Za-z_]\w*)?)\$[\s\S]*?\$\1\$/y],
    ['name', /"(?:[^"]|"")+"/y],
    ['word', /[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*/y],
    ['word', /\d[\w.]*/y],
    ['symbol', /::|[-+*/<>=~!@#%^&|?(),.;:[\]{}]/y]
];

/** Returns undefined when the end of a text, a quoted name or a comment is missing, or a character has no place in SQL. */
export function toSqlText(sql: string): SqlText | undefined {
    const statements: string[][] = [[]];
    const comments: string[] = [];
    for (let index = 0; index < sql.length;) {
        if (sql.startsWith('/*', index)) {
            const end = findBlockCommentEnd(sql, index);
            if (end === undefined) {
                return undefined;
            }
            index = end;
            continue;
        }
        const part = readPart(sql, index);
        if (part === undefined) {
            return undefined;
        }
        index += part.text.length;
        if (part.kind === 'comment') {
            comments.push(part.text.slice(2).trim());
        }
        else if (part.text === ';') {
            statements.push([]);
        }
        else if (part.kind !== 'space') {
            statements.at(-1)!.push(toOneSpelling(part.kind, part.text));
        }
    }
    return { statements: statements.filter((statement) => statement.length > 0), comments };
}

function readPart(sql: string, index: number): SqlPart | undefined {
    // U&"..." spells a name with codes, which this does not decode.
    if (/^U&["']/iu.test(sql.slice(index, index + 3))) {
        return undefined;
    }
    for (const [kind, pattern] of PARTS) {
        pattern.lastIndex = index;
        const text = pattern.exec(sql)?.[0];
        if (text !== undefined) {
            return { kind, text };
        }
    }
    return undefined;
}

function toOneSpelling(kind: SqlPart['kind'], text: string): string {
    if (kind === 'word') {
        return text.toUpperCase();
    }
    return kind === 'text' ? '\'\'' : text;
}

/** A block comment may hold another one. */
function findBlockCommentEnd(sql: string, start: number): number | undefined {
    const marks = /\/\*|\*\//g;
    marks.lastIndex = start;
    let depth = 0;
    for (let mark = marks.exec(sql); mark !== null; mark = marks.exec(sql)) {
        depth += mark[0] === '/*' ? 1 : -1;
        if (depth === 0) {
            return marks.lastIndex;
        }
    }
    return undefined;
}
