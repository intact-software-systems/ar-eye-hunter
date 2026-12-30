import { takeAccountInvitationCode } from '@shared-web/browser/auth/take-account-invitation-code.ts';

interface InvitationCodeFieldProps {
    /** The server asked for a code. Without it the field shows only the code of an invitation link. */
    readonly asked: boolean;
}

/** Render it only while the player makes an account. */
export function InvitationCodeField({ asked }: InvitationCodeFieldProps) {
    const linkedCode = takeAccountInvitationCode();
    if (!asked && !linkedCode) {
        return null;
    }
    return (
        <label>
            Invitation code<input
                name="invitationCode"
                required={asked}
                defaultValue={linkedCode}
                maxLength={128}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
            />
        </label>
    );
}
