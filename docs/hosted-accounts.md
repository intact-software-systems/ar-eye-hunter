# Accounts on the hosted servers

Accounts on the hosted servers are made with an invitation code ([D1469](decisions/alm/d1469.md)). The bundled demo
logins do not work there ([D1468](decisions/alm/d1468.md)). A player who has an account signs in without the code.

The code has one home: the GitHub secret `RALLAR_BLACK_BOX_INVITATION_CODE` of the environment `production`. Every
rollout of the API from GitHub writes it to `/etc/rallar/api-v1.env` on the API host, and hosted test runs use the same
secret. Relic Hunters and AR Eye Hunter have game servers of their own, which read
`/etc/rallar/relic-hunter-server-v1.env` and `/etc/rallar/ar-eye-hunter-server-v1.env`; both files keep a code or an
administrator that is set there by hand.

AR Eye Hunter's page signs in at the shared API, so an account made in Grumpy Town, Rallar Table or Fjordfall works
there too; the page itself makes none, because it has no field for the code. Relic Hunters keeps accounts of its own on
its game server. Its page has no field either, so only an administrator of that server makes one.

## Set the code

1. Make a code: `openssl rand -hex 12`. It must have 12 to 128 letters, digits, dots, dashes or underscores.
2. Save it as the GitHub secret `RALLAR_BLACK_BOX_INVITATION_CODE`, in the environment `production`.

The next rollout gives it to the API: a merge to `main` that changes the API, or the workflow **Deploy Hetzner
Controller** with the action `rollout`. The new build checks the code before anything stops, so a code of the wrong form
ends the rollout with the servers still running. A server that has a code logs no `registration-closed` warning when it
starts.

Without the secret a rollout leaves the server's code as it is. A server that never got one makes no new accounts: the
games say so, and the server logs a `registration-closed` warning when it starts.

Do not put `AUTH_REGISTRATION_INVITATION_CODE` in `/etc/rallar/api-v1.secrets.env`. That file overrides the other one,
so a rollout stops when the code there is a different one.

## Test against the hosted servers

No test needs an account made by hand.

- **Hosted test runs from GitHub** make a user for each agent, with the code from the secret, before a page opens. This
  covers the runs that a merge starts and those that a person or an AI agent starts, for example with
  `scripts/hosted-rallar/dispatch-distributed-recipe.sh`. The secret `RALLAR_BLACK_BOX_USERNAME` must have a value, but
  names an account only for a run that somebody starts with `register_before_login` off.
- **A script or an AI agent that calls the API itself** makes its own user. It needs the code once, in the environment
  variable `RALLAR_BLACK_BOX_INVITATION_CODE` of the place where it runs, and sends it as `invitationCode` when it
  registers:

  ```sh
  api='https://<API address>'
  : "${RALLAR_BLACK_BOX_INVITATION_CODE:?holds no code}"
  name="agent-$(openssl rand -hex 6)" password="$(openssl rand -hex 16)"
  NAME="$name" PASSWORD="$password" jq -nc '{username: env.NAME, password: env.PASSWORD,
    invitationCode: env.RALLAR_BLACK_BOX_INVITATION_CODE}' |
    curl -fsS -H 'content-type: application/json' --data @- \
      "$api/api/auth/register/requests/$(openssl rand -hex 16)"
  ```

- **Local servers** need no code and keep the bundled demo logins.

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

3. Add `AUTH_ADMIN_CLIENT_IDS=<clientId>` to `/etc/rallar/api-v1.secrets.env` on the API host, with commas between
   several. Keep the file at `chmod 600`; rollouts leave it as it is. Then restart, from the folder with the controller
   scripts. The script first asks the build whether it accepts the settings, and stops nothing when it does not. A
   restart disconnects every player once.

   ```sh
   cd ~/rallar-controller && RALLAR_CONTROLLER_ROLE=api ./06-restart-controller.sh
   ```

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

## Block an account or close a room

An administrator can do both from a phone, in the browser console:

1. Open the console with the browser provider and sign in with the administrator's account.
2. Open **Advanced**.
3. To block an account, open **Block or unblock an account**, type its username, confirm and choose **Block account**.
   The account is signed out everywhere and cannot sign in until **Unblock account**.
4. To close a room, open **Room operations and recovery**, enter its application and workspace, choose **Find rooms**
   and the room, confirm and choose **Close room**. Everyone leaves it, and it cannot be opened again.

An administrator's own account cannot be blocked. A guest has no account to block; close the room instead.

## Replace the code

Change the GitHub secret and start **Deploy Hetzner Controller** with the action `rollout`. The old code stops working
with that rollout. Until then hosted test runs are refused when they make new users, because they already send the new
code. Accounts made with the old code stay valid, and nobody has to sign in again.

## When the code spreads

Replace it, which is enough in most cases. To close new accounts altogether, delete the GitHub secret, remove the
`AUTH_REGISTRATION_INVITATION_CODE` line from `/etc/rallar/api-v1.env` on the API host, and restart as described under
[Name the administrator](#name-the-administrator). Hosted test runs cannot make users then.

Both stop new accounts only: accounts that strangers already made keep working. Attempts are limited for each address
and name (`RALLAR_REGISTRATION_IP_RATE_LIMIT` and `RALLAR_REGISTRATION_USER_RATE_LIMIT`).
