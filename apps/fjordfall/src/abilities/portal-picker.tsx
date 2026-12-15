import { useRef } from 'react';

import type { RuleFocus } from '../rules/rule-editor.tsx';
import { portalLabel } from '../world/studio-view.ts';

export function PortalPicker({ item, studio }: RuleFocus) {
    const hint = useRef<HTMLElement>(null);
    const { world, worlds, portals, mode } = studio.snapshot();
    if (studio.room || mode !== 'Build') {
        return null;
    }
    const options = worlds.filter((slot) => slot.id !== world.id);
    const link = portals.find((p) => p.object === item.id);
    const target = options.find((slot) => slot.id === link?.world);
    return (
        <>
            <label>
                World portal<select
                    aria-label="World portal"
                    style={{ maxWidth: '60%' }}
                    value={link?.world ?? ''}
                    onChange={(event) => {
                        const picker = event.currentTarget;
                        studio.linkPortal(item.id, picker.value);
                        requestAnimationFrame(() => hint.current?.scrollIntoView({ block: 'nearest' }));
                    }}
                >
                    <option value="">Off</option>
                    {link && !target && <option value={link.world}>Missing world</option>}
                    {options.map((slot) => <option key={slot.id} value={slot.id}>{portalLabel(slot, worlds)}</option>)}
                </select>
            </label>
            <small ref={hint}>
                {target
                    ? 'Face this creation in Play and choose Travel to ' + portalLabel(target, worlds) + '.'
                    : link
                    ? 'Choose another world or turn the portal off.'
                    : options.length
                    ? 'Link to another saved world on this device.'
                    : 'Save another world to link it here.'}
            </small>
        </>
    );
}
