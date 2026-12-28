import {
    afterEach,
    beforeEach,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BlackBoxRallarRuntimeDiagnostics } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-diagnostics.ts';
import type {
    BlackBoxRallarEvent,
    BlackBoxRallarFormationSummary
} from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarRuntimeInstallationTarget } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import { decodeBlackBoxRallarFormationCommandInput } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/formation/decode-black-box-rallar-formation-input.ts';
import { BlackBoxRallarFormationController } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/formation/formation-controller.ts';
import { installSpaBrowserRallarEventBridge } from '@shared-test/rallar-bb-test/browser-rallar-runtime-bridge.ts';
import { createAlmScaleRecipes } from '@shared-test/rallar-bb-test/conformance/alm/scale/create-alm-scale-recipes.ts';
import { toControlEventEnvelope } from '@shared-test/rallar-bb-test/control-protocol.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import type {
    RallarRoomTransportStatus,
    RallarRtcRoomTransportStatus,
    RallarRtcStatusListener
} from '@shared-web/browser/rallar-rtc-facade.ts';
import type {
    RallarStateListener,
    RallarUnsubscribe
} from '@shared-web/browser/rallar-shared-contracts.ts';
import type {
    RallarRoomConnectOptions,
    RallarRoomFormation,
    RallarRoomFormationCommandOptions,
    RallarRoomFormationStatus,
    RallarRoomLayout,
    RallarRoomLayoutEvent,
    RallarRoomLayoutListener,
    RallarRoomReconfigureOptions
} from '@shared-web/browser/rooms/formation/rallar-room-formation-contracts.ts';
import { BrowserRtcRoomRuntime } from '@shared-web/browser/rtc/browser-rtc-room-runtime.ts';
import type { GroupFormationView } from '@shared/api/group-lifecycle/group-formation-view.ts';
import type { GroupLayoutIdentity } from '@shared/api/group-lifecycle/group-layout-identity.ts';
import type { GroupLifecycleState } from '@shared/api/group-lifecycle/group-lifecycle-policy.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { controlEventArtifactJsonl } from '../../../../apps/rallar-black-box-control-server/src/control-artifacts.ts';
import { toLiveRtcLifecycleHistory } from '../../../../tests/playwright/rallar-black-box/live-rtc-agent-diagnostics.ts';
import {
    requiredJsonArray,
    requiredJsonRecord,
    type LiveRtcJsonRecord
} from '../../../../tests/playwright/rallar-black-box/live-rtc-evidence-json.ts';
import { createAcceptedOverlayFixture, createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { createFormationView } from '../../shared-web/rooms/formation/room-formation-test-fixtures.ts';
import {
    facade,
    loadRuntime,
    resetFacade
} from './browser-rallar-runtime-test-harness.ts';

const PLANNED: GroupLayoutIdentity = {
    groupRevision: 4,
    presenceRevision: 5,
    version: 2,
    state: 'active'
};

it.each([
    { value: { command: 'plan' }, expected: { command: 'plan' } },
    { value: { command: 'connect' }, expected: { command: 'connect' } },
    {
        value: { command: 'connect', layout: PLANNED },
        expected: { command: 'connect', layout: PLANNED }
    },
    { value: { command: 'reconfigure' }, expected: { command: 'reconfigure' } },
    {
        value: { command: 'reconfigure', landing: 'hold' },
        expected: { command: 'reconfigure', landing: 'hold' }
    }
])('decodes $value.command', ({ value, expected }) => {
    expect(decodeBlackBoxRallarFormationCommandInput(value).right).toEqual(
        expected
    );
});

// The eight the shipped handle exposes; a ninth name is not a formation command.
it.each([
    'plan',
    'connect',
    'activate',
    'reconfigure',
    'pause',
    'resume',
    'reset',
    'start'
])('accepts the %s command', (command) => {
    expect(
        decodeBlackBoxRallarFormationCommandInput({ command }).left
    ).toBeUndefined();
});

it.each([
    { command: 'explode' },
    { command: 'plan', landing: 'hold' },
    { command: 'plan', layout: PLANNED },
    { command: 'reconfigure', layout: PLANNED },
    { command: 'connect', landing: 'hold' },
    { command: 'connect', layout: { groupRevision: 1 } },
    { command: 'reconfigure', landing: 'sideways' },
    { command: 'plan', unexpected: true },
    'plan',
    null
])('refuses %o', (value) => {
    const issues = decodeBlackBoxRallarFormationCommandInput(value).left;

    expect(issues?.length).toBeGreaterThan(0);
});

const roomRef: GroupRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};

/** Every option object the eight handle methods accept; the fake records what it was given. */
type FormationCommandOptions =
    | RallarRoomFormationCommandOptions
    | RallarRoomConnectOptions
    | RallarRoomReconfigureOptions
    | undefined;

namespace FormationHarness {
    export interface Input {
        readonly stage: GroupLifecycleState;
        readonly formationEpoch: number;
        readonly desiredPeerIds?: readonly string[];
        readonly readyPeerIds?: readonly string[];
        readonly state?: RallarRtcRoomTransportStatus['state'];
    }
}

