/**
 * What `@js-temporal/polyfill` calls of `jsbi`, on the browser's own BigInt. Page builds take this module in place of
 * `jsbi` (`page-bundle-alias.ts`), so the names are the ones `jsbi` gives its functions.
 */
const nativeBigIntJsbi = {
    BigInt: (value: string | number | bigint | boolean): bigint => BigInt(value),
    toNumber: (value: bigint): number => Number(value),
    unaryMinus: (value: bigint): bigint => -value,
    add: (left: bigint, right: bigint): bigint => left + right,
    subtract: (left: bigint, right: bigint): bigint => left - right,
    multiply: (left: bigint, right: bigint): bigint => left * right,
    divide: (left: bigint, right: bigint): bigint => left / right,
    remainder: (left: bigint, right: bigint): bigint => left % right,
    equal: (left: bigint, right: bigint): boolean => left === right,
    lessThan: (left: bigint, right: bigint): boolean => left < right,
    lessThanOrEqual: (left: bigint, right: bigint): boolean => left <= right,
    greaterThan: (left: bigint, right: bigint): boolean => left > right,
    greaterThanOrEqual: (left: bigint, right: bigint): boolean => left >= right
};

export default nativeBigIntJsbi;
