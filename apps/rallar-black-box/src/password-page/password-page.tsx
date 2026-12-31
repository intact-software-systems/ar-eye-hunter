import type { PasswordReplacedResponse } from '@shared/api/api-config.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { PasswordLink } from './password-link.ts';
import { PasswordSetting } from './password-setting.ts';
import { toChangeFailureMessage, toResetFailureMessage } from './to-password-failure-message.ts';

interface PasswordPageProps {
    readonly link: PasswordLink | null;
    readonly apiBaseUrl: string;
}

/** A player sets a new password, with the code of a link, a typed code or the current password. */
export function PasswordPage({ link, apiBaseUrl }: PasswordPageProps) {
    const [setting] = useState(() => new PasswordSetting({ apiBaseUrl, createId: () => crypto.randomUUID() }));
    const [replaced, setReplaced] = useState<PasswordReplacedResponse | null>(null);
    const [knowsPassword, setKnowsPassword] = useState(false);
    if (replaced !== null) {
        return <PasswordSet replaced={replaced} />;
    }
    return (
        <main>
            <h1>Set a new password</h1>
            {link === null && <WayChoice knowsPassword={knowsPassword} onChoose={setKnowsPassword} />}
            {knowsPassword
                ? <ChangeForm setting={setting} onReplaced={setReplaced} />
                : <ResetForm link={link} setting={setting} onReplaced={setReplaced} />}
        </main>
    );
}

function PasswordSet({ replaced }: { readonly replaced: PasswordReplacedResponse; }) {
    const heading = useRef<HTMLHeadingElement>(null);
    useEffect(() => heading.current?.focus(), []);
    return (
        <main>
            <h1 ref={heading} tabIndex={-1}>Your new password is set</h1>
            {replaced.blocked
                ? (
                    <p role="status">
                        But the account {replaced.username}{' '}
                        is blocked, so you cannot sign in. Ask the person who invited you.
                    </p>
                )
                : <p role="status">You can now sign in in your game with the new password.</p>}
        </main>
    );
}

interface WayChoiceProps {
    readonly knowsPassword: boolean;
    readonly onChoose: (knowsPassword: boolean) => void;
}

function WayChoice({ knowsPassword, onChoose }: WayChoiceProps) {
    return (
        <fieldset>
            <legend>What do you have?</legend>
            <p>Did you get a link? Open it again from the message.</p>
            <label className="choice">
                <input type="radio" name="way" checked={!knowsPassword} onChange={() => onChoose(false)} />A code
            </label>
            <label className="choice">
                <input type="radio" name="way" checked={knowsPassword} onChange={() => onChoose(true)} />My current
                password
            </label>
        </fieldset>
    );
}

interface PasswordFormProps {
    readonly setting: PasswordSetting;
    readonly onReplaced: (replaced: PasswordReplacedResponse) => void;
}

function ResetForm({ link, setting, onReplaced }: PasswordFormProps & { readonly link: PasswordLink | null; }) {
    return (
        <PasswordForm
            submit={async (fields) =>
                onReplaced(
                    await setting.reset({
                        username: link?.username ?? readField(fields, 'username').trim(),
                        code: link?.code ?? readField(fields, 'code').trim(),
                        newPassword: readField(fields, 'newPassword')
                    })
                )}
            toFailureMessage={(error) =>
                toResetFailureMessage(error, {
                    expiresAtEpochMs: link?.expiresAtEpochMs ?? null,
                    nowEpochMs: Date.now()
                })}
        >
            {link === null
                ? (
                    <>
                        <UsernameField />
                        <label>
                            Code<input
                                required
                                name="code"
                                autoCapitalize="characters"
                                autoComplete="off"
                                autoCorrect="off"
                                spellCheck={false}
                            />
                        </label>
                    </>
                )
                : (
                    <>
                        <p>
                            For the account <strong>{link.username}</strong>.
                        </p>
                        {/* A password manager saves the new password under this name. */}
                        <input hidden readOnly name="username" autoComplete="username" value={link.username} />
                    </>
                )}
        </PasswordForm>
    );
}

function ChangeForm({ setting, onReplaced }: PasswordFormProps) {
    return (
        <PasswordForm
            submit={async (fields) =>
                onReplaced(
                    await setting.change({
                        username: readField(fields, 'username').trim(),
                        currentPassword: readField(fields, 'currentPassword'),
                        newPassword: readField(fields, 'newPassword')
                    })
                )}
            toFailureMessage={toChangeFailureMessage}
        >
            <UsernameField />
            <PasswordField label="Current password" name="currentPassword" autoComplete="current-password" />
        </PasswordForm>
    );
}

interface PasswordFormFrameProps {
    readonly submit: (fields: FormData) => Promise<void>;
    readonly toFailureMessage: (error: Error) => string;
    /** The fields that prove whose password it is. */
    readonly children: ReactNode;
}

function PasswordForm({ submit, toFailureMessage, children }: PasswordFormFrameProps) {
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const send = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        setFailure(null);
        try {
            await submit(new FormData(event.currentTarget));
        }
        catch (error) {
            setFailure(toFailureMessage(toError(error)));
        }
        setBusy(false);
    };
    return (
        <form onSubmit={(event) => void send(event)}>
            {children}
            <PasswordField label="New password" name="newPassword" autoComplete="new-password" />
            {failure !== null && <p role="alert">{failure}</p>}
            <button className="primary" disabled={busy}>{busy ? 'Setting the password…' : 'Set password'}</button>
        </form>
    );
}

function UsernameField() {
    return (
        <label>
            Username<input
                required
                name="username"
                autoCapitalize="none"
                autoComplete="username"
                autoCorrect="off"
                spellCheck={false}
            />
        </label>
    );
}

interface PasswordFieldProps {
    readonly label: string;
    readonly name: string;
    readonly autoComplete: 'current-password' | 'new-password';
}

function PasswordField({ label, name, autoComplete }: PasswordFieldProps) {
    const [shown, setShown] = useState(false);
    return (
        <div className="password-field">
            <label>
                {label}
                <input
                    required
                    name={name}
                    type={shown ? 'text' : 'password'}
                    maxLength={1024}
                    autoCapitalize="none"
                    autoComplete={autoComplete}
                    autoCorrect="off"
                    spellCheck={false}
                />
            </label>
            <button
                type="button"
                aria-label={`${shown ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
                onClick={() => setShown(!shown)}
            >
                {shown ? 'Hide' : 'Show'}
            </button>
        </div>
    );
}

function readField(fields: FormData, name: string): string {
    return String(fields.get(name) ?? '');
}
