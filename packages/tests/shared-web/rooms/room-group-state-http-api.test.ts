import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';

import { createRoomSnapshot, resetRoomWorkflowTestRuntime } from './room-workflow-test-runtime.ts';

const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };

describe('room group-state HTTP presence drain', () => {
    beforeEach(() => {
        resetRoomWorkflowTestRuntime();
        configureApiClient({ apiBaseUrl: 'https://api.example.test' });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('posts the drain of its own session under its request-id path and returns the snapshot', async () => {
        const { roomGroupStateHttpApi } = await import('@shared-web/browser/rooms/room-group-state-http-api.ts');
        const snapshot = createRoomSnapshot('room-1', ['session-1']);
        const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
            new Response(JSON.stringify(snapshot), { status: 200, headers: { 'content-type': 'application/json' } })
        );
        vi.stubGlobal('fetch', fetchMock);

        const drained = await roomGroupStateHttpApi.drainPresence({
            groupId: 'room-1',
            sessionId: 'session-1',
            request: { generationId: 'generation-1', principalId: 'principal-1' },
            options: { requestId: 'drain-request-0001-a1b2' },
            scope
        });

        expect(drained).toEqual(snapshot);
        const [url, init] = fetchMock.mock.calls[0] ?? [];
        expect(url).toBe(
            'https://api.example.test/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/sessions/session-1/drain/requests/drain-request-0001-a1b2'
        );
        expect(init?.method).toBe('POST');
        expect(JSON.parse(String(init?.body))).toEqual({ generationId: 'generation-1', principalId: 'principal-1' });
    });
});
