// @vitest-environment happy-dom
import {
    act,
    createElement
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    applyRelicCommand,
    createProceduralRelicExpeditionBlueprint,
    createRelicGame,
    createRelicGameFromBlueprint,
    RELIC_PROTOCOL_VERSION,
    RELIC_TOPICS,
    RELIC_TYPES,
    toPublicRelicSnapshot,
    type RelicGameState,
    type RelicHunterEvent,
    type RelicPublicSnapshot,
    type RelicRoundTransitionEvent
} from '@relic-hunters/mod.ts';
import type {
    RallarMessage,
    RallarMessageReplyOutcome,
    RallarTypedPayloadListener,
    RallarWsSendInput
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    startPageReloadAtSafePoint,
    type PageReloadAtSafePoint
} from '@shared-web/browser/page-reload/page-reload-at-safe-point.ts';
import { createRallarDataFacade, type RallarDataFacade } from '@shared-web/browser/rallar-data.ts';
import type { RallarWsFacade } from '@shared-web/browser/rallar-realtime-facade.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarRoomState } from '@shared-web/browser/rallar.ts';
import type { RallarAuthFacade } from '@shared-web/browser/session/rallar-auth-facade.ts';
import {
    newALBroadcastMessage,
    newALPrincipalBroadcastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { createInitialALDeliveryLifecycle } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { clearSession, writeSession } from '@shared/api/auth.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import {
    createRallarAiJsonResult,
    createRallarAiMockProvider,
    type RallarAiJsonRequest,
    type RallarAiJsonResult
} from '@shared/rallar-ai/mod.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';

import '../setup-browser-indexeddb.ts';
import App from '../../../apps/relic-hunters-v1/src/app.tsx';
import { computePartyCoordination } from '../../../apps/relic-hunters-v1/src/game/hud/relic-party.tsx';
import type { RelicSceneProps } from '../../../apps/relic-hunters-v1/src/game/relic-scene.tsx';
import { SwitchableWsStatus, WS_STATUS } from '../shared-react/disconnection/switchable-ws-status.ts';
import { createBrowserTestStorage } from '../shared-test/browser-test-storage.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import {
    createSignallingPageReload,
    createTabStorage,
    startQuietPageReloadAtSafePoint
} from '../shared-web/page-reload/page-reload-fixtures.ts';
import { createTimedOutRoundSnapshots } from './relic-timeout-snapshot-fixture.ts';
import { requireRelicCommandApplied } from './require-relic-command-applied.ts';

interface MockWsMessage {
    readonly payload: object;
    readonly raw: ALMessage;
    readonly senderId: string;
    readonly roomId?: string;
    readonly receivedAtEpochMs: number;
}

interface MockRoomPayloads {
    readonly 'room.relic.hunter': RelicHunterEvent;
    readonly 'room.relic.event': RelicRoundTransitionEvent;
    readonly 'room.relic.ai.planning': RallarAiJsonResult<object>;
}

type MockRoomRegistration = {
    [Topic in keyof MockRoomPayloads]: {
        readonly topicId: Topic;
        readonly listener: RallarTypedPayloadListener<MockRoomPayloads[Topic]>;
    };
}[keyof MockRoomPayloads];

function registerMockRoomListener(registration: MockRoomRegistration): () => void {
    if (registration.topicId === 'room.relic.hunter') {
        rallarMock.hunterEventListener = registration.listener;
        return () => {
            rallarMock.hunterEventListener = undefined;
        };
    }
    if (registration.topicId === 'room.relic.event') {
        rallarMock.roundTransitionListener = registration.listener;
        return () => {
            rallarMock.roundTransitionListener = undefined;
        };
    }
    return () => undefined;
}

type PlanningRequestAnswer = (
    request: RallarAiJsonRequest,
    signal: AbortSignal | undefined
) => RallarMessageReplyOutcome<object> | Promise<RallarMessageReplyOutcome<object>>;

const rallarMock = vi.hoisted(() => ({
    dataOpen: vi.fn<RallarDataFacade['open']>(),
    onWsStatus: vi.fn<RallarWsFacade['onStatus']>(() => () => undefined),
    onWsLifecycle: vi.fn<RallarWsFacade['onLifecycle']>(() => () => undefined),
    session: undefined as AuthSession | undefined,
    roomState: undefined as RallarRoomState | undefined,
    wsMessageHandler: undefined as ((message: MockWsMessage) => void) | undefined,
    wsAiMessageHandler: undefined as ((message: MockWsMessage) => void) | undefined,
    roundTransitionListener: undefined as RallarTypedPayloadListener<RelicRoundTransitionEvent> | undefined,
    hunterEventListener: undefined as RallarTypedPayloadListener<RelicHunterEvent> | undefined,
    serverPeerId: undefined as string | undefined,
    answerPlanningRequest: undefined as PlanningRequestAnswer | undefined,
    planningRequests: [] as RallarAiJsonRequest[],
    localPlanningProviderOff: false,
    localGenerateJson: vi.fn(),
    /** Set, the planning send settles only when this does: a rejection is a send the transport refused. */
    planningSendSettled: undefined as Promise<void> | undefined,
    wsSend: vi.fn(async (input: RallarWsSendInput<object>) => ({
        transport: 'ws',
        status: 'queued',
        entries: []
    }))
}));

const soundMock = vi.hoisted(() => ({
    startAmbientSound: vi.fn(() => true),
    stopAmbientSound: vi.fn(),
    isAmbientSoundPlaying: vi.fn(() => false),
    playActionSound: vi.fn(),
    playRelicEventSound: vi.fn(),
    playUiSound: vi.fn()
}));

vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        deadlineAfter: (durationMs: number) => Date.now() + durationMs,
        compareDeadline: (deadlineEpochMs: number) => Date.now() >= deadlineEpochMs ? 'at-or-after' as const : 'before' as const,
        auth: {
            restore: () => rallarMock.session,
            onChange: vi.fn<RallarAuthFacade['onChange']>((listener, options) => {
                if (options?.emitCurrent ?? true) {
                    listener({
                        authenticated: rallarMock.session !== undefined,
                        reason: 'current',
                        session: rallarMock.session
                    });
                }
                return () => undefined;
            }),
            login: vi.fn(),
            registerAndLogin: vi.fn(),
            logout: vi.fn()
        },
        session: () => rallarMock.session,
        people: { onChange: () => () => undefined },
        ws: { onLifecycle: rallarMock.onWsLifecycle, onStatus: rallarMock.onWsStatus },
        // Absent unless a test sets it: commands then take the REST fallback these tests read.
        serverPeerId: () => rallarMock.serverPeerId,
        start: async () => {
            return {
                session: rallarMock.session,
                connected: !!rallarMock.session,
                roomState: rallarMock.roomState
            };
        },
        subscriptions: () => new SubscriptionScope(),
        rooms: {
            state: () => rallarMock.roomState,
            refresh: async () => {
                return rallarMock.roomState;
            },
            onChange: () => () => undefined,
            onPresenceRestore: () => () => undefined,
            create: vi.fn(),
            join: vi.fn()
        },
        rtc: {
            onStatus: () => () => undefined,
            readyPeerIds: () => []
        },
        messages: {
            ws: {
                onMessage: (
                    selector: { topicId?: string; } | string,
                    handler: (message: MockWsMessage) => void
                ) => {
                    const topicId = typeof selector === 'string' ? selector : selector.topicId;
                    if (topicId === 'room.relic.ai.planning') {
                        rallarMock.wsAiMessageHandler = handler;
                        return () => {
                            rallarMock.wsAiMessageHandler = undefined;
                        };
                    }
                    if (topicId !== 'room.relic.snapshot') {
                        return () => undefined;
                    }
                    rallarMock.wsMessageHandler = handler;
                    return () => {
                        rallarMock.wsMessageHandler = undefined;
                    };
                },
                send: rallarMock.wsSend
            },
            rtc: {
                onMessage: () => () => undefined,
                send: vi.fn(async () => ({ status: 'no-route' }))
            },
            room: <Topic extends keyof MockRoomPayloads>(definition: { topicId: Topic; }) => ({
                onWs: (listener: RallarTypedPayloadListener<MockRoomPayloads[Topic]>) =>
                    registerMockRoomListener({ topicId: definition.topicId, listener } as MockRoomRegistration),
                sendRtc: async () => ({ wait: async () => ({ lifecycle: { state: 'transport-accepted' as const } }) }),
                sendWs: async (request: RallarAiJsonRequest) => {
                    if (definition.topicId !== RELIC_TOPICS.aiPlanning || rallarMock.answerPlanningRequest === undefined) {
                        throw new Error(`Unexpected WS send on ${definition.topicId}`);
                    }
                    rallarMock.planningRequests.push(request);
                    await rallarMock.planningSendSettled;
                    const answer = rallarMock.answerPlanningRequest;
                    return {
                        awaitReply: async (options: { readonly signal?: AbortSignal; }) => await answer(request, options.signal)
                    };
                }
            }),
            onOrderingTrackBreak: () => () => undefined
        },
        data: {
            open: rallarMock.dataOpen
        }
    }
}));

function MockRelicScene({ onPrimeAction }: RelicSceneProps) {
    return createElement(
        'div',
        { 'data-testid': 'relic-scene' },
        createElement('button', {
            type: 'button',
            'data-testid': 'scene-move-hallway',
            onClick: () => onPrimeAction({ kind: 'move', targetRoomId: 'hallway' })
        }, 'Move to Hallway'),
        createElement('button', { type: 'button', 'data-testid': 'scene-search-clue', onClick: () => onPrimeAction({ kind: 'search' }) }, 'Search clue')
    );
}

vi.mock('../../../apps/relic-hunters-v1/src/game/relic-scene.tsx', () => ({ RelicScene: MockRelicScene }));

vi.mock('../../../apps/relic-hunters-v1/src/game/sound.ts', () => soundMock);

// A production build has no local planning provider; these tests run as a test build, which has one.
vi.mock('../../../apps/relic-hunters-v1/src/game/ai/create-default-relic-planning-ai-provider.ts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../apps/relic-hunters-v1/src/game/ai/create-default-relic-planning-ai-provider.ts')>();
    return {
        createDefaultRelicPlanningAiProvider: () => {
            const provider = rallarMock.localPlanningProviderOff ? undefined : actual.createDefaultRelicPlanningAiProvider();
            return provider && {
                ...provider,
                generateJson: (request: RallarAiJsonRequest) => {
                    rallarMock.localGenerateJson();
                    return provider.generateJson(request);
                }
            };
        }
    };
});

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
    Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: {
            request: async <T>(_name: string, run: () => Promise<T>): Promise<T> => await run()
        }
    });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', createBrowserTestStorage());
    vi.stubGlobal('sessionStorage', createBrowserTestStorage());
    localStorage.clear();
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.clearAllMocks();
    const data = createRallarDataFacade({ manager: new RepositoryManager(), resolveScopeKey: (scope) => scope });
    const dbName = `relic-browser-test-${crypto.randomUUID()}`;
    rallarMock.dataOpen.mockImplementation((name, options) => data.open(name, { ...options, dbName, sync: false }));
    rallarMock.session = session();
    rallarMock.roomState = roomState(1);
    rallarMock.wsMessageHandler = undefined;
    rallarMock.wsAiMessageHandler = undefined;
    rallarMock.roundTransitionListener = undefined;
    rallarMock.hunterEventListener = undefined;
    rallarMock.serverPeerId = undefined;
    rallarMock.answerPlanningRequest = undefined;
    rallarMock.planningRequests = [];
    rallarMock.localPlanningProviderOff = false;
    rallarMock.planningSendSettled = undefined;
    rallarMock.wsSend.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
});

afterEach(() => {
    act(() => {
        root?.unmount();
    });
    root = undefined;
    container.remove();
    clearSession();
    vi.unstubAllGlobals();
});

it.each([
    { where: 'in an expedition returns to it', inRoom: true },
    { where: 'in no room stays as it was', inRoom: false }
])('shows once its socket was closed for 7 s that a page $where', async ({ inRoom }) => {
    const ws = new SwitchableWsStatus(WS_STATUS.open);
    rallarMock.onWsStatus.mockImplementation(ws.onStatus);
    writeSession(session());
    if (!inRoom) {
        rallarMock.roomState = { ...roomState(1), currentRoom: undefined, currentRoomId: undefined, currentRoomRef: undefined, shownRoom: undefined };
    }
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));
    await renderApp();
    await waitFor(() => (sceneMoveButton() !== undefined) === inRoom);
    await flushBrowserEffects();
    const connected = readPhaseText();
    const controls = readControls();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => {
        vi.useRealTimers();
    });

    act(() => ws.publish(WS_STATUS.dropped));
    act(() => void vi.advanceTimersByTime(6_999));
    expect(readPhaseText()).toBe(connected);
    act(() => void vi.advanceTimersByTime(1));
    expect(readPhaseText()).toBe(inRoom ? 'Returning to your expedition' : connected);
    expect(readControls()).toEqual(controls);
    expect(sceneMoveButton() !== undefined).toBe(inRoom);

    act(() => ws.publish(WS_STATUS.open));
    expect(readPhaseText()).toBe(connected);
});

