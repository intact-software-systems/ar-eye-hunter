import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

import type { BlackBoxRallarEvent } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';

import { readFullStackConfig, type FullStackUser } from './full-stack-helpers.ts';

interface OpenPageInput {
    readonly page: Page;
    readonly user: FullStackUser;
    readonly groupId: string;
    readonly createsRoom: boolean;
    readonly rejoin: 'none' | 'after-suspension';
}

type BlackBoxPage = Awaited<ReturnType<typeof openPage>>;

const config = readFullStackConfig();
const packagesUrl = '/@fs' + fileURLToPath(new URL('../../../packages/', import.meta.url));
const pageUrl = '/@fs' + fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url));
const CHANNEL = { typeId: 'notice', topicId: 'room.black-box-rejoin' };

test('a black-box page that only receives comes back and receives again once its server clock ended, when its connect says so', async ({ page, browser, baseURL }) => {
    test.skip(!config.enabled, config.skipReason);
    const second = await browser.newPage({ baseURL });
    const third = await browser.newPage({ baseURL });
    try {
        const groupId = crypto.randomUUID();
        const sender = await openPage({ page, user: config.userA, groupId, createsRoom: true, rejoin: 'none' });
        const returning = await openPage({
            page: second,
            user: config.userB,
            groupId,
            createsRoom: false,
            rejoin: 'after-suspension'
        });
        const staying = await openPage({
            page: third,
            user: config.userC,
            groupId,
            createsRoom: false,
            rejoin: 'none'
        });
        const members = [returning, staying];
        const first = await sendNotice(sender, 'before');
        await Promise.all(members.map((member) => waitForNotice(member, 'before')));

        await Promise.all(members.map((member) => member.evaluate(({ endServerClock }) => endServerClock())));
        await expect.poll(() => readRejoinTopics(returning), { timeout: 30_000 }).toEqual([
            'disconnected',
            'attempt_started',
            'connected',
            'completed'
        ]);
        const later = await sendNotice(sender, 'after');
        await waitForNotice(returning, 'after');

        const notices = await readNotices(returning);
        expect(notices.map(({ text, expiresAtMs }) => ({ text, expiresAtMs }))).toEqual([first, later]);
        expect(await readRejoinTopics(staying)).toEqual([]);
        expect((await readNotices(staying)).map(({ text }) => text)).toEqual(['before']);

        // The caller outside the page: the same page is asked again while it is connected, and stays in its room.
        await returning.evaluate(({ runtime }) => runtime.resumeConnection());
        await expect.poll(() => readRejoinTopics(returning)).toEqual([
            'disconnected',
            'attempt_started',
            'connected',
            'completed',
            'resume_requested',
            'attempt_started',
            'completed'
        ]);
        await sendNotice(sender, 'after resume');
        await waitForNotice(returning, 'after resume');
    }
    finally {
        await Promise.all([second.close(), third.close()]);
    }
});

/** What the sender's own `send_completed` states of the notice. */
async function sendNotice(sender: BlackBoxPage, text: string) {
    return await sender.evaluate(async ({ runtime, events }, { text, channel }) => {
        await runtime.sendMessage({
            connection: 'black-box',
            carrier: 'ws',
            ...channel,
            handleId: text,
            payload: { text },
            ttlMs: 10_000,
            timeoutMs: 10_000
        });
        const completed = events.filter((event) => event.topic === 'rallar.browser.messages.send_completed').at(-1)
            ?.data as { readonly expiresAtMs?: number; } | undefined;
        if (completed?.expiresAtMs === undefined) {
            throw new Error('The send completed without stating its deadline.');
        }
        return { text, expiresAtMs: completed.expiresAtMs };
    }, { text, channel: CHANNEL });
}

async function waitForNotice(member: BlackBoxPage, text: string): Promise<void> {
    await expect.poll(
        async () => (await readNotices(member)).map((notice) => notice.text),
        { timeout: 20_000 }
    ).toContain(text);
}

async function readNotices(member: BlackBoxPage) {
    return await member.evaluate(({ events }) =>
        events.filter((event) => event.kind === 'message').map((event) => {
            const { payload, expiresAtMs } = event.data as {
                readonly payload: { readonly text: string; };
                readonly expiresAtMs?: number;
            };
            return { text: payload.text, expiresAtMs };
        })
    );
}

async function readRejoinTopics(member: BlackBoxPage): Promise<readonly string[]> {
    const prefix = 'rallar.browser.rejoin.';
    const topics = await member.evaluate(({ events }) => events.map((event) => event.topic));
    return topics.filter((topic) => topic.startsWith(prefix)).map((topic) => topic.slice(prefix.length));
}

async function openPage({ page, user, groupId, createsRoom, rejoin }: OpenPageInput) {
    await page.goto(pageUrl);
    return await page.evaluateHandle(async (input) => {
        const { apiBaseUrl, applicationId, workspaceId, groupId, username, password } = input;
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(
            input.packagesUrl + 'shared-web/browser/rallar.ts'
        );
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId, workspaceId });
        await rallar.auth.login({ username, password });
        if (input.createsRoom) {
            await rallar.rooms.create({ groupId, displayName: 'Rejoin', joinMode: 'open' });
            await rallar.disconnect();
        }
        const events: BlackBoxRallarEvent[] = [];
        window.__blackBoxRallarEmit = (event) => {
            events.push(event);
        };
        await import(input.packagesUrl + 'shared-test/black-box-runner/browser/rallar-browser-runtime.ts');
        const runtime = window.__blackBoxRallar;
        if (runtime === undefined) {
            throw new Error('The black-box runtime did not install itself.');
        }
        await runtime.connect({
            connection: 'black-box',
            roomId: groupId,
            roomRef: { applicationId, workspaceId, groupId },
            rallar: {
                apiBaseUrl,
                applicationId,
                workspaceId,
                username,
                password,
                transport: 'messages.ws',
                rejoin: input.rejoin,
                ...input.channel
            }
        });
        return {
            runtime,
            events,
            /** What the browser fires as it freezes a page, which ends the page's server clock at once. */
            endServerClock: () => {
                document.dispatchEvent(new Event('freeze'));
            }
        };
    }, {
        packagesUrl,
        apiBaseUrl: config.apiBaseUrl,
        applicationId: config.applicationId,
        workspaceId: config.workspaceId,
        groupId,
        createsRoom,
        rejoin,
        channel: CHANNEL,
        username: user.username,
        password: user.password
    });
}
