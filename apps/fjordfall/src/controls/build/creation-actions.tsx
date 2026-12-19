import { useEffect, useRef } from 'react';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { Studio } from '../../world/studio.ts';

interface Props {
    studio: Studio;
    scene: FjordScene;
    item: WorldObject;
    dismiss(): void;
}

export function CreationActions({ studio, scene, item, dismiss }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const { mode, partTool, editing } = studio.snapshot();
    const leased = studio.room?.leases.list.some((entry) => entry.object === item.id && !entry.mine);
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
            {mode === 'Build' && !partTool && !editing && (
                <>
                    <button className="primary" disabled={leased} onClick={() => void studio.editCreation()}>
                        Edit creation
                    </button>
                    <div className="row">
                        <button disabled={leased} onClick={() => studio.beginPlacement('move')}>Move</button>
                        <button onClick={() => studio.beginPlacement('copy')}>Duplicate</button>
                    </div>
                </>
            )}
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
            <button onClick={dismiss}>Close</button>
        </dialog>
    );
}
