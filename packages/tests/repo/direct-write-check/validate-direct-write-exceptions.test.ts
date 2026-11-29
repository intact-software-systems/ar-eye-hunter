import { describe, expect, it } from 'vitest';

import { validateDirectWriteRegistry } from '../../../../scripts/direct-write-check/direct-write-registry.mjs';

const STORE = 'alm-example-store';
const EXCEPTION = `${STORE}/owner-row`;
const KEY_BUILDER = 'packages/shared/alm/example/al-example-keys.ts#toALExampleOwnerKey';
const WRITE = 'packages/shared/alm/example/al-example-store.ts#ALExampleStore.writeOwner';
const SURFACE = `admissionBackendWrites ${WRITE}`;

describe('direct-write exceptions', () => {
    it('accepts a complete exception whose conditions are not all met', () => {
        expect(validateDirectWriteRegistry(registryWith([pendingException()]))).toEqual([]);
    });

    it('refuses a state that does not follow from its conditions, and a state it does not know', () => {
        const approvedWithOpen = { ...pendingException(), state: 'approved' };
        const pendingWithNone = {
            ...pendingException(),
            conditions: [metCondition('C1')]
        };
        const unknownState = { ...pendingException(), state: 'accepted' };

        expect(validateDirectWriteRegistry(registryWith([approvedWithOpen]))).toEqual([
            `exceptions ${EXCEPTION}: state approved holds the open condition C2; it is approved-pending-conditions`
        ]);
        expect(validateDirectWriteRegistry(registryWith([pendingWithNone]))).toEqual([
            `exceptions ${EXCEPTION}: state approved-pending-conditions holds no open condition; it is approved`
        ]);
        expect(validateDirectWriteRegistry(registryWith([unknownState]))).toEqual([
            `exceptions ${EXCEPTION}: state must be "approved" or "approved-pending-conditions"`
        ]);
    });

    it('refuses an exception on an approved store, under another store\'s id, or registered twice', () => {
        const approvedStore = registryWith([pendingException()], approvedReview());
        const foreign = { ...pendingException(), id: 'alm-other-store/owner-row' };

        expect(validateDirectWriteRegistry(approvedStore)).toEqual([
            `stores ${STORE}: a store whose review is approved holds no exceptions`
        ]);
        expect(validateDirectWriteRegistry(registryWith([foreign]))).toEqual([
            'exceptions alm-other-store/owner-row: the id must be alm-example-store/<row>'
        ]);
        expect(validateDirectWriteRegistry(registryWith([pendingException(), pendingException()]))).toEqual([
            `exceptions ${EXCEPTION}: the identity is registered 2 times`
        ]);
    });

    it('refuses a row list that is not one row, unregistered row families and surfaces, and empty lists', () => {
        const exception = {
            ...pendingException(),
            rows: ['One owner row per message in runtime_state_store.', 'One head row per message.'],
            rowFamilies: [KEY_BUILDER, 'packages/shared/alm/example/al-example-keys.ts#toALExampleHeadKey'],
            surfaces: [SURFACE, 'transactionOpeners packages/shared/alm/example/al-example-store.ts#ALExampleStore.open'],
            incomingPaths: [],
            excludedPaths: ['TBD'],
            criteria: [],
            endTriggers: []
        };

        expect(validateDirectWriteRegistry(registryWith([exception]))).toEqual([
            `exceptions ${EXCEPTION}: rows must name the one row, its table and key`,
            `exceptions ${EXCEPTION}: rowFamilies names packages/shared/alm/example/al-example-keys.ts#toALExampleHeadKey, ` +
            `which no rowFamilies entry of ${STORE} holds`,
            `exceptions ${EXCEPTION}: surfaces names transactionOpeners packages/shared/alm/example/al-example-store.ts#` +
            `ALExampleStore.open, which no transport-direct entry of ${STORE} holds`,
            `exceptions ${EXCEPTION}: incomingPaths must list every incoming path the exception covers`,
            `exceptions ${EXCEPTION}: excludedPaths must list each look-alike write it does not cover, with why`,
            `exceptions ${EXCEPTION}: criteria must state each criterion with its evidence`,
            `exceptions ${EXCEPTION}: endTriggers must list what ends the exception`
        ]);
    });

    it('refuses writes that do not name an owner method with its callers, self calls and port calls', () => {
        const exception = {
            ...pendingException(),
            writes: [
                { owner: 'packages/shared/alm/example/al-example-store.ts#writeOwner', callers: [], selfCalls: [], portCalls: {} },
                { owner: WRITE, callers: 'ALExampleLane.accept', selfCalls: [], portCalls: { set: 0 } }
            ]
        };

        expect(validateDirectWriteRegistry(registryWith([exception]))).toEqual([
            `exceptions ${EXCEPTION}: writes[0].owner must be path#Class.method`,
            `exceptions ${EXCEPTION}: writes[1].callers must list path#owner call sites`,
            `exceptions ${EXCEPTION}: writes[1].portCalls must count each port method's calls`
        ]);
        expect(validateDirectWriteRegistry(registryWith([{ ...pendingException(), writes: [] }]))).toEqual([
            `exceptions ${EXCEPTION}: writes must list the owner of every write the exception covers`
        ]);
    });

    it('refuses a condition without a known state, a met one without a test, and an open one without its slice', () => {
        const exception = {
            ...pendingException(),
            conditions: [
                { ...metCondition('C1'), state: 'done' },
                { ...metCondition('C2'), tests: [] },
                { ...metCondition('C3'), tests: [{ path: 'packages/tests/a.test.ts' }], meetsIn: 'Slice one of the plan.' },
                { id: 'C4', statement: 'A lost write is counted on every path.', state: 'open', tests: [] },
                {
                    id: 'C4',
                    statement: 'A lost write is counted on every path.',
                    state: 'open',
                    tests: [],
                    meetsIn: 'Slice one after this pull request.'
                }
            ]
        };

        expect(validateDirectWriteRegistry(registryWith([exception]))).toEqual([
            `exceptions ${EXCEPTION}: condition C1: state must be "met" or "open"`,
            `exceptions ${EXCEPTION}: condition C2: a met condition names at least one test`,
            `exceptions ${EXCEPTION}: condition C3: tests must list { path, name } pairs`,
            `exceptions ${EXCEPTION}: condition C3: a met condition carries no meetsIn`,
            `exceptions ${EXCEPTION}: condition C4: an open condition says in meetsIn which slice meets it`,
            `exceptions ${EXCEPTION}: condition C4: the identity is registered 2 times`
        ]);
    });

    it('refuses an approval or a ruling that is incomplete, and a ruling that names no topic', () => {
        const exception = {
            ...pendingException(),
            approval: {
                ...exceptionApproval(),
                question: 'May the store keep writing directly?',
                options: [{ label: 'Keep the direct write', description: 'Approve the one row with its conditions.' }],
                recommended: 'Keep it',
                costOfAppInbox: '',
                answer: 'Keep it',
                answeredOn: '2026-11-26'
            },
            rulings: [
                { ...scopeRuling(), topic: '', options: [scopeRuling().options[0]], answer: 'Both paths' },
                { ...scopeRuling(), recommended: undefined, answeredOn: '28 November' }
            ]
        };

        expect(validateDirectWriteRegistry(registryWith([exception]))).toEqual([
            `exceptions ${EXCEPTION}: approval: the question must contain "outside AppInbox"`,
            `exceptions ${EXCEPTION}: approval: options must list at least two options word for word, each { label, description }`,
            `exceptions ${EXCEPTION}: approval: one option must name AppInbox as the path`,
            `exceptions ${EXCEPTION}: approval: recommended must be the label of one of the options`,
            `exceptions ${EXCEPTION}: approval: answer must be the label of one of the options, word for word`,
            `exceptions ${EXCEPTION}: approval: costOfAppInbox must be a measurement or exactly "not measured"`,
            `exceptions ${EXCEPTION}: approval: answeredOn must not be before 2026-11-27, the day the rule was made`,
            `exceptions ${EXCEPTION}: ruling <no topic>: topic must name the question the ruling answers`,
            `exceptions ${EXCEPTION}: ruling <no topic>: options must list at least two options word for word, each { label, description }`,
            `exceptions ${EXCEPTION}: ruling <no topic>: answer must be the label of one of the options, word for word`,
            `exceptions ${EXCEPTION}: ruling Example scope: recommended must be the label of one of the options`,
            `exceptions ${EXCEPTION}: ruling Example scope: answeredOn must be an ISO date (YYYY-MM-DD)`
        ]);
    });
});

