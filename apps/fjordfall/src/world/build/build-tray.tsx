import {
    useContext,
    useLayoutEffect,
    type ReactNode
} from 'react';

import {
    observeToolTray,
    ToolTrayHeader,
    useToolTray
} from '../../controls/tool-tray.tsx';
import { TrayVisible } from '../../controls/settings/advanced-tools.tsx';
import { EditCreation } from '../../multiplayer/edit-creation.tsx';
import { RepeatButton } from '../repeat/repeat-button.tsx';
import type { Studio } from '../studio.ts';
import { MachineTrace } from './machine-connections.tsx';

export function BuildTray({ studio, children }: { readonly studio: Studio; readonly children: ReactNode; }) {
    const tray = useToolTray(!studio.snapshot().pending);
    const trace = useContext(MachineTrace);
    useLayoutEffect(() => {
        if (!trace?.reveal) {
            return;
        }
        if (!tray.open) {
            tray.show(true);
            return;
        }
        trace.activeRow.current?.focus({ preventScroll: true });
        trace.activeRow.current?.scrollIntoView({ block: 'nearest' });
        trace.requestReveal(false);
    }, [trace, tray]);

    const { pending, editing, multi } = studio.snapshot();
    const item = pending || multi ? undefined : studio.selection;
    return (
        <aside
            ref={observeToolTray}
            className={!tray.open ? 'inspector collapsed' : tray.expanded ? 'inspector expanded' : 'inspector'}
        >
            {item
                ? (
                    <div className="selection-actions">
                        {tray.open && !editing && <RepeatButton studio={studio} item={item} />}
                        {tray.open && <EditCreation studio={studio} id={item.id} />}
                        <ToolTrayHeader tray={tray} />
                    </div>
                )
                : <ToolTrayHeader tray={tray} closedLabel={pending ? 'More tools' : undefined} />}
            <TrayVisible.Provider value={tray.open}>{children}</TrayVisible.Provider>
        </aside>
    );
}
