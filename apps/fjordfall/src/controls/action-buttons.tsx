import type { AbilitySettings } from '../abilities/ability.ts';
import type { PlayerInput } from './player-input.ts';
import type { Display } from './use-play-session.ts';

export function ActionButtons(
    { input, hud, vehicle }: { input: PlayerInput; hud: Display; vehicle: AbilitySettings | undefined; }
) {
    function button(code: string, label: string) {
        return (
            <button
                key={code}
                aria-label={label}
                onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    input.press(code);
                }}
                onLostPointerCapture={() => input.release(code)}
                onClick={(event) => {
                    if (!event.detail) {
                        input.press(code);
                        input.release(code);
                    }
                }}
            >
                <kbd>{code.slice(-1)}</kbd>
                {label}
            </button>
        );
    }
    if (input.swimmer) {
        return input.swimmer.mode === 'Become'
            ? <div className="hud bottom">{button('KeyQ', 'Dive')}{button('KeyR', 'Rise')}</div>
            : null;
    }
    return (
        <div className="hud bottom">
            {button('KeyC', 'Camera')}
            {vehicle?.enabled.includes('Fly') && <>{button('KeyR', 'Ascend')}{button('KeyQ', 'Descend')}</>}
            {hud.driving && !vehicle?.rideable && (
                <>
                    <strong>{hud.speed} km/h</strong>
                    {button('KeyH', 'Honk')}
                    {button('KeyF', 'Lights')}
                    <span className="pedals">{button('KeyW', 'Gas')}{button('KeyS', 'Brake')}</span>
                </>
            )}
            {hud.prompt && button('KeyE', hud.prompt)}
        </div>
    );
}
