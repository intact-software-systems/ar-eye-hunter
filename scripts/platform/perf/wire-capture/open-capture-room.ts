import { expect, type Browser, type Page } from '@playwright/test';

import type { RallarGroupPresencePolicy } from '../../../../packages/shared-web/browser/session/group-presence-policy.ts';
import type { GroupRef } from '../../../../packages/shared/api/group-types.ts';
import type {} from './room-page/wire-capture-room.ts';
import { WireRecorder } from './wire-recorder.ts';

export interface CaptureRoomMember {
    readonly page: Page;
    readonly recorder: WireRecorder;
}

export interface CaptureRoom {
    readonly roomRef: GroupRef;
    /** The host first. */
    readonly members: readonly CaptureRoomMember[];
}

export interface CaptureRoomInput {
    readonly apiBaseUrl: string;
    readonly label: string;
    readonly memberCount: number;
    readonly groupPresence: RallarGroupPresencePolicy | null;
}

/** Resolves once every member sees every other one. */
export async function openCaptureRoom(browser: Browser, input: CaptureRoomInput): Promise<CaptureRoom> {
    const members: CaptureRoomMember[] = [];
    for (let index = 0; index < input.memberCount; index++) {
        members.push(await openMember(browser, input, index));
    }
    const [host, ...guests] = members;
    const roomRef = await host.page.evaluate(
        (count) => window.wireCaptureRoom.createRoom(count),
        input.memberCount
    );
    for (const { page } of guests) {
        await page.evaluate((ref: GroupRef) => window.wireCaptureRoom.joinRoom(ref), roomRef);
    }
    for (const { page } of members) {
        await expect.poll(() => page.evaluate(() => window.wireCaptureRoom.readActiveSessionCount()), {
            timeout: 60_000
        }).toBe(input.memberCount);
    }
    return { roomRef, members };
}

async function openMember(browser: Browser, input: CaptureRoomInput, index: number): Promise<CaptureRoomMember> {
    const page = await browser.newPage();
    const recorder = new WireRecorder(page, index === 0 ? 'host' : `guest-${index}`);
    await page.goto('http://127.0.0.1:5183/');
    await page.waitForFunction(() => window.wireCaptureRoom !== undefined);
    await page.evaluate((entry) => window.wireCaptureRoom.enter(entry), {
        apiBaseUrl: input.apiBaseUrl,
        username: `${input.label}-${index}-${Date.now()}`,
        groupPresence: input.groupPresence
    });
    return { page, recorder };
}
