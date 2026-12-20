import type { ShapeSettings } from '../../drawing/sculpt/shape-patch.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ModelPreview } from '../tricks/trick-stage.tsx';
import { useDrag } from './use-drag.ts';

function ShapeCube({ yaw, pitch }: { readonly yaw: number; readonly pitch: number; }) {
    // Match the stage's initial three-quarter view and the downward CSS Y axis.
    const heading = yaw + .24;
    const x = -Math.sin(heading) * Math.cos(pitch), y = Math.sin(pitch), z = Math.cos(heading) * Math.cos(pitch);
    const directions = [z, x, -z, -x, y, -y];
    const labels = ['Front', 'Right', 'Rear', 'Left', 'Top', 'Base'];
    const nearest = labels[directions.indexOf(Math.max(...directions))];
    return (
        <div
            className="shape-cube"
            role="img"
            aria-label={'Viewing from ' + nearest}
        >
            {labels.map((name, index) => (
                <span
                    key={name}
                    hidden={directions[index] <= 0}
                    style={{
                        transform: 'rotateX(' + (-pitch) + 'rad) rotateY(' + heading + 'rad) ' + (index < 4
                            ? 'rotateY(' + index * 90 + 'deg)'
                            : index === 4
                            ? 'rotateX(90deg)'
                            : 'rotateX(-90deg)') +
                            ' translateZ(20px)'
                    }}
                >
                    {name}
                </span>
            ))}
        </div>
    );
}

interface ViewProps {
    readonly gesture: ShapeSettings['gesture'];
    readonly mirror: boolean;
    readonly editor: ReturnType<typeof useDrag>;
    readonly preview: WorldObject | undefined;
    readonly level: number;
}
export function TouchView({ editor, preview, level, gesture, mirror }: ViewProps) {
    const { canvas, patch, cursor, directional, down, move, release, interrupt, keyboard, angle } = editor;

    return (
        <div className="touch-view">
            <canvas
                aria-label="Touch model"
                tabIndex={0}
                onKeyDown={keyboard}
                ref={canvas}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={release}
                onPointerCancel={interrupt}
                onLostPointerCapture={interrupt}
            />
            {!editor.view && cursor && directional && !patch && (
                <i style={{ left: cursor.x, top: cursor.y, transform: 'translate(-50%,-50%)' }} />
            )}
            {preview && (
                <ModelPreview
                    drawing={preview}
                    level={level}
                    paused
                    label="Edited model"
                    key={editor.view ? 'inspect' : 'edit'}
                    yaw={editor.view ? editor.orientation.yaw : angle.current}
                    pitch={editor.view ? editor.orientation.pitch : undefined}
                    light="Day"
                />
            )}
            {editor.view && <ShapeCube {...editor.orientation} />}
            {!editor.view && mirror && directional && (
                <span role="img" aria-label="Mirror axis" className="mirror-axis" />
            )}
            {!editor.view && patch && (
                <PatchMarker patch={patch} directional={directional} gesture={gesture} preview={preview} />
            )}
        </div>
    );
}

function PatchMarker(
    { patch, directional, gesture, preview }: Pick<ViewProps, 'gesture' | 'preview'> & {
        readonly patch: NonNullable<ViewProps['editor']['patch']>;
        readonly directional: boolean;
    }
) {
    const { amount } = patch;
    return (
        <>
            <output
                aria-hidden="true"
                style={{
                    left: 'calc(' + patch.left + '% + ' + (patch.left < 28 ? 54 : -54) + 'px)',
                    top: 'clamp(18px,' + patch.top + '%,100% - 18px)'
                }}
            >
                {directional
                    ? patch.sideways + ' / ' + amount
                    : gesture === 'Scarf'
                    ? 1 + Math.max(0, amount)
                    : amount > 0
                    ? '+' + amount
                    : amount}
            </output>
            {(gesture !== 'Recess' || !preview) && (
                <i
                    style={{
                        left: patch.left + '%',
                        top: patch.top + '%',
                        transform: 'translate(-50%,-50%) translateY(' + (-amount * 3) + 'px)'
                    }}
                />
            )}
        </>
    );
}
