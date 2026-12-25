export function toExclusivePrefixEnd(prefix: string): string {
    if (prefix.length === 0) {
        throw new Error('Runtime state prefix must not be empty.');
    }

    const lastIndex = prefix.length - 1;
    const lastCode = prefix.charCodeAt(lastIndex);
    if (lastCode >= 0xffff) {
        throw new Error(`Runtime state prefix has no safe upper bound: ${prefix}`);
    }
    return `${prefix.slice(0, lastIndex)}${String.fromCharCode(lastCode + 1)}`;
}

export interface ReversedKeySuffixBounds {
    readonly reversedSuffix: string;
    readonly reversedSuffixEnd: string;
}

/** The range of `reverse(store_key)` that holds every key ending with the suffix, the end exclusive. */
export function toReversedKeySuffixBounds(keySuffix: string): ReversedKeySuffixBounds {
    const reversedSuffix = toReversedKey(keySuffix);
    return { reversedSuffix, reversedSuffixEnd: toExclusivePrefixEnd(reversedSuffix) };
}

/** Code-point order, as Postgres `reverse()` reverses characters, never UTF-16 units. */
function toReversedKey(key: string): string {
    return Array.from(key).reverse().join('');
}

export function toPgDate(timestamp: number): Date {
    if (!Number.isFinite(timestamp)) {
        throw new Error('expireAtTimestamp must be a finite number');
    }

    return new Date(timestamp);
}
