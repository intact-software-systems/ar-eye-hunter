import { describe, expect, it } from 'vitest';

import { computeDirectWriteFindings } from '../../../../scripts/direct-write-check/compute-direct-write-findings.mjs';

const BASIS = 'Read the opener and its worker trigger in the named file.';
const OWNER = 'packages/shared/alm/receipt-record/al-receipt-record.ts#ALReceiptRecord.writeConfirmation';

describe('direct-write findings', () => {
    it('reports nothing when every fact has its entry with the same attributes', () => {
        const facts = { transactionOpeners: [{ id: 'packages/a.ts#sweep', count: 2 }] };
        const registry = { transactionOpeners: [{ id: 'packages/a.ts#sweep', count: 2, class: 'downstream-work', basis: BASIS }] };

        expect(computeDirectWriteFindings(facts, registry)).toEqual([]);
    });

    it('reports an unregistered fact, a stale entry and a changed attribute together, sorted', () => {
        const facts = {
            transactionOpeners: [{ id: 'packages/b.ts#write', count: 1 }, { id: 'packages/a.ts#sweep', count: 3 }],
            sqlWriteFiles: [{ id: 'packages/c.ts', statements: ['insert:resource_inbox', 'update:resource_inbox'] }]
        };
        const registry = {
            transactionOpeners: [
                { id: 'packages/a.ts#sweep', count: 2, class: 'downstream-work', basis: BASIS },
                { id: 'packages/z.ts#gone', count: 1, class: 'downstream-work', basis: BASIS }
            ],
            sqlWriteFiles: [{ id: 'packages/c.ts', statements: ['insert:resource_inbox'], class: 'passive-statement', basis: BASIS }]
        };

        expect(computeDirectWriteFindings(facts, registry).map((finding) => finding.line)).toEqual([
            'direct-write.changed sqlWriteFiles packages/c.ts: statements registered ["insert:resource_inbox"], ' +
            'found ["insert:resource_inbox","update:resource_inbox"]',
            'direct-write.changed transactionOpeners packages/a.ts#sweep: count registered 2, found 3',
            'direct-write.stale-entry transactionOpeners packages/z.ts#gone',
            'direct-write.unregistered transactionOpeners packages/b.ts#write'
        ]);
    });

    it('tells the author of an unregistered write what a proposal must say first', () => {
        const [finding] = computeDirectWriteFindings({ admissionBackendWrites: [{ id: 'packages/a.ts#admit', count: 1 }] }, {});

        expect(finding?.advice).toBe(
            'If this write is on an incoming path, the proposal must first say "This writes outside AppInbox" ' +
                '(convergent-service-writing.md, "Writes outside AppInbox"). Code for such a write follows only after the ' +
                'maintainer approves it; without that approval, remove the write. Registering it records that it exists; ' +
                'it is not an approval.'
        );
    });

    it('tells the author of a widened transport-direct surface that the store under review needs an approval first', () => {
        const entry = { id: 'packages/a.ts#admit', count: 1, class: 'transport-direct', stores: ['alm-x'], basis: BASIS };
        const [widened] = computeDirectWriteFindings(
            { admissionBackendWrites: [{ id: 'packages/a.ts#admit', count: 2 }] },
            { admissionBackendWrites: [entry] }
        );
        const [moved] = computeDirectWriteFindings(
            { transactionOpeners: [{ id: 'packages/a.ts#sweep', count: 2 }] },
            { transactionOpeners: [{ id: 'packages/a.ts#sweep', count: 1, class: 'downstream-work', basis: BASIS }] }
        );

        expect(widened?.advice).toBe(
            'This surface belongs to a store under review. If the change adds a write (a larger count, a new statement ' +
                'or method), it widens that store and needs the maintainer\'s approval first (convergent-service-writing.md, ' +
                '"Writes outside AppInbox"); without that approval, remove the change. If it only removes a write, update ' +
                'the entry and the review pins.'
        );
        expect(moved?.advice).toBe('Update the entry to what the source now holds, and say in the pull request why it changed.');
    });

    it('reports an exception write that widened or is gone, in the words of the rule', () => {
        const registered = { owner: OWNER, callers: ['packages/a.ts#A.count'], selfCalls: [], portCalls: { set: 1 } };
        const gone = { ...registered, owner: `${OWNER}Gone` };
        const registry = {
            stores: [{ id: 'alm-x', exceptions: [{ id: 'alm-x/row', writes: [registered, gone] }] }]
        };
        const facts = {
            exceptionWrites: [
                { id: OWNER, declared: true, callers: ['packages/a.ts#A.count', 'packages/b.ts#B.retry'], selfCalls: [], portCalls: { set: 2 } },
                { id: `${OWNER}Gone`, declared: false }
            ]
        };

        const findings = computeDirectWriteFindings(facts, registry);

        expect(findings.map((finding) => finding.line)).toEqual([
            `direct-write.exception-changed exceptions alm-x/row: write ${OWNER}: callers registered ` +
            '["packages/a.ts#A.count"], found ["packages/a.ts#A.count","packages/b.ts#B.retry"]',
            `direct-write.exception-changed exceptions alm-x/row: write ${OWNER}: portCalls registered {"set":1}, ` +
            'found {"set":2}',
            `direct-write.exception-stale exceptions alm-x/row: write ${OWNER}Gone is not declared in the analysed source`
        ]);
        expect(findings[0]?.advice).toBe(
            'The maintainer approved this exception for one row and the write that produces it. A new caller, self call ' +
                'or port call widens that write, which ends the exception: it needs the maintainer\'s ruling first, put ' +
                'as "This writes outside AppInbox" (convergent-service-writing.md, "Writes outside AppInbox"); without ' +
                'that ruling, remove the change. If the change only removes a call, update the exception\'s writes and ' +
                'the review pins.'
        );
        expect(findings[2]?.advice).toBe(
            'Re-key the write to the owner that now holds it, in the exception and the review pins, and say in the pull ' +
                'request where it moved; a write that no longer exists leaves the exception covering nothing.'
        );
    });
});
