// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { NearbyAdmission } from '@shared-web/browser/rooms/nearby/nearby-admission.ts';
import { NearbyAdvertisement } from '@shared-web/browser/rooms/nearby/nearby-advertisement.ts';
import { NearbySearch } from '../../src/game-night/nearby/nearby-search.tsx';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'room' };

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

it('keeps withdrawal available and locks the public label while sharing starts', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubEnv('VITE_TABLE_NEARBY', 'true');
    const { NearbyHost } = await import('../../src/game-night/nearby/nearby-host.tsx');
    vi.spyOn(rallar, 'session').mockReturnValue({
        clientId: 'host',
        username: 'Host',
        sessionId: 'session',
        guestRoom: roomRef,
        accessToken: 'fixture',
        expiresAtEpochMs: 60000
    });
    vi.spyOn(NearbyAdvertisement, 'start').mockImplementation(({ onChange }) => async () => {
        const result = { status: 'stopped' } as const;
        onChange(result);
        return result;
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    try {
        await act(async () => root.render(<NearbyHost roomRef={roomRef} />));
        const label = container.querySelector('input')!;
        const toggle = container.querySelector('button')!;
        label.value = 'Friday';
        await act(async () => toggle.click());
        expect(toggle.textContent, container.textContent).toBe('Stop sharing');
        expect(label.disabled).toBe(true);
        await act(async () => toggle.click());
        expect(container.textContent).toContain('Nearby sharing stopped');
        expect(label.disabled).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});

it('keeps a resumed approval recoverable until Table opens the saved visit', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const visit = { roomRef, displayName: 'Ava', application: 'a'.repeat(64), requestId: 'request', kind: 'event' } as const;
    let saved: NearbyAdmission.Visit | null = visit;
    vi.spyOn(NearbyAdmission, 'resume').mockImplementation(async () => saved);
    vi.spyOn(NearbyAdmission.prototype, 'clear').mockImplementation(async () => {
        saved = null;
    });
    vi.spyOn(NearbyAdmission.prototype, 'watch').mockImplementation((notify) => {
        notify({
            status: 'admitted',
            access: { clientId: 'guest', sessionId: 'session', accessToken: 'fixture', issuedAtEpochMs: 0, expiresAtEpochMs: 60000 }
        }, undefined);
        return () => {};
    });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const joined: string[] = [];
    let offline = true;
    async function enter(target: NearbyAdmission.Visit, name: string) {
        if (offline) {
            throw new Error('offline');
        }
        joined.push(target.roomRef.groupId + ' ' + name);
    }
    try {
        await act(async () => root.render(<NearbySearch onAdmitted={enter} onClose={() => {}} />));
        expect(saved).toEqual(visit);
        const check = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Check request');
        offline = false;
        await act(async () => check!.click());
        expect(joined).toEqual(['room Ava']);
        expect(saved).toBeNull();
    }
    finally {
        await act(async () => root.unmount());
        container.remove();
    }
});