type JsonValue = string | number | boolean | null | undefined | readonly JsonValue[] | JsonObject;

interface JsonObject {
    readonly [field: string]: JsonValue;
}

interface OptionDto extends JsonObject {
    readonly label: string;
    readonly description: string;
}

function registryWith(exceptions: readonly JsonObject[], review: JsonObject = underReview()): JsonObject {
    const transport = { class: 'transport-direct', stores: [STORE], basis: 'Read the write and its port in the named file.' };
    return {
        version: 1,
        owner: 'Repository-governance maintainers',
        reviewCondition: 'Every under-review store is ruled on at the maintainer revisit.',
        wiringModules: [],
        repositoryContractModules: [],
        workTopicConstants: [],
        stores: [
            {
                id: STORE,
                class: 'transport-direct',
                rows: ['One owner row and one head row per message in runtime_state_store.'],
                incomingPaths: ['A WebSocket frame admitted by the socket handler.'],
                review,
                exceptions
            }
        ],
        admissionBackendImplementations: [],
        admissionBackendConstructions: [],
        admissionBackendWrites: [{ id: WRITE, count: 1, ...transport }],
        wiringImports: [],
        transactionOpeners: [],
        sqlWriteFiles: [],
        nonTransactionHandleFeeds: [],
        repositoryWriteCallers: [],
        queueWriteCallers: [],
        rowFamilies: [{ id: KEY_BUILDER, ...transport }]
    };
}

