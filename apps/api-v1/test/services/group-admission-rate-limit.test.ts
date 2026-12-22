import { afterEach, setSystemTime, test } from 'bun:test';
import { Hono } from 'hono';
import assert from 'node:assert/strict';

import type { GroupRef } from '@shared/api/group-types.ts';
import { toGroupStateErrorResponse } from '../../src/group-state/group-state-route-errors.ts';
import {
    createGroupAdmissionQuota,
    GroupAdmissionRateLimitedError,
    readGroupAdmissionRateLimitDecision,
    toGroupAdmissionRateLimitConfig,
    type GroupAdmissionRateLimitConfig
} from '../../src/services/group-admission-rate-limit.ts';

afterEach(() => {
    setSystemTime();
});

test('group admission rate limit config maps every resolved policy field', () => {
    const config = toGroupAdmissionRateLimitConfig(defaultConfiguration());
    assert.equal(config.joinAdmission.principal.maxNumberToAllow, 60);
    assert.equal(config.joinAdmission.group.maxNumberToAllow, 600);
    assert.equal(config.presenceConnect.principal.maxNumberToAllow, 120);
    assert.equal(config.presenceConnect.group.maxNumberToAllow, 1200);
    for (const policy of allPolicies(config)) {
        assert.equal(policy.timebasedFilterMs, 60_000);
    }
});

test('group admission rate limit config preserves non-default resolved limits', () => {
    const config = toGroupAdmissionRateLimitConfig({
        windowMs: 12_500,
        joinPrincipal: 7,
        joinGroup: 70,
        presencePrincipal: 9,
        presenceGroup: 90
    });
    assert.equal(config.joinAdmission.principal.maxNumberToAllow, 7);
    assert.equal(config.joinAdmission.group.maxNumberToAllow, 70);
    assert.equal(config.presenceConnect.principal.maxNumberToAllow, 9);
    assert.equal(config.presenceConnect.group.maxNumberToAllow, 90);
    for (const policy of allPolicies(config)) {
        assert.equal(policy.timebasedFilterMs, 12_500);
    }
});

test('join-admission per-principal window exhausts exactly at the 61st request', () => {
    const config = toGroupAdmissionRateLimitConfig(defaultConfiguration());
    const groupRef = uniqueGroupRef('principal-exhaustion');
    for (let attempt = 1; attempt <= 60; attempt++) {
        assert.equal(
            readGroupAdmissionRateLimitDecision({
                family: 'join-admission',
                groupRef,
                principalId: 'storm-probe',
                config
            }).kind,
            'allowed',
            `attempt ${attempt}`
        );
    }
    assert.equal(
        readGroupAdmissionRateLimitDecision({
            family: 'join-admission',
            groupRef,
            principalId: 'storm-probe',
            config
        }).kind,
        'over-limit'
    );
});

test('per-principal windows are independent per group and per principal', () => {
    const config = toGroupAdmissionRateLimitConfig(defaultConfiguration());
    const stormedGroup = uniqueGroupRef('independence-stormed');
    for (let attempt = 1; attempt <= 60; attempt++) {
        readGroupAdmissionRateLimitDecision({
            family: 'join-admission',
            groupRef: stormedGroup,
            principalId: 'storm-probe',
            config
        });
    }

    assert.equal(
        readGroupAdmissionRateLimitDecision({
            family: 'join-admission',
            groupRef: stormedGroup,
            principalId: 'storm-probe',
            config
        }).kind,
        'over-limit'
    );
    assert.equal(
        readGroupAdmissionRateLimitDecision({
            family: 'join-admission',
            groupRef: uniqueGroupRef('independence-other-group'),
            principalId: 'storm-probe',
            config
        }).kind,
        'allowed',
        'same principal keeps its allowance on another group'
    );
    assert.equal(
        readGroupAdmissionRateLimitDecision({
            family: 'join-admission',
            groupRef: stormedGroup,
            principalId: 'calm-founder',
            config
        }).kind,
        'allowed',
        'another principal keeps its allowance on the stormed group'
    );
});

test('principals of a group with a 160+ character group key keep separate budgets', () => {
    const config = toGroupAdmissionRateLimitConfig(defaultConfiguration());
    const groupRef = longGroupRef('long-group-key');
    assert.ok(`${groupRef.applicationId}:${groupRef.workspaceId}:${groupRef.groupId}`.length >= 160);
    for (let attempt = 1; attempt <= 60; attempt++) {
        assert.equal(decideJoin(groupRef, 'principal-a', config), 'allowed', `attempt ${attempt}`);
    }

    assert.equal(decideJoin(groupRef, 'principal-a', config), 'over-limit');
    assert.equal(
        decideJoin(groupRef, 'principal-b', config),
        'allowed',
        'a spent principal budget does not spill onto another principal of the same group'
    );
});

test('the per-group window sheds every principal once the group budget is spent', () => {
    const config = toTinyConfig({ joinPrincipal: 100, joinGroup: 2 });
    const groupRef = uniqueGroupRef('group-budget');
    assert.equal(decideJoin(groupRef, 'first-principal', config), 'allowed');
    assert.equal(decideJoin(groupRef, 'second-principal', config), 'allowed');
    assert.equal(decideJoin(groupRef, 'third-principal', config), 'over-limit');
});

