import { PowersButton } from '../../abilities/power-picker.tsx';
import { EnterWorld } from '../../controls/actions/enter-world.tsx';
import { PaperSwitch } from '../../controls/actions/studio-header.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
import {
    useContext,
    useLayoutEffect,
    useState,
    type ReactNode
} from 'react';

import {
    observeToolTray,
    ToolTrayHeader,
    useToolTray
} from '../../controls/tool-tray.tsx';
import { TrayVisible } from '../../controls/settings/advanced-tools.tsx';
import { EditCreation } from '../../multiplayer/edit-creation.tsx';
import type { WorldObject } from '../fjord-world.ts';
import { RepeatButton } from '../repeat/repeat-button.tsx';
import type { Studio } from '../studio.ts';
import { MachineTrace } from './machine-connections.tsx';
import './arrival.css';

export function BuildTray({ studio, audio, children }: { readonly audio: SoundBank; readonly studio: Studio; readonly children: ReactNode; }) {
    const { pending, editing, multi } = studio.snapshot();
    const arrival = studio.arrival;
    const [inspected, inspect] = useState<WorldObject>();
    const tray = useToolTray(!pending && !arrival);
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

    if (arrival && inspected !== arrival) {
        return (
            <Arrival
                audio={audio}
                studio={studio}
                item={arrival}
                edit={() => {
                    inspect(arrival);
                    tray.show(true);
                }}
            />
        );
    }
    const item = pending || multi ? undefined : studio.selection;
    return (
        <aside
            ref={observeToolTray}
            className={!tray.open ? 'inspector collapsed' : tray.expanded ? 'inspector expanded' : 'inspector'}
        >
            {item
                ? (
                    <div className="selection-actions" data-powers={!studio.room && !editing && !studio.snapshot().world.game}>
                        {tray.open && !editing && <RepeatButton studio={studio} item={item} />}
                        {!studio.room && !editing && !studio.snapshot().world.game && (
                            <button onClick={() => void studio.editPowers()}>Powers</button>
                        )}
                        {tray.open && <EditCreation studio={studio} id={item.id} />}
                        <ToolTrayHeader tray={tray} />
                    </div>
                )
                : <ToolTrayHeader tray={tray} closedLabel={pending ? 'More tools' : undefined} />}
            <TrayVisible.Provider value={tray.open}>{children}</TrayVisible.Provider>
        </aside>
    );
}

interface ArrivalProps {
    readonly audio: SoundBank;
    readonly studio: Studio;
    readonly item: WorldObject;
    readonly edit: () => void;
}

function Arrival({ studio, item, edit, audio }: ArrivalProps) {
    const { world, status, pending, editing } = studio.snapshot();
    return (
        <aside className="placement-arrival" aria-label="Placed creation">
            <small role={status === 'Saved' || status === 'Saving' ? 'status' : 'alert'}>
                {status === 'Saved'
                    ? item.name + ' lives here · Saved ✓'
                    : status === 'Saving'
                    ? 'Saving…'
                    : status === 'Conflict'
                    ? 'World changed · Check save'
                    : 'Couldn\'t save · Retry above'}
            </small>
            <EnterWorld studio={studio} audio={audio} entry="Arrival" />
            {!editing && !pending && (
                <PowersButton item={item} disabled={status !== 'Saved'} open={() => void studio.editPowers()} />
            )}
            <button disabled={status !== 'Saved'} onClick={() => void studio.editCreation()}>Edit creation</button>
            <button disabled={status !== 'Saved'} onClick={() => studio.beginPlacement('move')}>Move again</button>
            <PaperSwitch studio={studio} />
            {studio.canUndo && (
                <button
                    onClick={(event) => {
                        if (studio.snapshot().world === world && studio.canUndo) {
                            const editor = event.currentTarget.closest('.studio');
                            studio.history(false);
                            if (event.detail !== 0) {
                                return;
                            }
                            requestAnimationFrame(() => {
                                if (document.activeElement === document.body) {
                                    editor?.querySelector<HTMLButtonElement>('.inspector .sheet button')?.focus();
                                }
                            });
                        }
                    }}
                >
                    Undo placement
                </button>
            )}
            <button onClick={edit}>Edit tools</button>
        </aside>
    );
}
