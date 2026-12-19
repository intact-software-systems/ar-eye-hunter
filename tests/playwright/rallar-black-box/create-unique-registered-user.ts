import type { FullStackUser } from './full-stack-helpers.ts';

const REGISTERED_USERNAME_MAX_LENGTH = 64;

/** The actor, label and one UUID make the username unique and keep it within the API's 64-character limit. */
export function createUniqueRegisteredUser(
    base: FullStackUser,
    label: string
): FullStackUser {
    const id = `${base.actor}-${label}-${crypto.randomUUID()}`.replace(
        /[^a-zA-Z0-9_.-]/g,
        '-'
    );
    if (id.length > REGISTERED_USERNAME_MAX_LENGTH) {
        throw new Error(
            `Registered test username ${id} exceeds the API's ${REGISTERED_USERNAME_MAX_LENGTH} characters.`
        );
    }
    return {
        username: id,
        password: base.password,
        clientId: id,
        actor: id
    };
}
