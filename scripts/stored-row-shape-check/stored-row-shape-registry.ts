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

/** The registry's text decoded, or every issue that makes it unusable. */
export function decodeStoredRowShapeRegistry(text: string): Either<readonly string[], StoredRowShapeRegistry> {
    let value: unknown;
    try {
        value = JSON.parse(text);
    }
    catch (error) {
        return Either.ofLeft([`the registry is not JSON: ${error instanceof Error ? error.message : String(error)}`]);
    }
    if (typeof value !== 'object' || value === null) {
        return Either.ofLeft(['the registry must be an object']);
    }
    const stores = Reflect.get(value, 'stores');
    const reviews = Reflect.get(value, 'reviews');
    const issues = [
        ...(Array.isArray(stores) ? stores.flatMap(validateStore) : ['stores must be an array']),
        ...(Array.isArray(reviews) ? reviews.flatMap(validateReview) : ['reviews must be an array'])
    ];
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({ stores, reviews });
}

export function isStoredRowStorePath(store: StoredRowStore, path: string): boolean {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts') || path.endsWith('.test.ts')) {
        return false;
    }
    return store.paths.some((each) => (each.endsWith('/') ? path.startsWith(each) : path === each));
}

function validateStore(store: unknown, index: number): readonly string[] {
    const label = `stores[${index}]`;
    if (typeof store !== 'object' || store === null) {
        return [`${label} must be an object`];
    }
    const version = Reflect.get(store, 'version');
    const paths = Reflect.get(store, 'paths');
    const issues = [
        ...validateText(Reflect.get(store, 'id'), `${label}.id`),
        ...validateText(Reflect.get(store, 'primitives'), `${label}.primitives`),
        ...validateText(Reflect.get(store, 'fieldListPrimitive'), `${label}.fieldListPrimitive`),
        ...validateText(version?.path, `${label}.version.path`),
        ...validateText(version?.symbol, `${label}.version.symbol`)
    ];
    if (!Array.isArray(paths) || paths.length === 0 || paths.some((each) => validateText(each, '').length > 0)) {
        issues.push(`${label}.paths must list at least one repository path`);
    }
    return issues;
}

function validateReview(review: unknown, index: number): readonly string[] {
    const label = `reviews[${index}]`;
    if (typeof review !== 'object' || review === null) {
        return [`${label} must be an object`];
    }
    const issues = [...validateText(Reflect.get(review, 'reason'), `${label}.reason`)];
    if (!DECODER.test(String(Reflect.get(review, 'decoder')))) {
        issues.push(`${label}.decoder must be path#name`);
    }
    if (!SHAPE.test(String(Reflect.get(review, 'shape')))) {
        issues.push(`${label}.shape must be the 12-digit shape the check prints`);
    }
    return issues;
}

function validateText(value: unknown, label: string): readonly string[] {
    return typeof value === 'string' && value.trim() !== '' ? [] : [`${label} must be non-empty text`];
}
