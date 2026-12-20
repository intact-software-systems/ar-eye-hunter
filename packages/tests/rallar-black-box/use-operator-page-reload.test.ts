// @vitest-environment happy-dom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    isOperatorReloadSafePoint,
    type OperatorReloadSafePointInput
} from '../../../apps/rallar-black-box/src/app/is-operator-reload-safe-point.ts';
import { useOperatorPageReload } from '../../../apps/rallar-black-box/src/app/use-operator-page-reload.ts';
import { createSignallingPageReload, type SignallingPageReload } from '../shared-web/page-reload/page-reload-fixtures.ts';

const IDLE: OperatorReloadSafePointInput = {
    authBusy: false,
    runtimeBusy: false,
    runState: 'waiting',
    connected: false,
    controlState: 'idle'
};

interface OperatorPageProps {
    readonly enabled: boolean;
    readonly operator: OperatorReloadSafePointInput;
}

function OperatorPage({ enabled, operator }: OperatorPageProps) {
    useOperatorPageReload({ enabled, safe: isOperatorReloadSafePoint(operator) });
    return null;
}

describe('the black-box operator page reload', () => {
    let root: Root;
    let facadePageReload: SignallingPageReload;
    let reload: ReturnType<typeof vi.fn<() => void>>;

    const render = async (props: OperatorPageProps): Promise<void> => {
        await act(async () => root.render(createElement(OperatorPage, props)));
    };

    beforeEach(() => {
        facadePageReload = createSignallingPageReload();
        // The page's own facade, as `loadBrowserRallarFacade` finds it on the window before importing one.
        Object.assign(window, { __rallarDirectFacade: { pageReload: facadePageReload } });
        reload = vi.fn<() => void>();
        vi.spyOn(window.location, 'reload').mockImplementation(reload);
        root = createRoot(document.createElement('div'));
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        Reflect.deleteProperty(window, '__rallarDirectFacade');
        vi.restoreAllMocks();
    });

    it('reloads a signalled page once its operator state reaches a safe point', async () => {
        await render({ enabled: true, operator: { ...IDLE, controlState: 'connecting' } });
        facadePageReload.signal();
        await render({ enabled: true, operator: { ...IDLE, runState: 'passed', connected: true } });
        expect(reload).not.toHaveBeenCalled();

        await render({ enabled: true, operator: IDLE });
        await render({ enabled: true, operator: { ...IDLE, runState: 'reset' } });

        expect(reload).toHaveBeenCalledTimes(1);
    });

    it('loads no facade and never reloads on a page that runs no browser provider', async () => {
        await render({ enabled: false, operator: IDLE });
        facadePageReload.signal();
        await render({ enabled: false, operator: { ...IDLE, runState: 'reset' } });

        expect(reload).not.toHaveBeenCalled();
    });

    it('never reloads once the page unmounts', async () => {
        await render({ enabled: true, operator: { ...IDLE, authBusy: true } });
        await act(async () => root.unmount());
        facadePageReload.signal();
        root = createRoot(document.createElement('div'));

        expect(reload).not.toHaveBeenCalled();
    });
});
