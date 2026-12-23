import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    toApprovedStoreIds,
    toDirectWriteRegistry,
    validateDirectWriteRegistry
} from '../../../../scripts/direct-write-check/direct-write-registry.mjs';
import {
    toDirectWriteExceptionTestPaths,
    validateDirectWriteExceptionTests
} from '../../../../scripts/direct-write-check/validate-direct-write-exception-tests.mjs';
import { validateDirectWriteReviewPins } from '../../../../scripts/direct-write-check/validate-direct-write-review-pins.mjs';
import { TRANSPORT_ADMISSION_PATH_STORE_IDS } from '../../shared/alm/transport-admission-path/transport-admission-path-contract.ts';

const FENCE = 'app-inbox-direct-write-registry-v1';
const REGISTRY_PATH = 'docs/app-inbox-direct-write-registry.md';
const REVIEW_PINS_PATH = 'scripts/direct-write-check/direct-write-review-pins.json';
/**
 * The stores the maintainer has approved to write outside AppInbox, by id, each on the transport admission path: the two
 * admission stores on 2026-11-29, with option 1 of question 1 of the AppInbox direct-writes review, and the receipt
 * record on 2026-12-23 (D1232). Moving an entry to approved
 * needs an edit here, in the review pins the check reads and in the transport admission path contract's store list.
 * Owner: repository-governance maintainers. Removal condition: no store writes outside AppInbox.
 */
const APPROVED_DIRECT_WRITE_IDS: readonly string[] = [
    'alm-inbound-admission',
    'alm-outbound-admission',
    'alm-receipt-record'
];
/**
 * Each exception the registry holds under a store, with its state. Adding or removing one, or moving one to
 * `approved` when its last open condition is met, needs an edit here and in the review pins the check reads.
 * Owner: repository-governance maintainers. Removal condition: no store holds an exception.
 */
const DIRECT_WRITE_EXCEPTION_STATES: readonly (readonly [string, string])[] = [
    ['alm-inbound-admission/parked-message', 'approved'],
    ['alm-outbound-admission/pending-ack-refused-list', 'approved'],
    ['alm-receipt-record/confirmation-row', 'approved'],
    ['alm-receipt-record/ended-head', 'approved'],
    ['alm-receipt-record/open-head', 'approved']
];

