import { effectRadius, type RainbowBridgeControl } from '../../abilities/world-effect.ts';
import { QuickMessages } from '../../multiplayer/quick-messages.tsx';
import { bridgeReach } from '../../play/rainbow-bridge.ts';
import { SessionBar } from '../actions/session-bar.tsx';
import { CompanionMenu } from '../encounters/companion-menu.tsx';
import { InviteResident } from '../encounters/invite-resident.tsx';
import { ExplorationMap } from '../map/exploration-map.tsx';
import type { PlayControls } from '../play-session.tsx';

interface PlaybackControls extends PlayControls {
    readonly rate: number;
    readonly speed: (value: 0 | .25 | 1) => void;
}

export function PlaybackBar({ props, session, canAdjust, replay, rate, speed }: PlaybackControls) {
    const { studio } = props;
    const { input, hud } = session;
    const { world, testing } = props.demo ?? studio.snapshot();
    return (
        <SessionBar
            backHome={props.backHome}
            studio={studio}
            hud={hud}
            restart={replay}
        >
            {rate !== 0 && <EffectButton session={session} />}
            {canAdjust && (
                <select
                    aria-label="Play speed"
                    value={rate}
                    onChange={(event) => {
                        const next = event.target.value;
                        speed(next === '0' ? 0 : next === '0.25' ? .25 : 1);
                    }}
                >
                    <option value="1">1×</option>
                    <option value="0.25">¼× Slow</option>
                    <option value="0">Freeze</option>
                </select>
            )}
            {canAdjust && !world.game && rate !== 0 && (
                <ExplorationMap input={input} world={world} navigation={input.navigation} />
            )}
            {canAdjust && session.resident && rate !== 0 && (
                <InviteResident
                    name={session.resident}
                    objects={world.objects}
                    input={input}
                    invite={session.invite}
                    invitedTo={hud.invitedTo}
                />
            )}
            {session.companion && (rate !== 0 || session.companion.forgetFailed) && (
                <CompanionMenu state={session.companion} />
            )}
            {studio.room && !testing && <QuickMessages room={studio.room} />}
        </SessionBar>
    );
}

function EffectButton({ session }: { readonly session: PlayControls['session']; }) {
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
    { session, control }: { readonly session: PlayControls['session']; readonly control: RainbowBridgeControl; }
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
