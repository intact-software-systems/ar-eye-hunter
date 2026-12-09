import { ts } from 'ts-morph';

import { DIRECT_WRITE_DOCTRINE_PATH, type DirectWriteDeparture } from './decode-direct-write-departures.ts';
import { validateDirectWriteNamedTests } from './validate-direct-write-named-tests.ts';

/** The files the departures name, each once, sorted: the doctrine, every code file and every test file. */
export function toDirectWriteDepartureTextPaths(departures: readonly DirectWriteDeparture[]): readonly string[] {
    if (departures.length === 0) {
        return [];
    }
    const paths = departures.flatMap((departure) => [
        ...departure.code.map(toCodePath),
        ...departure.tests.map((test) => test.path)
    ]);
    return [...new Set([DIRECT_WRITE_DOCTRINE_PATH, ...paths])].toSorted();
}

/**
 * Holds each departure to the source: its rule is quoted from the doctrine, its code declares every symbol it names,
 * and its tests run, read as an exception's met condition reads them. A symbol or test that is gone is code that moved
 * without its entry. `texts` maps each path to its text, undefined when it cannot be read. Returns every issue.
 */
export function validateDirectWriteDepartures(
    departures: readonly DirectWriteDeparture[],
    texts: ReadonlyMap<string, string | undefined>
): readonly string[] {
    const doctrine = texts.get(DIRECT_WRITE_DOCTRINE_PATH);
    const sources = new Map<string, ts.SourceFile>();
    const namedTests = departures.flatMap((departure) =>
        departure.tests.map((test) => ({ label: `departures ${departure.id}`, test }))
    );
    return [
        ...(doctrine === undefined && departures.length > 0
            ? [`departures: ${DIRECT_WRITE_DOCTRINE_PATH}, whose rules they quote, cannot be read`]
            : []),
        ...departures.flatMap((departure) => [
            ...validateQuotedRule(departure, doctrine),
            ...departure.code.flatMap((reference) => validateCodeReference(departure.id, reference, { texts, sources }))
        ]),
        ...validateDirectWriteNamedTests(namedTests, texts)
    ];
}

/** A rule quoted from a doctrine that cannot be read is reported once, as the unreadable doctrine. */
function validateQuotedRule(departure: DirectWriteDeparture, doctrine: string | undefined): readonly string[] {
    return doctrine === undefined || toProse(doctrine).includes(toProse(departure.rule))
        ? []
        : [`departures ${departure.id}: rule must quote, word for word, the rule it departs from in ${DIRECT_WRITE_DOCTRINE_PATH}`];
}

interface DepartureSources {
    readonly texts: ReadonlyMap<string, string | undefined>;
    /** Each code file parsed once, however many references name it. */
    readonly sources: Map<string, ts.SourceFile>;
}

function validateCodeReference(departureId: string, reference: string, read: DepartureSources): readonly string[] {
    const codePath = toCodePath(reference);
    const text = read.texts.get(codePath);
    if (text === undefined) {
        return [`departures ${departureId}: code ${reference} names ${codePath}, which cannot be read`];
    }
    const sourceFile = read.sources.get(codePath) ?? ts.createSourceFile(codePath, text, ts.ScriptTarget.Latest, true);
    read.sources.set(codePath, sourceFile);
    const [owner, member] = reference.slice(codePath.length + 1).split('.');
    return isDeclared(sourceFile.statements, owner!, member)
        ? []
        : [`departures ${departureId}: code ${reference} is not declared in ${codePath}; the code moved without its entry`];
}

/** A top-level declaration named `owner`, and with `member`, a member of that class or namespace so named. */
function isDeclared(statements: ts.NodeArray<ts.Statement>, owner: string, member: string | undefined): boolean {
    const declarations = statements.filter((statement) => toDeclaredNames(statement).includes(owner));
    if (member === undefined) {
        return declarations.length > 0;
    }
    return declarations.some((declaration) => {
        if (ts.isClassDeclaration(declaration)) {
            return declaration.members.some((classMember) => classMember.name?.getText() === member);
        }
        return ts.isModuleDeclaration(declaration) && declaration.body !== undefined &&
            ts.isModuleBlock(declaration.body) &&
            declaration.body.statements.some((statement) => toDeclaredNames(statement).includes(member));
    });
}

function toDeclaredNames(statement: ts.Statement): readonly string[] {
    if (ts.isVariableStatement(statement)) {
        return statement.declarationList.declarations.map((declaration) => declaration.name.getText());
    }
    const named = ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement);
    return named && statement.name !== undefined ? [statement.name.getText()] : [];
}

function toCodePath(reference: string): string {
    return reference.split('#')[0]!;
}

/** Markdown wraps its lines, so a quote is compared with its whitespace runs folded to one space. */
function toProse(text: string): string {
    return text.replaceAll(/\s+/gu, ' ').trim();
}