it.each([
    { where: 'in an expedition', inRoom: true, text: 'Returning to your expedition' },
    { where: 'in no room, as after its player left,', inRoom: false, text: 'Reconnecting' }
])('says of a page $where whose connection ended: $text', async ({ inRoom, text }) => {
    const loseConnection = observeWsLifecycle();
    writeSession(session());
    if (!inRoom) {
        rallarMock.roomState = { ...roomState(1), currentRoom: undefined, currentRoomId: undefined, currentRoomRef: undefined, shownRoom: undefined };
    }
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));
    await renderApp();
    await waitFor(() => (sceneMoveButton() !== undefined) === inRoom);
    await flushBrowserEffects();
    // The way back waits while the page is offline.
    vi.stubGlobal('navigator', { ...navigator, onLine: false, locks: navigator.locks });

    await loseConnection();

    expect(readPhaseText()).toBe(text);
});

it('says in its entry panel, from the moment its status line says so, that it is still trying while its socket reconnects', async () => {
    const stillTrying = 'No connection to the room right now. Still trying to connect you…';
    const ws = new SwitchableWsStatus(WS_STATUS.open);
    rallarMock.onWsStatus.mockImplementation(ws.onStatus);
    writeSession(session());
    const room = new URLSearchParams({ applicationId: 'rallar-server', workspaceId: 'default', groupId: 'room-1', participation: 'preserve' });
    window.history.replaceState(null, '', `/#rallar-room?${room}`);
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));
    await renderApp();
    await waitFor(() => sceneMoveButton() !== undefined && container.textContent?.includes('Entered room-1.') === true);
    await flushBrowserEffects();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => void vi.useRealTimers());

    act(() => ws.publish(WS_STATUS.dropped));
    act(() => void vi.advanceTimersByTime(6_999));
    expect(container.textContent).toContain('Entered room-1.');
    act(() => void vi.advanceTimersByTime(1));
    expect(readPhaseText()).toBe('Returning to your expedition');
    expect(container.textContent).toContain(stillTrying);
    expect(container.textContent).not.toContain('Entered room-1.');

    act(() => ws.publish(WS_STATUS.open));
    expect(container.textContent).toContain('Entered room-1.');
    expect(container.textContent).not.toContain(stillTrying);
});

it('says that it is still trying for as long as it tries to return to its room, and what failed once it has given up', async () => {
    const stillTrying = 'No connection to the room right now. Still trying to connect you…';
    const noAnswer = 'Could not enter the room. Check your connection and retry.';
    const loseConnection = observeWsLifecycle();
    writeSession(session());
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));
    await renderApp();
    await waitFor(() => sceneMoveButton() !== undefined);
    await flushBrowserEffects();
    vi.mocked(rallar.rooms.join).mockRejectedValue(new TypeError('Failed to fetch'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    onTestFinished(() => {
        vi.useRealTimers();
        vi.mocked(rallar.rooms.join).mockReset();
    });

    await loseConnection();
    // The platform names no room without a connection.
    rallarMock.roomState = { rooms: [], shownRoom: undefined, members: [] };
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(readPhaseText()).toBe('Returning to your expedition');
    expect(container.textContent).toContain(stillTrying);
    expect(container.textContent).not.toContain(noAnswer);

    // Longer than the 15 minutes a page keeps trying, by one wait between attempts.
    await act(async () => vi.advanceTimersByTimeAsync(15 * 60_000 + 8_000));
    expect(container.querySelector('[role="alertdialog"]')?.textContent).toContain(noAnswer);
    expect(container.textContent).not.toContain(stillTrying);
});

it('asks players whether to restart when online room members no longer match the expedition roster', async () => {
    const snapshot = snapshotWithPlayers(2);
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => container.textContent?.includes('Party Changed') === true);

    expect(container.textContent).toContain('Party Changed');
    expect(container.textContent).toContain('1/2 hunters are online');
    expect(container.textContent).toContain('Start Over');
    expect(container.textContent).toContain('Keep Going');
});

it('withholds keeper controls when the authoritative snapshot assigns no administrator', async () => {
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence({ ...snapshotWithPlayers(1), adminPlayerId: undefined });

    await renderApp();
    await waitFor(() => container.querySelector('.lobby-waiting-admin') !== null);

    expect(container.querySelector('.lobby-begin-btn')).toBeNull();
    expect(container.querySelector('.timer-limit-selector')).toBeNull();
    expect(container.querySelector('.lobby-waiting-admin')).not.toBeNull();
    expect(container.querySelector('.lobby-role-badge')).toBeNull();
    expect(container.querySelector('.lobby-keeper-watch')?.textContent).toBe('No Keeper is assigned.');
    expect(container.textContent).not.toContain('Only Alice can start');
    expect(container.textContent).toContain('A Keeper must be assigned before the hunt can start.');
});

