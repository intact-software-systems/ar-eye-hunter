/**
 * For each method of the product that the page observes. One that was renamed would be watched under a name that nobody
 * calls, and every figure of it would read zero.
 */
export function assertMethods(owner: string, prototype: object, names: readonly string[]): void {
    const missing = names.filter((name) => typeof Reflect.get(prototype, name) !== 'function');
    if (missing.length > 0) {
        throw new Error(`The product's ${owner} has no ${missing.join(', ')}`);
    }
}
