import { createRuntimeStateFixture } from '../shared-test/rallar-bb-runtime/create-runtime-state-fixture.ts';
// @vitest-environment happy-dom

import {
    act,
    createElement,
    useEffect,
    type ComponentProps,
    type ComponentType
} from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { resolveRallarBlackBoxBootstrapConfig } from '@shared-test/rallar-bb-test/browser-control-agent-config.ts';

import type { AppTabId } from '../../../apps/rallar-black-box/src/app-tabs.ts';
import { deriveRallarBrowserStatus } from '../../../apps/rallar-black-box/src/legacy/shell/rallar-browser-status.ts';
import { TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY } from '../../../apps/rallar-black-box/src/recipe-console/control/control-credential-policy.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean; }).IS_REACT_ACT_ENVIRONMENT = true;

const lifecycle = {
    events: [] as string[]
};

function lifecycleModule(
    component: string
): () => Record<string, ComponentType> {
    return () => {
        const LifecycleLeaf = () => {
            useEffect(() => {
                lifecycle.events.push(`mount:${component}`);
                return () => {
                    lifecycle.events.push(`unmount:${component}`);
                };
            }, []);
            return createElement('div', { 'data-legacy-leaf': component }, component);
        };
        return { [component]: LifecycleLeaf };
    };
}

type AdvancedPanel = typeof import('../../../apps/rallar-black-box/src/legacy/runner/advanced/runner-advanced-panel.tsx')['RunnerAdvancedPanel'];
type DirectPanels = typeof import('../../../apps/rallar-black-box/src/legacy/shell/tabs/direct-connection-tab-panels.tsx')['DirectConnectionTabPanels'];

