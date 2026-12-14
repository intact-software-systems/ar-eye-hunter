import { actionLabelKey } from '../play/action-label.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { ContextActions } from './context-actions.tsx';
import type { PlayerInput } from './player-input.ts';
import type { Display } from './use-play-session.ts';

export function ActionButtons(
    { input, hud, occupied, flight, context }: {
        context?: { item: WorldObject; worldId: string; edit: () => void; };
        flight?: () => void;
        input: PlayerInput;
        hud: Display;
        occupied: WorldObject | undefined;
    }
) {
    const storageKey = context ? actionLabelKey(context.worldId, context.item) : '';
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
                <span className="control-label">{label}</span>
            </button>
        );
    }
    if (input.view === 'Fly') {
        return (
            <div className="hud bottom">
                <strong aria-label="Flight height">{hud.flightHeight}</strong>
                {button('KeyR', 'Ascend')}
                {button('KeyQ', 'Descend')}
                <button onClick={flight}>Return to avatar</button>
            </div>
        );
    }
    if (input.view) {
        return input.view.mode === 'Become'
            ? <div className="hud bottom">{button('KeyQ', 'Dive')}{button('KeyR', 'Rise')}</div>
            : null;
    }
    return (
        <div className="hud bottom">
            {button('KeyC', 'Camera')}
            {flight && <button onClick={flight}>Free flight</button>}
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
            {context
                ? (
                    <ContextActions
                        key={storageKey}
                        storageKey={storageKey}
                        item={context.item}
                        edit={context.edit}
                        input={input}
                        prompt={hud.prompt}
                        primary={(label) => button('KeyE', label)}
                    />
                )
                : hud.prompt && button('KeyE', hud.prompt)}
        </div>
    );
}
