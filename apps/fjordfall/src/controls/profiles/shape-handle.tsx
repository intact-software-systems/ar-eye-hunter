import { Hand } from 'lucide-react';
import { useState } from 'react';

import type { RuleFocus } from '../../rules/rule-editor.tsx';
import type { WorldObject } from '../../world/fjord-world.ts';
import { usePlayDialog } from '../session/use-play-dialog.ts';
import { PatchOptions } from './patch-options.tsx';
import { TipDetail } from './tip-detail.tsx';
import { TouchView } from './touch-view.tsx';
import type { ShapeDialogProps } from './use-shape-preview.ts';
import { useTouchShape } from './use-touch-shape.ts';

import './shape-handle.css';

export function ShapeHandle({ studio, item, compact }: RuleFocus & { readonly compact?: boolean; }) {
    const [base, show] = useState<WorldObject>();
    return (
        <>
            <button onClick={() => show(item)}>
                {compact
                    ? (
                        <>
                            <Hand aria-hidden="true" />Sculpt
                        </>
                    )
                    : 'Shape by touch'}
            </button>
            {base && <ShapeDialog item={base} studio={studio} close={() => show(undefined)} />}
        </>
    );
}
export function ShapeDialog(props: ShapeDialogProps) {
    const ref = usePlayDialog(props.play?.input);
    const shape = useTouchShape(props);
    const { close, item, editor, next, settings, setOptions } = shape;
    const [compact, collapse] = useState(false);
    return (
        <dialog
            className="shape-handle"
            data-compact={compact && !editor.view}
            ref={ref}
            aria-label="Shape by touch"
            onCancel={close}
        >
            <ShapeActions {...shape} />
            <TouchView
                gesture={settings.gesture}
                mirror={settings.mirror && settings.gesture !== 'Join' && settings.gesture !== 'Soft join'}
                editor={editor}
                preview={editor.view || next !== item ? next : undefined}
                level={props.studio.graphics.level}
            />
            {editor.view
                ? (
                    <div className="row">
                        <button onClick={() => editor.turn({ yaw: -.24, pitch: 0 })}>Front</button>
                        <button onClick={() => editor.turn({ yaw: -Math.PI / 2 - .24, pitch: 0 })}>Side</button>
                        <button onClick={() => editor.turn({ yaw: -.24, pitch: Math.PI / 2 })}>Top</button>
                        <button onClick={() => editor.turn({ yaw: Math.PI - .24, pitch: 0 })}>Rear</button>
                        <button onClick={() => editor.turn({ yaw: 0, pitch: .15 })}>Fit</button>
                    </div>
                )
                : !compact && <PatchOptions settings={settings} change={setOptions} />}
            <ShapeFooter shape={shape} compact={compact} collapse={collapse} />
        </dialog>
    );
}

function ShapeActions(
    { close, editor, amount, minimum, inward, recess, settings, next, item, apply }: ReturnType<typeof useTouchShape>
) {
    const { patch, select } = editor;
    return (
        <div className="row">
            <button onClick={close}>Cancel</button>
            {editor.view
                ? (
                    <button
                        onClick={() => {
                            editor.interrupt();
                            editor.inspect(false);
                        }}
                    >
                        Resume shaping
                    </button>
                )
                : (
                    <>
                        <button
                            disabled={!patch || amount <= minimum}
                            onClick={() => patch && select({ ...patch, amount: inward ? -1 : amount - 1 })}
                        >
                            {inward
                                ? 'Try inward'
                                : recess || settings.gesture === 'Square off'
                                ? 'Less'
                                : settings.gesture === 'Scarf'
                                ? 'Narrow'
                                : 'Push'}
                        </button>
                        <button
                            disabled={!patch || amount >= 4}
                            onClick={() =>
                                patch &&
                                select({
                                    ...patch,
                                    amount: Math.max(minimum, amount) + 1
                                })}
                        >
                            {settings.gesture === 'Square off'
                                ? 'More'
                                : recess
                                ? 'Deeper'
                                : settings.gesture === 'Scarf'
                                ? 'Widen'
                                : 'Pull'}
                        </button>
                    </>
                )}
            <button className="primary" disabled={next === item} onClick={() => apply(next)}>Keep edit</button>
        </div>
    );
}

interface ShapeFooterProps {
    readonly shape: ReturnType<typeof useTouchShape>;
    readonly compact: boolean;
    readonly collapse: (compact: boolean) => void;
}

function ShapeFooter({ shape, compact, collapse }: ShapeFooterProps) {
    const { editor, base, recess, right, settings, setOptions, message } = shape;
    const { patch } = editor;
    return (
        <footer>
            {!editor.view && (
                <>
                    <button
                        className="view-toggle"
                        onClick={() => {
                            editor.interrupt();
                            editor.turn({ yaw: editor.angle.current, pitch: .15 });
                            editor.inspect(true);
                        }}
                    >
                        View
                    </button>
                    <button
                        className="view-toggle"
                        aria-expanded={!compact}
                        onClick={() => {
                            editor.interrupt();
                            collapse(!compact);
                        }}
                    >
                        {compact ? 'Tools' : 'Hide'}
                    </button>
                    {!compact && (editor.directional && patch
                        ? <TipDetail base={base} patch={patch} />
                        : recess
                        ? <button onClick={right}>Right side</button>
                        : !editor.directional && settings.gesture !== 'Scarf' && (
                            <select
                                aria-label="Brush width"
                                value={settings.width ?? 0}
                                onChange={(e) =>
                                    setOptions({ ...settings, width: Number(e.target.value) || undefined })}
                            >
                                <option value={0}>Width</option>
                                {[3, 5, 7, 9].map((width) => <option key={width} value={width}>{width}</option>)}
                            </select>
                        ))}
                </>
            )}
            <span role="status">{editor.view ? 'Drag or use arrows to turn' : message}</span>
        </footer>
    );
}
