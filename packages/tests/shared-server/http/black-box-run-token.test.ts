import { describe, expect, it } from 'vitest';

import { signRallarBlackBoxOperatorToken, verifyRallarBlackBoxOperatorToken } from '@shared-server/http/black-box-operator-token.ts';
import {
    signRallarBlackBoxRunToken,
    verifyRallarBlackBoxRunToken,
    type RallarBlackBoxRunTokenSubject
} from '@shared-server/http/black-box-run-token.ts';

const secret = 'shared-signing-secret';
const subject: RallarBlackBoxRunTokenSubject = { runId: 'run', agentId: 'agent', runCreatedAtEpochMs: 1_000 };
const token = signRallarBlackBoxRunToken({
    secret,
    subject,
    issuedAtEpochMs: 2_000,
    expiresAtEpochMs: 3_000,
    tokenId: 'token-id'
});

describe('black-box run token', () => {
    it('is valid for the run, the agent and the time it names', () => {
        expect(verifyRallarBlackBoxRunToken({ token, secret, subject, nowEpochMs: 2_999 }).right).toEqual(subject);
    });

    it.for([
        { name: 'another run', change: { subject: { ...subject, runId: 'other' } }, refusal: 'wrong-subject' },
        { name: 'another agent', change: { subject: { ...subject, agentId: 'other' } }, refusal: 'wrong-subject' },
        {
            name: 'a later run of the same name',
            change: { subject: { ...subject, runCreatedAtEpochMs: 1_001 } },
            refusal: 'wrong-subject'
        },
        { name: 'its end time', change: { nowEpochMs: 3_000 }, refusal: 'expired' },
        { name: 'another secret', change: { secret: 'other' }, refusal: 'bad-signature' },
        { name: 'no token', change: { token: undefined }, refusal: 'missing-token' },
        { name: 'changed claims', change: { token: withChangedClaims(token) }, refusal: 'bad-signature' },
        { name: 'text that is no token', change: { token: 'text' }, refusal: 'malformed' }
    ])('is refused for $name', ({ change, refusal }) => {
        expect(verifyRallarBlackBoxRunToken({ token, secret, subject, nowEpochMs: 2_500, ...change }).left).toBe(refusal);
    });

    it('is no operator token, and an operator token is no run token, under the same secret', async () => {
        const operatorToken = await signRallarBlackBoxOperatorToken({
            secret,
            subject: 'agent',
            sessionId: 'session',
            issuedAtEpochMs: 2_000,
            expiresAtEpochMs: 3_000
        });

        expect((await verifyRallarBlackBoxOperatorToken({ token, secret, nowEpochMs: 2_500 })).ok).toBe(false);
        expect(verifyRallarBlackBoxRunToken({ token: operatorToken, secret, subject, nowEpochMs: 2_500 }).left).toBe(
            'invalid-claims'
        );
    });
});

function withChangedClaims(signed: string): string {
    const [header, claims, signature] = signed.split('.');
    const changed = { ...JSON.parse(Buffer.from(claims!, 'base64url').toString()), agentId: 'other' };
    return [header, Buffer.from(JSON.stringify(changed)).toString('base64url'), signature].join('.');
}
