import { hashAuthSecret } from './hash-auth-secret.ts';

/** How long an administrator and a player have to pass the code on and use it. */
export const PASSWORD_RESET_CODE_TTL_MS = 60 * 60_000;

/** Crockford's 32 digits: no I, L, O or U. They divide the values of a byte evenly. */
const CODE_DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 16;

/** Writes 80 bits of a signature as four groups of four, for one person to read out to another. */
export function toPasswordResetCode(signature: Uint8Array): string {
    const digits = Array.from(signature.subarray(0, CODE_LENGTH), (byte) => CODE_DIGITS[byte % CODE_DIGITS.length]);
    return (digits.join('').match(/.{4}/gu) ?? []).join('-');
}

/** The digest of a code as a person typed it: in either case, with any spacing, and with O for 0 and I or L for 1. */
export async function hashPasswordResetCode(code: string): Promise<string> {
    return await hashAuthSecret(
        code.toUpperCase().replaceAll(/[\s-]/gu, '').replaceAll('O', '0').replaceAll(/[IL]/gu, '1')
    );
}
