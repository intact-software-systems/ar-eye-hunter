// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { clearSession, writeSession } from '@shared/api/auth.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { ContinueButtons } from '../../src/kept-table/continue-buttons.tsx';
import { useRunningTables } from '../../src/kept-table/running-tables.ts';
import { tableOf } from './table-fixture.ts';

const server = vi.hoisted((): { answer: () => Promise<readonly GroupSnapshot[]>; } => ({ answer: async () => [] }));
vi.mock('@shared-web/browser/state-read/state-snapshot-http-api.ts', () => ({ listStateGroups: () => server.answer() }));
vi.mock('../../src/opponents/opponents.ts', () => ({ readOpponents: async () => [['ben', 'Ben']] }));

let root: Root;
let container: HTMLElement;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    writeSession({ clientId: 'ada', accessToken: 'token', username: 'ada', sessionId: 'session', expiresAtEpochMs: 1 });
    container = document.createElement('div');
    root = createRoot(container);
});

afterEach(async () => {
    await act(async () => root.unmount());
    clearSession();
    vi.unstubAllGlobals();
});

function Library({ attempt }: { readonly attempt: number; }) {
    const { tables, needsSignIn } = useRunningTables('ada', attempt);
    return (
        <>
            <ContinueButtons tables={tables} open={() => {}} />
            {needsSignIn && 'Sign in'}
        </>
    );
}

const show = (attempt = 0) => act(async () => root.render(<Library attempt={attempt} />));

it('tells two games apart by the friend and by when they were opened', async () => {
    server.answer = async () => [
        tableOf({ groupId: 'first', createdAtEpochMs: Date.UTC(2027, 0, 2, 12) }),
        tableOf({ groupId: 'second', sessionIds: ['ada', 'cleo'], createdAtEpochMs: Date.UTC(2027, 0, 1, 12) })
    ];
    await show();
    const [first, second] = [...container.querySelectorAll('button')].map(({ textContent }) => textContent);
    expect(first).toMatch(/^Continue Checkers with Ben · opened .*2027/);
    expect(second).toMatch(/^Continue Checkers · opened .*2027/);
});

it('asks for a sign-in when the stored one has ended, and for nothing when the player is offline', async () => {
    server.answer = async () => {
        throw new ApiHttpError('GET', '/groups', 401, '');
    };
    await show();
    expect(container.textContent).toBe('Sign in');
    server.answer = async () => {
        throw new TypeError('offline');
    };
    await show(1);
    expect(container.textContent).toBe('');
});

it('reads the tables again after a try to open one', async () => {
    server.answer = async () => [tableOf()];
    await show();
    expect(container.querySelectorAll('button')).toHaveLength(1);
    server.answer = async () => [];
    await show(1);
    expect(container.querySelectorAll('button')).toHaveLength(0);
});