it('shows whether ambient playback started after a browser button gesture', async () => {
    const snapshot = snapshotWithPlayers(1);
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => atmosphereButtons().length > 0);
    soundMock.startAmbientSound.mockReturnValueOnce(false);
    await act(async () => {
        atmosphereButtons()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(atmosphereButtons()[0].classList.contains('active')).toBe(false);

    await act(async () => {
        atmosphereButtons()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(atmosphereButtons()[0].classList.contains('active')).toBe(true);
});

it('updates the visible expedition when a Rallar WebSocket snapshot event arrives', async () => {
    rallarMock.serverPeerId = 'default-qbox-server';
    const initial = snapshotWithPlayers(1);
    const updated = snapshotWithPlayers(2);
    writeSession(session());
    rallarMock.roomState = roomState(2);
    stubSnapshotFetchSequence(initial);

    await renderApp();
    await waitFor(() => rallarMock.wsMessageHandler !== undefined);

    await act(async () => {
        rallarMock.wsMessageHandler?.(snapshotMessage(updated));
    });

    await waitFor(() => container.textContent?.includes('Bob') === true);
    expect(container.textContent).toContain('Bob');
    expect(container.textContent).toContain('Hunters');
    expect(container.textContent).toContain('2');
});

it('cues a phase banner from the room\'s ordered round transition, not from a snapshot that moves the phase', async () => {
    rallarMock.serverPeerId = 'default-qbox-server';
    writeSession(session());
    rallarMock.roomState = roomState(2);
    stubSnapshotFetchSequence(snapshotWithPlayers(2));

    await renderApp();
    await waitFor(() => rallarMock.wsMessageHandler !== undefined && rallarMock.roundTransitionListener !== undefined);
    const planning = snapshotWithPlayers(2, 'planning');
    await act(async () => {
        rallarMock.wsMessageHandler?.(snapshotMessage(planning));
    });
    await waitFor(() => container.textContent?.includes('Submit Plan') === true);
    expect(container.querySelector('.phase-banner')).toBeNull();

    await act(async () => {
        await rallarMock.roundTransitionListener?.(ROUND_STARTED, toRoundTransitionMessage(ROUND_STARTED));
    });

    const banner = container.querySelector('.phase-banner.phase-banner-start');
    expect(banner?.textContent).toContain('The Hunt Begins!');
});

it('brings the text of a refused sign-in into view below its form, and announces it once', async () => {
    const brought: (string | null)[] = [];
    const scrolling = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
        brought.push(this.textContent);
    });
    onTestFinished(() => scrolling.mockRestore());
    rallarMock.session = undefined;
    const unanswered = new TypeError('Failed to fetch');
    vi.mocked(rallar.auth.login).mockRejectedValueOnce(unanswered).mockRejectedValueOnce(unanswered);
    await renderApp();
    await waitFor(() => container.querySelector('input[type="password"]') !== null);
    const form = container.querySelector('form:has(input[type="password"])')!;
    for (const attempt of [1, 2]) {
        await act(async () => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
        expect(brought).toHaveLength(attempt);
    }
    expect(new Set(brought)).toEqual(new Set(['Could not reach the server. Try again in a moment.']));

    const readAlerts = () => [...container.querySelectorAll('[role="alert"]')];
    const alerts = readAlerts();
    expect(alerts.map((alert) => alert.textContent)).toEqual(['Could not reach the server. Try again in a moment.']);
    const changes = new MutationObserver(() => {});
    changes.observe(alerts[0]!, { childList: true, characterData: true, subtree: true });
    await act(async () => root?.render(createElement(App, { pageReload: startQuietPageReloadAtSafePoint() })));
    expect(readAlerts()).toEqual(alerts);
    expect(changes.takeRecords()).toEqual([]);
});

it('announces once why the expedition state could not be checked before a room change', async () => {
    writeSession(session());
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));

    await renderApp();
    await waitFor(() => container.querySelector('.error-panel') !== null);
    const reference = container.querySelector<HTMLInputElement>('[aria-label="Shared room entry"] form input');
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(reference, 'another-expedition');
        reference?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
        reference?.form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await waitFor(() => container.textContent?.includes('Expedition state could not be checked.') === true);

    const alerts = Array.from(container.querySelectorAll('[role="alert"]'), (alert) => alert.textContent);
    expect(alerts.filter((text) => text?.includes('Failed to load expedition'))).toEqual(['Failed to load expedition: 503']);
    // The reason also stands beside the button, as the panel can be out of sight below it.
    expect(container.querySelector('[aria-label="Shared room entry"]')?.textContent).toContain(
        'Expedition state could not be checked. Failed to load expedition: 503Retry expedition state'
    );
});

it('shows the rule text of a refused command where the command error shows', async () => {
    writeSession(session());
    rallarMock.roomState = roomState(2);
    stubSnapshotFetchSequence({ ...snapshotWithPlayers(2, 'planning'), roundStartedAtEpochMs: Date.now() });

    await renderApp();
    await waitFor(() => rallarMock.hunterEventListener !== undefined && submitPlanButton() !== undefined);
    expect(container.querySelector('.error-panel')).toBeNull();
    await act(async () => {
        await rallarMock.hunterEventListener?.(REFUSED, toHunterEventMessage(REFUSED));
    });

    expect(container.querySelector('.error-panel')?.textContent).toBe('Round timer has not expired.');
});

it('shows nothing of a refused command or a recorded action of the hunter\'s other session, which is another player', async () => {
    writeSession(session());
    rallarMock.roomState = roomState(2);
    // A round that has just started, so the page does not submit for the hunter when its timer runs out.
    stubSnapshotFetchSequence({ ...snapshotWithPlayers(2, 'planning'), roundStartedAtEpochMs: Date.now() });

    await renderApp();
    await waitFor(() => rallarMock.hunterEventListener !== undefined && submitPlanButton() !== undefined);
    await act(async () => {
        for (const event of [{ ...REFUSED, playerId: 'alice-tablet' }, { ...RECORDED, playerId: 'alice-tablet' }]) {
            await rallarMock.hunterEventListener?.(event, toHunterEventMessage(event));
        }
    });

    expect(container.querySelector('.error-panel')).toBeNull();
    expect(container.querySelector('.action-command-panel')?.textContent).not.toContain('Search this room');
});

it('leaves the locked-plan card the one display of the plan this session submitted', async () => {
    writeSession(session());
    rallarMock.roomState = roomState(2);
    // A round that has just started, so the page does not submit for the hunter when its timer runs out.
    stubSnapshotFetchSequence({ ...snapshotWithPlayers(2, 'planning'), roundStartedAtEpochMs: Date.now() });

    await renderApp();
    await waitFor(() => rallarMock.hunterEventListener !== undefined && submitPlanButton() !== undefined);
    await act(async () => {
        await rallarMock.hunterEventListener?.(RECORDED, toHunterEventMessage(RECORDED));
    });

    expect(container.querySelector('.action-command-panel')?.textContent).not.toContain('Search this room');
});

it('primes a scene move, then uses the newly selected map room when choosing Move again', async () => {
    const snapshot = { ...snapshotWithPlayers(1, 'planning'), roundStartedAtEpochMs: Date.now() };
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => sceneMoveButton() !== undefined);
    await act(async () => {
        sceneMoveButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const moveTarget = targetRoomButton('hallway');
    expect(moveTarget?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Step into an adjacent room');
    const storage = Array.from(container.querySelectorAll<HTMLButtonElement>('.castle-map-room'))
        .find((button) => button.querySelector('.castle-map-room-name')?.textContent === 'Storage');
    expect(storage).toBeDefined();
    await act(async () => storage?.click());
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true })));
    expect(targetRoomButton('storage')?.getAttribute('aria-pressed')).toBe('true');
    expect(targetRoomButton('hallway')?.getAttribute('aria-pressed')).toBe('false');
});

it('renders generated expedition snapshots through existing map and move controls', async () => {
    const snapshot = generatedSnapshotWithPlayers();
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => sceneMoveButton() !== undefined);

    expect(container.textContent).toContain('Test Keep Gatehouse');
    expect(container.textContent).toContain('Test Keep Long Gallery');

    await act(async () => {
        sceneMoveButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(targetRoomButton('hallway')?.textContent).toContain('Test Keep Long Gallery');
    expect(targetRoomButton('hallway')?.getAttribute('aria-pressed')).toBe('true');
});

it('lets scene clue prompts prime the normal turn-based search action', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => sceneMoveButton() !== undefined && sceneSearchButton() !== undefined);
    await act(async () => {
        sceneMoveButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.textContent).toContain('Step into an adjacent room');

    await act(async () => {
        sceneSearchButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.textContent).toContain('Look for relics in this room');
});

it('asks the browser AI companion for a legal planning suggestion and sends it to no one', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => container.textContent?.includes('Suggestion ready') === true);
    expect(container.textContent).toContain('Move toward Hallway');
    expect(sentPlanningProposals()).toEqual([]);
});

