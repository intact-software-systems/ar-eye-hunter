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
    await installRehearsalProbe(page, input.apiBaseUrl);
    return await joinRehearsalRoom(page, input);
}

/** Installs the probe: the build's facade, configured, and the signals, storage events and rejections it hears. */
async function installRehearsalProbe(page: Page, apiBaseUrl: string): Promise<void> {
    await page.evaluate(({ probe, runtimeGlobal, apiBaseUrl: baseUrl }) => {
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
        rallar.configure({ apiBaseUrl: baseUrl });
        rallar.setDefaults({
            applicationId: 'ar-eye-hunter',
            workspaceId: 'default',
            diagnosticsPorts: {
                storage: (event) => {
                    storage.push({ atEpochMs: Date.now(), ...event });
                }
            }
        });
        Reflect.set(globalThis, probe, { rallar, signals, storage, unhandledRejections, pageBuild: getPageBuild() });
    }, { probe: PROBE, runtimeGlobal: REHEARSAL_RUNTIME_GLOBAL, apiBaseUrl });
}

/** Logs in or reuses the stored session, connects, creates or joins the room, and adds its note channel to the probe. */
async function joinRehearsalRoom(page: Page, input: RehearsalPageConnectInput): Promise<RehearsalPageConnection> {
    return await page.evaluate(async ({ probe, login, roomId, topicId, typeId }) => {
        const installed = Reflect.get(globalThis, probe);
        const { rallar }: Pick<RehearsalRuntime, 'rallar'> = installed;
        if (login !== 'stored') {
            await rallar.auth.registerAndLogin({ ...login, displayName: login.username });
        }
        await rallar.connect({ timeoutMs: 20_000 });
        await rallar.ws.waitForOpen({ timeoutMs: 20_000 });
        const snapshot = roomId === undefined
            ? await rallar.rooms.create({ displayName: 'ALM upgrade rehearsal', joinMode: 'open', timeoutMs: 20_000 })
            : await rallar.rooms.join(roomId, { timeoutMs: 20_000, maxAttempts: 3 });
        installed.notes = rallar.messages.room<{ marker: string; }>({
            roomId: snapshot.group.groupId,
            topicId,
            typeId,
            purpose: 'notification',
            access: 'members',
            durability: 'local-outbox'
        });
        return { sessionId: rallar.session()!.sessionId, roomId: snapshot.group.groupId };
    }, { probe: PROBE, login: input.login, roomId: input.roomId, topicId: TOPIC_ID, typeId: TYPE_ID });
}

/** One durable room note, waited on until it is acknowledged or ends otherwise. */
export async function sendRehearsalNote(page: Page, marker: string): Promise<RehearsalSend> {
    return await page.evaluate(async ({ probe, marker: text }): Promise<RehearsalSend> => {
        const installed = Reflect.get(globalThis, probe);
        if (installed === undefined) {
            return { kind: 'probe-gone' };
        }
        const { notes } = installed;
        const startedAtMs = Date.now();
        try {
            const handle = await notes.sendWs({ marker: text }, { ttlMs: 20_000 });
            const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: 30_000 });
            const { lifecycle } = outcome;
            return {
                kind: 'settled',
                state: lifecycle.state,
                admittedDurable: lifecycle.evidence.admittedDurable,
                failure: JSON.parse(JSON.stringify(lifecycle.evidence.failure ?? null)),
                elapsedMs: Date.now() - startedAtMs
            };
        }
        catch (error) {
            return {
                kind: 'refused-at-call',
                errorName: error instanceof Error ? error.name : typeof error,
                message: error instanceof Error ? error.message : String(error),
                elapsedMs: Date.now() - startedAtMs
            };
        }
    }, { probe: PROBE, marker });
}

/** Null when the page no longer holds the probe: it navigated or reloaded since the probe was installed. */
export async function readRehearsalPageLog(page: Page): Promise<RehearsalLog | null> {
    return await page.evaluate((probe): RehearsalLog | null => {
        const installed = Reflect.get(globalThis, probe);
        if (installed === undefined) {
            return null;
        }
        const { rallar, signals, storage, unhandledRejections, pageBuild } = installed;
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