function pendingException(): JsonObject {
    return {
        id: EXCEPTION,
        state: 'approved-pending-conditions',
        rows: ['One owner row per message in runtime_state_store, keyed by toALExampleOwnerKey.'],
        rowFamilies: [KEY_BUILDER],
        surfaces: [SURFACE],
        writes: [{
            owner: WRITE,
            callers: ['packages/shared/services/example-lane.ts#ALExampleLane.accept'],
            selfCalls: ['writeUnlessConflict'],
            portCalls: { read: 1, set: 1 }
        }],
        incomingPaths: ['A WebSocket frame: ALExampleLane.accept -> ALExampleStore.writeOwner.'],
        excludedPaths: ['The worker that ends the message: it runs from a queue row, downstream.'],
        criteria: ['No policy to re-check: the socket fixes the sender (al-example-store.ts#ALExampleStore.writeOwner).'],
        conditions: [
            metCondition('C1'),
            {
                id: 'C2',
                statement: 'A lost write is counted on every path, observer or not.',
                state: 'open',
                tests: [],
                meetsIn: 'Slice one after this pull request: the lost-write counter.'
            }
        ],
        endTriggers: ['The write widens: a new caller, self call or port call.'],
        approval: exceptionApproval(),
        rulings: [scopeRuling()]
    };
}

function metCondition(id: string): JsonObject {
    return {
        id,
        statement: 'One owner row per message; the first write wins.',
        state: 'met',
        tests: [{ path: 'packages/tests/shared/alm/example/al-example-store.test.ts', name: 'keeps the first owner row' }]
    };
}

function exceptionApproval(): JsonObject {
    const options: readonly OptionDto[] = [
        { label: 'A written exception (Recommended)', description: 'Keep the direct write for this one row, with conditions.' },
        { label: 'Move it into AppInbox', description: 'The write becomes an AppInbox command the frame waits for.' }
    ];
    return {
        question: 'This writes outside AppInbox: the owner row on an incoming frame. Which way should it go?',
        options,
        recommended: 'A written exception (Recommended)',
        costOfAppInbox: 'not measured',
        answer: 'A written exception (Recommended)',
        answeredOn: '2026-11-28'
    };
}

function scopeRuling(): JsonObject & { readonly options: readonly OptionDto[]; } {
    return {
        topic: 'Example scope',
        question: 'The same row is written on a second path. Should the exception cover it too?',
        options: [
            { label: 'Yes, cover both paths (Recommended)', description: 'One exception for the row on both paths.' },
            { label: 'First path only, as asked', description: 'The second path stays under the open question.' }
        ],
        recommended: 'Yes, cover both paths (Recommended)',
        answer: 'Yes, cover both paths (Recommended)',
        answeredOn: '2026-11-28'
    };
}

function underReview(): JsonObject {
    return { state: 'under-review', since: '2026-11-27', raised: 'The maintainer revisit of 2026-11-27.' };
}

function approvedReview(): JsonObject {
    return { state: 'approved', ...exceptionApproval() };
}
