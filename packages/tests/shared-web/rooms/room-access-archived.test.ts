import type { RallarFacade, RoomAccessObservation } from '@shared-web/browser/rallar.ts';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';

import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { toResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { installFakeBroadcastChannelPerTest } from '../data/rallar-data-test-runtime.ts';
import { createRoomSnapshot, getRoomWorkflowMocks, resetRoomWorkflowTestRuntime, toArchivedRoomSnapshot } from './room-workflow-test-runtime.ts';

const runtime = getRoomWorkflowMocks();
const active = createRoomSnapshot('club', ['session-1']);
installFakeBroadcastChannelPerTest();

beforeEach(() => {
    resetRoomWorkflowTestRuntime();
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', querySelector: () => null }));
    vi.stubGlobal('navigator', { onLine: true });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('tells a member at once that the room was archived, though members may still read it', async () => {
    const page = await openPage();
    answerRoomReads(active);
    const observed = watchAccess(page);
    await vi.waitFor(() => expect(observed.at(-1)).toEqual({ status: 'current' }));

    answerRoomReads(toArchivedRoomSnapshot(active));
    await announceAccess();

    await vi.waitFor(() => expect(observed.at(-1)).toEqual({ status: 'denied', reason: 'unavailable' }));
    expect(observed.filter((access) => access.status === 'current')).toHaveLength(1);
});

it('never calls access to an already archived room current', async () => {
    const page = await openPage();
    answerRoomReads(toArchivedRoomSnapshot(active));

    const observed = watchAccess(page);

    await vi.waitFor(() => expect(observed.at(-1)).toEqual({ status: 'denied', reason: 'unavailable' }));
    expect(observed).not.toContainEqual({ status: 'current' });
});

async function openPage(): Promise<RallarFacade> {
    const { createRallarFacade } = await import('@shared-web/browser/rallar.ts');
    const page = createRallarFacade();
    onTestFinished(async () => await page.disconnect());
    await page.connect();
    vi.spyOn(page.ws, 'status').mockReturnValue({ ...page.ws.status(), isOpen: true });
    return page;
}

function watchAccess(page: RallarFacade): readonly RoomAccessObservation[] {
    const observed: RoomAccessObservation[] = [];
    onTestFinished(page.rooms.watchAccess(active.group, (access) => void observed.push(access)));
    return observed;
}

function answerRoomReads(snapshot: GroupSnapshot): void {
    vi.stubGlobal('fetch', async () =>
        Response.json(snapshot, {
            headers: {
                'cache-control': 'no-store',
                'rallar-state-source': 'durable',
                'rallar-group-revision': String(snapshot.causalRevision.groupRevision),
                'rallar-presence-revision': String(snapshot.causalRevision.presenceRevision)
            }
        }));
}

/** Tells the player, over the socket, to read their access to the room again. */
async function announceAccess(): Promise<void> {
    const { applicationId, workspaceId, groupId } = active.group;
    const scope = { applicationId, workspaceId };
    const principalId = runtime.session.clientId;
    const topic = AppTopics.viewInvalidated;
    const changeId = crypto.randomUUID();
    const message = newALUntargetedMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'server',
        route: newALRoute(topic, principalId, changeId),
        typeId: topic,
        resource: { version: 1, resource: 'room-access', scope, groupId, principalId, changeId }
    });
    const targets = { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId } } as const;
    const targeted = { ...message, targets };
    const inbox = vi.mocked(runtime.context.middleware.webSocketQueueBox.onAnyInboxMessageDo).mock.calls.at(-1)![1];
    await inbox.onMessage(targeted, toResourceEntry(topic, targeted));
}
