import { useMemo, useState } from 'react';

import { computeVolume } from '../../drawing/extrusion.ts';
import { tideGate, type GateAction } from '../../games/tide-gate.ts';
import { createObject, type WorldObject } from '../../world/fjord-world.ts';
import { DrawingSource, useDrawingSource } from '../explorer/drawing-source.tsx';
import type { PlayControls } from '../play-session.tsx';
import { usePlayDialog } from './use-play-dialog.ts';
import './tide-control.css';

interface GateProps {
    readonly controls: PlayControls;
    readonly action: GateAction;
}

function changeGate({ controls, action }: GateProps, source?: WorldObject) {
    const { studio } = controls.props;
    const { world, busy } = studio.snapshot();
    const gate = tideGate(world);
    if (!gate || busy || studio.room || !controls.session.remember()) {
        return;
    }
    const next = source ? gate.connect(source) : gate.changeHeight(action === 'Keep open');
    if (!next) {
        return;
    }
    studio.mode('Build');
    const view = studio.snapshot();
    if (view.pending || view.editing || view.world !== world) {
        studio.message('Finish your edit before changing the tide gate.');
        return;
    }
    if (studio.commit(next)) {
        studio.message(source ? 'Resume play and interact with your tide switch.' : 'Gate changed. Undo returns it.');
    }
}

function GateDialog({ controls, action, close }: GateProps & { readonly close: () => void; }) {
    const dialog = usePlayDialog(controls.session.input);
    const { studio } = controls.props;
    const { world } = studio.snapshot();
    const paper = useMemo(() =>
        computeVolume(world.sketch).count
            ? { label: 'My drawing', item: createObject(world, 'paper', { x: 0, z: 0 }) }
            : undefined, [world]);
    const { item, source, notice } = useDrawingSource(studio, paper);
    return (
        <dialog ref={dialog} className="quick-tools tide-tools" aria-label="Tide gate" onCancel={close}>
            <div className="row">
                <strong>Tide gate</strong>
                <button onClick={close}>Back</button>
            </div>
            {action === 'Make a switch'
                ? (
                    <>
                        <span>Use a small copy of a drawing to lift the gate. Your original stays put.</span>
                        <DrawingSource {...source} />
                        {notice && <span role="alert">{notice}</span>}
                        <button
                            className="primary"
                            disabled={!item}
                            onClick={() => changeGate({ controls, action }, item)}
                        >
                            Connect drawing
                        </button>
                    </>
                )
                : (
                    <p>
                        Stand between the springboard and the gate. Face your drawing and choose Interact with Tide
                        switch.
                    </p>
                )}
        </dialog>
    );
}

export function TideControl({ controls }: { readonly controls: PlayControls; }) {
    const [open, show] = useState(false);
    const { hud, rope } = controls.session;
    const { tide: action, pulley } = hud;
    const dialog = action === 'Make a switch' || action === 'Tide gate help';
    const pull = pulley?.action;
    return (
        <>
            <div className="hud tide-control">
                {pulley?.status && <span>{pulley.status} · {pulley.metres} m</span>}
                {pull && <button onClick={() => rope(pull)}>{pull}</button>}
                {action && (
                    <button
                        aria-haspopup={dialog ? 'dialog' : undefined}
                        onClick={() => dialog ? show(true) : changeGate({ action, controls })}
                    >
                        {action}
                    </button>
                )}
                {pulley?.status && <button onClick={() => rope('Detach')}>Detach</button>}
            </div>
            {open && action && <GateDialog controls={controls} action={action} close={() => show(false)} />}
        </>
    );
}
