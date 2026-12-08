import { ts } from 'ts-morph';

import { Either } from '../../packages/shared/resilience/Either.ts';
import { hasConcreteText, hasMeaningfulText } from '../test-structure-coupling-interaction-requirement.mjs';
import { isIsoDate, validateUniqueIdentities } from './validate-direct-write-approval.mjs';
import { validateDirectWriteNamedTests } from './validate-direct-write-exception-tests.mjs';

/** The canonical service reference whose rules a departure quotes word for word. */
export const DIRECT_WRITE_DOCTRINE_PATH = '.agents/skills/rallar-code-writing/references/convergent-service-writing.md';

const NOT_A_PRECEDENT = 'not a precedent';
/** `path#symbol` or `path#Owner.member` in analysed source: under `packages/` or `apps/<app>/src/`, never a test tree. */
const CODE_REFERENCE = /^(?:packages\/|apps\/[^/]+\/src\/)[\w./-]+\.ts#[#\w$]+(?:\.[#\w$]+)?$/u;
const TEST_TREE = /^(?:packages\/tests\/|packages\/shared-test\/|apps\/[^/]+\/test\/)/u;

/** A departure from a rule of the transport admission path, as an approved store's `departures` record it. */
export interface DirectWriteDeparture {
    readonly id: string;
    /** The rule it departs from, quoted from the canonical service reference. */
    readonly rule: string;
    readonly departure: string;
    /** Each `path#symbol` that holds the departure. */
    readonly code: readonly string[];
    readonly evidence: readonly string[];
    readonly tests: readonly DirectWriteNamedTest[];
    /** The maintainer's answer, word for word. */
    readonly answer: string;
    readonly answeredOn: string;
    readonly endTrigger: string;
    readonly precedent: string;
}

export interface DirectWriteNamedTest {
    readonly path: string;
    readonly name: string;
}

/**
 * The departures each approved store of the registry block records. A store under review records none, since it is not
 * on the transport admission path. Answers every shape issue, or the departures in registry order.
 */
export function decodeDirectWriteDepartures(
    registry: unknown
): Either<readonly string[], readonly DirectWriteDeparture[]> {
    const stores = typeof registry === 'object' && registry !== null ? Reflect.get(registry, 'stores') : undefined;
    const decoded = (Array.isArray(stores) ? stores : []).map(decodeStoreDepartures);
    const departures = decoded.flatMap((store) => store.right ?? []);
    const issues = [
        ...decoded.flatMap((store) => store.left ?? []),
        ...validateUniqueIdentities('departures', departures)
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(departures);
}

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
    const doctrine = toProse(texts.get(DIRECT_WRITE_DOCTRINE_PATH) ?? '');
    const sources = new Map<string, ts.SourceFile>();
    const namedTests = departures.flatMap((departure) =>
        departure.tests.map((test) => ({ label: `departures ${departure.id}`, test }))
    );
    return [
        ...departures.flatMap((departure) => [
            ...(doctrine.includes(toProse(departure.rule))
                ? []
                : [`departures ${departure.id}: rule must quote, word for word, the rule it departs from in ${DIRECT_WRITE_DOCTRINE_PATH}`]),
            ...departure.code.flatMap((reference) => validateCodeReference(departure.id, reference, { texts, sources }))
        ]),
        ...validateDirectWriteNamedTests(namedTests, texts)
    ];
}

function decodeStoreDepartures(store: unknown): Either<readonly string[], readonly DirectWriteDeparture[]> {
    if (typeof store !== 'object' || store === null) {
        return Either.ofRight([]);
    }
    const storeId = String(Reflect.get(store, 'id'));
    const listed = Reflect.get(store, 'departures');
    if (listed === undefined || (Array.isArray(listed) && listed.length === 0)) {
        return Either.ofRight([]);
    }
    if (!Array.isArray(listed)) {
        return Either.ofLeft([`stores ${storeId}: departures must be a list`]);
    }
    if (Reflect.get(Reflect.get(store, 'review') ?? {}, 'state') !== 'approved') {
        return Either.ofLeft([
            `stores ${storeId}: only an approved store records departures from the transport admission path`
        ]);
    }
    const decoded = listed.map((departure) => decodeDeparture(departure, storeId));
    const issues = decoded.flatMap((departure) => departure.left ?? []);
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(decoded.map((departure) => departure.right!));
}

