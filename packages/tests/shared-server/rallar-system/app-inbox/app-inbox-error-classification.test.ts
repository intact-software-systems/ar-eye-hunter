import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it
} from 'vitest';

import { AppInboxIdempotencyConflictError, AppInboxReservationConflictError } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { classifyAppInboxError, isAppInboxRetryableConflict } from '@shared-server/rallar-system/app-inbox/app-inbox-error-classification.ts';
import { AuthMutationRejectedError } from '@shared-server/rallar-system/auth/mutation/auth-mutation-rejected-error.ts';
import { GroupAlreadyExistsError, GroupMutationRejectedError } from '@shared-server/rallar-system/group-state/mutation/group-mutation-contracts.ts';
import { GroupConnectDeniedError } from '@shared-server/rallar-system/group-state/mutation/group-mutation-rejection-codes.ts';
import { GroupPolicyDeniedError } from '@shared-server/rallar-system/group-state/policy/group-policy-result.ts';
import { GroupTopologyConfigValidationError } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import { GROUP_CONNECT_REJECTION_CODES } from '@shared/api/group-lifecycle/group-connect-rejection-codes.ts';
import { assertValidRallarRouteId } from '@shared/api/rallar-validation.ts';
import { toError } from '@shared/resilience/to-error.ts';

