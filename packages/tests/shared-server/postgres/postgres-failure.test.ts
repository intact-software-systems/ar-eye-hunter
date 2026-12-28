import { describe, expect, it } from 'vitest';

import { isPostgresServerFailure, isPostgresValueRefusal } from '@shared-server/postgres/postgres-failure.ts';

function toCodedError(code: string, cause?: Error): Error {
    return Object.assign(new Error('failed', cause === undefined ? undefined : { cause }), { code });
}

describe('PostgreSQL failure judgement', () => {
    it.each([
        ['a connection exception', '08006'],
        ['a full disk', '53100'],
        ['too many connections', '53300'],
        ['a shutdown', '57P01'],
        ['a system error', '58030'],
        ['a connection the driver found closed', 'CONNECTION_CLOSED'],
        ['a connection the driver destroyed', 'CONNECTION_DESTROYED'],
        ['a driver pool that ended', 'CONNECTION_ENDED'],
        ['a connection attempt that timed out', 'CONNECT_TIMEOUT'],
        ['a refused connection', 'ECONNREFUSED'],
        ['a reset connection', 'ECONNRESET'],
        ['a broken pipe', 'EPIPE'],
        ['an unresolved host', 'ENOTFOUND']
    ])('takes %s for a failure of the server', (_name, code) => {
        expect(isPostgresServerFailure(toCodedError(code))).toBe(true);
        expect(isPostgresValueRefusal(toCodedError(code))).toBe(false);
    });

    it('finds a server failure that another error wraps', () => {
        const wrapped = new Error('The room could not be read', { cause: toCodedError('ECONNREFUSED') });

        expect(isPostgresServerFailure(new Error('The command failed', { cause: wrapped }))).toBe(true);
        expect(isPostgresServerFailure(new AggregateError([new Error('first'), toCodedError('ECONNREFUSED')]))).toBe(true);
    });

    it('ends on errors that name each other as cause', () => {
        const first = new Error('first');
        first.cause = new Error('second', { cause: first });

        expect(isPostgresServerFailure(first)).toBe(false);
    });

    it.each([
        ['a text too long for its column', '22001', true],
        ['a number out of range', '22003', true],
        ['a time out of range', '22008', true],
        ['a character jsonb refuses', '22P05', true],
        ['a division by zero in the statement', '22012', false],
        ['a statement that ran out of its own time', '57014', false],
        ['a text the encoding refuses', '22021', true],
        ['an index row beyond its limit', '54000', true],
        ['a broken constraint', '23514', false],
        ['a missing table', '42P01', false],
        ['a serialization failure', '40001', false]
    ])('leaves %s with its row', (_name, code, refusesValue) => {
        expect(isPostgresServerFailure(toCodedError(code))).toBe(false);
        expect(isPostgresValueRefusal(toCodedError(code))).toBe(refusesValue);
    });

    it('judges by code and never by text', () => {
        expect(isPostgresServerFailure(new Error('connect ECONNREFUSED 127.0.0.1:5432'))).toBe(false);
        expect(isPostgresValueRefusal(new TypeError('invalid byte sequence'))).toBe(false);
    });
});
