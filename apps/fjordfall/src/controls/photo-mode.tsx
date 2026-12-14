import { useLayoutEffect, useRef, useState } from 'react';
import type { FjordScene } from '../scene/fjord-scene.ts';
import { centered, photoCrop, shapes } from './photo-crop.ts';
import './photo-mode.css';

interface Props {
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly underwater: boolean;
}
function capture({ scene, canvas, underwater }: Props) {
    const copy = document.createElement('canvas');
    const w = copy.width = canvas.width, h = copy.height = canvas.height;
    const ctx = copy.getContext('2d');
    if (!ctx || !w || !h) {
        return;
    }
    // Copy immediately after rendering, before WebGL discards the drawing buffer.
    scene.drawPhoto();
    ctx.drawImage(canvas, 0, 0);
    if (underwater) {
        ctx.save();
        ctx.scale(w, h);
        const water = ctx.createRadialGradient(.5, .5, 0, .5, .5, Math.SQRT1_2);
        water.addColorStop(0, '#00aecc18');
        water.addColorStop(1, '#00375299');
        ctx.fillStyle = water;
        ctx.fillRect(0, 0, 1, 1);
        ctx.restore();
    }
    return copy;
}

export function PhotoMode(props: Props) {
    const trigger = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const preview = useRef<HTMLCanvasElement>(null);
    const [source, setSource] = useState<HTMLCanvasElement>();
    const [frame, adjust] = useState(centered);
    const [error, report] = useState('');
    const crop = source && photoCrop(source, frame);
    useLayoutEffect(() => {
        const canvas = preview.current;
        if (!canvas || !source) {
            return;
        }
        const { x, y, width, height } = photoCrop(source, frame);
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            report('Cannot preview this photo. Close photo mode and try again.');
            return;
        }
        ctx.drawImage(source, x, y, width, height, 0, 0, width, height);
    }, [frame, source]);
    function open() {
        report('');
        adjust(centered);
        const copy = capture(props);
        if (!copy) {
            report('Cannot capture the scene. Resume play and try again.');
        }
        setSource(copy);
        dialog.current?.showModal();
    }
    function save() {
        const canvas = preview.current;
        if (!canvas) {
            return;
        }
        function download(blob: Blob | null) {
            if (!blob) {
                if (canvas?.isConnected) {
                    report('Cannot save this photo. Close photo mode and try again.');
                }
                return;
            }
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = 'Fjordfall.png';
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        try {
            canvas.toBlob(download, 'image/png');
        }
        catch {
            report('Cannot save this photo. Close photo mode and try again.');
        }
    }
    return (
        <>
            <button ref={trigger} onClick={open}>Photo mode</button>
            <dialog
                ref={dialog}
                aria-label="Photo mode"
                className="photo-mode"
                onClose={() => {
                    setSource(undefined);
                    trigger.current?.focus();
                }}
            >
                <div className="row">
                    <button onClick={() => dialog.current?.close()}>Back to freeze</button>
                    <strong>Photo mode</strong>
                </div>
                {error && <p role="alert">{error}</p>}
                {source && crop && (
                    <>
                        <canvas aria-label="Photo preview" ref={preview} />
                        <div className="row">
                            <label>
                                Frame shape<select
                                    value={frame.shape}
                                    onChange={(event) => {
                                        const shape = shapes.find((name) => name === event.target.value);
                                        if (shape) {
                                            adjust({ ...frame, shape });
                                        }
                                    }}
                                >
                                    {shapes.map((shape) => <option key={shape}>{shape}</option>)}
                                </select>
                            </label>
                            <span>{crop.width} × {crop.height}</span>
                        </div>
                        <label>
                            Photo zoom<input
                                type="range"
                                min="1"
                                max="3"
                                step=".1"
                                value={frame.zoom}
                                onChange={(event) => adjust({ ...frame, zoom: event.target.valueAsNumber })}
                            />
                        </label>
                        <label>
                            Horizontal position<input
                                type="range"
                                min="0"
                                max="1"
                                step=".01"
                                disabled={crop.width === source.width}
                                value={frame.x}
                                onChange={(event) => adjust({ ...frame, x: event.target.valueAsNumber })}
                            />
                        </label>
                        <label>
                            Vertical position<input
                                type="range"
                                min="0"
                                max="1"
                                step=".01"
                                disabled={crop.height === source.height}
                                value={frame.y}
                                onChange={(event) => adjust({ ...frame, y: event.target.valueAsNumber })}
                            />
                        </label>
                        <div className="row">
                            <button onClick={() => adjust(centered)}>Reset framing</button>
                            <button disabled={!!error} className="primary" onClick={save}>Save PNG</button>
                        </div>
                    </>
                )}
            </dialog>
        </>
    );
}
