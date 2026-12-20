import {
    useEffect,
    useRef,
    useState,
    type ReactNode
} from 'react';

import { useStage } from '../../controls/tricks/trick-stage.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import type { LibraryVersion } from '../library-version.ts';
import './turntable.css';

export function LivingGallery({ heads }: { readonly heads: LibraryVersion[]; }) {
    const exhibits = heads.filter(({ kind }) => kind === 'Creation' || kind === 'Draft');
    const button = useRef<HTMLButtonElement>(null);
    const [open, show] = useState(false);
    const [selected, select] = useState('');
    const head = exhibits.find(({ id }) => id === selected) ?? exhibits[0];
    if (!head) {
        return null;
    }
    return (
        <>
            <button ref={button} aria-haspopup="dialog" onClick={() => show(true)}>Living gallery</button>
            {open && (
                <Exhibit
                    item={head.world.objects[0]}
                    close={() => {
                        show(false);
                        button.current?.focus();
                    }}
                >
                    <select
                        className={exhibits.length > 1 ? 'exhibit-choice' : undefined}
                        value={head.id}
                        aria-label="Choose exhibit"
                        onChange={(event) => select(event.target.value)}
                    >
                        {exhibits.map(({ id, world }, index) => (
                            <option key={id} value={id}>
                                {index + 1}
                                {exhibits.length > 1 && ' of ' + exhibits.length} · {world.name}
                            </option>
                        ))}
                    </select>
                </Exhibit>
            )}
        </>
    );
}

interface ExhibitProps {
    readonly item: WorldObject;
    readonly children: ReactNode;
    readonly close: () => void;
}

function useExhibit({ item, children, close }: ExhibitProps) {
    const dialog = useRef<HTMLDialogElement>(null);
    useEffect(() => dialog.current?.showModal(), []);
    const [playing, play] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [tick, advance] = useState(0);
    const [offset, turn] = useState(0);
    const angle = (offset + tick / 2) % 360;
    const { canvas, stage, failed } = useStage(item);
    useEffect(() => {
        if (playing && !failed) {
            const timer = window.setInterval(() => advance((value) => value + 2), 1000 / 30);
            return () => window.clearInterval(timer);
        }
    }, [playing, failed]);
    useEffect(() => {
        const view = stage.current;
        if (!view) {
            return;
        }
        // Sample only mesh clips. The exhibit has no simulation, switch targets or world writes.
        const animations = item.parts?.filter((part) => part.clip).map(({ id }) => ({ id, start: 0 })) ?? [];
        view.life.model.play({
            pose: {
                id: item.id,
                x: 0,
                y: 0,
                z: 0,
                yaw: 0,
                rx: 0,
                rz: 0,
                lit: false,
                animations,
                swimTicks: item.swim && tick
            },
            tick,
            reduced: false
        });
        view.atlas.animate(tick / 60, false);
        view.draw({ lift: .32, yaw: angle * Math.PI / 180, roll: 0 }, 'Day');
    }, [stage, item, angle, tick]);
    return { dialog, close, failed, canvas, children, play, playing, angle, turn, tick };
}

function Exhibit(props: ExhibitProps) {
    const model = useExhibit(props);
    const { dialog, close, failed, canvas, children, play, playing, angle, turn, tick } = model;
    return (
        <dialog
            ref={dialog}
            aria-label="Living gallery"
            className="turntable"
            onClose={(event) => {
                event.stopPropagation();
                close();
            }}
        >
            {failed
                ? <p>Preview unavailable</p>
                : (
                    <canvas
                        ref={canvas}
                        aria-label="Exhibit preview"
                        style={{ background: 'linear-gradient(#30435d, #347b78)' }}
                    />
                )}
            <div className="turntable-tools">
                <button onClick={() => dialog.current?.close()}>Back to library</button>
                <div className="row">{children}</div>
                {!failed && (
                    <div className="row">
                        <button onClick={() => play(!playing)}>{playing ? 'Pause exhibit' : 'Play exhibit'}</button>
                        <input
                            type="range"
                            aria-label="Viewing angle"
                            min={0}
                            max={359}
                            value={angle}
                            onChange={(event) => {
                                play(false);
                                turn(event.target.valueAsNumber - tick / 2);
                            }}
                        />
                    </div>
                )}
                <small>Preview only. Moving parts leave your world untouched.</small>
            </div>
        </dialog>
    );
}
