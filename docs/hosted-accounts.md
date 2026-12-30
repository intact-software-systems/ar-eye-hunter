# Accounts on the hosted servers

Accounts on the hosted servers are made with an invitation code ([D1469](decisions/alm/d1469.md)). The bundled demo
logins do not work there ([D1468](decisions/alm/d1468.md)). A player who has an account signs in without the code.

The settings below go into `/etc/rallar/api-v1.secrets.env` on the API host. Every API process there reads the file,
and deploys and rollouts leave it as it is. Relic Hunters and AR Eye Hunter have game servers of their own, which read
`/etc/rallar/relic-hunter-server-v1.env` and `/etc/rallar/ar-eye-hunter-server-v1.env`; both files keep these two
settings as well.

A server reads its settings when it starts. After a change, restart from the folder with the controller scripts, on the
API host:

```sh
cd ~/rallar-controller && RALLAR_CONTROLLER_ROLE=api ./06-restart-controller.sh
```

The script first asks the build whether it accepts the settings, and stops nothing when it does not. A restart
disconnects every player once.

AR Eye Hunter's page signs in at the shared API, so an account made in Grumpy Town, Rallar Table or Fjordfall works
there too; the page itself makes none, because it has no field for the code. Relic Hunters keeps accounts of its own on
its game server. Its page has no field either, so only an administrator of that server makes one.

## Set the code

1. Make a code: `openssl rand -hex 12`. It must have 12 to 128 letters, digits, dots, dashes or underscores.
2. Add `AUTH_REGISTRATION_INVITATION_CODE=<code>` to the file. Keep the file at `chmod 600`.
3. Restart, and make an account with the code in one of the games. A server that has a code logs no
   `registration-closed` warning when it starts.
4. Put the same code in the GitHub secret `RALLAR_BLACK_BOX_INVITATION_CODE`. Hosted test runs make a user for each
   agent and need it.

Without a code, new accounts are closed: the games say so, and the server logs a `registration-closed` warning when it
starts.

A merge to `main` that changes the API rolls the servers out and can start hosted test runs by itself. So for the first
merge that brings the code, do steps 1, 2 and 4 before it. An older build ignores the line, and the rollout restarts the
servers with it.

## Invite people

Send the code, or a link that carries it: `https://<game>/#account-code=<code>`. The part after `#` never reaches a
server. The game takes it out of the address and fills it in when the player makes an account. Grumpy Town, Rallar Table
and Fjordfall accept such a link. The browser's history keeps the whole link with the code, so do not open one on a
shared computer.

## Name the administrator

1. Make an account with the code, in one of the games.
2. Read its `clientId`, which looks like `user-…`, from a login:

   ```sh
   read -rp 'API address: ' api; read -rp 'Name: ' name; read -rsp 'Password: ' password; echo
   NAME="$name" PASSWORD="$password" jq -nc '{username: env.NAME, password: env.PASSWORD}' |
     curl -fsS -H 'content-type: application/json' --data @- \
       "$api/api/auth/login/requests/$(openssl rand -hex 16)" | jq -r .clientId
   ```

3. Add `AUTH_ADMIN_CLIENT_IDS=<clientId>` to the file, with commas between several, and restart.
4. Check it. The server also accepts an id that no account has, and then there is no administrator. With the variables of
   step 2 still set, this prints `200` for an administrator and `403` for anyone else:

   ```sh
   session=$(NAME="$name" PASSWORD="$password" jq -nc '{username: env.NAME, password: env.PASSWORD}' |
     curl -fsS -H 'content-type: application/json' --data @- "$api/api/auth/login/requests/$(openssl rand -hex 16)")
   curl -sS -o /dev/null -w '%{http_code}\n' -H "x-client-id: $(jq -r .clientId <<<"$session")" \
     -H "authorization: Bearer $(jq -r .accessToken <<<"$session")" "$api/api/admin/operations/overview"
   ```

An administrator can make accounts without a code, also while new accounts are closed. The bundled demo names are
refused as administrators.

## Replace the code

Change the line, restart, and change the GitHub secret. The old code stops working at once. Accounts made with it stay
valid, and nobody has to sign in again.

## When the code spreads

Replace it, or remove the line to close new accounts. That stops new accounts only: accounts that strangers already made
keep working. Attempts are limited for each address and name (`RALLAR_REGISTRATION_IP_RATE_LIMIT` and
`RALLAR_REGISTRATION_USER_RATE_LIMIT`).
