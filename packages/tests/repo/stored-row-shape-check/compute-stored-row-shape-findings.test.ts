import { describe, expect, it } from 'vitest';

import {
    computeStoredRowShapeFindings,
    type StoredRowVersions
} from '../../../../scripts/stored-row-shape-check/compute-stored-row-shape-findings.ts';
import {
    computeStoredRowFieldListNames,
    computeStoredRowShapes,
    computeStoredRowVersion
} from '../../../../scripts/stored-row-shape-check/compute-stored-row-shapes.ts';
import type { StoredRowShapeReview } from '../../../../scripts/stored-row-shape-check/stored-row-shape-registry.ts';
import {
    ADMISSION_STORE,
    PR_1195_BASE,
    PR_1195_HEAD,
    PR_869_BASE,
    PR_869_HEAD,
    SCHEMA_ID_AFTER,
    SCHEMA_ID_BEFORE,
    SLOT_DECODER,
    SLOT_PATH
} from './stored-row-shape-fixtures.ts';

const SAME_VERSION: StoredRowVersions = { base: 'rallar-alm-a', head: 'rallar-alm-a' };
const CHANGED_VERSION: StoredRowVersions = { base: 'rallar-alm-a', head: 'rallar-alm-b' };

function toShapes(text: string, path = SLOT_PATH, fieldLists: ReadonlySet<string> = new Set()) {
    const sources = [{ path, text }];
    const names = new Set([...fieldLists, ...computeStoredRowFieldListNames(sources, ADMISSION_STORE)]);
    return computeStoredRowShapes(sources, ADMISSION_STORE, names);
}

interface Comparison {
    readonly base: string;
    readonly head: string;
    readonly version?: StoredRowVersions;
    readonly reviews?: readonly StoredRowShapeReview[];
}

function compare(comparison: Comparison) {
    return computeStoredRowShapeFindings({
        store: ADMISSION_STORE,
        base: toShapes(comparison.base),
        head: toShapes(comparison.head),
        changedPaths: new Set([SLOT_PATH]),
        version: comparison.version ?? SAME_VERSION,
        reviews: comparison.reviews ?? []
    });
}

function headShapeOf(text: string, decoder = SLOT_DECODER): string {
    const shape = toShapes(text).find((each) => each.decoder === decoder);
    if (shape === undefined) {
        throw new Error(`no decoder ${decoder}`);
    }
    return shape.shape;
}

