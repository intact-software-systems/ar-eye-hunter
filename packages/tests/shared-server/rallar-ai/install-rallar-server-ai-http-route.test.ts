import {
    installRallarServerAiHttpRoute,
    type RallarServerAiHttpResponder,
    type RallarServerAiHttpRouter
} from '@shared-server/rallar-ai/install-rallar-server-ai-http-route.ts';
import { createRallarAiMockProvider } from '@shared/rallar-ai/mod.ts';
import { describe, expect, it, vi } from 'vitest';
import { createRallarServerAiTestRequestJson, createRallarServerAiTestService } from './rallar-server-ai-test-fixtures.ts';

describe('Rallar server AI HTTP route', () => {
    it('registers a typed route and passes explicit request identity to generation', async () => {
        const authorize = vi.fn(() => true);
        const serverAi = createRallarServerAiTestService({
            provider: createRallarAiMockProvider({ value: { kind: 'spawn' } }),
            authorize
        });
        const registration = createHttpRegistration();

        installRallarServerAiHttpRoute({
            router: registration.router,
            serverAi,
            path: '/ai/json'
        });
        const response = await registration.invoke({
            body: createRallarServerAiTestRequestJson(),
            actorId: 'host-1',
            roomId: 'room-1'
        });

        expect(registration.path).toBe('/ai/json');
        expect(response).toMatchObject({
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: { ok: true }
        });
        expect(authorize).toHaveBeenCalledWith(expect.objectContaining({
            actorId: 'host-1',
            roomId: 'room-1'
        }));
    });

    it('rejects malformed request JSON at the HTTP boundary', async () => {
        const registration = createHttpRegistration();
        installRallarServerAiHttpRoute({
            router: registration.router,
            serverAi: createRallarServerAiTestService({
                provider: createRallarAiMockProvider({ value: { kind: 'spawn' } })
            }),
            path: '/ai/json'
        });

        const response = await registration.invoke({ body: { prompt: 'missing schema' } });

        expect(response).toEqual({
            status: 400,
            headers: { 'content-type': 'application/json' },
            body: {
                ok: false,
                error: {
                    code: 'invalid-json',
                    message: 'RallarAI generation request is malformed.'
                }
            }
        });
    });

    it('rejects unexpected request fields instead of ignoring them', async () => {
        const registration = createHttpRegistration();
        installRallarServerAiHttpRoute({
            router: registration.router,
            serverAi: createRallarServerAiTestService({
                provider: createRallarAiMockProvider({ value: { kind: 'spawn' } })
            }),
            path: '/ai/json'
        });

        const response = await registration.invoke({
            body: {
                ...createRallarServerAiTestRequestJson(),
                unexpectedContext: { roomId: 'room-1' }
            }
        });

        expect(response).toMatchObject({
            status: 400,
            body: {
                ok: false,
                error: {
                    code: 'invalid-json',
                    message: 'RallarAI generation request contains unexpected field unexpectedContext.'
                }
            }
        });
    });
});

interface HttpRegistration {
    readonly router: RallarServerAiHttpRouter;
    readonly path: string | undefined;
    invoke(request: Parameters<RallarServerAiHttpResponder>[0]): ReturnType<RallarServerAiHttpResponder>;
}

function createHttpRegistration(): HttpRegistration {
    let path: string | undefined;
    let responder: RallarServerAiHttpResponder | undefined;
    return {
        router: {
            post: (registeredPath, registeredResponder) => {
                path = registeredPath;
                responder = registeredResponder;
            }
        },
        get path() {
            return path;
        },
        invoke: async (request) => {
            if (responder === undefined) {
                throw new Error('RallarAI HTTP responder is not installed.');
            }
            return await responder(request);
        }
    };
}