function decodeDeparture(value: unknown, storeId: string): Either<readonly string[], DirectWriteDeparture> {
    const id = typeof value === 'object' && value !== null ? Reflect.get(value, 'id') : undefined;
    if (typeof value !== 'object' || value === null || !isMeaningfulText(id)) {
        return Either.ofLeft([`stores ${storeId}: every departure needs an id`]);
    }
    const prose = decodeDepartureProse(value);
    const code = decodeDepartureCode(Reflect.get(value, 'code'));
    const tests = decodeDepartureTests(Reflect.get(value, 'tests'));
    const issues = [
        ...(id.startsWith(`${storeId}/`) && id.length > storeId.length + 1
            ? []
            : [`the id must be ${storeId}/<departure>`]),
        ...(prose.left ?? []),
        ...(code.left ?? []),
        ...(tests.left ?? [])
    ];
    return issues.length > 0
        ? Either.ofLeft(issues.map((issue) => `departures ${id}: ${issue}`))
        : Either.ofRight({ id, ...prose.right!, code: code.right!, tests: tests.right! });
}

/** Every field of a departure that is prose: the rule it quotes, what it departs by, its record, its answer and its end. */
function decodeDepartureProse(
    value: object
): Either<readonly string[], Omit<DirectWriteDeparture, 'id' | 'code' | 'tests'>> {
    const prose = {
        rule: Reflect.get(value, 'rule'),
        departure: Reflect.get(value, 'departure'),
        evidence: Reflect.get(value, 'evidence'),
        answer: Reflect.get(value, 'answer'),
        answeredOn: Reflect.get(value, 'answeredOn'),
        endTrigger: Reflect.get(value, 'endTrigger'),
        precedent: Reflect.get(value, 'precedent')
    };
    const issues = [
        ...(isConcreteText(prose.rule)
            ? []
            : [`rule must quote the rule it departs from in ${DIRECT_WRITE_DOCTRINE_PATH}`]),
        ...(isConcreteText(prose.departure) ? [] : ['departure must say what the code does that the rule does not']),
        ...(isConcreteTextList(prose.evidence) ? [] : ['evidence must list where the departure is recorded']),
        ...(isMeaningfulText(prose.answer) ? [] : ['answer must quote the maintainer\'s answer']),
        ...(isIsoDate(prose.answeredOn) ? [] : ['answeredOn must be an ISO date (YYYY-MM-DD)']),
        ...(isConcreteText(prose.endTrigger) ? [] : ['endTrigger must say what ends the departure']),
        ...(prose.precedent === NOT_A_PRECEDENT ? [] : [`precedent must read "${NOT_A_PRECEDENT}"`])
    ];
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(prose);
}

function decodeDepartureCode(code: unknown): Either<readonly string[], readonly string[]> {
    if (!Array.isArray(code) || code.length === 0) {
        return Either.ofLeft(['code must name at least one path#symbol the source declares']);
    }
    const issues = code
        .filter((reference) =>
            typeof reference !== 'string' || !CODE_REFERENCE.test(reference) || TEST_TREE.test(reference)
        )
        .map((reference) =>
            `code ${reference} must be path#symbol in a .ts file under packages/ or apps/*/src/, outside the test trees`
        );
    return issues.length > 0 ? Either.ofLeft(issues) : Either.ofRight(code);
}

function decodeDepartureTests(tests: unknown): Either<readonly string[], readonly DirectWriteNamedTest[]> {
    return Array.isArray(tests) && tests.length > 0 && tests.every(isNamedTest)
        ? Either.ofRight(tests)
        : Either.ofLeft(['tests must name at least one { path, name } test that pins the departure']);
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

function isMeaningfulText(value: unknown): value is string {
    return typeof value === 'string' && hasMeaningfulText(value);
}

function isConcreteText(value: unknown): value is string {
    return typeof value === 'string' && hasConcreteText(value);
}

function isConcreteTextList(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.length > 0 && value.every(isConcreteText);
}

function isNamedTest(test: unknown): test is DirectWriteNamedTest {
    return typeof test === 'object' && test !== null && typeof Reflect.get(test, 'path') === 'string' &&
        isMeaningfulText(Reflect.get(test, 'name'));
}
