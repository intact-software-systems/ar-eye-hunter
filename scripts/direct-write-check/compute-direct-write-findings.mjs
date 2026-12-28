import { DIRECT_WRITE_FACT_SETS } from './direct-write-registry.mjs';

const UNREGISTERED_ADVICE =
    'If this write is on an incoming path, the proposal must first say "This writes outside AppInbox" ' +
    '(convergent-service-writing.md, "Writes outside AppInbox"). Code for such a write follows only after the ' +
    'maintainer approves it; without that approval, remove the write. Registering it records that it exists; ' +
    'it is not an approval.';
const STALE_ADVICE = 'Remove the entry, or re-key it to the owner that now holds the write; neither changes a review.';
const CHANGED_ADVICE = 'Update the entry to what the source now holds, and say in the pull request why it changed.';
const WIDENED_STORE_ADVICE =
    'This surface belongs to an ALM transport store. If the change adds a write (a larger count, a new statement or ' +
    'method), it widens that store and needs the maintainer\'s approval first (convergent-service-writing.md, ' +
    '"Writes outside AppInbox"); without that approval, remove the change. If it only removes a write, update the ' +
    'entry and the review pins.';
const WIDENED_EXCEPTION_ADVICE =
    'The maintainer approved this exception for one row and the write that produces it. A new caller, self call or ' +
    'port call widens that write, which ends the exception: it needs the maintainer\'s ruling first, put as "This ' +
    'writes outside AppInbox" (convergent-service-writing.md, "Writes outside AppInbox"); without that ruling, remove ' +
    'the change. If the change only removes a call, update the exception\'s writes and the review pins.';
const STALE_EXCEPTION_ADVICE =
    'Re-key the write to the owner that now holds it, in the exception and the review pins, and say in the pull ' +
    'request where it moved; a write that no longer exists leaves the exception covering nothing.';
const EXCEPTION_WRITE_ATTRIBUTES = ['callers', 'selfCalls', 'portCalls'];

/**
 * Compares source facts with registry entries in both directions, a fact's identity being its fact set and id, and
 * each exception's registered writes with what the source holds for their owners.
 */
export function computeDirectWriteFindings(facts, registry) {
    const findings = [
        ...DIRECT_WRITE_FACT_SETS.flatMap((factSet) =>
            computeFactSetFindings(factSet, facts[factSet] ?? [], registry[factSet] ?? [])
        ),
        ...computeExceptionWriteFindings(facts.exceptionWrites ?? [], registry.stores ?? [])
    ];
    return findings.toSorted((left, right) => left.line < right.line ? -1 : left.line > right.line ? 1 : 0);
}

function computeFactSetFindings(factSet, facts, entries) {
    const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
    const factIds = new Set(facts.map((fact) => fact.id));
    const findings = [];
    for (const fact of facts) {
        const entry = entriesById.get(fact.id);
        if (entry === undefined) {
            findings.push(toFinding('direct-write.unregistered', `${factSet} ${fact.id}`, UNREGISTERED_ADVICE));
            continue;
        }
        findings.push(...computeAttributeFindings(factSet, fact, entry));
    }
    for (const entry of entries.filter((candidate) => !factIds.has(candidate.id))) {
        findings.push(toFinding('direct-write.stale-entry', `${factSet} ${entry.id}`, STALE_ADVICE));
    }
    return findings;
}

function computeAttributeFindings(factSet, fact, entry) {
    return Object.keys(fact)
        .filter((attribute) => attribute !== 'id')
        .filter((attribute) => JSON.stringify(fact[attribute]) !== JSON.stringify(entry[attribute]))
        .map((attribute) =>
            toFinding(
                'direct-write.changed',
                `${factSet} ${fact.id}: ${attribute} registered ${JSON.stringify(entry[attribute])}, ` +
                    `found ${JSON.stringify(fact[attribute])}`,
                entry.class === 'transport-direct' ? WIDENED_STORE_ADVICE : CHANGED_ADVICE
            )
        );
}

function computeExceptionWriteFindings(exceptionWrites, stores) {
    const factsByOwner = new Map(exceptionWrites.map((fact) => [fact.id, fact]));
    return stores.flatMap((store) => store.exceptions ?? []).flatMap((exception) =>
        exception.writes.flatMap((write) => {
            const fact = factsByOwner.get(write.owner);
            const subject = `exceptions ${exception.id}: write ${write.owner}`;
            if (fact?.declared !== true) {
                return [
                    toFinding(
                        'direct-write.exception-stale',
                        `${subject} is not declared in the analysed source`,
                        STALE_EXCEPTION_ADVICE
                    )
                ];
            }
            return EXCEPTION_WRITE_ATTRIBUTES
                .filter((attribute) => JSON.stringify(fact[attribute]) !== JSON.stringify(write[attribute]))
                .map((attribute) =>
                    toFinding(
                        'direct-write.exception-changed',
                        `${subject}: ${attribute} registered ${JSON.stringify(write[attribute])}, ` +
                            `found ${JSON.stringify(fact[attribute])}`,
                        WIDENED_EXCEPTION_ADVICE
                    )
                );
        })
    );
}

function toFinding(code, subject, advice) {
    return { code, line: `${code} ${subject}`, advice };
}
