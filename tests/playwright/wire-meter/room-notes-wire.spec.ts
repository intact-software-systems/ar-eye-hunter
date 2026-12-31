import { expect, test, type Response } from '@playwright/test';

import {
    createRoomEntryRecipe,
    createRoomNotesRecipe
} from '../../../packages/shared-test/rallar-bb-test/fixtures/create-room-notes-recipe.ts';
import {
    openBrowserControlAgentInContext,
    readControlRun,
    readFullStackConfig,
    startRecipeRun,
    uniqueGroupId,
    uniqueRunId,
    waitForControlRunAgent,
    type RecipeRun
} from '../rallar-black-box/full-stack-helpers.ts';
import { PlainMeteredConnections } from './metered-connections.ts';
import { ROOM_API } from './wire-meter-services.ts';
import { WireMeter } from './wire-meter.ts';

/** A page renews its presence for the first time well after it connects, and the steady rhythm starts there. */
const FIRST_HEARTBEAT_TIMEOUT_MS = 90_000;
/** Off the heartbeats, so that no window edge falls on one. */
const SETTLE_MS = 5_000;
/** Whole rounds: a page ticks every 20 s and skips a client renewal the server stamped inside that time. */
const IDLE_WINDOW_MS = 80_000;
const NOTES_LEAD_MS = 5_000;
const NOTES_WINDOW_MS = 20_000;
const NOTE_INTERVAL_MS = 200;
/** A loop pauses after each send returns, so the last note leaves after the window at any pace. */
const NOTE_COUNT = (NOTES_LEAD_MS + NOTES_WINDOW_MS) / NOTE_INTERVAL_MS + 10;

test('a room of two without a director, idle and then with small messages', async ({ browser, request }, testInfo) => {
    const config = readFullStackConfig();
    const runId = uniqueRunId(testInfo);
    const groupId = uniqueGroupId(testInfo);
    const group = { applicationId: config.applicationId, workspaceId: config.workspaceId, groupId };
    const run: RecipeRun = { request, runId, startedRoots: [], readSnapshot: () => readControlRun(request, runId) };
    const meter = await WireMeter.open(ROOM_API, await PlainMeteredConnections.open(browser, ROOM_API));
    try {
        const firstHeartbeats: Promise<Response>[] = [];
        for (const [role, user] of [['sender', config.userA], ['receiver', config.userB]] as const) {
            const context = await meter.openMemberContext(role);
            const { page } = await openBrowserControlAgentInContext(context, {
                config,
                user,
                runId,
                agentId: role,
                groupId
            });
            await waitForControlRunAgent(request, runId, role);
            const entered = await (await startRecipeRun(run, { agentId: role }, createRoomEntryRecipe(group, role)))
                .readOutcome();
            expect(entered.ok, entered.summary).toBe(true);
            firstHeartbeats.push(
                page.waitForResponse((response) => response.url().includes('/heartbeat/'), {
                    timeout: FIRST_HEARTBEAT_TIMEOUT_MS
                })
            );
        }
        await Promise.all(firstHeartbeats);
        await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
        await meter.writeWindow({ workload: 'room-idle', windowMs: IDLE_WINDOW_MS, pacingTopicId: null });

        const notes = await startRecipeRun(
            run,
            { agentId: 'sender' },
            createRoomNotesRecipe({ group, noteCount: NOTE_COUNT, noteIntervalMs: NOTE_INTERVAL_MS })
        );
        await new Promise((resolve) => setTimeout(resolve, NOTES_LEAD_MS));
        await meter.writeWindow({ workload: 'room-notes', windowMs: NOTES_WINDOW_MS, pacingTopicId: null });
        const sent = await notes.readOutcome();
        expect(sent.ok, sent.summary).toBe(true);
    }
    finally {
        await meter.close();
    }
});