describe('direct-write registry contract', () => {
    it('accepts a registry whose store is under review and one whose store carries a complete approval', () => {
        expect(validateDirectWriteRegistry(registryWith({}))).toEqual([]);
        expect(validateDirectWriteRegistry(registryWith({ review: approvedReview() }))).toEqual([]);
    });

    it('reads the one fenced block and refuses a document without it or with broken JSON', () => {
        const registry = registryWith({});

        expect(toDirectWriteRegistry(toDocument(JSON.stringify(registry)))).toEqual({
            kind: 'parsed',
            registry
        });
        expect(toDirectWriteRegistry('# Registry\n\nNo block here.\n')).toEqual({
            kind: 'invalid',
            issues: [`the document holds no \`\`\`${FENCE} block`]
        });
        expect(toDirectWriteRegistry(toDocument('{ "version": 1, '))).toMatchObject({
            kind: 'invalid',
            issues: [expect.stringMatching(/^the registry block is not valid JSON: /u)]
        });
        expect(
            toDirectWriteRegistry(`${toDocument(JSON.stringify(registry))}\n${toDocument('{}')}`)
        ).toEqual({ kind: 'invalid', issues: [`the document holds 2 \`\`\`${FENCE} blocks; it must hold one`] });
    });

    it('refuses a surface with an unknown class, a placeholder basis, or an identity used twice', () => {
        const surface = { id: 'packages/a.ts#writeRows', class: 'downstream-work', basis: concreteBasis() };
        const registry = registryWith({
            transactionOpeners: [
                { ...surface, class: 'exempt' },
                { ...surface, id: 'packages/b.ts#writeRows', basis: 'TBD' },
                surface,
                surface
            ]
        });

        expect(validateDirectWriteRegistry(registry)).toEqual([
            'transactionOpeners packages/a.ts#writeRows: unknown class "exempt"',
            'transactionOpeners packages/b.ts#writeRows: basis must say what was verified, not placeholder text',
            'transactionOpeners packages/a.ts#writeRows: the identity is registered 3 times'
        ]);
    });

    it('refuses a transport store without review, rows, incoming paths or exceptions, and a surface naming no store', () => {
        const registry = registryWith({});
        const store = { id: 'alm-example-store', class: 'transport-direct' };
        const surfaces = [
            { id: 'packages/a.ts#write', class: 'transport-direct', basis: concreteBasis() },
            { id: 'packages/b.ts#write', class: 'transport-direct', basis: concreteBasis(), stores: ['alm-missing'] }
        ];

        expect(
            validateDirectWriteRegistry({ ...registry, stores: [store], admissionBackendWrites: surfaces })
        ).toEqual([
            'stores alm-example-store: review is required',
            'stores alm-example-store: rows must list every row written',
            'stores alm-example-store: incomingPaths must list every incoming path that writes',
            'stores alm-example-store: exceptions must be a list, empty when the maintainer approved no row of the store',
            'admissionBackendWrites packages/a.ts#write: a transport-direct surface names the stores it writes',
            'admissionBackendWrites packages/b.ts#write: unknown store "alm-missing"'
        ]);
    });

    it('refuses an under-review store that carries any part of an answer, and a surface that carries a review', () => {
        const registry = registryWith({
            review: {
                state: 'under-review',
                since: '2026-11-27',
                raised: 'The maintainer revisit of 2026-11-27.',
                answer: 'Keep it.',
                question: 'Keep it?'
            }
        });
        const surfaceWithReview = {
            id: 'packages/a.ts#writeRows',
            class: 'downstream-work',
            basis: concreteBasis(),
            review: approvedReview()
        };

        expect(validateDirectWriteRegistry({ ...registry, transactionOpeners: [surfaceWithReview] })).toEqual([
            'stores alm-example-store: an under-review entry carries no answer field',
            'stores alm-example-store: an under-review entry carries no question field',
            'transactionOpeners packages/a.ts#writeRows: only a transport store carries a review; this entry carries review'
        ]);
    });

    it('refuses an under-review store raised on any day but the one the three stores were found', () => {
        const registry = registryWith({
            review: { state: 'under-review', since: '2026-11-28', raised: 'The maintainer revisit of 2026-11-27.' }
        });

        expect(validateDirectWriteRegistry(registry)).toEqual([
            'stores alm-example-store: since must be 2026-11-27; under-review is the state of the stores found that day, ' +
            'never of a new write'
        ]);
    });

    it('refuses an approval that is incomplete, placeholder, unasked under the rule, or dated before the rule', () => {
        const registry = registryWith({
            review: {
                state: 'approved',
                question: 'May the store keep writing directly?',
                options: [{ label: 'Keep the direct write', description: 'The store keeps its own transaction.' }],
                recommended: 'Move it.',
                costOfAppInbox: '',
                answer: '<the maintainer answer>',
                answeredOn: '2026-11-22'
            }
        });

        expect(validateDirectWriteRegistry(registry)).toEqual([
            'stores alm-example-store: the question must contain "outside AppInbox"',
            'stores alm-example-store: options must list at least two options word for word, each { label, description }',
            'stores alm-example-store: one option must name AppInbox as the path',
            'stores alm-example-store: recommended must be the label of one of the options',
            'stores alm-example-store: answer must be the label of one of the options, word for word',
            'stores alm-example-store: costOfAppInbox must be a measurement or exactly "not measured"',
            'stores alm-example-store: answeredOn must not be before 2026-11-27, the day the rule was made'
        ]);
    });

    it('refuses a bracketed question, a date that is not a date, and an unknown review state', () => {
        const bracketed = registryWith({
            review: { ...approvedReview(), question: '[the question outside AppInbox]', answeredOn: '27 November' }
        });
        const unknownState = registryWith({ review: { state: 'accepted' } });

        expect(validateDirectWriteRegistry(bracketed)).toEqual([
            'stores alm-example-store: question must be the question word for word, not placeholder text',
            'stores alm-example-store: answeredOn must be an ISO date (YYYY-MM-DD)'
        ]);
        expect(validateDirectWriteRegistry(unknownState)).toEqual([
            'stores alm-example-store: review.state must be "under-review" or "approved"'
        ]);
    });
});