it('asks the server\'s planning companion first and treats its suggestion as the local one', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = (request) => repliedWith(request, SERVER_SUGGESTION);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => container.textContent?.includes('Suggestion ready') === true);
    expect(container.textContent).toContain(SERVER_SUGGESTION.headline);
    expect(container.textContent).not.toContain('Move toward Hallway');
    expect(rallarMock.planningRequests).toHaveLength(1);
    expect(rallarMock.planningRequests[0]).not.toHaveProperty('signal');
    // interaction: the server shows the suggestion to the hunter's other sessions; the page sends none.
    expect(sentPlanningProposals()).toEqual([]);
    await waitFor(() => aiPrimeButton() !== undefined);
    await act(async () => {
        aiPrimeButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(targetRoomButton('hallway')?.getAttribute('aria-pressed')).toBe('true');
});

it('answers with the local companion when the server\'s planning reply times out', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = () => ({ status: 'timeout', lifecycle: PLANNING_REQUEST_LIFECYCLE });
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => container.textContent?.includes('Suggestion ready') === true);
    expect(rallarMock.planningRequests).toHaveLength(1);
    expect(container.textContent).toContain('Move toward Hallway');
    expect(sentPlanningProposals()).toEqual([]);
});

it('publishes nothing and runs no local companion for an ask cancelled while it awaits the server', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = (_request, signal) => waitForPlanningCancellation(signal, 'aborted');
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => rallarMock.planningRequests.length === 1);
    act(() => {
        root?.unmount();
    });
    root = undefined;
    await flushBrowserEffects();

    expect(sentPlanningProposals()).toEqual([]);
    // interaction: cancellation must suppress the local provider.
    expect(rallarMock.localGenerateJson).not.toHaveBeenCalled();
});

it.each([
    { label: 'its send is refused after the cancel', refuseSend: true },
    { label: 'its request reads undelivered when the cancelled wait ends', refuseSend: false }
])('runs no local companion and publishes nothing for a cancelled ask when $label', async ({ refuseSend }) => {
    let refuse: (reason: Error) => void = () => undefined;
    writeSession(session());
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.planningSendSettled = refuseSend
        ? new Promise((_resolve, reject) => {
            refuse = reject;
        })
        : undefined;
    rallarMock.answerPlanningRequest = (_request, signal) => waitForPlanningCancellation(signal, 'undelivered');
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => rallarMock.planningRequests.length === 1);
    act(() => {
        root?.unmount();
    });
    root = undefined;
    refuse(new Error('The WS connection closed before the send was admitted.'));
    await flushBrowserEffects();

    expect(sentPlanningProposals()).toEqual([]);
    // interaction: cancellation must suppress the local provider.
    expect(rallarMock.localGenerateJson).not.toHaveBeenCalled();
});

it('without a local companion: asks the server, which alone answers', async () => {
    rallarMock.localPlanningProviderOff = true;
    writeSession(session());
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = (request) => repliedWith(request, SERVER_SUGGESTION);
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined && !aiAskButton()!.disabled);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => container.textContent?.includes('Suggestion ready') === true);
    expect(container.textContent).toContain(SERVER_SUGGESTION.headline);
    expect(sentPlanningProposals()).toEqual([]);
});

it('without a local companion: reads unavailable and publishes nothing when the server\'s reply times out', async () => {
    rallarMock.localPlanningProviderOff = true;
    writeSession(session());
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = () => ({ status: 'timeout', lifecycle: PLANNING_REQUEST_LIFECYCLE });
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined && !aiAskButton()!.disabled);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    await waitFor(() => container.querySelector('#hud-ai')?.textContent?.includes('Unavailable') === true);
    expect(rallarMock.planningRequests).toHaveLength(1);
    expect(container.querySelectorAll('.relic-ai-card')).toHaveLength(0);
    expect(sentPlanningProposals()).toEqual([]);
});

it('without a local companion: offers no Ask before the server is known', async () => {
    rallarMock.localPlanningProviderOff = true;
    writeSession(session());
    stubSnapshotFetchSequence(snapshotWithPlayers(1, 'planning'));

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);

    expect(aiAskButton()?.disabled).toBe(true);
    expect(container.querySelector('#hud-ai')?.textContent).toContain('Unavailable');
});

it('primes the normal draft from a local browser AI suggestion', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => aiPrimeButton() !== undefined);
    await act(async () => {
        aiPrimeButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(targetRoomButton('hallway')?.getAttribute('aria-pressed')).toBe('true');
    expect(container.textContent).toContain('Step into an adjacent room');
});

