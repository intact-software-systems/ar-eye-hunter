import { hasConcreteText, hasMeaningfulText } from '../test-structure-coupling-interaction-requirement.mjs';
import {
    isConcreteTextList,
    isRecord,
    validateDirectWriteApproval,
    validateDirectWriteRuling,
    validateUniqueIdentities
} from './validate-direct-write-approval.mjs';

export const DIRECT_WRITE_EXCEPTION_STATES = ['approved', 'approved-pending-conditions'];

const CONDITION_STATES = ['met', 'open'];
const WRITE_OWNER = /^[a-z0-9][\w./-]*\.ts#[A-Za-z_$][\w$]*\.#?[A-Za-z_$][\w$]*$/u;
const CALL_SITE = /^[a-z0-9][\w./-]*\.ts#\S+$/u;
const PROSE_LISTS = [
    ['incomingPaths', 'must list every incoming path the exception covers'],
    ['excludedPaths', 'must list each look-alike write it does not cover, with why'],
    ['criteria', 'must state each criterion with its evidence']
];

/**
 * The exceptions the stores hold: each covers one row and the write that produces it, on the incoming paths it lists,
 * under its conditions. `surfaces` maps each registered surface label (`<fact set> <id>`) to its entry. Returns every
 * issue and never throws.
 */
export function validateDirectWriteExceptions(stores, surfaces) {
    const held = stores.flatMap((store) =>
        Array.isArray(store?.exceptions) ? store.exceptions.map((exception) => ({ store, exception })) : []
    );
    return [
        ...stores.flatMap(validateApprovedStoreHoldsNone),
        ...held.flatMap(({ store, exception }) => validateException(store, exception, surfaces)),
        ...validateUniqueIdentities('exceptions', held.map(({ exception }) => exception))
    ];
}

/** The ids of the conditions an exception still has open, in registry order. */
export function toOpenConditionIds(exception) {
    return (Array.isArray(exception.conditions) ? exception.conditions : [])
        .filter((condition) => condition?.state === 'open')
        .map((condition) => condition.id);
}

function validateApprovedStoreHoldsNone(store) {
    const holds = Array.isArray(store?.exceptions) && store.exceptions.length > 0;
    return store?.review?.state === 'approved' && holds
        ? [`stores ${store.id}: a store whose review is approved holds no exceptions`]
        : [];
}

function validateException(store, exception, surfaces) {
    if (!isRecord(exception) || !hasMeaningfulText(exception.id)) {
        return [`stores ${store.id}: every exception needs an id`];
    }
    const issues = [
        ...validateExceptionId(store, exception.id),
        ...validateExceptionState(exception),
        ...validateExceptionReach(store, exception, surfaces),
        ...validateExceptionWrites(exception.writes),
        ...PROSE_LISTS.filter(([field]) => !isConcreteTextList(exception[field], 1))
            .map(([field, rule]) => `${field} ${rule}`),
        ...validateConditions(exception.conditions),
        ...(isConcreteTextList(exception.endTriggers, 1) ? [] : ['endTriggers must list what ends the exception']),
        ...validateDirectWriteApproval(exception.approval).map((issue) => `approval: ${issue}`),
        ...validateRulings(exception.rulings)
    ];
    return issues.map((issue) => `exceptions ${exception.id}: ${issue}`);
}

function validateExceptionId(store, id) {
    return id.startsWith(`${store.id}/`) && id.length > store.id.length + 1
        ? []
        : [`the id must be ${store.id}/<row>`];
}

function validateExceptionState(exception) {
    if (!DIRECT_WRITE_EXCEPTION_STATES.includes(exception.state)) {
        return [`state must be ${DIRECT_WRITE_EXCEPTION_STATES.map((state) => `"${state}"`).join(' or ')}`];
    }
    const open = toOpenConditionIds(exception);
    if (exception.state === 'approved' && open.length > 0) {
        const named = `the open condition${open.length === 1 ? '' : 's'} ${open.join(', ')}`;
        return [`state approved holds ${named}; it is approved-pending-conditions`];
    }
    return exception.state === 'approved-pending-conditions' && open.length === 0
        ? ['state approved-pending-conditions holds no open condition; it is approved']
        : [];
}

