import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { sendApiHttpRequest } from '@shared-web/browser/api/send-api-http-request.ts';
import { scheduledSessionHttpApi } from '@shared-web/browser/rooms/sessions/scheduled-session-http-api.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';

vi.mock('@shared-web/browser/api-client-config.ts', () => ({ readApiBaseUrl: () => 'http://api.test' }));
vi.mock('@shared-web/browser/api/send-api-http-request.ts', () => ({ sendApiHttpRequest: vi.fn() }));
const scope = { applicationId: 'game', workspaceId: 'default' };
const ref = { ...scope, groupId: 'scheduled' };
const session = { clientId: 'alice', sessionId: 'alice-session', username: 'alice', accessToken: 'test', expiresAtEpochMs: 9_999_999_999_999 };

beforeEach(() => vi.resetAllMocks());

describe('scheduled-session HTTP acknowledgement', () => {
    it('keeps a missing preview absent and propagates an authority denial', async () => {
        vi.mocked(sendApiHttpRequest).mockRejectedValueOnce(new ApiHttpError('GET', '/session', 404, 'Missing'));
        await expect(scheduledSessionHttpApi.read(ref, session, new AbortController().signal)).resolves.toBeNull();
        const denied = new ApiHttpError('GET', '/session', 403, 'Forbidden');
        vi.mocked(sendApiHttpRequest).mockRejectedValueOnce(denied);
        await expect(scheduledSessionHttpApi.read(ref, session, new AbortController().signal)).rejects.toBe(denied);
    });

    it('accepts successful creation without converting its void command result into an ambiguous failure', async () => {
        const create = vi.mocked(sendApiHttpRequest).mockResolvedValue(createGroupSnapshotFixture({ ...ref, sessionIds: [session.sessionId] }));
        await expect(
            scheduledSessionHttpApi.create({
                scope,
                request: { groupId: ref.groupId, requestId: 'scheduled-create-once-0001', displayName: 'Friday', startsAtEpochMs: 3_600_000, maxPlayers: 4 },
                session,
                signal: new AbortController().signal
            })
        )
            .resolves.toEqual(ref);
        expect(create).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ requestId: 'scheduled-create-once-0001' }) }));
    });

    it('sends the exact seat offer reviewed by the signed-in player', async () => {
        vi.mocked(sendApiHttpRequest).mockResolvedValue({ accepted: true });
        await scheduledSessionHttpApi.change({
            ref, session, signal: new AbortController().signal,
            request: { requestId: 'scheduled-accept-offer-0001', action: 'accept-offer', startsAtEpochMs: null, expectedScheduleRevision: 4, offerRevision: 2 }
        });
        expect(sendApiHttpRequest).toHaveBeenCalledWith(expect.objectContaining({
            body: { action: 'accept-offer', startsAtEpochMs: null, expectedScheduleRevision: 4, offerRevision: 2 }
        }));
    });

    it('accepts RSVP acknowledgement while preserving the stable request path', async () => {
        vi.mocked(sendApiHttpRequest).mockResolvedValue({ accepted: true });
        await expect(
            scheduledSessionHttpApi.change({
                ref,
                request: { requestId: 'scheduled-rsvp-once-0001', action: 'reserve', startsAtEpochMs: null, expectedScheduleRevision: 1 },
                session,
                signal: new AbortController().signal
            })
        )
            .resolves.toBeUndefined();
        expect(sendApiHttpRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                body: { action: 'reserve', startsAtEpochMs: null, expectedScheduleRevision: 1 },
                path: '/api/state/apps/game/workspaces/default/groups/scheduled/session/requests/scheduled-rsvp-once-0001'
            })
        );
    });
});