describe('the stored-row shape check', () => {
    it('fails #1195\'s change: the owned slot\'s delivery also requires untilMs, under the same schema id', () => {
        const result = compare({ base: PR_1195_BASE, head: PR_1195_HEAD });

        expect(result.failures).toHaveLength(1);
        expect(result.failures[0]).toContain(`stored-row-shape.unversioned-change: ${SLOT_DECODER}`);
        expect(result.failures[0]).toContain('AL_ADMISSION_SCHEMA_ID');
        expect(result.failures[0]).toContain(headShapeOf(PR_1195_HEAD));
    });

    it('fails #869\'s change: copyCarriers joins the slot\'s fields, which move into a constant', () => {
        const result = compare({ base: PR_869_BASE, head: PR_869_HEAD });

        expect(result.failures.map((failure) => failure.split(' changed')[0])).toEqual([
            `stored-row-shape.unversioned-change: ${SLOT_DECODER}`
        ]);
    });

    it('passes either change when the schema id changed with it', () => {
        expect(compare({ base: PR_1195_BASE, head: PR_1195_HEAD, version: CHANGED_VERSION }).failures).toEqual([]);
        expect(compare({ base: PR_869_BASE, head: PR_869_HEAD, version: CHANGED_VERSION }).failures).toEqual([]);
    });

    it('fails a head that no longer declares the version constant, whether or not a decoder changed', () => {
        const renamed = compare({ base: PR_1195_BASE, head: PR_1195_BASE, version: { base: 'rallar-alm-a', head: null } });
        const changed = compare({ base: PR_1195_BASE, head: PR_1195_HEAD, version: { base: 'rallar-alm-a', head: null } });

        expect(renamed.failures.map((failure) => failure.split(':')[0])).toEqual(['stored-row-shape.version-missing']);
        expect(changed.failures.map((failure) => failure.split(':')[0])).toEqual([
            'stored-row-shape.version-missing',
            'stored-row-shape.unversioned-change'
        ]);
    });

    it('reads the version constant\'s value, not its formatting or comments', () => {
        const reformatted = '/** The schema. */\nexport const AL_ADMISSION_SCHEMA_ID =\n    \'rallar-alm-2026-12-lease-order\';\n';

        expect(computeStoredRowVersion(SCHEMA_ID_BEFORE, 'AL_ADMISSION_SCHEMA_ID')).toBe(
            computeStoredRowVersion(reformatted, 'AL_ADMISSION_SCHEMA_ID')
        );
        expect(computeStoredRowVersion(SCHEMA_ID_BEFORE, 'AL_ADMISSION_SCHEMA_ID')).not.toBe(
            computeStoredRowVersion(SCHEMA_ID_AFTER, 'AL_ADMISSION_SCHEMA_ID')
        );
        expect(computeStoredRowVersion('export const OTHER = 1;', 'AL_ADMISSION_SCHEMA_ID')).toBeNull();
    });

    it('passes a change whose review record names the head shape, and fails a record of another shape', () => {
        const reason = 'Test: a row of the old shape still decodes.';
        const reviewed = compare({
            base: PR_1195_BASE,
            head: PR_1195_HEAD,
            reviews: [{ decoder: SLOT_DECODER, shape: headShapeOf(PR_1195_HEAD), reason }]
        });
        const stale = compare({
            base: PR_1195_BASE,
            head: PR_1195_HEAD,
            reviews: [{ decoder: SLOT_DECODER, shape: headShapeOf(PR_1195_BASE), reason }]
        });

        expect(reviewed.failures).toEqual([]);
        expect(reviewed.passes).toEqual([
            `stored-row-shape: ${SLOT_DECODER} changed shape; reviewed: ${reason}`
        ]);
        expect(stale.failures.map((failure) => failure.split(':')[0])).toEqual([
            'stored-row-shape.unversioned-change',
            'stored-row-shape.review-stale'
        ]);
    });

    it('ignores whitespace, comments and trailing commas', () => {
        const reformatted = PR_1195_HEAD
            .replace('[\'effectId\', \'untilMs\']', '[\n        \'effectId\',\n        \'untilMs\', // the slot\'s end\n    ]')
            .replace('const seq =', '/* position */ const seq =');

        expect(compare({ base: PR_1195_HEAD, head: reformatted }).failures).toEqual([]);
        expect(headShapeOf(reformatted)).toBe(headShapeOf(PR_1195_HEAD));
    });

    it('fails a field-list change made only where the list is declared, when another file decodes with it', () => {
        const declaring = 'packages/shared/alm/inbound/al-session-conversation.ts';
        const base = 'export const AL_SESSION_CONVERSATION_FIELDS = [\'orderingKey\', \'epoch\'] as const;\n';
        const head = 'export const AL_SESSION_CONVERSATION_FIELDS = [\'orderingKey\', \'epoch\', \'gaps\'] as const;\n';
        const user = 'decodeALAdmissionRecord(value, [], [...AL_SESSION_CONVERSATION_FIELDS, "broken"]);';
        const fieldLists = computeStoredRowFieldListNames([{ path: SLOT_PATH, text: user }], ADMISSION_STORE);

        const result = computeStoredRowShapeFindings({
            store: ADMISSION_STORE,
            base: toShapes(base, declaring, fieldLists),
            head: toShapes(head, declaring, fieldLists),
            changedPaths: new Set([declaring]),
            version: SAME_VERSION,
            reviews: []
        });

        expect(result.failures.map((failure) => failure.split(' changed')[0])).toEqual([
            `stored-row-shape.unversioned-change: ${declaring}#AL_SESSION_CONVERSATION_FIELDS`
        ]);
    });

    it('passes an added decoder, a deleted one, and a change to code that decodes no row', () => {
        const unrelatedBase = 'export function toTrackLabel(key: string): string {\n    return key;\n}\n';
        const unrelatedHead = 'export function toTrackLabel(key: string): string {\n    return `track ${key}`;\n}\n';

        expect(compare({ base: '', head: PR_1195_HEAD }).failures).toEqual([]);
        expect(compare({ base: PR_1195_HEAD, head: '' }).failures).toEqual([]);
        expect(compare({ base: unrelatedBase, head: unrelatedHead }).failures).toEqual([]);
    });

    it('compares a decoder moved to another changed file under its name', () => {
        const target = 'packages/shared/alm/inbound/decode-al-inbound-buffered-snapshot.ts';
        const result = computeStoredRowShapeFindings({
            store: ADMISSION_STORE,
            base: toShapes(PR_1195_BASE),
            head: toShapes(PR_1195_HEAD, target),
            changedPaths: new Set([SLOT_PATH, target]),
            version: SAME_VERSION,
            reviews: []
        });

        expect(result.failures.map((failure) => failure.split(' changed')[0])).toEqual([
            `stored-row-shape.unversioned-change: ${target}#decodeALInboundBufferedSnapshot`
        ]);
    });
});