class FormationHarness {
    readonly snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['session-a'] });
    readonly calls: (readonly [string, FormationCommandOptions])[] = [];
    readonly emitted: Omit<BlackBoxRallarEvent, 'atEpochMs'>[] = [];
    readonly viewReadTimeouts: (number | undefined)[] = [];
    readonly #changeListeners: RallarStateListener<RallarRoomFormationStatus>[] = [];
    readonly #layoutListeners: RallarRoomLayoutListener[] = [];
    readonly #statusListeners: RallarRtcStatusListener[] = [];
    readonly formation: RallarRoomFormation;
    readonly controller: BlackBoxRallarFormationController;
    #status: RallarRoomFormationStatus | undefined;
    #room: RallarRtcRoomTransportStatus;
    nowEpochMs = 1_000;
    formationView: GroupFormationView | Error = createFormationView(roomRef, { lifecycleState: 'active' });

    constructor(input: FormationHarness.Input) {
        this.#status = toFormationStatus(input, this.snapshot);
        this.#room = toRoomStatus(input);
        this.formation = this.#createFormation();
        this.controller = new BlackBoxRallarFormationController({
            formation: () => this.formation,
            rtc: {
                roomStatus: this.roomStatus,
                waitForRoom: this.waitForRoom,
                onStatus: (listener) => subscribe(this.#statusListeners, listener)
            },
            emit: this.emit,
            now: () => this.nowEpochMs
        });
    }

    readonly emit = vi.fn((event: Omit<BlackBoxRallarEvent, 'atEpochMs'>): void => {
        this.emitted.push(event);
    });

    readonly roomStatus = (): RallarRoomTransportStatus => ({
        roomRef,
        ws: {
            connectState: 'connected',
            readyState: 'open',
            isOpen: true,
            reconnecting: false,
            reconnectEnabled: true,
            reconnectAttempts: 0,
            maxReconnectAttempts: 5,
            reconnectExhausted: false
        },
        rtc: this.#room
    });

    readonly waitForRoom = vi.fn(async () => this.roomStatus());

    releaseRoom(): void {
        this.#status = undefined;
    }

    emitChange(next: Partial<RallarRoomFormationStatus>): void {
        if (!this.#status) {
            throw new Error('Expected a held room.');
        }
        this.#status = { ...this.#status, ...next };
        for (const listener of [...this.#changeListeners]) {
            listener(this.#status);
        }
    }

    emitLayout(event: RallarRoomLayoutEvent): void {
        for (const listener of [...this.#layoutListeners]) {
            listener(event);
        }
    }

    readRecordedRoomStatuses(): readonly Omit<BlackBoxRallarEvent, 'atEpochMs'>[] {
        return this.emitted.filter((event) => event.topic === 'rallar.browser.formation.room-status');
    }

    updateRoom(next: Partial<RallarRtcRoomTransportStatus>): void {
        this.#room = { ...this.#room, ...next };
    }

    updateRoomAndNotify(next: Partial<RallarRtcRoomTransportStatus>): void {
        this.updateRoom(next);
        for (const listener of [...this.#statusListeners]) {
            listener({
                laneId: this.#room.laneId,
                knownPeerIds: this.#room.knownPeerIds,
                activePeerIds: this.#room.activePeerIds,
                readyPeerIds: this.#room.readyPeerIds,
                peerIdsWithNoReconnectableLanes: [],
                peers: this.#room.peers
            });
        }
    }

    #record = (name: string) => (options?: FormationCommandOptions): Promise<GroupSnapshot> => {
        this.calls.push([name, options]);
        return Promise.resolve(this.snapshot);
    };

    #createFormation(): RallarRoomFormation {
        return {
            roomRef,
            status: () => this.#status,
            readView: (options) => {
                this.viewReadTimeouts.push(options?.timeoutMs);
                return this.formationView instanceof Error
                    ? Promise.reject(this.formationView)
                    : Promise.resolve(this.formationView);
            },
            plan: this.#record('plan'),
            connect: this.#record('connect'),
            activate: this.#record('activate'),
            reconfigure: this.#record('reconfigure'),
            pause: this.#record('pause'),
            resume: this.#record('resume'),
            reset: this.#record('reset'),
            start: this.#record('start'),
            waitForStage: () => Promise.reject(new Error('unused')),
            waitForCondition: () => Promise.reject(new Error('unused')),
            waitForLayout: () => Promise.reject(new Error('unused')),
            onChange: (listener) => subscribe(this.#changeListeners, listener),
            onLayout: (listener) => subscribe(this.#layoutListeners, listener)
        };
    }
}

function toFormationStatus(input: FormationHarness.Input, snapshot: GroupSnapshot): RallarRoomFormationStatus {
    return {
        roomRef,
        stage: input.stage,
        formationEpoch: input.formationEpoch,
        formationAttemptCount: 0,
        lastFormationOutcome: undefined,
        transportState: 'flowing',
        dialing: 'none',
        memberPolicy: { maxConcurrentEdgeSetups: 4, transports: 'rtc-and-ws' },
        accepted: undefined,
        planned: undefined,
        condition: undefined,
        coverageRate: undefined,
        snapshot
    };
}

function toRoomStatus(input: FormationHarness.Input): RallarRtcRoomTransportStatus {
    return {
        desired: true,
        mode: 'eager',
        state: input.state ?? 'idle',
        desiredPeerIds: input.desiredPeerIds ?? [],
        knownPeerIds: [],
        activePeerIds: [],
        readyPeerIds: input.readyPeerIds ?? [],
        failedPeerIds: [],
        peers: [],
        laneId: 'lane-1',
        lastChangedAtEpochMs: 1,
        reason: 'private-unknown-reason'
    };
}

function subscribe<T>(listeners: T[], listener: T): RallarUnsubscribe {
    listeners.push(listener);
    return () => {
        const index = listeners.indexOf(listener);
        if (index >= 0) {
            listeners.splice(index, 1);
        }
    };
}

it('issues the command and reports the receipt beside the summary', async () => {
    const harness = new FormationHarness({
        stage: 'planned',
        formationEpoch: 1
    });

    const diagnostics = await harness.controller.command({
        roomRef,
        timeoutMs: 5_000,
        input: { command: 'plan' }
    });

    expect(harness.calls).toEqual([['plan', {}]]);
    expect(diagnostics.formation).toMatchObject({
        stage: 'planned',
        formationEpoch: 1,
        dialing: 'none'
    });
    expect(diagnostics.receipt.causalRevision).toEqual(
        diagnostics.formation.causalRevision
    );
});

it('omits the absent fields from the summary instead of carrying undefined keys', async () => {
    const harness = new FormationHarness({
        stage: 'planned',
        formationEpoch: 1
    });

    const { formation: summary } = await harness.controller.command({
        roomRef,
        timeoutMs: 5_000,
        input: { command: 'plan' }
    });

    expect(Object.keys(summary)).not.toContain('accepted');
    expect(Object.keys(summary)).not.toContain('coverageRate');
    expect(
        JSON.parse(JSON.stringify(summary))
    ).toEqual(summary);
});

it('passes the named layout to connect and the landing to reconfigure', async () => {
    const harness = new FormationHarness({
        stage: 'planned',
        formationEpoch: 1
    });

    await harness.controller.command({
        roomRef,
        timeoutMs: 5_000,
        input: { command: 'connect', layout: PLANNED },
        reason: 'fence'
    });
    await harness.controller.command({
        roomRef,
        timeoutMs: 5_000,
        input: { command: 'reconfigure', landing: 'hold' }
    });

    expect(harness.calls).toEqual([
        ['connect', { reason: 'fence', layout: PLANNED }],
        ['reconfigure', { landing: 'hold' }]
    ]);
});

it('delegates observation-only readiness to the canonical room wait and emits the ready diagnostic', async () => {
    const harness = new FormationHarness({
        stage: 'active',
        formationEpoch: 3,
        desiredPeerIds: ['b', 'c'],
        readyPeerIds: ['b', 'c'],
        state: 'open'
    });
    const result = await harness.controller.readiness({
        roomRef,
        timeoutMs: 5_000
    });

    expect(result.formation.room.readyPeerIds).toEqual(['b', 'c']);
    expect(harness.waitForRoom).toHaveBeenCalledWith(roomRef, {
        connect: false,
        timeoutMs: 5_000
    });
    expect(harness.emitted.map((event) => event.topic)).toEqual(['rallar.browser.formation.ready']);
});

it('returns the room status captured by the canonical wait when the live view changes afterward', async () => {
    const harness = new FormationHarness({
        stage: 'active',
        formationEpoch: 3,
        desiredPeerIds: ['b'],
        readyPeerIds: ['b'],
        state: 'open'
    });
    const readyRoom = harness.controller.summary(roomRef)?.room;
    if (!readyRoom) {
        throw new Error('Expected the fixture to expose its ready room.');
    }
    harness.waitForRoom.mockImplementationOnce(async () => {
        harness.updateRoomAndNotify({
            state: 'idle',
            desiredPeerIds: [],
            readyPeerIds: []
        });
        return {
            roomRef,
            ws: harness.roomStatus().ws,
            rtc: {
                desired: true,
                mode: 'eager',
                ...readyRoom,
                knownPeerIds: [],
                peers: [],
                laneId: 'lane-1',
                lastChangedAtEpochMs: 1,
                reason: 'fixture'
            }
        };
    });

    await expect(
        harness.controller.readiness({ roomRef, timeoutMs: 5_000 })
    ).resolves.toMatchObject({
        formation: {
            room: {
                state: 'open',
                desiredPeerIds: ['b'],
                readyPeerIds: ['b']
            }
        }
    });
});

it('rejects an edgeless room returned by the canonical readiness owner', async () => {
    const harness = new FormationHarness({
        stage: 'active',
        formationEpoch: 3,
        state: 'open'
    });

    await expect(
        harness.controller.readiness({ roomRef, timeoutMs: 50 })
    ).rejects.toThrow('RALLAR_BLACK_BOX_FORMATION_NOT_READY');
    expect(harness.waitForRoom).toHaveBeenCalledWith(roomRef, {
        connect: false,
        timeoutMs: 50
    });
    expect(harness.emitted).not.toContainEqual(
        expect.objectContaining({ topic: 'rallar.browser.formation.ready' })
    );
});

it('retains the rejected captured room result when the later live view is open', async () => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 3, state: 'idle', desiredPeerIds: ['b'] });
    const captured = await harness.waitForRoom();
    harness.waitForRoom.mockImplementationOnce(async () => {
        harness.updateRoomAndNotify({ state: 'open', desiredPeerIds: ['b'], readyPeerIds: ['b'] });
        return captured;
    });
    await expect(harness.controller.readiness({ roomRef, timeoutMs: 50 })).rejects.toThrow('state open');
    expect(harness.emitted).toContainEqual(expect.objectContaining({
        topic: 'rallar.browser.formation.not-ready',
        data: expect.objectContaining({
            kind: 'formation-readiness-rejected',
            roomTransportState: 'idle',
            summaryAvailable: true,
            roomOpen: false,
            hasDesiredPeers: true,
            desiredPeerCount: 1,
            readyPeerCount: 0,
            waitTerminalCause: 'unknown'
        })
    }));
});

it('emits one timing line per observed replan and per observed promotion with the layout identities and the wait', () => {
    const harness = new FormationHarness({ stage: 'planned', formationEpoch: 1 });
    const first: GroupLayoutIdentity = { ...PLANNED, version: 7 };
    const second: GroupLayoutIdentity = { ...PLANNED, groupRevision: PLANNED.groupRevision + 1, version: 8 };
    const unsubscribe = harness.controller.installDiagnostics(roomRef);

    harness.nowEpochMs = 10_000;
    harness.emitLayout({
        kind: 'layoutPlanned',
        roomRef,
        layout: { role: 'planned', identity: first, overlay: createAcceptedOverlayFixture(harness.snapshot, 7, []) }
    });
    harness.nowEpochMs = 10_400;
    harness.emitLayout({
        kind: 'layoutPlanned',
        roomRef,
        layout: { role: 'planned', identity: second, overlay: createAcceptedOverlayFixture(harness.snapshot, 8, []) }
    });
    harness.nowEpochMs = 14_900;
    harness.emitLayout({
        kind: 'layoutAccepted',
        roomRef,
        layout: { role: 'accepted', identity: second, overlay: createAcceptedOverlayFixture(harness.snapshot, 8, []) }
    });
    unsubscribe();

    expect(harness.emitted.filter((event) => event.topic === 'rallar.browser.formation.layout-timing').map((event) => event.data)).toEqual([
        {
            type: 'rallar.timing',
            component: 'browser-formation',
            operation: 'replan',
            status: 'ok',
            durationMs: 0,
            atEpochMs: 10_000,
            details: { planned: first, superseded: null }
        },
        {
            type: 'rallar.timing',
            component: 'browser-formation',
            operation: 'replan',
            status: 'ok',
            durationMs: 400,
            atEpochMs: 10_400,
            details: { planned: second, superseded: first }
        },
        {
            type: 'rallar.timing',
            component: 'browser-formation',
            operation: 'promotion',
            status: 'ok',
            durationMs: 4_500,
            atEpochMs: 14_900,
            details: { accepted: second, expected: second, expectedMatched: true }
        }
    ]);
});

it('forwards changes, layout events and room status as diagnostics', () => {
    const harness = new FormationHarness({
        stage: 'planned',
        formationEpoch: 1
    });
    const unsubscribe = harness.controller.installDiagnostics(roomRef);

    harness.emitChange({ stage: 'connecting' });
    harness.emitLayout({
        kind: 'layoutAccepted',
        roomRef,
        layout: { role: 'accepted', identity: PLANNED, overlay: createAcceptedOverlayFixture(harness.snapshot, 2, []) }
    });
    harness.updateRoomAndNotify({ readyPeerIds: ['b'] });
    unsubscribe();
    harness.emitChange({ stage: 'active' });
    harness.updateRoomAndNotify({ readyPeerIds: [] });

    expect(harness.emitted.map((event) => event.topic)).toEqual([
        'rallar.browser.formation.changed',
        'rallar.browser.formation.layout',
        'rallar.browser.formation.layout-timing',
        'rallar.browser.formation.room-status'
    ]);
});

it('records the room status when a layout is accepted after its lanes opened, because no RTC change follows', () => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1 });
    onTestFinished(harness.controller.installDiagnostics(roomRef));
    const layout = { role: 'planned', identity: PLANNED, overlay: createAcceptedOverlayFixture(harness.snapshot, 2, []) } as const;

    harness.emitLayout({ kind: 'layoutPlanned', roomRef, layout });
    harness.updateRoomAndNotify({ state: 'idle', desiredPeerIds: [], readyPeerIds: [] });
    expect(harness.readRecordedRoomStatuses()).toEqual([
        expect.objectContaining({ data: expect.objectContaining({ room: expect.objectContaining({ state: 'idle' }) }) })
    ]);

    harness.updateRoom({ state: 'open', desiredPeerIds: ['b', 'c'], readyPeerIds: ['b', 'c'] });
    harness.emitLayout({ kind: 'layoutAccepted', roomRef, layout: { ...layout, role: 'accepted' } });

    expect(harness.readRecordedRoomStatuses().slice(1)).toEqual([
        expect.objectContaining({
            roomId: roomRef.groupId,
            applicationId: roomRef.applicationId,
            workspaceId: roomRef.workspaceId,
            data: expect.objectContaining({
                room: expect.objectContaining({ state: 'open', desiredPeerIds: ['b', 'c'], readyPeerIds: ['b', 'c'] })
            })
        })
    ]);
});

