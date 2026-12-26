import { useEffect, useRef } from 'react';

import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';
import { CreationChoice } from '../actions/creation-choice.tsx';

interface Props {
    readonly studio: Studio;
    readonly scene: FjordScene;
    readonly item: WorldObject;
    dismiss(): void;
}

export function CreationActions({ studio, scene, item, dismiss }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { mode, partTool, editing } = studio.snapshot();
    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => modal.close();
    }, []);
    function orbit() {
        if (partTool) {
            studio.partTool({ ...partTool, shape: 'Orbit' });
        }
        studio.tool('Orbit');
    }
    return (
        <dialog
            ref={dialog}
            aria-label="Creation actions"
            onCancel={dismiss}
            onClick={(event) => {
                if (event.target instanceof HTMLButtonElement) {
                    dismiss();
                }
            }}
        >
            <strong>{item.name}</strong>
            <div className="row">
                <button onClick={() => scene.focus(item)}>Focus</button>
                <button onClick={orbit}>Orbit</button>
            </div>
            {mode === 'Build' && !partTool && !editing && <BuildActions studio={studio} item={item} />}
            {mode === 'Create' && !partTool && (
                <div className="row">
                    {(['Add', 'Paint', 'Remove'] as const).map((tool) => (
                        <button
                            key={tool}
                            onClick={() => studio.tool(tool)}
                        >
                            {tool}
                        </button>
                    ))}
                </div>
            )}
            <button>Close</button>
        </dialog>
    );
}

function BuildActions({ studio, item }: Pick<Props, 'studio' | 'item'>) {
    const { world, status } = studio.snapshot();
    const leased = studio.room?.leases.list.some((entry) => entry.object === item.id && !entry.mine);
    return (
        <>
            {!studio.room && !world.game && (
                <div className="row">
                    <button disabled={status !== 'Saved'} onClick={() => studio.playResident(item)}>
                        {studio.resolveResidentPlay(item).label}
                    </button>
                    <button onClick={() => void studio.editPowers()}>Powers</button>
                </div>
            )}
            <button className="primary" disabled={leased} onClick={() => void studio.editCreation()}>
                Edit creation
            </button>
            <div className="row">
                <button disabled={leased} onClick={() => studio.beginPlacement('move')}>Move</button>
                <button onClick={() => studio.beginPlacement('copy')}>Make a copy</button>
            </div>
        </>
    );
}

export function ChooseCreation({ studio, ids, dismiss }: {
    readonly studio: Studio;
    readonly ids: string[];
    readonly dismiss: () => void;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { world } = studio.snapshot();
    const items = ids.flatMap((id) => world.objects.filter((item) => item.id === id));
    useEffect(() => {
        const modal = dialog.current!;
        modal.showModal();
        return () => modal.close();
    }, []);
    return (
        <dialog ref={dialog} aria-label="Which creation?" onCancel={dismiss}>
            <CreationChoice items={items} close={dismiss} choose={(item) => {
                studio.select(item.id);
                dismiss();
            }} />
        </dialog>
    );
}
