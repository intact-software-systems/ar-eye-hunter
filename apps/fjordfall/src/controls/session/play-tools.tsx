import { Volume2, VolumeX } from 'lucide-react';

import { effectRadius, type RainbowBridgeControl } from '../../abilities/world-effect.ts';
import { bridgeReach } from '../../play/effects/rainbow-bridge.ts';
import { explorerGestures } from '../../play/explorer-gesture.ts';
import { useResidentChoice } from '../../terrain/resident-choice.tsx';
import type * as PlaySession from '../play-session.tsx';
import { useExplorer, useSoundSettings } from '../settings/device-settings.tsx';
import type { PlayOptionsProps } from './playback-bar.tsx';

export function PlaySpeed({ rate, speed, close }: PlayOptionsProps) {
    return (
        <label>
            Play speed
            <select
                value={rate}
                onChange={(event) => {
                    const next = event.target.value;
                    speed(next === '0' ? 0 : next === '0.25' ? .25 : 1);
                    close();
                }}
            >
                <option value="1">1×</option>
                <option value="0.25">¼× Slow</option>
                <option value="0">Freeze</option>
            </select>
        </label>
    );
}

export function ExplorerGestures({ session, close }: PlayOptionsProps) {
    return (
        <div className="row" role="group" aria-label="Explorer gestures">
            {explorerGestures.map((name) => (
                <button
                    key={name}
                    onClick={() => {
                        session.gesture(name);
                        close();
                    }}
                >
                    {name}
                </button>
            ))}
        </div>
    );
}

function FormButton({ session, close, show }: PlayOptionsProps) {
    if (!session.currentForm()) {
        return <button aria-haspopup="dialog" onClick={() => show('form')}>Become a drawing</button>;
    }
    function restore() {
        session.become(undefined);
        close();
    }
    return <button onClick={restore}>Be myself</button>;
}

export function PlayTools(controls: PlayOptionsProps & { readonly onFoot: boolean; }) {
    const { props, onFoot } = controls;
    const residents = useResidentChoice();
    const { explorer } = useExplorer();
    const { world } = props.studio.snapshot();
    return (
        <div className="play-tools">
            {onFoot && explorer.greeting && (
                <button
                    onClick={() => {
                        const pair = explorer.greeting;
                        if (!pair) {
                            return;
                        }
                        controls.session.gesture(pair.move);
                        const companion = controls.session.companion;
                        if (companion && !companion.forgetFailed && companion.visitor) {
                            props.scene.greetCompanion(companion.visitor, pair.answer);
                        }
                        controls.close();
                    }}
                >
                    My greeting
                </button>
            )}
            {onFoot && <FormButton {...controls} />}
            {onFoot && !world.game && explorer.wear?.Wings && !controls.session.currentForm() && (
                <button
                    onClick={() => {
                        controls.watch('Fly');
                        controls.session.input.winged = true;
                        controls.close();
                    }}
                >
                    Fly with wings
                </button>
            )}
            {residents.eligible && (
                <button
                    disabled={residents.busy}
                    onClick={() => residents.setWorld(world.id, !residents.visible)}
                >
                    {residents.visible ? 'Hide residents' : 'Show residents'}
                </button>
            )}
        </div>
    );
}

export function Mute() {
    const { sound, busy, change } = useSoundSettings();
    return (
        <button
            aria-label="Mute"
            className="play-mute"
            aria-pressed={sound.muted}
            disabled={busy}
            onClick={() => change({ ...sound, muted: !sound.muted })}
        >
            {sound.muted ? <VolumeX /> : <Volume2 />}
            <span>{sound.muted ? 'Unmute' : 'Mute'}</span>
        </button>
    );
}

export function EffectButton({ session }: { readonly session: PlaySession.PlayControls['session']; }) {
    const control = session.hud.effect;
    if (!control) {
        return null;
    }
    if (control.kind === 'Rainbow bridge') {
        return <BridgeButton session={session} control={control} />;
    }
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    return (
        <button
            className="effect-button"
            aria-label={label}
            aria-description={control.name + ' · ' + effectRadius + ' m radius · ' + control.seconds + ' s'}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.name}</small>
            <small>{effectRadius} m radius · {control.seconds} s</small>
        </button>
    );
}

function BridgeButton(
    { session, control }: {
        readonly session: PlaySession.PlayControls['session'];
        readonly control: RainbowBridgeControl;
    }
) {
    const label = (control.active ? 'Stop ' : 'Start ') + control.kind;
    const extent = control.bridge ? Math.ceil(control.bridge.length) + ' m' : bridgeReach + ' m reach';
    const hint = control.issue || (control.active ? 'Safe to stop here.' : 'Face across the gap and tap Start.');
    return (
        <button
            className="effect-button crossing-button"
            aria-label={label}
            aria-description={[control.name, control.direction, extent, 'Until Stop', hint].join(' · ')}
            disabled={!!control.issue}
            onClick={() => session.changeEffect(control)}
        >
            <span>{label}</span>
            <small>{control.direction} · {extent}</small>
            <small>Until Stop</small>
            <b>{hint}</b>
        </button>
    );
}
