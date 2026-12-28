import { AppInboxCommandTooLargeError } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { encodeAppInboxCommand } from '@shared-server/rallar-system/app-inbox/app-inbox-registration-codecs.ts';
import { describe, expect, it } from 'vitest';

/** 64 KiB, less the two quotes of the JSON text. */
const LARGEST_TEXT = 'x'.repeat(65_534);

describe('AppInbox command encoding', () => {
    it('keeps a command of exactly the payload limit and refuses one byte more', () => {
        expect(encodeAppInboxCommand(LARGEST_TEXT, 'Test command')).toBe(LARGEST_TEXT);
        expect(() => encodeAppInboxCommand(`${LARGEST_TEXT}x`, 'Test command')).toThrow(AppInboxCommandTooLargeError);
    });

    it('refuses a command at the part that passes the limit and reads nothing after it', () => {
        const readParts: string[] = [];
        const command = new Proxy({ first: LARGEST_TEXT, second: 'unread' }, {
            getOwnPropertyDescriptor: (target, key) => {
                readParts.push(String(key));
                return Reflect.getOwnPropertyDescriptor(target, key);
            }
        });

        expect(() => encodeAppInboxCommand(command, 'Test command')).toThrow(AppInboxCommandTooLargeError);
        expect(readParts).toEqual(['first']);
    });

    it.each([
        ['numbers', Array.from({ length: 32_767 }, () => 1)],
        ['objects', Array.from({ length: 8_191 }, () => ({ a: 1 }))],
        ['empty lists', Array.from({ length: 21_845 }, () => [])]
    ])('keeps a list of %s whose JSON text fits', (_name, command) => {
        expect(JSON.stringify(command).length).toBeLessThanOrEqual(65_536);
        expect(encodeAppInboxCommand(command, 'Test command')).toBe(command);
    });
});