it('records no open room when the accepted layout gives this member no peers, so a wait for an open room keeps waiting', () => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1 });
    onTestFinished(harness.controller.installDiagnostics(roomRef));
    harness.updateRoom({ state: 'open', desiredPeerIds: [], readyPeerIds: [] });

    harness.emitLayout({
        kind: 'layoutAccepted',
        roomRef,
        layout: { role: 'accepted', identity: PLANNED, overlay: createAcceptedOverlayFixture(harness.snapshot, 2, []) }
    });

    expect(harness.readRecordedRoomStatuses()).toEqual([]);
});

it('carries the held snapshot\'s active session count in every forwarded change, so a recipe waits for its audience on the page', () => {
    const harness = new FormationHarness({
        stage: 'planned',
        formationEpoch: 1
    });
    const unsubscribe = harness.controller.installDiagnostics(roomRef);

    harness.emitChange({ snapshot: createGroupSnapshotFixture({ ...roomRef, sessionIds: ['session-a', 'session-b'] }) });
    harness.emitChange({
        snapshot: createGroupSnapshotFixture({ ...roomRef, sessionIds: ['session-a', 'session-b', 'session-c'] })
    });
    unsubscribe();

    expect(
        harness.emitted
            .filter((event) => event.topic === 'rallar.browser.formation.changed')
            .map((event) => event.data)
    ).toEqual([
        expect.objectContaining({ roomRef, activeSessionCount: 2 }),
        expect.objectContaining({ roomRef, activeSessionCount: 3 })
    ]);
});

