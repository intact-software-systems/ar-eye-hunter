import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { WorldObject } from '../../world/fjord-world.ts';
import { ActionLabelEditor, useActionLabel } from '../build/action-label-editor.tsx';
import type { PlayerInput } from '../input/player-input.ts';
import './context-actions.css';

interface Props {
    readonly item: WorldObject;
    readonly input: PlayerInput;
    readonly prompt: string;
    readonly storageKey: string;
    readonly primary: (label: string) => ReactNode;
    readonly edit: () => void;
}
export function ContextActions({ item, input, prompt, edit, storageKey, primary }: Props) {
    const { label, loading, setLabel, error } = useActionLabel(prompt ? storageKey : '');
    const [panel, show] = useState<'menu' | 'editor' | 'return'>('menu');
    const title = label ? label.icon + ' ' + label.name : prompt;
    const trigger = useRef<HTMLButtonElement>(null);
    const dialog = useRef<HTMLDialogElement>(null);
    const [list, setList] = useState(false);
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
        else if (action === 'edit') {
            edit();
        }
    }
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
                            <div className="row">
                                <strong>{item.name}</strong>
                                <button onClick={() => setList(!list)}>{list ? 'Show wheel' : 'Show list'}</button>
                            </div>
                            <div className={list ? 'action-list' : 'action-wheel'}>
                                {prompt && (
                                    <button className="primary" onClick={() => dialog.current?.close('primary')}>
                                        {title}
                                    </button>
                                )}
                                <button className="guide-to-creation" onClick={() => dialog.current?.close('guide')}>
                                    Guide to creation
                                </button>
                                <button className="edit" onClick={() => dialog.current?.close('edit')}>
                                    Edit creation
                                </button>
                                <button className="close" onClick={() => dialog.current?.close('')}>Close</button>
                            </div>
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