/** The one row, the key builders that name it, and the registered surfaces its write passes through. */
function validateExceptionReach(store, exception, surfaces) {
    const issues = isConcreteTextList(exception.rows, 1) && exception.rows.length === 1
        ? []
        : ['rows must name the one row, its table and key'];
    issues.push(
        ...validateNamedSurfaces(exception.rowFamilies, (id) => {
            const entry = surfaces.get(`rowFamilies ${id}`);
            return entry?.stores?.includes(store.id) === true
                ? undefined
                : `rowFamilies names ${id}, which no rowFamilies entry of ${store.id} holds`;
        }, 'rowFamilies must name the key builder of the row'),
        ...validateNamedSurfaces(exception.surfaces, (label) => {
            const entry = surfaces.get(label);
            return entry?.class === 'transport-direct' && entry.stores?.includes(store.id) === true
                ? undefined
                : `surfaces names ${label}, which no transport-direct entry of ${store.id} holds`;
        }, 'surfaces must name each shared surface the write passes through')
    );
    return issues;
}

function validateNamedSurfaces(named, toIssue, emptyIssue) {
    if (!Array.isArray(named) || named.length === 0 || !named.every(hasMeaningfulText)) {
        return [emptyIssue];
    }
    return named.map(toIssue).filter((issue) => issue !== undefined);
}

function validateExceptionWrites(writes) {
    if (!Array.isArray(writes) || writes.length === 0) {
        return ['writes must list the owner of every write the exception covers'];
    }
    return writes.flatMap((write, index) => {
        const label = `writes[${index}]`;
        if (!isRecord(write)) {
            return [`${label} must be { owner, callers, selfCalls, portCalls }`];
        }
        return [
            ...(isText(write.owner) && WRITE_OWNER.test(write.owner)
                ? []
                : [`${label}.owner must be path#Class.method`]),
            ...(isTextList(write.callers, CALL_SITE) ? [] : [`${label}.callers must list path#owner call sites`]),
            ...(isTextList(write.selfCalls, /^#?[A-Za-z_$][\w$]*$/u)
                ? []
                : [`${label}.selfCalls must list the methods it calls on this`]),
            ...(isPortCallCount(write.portCalls) ? [] : [`${label}.portCalls must count each port method's calls`])
        ];
    });
}

function validateConditions(conditions) {
    if (!Array.isArray(conditions) || conditions.length === 0) {
        return ['conditions must list at least one condition'];
    }
    return [
        ...conditions.flatMap(validateCondition),
        ...validateUniqueIdentities('condition', conditions.filter(isRecord))
    ];
}

function validateCondition(condition) {
    if (!isRecord(condition) || !hasMeaningfulText(condition.id)) {
        return ['conditions: every condition needs an id'];
    }
    const issues = hasConcreteText(condition.statement) ? [] : ['statement must state the condition'];
    if (!CONDITION_STATES.includes(condition.state)) {
        issues.push('state must be "met" or "open"');
    }
    else if (!Array.isArray(condition.tests) || !condition.tests.every(isNamedTest)) {
        issues.push('tests must list { path, name } pairs');
    }
    else if (condition.state === 'met' && condition.tests.length === 0) {
        issues.push('a met condition names at least one test');
    }
    if (condition.state === 'met' && 'meetsIn' in condition) {
        issues.push('a met condition carries no meetsIn');
    }
    if (condition.state === 'open' && !hasConcreteText(condition.meetsIn)) {
        issues.push('an open condition says in meetsIn which slice meets it');
    }
    return issues.map((issue) => `condition ${condition.id}: ${issue}`);
}

function validateRulings(rulings) {
    if (!Array.isArray(rulings)) {
        return ['rulings must be a list'];
    }
    return rulings.flatMap((ruling) => {
        const topic = hasMeaningfulText(ruling?.topic) ? ruling.topic : '<no topic>';
        return validateDirectWriteRuling(ruling).map((issue) => `ruling ${topic}: ${issue}`);
    });
}

function isNamedTest(test) {
    return isRecord(test) && isText(test.path) && hasMeaningfulText(test.name);
}

function isTextList(value, pattern) {
    return Array.isArray(value) && value.every((item) => isText(item) && pattern.test(item));
}

function isPortCallCount(value) {
    return isRecord(value) && Object.values(value).every((count) => Number.isInteger(count) && count > 0);
}

function isText(value) {
    return typeof value === 'string' && value.length > 0;
}