it('settles the scale recipe\'s audience wait on the page\'s own change event once its snapshot holds the cohort', async () => {
    const harness = new FormationHarness({ stage: 'planned', formationEpoch: 1 });
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime();
    const target: BlackBoxRallarRuntimeInstallationTarget = {};
    vi.stubGlobal('window', target);
    onTestFinished(installSpaBrowserRallarEventBridge(runtime));
    harness.emit.mockImplementation((event) => target.__blackBoxRallarEmit?.({ ...event, atEpochMs: harness.nowEpochMs }));
    onTestFinished(harness.controller.installDiagnostics(roomRef));
    const cohort = Array.from({ length: 15 }, (_, index) => `session-${index + 1}`);
    const audienceWait = createAlmScaleRecipes({ participantCount: 15, group: roomRef, readyTimeoutMs: 5_000, almDiagnostics: false })
        .recipes[1].commands.find((command) => command.commandId === 'alm-scale-player-audience-ready')!;

    harness.emitChange({ snapshot: createGroupSnapshotFixture({ ...roomRef, sessionIds: cohort.slice(1) }) });
    const waiting = runtime.run(audienceWait);
    harness.emitChange({ snapshot: createGroupSnapshotFixture({ ...roomRef, sessionIds: cohort }) });

    expect(await waiting).toMatchObject({ status: 'ok', value: { matched: true } });
});