let RunnerAdvancedPanel: AdvancedPanel;
let DirectConnectionTabPanels: DirectPanels;
let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(async () => {
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/distributed-recipes/DistributedRecipesPanel.tsx',
        lifecycleModule('DistributedRecipesPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/run-manager/RunManagerPanel.tsx',
        lifecycleModule('RunManagerPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/shared-test/SharedTestPanel.tsx',
        lifecycleModule('SharedTestPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/workbench/local-workbench-section.tsx',
        lifecycleModule('LocalWorkbenchSection')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/manual/manual-rallar-section.tsx',
        lifecycleModule('ManualRallarSection')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/rooms-clients/RoomsClientsPanel.tsx',
        lifecycleModule('RoomsClientsPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/topology/TopologyGraphPanel.tsx',
        lifecycleModule('TopologyGraphPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/rtc/RtcDiagnosticsPanel.tsx',
        lifecycleModule('RtcDiagnosticsPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/quick-test/quick-rallar-test-panel.tsx',
        lifecycleModule('QuickRallarTestPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/auth/auth-command-center-panel.tsx',
        lifecycleModule('AuthCommandCenterPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/websocket/web-socket-command-center-panel.tsx',
        lifecycleModule('WebSocketCommandCenterPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/rtc-realtime/RtcRealtimePanel.tsx',
        lifecycleModule('RtcRealtimePanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/diagnostics/events/StatsPanel.tsx',
        lifecycleModule('StatsPanel')
    );
    vi.doMock(
        '../../../apps/rallar-black-box/src/legacy/runner/runs/FailurePanel.tsx',
        lifecycleModule('FailurePanel')
    );

    await Promise.all([
        import(
            '../../../apps/rallar-black-box/src/legacy/runner/distributed-recipes/DistributedRecipesPanel.tsx'
        ),
        import(
            '../../../apps/rallar-black-box/src/legacy/diagnostics/rooms-clients/RoomsClientsPanel.tsx'
        ),
        import(
            '../../../apps/rallar-black-box/src/legacy/diagnostics/topology/TopologyGraphPanel.tsx'
        )
    ]);

    ({ RunnerAdvancedPanel } = await import(
        '../../../apps/rallar-black-box/src/legacy/runner/advanced/runner-advanced-panel.tsx'
    ));
    ({ DirectConnectionTabPanels } = await import(
        '../../../apps/rallar-black-box/src/legacy/shell/tabs/direct-connection-tab-panels.tsx'
    ));
});

beforeEach(() => {
    lifecycle.events = [];
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
});

afterEach(async () => {
    if (root) {
        await act(async () => root?.unmount());
    }
    root = undefined;
    container.remove();
});

describe('legacy view mount policy', () => {
    it('unmounts an Advanced safe leaf when Advanced becomes inactive', async () => {
        const props = advancedProps();
        await act(async () =>
            root?.render(createElement(RunnerAdvancedPanel, {
                ...props,
                active: true,
                initialSurface: 'distributed'
            }))
        );
        await flushLazyMount();

        expect(
            container.querySelector('[data-legacy-leaf="DistributedRecipesPanel"]'),
            container.innerHTML
        )
            .not.toBeNull();
        expect(lifecycle.events).toContain('mount:DistributedRecipesPanel');
        expect(lifecycle.events).toContain('mount:LocalWorkbenchSection');
        expect(lifecycle.events).toContain('mount:ManualRallarSection');

        await act(async () =>
            root?.render(createElement(RunnerAdvancedPanel, {
                ...props,
                active: false,
                initialSurface: 'distributed'
            }))
        );

        expect(container.querySelector('[data-legacy-leaf="DistributedRecipesPanel"]'))
            .toBeNull();
        expect(lifecycle.events).toContain('unmount:DistributedRecipesPanel');
        expect(lifecycle.events).not.toContain('unmount:LocalWorkbenchSection');
        expect(lifecycle.events).not.toContain('unmount:ManualRallarSection');
    });

    it('unmounts safe direct leaves while retaining documented exceptions', async () => {
        const props = directProps('rooms-clients');
        await act(async () =>
            root?.render(
                createElement(DirectConnectionTabPanels, props)
            )
        );
        await flushLazyMount();

        expect(
            container.querySelector('[data-legacy-leaf="RoomsClientsPanel"]'),
            container.innerHTML
        )
            .not.toBeNull();
        for (
            const component of [
                'QuickRallarTestPanel',
                'AuthCommandCenterPanel',
                'WebSocketCommandCenterPanel',
                'RtcRealtimePanel'
            ]
        ) {
            expect(lifecycle.events, `${component} mounted`).toContain(
                `mount:${component}`
            );
        }

        await act(async () =>
            root?.render(
                createElement(DirectConnectionTabPanels, directProps('topology'))
            )
        );
        await flushLazyMount();

        expect(container.querySelector('[data-legacy-leaf="RoomsClientsPanel"]'))
            .toBeNull();
        expect(container.querySelector('[data-legacy-leaf="TopologyGraphPanel"]'))
            .not.toBeNull();
        expect(lifecycle.events).toContain('unmount:RoomsClientsPanel');
        for (
            const component of [
                'QuickRallarTestPanel',
                'AuthCommandCenterPanel',
                'WebSocketCommandCenterPanel',
                'RtcRealtimePanel'
            ]
        ) {
            expect(lifecycle.events, `${component} retained`).not.toContain(
                `unmount:${component}`
            );
        }
    });
});

async function flushLazyMount(): Promise<void> {
    await act(async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 0));
    });
}

function advancedProps(): Omit<ComponentProps<AdvancedPanel>, 'active'> {
    return {
        state: {
            ...createRuntimeStateFixture([]),
            status: 'idle',
            commandHistory: [],
            events: [],
            failures: [],
            resultCache: {}
        },
        bootstrap: resolveRallarBlackBoxBootstrapConfig('?provider=simulated', {}, ''),
        control: { state: 'idle', reconnectAttempt: 0, sentCount: 0, receivedCount: 0 },
        globalValues: { apiBaseUrl: '', applicationId: '', workspaceId: '', clientId: '', sessionId: '', roomId: '' },
        globalValuesEdited: false,
        busy: false,
        runState: 'waiting',
        queueRows: [],
        onSelectCommand: vi.fn(),
        onGlobalValueChange: vi.fn(),
        onSurfaceChange: vi.fn()
    };
}

function directProps(activeTab: AppTabId): ComponentProps<DirectPanels> {
    const advanced = advancedProps();
    return {
        runtime: {
            state: advanced.state,
            bootstrap: advanced.bootstrap,
            control: advanced.control,
            bootstrapping: false,
            busy: false,
            runState: 'waiting'
        },
        auth: {
            authBusy: false,
            setAuthSession: vi.fn(),
            logout: vi.fn(async () => {}),
            controlCredentialPolicy: TRUSTED_RECIPE_CONSOLE_CONTROL_CREDENTIAL_POLICY
        },
        navigation: {
            activeMode: 'rallar',
            activeTab,
            activeAdvancedSurface: undefined,
            selectNavigation: vi.fn(),
            selectTab: vi.fn(),
            selectMode: vi.fn()
        },
        globalContext: {
            globalValues: advanced.globalValues,
            globalValuesEdited: false,
            browserStatus: deriveRallarBrowserStatus(advanced.state, advanced.globalValues),
            updateGlobalValue: vi.fn(),
            resetGlobalValues: vi.fn()
        },
        runnerSelection: {
            queueRows: [],
            history: [],
            activeCommand: undefined,
            now: 1000,
            selectedCommandId: undefined,
            setSelectedCommandId: vi.fn(),
            runnerDistributedSelection: undefined,
            setRunnerDistributedSelection: vi.fn(),
            selectedResult: undefined,
            diagnosticCommandId: undefined
        }
    };
}
