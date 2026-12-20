import type { Page } from '@playwright/test';

import type {
    RehearsalLog,
    RehearsalSend,
    RehearsalSignal,
    RehearsalStorageEvent
} from './compute-alm-upgrade-rehearsal-checks.ts';

export interface RehearsalPageConnectInput {
    /** The build's browser runtime, bundled from its own checkout (`bundleRehearsalRuntime`). */
    readonly runtime: string;
    readonly apiBaseUrl: string;
    /** Register and log in as this user, or connect on the session the tab's origin already stores. */
    readonly login: Readonly<{ username: string; password: string; }> | 'stored';
    /** Create a room, or join this one. */
    readonly roomId: string | undefined;
}

export interface RehearsalPageConnection {
    readonly sessionId: string;
    readonly roomId: string;
}

/** What the bundle of one build's browser runtime exposes on the page. */
interface RehearsalRuntime {
    readonly rallar: typeof import('@shared-web/browser/rallar.ts').rallar;
    readonly getPageBuild: typeof import('@shared-web/browser/page-reload/page-build.ts').getPageBuild;
}

const PROBE = '__almUpgradeRehearsal';
export const REHEARSAL_RUNTIME_GLOBAL = '__almUpgradeRehearsalRuntime';
const TOPIC_ID = 'app.black-box.alm-upgrade-rehearsal';
const TYPE_ID = 'app.black-box.alm-upgrade-rehearsal.note.v1';

/** Subscribes before the connect, as the API reference asks, so the page misses no signal. */
export async function connectRehearsalPage(
    page: Page,
    input: RehearsalPageConnectInput
): Promise<RehearsalPageConnection> {
    await page.addScriptTag({ content: input.runtime });
    return await page.evaluate(async ({ probe, runtimeGlobal, apiBaseUrl, login, roomId, topicId, typeId }) => {
        const { rallar, getPageBuild }: RehearsalRuntime = Reflect.get(globalThis, runtimeGlobal);
        const signals: RehearsalSignal[] = [];
        const storage: RehearsalStorageEvent[] = [];
        const unhandledRejections: string[] = [];
        globalThis.addEventListener('unhandledrejection', (event) => {
            unhandledRejections.push(String(event.reason).split('\n')[0]!.slice(0, 300));
        });
        rallar.pageReload.onSignal((signal) => {
            signals.push({ atEpochMs: Date.now(), ...signal });
        });
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            diagnosticsPorts: {
                storage: (event) => {
                    storage.push({ atEpochMs: Date.now(), ...event });
                }
            }
        });
        if (login !== 'stored') {
            await rallar.auth.registerAndLogin({ ...login, displayName: login.username });
        }
        await rallar.connect({ timeoutMs: 20_000 });
        await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
        const snapshot = roomId === undefined
            ? await rallar.rooms.create({ displayName: 'ALM upgrade rehearsal', joinMode: 'open', timeoutMs: 20_000 })
            : await rallar.rooms.join(roomId, { timeoutMs: 20_000, maxAttempts: 3 });
        const notes = rallar.messages.room<{ marker: string; }>({
            roomId: snapshot.group.groupId,
            topicId,
            typeId,
            purpose: 'notification',
            access: 'members',
            durability: 'local-outbox'
        });
        Reflect.set(globalThis, probe, {
            rallar,
            notes,
            signals,
            storage,
            unhandledRejections,
            pageBuild: getPageBuild()
        });
        return { sessionId: rallar.session()!.sessionId, roomId: snapshot.group.groupId };
    }, {
        probe: PROBE,
        runtimeGlobal: REHEARSAL_RUNTIME_GLOBAL,
        apiBaseUrl: input.apiBaseUrl,
        login: input.login,
        roomId: input.roomId,
        topicId: TOPIC_ID,
        typeId: TYPE_ID
    });
}

/** One durable room note, waited on until it is acknowledged or ends otherwise. */
export async function sendRehearsalNote(page: Page, marker: string): Promise<RehearsalSend> {
    return await page.evaluate(async ({ probe, marker: text }) => {
        const { notes } = Reflect.get(globalThis, probe);
        const startedAtMs = Date.now();
        try {
            const handle = await notes.sendWs({ marker: text }, { ttlMs: 20_000 });
            const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: 30_000 });
            const { lifecycle } = outcome;
            return {
                kind: 'settled' as const,
                state: lifecycle.state,
                admittedDurable: lifecycle.evidence.admittedDurable,
                failure: JSON.parse(JSON.stringify(lifecycle.evidence.failure ?? null)),
                elapsedMs: Date.now() - startedAtMs
            };
        }
        catch (error) {
            return {
                kind: 'refused-at-call' as const,
                elapsedMs: Date.now() - startedAtMs,
                message: error instanceof Error ? `${error.name}: ${error.message}` : String(error)
            };
        }
    }, { probe: PROBE, marker });
}

export async function readRehearsalPageLog(page: Page): Promise<RehearsalLog> {
    return await page.evaluate((probe) => {
        const { rallar, signals, storage, unhandledRejections, pageBuild } = Reflect.get(globalThis, probe);
        const status = rallar.ws.status();
        return {
            pageBuild,
            sessionId: rallar.session()?.sessionId ?? null,
            signals: structuredClone(signals),
            storage: JSON.parse(JSON.stringify(storage)),
            stale: rallar.pageReload.state().stale,
            unhandledRejections: [...unhandledRejections],
            socket: { isOpen: status.isOpen, reconnectAttempts: status.reconnectAttempts }
        };
    }, PROBE);
}
