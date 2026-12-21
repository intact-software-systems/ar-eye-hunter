import { Either } from '../../packages/shared/resilience/Either.ts';

export const STORED_ROW_SHAPE_REGISTRY_PATH = 'scripts/stored-row-shape-check/stored-row-shape-registry.json';

/** A store of browser rows, the files that decode its rows, and the constant whose change empties it. */
export interface StoredRowStore {
    readonly id: string;
    /** Repository paths: a path ending in `/` names every file below it. */
    readonly paths: readonly string[];
    /** The pattern that names the store's decoding primitives. */
    readonly primitives: string;
    /** The primitive whose arguments after the first are field lists. */
    readonly fieldListPrimitive: string;
    readonly version: Readonly<{ path: string; symbol: string; }>;
}

/** A reviewed change: the decoder at this shape reads every row of its earlier shape, for `reason`. */
export interface StoredRowShapeReview {
    /** `path#name` */
    readonly decoder: string;
    readonly shape: string;
    readonly reason: string;
}

export interface StoredRowShapeRegistry {
    readonly stores: readonly StoredRowStore[];
    readonly reviews: readonly StoredRowShapeReview[];
}

const SHAPE = /^[0-9a-f]{12}$/u;
const DECODER = /^[\w./-]+\.ts#[\w$.]+$/u;

/** The registry, or every issue that makes it unusable. */
export function decodeStoredRowShapeRegistry(value: unknown): Either<readonly string[], StoredRowShapeRegistry> {
    const stores = readArray(value, 'stores');
    const reviews = readArray(value, 'reviews');
    const issues = [
        ...(stores === null ? ['stores must be an array'] : stores.flatMap(validateStore)),
        ...(reviews === null ? ['reviews must be an array'] : reviews.flatMap(validateReview))
    ];
    if (issues.length > 0 || stores === null || reviews === null) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({
        stores: stores as readonly StoredRowStore[],
        reviews: reviews as readonly StoredRowShapeReview[]
    });
}

export function isStoredRowStorePath(store: StoredRowStore, path: string): boolean {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts') || path.endsWith('.test.ts')) {
        return false;
    }
    return store.paths.some((each) => (each.endsWith('/') ? path.startsWith(each) : path === each));
}

function validateStore(store: unknown, index: number): readonly string[] {
    const label = `stores[${index}]`;
    const version = readField(store, 'version');
    const issues = [
        ...requireText(store, 'id', label),
        ...requireText(store, 'primitives', label),
        ...requireText(store, 'fieldListPrimitive', label),
        ...requireText(version, 'path', `${label}.version`),
        ...requireText(version, 'symbol', `${label}.version`)
    ];
    const paths = readArray(store, 'paths');
    if (paths === null || paths.length === 0 || paths.some((each) => typeof each !== 'string' || each === '')) {
        issues.push(`${label}.paths must list at least one repository path`);
    }
    return issues;
}

function validateReview(review: unknown, index: number): readonly string[] {
    const label = `reviews[${index}]`;
    const issues = [...requireText(review, 'reason', label)];
    if (!DECODER.test(String(readField(review, 'decoder')))) {
        issues.push(`${label}.decoder must be path#name`);
    }
    if (!SHAPE.test(String(readField(review, 'shape')))) {
        issues.push(`${label}.shape must be the 12-digit shape the check prints`);
    }
    return issues;
}

function requireText(value: unknown, field: string, label: string): readonly string[] {
    const text = readField(value, field);
    return typeof text === 'string' && text.trim() !== '' ? [] : [`${label}.${field} must be non-empty text`];
}

function readArray(value: unknown, field: string): readonly unknown[] | null {
    const array = readField(value, field);
    return Array.isArray(array) ? array : null;
}

function readField(value: unknown, field: string): unknown {
    return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}
