import {
    expect,
    it,
    vi
} from 'vitest';

vi.mock('../../local-api.ts', () => ({}));

it('keeps simulated pushes in the test process and only forwards local traffic', async () => {
    vi.stubEnv('RALLAR_WEB_PUSH_VAPID_JSON', undefined);
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
        requests.push(url);
        return new Response(null, { status: 400 });
    });
    try {
        await import('../../browser/game-night/alerts/test-push-provider.ts');

        const subscription = 'https://web.push.apple.com/table-test-' + crypto.randomUUID();
        const reply = await fetch(subscription, { method: 'POST' });
        expect(reply.status).toBe(201);
        await expect(fetch('https://fcm.googleapis.com/unexpected', { method: 'POST' })).rejects.toThrow();

        const local = 'http://127.0.0.1:18281/api/config';
        await fetch(local);
        expect(requests).toEqual([local]);
    }
    finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    }
});