beforeEach(() => {
    resetFacade();
});

afterEach(() => {
    vi.unstubAllGlobals();
    resetFacade();
});

it('installs the formation diagnostics for a room-scoped connection and tears them down on close', async () => {
    const runtime = await loadRuntime();
    const active = new Set<string>();
    const held = facade.rallar.rooms.formation(roomRef);
    facade.behavior.roomFormation.mockReturnValue({
        ...held,
        onChange: () => {
            active.add('change');
            return () => {
                active.delete('change');
            };
        },
        onLayout: () => {
            active.add('layout');
            return () => {
                active.delete('layout');
            };
        }
    });
    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }
    });

    expect(active).toEqual(new Set(['change', 'layout']));
    await runtime.close();
    expect([...active]).toEqual([]);
});

it('removes the formation diagnostics when the connection fails after installing them', async () => {
    const runtime = await loadRuntime();
    const activeSubscriptions = new Set<string>();
    const track = (name: string): RallarUnsubscribe => {
        activeSubscriptions.add(name);
        return () => {
            activeSubscriptions.delete(name);
        };
    };
    const idleFormation = facade.rallar.rooms.formation(roomRef);
    facade.behavior.roomFormation.mockReturnValue({
        ...idleFormation,
        onChange: () => track('formation.change'),
        onLayout: () => track('formation.layout')
    });
    facade.behavior.rtcOnStatus.mockImplementation(() => track('rtc.status'));
    facade.behavior.roomJoin.mockImplementation(async () => {
        expect(activeSubscriptions).toEqual(new Set(['formation.change', 'formation.layout', 'rtc.status']));
        throw new Error('Room join failed.');
    });

    await expect(runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret',
            applicationId: 'app-1',
            workspaceId: 'workspace-1'
        }
    })).rejects.toThrow('Room join failed.');

    expect([...activeSubscriptions]).toEqual([]);
});

it('installs no formation diagnostics when the connection resolves no room ref', async () => {
    const runtime = await loadRuntime();
    const changeListeners: RallarStateListener<RallarRoomFormationStatus>[] = [];
    const layoutListeners: RallarRoomLayoutListener[] = [];
    const statusListeners: RallarRtcStatusListener[] = [];
    const held = facade.rallar.rooms.formation(roomRef);
    facade.behavior.roomFormation.mockReturnValue({
        ...held,
        onChange: (listener) => subscribe(changeListeners, listener),
        onLayout: (listener) => subscribe(layoutListeners, listener)
    });
    facade.behavior.rtcOnStatus.mockImplementation((listener) => subscribe(statusListeners, listener));
    await runtime.connect({
        connection: 'aliceRtc',
        actor: 'alice',
        roomId: 'room-1',
        rallar: {
            apiBaseUrl: 'https://api.example.test',
            username: 'alice',
            password: 'secret'
        }
    });

    expect({ changeListeners, layoutListeners, statusListeners }).toEqual({
        changeListeners: [],
        layoutListeners: [],
        statusListeners: []
    });
    await runtime.close();
    expect({ changeListeners, layoutListeners, statusListeners }).toEqual({
        changeListeners: [],
        layoutListeners: [],
        statusListeners: []
    });
});

it.each(
    [
        { state: 'idle', peers: ['b'], held: true, open: false, desired: true },
        { state: 'open', peers: [], held: true, open: true, desired: false },
        { state: 'open', peers: ['b'], held: false, open: true, desired: true }
    ] as const
)('retains rejection predicates for $state, held=$held, desired=$desired', async ({ state, peers, held, open, desired }) => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1, state, desiredPeerIds: peers });
    if (!held) {
        harness.releaseRoom();
    }
    await expect(harness.controller.readiness({ roomRef, timeoutMs: 50 })).rejects.toThrow('RALLAR_BLACK_BOX_FORMATION_NOT_READY');
    expect(harness.emitted).toMatchObject([{
        data: {
            roomTransportState: state,
            summaryAvailable: held,
            roomOpen: open,
            hasDesiredPeers: desired,
            desiredPeerCount: peers.length,
            readyPeerCount: 0,
            waitTerminalCause: 'unknown'
        }
    }]);
    expect(JSON.stringify(harness.emitted)).not.toContain('private-unknown-reason');
});

