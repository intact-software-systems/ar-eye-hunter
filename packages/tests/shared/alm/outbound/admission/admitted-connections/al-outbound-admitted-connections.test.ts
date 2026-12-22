import {
    describe,
    expect,
    it
} from 'vitest';

import { decodeALOutboundAdmittedConnections } from '@shared/alm/outbound/admission/admitted-connections/al-outbound-admitted-connections.ts';

describe('admitted connections of an admitted audience', () => {
    const connection = { generationId: 'generation-1', generationVersion: 2 };

    it('decodes the connection of each admitted session the record names', () => {
        const stored = { peer: connection, other: { generationId: 'generation-9', generationVersion: 1 } };
        expect(decodeALOutboundAdmittedConnections(JSON.parse(JSON.stringify(stored)), ['peer', 'other', 'unnamed']))
            .toEqual(stored);
    });

    it('accepts the largest safe generation version', () => {
        const stored = { peer: { ...connection, generationVersion: Number.MAX_SAFE_INTEGER } };
        expect(decodeALOutboundAdmittedConnections(stored, ['peer'])).toEqual(stored);
    });

    it.each([
        { fault: 'a list in place of the record', value: [connection], refusal: 'Stored admission value must be a plain record' },
        { fault: 'a null in place of the record', value: null, refusal: 'Stored admission value must be a plain record' },
        { fault: 'an empty record', value: {}, refusal: 'Admitted connections name no session' },
        { fault: 'a session outside the admitted audience', value: { stranger: connection }, refusal: 'Persisted AL section has unknown fields' },
        {
            fault: 'a connection with an extra field',
            value: { peer: { ...connection, connectionId: 'c' } },
            refusal: 'Persisted AL section has unknown fields'
        },
        {
            fault: 'a connection without a generation version',
            value: { peer: { generationId: 'generation-1' } },
            refusal: 'Persisted AL section is missing mandatory fields'
        },
        {
            fault: 'a connection without a generation id',
            value: { peer: { generationVersion: 2 } },
            refusal: 'Persisted AL section is missing mandatory fields'
        },
        { fault: 'a connection that is not a record', value: { peer: 'generation-1' }, refusal: 'Stored admission value must be a plain record' },
        { fault: 'an empty generation id', value: { peer: { ...connection, generationId: '' } }, refusal: 'Stored admission identifier is invalid' },
        {
            fault: 'a generation version of zero',
            value: { peer: { ...connection, generationVersion: 0 } },
            refusal: 'Admitted connection generation version must be at least 1'
        },
        {
            fault: 'a fractional generation version',
            value: { peer: { ...connection, generationVersion: 1.5 } },
            refusal: 'Stored admission counter or timestamp is invalid'
        },
        {
            fault: 'a generation version beyond the safe integers',
            value: { peer: { ...connection, generationVersion: Number.MAX_SAFE_INTEGER + 1 } },
            refusal: 'Stored admission counter or timestamp is invalid'
        },
        {
            fault: 'a generation version that is not a number',
            value: { peer: { ...connection, generationVersion: '2' } },
            refusal: 'Stored admission counter or timestamp is invalid'
        }
    ])('refuses $fault', ({ value, refusal }) => {
        expect(() => decodeALOutboundAdmittedConnections(value, ['peer'])).toThrow(new TypeError(refusal));
    });

    it('refuses connections where no audience is frozen, and any connection of an empty audience', () => {
        expect(() => decodeALOutboundAdmittedConnections({ peer: connection }, undefined))
            .toThrow(new TypeError('Admitted connections require a frozen audience'));
        expect(() => decodeALOutboundAdmittedConnections({ peer: connection }, []))
            .toThrow(new TypeError('Persisted AL section has unknown fields'));
    });

    it('decodes sessions named __proto__ and constructor to own keys, and finds no entry for an unnamed session', () => {
        const audience = ['__proto__', 'constructor', 'toString'];
        const stored = JSON.parse(
            '{"__proto__":{"generationId":"generation-1","generationVersion":2},' +
                '"constructor":{"generationId":"generation-2","generationVersion":3}}'
        );

        const decoded = decodeALOutboundAdmittedConnections(stored, audience);

        expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
        expect(Object.keys(decoded)).toEqual(['__proto__', 'constructor']);
        expect(Object.getOwnPropertyDescriptor(decoded, '__proto__')?.value).toEqual(connection);
        expect(Object.getOwnPropertyDescriptor(decoded, 'constructor')?.value)
            .toEqual({ generationId: 'generation-2', generationVersion: 3 });
        expect(Object.hasOwn(decoded, 'toString')).toBe(false);
        expect(Object.hasOwn(decodeALOutboundAdmittedConnections({ toString: connection }, audience), '__proto__')).toBe(false);
        expect(Object.hasOwn(decodeALOutboundAdmittedConnections({ toString: connection }, audience), 'constructor')).toBe(false);
    });
});
