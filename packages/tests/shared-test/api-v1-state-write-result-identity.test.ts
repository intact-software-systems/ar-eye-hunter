import { describe, expect, it } from 'vitest';
import { validatePersistedAppInboxResult } from '../../shared-test/black-box-runner/state-write-evidence/api-v1-state-write-result-evidence.ts';

describe('API-v1 persisted black-box result identity', () => {
    it('accepts only the current typed AppInbox failure contract', () => {
        const currentFailure = {
            type: 'app-inbox-failure',
            code: 'group-mutation-rejected',
            status: 409,
            message: 'Group mutation was rejected',
            issues: null,
            denial: null,
            retry: null
        };

        expect(
            validatePersistedAppInboxResult({
                commandType: 'GROUP_UPDATE',
                commandIds: ['group-update'],
                resultStatus: 'FAILED',
                resultResource: JSON.stringify(currentFailure)
            }).valid
        ).toBe(true);
        expect(
            validatePersistedAppInboxResult({
                commandType: 'GROUP_UPDATE',
                commandIds: ['group-update'],
                resultStatus: 'FAILED',
                resultResource: JSON.stringify({ message: 'old failure' })
            })
        ).toMatchObject({ valid: false, failure: 'malformed-failure-result' });
    });

    it('rejects a valid same-type auth result swapped across commands', () => {
        const swapped = {
            requestId: 'auth-second',
            clientId: 'client-second',
            username: 'second',
            displayName: null,
            registeredAtEpochMs: 2
        };
        expect(
            validatePersistedAppInboxResult({
                commandType: 'AUTH_USER_REGISTER',
                commandIds: ['auth-first'],
                resultStatus: 'COMPLETED',
                resultResource: JSON.stringify(swapped),
                requireAuthoritativeReceipt: true
            }).valid
        ).toBe(false);
        expect(
            validatePersistedAppInboxResult({
                commandType: 'AUTH_USER_REGISTER',
                commandIds: ['auth-second'],
                resultStatus: 'COMPLETED',
                resultResource: JSON.stringify(swapped),
                requireAuthoritativeReceipt: true
            }).valid
        ).toBe(true);
    });

    it('rejects a valid RTC RTT result swapped across commands', () => {
        const swapped = {
            requestId: 'rtt-second',
            accepted: true,
            reason: 'accepted',
            affectedGroups: [],
            updated: true
        };
        expect(
            validatePersistedAppInboxResult({
                commandType: 'RTC_RTT_SUBMIT',
                commandIds: ['rtt-first'],
                resultStatus: 'COMPLETED',
                resultResource: JSON.stringify(swapped),
                requireAuthoritativeReceipt: true
            }).valid
        ).toBe(false);
        expect(
            validatePersistedAppInboxResult({
                commandType: 'RTC_RTT_SUBMIT',
                commandIds: ['rtt-second'],
                resultStatus: 'COMPLETED',
                resultResource: JSON.stringify(swapped),
                requireAuthoritativeReceipt: true
            }).valid
        ).toBe(true);
    });

    it.each([
        { status: 'accepted', requestId: 'dead-link-1', endsAtEpochMs: 150_001 },
        { status: 'refused', requestId: 'dead-link-1', reason: 'no-free-place' }
    ])('accepts the $status RTC dead-link report result of its own command only', (result) => {
        const isValidFor = (commandId: string) =>
            validatePersistedAppInboxResult({
                commandType: 'RTC_DEAD_LINK_REPORT',
                commandIds: [commandId],
                resultStatus: 'COMPLETED',
                resultResource: JSON.stringify(result),
                requireAuthoritativeReceipt: true
            }).valid;
        expect(isValidFor('dead-link-1')).toBe(true);
        expect(isValidFor('dead-link-2')).toBe(false);
    });
});