it('keeps Submit Plan on the REST fallback command path after AI priming', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    const fetchMock = stubSnapshotFetchSequence(snapshot, snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => aiPrimeButton() !== undefined);
    await act(async () => {
        aiPrimeButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await act(async () => {
        submitPlanButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(fetchMock.mock.calls.some(([url, init]) =>
        String(url).includes('/commands') &&
        String(init?.body).includes('"kind":"submit-action"') &&
        String(init?.body).includes('"targetRoomId":"hallway"')
    )).toBe(true);
});

it('submits a guest\'s plan over REST although the WS server is known', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    rallarMock.session = guestSession();
    writeSession(guestSession());
    rallarMock.serverPeerId = 'default-qbox-server';
    const fetchMock = stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => submitPlanButton()?.disabled === false);
    await act(async () => {
        submitPlanButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(fetchMock.mock.calls.some(([url, init]) => String(url).includes('/commands') && String(init?.body).includes('"kind":"submit-action"'))).toBe(true);
});

it('offers a guest neither the planning companion nor a reset', async () => {
    const snapshot = snapshotWithPlayers(2, 'planning');
    rallarMock.session = guestSession();
    writeSession(guestSession());
    rallarMock.serverPeerId = 'default-qbox-server';
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => submitPlanButton() !== undefined && container.textContent?.includes('Party Changed') === true);

    expect(container.querySelector('#hud-ai')).toBeNull();
    const buttons = Array.from(container.querySelectorAll('button')).map((button) => button.textContent);
    expect(buttons).toContain('Keep Going');
    expect(buttons).not.toContain('Start Over');
    expect(buttons).not.toContain('Reset');
    expect(buttons).not.toContain('AI');
});

it('renders a proposal from another of the hunter\'s own sessions where the local suggestion renders, read-only', async () => {
    const snapshot = snapshotWithPlayers(1, 'planning');
    writeSession(session());
    rallarMock.roomState = roomState(1);
    rallarMock.serverPeerId = 'default-qbox-server';
    rallarMock.answerPlanningRequest = (request) => repliedWith(request, SERVER_SUGGESTION);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => aiAskButton() !== undefined);
    await act(async () => {
        aiAskButton()?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await waitFor(() => container.querySelectorAll('.relic-ai-card.local').length === 1);
    const proposal = createRallarAiJsonResult({
        request: rallarMock.planningRequests[0]!,
        provider: createRallarAiMockProvider({ providerId: 'relic-planning-deterministic' }),
        value: SERVER_SUGGESTION,
        generationId: 'sibling-generation-1'
    });
    await act(async () => {
        rallarMock.wsAiMessageHandler?.({
            payload: { ...proposal, dedupeKey: 'sibling-dedupe-1' },
            senderId: 'default-qbox-server',
            roomId: 'room-1',
            raw: toOwnPrincipalProposal(),
            receivedAtEpochMs: Date.now() + 1_000
        });
    });

    await waitFor(() => container.querySelectorAll('.relic-ai-card.local').length === 0);
    expect(container.querySelectorAll('.relic-ai-card')).toHaveLength(1);
    expect(container.querySelector('.relic-ai-card-head')?.textContent).toContain('Alice');
    expect(container.querySelectorAll('.relic-ai-prime')).toHaveLength(0);
    expect(container.textContent).not.toContain('Party Notes');
});

it('shows an explicit locked-plan waiting state after the local plan is submitted', async () => {
    const snapshot = {
        ...snapshotWithPlayers(2, 'planning'),
        submittedPlayerIds: ['alice-session']
    };
    writeSession(session());
    rallarMock.roomState = roomState(2);
    stubSnapshotFetchSequence(snapshot);

    await renderApp();
    await waitFor(() => container.textContent?.includes('Plan locked') === true);

    expect(container.textContent).toContain('Plan locked');
    expect(container.textContent).toContain('Plan submitted');
    expect(container.textContent).toContain('1 hunter still choosing');
});

it('keeps a signalled page on its expedition\'s results and into the rematch until this hunter\'s plan is submitted', async () => {
    rallarMock.serverPeerId = 'default-qbox-server';
    const choosing = snapshotWithPlayers(2, 'planning');
    const finished: RelicPublicSnapshot = { ...choosing, phase: 'finished', winnerIds: ['alice-session'] };
    writeSession(session());
    rallarMock.roomState = roomState(2);
    stubSnapshotFetchSequence(finished);
    const facade = createSignallingPageReload();
    const reload = vi.fn<() => void>();

    await renderApp(startPageReloadAtSafePoint({ pageReload: facade, reload, tabStorage: createTabStorage() }));
    await waitFor(() => rallarMock.wsMessageHandler !== undefined && container.querySelector('.victory-panel') !== null);
    facade.signal();
    expect(reload).not.toHaveBeenCalled();

    const rematch = { ...choosing, createdAtEpochMs: finished.createdAtEpochMs + 1, updatedAtEpochMs: finished.updatedAtEpochMs + 1 };
    await act(async () => {
        rallarMock.wsMessageHandler?.(snapshotMessage(rematch));
    });
    await waitFor(() => container.querySelector('.victory-panel') === null);
    expect(reload).not.toHaveBeenCalled();

    await act(async () => {
        rallarMock.wsMessageHandler?.(snapshotMessage({
            ...rematch,
            submittedPlayerIds: ['alice-session'],
            updatedAtEpochMs: rematch.updatedAtEpochMs + 1
        }));
    });
    await waitFor(() => reload.mock.calls.length > 0);
    expect(reload).toHaveBeenCalledTimes(1);
});

it('repairs a timed-out force-resolved round from authoritative snapshot polling', async () => {
    const { timedOut, resolved } = createTimedOutRoundSnapshots();
    writeSession(session());
    rallarMock.roomState = roomState(2);
    const fetchMock = stubSnapshotFetchSequence(timedOut, resolved);

    await renderApp();
    await waitFor(() =>
        fetchMock.mock.calls.length >= 2 &&
        container.textContent?.includes('Plans revealed') === true
    );

    expect(container.textContent).not.toContain('Resolve Timed-Out Round');
    expect(container.textContent).not.toContain('1 timed-out hunter.');
    expect(container.textContent).toContain('Round 1 Review');
});

it('summarizes current-room occupants, readiness, and steal pressure', () => {
    const snapshot = {
        ...snapshotWithPlayers(2, 'planning'),
        submittedPlayerIds: ['alice-session'],
        players: [
            {
                playerId: 'alice-session',
                username: 'Alice',
                characterId: 'kael-ironstride',
                roomId: 'entrance',
                health: 3,
                escaped: false,
                defeated: false,
                score: 0,
                relicIds: []
            },
            {
                playerId: 'bob-session',
                username: 'Bob',
                characterId: 'nyra-vale',
                roomId: 'entrance',
                health: 3,
                escaped: false,
                defeated: false,
                score: 5,
                relicIds: ['sun-disk']
            },
            {
                playerId: 'cara-session',
                username: 'Cara',
                characterId: 'oryn-starcoil',
                roomId: 'hallway',
                health: 2,
                escaped: false,
                defeated: false,
                score: 1,
                relicIds: []
            }
        ]
    } satisfies RelicPublicSnapshot;

    const summary = computePartyCoordination(snapshot, 'alice-session', 'steal');

    expect(summary).toMatchObject({
        currentRoomName: 'Entrance',
        hereCount: 2,
        elsewhereCount: 1,
        activeCount: 3,
        submittedCount: 1,
        splitLabel: '2 hunters here / 1 elsewhere',
        readinessLabel: '1/3 plans locked',
        relicCarrierCount: 1,
        actionHint: 'Steal is possible here: Bob carries 1 relic.'
    });
    expect(summary?.roomOccupants.map((player) => player.username)).toEqual(['Alice', 'Bob']);
});

/** Answers how a test ends the page's connection for good; the page must be rendered after this. */
function observeWsLifecycle(): () => Promise<void> {
    const listeners = new Set<Parameters<RallarWsFacade['onLifecycle']>[0]>();
    rallarMock.onWsLifecycle.mockImplementation((listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
    });
    return async () =>
        await act(async () => {
            for (const listener of [...listeners]) {
                await listener({ kind: 'disconnected', reason: 'reconnect-exhausted', atEpochMs: Date.now(), status: WS_STATUS.dropped });
            }
        });
}

async function renderApp(
    pageReload: PageReloadAtSafePoint = startQuietPageReloadAtSafePoint()
): Promise<void> {
    root = createRoot(container);
    await act(async () => {
        root?.render(createElement(App, { pageReload }));
    });
}

function readPhaseText(): string | null | undefined {
    return container.querySelector('.brand p')?.textContent;
}

function readControls(): readonly { readonly label: string | null; readonly disabled: boolean; }[] {
    return [...container.querySelectorAll('button')].map(({ textContent, disabled }) => ({ label: textContent, disabled }));
}

function atmosphereButtons(): HTMLButtonElement[] {
    return Array.from(container.querySelectorAll('button'))
        .filter((button) => button.textContent === 'Atmosphere');
}

function sceneMoveButton(): HTMLButtonElement | undefined {
    return container.querySelector<HTMLButtonElement>('[data-testid="scene-move-hallway"]') ??
        undefined;
}

function sceneSearchButton(): HTMLButtonElement | undefined {
    return container.querySelector<HTMLButtonElement>('[data-testid="scene-search-clue"]') ??
        undefined;
}

function targetRoomButton(roomId: string): HTMLButtonElement | undefined {
    return container.querySelector<HTMLButtonElement>(`[data-target-room-id="${roomId}"]`) ??
        undefined;
}

function aiAskButton(): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll<HTMLButtonElement>('#hud-ai button'))
        .find((button) => button.textContent === 'Ask');
}

function sentPlanningProposals(): RallarWsSendInput<object>[] {
    return rallarMock.wsSend.mock.calls
        .map(([input]) => input)
        .filter((input) => input.typeId === RELIC_TYPES.aiPlanningProposal);
}

function aiPrimeButton(): HTMLButtonElement | undefined {
    return container.querySelector<HTMLButtonElement>('.relic-ai-prime') ?? undefined;
}

function submitPlanButton(): HTMLButtonElement | undefined {
    return Array.from(container.querySelectorAll<HTMLButtonElement>('button'))
        .find((button) => button.textContent?.includes('Submit Plan'));
}

function session(): AuthSession {
    return {
        clientId: 'client-1',
        accessToken: 'token-1',
        username: 'Alice',
        sessionId: 'alice-session',
        expiresAtEpochMs: Date.now() + 60_000
    };
}

function guestSession(): AuthSession {
    return {
        ...session(),
        username: 'Guest',
        guestRoom: {
            applicationId: DEFAULT_STATE_APPLICATION_ID,
            workspaceId: DEFAULT_STATE_WORKSPACE_ID,
            groupId: roomState(1).currentRoomId!
        }
    };
}

function snapshotMessage(snapshot: RelicPublicSnapshot): MockWsMessage {
    const payload = { protocolVersion: RELIC_PROTOCOL_VERSION, gameId: snapshot.gameId, snapshot };
    const raw = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute(RELIC_TOPICS.snapshot, snapshot.gameId, snapshot.gameId),
            scope: 'room',
            typeId: RELIC_TYPES.snapshot,
            resource: payload,
            options: {
                groupRef: { applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, groupId: snapshot.roomId }
            }
        }
    );
    return { payload, raw, senderId: 'default-qbox-server', roomId: snapshot.roomId, receivedAtEpochMs: Date.now() };
}

