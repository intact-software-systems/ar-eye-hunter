import { ts } from 'ts-morph';

const TEST_TREES = /^(?:packages\/tests\/|apps\/[^/]+\/test\/)/u;
const TEST_CALLS = new Set(['it', 'test']);
const SUITE_CALLS = new Set(['describe', 'suite']);
const REFUSED_SUITE_MODIFIERS = ['skip', 'todo', 'only'];
/** A test expected to fail, or run only on a condition, does not pin a condition; a suite may gate on its environment. */
const REFUSED_TEST_MODIFIERS = [...REFUSED_SUITE_MODIFIERS, 'fails', 'skipIf', 'runIf'];

/** The test files the met conditions of every exception name, each once, sorted. */
export function toDirectWriteExceptionTestPaths(registry) {
    const paths = toMetConditionTests(registry).map(({ test }) => test.path);
    return [...new Set(paths)].toSorted();
}

/**
 * Each test a met condition names must be a call `it(`, `test(`, `it.each(…)(` or `test.each(…)(` whose first argument
 * is the named title as a literal, in a file under `packages/tests/` or `apps/<app>/test/`, neither marked skip, todo,
 * only, fails, skipIf or runIf nor inside a describe marked skip, todo or only. `texts` maps each path to its text, undefined when it cannot be read.
 * Returns every issue and never throws.
 */
export function validateDirectWriteExceptionTests(registry, texts) {
    return validateDirectWriteNamedTests(
        toMetConditionTests(registry).map(({ exception, condition, test }) => ({
            label: `exceptions ${exception.id}: condition ${condition.id}`,
            test
        })),
        texts
    );
}

/**
 * Resolves each `{ label, test }` as `validateDirectWriteExceptionTests` resolves a met condition's test, the label
 * opening each issue: the exceptions' conditions and the departures' pinning tests share this one reading.
 */
export function validateDirectWriteNamedTests(namedTests, texts) {
    const sources = new Map();
    return namedTests.flatMap(({ label, test }) => {
        if (!TEST_TREES.test(test.path)) {
            return [`${label} names ${test.path}, which is not under packages/tests/ or apps/*/test/`];
        }
        const text = texts.get(test.path);
        if (text === undefined) {
            return [`${label} names ${test.path}, which cannot be read`];
        }
        if (!sources.has(test.path)) {
            sources.set(test.path, ts.createSourceFile(test.path, text, ts.ScriptTarget.Latest, true));
        }
        return validateNamedTest(label, test, sources.get(test.path));
    });
}

function toMetConditionTests(registry) {
    const stores = Array.isArray(registry.stores) ? registry.stores : [];
    return stores.flatMap((store) => Array.isArray(store?.exceptions) ? store.exceptions : [])
        .flatMap((exception) =>
            (Array.isArray(exception?.conditions) ? exception.conditions : [])
                .filter((condition) => condition?.state === 'met' && Array.isArray(condition.tests))
                .flatMap((condition) => condition.tests.map((test) => ({ exception, condition, test })))
        );
}

function validateNamedTest(label, test, sourceFile) {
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
function findTitledTestCalls(sourceFile, title) {
    const calls = [];
    const visit = (node) => {
        if (ts.isCallExpression(node) && isTitled(node, title) && TEST_CALLS.has(toCallChain(node.expression)[0])) {
            calls.push(node);
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return calls;
}

function isTitled(call, title) {
    const [first] = call.arguments;
    return first !== undefined &&
        (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)) &&
        first.text === title;
}

/** A refused modifier on the test call or on a suite around it; undefined when the test runs. */
function toRefusedModifier(call) {
    for (let node = call; node !== undefined; node = node.parent) {
        if (!ts.isCallExpression(node)) {
            continue;
        }
        const chain = toCallChain(node.expression);
        const modifiers = node === call
            ? REFUSED_TEST_MODIFIERS
            : SUITE_CALLS.has(chain[0])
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
function toCallChain(expression) {
    if (ts.isIdentifier(expression)) {
        return [expression.text];
    }
    if (ts.isPropertyAccessExpression(expression)) {
        return [...toCallChain(expression.expression), expression.name.text];
    }
    return ts.isCallExpression(expression) ? toCallChain(expression.expression) : [];
}
