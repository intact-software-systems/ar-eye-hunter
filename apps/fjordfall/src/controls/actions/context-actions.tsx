import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionLabelEditor, useActionLabel } from '../build/action-label-editor.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import type { SessionProps } from '../use-play-session.ts';
import './context-actions.css';

export interface QuickShape extends Pick<SessionProps, 'canvas' | 'scene'> {
    readonly open: () => void;
    readonly place: (kind: 'move' | 'copy') => void;
}

interface Props {
    readonly item: WorldObject;
    readonly input: PlayerInput;
    readonly prompt: string;
    readonly storageKey: string;
    readonly primary: (label: string) => ReactNode;
    readonly edit: () => void;
    readonly shape?: QuickShape;
}
function useActionsTrigger(
    { shape, trigger, input, item }: Pick<Props, 'shape' | 'input' | 'item'> & {
        trigger: React.RefObject<HTMLButtonElement | null>;
    }
) {
    const canvas = shape?.canvas;
    const scene = shape?.scene;
    useEffect(() => {
        if (!canvas || !scene) {
            return;
        }
        let start: PointerEvent | undefined;
        function begin(event: PointerEvent) {
            start = event.isPrimary && event.button === 0 && !document.pointerLockElement ? event : undefined;
        }
        function move(event: PointerEvent) {
            if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 6) {
                start = undefined;
            }
        }
        function end(event: PointerEvent) {
            const first = start;
            start = undefined;
            if (
                !first || event.timeStamp - first.timeStamp > 700 || first.pointerId !== event.pointerId ||
                Math.hypot(event.clientX - first.clientX, event.clientY - first.clientY) > 6 || input.previewing
            ) {
                return;
            }
            if (scene?.pick({ x: event.clientX, z: event.clientY })?.id === item.id) {
                trigger.current?.click();
            }
        }
        canvas.addEventListener('pointerdown', begin);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', end);
        return () => {
            canvas.removeEventListener('pointerdown', begin);
            canvas.removeEventListener('pointermove', move);
            canvas.removeEventListener('pointerup', end);
        };
    }, [canvas, scene, item.id, input]);
    useEffect(() => {
        function shortcut(event: KeyboardEvent) {
            if (
                event.code !== 'KeyX' || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
                document.querySelector('dialog[open]') ||
                event.target instanceof HTMLElement && event.target.matches('select,input,textarea')
            ) {
                return;
            }
            trigger.current?.click();
        }
        window.addEventListener('keydown', shortcut);
        return () => window.removeEventListener('keydown', shortcut);
    }, []);
}

function useActionDialog({ item, input, prompt, edit, shape, storageKey }: Props) {
    const { label, loading, setLabel, error } = useActionLabel(prompt ? storageKey : '');
    const [panel, show] = useState<'menu' | 'editor' | 'return'>('menu');
    const title = label ? label.icon + ' ' + label.name : prompt;
    const trigger = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    useActionsTrigger({ shape, trigger, input, item });
    function open() {
        input.clear();
        input.previewing = true;
        document.exitPointerLock?.();
        if (dialog.current) {
            dialog.current.returnValue = '';
            dialog.current.showModal();
        }
    }
    function finish(action: string) {
        input.clear();
        show('menu');
        input.previewing = false;
        trigger.current?.focus();
        if (action === 'primary') {
            input.press('KeyE');
            input.release('KeyE');
        }
        else if (action === 'guide') {
            input.navigation.target = { object: item.id, name: item.name, x: item.x, z: item.z };
        }
        else if (action === 'shape') {
            shape?.open();
        }
        else if (action === 'move' || action === 'copy') {
            shape?.place(action);
        }
        else if (action === 'edit') {
            edit();
        }
    }
    return { label, loading, setLabel, error, panel, show, title, trigger, dialog, open, finish };
}

interface WheelProps {
    readonly name: string;
    readonly prompt: string;
    readonly title: string;
    readonly shape: QuickShape | undefined;
    readonly close: (action: string) => void;
}
function CreationWheel({ name, prompt, title, shape, close }: WheelProps) {
    const [list, setList] = useState(false);
    return (
        <>
            <div className="row">
                <strong>{name}</strong>
                <button onClick={() => setList(!list)}>{list ? 'Show wheel' : 'Show list'}</button>
            </div>
            <div className={list ? 'action-list' : 'action-wheel'}>
                {prompt && (
                    <button className="primary" onClick={() => close('primary')}>
                        {title}
                    </button>
                )}
                <button className="guide-to-creation" onClick={() => close('guide')}>
                    Guide to creation
                </button>
                <button className="edit" onClick={() => close('edit')}>
                    Edit creation
                </button>
                {shape && (
                    <button
                        className="quick-shape"
                        onClick={() => close('shape')}
                    >
                        Shape
                    </button>
                )}
                <button className="close" onClick={() => close('')}>Close</button>
            </div>
            {shape && (
                <div className="row">
                    <button onClick={() => close('move')}>Move</button>
                    <button onClick={() => close('copy')}>Make another</button>
                </div>
            )}
        </>
    );
}

export function ContextActions(props: Props) {
    const { label, loading, setLabel, error, panel, show, title, trigger, dialog, open, finish } = useActionDialog(
        props
    );
    const { item, prompt, shape, primary, storageKey } = props;
    return (
        <>
            <button aria-label={'Actions for ' + item.name} aria-keyshortcuts="X" ref={trigger} onClick={open}>
                <kbd>X</kbd>Actions
            </button>
            <dialog
                className="context-actions"
                ref={dialog}
                aria-label={item.name + ' actions'}
                onClose={(event) => finish(event.currentTarget.returnValue)}
            >
                {panel === 'editor'
                    ? (
                        <ActionLabelEditor
                            original={prompt}
                            storageKey={storageKey}
                            label={label}
                            back={() => show('return')}
                            done={(value) => {
                                setLabel(value);
                                dialog.current?.close('');
                            }}
                        />
                    )
                    : (
                        <>
                            <CreationWheel
                                name={item.name}
                                prompt={prompt}
                                title={title}
                                shape={shape}
                                close={(action) => dialog.current?.close(action)}
                            />
                            {error
                                ? <span role="alert">{error}</span>
                                : prompt && (
                                    <button
                                        autoFocus={panel === 'return'}
                                        disabled={loading}
                                        onClick={() => show('editor')}
                                    >
                                        Customise action
                                    </button>
                                )}
                        </>
                    )}
            </dialog>
            {title && primary(title)}
        </>
    );
}