function roomState(onlineMemberCount: number): RallarRoomState {
    const roomRef = { applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, groupId: 'room-1' };
    const fixture = createGroupSnapshotFixture({
        ...roomRef,
        sessionIds: Array.from({ length: onlineMemberCount }, (_, index) => index === 0 ? session().clientId : `member-${index}`)
    });
    const snapshot = {
        ...fixture,
        activeSessions: fixture.activeSessions.map((entry, index) => ({
            ...entry,
            sessionId: index === 0 ? session().sessionId : entry.sessionId,
            expiresAtEpochMs: Date.now() + 60_000
        }))
    };
    return {
        currentRoomId: 'room-1',
        currentRoomRef: roomRef,
        currentRoom: snapshot,
        shownRoom: snapshot,
        rooms: [
            {
                roomId: 'room-1',
                roomRef,
                name: 'Relic Hunters Expedition',
                status: 'active',
                kind: 'party',
                joinMode: 'open',
                memberCount: onlineMemberCount,
                onlineMemberCount,
                isJoined: true,
                isCurrent: true,
                snapshot
            }
        ],
        members: snapshot.members.map((member) => ({
            principalId: member.principalId,
            username: member.principalId,
            role: member.role,
            status: member.status,
            isOwner: member.role === 'owner',
            isOnline: true,
            sessionIds: snapshot.activeSessions.filter((presence) => presence.principalId === member.principalId).map((presence) => presence.sessionId),
            topicGrants: {}
        }))
    };
}

function stubSnapshotFetchSequence(
    ...snapshots: readonly RelicPublicSnapshot[]
) {
    let index = 0;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
        if (String(_url).endsWith('/group-moves')) {
            return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
        }
        const snapshot = snapshots[Math.min(index, snapshots.length - 1)];
        index += 1;
        return new Response(JSON.stringify(snapshot), {
            status: 200,
            headers: { 'content-type': 'application/json' }
        });
    });

    vi.stubGlobal(
        'fetch',
        fetchMock
    );
    return fetchMock;
}

const ROUND_STARTED: RelicRoundTransitionEvent = {
    protocolVersion: RELIC_PROTOCOL_VERSION,
    gameId: 'room-1',
    createdAtEpochMs: 1,
    round: 1,
    phase: 'planning',
    transition: 'round-started',
    text: 'Alice started the expedition.'
};

const RECORDED: RelicHunterEvent = {
    protocolVersion: RELIC_PROTOCOL_VERSION,
    gameId: 'room-1',
    principalId: 'client-1',
    playerId: 'alice-session',
    kind: 'action-recorded',
    round: 1,
    action: { kind: 'search' }
};

const REFUSED: RelicHunterEvent = {
    protocolVersion: RELIC_PROTOCOL_VERSION,
    gameId: 'room-1',
    principalId: 'client-1',
    playerId: 'alice-session',
    kind: 'command-refused',
    completedGameId: null,
    command: 'force-resolve-round',
    text: 'Round timer has not expired.'
};

function toHunterEventMessage(event: RelicHunterEvent): RallarMessage<RelicHunterEvent> {
    const groupRef = { applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, groupId: 'room-1' };
    const raw = newALPrincipalBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute(RELIC_TOPICS.hunter, 'room-1', `${event.gameId}:${event.principalId}`),
            target: {
                groupRef,
                principalRef: { applicationId: groupRef.applicationId, workspaceId: groupRef.workspaceId, principalId: event.principalId }
            },
            typeId: RELIC_TYPES.hunter,
            resource: event
        }
    );
    return {
        transport: 'ws',
        typeId: RELIC_TYPES.hunter,
        topicId: RELIC_TOPICS.hunter,
        contextId: 'room-1',
        resourceId: raw.route.resourceId,
        roomId: 'room-1',
        senderId: 'default-qbox-server',
        traceId: raw.id.traceId,
        payload: event,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: unrepliedInTheseTests
    };
}