describe('the committed direct-write registry', () => {
    const document = readFileSync(path.join(process.cwd(), REGISTRY_PATH), 'utf8');
    const read = toDirectWriteRegistry(document);
    const registry = read.kind === 'parsed' ? read.registry : {};

    it('is one valid block whose approved stores are exactly the pinned list', () => {
        expect(read.kind).toBe('parsed');
        expect(validateDirectWriteRegistry(registry)).toEqual([]);
        expect(toApprovedStoreIds(registry)).toEqual([...APPROVED_DIRECT_WRITE_IDS].toSorted());
    });

    it('runs the transport admission path contract for exactly the approved stores', () => {
        expect([...TRANSPORT_ADMISSION_PATH_STORE_IDS].toSorted()).toEqual([...APPROVED_DIRECT_WRITE_IDS].toSorted());
    });

    it('approves the two ALM admission stores and the receipt record and says an exception is no entry', () => {
        const stores = (registry as CommittedRegistry).stores ?? [];

        expect(stores.map((store) => [store.id, store.review?.state])).toEqual([
            ['alm-inbound-admission', 'approved'],
            ['alm-outbound-admission', 'approved'],
            ['alm-receipt-record', 'approved']
        ]);
        expect(document.replace(/\s+/gu, ' ')).toContain(
            'An entry records that a write exists. It is not an approval. A store\'s review is the record of the ' +
                'maintainer\'s ruling on that store: three stores are `approved`, on the transport admission path, and ' +
                'no other entry is approved. An exception, held under a store, is not an entry: it records the ' +
                'maintainer\'s approval of one row and the write that produces it, under its conditions, and is no ' +
                'precedent.'
        );
    });

    it('matches the review pins the check reads, which approve the three ALM stores', () => {
        const pins = JSON.parse(readFileSync(path.join(process.cwd(), REVIEW_PINS_PATH), 'utf8')) as CommittedReviewPins;

        expect(validateDirectWriteReviewPins(registry, pins)).toEqual([]);
        expect(pins.approvedStoreIds).toEqual([...APPROVED_DIRECT_WRITE_IDS]);
        expect(pins.stores).toEqual([
            { id: 'alm-inbound-admission', state: 'approved' },
            { id: 'alm-outbound-admission', state: 'approved' },
            { id: 'alm-receipt-record', state: 'approved' }
        ]);
        expect(pins.exceptions.map((exception) => [exception.id, exception.state])).toEqual(
            DIRECT_WRITE_EXCEPTION_STATES
        );
    });

    it('holds exactly the pinned exceptions, and every test their met conditions name', () => {
        const stores = (registry as CommittedRegistry).stores ?? [];
        const texts = new Map(
            toDirectWriteExceptionTestPaths(registry).map((testPath) => [testPath, readOptionalRepositoryText(testPath)])
        );

        expect(stores.flatMap((store) => (store.exceptions ?? []).map((exception) => [exception.id, exception.state])))
            .toEqual(DIRECT_WRITE_EXCEPTION_STATES);
        expect(validateDirectWriteExceptionTests(registry, texts)).toEqual([]);
    });

    it('tracks the not-sent record\'s entry into the confirmation row, so a new call site of it is computed', () => {
        const stores = (registry as CommittedRegistry).stores ?? [];
        const confirmationRow = stores.flatMap((store) => store.exceptions ?? [])
            .find((exception) => exception.id === 'alm-receipt-record/confirmation-row');

        expect(confirmationRow?.writes?.map((write) => write.owner)).toContain(
            'packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts#' +
                'WsQueueBoxServerTrackOrder.writeOutsideAudience'
        );
    });
});

interface CommittedRegistry {
    readonly stores?: readonly {
        readonly id: string;
        readonly review?: { readonly state?: string; };
        readonly exceptions?: readonly {
            readonly id: string;
            readonly state: string;
            readonly writes?: readonly { readonly owner: string; }[];
        }[];
    }[];
}

interface CommittedReviewPins {
    readonly approvedStoreIds: readonly string[];
    readonly stores: readonly { readonly id: string; readonly state: string; }[];
    readonly exceptions: readonly { readonly id: string; readonly state: string; }[];
}

function readOptionalRepositoryText(repositoryPath: string): string | undefined {
    const absolutePath = path.join(process.cwd(), repositoryPath);
    return existsSync(absolutePath) ? readFileSync(absolutePath, 'utf8') : undefined;
}

type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;

interface JsonObject {
    readonly [field: string]: JsonValue;
}

interface RegistryOverrides {
    readonly review?: JsonObject;
    readonly transactionOpeners?: readonly JsonObject[];
}

function registryWith(overrides: RegistryOverrides): JsonObject {
    return {
        version: 1,
        owner: 'Repository-governance maintainers',
        reviewCondition: 'Every under-review store is ruled on at the maintainer revisit.',
        wiringModules: ['packages/server/wiring.ts'],
        repositoryContractModules: ['packages/server/repository.ts'],
        workTopicConstants: [{ path: 'packages/shared/topics.ts', name: 'WORK_TOPICS' }],
        stores: [
            {
                id: 'alm-example-store',
                class: 'transport-direct',
                rows: ['One owner row per message in runtime_state_store.'],
                incomingPaths: ['A WebSocket frame admitted by the socket handler.'],
                review: overrides.review ?? underReview(),
                exceptions: []
            }
        ],
        admissionBackendImplementations: [],
        admissionBackendConstructions: [],
        admissionBackendWrites: [],
        wiringImports: [],
        transactionOpeners: overrides.transactionOpeners ?? [],
        sqlWriteFiles: [],
        nonTransactionHandleFeeds: [],
        repositoryWriteCallers: [],
        queueWriteCallers: [],
        rowFamilies: []
    };
}

function underReview(): JsonObject {
    return { state: 'under-review', since: '2026-11-27', raised: 'The maintainer revisit of 2026-11-27.' };
}

function approvedReview(): JsonObject {
    return {
        state: 'approved',
        question: 'This writes outside AppInbox: may the store keep its own transaction?',
        options: [
            { label: 'Keep the direct write', description: 'The store keeps the transaction it opens itself.' },
            { label: 'Move the write through AppInbox', description: 'The write becomes an AppInbox command.' }
        ],
        recommended: 'Move the write through AppInbox',
        costOfAppInbox: 'not measured',
        answer: 'Move the write through AppInbox',
        answeredOn: '2026-11-28'
    };
}

function concreteBasis(): string {
    return 'Read the opener and its worker trigger in the named file.';
}

function toDocument(block: string): string {
    return `# Registry\n\n\`\`\`${FENCE}\n${block}\n\`\`\`\n`;
}
