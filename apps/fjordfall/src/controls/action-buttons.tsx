import type { WorldObject } from '../world/fjord-world.ts';
import type { PlayerInput } from './player-input.ts';
import type { Display } from './use-play-session.ts';

export function ActionButtons(
    { input, hud, occupied }: { input: PlayerInput; hud: Display; occupied: WorldObject | undefined; }
) {
    const vehicle = occupied?.abilities;
    const flying = vehicle?.enabled.includes('Fly');
    const horn = vehicle?.horn !== false || occupied?.rules.some((rule) => rule.trigger === 'Honk input');
    const lights = vehicle?.lights !== false || occupied?.rules.some((rule) => rule.trigger === 'Lights input');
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
            {flying && <>{button('KeyR', 'Ascend')}{button('KeyQ', 'Descend')}</>}
            {hud.driving && !vehicle?.rideable && (
                <>
                    <strong>{hud.speed} km/h</strong>
                    {horn && button('KeyH', 'Honk')}
                    {lights && button('KeyF', 'Lights')}
                    <span className="pedals">
                        {button('KeyW', flying ? 'Forward' : 'Gas')}
                        {button('KeyS', 'Brake')}
                    </span>
                </>
            )}
            {hud.prompt && button('KeyE', hud.prompt)}
        </div>
    );
}