describe('AppInbox error classification', () => {
    it('serializes typed validation issues into the current failure contract', () => {
        const classification = classifyAppInboxError(
            new GroupTopologyConfigValidationError([
                {
                    code: 'invalid-positive-integer',
                    path: ['degreeLimit'],
                    message: 'degreeLimit must be a positive integer',
                    details: { value: 0 }
                }
            ])
        );

        expect(classification).toEqual({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code: 'group-topology-config-validation-failed',
            result: {
                type: 'app-inbox-failure',
                code: 'group-topology-config-validation-failed',
                status: 422,
                message: 'Group topology config validation failed',
                issues: [
                    {
                        code: 'invalid-positive-integer',
                        path: ['degreeLimit'],
                        message: 'degreeLimit must be a positive integer',
                        details: { value: 0 }
                    }
                ],
                denial: null,
                retry: null
            }
        });
    });

    it('uses typed status and denial data instead of reflecting arbitrary errors', () => {
        const classification = classifyAppInboxError(
            new AuthMutationRejectedError('Session credentials are invalid', 401)
        );

        expect(classification).toMatchObject({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code: 'auth-mutation-rejected',
            result: {
                code: 'auth-mutation-rejected',
                status: 401,
                denial: {
                    code: 'auth-mutation-rejected',
                    message: 'Session credentials are invalid',
                    details: null
                }
            }
        });
    });

    it('serializes current JSON-safe policy denial details', () => {
        const classification = classifyAppInboxError(
            new GroupPolicyDeniedError({
                allowed: false,
                code: 'group-policy-denied',
                message: 'The mutation is forbidden',
                details: { visibility: 'summary' }
            })
        );

        expect(classification).toMatchObject({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code: 'group-policy-denied',
            result: {
                code: 'group-policy-denied',
                status: 403,
                denial: {
                    details: { visibility: 'summary' }
                }
            }
        });
    });

    it('fails closed when a JavaScript caller forges non-JSON policy details', () => {
        const forgedError = Reflect.construct(GroupPolicyDeniedError, [{
            allowed: false,
            code: 'group-policy-denied',
            message: 'The mutation is forbidden',
            details: { amount: 1n }
        }]);

        expect(classifyAppInboxError(forgedError)).toMatchObject({
            kind: 'terminal',
            queueFailure: 'operational',
            code: 'app-inbox-failure-metadata-invalid',
            result: {
                code: 'app-inbox-failure-metadata-invalid',
                status: 500
            }
        });
    });

    it('classifies an existing group as a terminal conflict', () => {
        const classification = classifyAppInboxError(
            new GroupAlreadyExistsError('Group already exists: room-1')
        );

        expect(classification).toEqual({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code: 'group-already-exists',
            result: {
                type: 'app-inbox-failure',
                code: 'group-already-exists',
                status: 409,
                message: 'Group already exists: room-1',
                issues: null,
                denial: null,
                retry: null
            }
        });
    });

    it.each(['22003', '22021', '54000'])('ends a command whose value the database refuses with %s', (code) => {
        const refused = Object.assign(new Error('invalid byte sequence for encoding "UTF8"'), { code });

        expect(classifyAppInboxError(refused)).toEqual({
            kind: 'terminal',
            queueFailure: 'operational',
            code: 'app-inbox-value-refused',
            result: {
                type: 'app-inbox-failure',
                code: 'app-inbox-value-refused',
                status: 400,
                message: 'The command holds a value that cannot be stored',
                issues: null,
                denial: null,
                retry: null
            }
        });
    });

    it.each(['22012', '23505', '23514', '42P01', '57014', 'ECONNREFUSED'])('still retries a command that failed with %s', (code) => {
        expect(classifyAppInboxError(Object.assign(new Error('failed'), { code }))).toMatchObject({ kind: 'retryable', code });
    });

    it.each([...GROUP_CONNECT_REJECTION_CODES])('maps the %s connect conflict to its own 409', (code) => {
        expect(classifyAppInboxError(new GroupConnectDeniedError(code, `Rejected: ${code}`))).toEqual({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code,
            result: {
                type: 'app-inbox-failure',
                code,
                status: 409,
                message: `Rejected: ${code}`,
                issues: null,
                denial: null,
                retry: null
            }
        });
    });

    it('keeps generic group mutation rejections as bad requests', () => {
        expect(
            classifyAppInboxError(new GroupMutationRejectedError('The mutation is invalid'))
        ).toMatchObject({
            kind: 'terminal',
            queueFailure: 'command-rejected',
            code: 'group-mutation-rejected',
            result: {
                code: 'group-mutation-rejected',
                status: 400
            }
        });
    });

    it.each([
        ['group-state-repository-invariant-corruption', 500],
        ['client-state-event-collision', 409],
        ['state-mutation-outbox-collision', 409]
    ])('keeps %s as an operational queue failure', (code, status) => {
        const error = Object.assign(new Error('Persistence failed'), { code });
        expect(classifyAppInboxError(error)).toMatchObject({ kind: 'terminal', queueFailure: 'operational', result: { code, status } });
    });

    it.each([
        ['a date that is no date', () => Temporal.PlainDate.from('soon')],
        ['a text that is no Unicode', () => encodeURIComponent('\ud800')]
    ])('refuses a command with %s, which fails the same way each time', (_name, run) => {
        expect(classifyAppInboxError(catchError(run))).toMatchObject({
            kind: 'terminal',
            result: { code: 'app-inbox-malformed-command', status: 400, message: 'App inbox command is malformed' }
        });
    });

    it('says which rule of the Rallar validation a refused command breaks', () => {
        const error = catchError(() => assertValidRallarRouteId('a'.repeat(129)));

        expect(classifyAppInboxError(error)).toMatchObject({
            kind: 'terminal',
            result: {
                code: 'app-inbox-malformed-command',
                status: 400,
                message: '$: Route ID must be at most 128 characters.'
            }
        });
    });

    it('retries a command that met a server without free memory', () => {
        expect(classifyAppInboxError(new RangeError('Out of memory')).kind).toBe('retryable');
    });

    it('keeps malformed commands as operational failures', () => {
        expect(classifyAppInboxError(new TypeError('Malformed persisted command'))).toMatchObject({
            kind: 'terminal',
            queueFailure: 'operational',
            result: { status: 400 }
        });
    });

    it.each([
        {
            name: 'reservation conflict',
            error: new AppInboxReservationConflictError({
                topicId: 'app-inbox.group-state',
                resourceId: 'request-1',
                contextId: 'group-1'
            }),
            kind: 'retryable'
        },
        {
            name: 'idempotency conflict',
            error: new AppInboxIdempotencyConflictError('request-1', 'existing', 'received'),
            kind: 'terminal'
        },
        {
            name: 'domain rejection',
            error: new GroupMutationRejectedError('The mutation is invalid'),
            kind: 'terminal'
        },
        {
            name: 'boundary type failure',
            error: new TypeError('The command is malformed'),
            kind: 'terminal'
        },
        {
            name: 'unclassified runtime failure',
            error: new Error('The database connection was interrupted'),
            kind: 'retryable'
        }
    ])('classifies $name by its current typed contract', ({ error, kind }) => {
        expect(classifyAppInboxError(error).kind).toBe(kind);
    });

    it.each([
        { code: 'resource-inbox-lost-reservation', conflict: true },
        { code: 'runtime-state-write-conflict', conflict: true },
        { code: 'state-snapshot-read-conflict', conflict: true },
        { code: 'group-topology-commit-conflict', conflict: true },
        { code: 'app-inbox-transient', conflict: false },
        { code: 'ECONNRESET', conflict: false }
    ])('treats $code as an optimistic conflict: $conflict', ({ code, conflict }) => {
        const error = Object.assign(new Error('The write did not apply'), { code });

        expect(classifyAppInboxError(error).kind).toBe('retryable');
        expect(isAppInboxRetryableConflict(error)).toBe(conflict);
    });
});

function catchError(run: () => object | string): Error {
    try {
        run();
    }
    catch (error) {
        return toError(error);
    }
    throw new Error('Expected an error');
}
