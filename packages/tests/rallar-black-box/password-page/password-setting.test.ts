import { afterEach, expect, it, vi } from 'vitest';

import { PasswordSetting } from '../../../../apps/rallar-black-box/src/password-page/password-setting.ts';

const RESET = { username: 'player', code: 'ABCD-EFGH-JKMN-PQRS', newPassword: 'the second password' };
const CHANGE = { username: 'player', currentPassword: 'the first password', newPassword: 'the second password' };
const REPLACED = { username: 'Player', blocked: false, endedSessionCount: 1 };
const SESSION = {
    clientId: 'client-player',
    username: 'Player',
    sessionId: 'page-session',
    accessToken: 'page-token',
    expiresAtEpochMs: 9_999_999_999_999
};

afterEach(() => vi.unstubAllGlobals());

type Answer = () => Response | Promise<Response>;
const lost: Answer = () => {
    throw new TypeError('connection lost');
};
const answer = (body: object): Answer => () => Response.json(body);
const refuse = (status: number): Answer => () =>
    Response.json({
        type: 'api-mutation-failure',
        version: 'canonical.v2',
        code: 'auth-mutation-rejected',
        status,
        message: 'Refused',
        issues: null,
        denial: null,
        retry: null
    }, { status });

function createSetting(answers: Answer[]) {
    const requests: { path: string; token: string | null; body: object; }[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({
            path: new URL(url).pathname,
            token: new Headers(init.headers).get('authorization'),
            body: JSON.parse(String(init.body))
        });
        return (answers.shift() ?? lost)();
    });
    let count = 0;
    const setting = new PasswordSetting({ apiBaseUrl: 'https://api.example/', createId: () => `password-request-000${++count}` });
    return { requests, setting };
}

it('sends a lost reset again under the same id, and another password under a new one', async () => {
    const { requests, setting } = createSetting([lost, answer(REPLACED), lost]);

    await expect(setting.reset(RESET)).rejects.toThrow('connection lost');
    expect(await setting.reset(RESET)).toEqual(REPLACED);
    await expect(setting.reset({ ...RESET, newPassword: 'another password' })).rejects.toThrow();

    expect(requests[0]).toEqual({ path: '/api/auth/password/reset/requests/password-request-0001', token: null, body: RESET });
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[2].path).not.toBe(requests[0].path);
});

it('signs in, changes the password and signs out again', async () => {
    const { requests, setting } = createSetting([answer(SESSION), answer(REPLACED), answer({ loggedOut: true })]);

    expect(await setting.change(CHANGE)).toEqual(REPLACED);

    expect(requests.map(({ path, token }) => [path.replace(/password-request-\d+/u, 'id'), token])).toEqual([
        ['/api/auth/login/requests/id', null],
        ['/api/auth/password/change/requests/id', 'Bearer page-token'],
        ['/api/auth/logout/requests/id', 'Bearer page-token']
    ]);
    expect(requests[1].body).toEqual({ currentPassword: CHANGE.currentPassword, newPassword: CHANGE.newPassword });
});

it('sends a lost change again in the same session, because the old password may be gone by then', async () => {
    const { requests, setting } = createSetting([answer(SESSION), lost, answer(REPLACED), lost]);

    await expect(setting.change(CHANGE)).rejects.toThrow('connection lost');
    expect(await setting.change(CHANGE)).toEqual(REPLACED);

    expect(requests.map(({ path }) => path.split('/').at(-3))).toEqual(['login', 'change', 'change', 'logout']);
    expect(requests[2]).toEqual(requests[1]);
});

it('signs out after a refused change, and signs in again for the next one', async () => {
    const { requests, setting } = createSetting([answer(SESSION), refuse(409), lost, refuse(401)]);

    await expect(setting.change(CHANGE)).rejects.toThrow('409');
    await expect(setting.change(CHANGE)).rejects.toThrow('401');

    expect(requests.map(({ path }) => path.split('/').at(-3))).toEqual(['login', 'change', 'logout', 'login']);
});

it('gives the result of a change or a refusal without waiting for the sign-out', async () => {
    const silent: Answer = () => new Promise(() => {});
    const { setting } = createSetting([answer(SESSION), answer(REPLACED), silent, answer(SESSION), refuse(409), silent]);

    expect(await setting.change(CHANGE)).toEqual(REPLACED);
    await expect(setting.change(CHANGE)).rejects.toThrow('409');
});