it('keeps the formation rejection when the supplemental sink throws and does not observe a rejected wait promise as a returned result', async () => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1 });
    harness.emit.mockImplementationOnce((event) => {
        harness.emitted.push(event);
        throw new Error('supplemental sink failed');
    });
    await expect(harness.controller.readiness({ roomRef, timeoutMs: 50 })).rejects.toThrow(
        'RALLAR_BLACK_BOX_FORMATION_NOT_READY: the room did not open within 50 ms (state idle).'
    );
    expect(harness.emitted.map((event) => event.topic)).toEqual(['rallar.browser.formation.not-ready']);
    harness.emitted.length = 0;
    const waitFailure = new Error('wait rejected without a returned result');
    harness.waitForRoom.mockRejectedValueOnce(waitFailure);
    await expect(harness.controller.readiness({ roomRef, timeoutMs: 50 })).rejects.toBe(waitFailure);
    expect(harness.emitted).toEqual([]);
});

it('carries the actual formation observation through diagnostics, browser receipt, recorder serialization and bounded projection', async () => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1, desiredPeerIds: ['b'] });
    const recorded = await recordCapturedRejection(harness);
    expect(recorded.history['agent-a']).toMatchObject({
        events: [{
            kind: 'formation-readiness-rejected',
            runtimeAtEpochMs: 119,
            controlAtEpochMs: 120,
            roomTransportState: 'idle',
            summaryAvailable: true,
            roomOpen: false,
            hasDesiredPeers: true,
            desiredPeerCount: 1,
            readyPeerCount: 0,
            waitTerminalCause: 'unknown'
        }]
    });
    expect(JSON.stringify(recorded.history)).not.toContain('private-unknown-reason');
});

function createCapturedRoomRuntime(harness: FormationHarness, accepted: boolean): BrowserRtcRoomRuntime {
    return new BrowserRtcRoomRuntime({
        isConnected: () => true,
        readWsStatus: () => harness.roomStatus().ws,
        readRtcStatus: () => ({
            laneId: 'captured-lane',
            knownPeerIds: ['b', 'c'],
            activePeerIds: ['b'],
            readyPeerIds: ['b'],
            peerIdsWithNoReconnectableLanes: [],
            peers: []
        }),
        subscribeRtcStatus: () => () => {},
        subscribeRoomTransportTarget: () => () => {},
        isInRoom: () => true,
        resolveRoomTransportTarget: () => ({ acceptedLayoutCoversCurrentPresence: accepted, peerIds: ['b', 'c'], sendPeerIds: ['b', 'c'] }),
        resolveRoomRef: () => roomRef,
        toRoomId: () => roomRef.groupId,
        resolveWaitTimeoutMs: (timeoutMs) => timeoutMs,
        waitForRoomLane: () => Promise.reject(new Error('Unexpected connecting wait.'))
    });
}

interface RecordedFormationRejection {
    readonly jsonl: string;
    readonly history: Readonly<LiveRtcJsonRecord>;
}

async function recordCapturedRejection(harness: FormationHarness): Promise<RecordedFormationRejection> {
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({ now: () => 120 });
    const target: BlackBoxRallarRuntimeInstallationTarget = {};
    vi.stubGlobal('window', target);
    const cleanup = installSpaBrowserRallarEventBridge(runtime);
    onTestFinished(cleanup);
    const diagnostics = new BlackBoxRallarRuntimeDiagnostics({
        now: () => 119,
        publish: (event) => target.__blackBoxRallarEmit?.(event),
        onPublishError: (error) => {
            throw error;
        },
        transportOf: () => 'realtime',
        laneIdOf: () => 'realtime',
        scopeDiagnostics: () => ({})
    });
    harness.emit.mockImplementation(diagnostics.emit);
    await expect(harness.controller.readiness({ roomRef, timeoutMs: 50 })).rejects.toThrow('RALLAR_BLACK_BOX_FORMATION_NOT_READY');
    const event = runtime.state().events.find((event) => event.topic === 'rallar.browser.formation.not-ready');
    if (!event) {
        throw new Error('Expected recorded formation rejection.');
    }
    const jsonl = controlEventArtifactJsonl(toControlEventEnvelope(event, 'run', 'agent-a'));
    const history = toLiveRtcLifecycleHistory({
        jsonl,
        bytesRead: Buffer.byteLength(jsonl),
        retainedBytes: Buffer.byteLength(jsonl),
        retainedPrefixDropped: false,
        transportTruncated: false,
        agentIds: ['agent-a'],
        cycle: null,
        failureInterval: { caseId: 'all-scenarios', startedAtEpochMs: 100, failedAtEpochMs: 150, precision: 'attempt-phase-unspecified' }
    });
    cleanup();
    expect(target.__blackBoxRallarEmit).toBeUndefined();
    return { jsonl, history };
}

it.each(
    [
        { annotation: 'timeout', reason: 'Room RTC wait ended with timeout.' },
        { annotation: 'aborted', reason: 'Room RTC wait ended with aborted.' },
        { annotation: 'authority', reason: 'Room RTC has not started connecting yet.' }
    ] as const
)('records the returned $annotation room facts before a later open view', async ({ annotation, reason }) => {
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1, desiredPeerIds: ['later'] });
    const rooms = createCapturedRoomRuntime(harness, annotation !== 'authority');
    const abort = new AbortController();
    abort.abort();
    const captured = annotation === 'authority'
        ? rooms.status(roomRef, { laneId: 'captured-lane' })
        : await rooms.wait(roomRef, { connect: false, laneId: 'captured-lane', timeoutMs: 0, signal: annotation === 'aborted' ? abort.signal : undefined });
    expect(captured.rtc).toMatchObject({ state: 'idle', reason, desiredPeerIds: ['b', 'c'], readyPeerIds: ['b'] });
    harness.waitForRoom.mockImplementationOnce(async () => {
        harness.updateRoomAndNotify({ state: 'open', desiredPeerIds: ['later'], readyPeerIds: ['later'], laneId: 'later-lane' });
        return captured;
    });
    const recorded = await recordCapturedRejection(harness);
    expect(recorded.history['agent-a']).toMatchObject({
        events: [{
            returnedRoomReason: reason,
            laneId: 'captured-lane',
            desiredPeerIds: ['b', 'c'],
            readyPeerIds: ['b'],
            desiredPeerCount: 2,
            readyPeerCount: 1,
            peerIdentitiesTruncated: false,
            waitTerminalCause: 'unknown'
        }]
    });
    expect(recorded.jsonl).toContain(reason);
    expect(recorded.jsonl).not.toContain('private-unknown-reason');
    expect(recorded.jsonl).not.toContain('later-lane');
});

