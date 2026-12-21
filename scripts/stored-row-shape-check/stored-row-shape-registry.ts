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
    try {
        return decodeStoredRowShapeRegistryValue(JSON.parse(text));
    }
    catch (error) {
        return Either.ofLeft([`the registry is not JSON: ${error instanceof Error ? error.message : String(error)}`]);
    }
}

export function isStoredRowStorePath(store: StoredRowStore, path: string): boolean {
    if (!path.endsWith('.ts') || path.endsWith('.d.ts') || path.endsWith('.test.ts')) {
        return false;
    }
    return store.paths.some((each) => (each.endsWith('/') ? path.startsWith(each) : path === each));
}

function decodeStoredRowShapeRegistryValue(value: unknown): Either<readonly string[], StoredRowShapeRegistry> {
    if (!isObject(value)) {
        return Either.ofLeft(['the registry must be an object']);
    }
    const stores = Reflect.get(value, 'stores');
    const reviews = Reflect.get(value, 'reviews');
    const issues = [
        ...(Array.isArray(stores)
            ? stores.flatMap((store, index) =>
                isObject(store) ? validateStore(store, `stores[${index}]`) : [`stores[${index}] must be an object`]
            )
            : ['stores must be an array']),
        ...(Array.isArray(reviews)
            ? reviews.flatMap((review, index) =>
                isObject(review) ? validateReview(review, `reviews[${index}]`) : [`reviews[${index}] must be an object`]
            )
            : ['reviews must be an array'])
    ];
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    return Either.ofRight({ stores, reviews });
}

function validateStore(store: object, label: string): readonly string[] {
    const version = Reflect.get(store, 'version');
    const paths = Reflect.get(store, 'paths');
    const texts = {
        [`${label}.id`]: Reflect.get(store, 'id'),
        [`${label}.primitives`]: Reflect.get(store, 'primitives'),
        [`${label}.fieldListPrimitive`]: Reflect.get(store, 'fieldListPrimitive'),
        [`${label}.version.path`]: isObject(version) ? Reflect.get(version, 'path') : undefined,
        [`${label}.version.symbol`]: isObject(version) ? Reflect.get(version, 'symbol') : undefined
    };
    const issues = Object.entries(texts).flatMap(([name, value]) =>
        isText(value) ? [] : [`${name} must be non-empty text`]
    );
    if (!Array.isArray(paths) || paths.length === 0 || !paths.every(isText)) {
        issues.push(`${label}.paths must list at least one repository path`);
    }
    return issues;
}

function validateReview(review: object, label: string): readonly string[] {
    const issues = isText(Reflect.get(review, 'reason')) ? [] : [`${label}.reason must be non-empty text`];
    if (!DECODER.test(String(Reflect.get(review, 'decoder')))) {
        issues.push(`${label}.decoder must be path#name`);
    }
    if (!SHAPE.test(String(Reflect.get(review, 'shape')))) {
        issues.push(`${label}.shape must be the 12-digit shape the check prints`);
    }
    return issues;
}

function isObject(value: unknown): value is object {
    return typeof value === 'object' && value !== null;
}

function isText(value: unknown): value is string {
    return typeof value === 'string' && value.trim() !== '';
}
