import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { BrowserPushManager } from '@shared-web/browser/rooms/events/request-device-push-subscription.ts';
import { disableRoomTurnAlerts, enableRoomTurnAlerts } from '@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { decodeBase64Url } from '@shared/encoding/base64url.ts';

const room = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const requestId = 'turn-alert-request-0001';
const endpoint = 'https://web.push.apple.com/device';
const applicationServerKey = 'B' + 'A'.repeat(86);
const keys = { p256dh: applicationServerKey, auth: 'A'.repeat(22) };
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'session', accessToken: 'token', expiresAtEpochMs: 9_999_999_999_999 };

let session: AuthSession | undefined;
let permission: NotificationPermission;
let requests: { readonly path: string; readonly body: object; }[];
let answer: object;

beforeEach(() => {
    session = ada;
    permission = 'granted';
    requests = [];
    answer = { status: 'enabled' };
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('Notification', { requestPermission: async () => permission });
    vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
        expect(init.method).toBe('POST');
        expect(new Headers(init.headers).get('authorization')).toBe('Bearer token');
        requests.push({ path, body: JSON.parse(String(init.body)) });
        return Response.json(answer);
    });
});
afterEach(() => vi.unstubAllGlobals());

function createPushManager(isSubscribed: boolean): BrowserPushManager {
    const device = {
        endpoint,
        options: { applicationServerKey: Uint8Array.from(decodeBase64Url(applicationServerKey).right!).buffer, userVisibleOnly: true },
        toJSON: () => ({ endpoint, keys })
    };
    return { getSubscription: async () => isSubscribed ? device : null, subscribe: async () => device };
}

const browser = { session: () => session };
const path = `/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/move-list/turn-alerts/requests/${requestId}`;

it('enables and disables this device for one room', async () => {
    await expect(enableRoomTurnAlerts(browser, room, { manager: createPushManager(false), applicationServerKey, requestId })).resolves.toEqual(answer);
    answer = { status: 'disabled' };
    await expect(disableRoomTurnAlerts(browser, room, { manager: createPushManager(true), requestId })).resolves.toEqual(answer);
    expect(requests).toEqual([
        { path, body: { action: 'enable', subscription: { endpoint, ...keys } } },
        { path, body: { action: 'disable', endpoint } }
    ]);
});

it('asks the server for nothing when the person denies permission, or has no device to withdraw', async () => {
    permission = 'denied';
    await expect(enableRoomTurnAlerts(browser, room, { manager: createPushManager(false), applicationServerKey, requestId }))
        .resolves.toEqual({ status: 'denied' });
    await expect(disableRoomTurnAlerts(browser, room, { manager: createPushManager(false), requestId })).resolves.toEqual({ status: 'disabled' });
    expect(requests).toEqual([]);
});

it('returns a refusal as a value, and rejects the answer to another change', async () => {
    const enable = () => enableRoomTurnAlerts(browser, room, { manager: createPushManager(true), applicationServerKey, requestId });
    answer = { status: 'refused', code: 'too-many-devices' };
    await expect(enable()).resolves.toEqual(answer);
    answer = { status: 'disabled' };
    await expect(enable()).rejects.toThrow(/another change/);
});

it('enables nothing for a session that was replaced while the person was asked', async () => {
    vi.stubGlobal('Notification', {
        requestPermission: async () => {
            session = { ...ada, clientId: 'ben', sessionId: 'other-session' };
            return 'granted';
        }
    });
    await expect(enableRoomTurnAlerts(browser, room, { manager: createPushManager(true), applicationServerKey, requestId }))
        .rejects.toThrow(/obsolete session/);
    expect(requests).toEqual([]);
});