it('bounds escaped and UTF8 captured facts in the actual recorder row while preserving original counts', async () => {
    const identities = Array.from({ length: 12 }, (_, index) => index % 2 === 0 ? '\u0000'.repeat(256) : '界'.repeat(256));
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1, desiredPeerIds: identities, readyPeerIds: identities });
    const recorded = await recordCapturedRejection(harness);
    const projected = requiredJsonRecord(recorded.history['agent-a'], 'history');
    const capture = requiredJsonRecord(requiredJsonArray(projected.events, 'events')[0], 'capture');
    const desired = requiredJsonArray(capture.desiredPeerIds, 'desired');
    expect(capture).toMatchObject({ peerIdentitiesTruncated: true, desiredPeerCount: 12, readyPeerCount: 12 });
    expect(desired).toEqual(['\u0000'.repeat(256), '界'.repeat(256), '\u0000'.repeat(256), '界'.repeat(256), '\u0000'.repeat(256), '界'.repeat(256)]);
    expect(capture.readyPeerIds).toEqual([]);
    const recorder = requiredJsonRecord(JSON.parse(recorded.jsonl), 'recorder');
    const runtime = requiredJsonRecord(recorder.value, 'runtime');
    const payload = requiredJsonRecord(runtime.payload, 'payload');
    const captured = requiredJsonRecord(payload.data, 'captured');
    expect(Buffer.byteLength(JSON.stringify({
        returnedRoomReason: captured.returnedRoomReason,
        laneId: captured.laneId,
        desiredPeerIds: captured.desiredPeerIds,
        readyPeerIds: captured.readyPeerIds,
        peerIdentitiesTruncated: captured.peerIdentitiesTruncated
    }))).toBeLessThanOrEqual(8_192);
    expect(Buffer.byteLength(recorded.jsonl)).toBeLessThanOrEqual(16_384);
    expect(recorded.history['agent-a']).toMatchObject({ observed: { oversizedRows: 0, retainedRows: 1 } });
});

it('keeps the short ready prefix after the long desired suffix reaches the encoded byte cap', async () => {
    const desired = Array(10).fill('\u0000'.repeat(256));
    const harness = new FormationHarness({ stage: 'active', formationEpoch: 1, desiredPeerIds: desired, readyPeerIds: ['b'] });
    const recorded = await recordCapturedRejection(harness);
    expect(recorded.history['agent-a']).toMatchObject({
        events: [{
            returnedRoomReason: null,
            laneId: 'lane-1',
            desiredPeerIds: ['\u0000'.repeat(256), '\u0000'.repeat(256), '\u0000'.repeat(256), '\u0000'.repeat(256), '\u0000'.repeat(256)],
            readyPeerIds: ['b'],
            desiredPeerCount: 10,
            readyPeerCount: 1,
            peerIdentitiesTruncated: true
        }]
    });
    expect(Buffer.byteLength(recorded.jsonl)).toBeLessThanOrEqual(16_384);
});

it('retains exactly the first ten short desired and ready identities in original order', async () => {
    const harness = new FormationHarness({
        stage: 'active',
        formationEpoch: 1,
        desiredPeerIds: ['c', 'b', 'b', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'],
        readyPeerIds: ['j', 'j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a', 'z']
    });
    const recorded = await recordCapturedRejection(harness);
    expect(recorded.history['agent-a']).toMatchObject({
        events: [{
            desiredPeerIds: ['c', 'b', 'b', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
            readyPeerIds: ['j', 'j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b'],
            desiredPeerCount: 12,
            readyPeerCount: 12,
            peerIdentitiesTruncated: true
        }]
    });
});

function toAcceptedLayout(harness: FormationHarness, identity: GroupLayoutIdentity): RallarRoomLayout {
    return { role: 'accepted' as const, identity, overlay: createAcceptedOverlayFixture(harness.snapshot, identity.version, []) };
}

function createOpenFormationHarness(): FormationHarness {
    return new FormationHarness({ stage: 'active', formationEpoch: 3, desiredPeerIds: ['b'], readyPeerIds: ['b'], state: 'open' });
}

// A follow-up re-plan comes from the group revision the acceptance wrote, so the quiet window counts from when this
// page first held that layout at that revision, on its own clock: neither planning time nor a server clock.
it('reports when the page first held the accepted layout at the readiness revision, on its own clock', async () => {
    const harness = createOpenFormationHarness();
    const unsubscribe = harness.controller.installDiagnostics(roomRef);

    harness.nowEpochMs = 10_000;
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });
    harness.nowEpochMs = 12_000;
    harness.emitChange({ coverageRate: 1 });
    harness.nowEpochMs = 20_000;
    const settled = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    harness.nowEpochMs = 21_000;
    const causalRevision = harness.snapshot.causalRevision;
    harness.emitChange({ snapshot: { ...harness.snapshot, causalRevision: { ...causalRevision, groupRevision: causalRevision.groupRevision + 1 } } });
    harness.nowEpochMs = 22_000;
    const advanced = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    unsubscribe();

    expect(settled.acceptedHeldSinceEpochMs).toBe(10_000);
    expect(settled).toHaveProperty('acceptedHeldForMs', 10_000);
    expect(advanced.acceptedHeldSinceEpochMs).toBe(21_000);
    expect(advanced).toHaveProperty('acceptedHeldForMs', 1_000);
});

