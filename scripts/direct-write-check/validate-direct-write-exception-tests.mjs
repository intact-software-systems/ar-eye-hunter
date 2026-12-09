import { validateDirectWriteNamedTests } from './validate-direct-write-named-tests.ts';

/** The test files the met conditions of every exception name, each once, sorted. */
export function toDirectWriteExceptionTestPaths(registry) {
    const paths = toMetConditionTests(registry).map(({ test }) => test.path);
    return [...new Set(paths)].toSorted();
}

/**
 * Each test a met condition names must resolve as `validateDirectWriteNamedTests` reads a named test. `texts` maps each
 * path to its text, undefined when it cannot be read. Returns every issue and never throws.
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

function toMetConditionTests(registry) {
    const stores = Array.isArray(registry.stores) ? registry.stores : [];
    return stores.flatMap((store) => Array.isArray(store?.exceptions) ? store.exceptions : [])
        .flatMap((exception) =>
            (Array.isArray(exception?.conditions) ? exception.conditions : [])
                .filter((condition) => condition?.state === 'met' && Array.isArray(condition.tests))
                .flatMap((condition) => condition.tests.map((test) => ({ exception, condition, test })))
        );
}
