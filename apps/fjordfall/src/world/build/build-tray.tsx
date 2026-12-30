import {
    useContext,
    useLayoutEffect,
    useState,
    type ReactNode
} from 'react';

import { PowersButton } from '../../abilities/power-picker.tsx';
import { EnterWorld } from '../../controls/actions/enter-world.tsx';
import { resolveSaveStatus } from '../../controls/actions/save-state.tsx';
import { PaperSwitch } from '../../controls/actions/studio-header.tsx';
import type { SoundBank } from '../../controls/sound-bank.ts';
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
    const { pending, editing, multi, world } = studio.snapshot();
    const powers = !studio.room && !editing && !world.game;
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
                    <div className="selection-actions" data-powers={powers}>
                        {tray.open && !editing && <RepeatButton studio={studio} item={item} />}
                        {powers && (
                            <PowersButton item={item} disabled={false} open={() => void studio.editPowers()} />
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
    const { status, pending, editing, arrivalFocus } = studio.snapshot();
    const saveStatus = resolveSaveStatus(studio);
    const play = studio.resolveResidentPlay(item);
    const suggestMotion = !editing && !pending && play.actor === 'Explorer' && play.separateView;
    return (
        <aside className="placement-arrival" aria-label="Placed creation">
            <small role={saveStatus === 'Saved' || saveStatus === 'Saving' ? 'status' : 'alert'}>
                {arrivalMessage(saveStatus, item.name)}
            </small>
            <EnterWorld studio={studio} audio={audio} entry="Play" secondary={suggestMotion} />
            {!editing && !pending && (
                <PowersButton suggestMotion={suggestMotion} item={item} disabled={status !== 'Saved'} open={() => void studio.editPowers()} />
            )}
            <button
                autoFocus={arrivalFocus === 'edit'}
                disabled={status !== 'Saved'}
                onClick={() => void studio.editCreation('arrival')}
            >
                Edit creation
            </button>
            <button
                autoFocus={arrivalFocus === 'move'}
                disabled={status !== 'Saved'}
                onClick={() => studio.beginPlacement('move', 'arrival')}
            >
                Move again
            </button>
            <PaperSwitch studio={studio} />
            {studio.canUndo && <UndoPlacement studio={studio} />}
            <button onClick={edit}>Build tools</button>
        </aside>
    );
}

function arrivalMessage(status: ReturnType<typeof resolveSaveStatus>, name: string) {
    switch (status) {
        case 'Saved':
            return name + ' lives here · Saved ✓';
        case 'Saving':
            return 'Saving…';
        case 'Check draft':
            return 'Check draft';
        case 'Conflict':
            return 'World changed · Check save';
        case 'Retry':
            return 'Couldn\'t save · Retry above';
    }
}

function UndoPlacement({ studio }: { readonly studio: Studio; }) {
    const { world } = studio.snapshot();
    return (
        <button
            onClick={(event) => {
                if (studio.snapshot().world !== world || !studio.canUndo) {
                    return;
                }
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
            }}
        >
            Undo placement
        </button>
    );
}
