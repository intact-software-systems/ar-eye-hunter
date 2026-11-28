import { DIRECT_WRITE_FACT_SETS, DIRECT_WRITE_SCOPE_LISTS } from './direct-write-registry.mjs';
import { toOpenConditionIds } from './validate-direct-write-exceptions.mjs';

/**
 * The census the gate prints on success, then every entry, every exception, and every value of a list that decides
 * what the check computes, that differs from the registry at the base.
 */
export function computeDirectWriteCensusLines(registry, base) {
    const stores = registry.stores ?? [];
    const underReview = stores.filter((store) => store.review?.state === 'under-review').length;
    const approved = stores.filter((store) => store.review?.state === 'approved').length;
    const surfaces = DIRECT_WRITE_FACT_SETS.reduce((total, factSet) => total + (registry[factSet] ?? []).length, 0);
    const census = `direct-write registry: ${toCount(stores.length, 'transport-direct store')} ` +
        `(${underReview} under review, ${approved} approved); ${surfaces} surfaces; ` +
        toExceptionCensus(toExceptions(registry));
    if (base.kind === 'unavailable') {
        return [census, `against ${base.label}: base not available`];
    }
    const differences = [
        ...DIRECT_WRITE_SCOPE_LISTS.flatMap((listName) =>
            computeScopeDifferences(listName, registry[listName] ?? [], base.registry[listName] ?? [])
        ),
        ...['stores', ...DIRECT_WRITE_FACT_SETS].flatMap((listName) =>
            computeListDifferences(listName, registry[listName] ?? [], base.registry[listName] ?? [])
        ),
        ...computeExceptionDifferences(toExceptions(registry), toExceptions(base.registry))
    ];
    const count = (marker) => differences.filter((line) => line.startsWith(marker)).length;
    return [
        census,
        `against ${base.label}: +${count('+ ')} -${count('- ')} ~${count('~ ')}`,
        ...differences
    ];
}

function toExceptionCensus(exceptions) {
    const approved = exceptions.filter((exception) => exception.state === 'approved').length;
    const pending = exceptions.filter((exception) => exception.state === 'approved-pending-conditions').length;
    const open = exceptions.reduce((total, exception) => total + toOpenConditionIds(exception).length, 0);
    return `${toCount(exceptions.length, 'exception')} (${approved} approved, ${pending} pending conditions; ` +
        `${toCount(open, 'condition')} open)`;
}

function toExceptions(registry) {
    return (registry.stores ?? []).flatMap((store) => Array.isArray(store.exceptions) ? store.exceptions : []);
}

/** An exception added, removed, or changed, with its state when that moved; the store's own line shows it too. */
function computeExceptionDifferences(exceptions, baseExceptions) {
    const baseById = new Map(baseExceptions.map((exception) => [exception.id, exception]));
    const ids = new Set(exceptions.map((exception) => exception.id));
    const lines = [];
    for (const exception of exceptions) {
        const baseException = baseById.get(exception.id);
        if (baseException === undefined) {
            lines.push(`+ exception ${exception.id} (${exception.state})`);
        }
        else if (baseException.state !== exception.state) {
            lines.push(`~ exception ${exception.id}: state ${baseException.state} -> ${exception.state}`);
        }
        else if (JSON.stringify(baseException) !== JSON.stringify(exception)) {
            lines.push(`~ exception ${exception.id} (${exception.state})`);
        }
    }
    for (const baseException of baseExceptions.filter((candidate) => !ids.has(candidate.id))) {
        lines.push(`- exception ${baseException.id} (${baseException.state})`);
    }
    return lines;
}

function toCount(count, noun) {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function computeScopeDifferences(listName, values, baseValues) {
    const current = new Set(values.map(toScopeValue));
    const previous = new Set(baseValues.map(toScopeValue));
    return [
        ...[...current].filter((value) => !previous.has(value)).map((value) => `+ scope ${listName} ${value}`),
        ...[...previous].filter((value) => !current.has(value)).map((value) => `- scope ${listName} ${value}`)
    ];
}

function toScopeValue(value) {
    return typeof value === 'string' ? value : `${value.path}#${value.name}`;
}

function computeListDifferences(listName, entries, baseEntries) {
    const baseById = new Map(baseEntries.map((entry) => [entry.id, entry]));
    const ids = new Set(entries.map((entry) => entry.id));
    const lines = [];
    for (const entry of entries) {
        const baseEntry = baseById.get(entry.id);
        if (baseEntry === undefined) {
            lines.push(`+ ${toEntryLabel(listName, entry)}`);
        }
        else if (JSON.stringify(baseEntry) !== JSON.stringify(entry)) {
            lines.push(`~ ${toEntryLabel(listName, entry)}${toReviewChange(baseEntry, entry)}`);
        }
    }
    for (const baseEntry of baseEntries.filter((candidate) => !ids.has(candidate.id))) {
        lines.push(`- ${toEntryLabel(listName, baseEntry)}`);
    }
    return lines;
}

function toEntryLabel(listName, entry) {
    return `${listName} ${entry.id} (${entry.class})`;
}

function toReviewChange(baseEntry, entry) {
    const before = baseEntry.review?.state;
    const after = entry.review?.state;
    return before === after ? '' : `: review ${before ?? 'none'} -> ${after ?? 'none'}`;
}
