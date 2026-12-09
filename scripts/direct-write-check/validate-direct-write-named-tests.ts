import { ts } from 'ts-morph';

const TEST_TREES = /^(?:packages\/tests\/|apps\/[^/]+\/test\/)/u;
const TEST_CALLS = new Set(['it', 'test']);
const SUITE_CALLS = new Set(['describe', 'suite']);
const REFUSED_SUITE_MODIFIERS = ['skip', 'todo', 'only'];
/** A test expected to fail, or run only on a condition, pins nothing; a suite may gate on its environment. */
const REFUSED_TEST_MODIFIERS = [...REFUSED_SUITE_MODIFIERS, 'fails', 'skipIf', 'runIf'];

/** A test the registry names by its file and its title. */
export interface DirectWriteNamedTest {
    readonly path: string;
    readonly name: string;
}

/** One named test and the label that opens each issue about it. */
export interface DirectWriteLabelledTest {
    readonly label: string;
    readonly test: DirectWriteNamedTest;
}

/**
 * Each test must be a call `it(`, `test(`, `it.each(…)(` or `test.each(…)(` whose first argument is the named title as
 * a literal, in a file under `packages/tests/` or `apps/<app>/test/`, neither marked skip, todo, only, fails, skipIf or
 * runIf nor inside a describe marked skip, todo or only. An exception's met conditions and a departure's pinning tests
 * share this one reading. `texts` maps each path to its text, undefined when it cannot be read. Returns every issue.
 */
export function validateDirectWriteNamedTests(
    namedTests: readonly DirectWriteLabelledTest[],
    texts: ReadonlyMap<string, string | undefined>
): readonly string[] {
    const sources = new Map<string, ts.SourceFile>();
    return namedTests.flatMap(({ label, test }) => {
        if (!TEST_TREES.test(test.path)) {
            return [`${label} names ${test.path}, which is not under packages/tests/ or apps/*/test/`];
        }
        const text = texts.get(test.path);
        if (text === undefined) {
            return [`${label} names ${test.path}, which cannot be read`];
        }
        const sourceFile = sources.get(test.path) ?? ts.createSourceFile(test.path, text, ts.ScriptTarget.Latest, true);
        sources.set(test.path, sourceFile);
        return validateNamedTest(label, test, sourceFile);
    });
}

function validateNamedTest(label: string, test: DirectWriteNamedTest, sourceFile: ts.SourceFile): readonly string[] {
    const calls = findTitledTestCalls(sourceFile, test.name);
    if (calls.length === 0) {
        return [`${label}: ${test.path} holds no test "${test.name}"`];
    }
    const refused = calls.map(toRefusedModifier);
    return refused.includes(undefined)
        ? []
        : [`${label}: the test "${test.name}" in ${test.path} is marked ${refused[0]}`];
}

/** Every `it` or `test` call, through `.each(…)` and any modifier, whose first argument is the title literal. */
function findTitledTestCalls(sourceFile: ts.SourceFile, title: string): readonly ts.CallExpression[] {
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && isTitled(node, title) && TEST_CALLS.has(toCallChain(node.expression)[0] ?? '')) {
            calls.push(node);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return calls;
}

function isTitled(call: ts.CallExpression, title: string): boolean {
    const [first] = call.arguments;
    return first !== undefined &&
        (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) &&
        first.text === title;
}

/** A refused modifier on the test call or on a suite around it; undefined when the test runs. */
function toRefusedModifier(call: ts.CallExpression): string | undefined {
    for (let node: ts.Node | undefined = call; node !== undefined; node = node.parent) {
        if (!ts.isCallExpression(node)) {
            continue;
        }
        const chain = toCallChain(node.expression);
        const modifiers = node === call
            ? REFUSED_TEST_MODIFIERS
            : SUITE_CALLS.has(chain[0] ?? '')
            ? REFUSED_SUITE_MODIFIERS
            : [];
        const refused = modifiers.find((modifier) => chain.includes(modifier));
        if (refused !== undefined) {
            return refused;
        }
    }
    return undefined;
}

/** `it.skip.each(rows)` reads as ['it', 'skip', 'each']; a call's own arguments are not part of its chain. */
function toCallChain(expression: ts.Expression): readonly string[] {
    if (ts.isIdentifier(expression)) {
        return [expression.text];
    }
    if (ts.isPropertyAccessExpression(expression)) {
        return [...toCallChain(expression.expression), expression.name.text];
    }
    return ts.isCallExpression(expression) ? toCallChain(expression.expression) : [];
}