it('counts the hold from the readiness itself when the page observed no earlier change', async () => {
    const harness = createOpenFormationHarness();
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });

    harness.nowEpochMs = 20_000;
    const first = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 23_000;
    const second = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(first.acceptedHeldSinceEpochMs).toBe(20_000);
    expect(second.acceptedHeldSinceEpochMs).toBe(20_000);
});

it('reports no hold while no layout is accepted', async () => {
    const harness = createOpenFormationHarness();

    const result = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(result).not.toHaveProperty('acceptedHeldSinceEpochMs');
});

it('reads the formation view only once the accepted layout has been quiet for the window', async () => {
    const harness = createOpenFormationHarness();
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });

    harness.nowEpochMs = 20_000;
    const first = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 23_499;
    const early = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 23_500;
    const settled = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect([first.heldReshape, early.heldReshape]).toEqual([
        { reading: 'not-read', because: 'layout-not-settled' },
        { reading: 'not-read', because: 'layout-not-settled' }
    ]);
    expect(settled.heldReshape).toEqual({ reading: 'none', readAtEpochMs: 23_500 });
    expect(harness.viewReadTimeouts).toEqual([5_000]);
    expect(harness.emitted.at(-1)).toMatchObject({
        topic: 'rallar.browser.formation.ready',
        data: { heldReshape: { reading: 'none', readAtEpochMs: 23_500 } }
    });
});

it('does not read the formation view while a planned layout is pending', async () => {
    const harness = createOpenFormationHarness();
    const accepted = toAcceptedLayout(harness, PLANNED);
    harness.emitChange({ accepted, planned: { ...accepted, role: 'planned', identity: { ...PLANNED, version: PLANNED.version + 1 } } });

    harness.nowEpochMs = 20_000;
    await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 30_000;
    const observation = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(observation.heldReshape).toEqual({ reading: 'not-read', because: 'layout-not-settled' });
    expect(harness.viewReadTimeouts).toEqual([]);
});

it('reports the held reshape the view states and reads again only when its gate opens', async () => {
    const harness = createOpenFormationHarness();
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });
    harness.formationView = createFormationView(roomRef, {
        lifecycleState: 'active',
        heldReshape: { wantedReasons: ['leader-rooting'], opensAtEpochMs: 80_000 }
    });
    const held = { reading: 'held', readAtEpochMs: 30_000, wantedReasons: ['leader-rooting'], opensAtEpochMs: 80_000 };

    harness.nowEpochMs = 20_000;
    await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 30_000;
    const read = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 30_500;
    const repeated = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.formationView = createFormationView(roomRef, { lifecycleState: 'active' });
    harness.nowEpochMs = 80_000;
    const released = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect([read.heldReshape, repeated.heldReshape]).toEqual([held, held]);
    expect(released.heldReshape).toEqual({ reading: 'none', readAtEpochMs: 80_000 });
    expect(harness.viewReadTimeouts).toEqual([5_000, 5_000]);
});

it('reports a failed view read as not read without failing the readiness', async () => {
    const harness = createOpenFormationHarness();
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });
    harness.formationView = new Error('Formation view read timed out');

    harness.nowEpochMs = 20_000;
    await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 30_000;
    const observation = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(observation.heldReshape)
        .toEqual({ reading: 'not-read', because: 'view-read-failed', message: 'Formation view read timed out' });
    expect(observation.formation.room.state).toBe('open');
});

it('reports a view that states no hold on a stale layout as layout-stale', async () => {
    const harness = createOpenFormationHarness();
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });
    harness.formationView = createFormationView(roomRef, { lifecycleState: 'active', layoutStale: true });

    harness.nowEpochMs = 20_000;
    await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    harness.nowEpochMs = 30_000;
    const observation = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(observation.heldReshape).toEqual({ reading: 'layout-stale', readAtEpochMs: 30_000 });
});

it('restarts the accepted hold after a group-first transition temporarily removes the layout body', async () => {
    const harness = createOpenFormationHarness();
    const unsubscribe = harness.controller.installDiagnostics(roomRef);
    harness.nowEpochMs = 10_000;
    harness.emitChange({ accepted: toAcceptedLayout(harness, PLANNED) });
    harness.nowEpochMs = 11_000;
    harness.emitChange({ accepted: undefined });
    harness.nowEpochMs = 12_000;
    harness.emitChange({ accepted: toAcceptedLayout(harness, { ...PLANNED, version: PLANNED.version + 1 }) });
    harness.nowEpochMs = 12_500;

    const recovered = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });
    unsubscribe();

    expect(recovered).toMatchObject({ acceptedHeldSinceEpochMs: 12_000, acceptedHeldForMs: 500 });
});

it.each([
    { planned: undefined, pending: false },
    { planned: PLANNED, pending: false },
    { planned: { ...PLANNED, version: PLANNED.version + 1 }, pending: true },
    { planned: { ...PLANNED, state: 'removed' as const }, pending: true }
])('distinguishes a pending layout from the already accepted identity: $pending', async ({ planned, pending }) => {
    const harness = createOpenFormationHarness();
    const accepted = toAcceptedLayout(harness, PLANNED);
    harness.emitChange({
        accepted,
        planned: planned === undefined ? undefined : { ...accepted, role: 'planned', identity: planned }
    });

    const observation = await harness.controller.readiness({ roomRef, timeoutMs: 5_000 });

    expect(observation).toHaveProperty('hasPendingLayout', pending);
});
