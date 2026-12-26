import {
    useLayoutEffect,
    useRef,
    useState
} from 'react';

import type { PhotoFocus } from '../../scene/camera/render-focused-photo.ts';
import type { FjordScene } from '../../scene/fjord-scene.ts';
import type { Wearable } from '../explorer/wearable.ts';
import type { PlayerInput } from '../input/player-input.ts';
import { PhotoWeather } from '../photo-weather.tsx';
import { usePlayDialog } from '../session/use-play-dialog.ts';
import { useExplorer } from '../settings/device-settings.tsx';
import { PhotoAlbum } from './photo-album.tsx';
import {
    centered,
    photoCrop,
    shapes,
    type Framing
} from './photo-crop.ts';
import { createPhotoCanvas, usePhotoPreview } from './use-photo-preview.ts';

import './photo-mode.css';

interface PhotoModeProps {
    readonly label?: string;
    readonly scene: FjordScene;
    readonly canvas: HTMLCanvasElement;
    readonly from?: 'menu' | PlayerInput;
}

export interface PhotoCapture extends PhotoModeProps {
    readonly source: HTMLCanvasElement;
    readonly report: (message: string) => void;
    readonly badge: Wearable | undefined;
}

interface PhotoEditorProps extends PhotoCapture {
    readonly disabled: boolean;
}

interface FramingControlsProps {
    readonly frame: Framing;
    readonly source: HTMLCanvasElement;
    readonly adjust: (frame: Framing) => void;
}

const focalPlanes = ['Near', 'Medium', 'Far'] as const;

function capturePhoto({ canvas, scene }: PhotoModeProps) {
    const copy = createPhotoCanvas(canvas);
    const context = copy.getContext('2d');
    if (context && copy.width && copy.height) {
        scene.drawPhoto({ destination: context });
        return copy;
    }
}

export function PhotoMode(props: PhotoModeProps) {
    const trigger = useRef<HTMLButtonElement>(null);
    const [active, show] = useState(false);
    const dialog = usePlayDialog(props.from === 'menu' ? undefined : props.from, active);
    const [source, setOriginal] = useState<HTMLCanvasElement>();
    const [error, report] = useState('');
    const { explorer } = useExplorer();
    const badge = explorer.wear?.Badge;
    const [signed, sign] = useState(false);

    function open() {
        sign(false);
        const copy = capturePhoto(props);
        setOriginal(copy);
        report(copy ? '' : 'Cannot capture the scene. Resume play and try again.');
        show(true);
    }
    return (
        <>
            <button ref={trigger} onClick={open} aria-haspopup="dialog">
                {props.label ?? 'Photo mode'}
            </button>
            <dialog
                ref={dialog}
                aria-label="Photo mode"
                className="photo-mode"
                onCancel={(event) => event.stopPropagation()}
                onClose={() => {
                    show(false);
                    setOriginal(undefined);
                    trigger.current?.focus();
                }}
            >
                <div className="row photo-header">
                    <button onClick={() => dialog.current?.close()}>
                        {props.from === 'menu' ? 'Back to menu' : props.from ? 'Resume' : 'Back to freeze'}
                    </button>
                    {source && badge
                        ? (
                            <button className="badge-stamp" aria-pressed={signed} onClick={() => sign(!signed)}>
                                Add my badge
                            </button>
                        )
                        : <strong>Photo mode</strong>}
                </div>
                {error && <p role="alert">{error}</p>}
                {source && (
                    <PhotoEditor
                        {...props}
                        source={source}
                        report={report}
                        disabled={!!error}
                        badge={signed ? badge : undefined}
                    />
                )}
            </dialog>
        </>
    );
}

function PhotoEditor(props: PhotoEditorProps) {
    const preview = useRef<HTMLCanvasElement>(null);
    const [offset, setOffset] = useState(0);
    const [focus, setFocus] = useState<PhotoFocus>();
    const [frame, adjust] = useState(centered);
    const notice = useRef<HTMLParagraphElement>(null);
    const warning = usePhotoPreview({ ...props, preview, frame, focus, offset });

    useLayoutEffect(() => {
        if (warning) {
            notice.current?.scrollIntoView({ block: 'nearest' });
        }
    }, [warning]);
    return (
        <>
            <canvas aria-label="Photo preview" ref={preview} />
            <PhotoAlbum preview={preview} disabled={props.disabled} />
            <PhotoWeather
                terrain={props.scene.photoWeather}
                seconds={offset}
                onChange={(seconds) => {
                    setFocus(undefined);
                    setOffset(seconds);
                }}
            />
            <FramingControls frame={frame} source={props.source} adjust={adjust} />
            <div className="row">
                <button onClick={() => adjust(centered)}>Reset framing</button>
                <button
                    disabled={props.disabled}
                    className="primary"
                    onClick={() => savePhoto(preview.current, props.report)}
                >
                    Save PNG
                </button>
            </div>
            {warning && <p ref={notice} role="status">{warning}</p>}
            <label>
                Focus distance<select
                    value={focus ?? 'All'}
                    onChange={(event) => setFocus(focalPlanes.find((plane) => plane === event.target.value))}
                >
                    <option value="All">All sharp</option>
                    <option value="Near">Near · 3 m</option>
                    <option value="Medium">Middle · 12 m</option>
                    <option value="Far">Far · 60 m</option>
                </select>
            </label>
        </>
    );
}

function FramingControls({ frame, source, adjust }: FramingControlsProps) {
    const crop = photoCrop(source, frame);
    return (
        <>
            <div className="row photo-shape">
                <label>
                    Frame shape<select
                        value={frame.shape}
                        onChange={(event) => {
                            const shape = shapes.find((name) => name === event.target.value);
                            if (shape) {
                                adjust({ ...frame, shape, wide: false });
                            }
                        }}
                    >
                        {shapes.map((shape) => <option key={shape}>{shape}</option>)}
                    </select>
                </label>
                {frame.shape === 'Square'
                    ? (
                        <button aria-pressed={!!frame.wide} onClick={() => adjust({ ...frame, wide: !frame.wide })}>
                            Wider view
                        </button>
                    )
                    : <span>{crop.width} × {crop.height}</span>}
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
            {(['x', 'y'] as const).map((axis) => (
                <label key={axis}>
                    {axis === 'x' ? 'Horizontal position' : 'Vertical position'}
                    <input
                        type="range"
                        min="0"
                        max="1"
                        step=".01"
                        disabled={axis === 'x' ? crop.width === source.width : crop.height === source.height}
                        value={frame[axis]}
                        onChange={(event) => adjust({ ...frame, [axis]: event.target.valueAsNumber })}
                    />
                </label>
            ))}
        </>
    );
}

function savePhoto(canvas: HTMLCanvasElement | null, report: PhotoCapture['report']) {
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
