import type { StoredRowShape } from './compute-stored-row-shapes.ts';
import {
    STORED_ROW_SHAPE_REGISTRY_PATH,
    type StoredRowShapeReview,
    type StoredRowStore
} from './stored-row-shape-registry.ts';

/** One store's decoders at the base and the head of a range. */
export interface StoredRowShapeComparison {
    readonly store: StoredRowStore;
    /** The decoders of the range's changed files of the store, at the base. */
    readonly base: readonly StoredRowShape[];
    /** The decoders of those files, and of the files the reviews to check name, at the head. */
    readonly head: readonly StoredRowShape[];
    /** The head paths of the range's changed files of the store. */
    readonly changedPaths: ReadonlySet<string>;
    readonly version: StoredRowVersions;
    /** The review records to hold to the head: those of the changed files, or all when the registry changed. */
    readonly reviews: readonly StoredRowShapeReview[];
}

/** The token text of the store's version constant at the base and the head, or null where no file declares it. */
export interface StoredRowVersions {
    readonly base: string | null;
    readonly head: string | null;
}

export interface StoredRowShapeFindings {
    readonly failures: readonly string[];
    readonly passes: readonly string[];
}

interface ChangedDecoder {
    readonly base: StoredRowShape;
    readonly head: StoredRowShape;
}

/**
 * Each decoder whose shape changed, failed unless the version changed or a review names its head shape; and a head
 * without the version constant, failed whatever changed.
 */
export function computeStoredRowShapeFindings(comparison: StoredRowShapeComparison): StoredRowShapeFindings {
    const failures: string[] = [];
    const passes: string[] = [];
    const { symbol, path } = comparison.store.version;
    const { base: baseVersion, head: headVersion } = comparison.version;
    if (headVersion === null) {
        failures.push(
            `stored-row-shape.version-missing: ${symbol} is not declared in ${path} at the head; ` +
                `declare it there, or name the store's version constant in ${STORED_ROW_SHAPE_REGISTRY_PATH}`
        );
    }
    const versionChanged = headVersion !== null && headVersion !== baseVersion;
    for (const changed of computeChangedDecoders(comparison)) {
        const review = comparison.reviews.find((each) =>
            each.decoder === changed.head.decoder && each.shape === changed.head.shape
        );
        if (versionChanged) {
            passes.push(`stored-row-shape: ${changed.head.decoder} changed shape; ${symbol} changed`);
        }
        else if (review !== undefined) {
            passes.push(`stored-row-shape: ${changed.head.decoder} changed shape; reviewed: ${review.reason}`);
        }
        else {
            failures.push(toUnversionedChange(changed, symbol, path));
        }
    }
    for (const review of comparison.reviews) {
        if (!comparison.head.some((each) => each.decoder === review.decoder && each.shape === review.shape)) {
            failures.push(
                `stored-row-shape.review-stale: ${review.decoder} has no shape ${review.shape} at the head; ` +
                    `replace or remove its review in ${STORED_ROW_SHAPE_REGISTRY_PATH}`
            );
        }
    }
    return { failures, passes };
}

/** Each base decoder paired with its head at the same path, or under its name in a changed file that lacked it. */
function computeChangedDecoders(comparison: StoredRowShapeComparison): readonly ChangedDecoder[] {
    const baseDecoders = new Set(comparison.base.map((each) => each.decoder));
    const movedTo = comparison.head.filter((each) =>
        comparison.changedPaths.has(each.path) && !baseDecoders.has(each.decoder)
    );
    return comparison.base.flatMap((base) => {
        const inPlace = comparison.head.find((each) => each.decoder === base.decoder);
        const moved = movedTo.filter((each) => each.name === base.name);
        const head = inPlace ?? (moved.length === 1 ? moved[0] : undefined);
        return head === undefined || head.shape === base.shape ? [] : [{ base, head }];
    });
}

function toUnversionedChange(changed: ChangedDecoder, symbol: string, path: string): string {
    const review = JSON.stringify({
        decoder: changed.head.decoder,
        shape: changed.head.shape,
        reason: 'why a row of the old shape still decodes'
    });
    return `stored-row-shape.unversioned-change: ${changed.head.decoder} changed shape ` +
        `${changed.base.shape} -> ${changed.head.shape}, and ${symbol} (${path}) did not change. ` +
        `Change ${symbol}, so a page's first open empties the store, or, when every row of the old shape still ` +
        `decodes, add this review to ${STORED_ROW_SHAPE_REGISTRY_PATH}: ${review}`;
}
