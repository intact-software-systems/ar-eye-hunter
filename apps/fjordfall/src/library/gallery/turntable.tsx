import {
    useEffect,
    useRef,
    useState
} from 'react';

import { PhotoAlbum } from '../../controls/album/photo-album.tsx';
import { useStage } from '../../controls/tricks/trick-stage.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import {
    backdrops,
    type PortraitChoice,
    type usePortrait
} from './portrait-choice.ts';
import './turntable.css';

interface TurntableProps {
    readonly item: WorldObject;
    readonly library: ReturnType<typeof usePortrait>;
}

export function Turntable(props: TurntableProps) {
    const [open, show] = useState(false);
    const button = useRef<HTMLButtonElement>(null);
    function close() {
        show(false);
        button.current?.focus();
    }
    return (
        <>
            <button ref={button} aria-haspopup="dialog" disabled={props.library.loading} onClick={() => show(true)}>
                Turntable
            </button>
            {open && <Display {...props} close={close} />}
        </>
    );
}

function Display({ item, library, close }: TurntableProps & { readonly close: () => void; }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [busy, wait] = useState(false);
    const [notice, report] = useState('');
    useEffect(() => {
        dialog.current?.showModal();
    }, []);
    const { canvas, failed, postcard, choice, select, spinning, spin } = useTurntable(item, library);
    useEffect(() => report(''), [choice, spinning]);
    async function keep() {
        wait(true);
        try {
            const frame = postcard.current?.();
            const saved = frame && await library.save(choice, frame);
            report(saved ? 'Portrait saved on this device.' : 'Cannot save portrait.');
        }
        catch {
            report('Cannot save portrait.');
        }
        finally {
            wait(false);
        }
    }
    return (
        <dialog
            ref={dialog}
            className="turntable"
            aria-label="Turntable"
            onCancel={(event) => busy && event.preventDefault()}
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
                        aria-label="Portrait preview"
                        style={{ background: backdrops[choice.background] }}
                    />
                )}
            <div className="turntable-tools">
                <button disabled={busy} onClick={() => dialog.current?.close()}>Back to library</button>
                {!failed && (
                    <>
                        <Controls {...{ choice, select, spinning, spin, busy }} />
                        <button className="primary" disabled={busy || spinning} onClick={() => void keep()}>
                            Keep portrait
                        </button>
                        {notice && <small role="status">{notice}</small>}
                        {!spinning && <PhotoAlbum postcard={postcard} />}
                        <small>Only on this device. Choose Make a gift in the library for an editable copy.</small>
                    </>
                )}
            </div>
        </dialog>
    );
}

function useTurntable(item: WorldObject, library: TurntableProps['library']) {
    const [choice, select] = useState<PortraitChoice>(() =>
        library.portrait ?? { angle: 0, background: 'Dawn', light: 'Day' }
    );
    const [spinning, spin] = useState(false);
    const { canvas, failed, postcard } = usePortraitStage(item, choice);
    useEffect(() => {
        if (!spinning) {
            return;
        }
        const timer = window.setInterval(
            () => select((current) => ({ ...current, angle: (current.angle + 2) % 360 })),
            50
        );
        return () => window.clearInterval(timer);
    }, [spinning]);
    return { canvas, failed, postcard, choice, select, spinning, spin };
}

function usePortraitStage(item: WorldObject, choice: PortraitChoice) {
    const { canvas, stage, failed } = useStage(item);
    const postcard = useRef<(() => HTMLCanvasElement | null) | null>(null);
    useEffect(() => {
        const preview = stage.current;
        if (!preview) {
            return;
        }

        const pose = { lift: .32, yaw: choice.angle * Math.PI / 180, roll: 0 };
        preview.draw(pose, choice.light);
        postcard.current = () => {
            const source = canvas.current;
            if (!source || source.getContext('webgl2')?.isContextLost()) {
                return null;
            }
            preview.draw(pose, choice.light);
            const frame = document.createElement('canvas');
            frame.width = source.width;
            frame.height = source.height;
            const context = frame.getContext('2d');
            if (!context) {
                return null;
            }
            context.fillStyle = backdrops[choice.background];
            context.fillRect(0, 0, frame.width, frame.height);
            context.drawImage(source, 0, 0);
            return frame;
        };
        return () => {
            postcard.current = null;
        };
    }, [canvas, choice, stage, item]);
    return { canvas, failed, postcard };
}

interface ControlsProps {
    readonly busy: boolean;
    readonly choice: PortraitChoice;
    readonly select: (choice: PortraitChoice) => void;
    readonly spinning: boolean;
    readonly spin: (value: boolean) => void;
}
function Controls({ busy, choice, select, spinning, spin }: ControlsProps) {
    return (
        <>
            <div className="row">
                <button disabled={busy} onClick={() => spin(!spinning)}>{spinning ? 'Pause spin' : 'Spin'}</button>
                <input
                    aria-label="Portrait angle"
                    type="range"
                    min={0}
                    max={359}
                    value={choice.angle}
                    onChange={(event) => {
                        spin(false);
                        select({ ...choice, angle: event.target.valueAsNumber });
                    }}
                />
            </div>
            <div className="row">
                <select
                    aria-label="Portrait background"
                    value={choice.background}
                    onChange={(event) =>
                        select({ ...choice, background: event.target.value as PortraitChoice['background'] })}
                >
                    {Object.keys(backdrops).map((name) => <option key={name}>{name}</option>)}
                </select>
                <select
                    aria-label="Portrait light"
                    value={choice.light}
                    onChange={(event) => select({ ...choice, light: event.target.value === 'Night' ? 'Night' : 'Day' })}
                >
                    <option>Day</option>
                    <option>Night</option>
                </select>
            </div>
        </>
    );
}