function toRoundTransitionMessage(event: RelicRoundTransitionEvent): RallarMessage<RelicRoundTransitionEvent> {
    const raw = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute(RELIC_TOPICS.event, 'room-1', `${event.gameId}:${event.round}`),
            scope: 'room',
            typeId: RELIC_TYPES.event,
            resource: event,
            options: {
                groupRef: {
                    applicationId: DEFAULT_STATE_APPLICATION_ID,
                    workspaceId: DEFAULT_STATE_WORKSPACE_ID,
                    groupId: 'room-1'
                }
            }
        }
    );
    return {
        transport: 'ws',
        typeId: RELIC_TYPES.event,
        topicId: RELIC_TOPICS.event,
        contextId: 'room-1',
        resourceId: raw.route.resourceId,
        roomId: 'room-1',
        senderId: 'default-qbox-server',
        traceId: raw.id.traceId,
        payload: event,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: unrepliedInTheseTests
    };
}

function snapshotWithPlayers(
    playerCount: 1 | 2,
    phase: 'lobby' | 'planning' = 'lobby'
): RelicPublicSnapshot {
    let state: RelicGameState = createRelicGame('room-1', 'room-1', 1);
    state = requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'join-expedition',
        gameId: 'room-1',
        username: 'Alice',
        characterId: 'kael-ironstride'
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: 2 })).state;

    if (playerCount === 2) {
        state = requireRelicCommandApplied(applyRelicCommand(state, {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            kind: 'join-expedition',
            gameId: 'room-1',
            username: 'Bob',
            characterId: 'nyra-vale'
        }, { presentPlayerIds: ['bob-session'], senderId: 'bob-session', now: 3 })).state;
    }

    if (phase === 'planning') {
        state = requireRelicCommandApplied(applyRelicCommand(state, {
            protocolVersion: RELIC_PROTOCOL_VERSION,
            kind: 'start-expedition',
            gameId: 'room-1',
            username: 'Alice'
        }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: 4 })).state;
    }

    return toPublicRelicSnapshot(state);
}

function generatedSnapshotWithPlayers(): RelicPublicSnapshot {
    let state: RelicGameState = createRelicGameFromBlueprint(
        {
            gameId: 'room-1',
            roomId: 'room-1',
            blueprint: createProceduralRelicExpeditionBlueprint({
                seed: 'browser-generated',
                theme: 'Test Keep'
            }),
            now: 1,
            setup: {
                source: 'procedural',
                seed: 'browser-generated',
                theme: 'Test Keep',
                blueprintId: 'browser-generated'
            }
        }
    ).fold(
        (refusal) => {
            throw new Error(`Expected a valid fixture blueprint: ${refusal.message}`);
        },
        (state) => state
    );
    state = requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'join-expedition',
        gameId: 'room-1',
        username: 'Alice',
        characterId: 'kael-ironstride'
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: 2 })).state;
    state = requireRelicCommandApplied(applyRelicCommand(state, {
        protocolVersion: RELIC_PROTOCOL_VERSION,
        kind: 'start-expedition',
        gameId: 'room-1',
        username: 'Alice'
    }, { presentPlayerIds: ['alice-session'], senderId: 'alice-session', now: 3 })).state;

    return toPublicRelicSnapshot(state);
}

async function waitFor(assertion: () => boolean): Promise<void> {
    await vi.waitFor(async () => {
        await flushBrowserEffects();
        expect(assertion(), `Browser app state: ${document.body.textContent?.slice(0, 1_000) ?? ''}`).toBe(true);
    });
}

/** The principal broadcast that carries a suggestion to the local hunter's own sessions in the room. */
function toOwnPrincipalProposal() {
    const scope = { applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID };
    return newALPrincipalBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute('room.relic.ai.planning', 'room-1', 'sibling-generation-1'),
            target: { groupRef: { ...scope, groupId: 'room-1' }, principalRef: { ...scope, principalId: 'client-1' } },
            typeId: 'relic.ai.planning-proposal.v1',
            resource: {}
        }
    );
}

/** The browser app replies to no server event. */
function unrepliedInTheseTests(): never {
    throw new Error('The Relic browser app does not reply to a server event.');
}

const SERVER_SUGGESTION = {
    headline: 'Scout the Hallway before the others do',
    action: { kind: 'move', targetRoomId: 'hallway' },
    rationale: 'The server companion read the same public turn.',
    risks: [],
    confidence: 'medium'
} as const;

const PLANNING_REQUEST_LIFECYCLE = createInitialALDeliveryLifecycle({
    msgId: 'planning-request-1',
    typeId: RELIC_TYPES.aiPlanningRequest,
    ackMode: 'receiver',
    receiptAlgo: 'receiver',
    expiresAtMs: undefined,
    submittedAtMs: 0
});

/** The Relic server's reply: the deterministic companion's result for exactly this request. */
function repliedWith(request: RallarAiJsonRequest, suggestion: object): RallarMessageReplyOutcome<object> {
    const payload = createRallarAiJsonResult({
        request,
        provider: createRallarAiMockProvider({ providerId: 'relic-planning-deterministic' }),
        value: suggestion,
        generationId: 'server-generation-1'
    });
    const raw = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute(RELIC_TOPICS.aiPlanning, 'room-1', payload.generationId),
            scope: 'room',
            typeId: RELIC_TYPES.aiPlanningReply,
            resource: payload,
            options: { groupRef: { applicationId: DEFAULT_STATE_APPLICATION_ID, workspaceId: DEFAULT_STATE_WORKSPACE_ID, groupId: 'room-1' } }
        }
    );
    const reply: RallarMessage<object> = {
        transport: 'ws',
        topicId: RELIC_TOPICS.aiPlanning,
        typeId: RELIC_TYPES.aiPlanningReply,
        contextId: 'room-1',
        resourceId: raw.route.resourceId,
        roomId: 'room-1',
        senderId: 'default-qbox-server',
        traceId: raw.id.traceId,
        payload,
        raw,
        receivedAtEpochMs: Date.now(),
        reply: unrepliedInTheseTests
    };
    return { status: 'replied', reply, lifecycle: PLANNING_REQUEST_LIFECYCLE };
}

function waitForPlanningCancellation(
    signal: AbortSignal | undefined,
    status: 'aborted' | 'undelivered'
): Promise<RallarMessageReplyOutcome<object>> {
    return new Promise((resolve) => {
        signal?.addEventListener('abort', () => resolve({ status, lifecycle: PLANNING_REQUEST_LIFECYCLE }));
    });
}

async function flushBrowserEffects(): Promise<void> {
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
    });
}