test('join-admission and presence-connect windows are separate families', () => {
    const config = toTinyConfig({ joinPrincipal: 1, joinGroup: 100 });
    const groupRef = uniqueGroupRef('family-separation');
    assert.equal(decideJoin(groupRef, 'probe', config), 'allowed');
    assert.equal(decideJoin(groupRef, 'probe', config), 'over-limit');
    assert.equal(
        readGroupAdmissionRateLimitDecision({
            family: 'presence-connect',
            groupRef,
            principalId: 'probe',
            config
        }).kind,
        'allowed',
        'exhausting join-admission leaves presence-connect untouched'
    );
});

test('over-limit requests do not consume the remaining group budget', () => {
    const config = toTinyConfig({ joinPrincipal: 1, joinGroup: 2 });
    const groupRef = uniqueGroupRef('no-denied-consumption');
    assert.equal(decideJoin(groupRef, 'probe', config), 'allowed');
    assert.equal(decideJoin(groupRef, 'probe', config), 'over-limit');
    assert.equal(
        decideJoin(groupRef, 'founder', config),
        'allowed',
        'the denied probe request left the group budget intact'
    );
});

test.each([
    { spent: 'the principal', limits: { joinPrincipal: 60, joinGroup: 600 }, others: 0, joins: 60, seconds: 1 },
    { spent: 'the principal', limits: { joinPrincipal: 4, joinGroup: 600 }, others: 0, joins: 4, seconds: 15 },
    { spent: 'the group', limits: { joinPrincipal: 60, joinGroup: 8 }, others: 0, joins: 8, seconds: 8 },
    { spent: 'each, the principal for longer', limits: { joinPrincipal: 4, joinGroup: 6 }, others: 2, joins: 4, seconds: 15 }
])('states $seconds s when $spent is spent, and admits the join then and not a second sooner', ({ limits, others, joins, seconds }) => {
    const startMs = Date.now();
    setSystemTime(startMs);
    const quota = createGroupAdmissionQuota({ ...defaultConfiguration(), ...limits });
    const join = { family: 'join-admission', groupRef: uniqueGroupRef('wait'), principalId: 'probe' } as const;
    for (let other = 1; other <= others; other++) {
        quota.require({ ...join, principalId: `other-${other}` });
    }
    for (let attempt = 1; attempt <= joins; attempt++) {
        quota.require(join);
    }

    assert.equal(readRefusal(() => quota.require(join)).retryAfterSeconds, seconds);
    setSystemTime(startMs + (seconds - 1) * 1_000);
    assert.equal(readRefusal(() => quota.require(join)).retryAfterSeconds, 1);
    setSystemTime(startMs + seconds * 1_000);
    quota.require(join);
});

test('the typed rate-limited error carries the 429 contract values', () => {
    const error = new GroupAdmissionRateLimitedError('presence-connect', 13);
    assert.equal(error.status, 429);
    assert.equal(error.code, 'group-admission-rate-limited');
    assert.equal(error.retryAfterSeconds, 13);
    assert.equal(error.message, 'Too many group presence-connect requests');
});

function readRefusal(join: () => void): GroupAdmissionRateLimitedError {
    try {
        join();
    }
    catch (error) {
        assert.ok(error instanceof GroupAdmissionRateLimitedError);
        return error;
    }
    throw new Error('The join was admitted.');
}

function decideJoin(
    groupRef: GroupRef,
    principalId: string,
    config: GroupAdmissionRateLimitConfig
) {
    return readGroupAdmissionRateLimitDecision({
        family: 'join-admission',
        groupRef,
        principalId,
        config
    }).kind;
}

function toTinyConfig(
    limits: Readonly<{ joinPrincipal: number; joinGroup: number; }>
): GroupAdmissionRateLimitConfig {
    return toGroupAdmissionRateLimitConfig({
        ...defaultConfiguration(),
        joinPrincipal: limits.joinPrincipal,
        joinGroup: limits.joinGroup
    });
}

function uniqueGroupRef(label: string): GroupRef {
    return {
        applicationId: `admission-app-${label}`,
        workspaceId: 'workspace-1',
        groupId: `group-${label}-${crypto.randomUUID()}`
    };
}

function longGroupRef(label: string): GroupRef {
    return {
        applicationId: `admission-app-${label}-${'a'.repeat(40)}`,
        workspaceId: `workspace-${'w'.repeat(40)}`,
        groupId: `group-${label}-${'g'.repeat(40)}-${crypto.randomUUID()}`
    };
}

function allPolicies(config: GroupAdmissionRateLimitConfig) {
    return [
        config.joinAdmission.principal,
        config.joinAdmission.group,
        config.presenceConnect.principal,
        config.presenceConnect.group
    ];
}

function defaultConfiguration() {
    return {
        windowMs: 60_000,
        joinPrincipal: 60,
        joinGroup: 600,
        presencePrincipal: 120,
        presenceGroup: 1_200
    } as const;
}
