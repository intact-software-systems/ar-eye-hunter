import { useLayoutEffect, useRef, useState } from 'react';
import type { FjordScene } from '../scene/fjord-scene.ts';
import type { PhotoFocus } from '../scene/render-focused-photo.ts';
import { PhotoAlbum } from './album/photo-album.tsx';
import { centered, photoCrop, shapes } from './photo-crop.ts';
import { PhotoWeather } from './photo-weather.tsx';
import './photo-mode.css';

interface Props {
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
}
const focalPlanes = ['Near', 'Medium', 'Far'] as const;

export function PhotoMode(props: Props) {
    const trigger = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const preview = useRef<HTMLCanvasElement>(null);
    const [source, setOriginal] = useState<HTMLCanvasElement>();
    const processed = useRef<HTMLCanvasElement | null>(null);
    const buffer = useRef<HTMLCanvasElement | null>(null);
    const [offset, setOffset] = useState(0);
    const [focus, setFocus] = useState<PhotoFocus>();
    const [warning, warn] = useState('');
    const [frame, adjust] = useState(centered);
    const [error, report] = useState('');
    const crop = source && photoCrop(source, frame);
    useLayoutEffect(() => {
        processed.current = null;
        warn('');
        if (!source || (!offset && !focus)) {
            return;
        }
        const copy = buffer.current ??= document.createElement('canvas');
        if (copy.width !== source.width || copy.height !== source.height) {
            copy.width = source.width;
            copy.height = source.height;
        }
        const context = copy.getContext('2d');
        try {
            if (context) {
                props.scene.drawPhoto(context, offset, focus);
                processed.current = copy;
                return;
            }
        }
        catch {
            // Continue with the original still if rendering an effect fails.
        }
        warn('Effect unavailable. Showing the original photo.');
    }, [source, focus, offset, props.scene]);
    useLayoutEffect(() => {
        const canvas = preview.current;
        if (!canvas || !source) {
            return;
        }
        const { x, y, width, height } = photoCrop(source, frame);
        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) {
            report('Cannot preview this photo. Close photo mode and try again.');
            return;
        }
        ctx.drawImage(processed.current ?? source, x, y, width, height, 0, 0, width, height);
    }, [frame, source, focus, offset, props.scene]);
    function open() {
        report('');
        adjust(centered);
        setOffset(0);
        setFocus(undefined);
        const copy = document.createElement('canvas');
        copy.width = props.canvas.width;
        copy.height = props.canvas.height;
        const context = copy.getContext('2d');
        if (context && copy.width && copy.height) {
            props.scene.drawPhoto(context);
            setOriginal(copy);
        }
        else {
            report('Cannot capture the scene. Resume play and try again.');
        }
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
                    buffer.current = null;
                    setOriginal(undefined);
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
                        <PhotoWeather
                            terrain={props.scene.photoWeather}
                            seconds={offset}
                            onChange={(seconds) => {
                                setFocus(undefined);
                                setOffset(seconds);
                            }}
                        />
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
                        {warning && <p role="status">{warning}</p>}
                        <label>
                            Focus distance<select
                                value={focus ?? 'All'}
                                onChange={(event) =>
                                    setFocus(focalPlanes.find((plane) => plane === event.target.value))}
                            >
                                <option value="All">All sharp</option>
                                <option value="Near">Near · 3 m</option>
                                <option value="Medium">Middle · 12 m</option>
                                <option value="Far">Far · 60 m</option>
                            </select>
                        </label>
                        <PhotoAlbum preview={preview} disabled={!!error} />
                    </>
                )}
            </dialog>
        </>
    );
}
