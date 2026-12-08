import { Either } from '../../packages/shared/resilience/Either.ts';
import { hasConcreteText, hasMeaningfulText } from '../test-structure-coupling-interaction-requirement.mjs';
import { isIsoDate, validateUniqueIdentities } from './validate-direct-write-approval.mjs';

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

function decodeStoreDepartures(store: unknown): Either<readonly string[], readonly DirectWriteDeparture[]> {
    const listed = typeof store === 'object' && store !== null ? Reflect.get(store, 'departures') : undefined;
    if (typeof store !== 'object' || store === null || listed === undefined) {
        return Either.ofRight([]);
    }
    const storeId = String(Reflect.get(store, 'id'));
    if (!Array.isArray(listed)) {
        return Either.ofLeft([`stores ${storeId}: departures must be a list`]);
    }
    if (listed.length > 0 && Reflect.get(Reflect.get(store, 'review') ?? {}, 'state') !== 'approved') {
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
