# Beezers accounts and community

## Reserve your pilot name

1. Choose **Pilot profile** on the web or Vulkan game menu, then **Create account**.
2. Choose a name of 3–16 characters, enter your email and choose a unique password of at least 15 characters. Spaces, periods, underscores and hyphens can go between letters and numbers.
3. Enter the eight digits from the message within ten minutes. You can request a fresh code after one minute. The old code works until the server sends a replacement or the code expires. If you close the dialog, reopen **Sign in** on the same server to finish. Reloading the page or quitting the app clears the pending request.
4. After verification or sign-in, the game remembers you for up to 30 days. Use the eye button beside any password field to check what you typed. On shared devices, open **My account → Sign out** before leaving. Signing out keeps your reservation. Your verified name takes precedence over guest names and local profile settings. Names are case insensitive.

The desktop client always signs in through [Beezers.io](https://beezers.io), including registration, verification and password resets. The game saves the session token in your operating system's credential store. Only a random reference and expiry date go in `session.json` beside your preferences. If the store is unavailable, **My account** tells you that the session will last until you quit. Changing game hosts or using `--server` leaves your sign-in intact. Local, LAN and custom hosts receive guest connections. You can play locally when the account service is unavailable.

In a browser, accounts belong to the site that verified them. A separately deployed site has its own directory. The website uses an HttpOnly cookie. Sessions last up to 30 days.

## Reset your password

1. Open **Pilot profile → Sign in → Forgot password?** on the server where you registered. Enter your email and choose **Send reset code**.
2. Type or paste the six digits from the email into the tiles. Select any tile to replace its digit. Choose **Verify code** within ten minutes. If you request a replacement, use the newest code.
3. Enter a new password of at least 15 characters and confirm it within ten minutes of verification. Choose **Reset password**. This signs you out of existing sessions.
4. When the confirmation appears, sign in with your new password. The email field is already filled in.

Allow one minute between code requests. Registration, resets and resends share limits of five requests per email in 30 minutes and twelve per IP address in 15 minutes. Early attempts count toward these limits. Each code allows five incorrect entries. Verification and password changes share a limit of 30 attempts per IP address in ten minutes. A “Could not deliver a code” message means the mail service failed to accept the request.

## Groups, forums and feedback in a browser

Open `/community/` on the game website. The native game menu only includes the account actions. The public static practice preview does not run an account or messaging service.

* **Groups** shows your groups and invitations. Choose **New group**. **Players** can be used for admission. **Admins** also gives accepted members admin commands in the matches that enable the group. You own your new group, belong to it and have it enabled for matches you host.
* In **Invite a pilot** enter a registered name. **Join as a member** offers membership. **Share with a host** allows another host to use the roster in their own matches. Sharing leaves you in charge of membership. Each invitation needs the recipient’s consent.
* A host who accepts a shared group must also turn on **Enable group**. Enabling an admin group trusts its owner to choose future admins. Check current members first. You can enable multiple groups. **Restrict access** admits the host, server operator, group admins and members of any enabled restricted group. If no enabled group is restricted, the room admits guests. Changes apply to running rooms. Revoking a person’s last grant removes them from a restricted room.
* **Forums** is readable without signing in. Signed-in pilots can start topics, post replies, remove their own posts and lock their own topics. Site admins and the owner can moderate all topics. Only site moderators can reverse a moderator lock. Posts are plain text. Email addresses stay out of the roster and forum.
* **Feedback** is public at `/feedback`. Use `/suggest` or `/bugs` to open the two submission forms. A verified pilot can post, reply, remove their own posts or lock a discussion. Bug reports include a platform and optional version. Search by title, type and status. Site admins and the owner can change a report’s status. Feedback uses the same database, rate limits and moderation rules as the forums.
* Quick Play and practice have separate local owner rights. The service operator can also allow groups on automatically created public matches. Room admin status never grants forum moderation or access to the server computer.

The design uses the distinction between shared membership and host permissions described in [BZFlag’s group file guide](https://wiki.bzflag.org/Setting_up_a_group_file) and [permission reference](https://wiki.bzflag.org/Server_Permissions). All accounts and permissions here are issued by Beezers.

## Share one admin roster between two hosts

For example, Cedar hosts weekend matches. River runs a second lobby on that service. They want Raven to help moderate both. All three pilots first reserve their names.

1. Cedar opens **Groups → New group**, chooses **Admins** and names the group **Race stewards**. Cedar invites Raven as a member and shares the group with River as a host.
2. Raven accepts the membership invitation in the website. River accepts the separate sharing invitation. Cedar’s matches now grant Raven admin commands. River’s matches still use River’s existing settings.
3. River checks the roster and chooses **Enable group**. If River also chooses **Restrict access**, guests can no longer join that lobby. Raven can now enter it using either client.
4. If Cedar removes Raven later, both hosts’ matches recalculate access. Raven loses the group’s admin permissions. A restricted room also removes Raven if no other grant allows entry.

The in-game command policy can separately assign permissions through host configuration. Its group commands refer to those policy roles. They do not display website rosters, forum posts or invitation details.

## Local test mail

A default loopback host writes verification messages to `local-mail` inside the Beezers data directory. Open the newest `.eml` as text to read the test code. No message leaves your computer. These names live in `local.sqlite`, separate from the production directory. Anyone with read access to the test mailbox can read every local verification or reset code. Use test addresses only.

| Platform | Default data directory |
| --- | --- |
| Linux | `$XDG_DATA_HOME/Beezers` or `~/.local/share/Beezers` |
| macOS | `~/Library/Application Support/Beezers` |
| Windows | `%LOCALAPPDATA%\Beezers` |

A plain network connection offers guest play. A non-loopback service without a public origin or an explicit data directory starts without accounts. Set `BEEZERS_ACCOUNTS=off` to turn accounts off entirely.

## Deploy with real email

Provide a persistent, private directory outside the served web root and use one service process per game directory. Set environment values on the server, keeping credentials out of source, scripts, downloads and logs. A typical setup behind a reverse proxy on the same machine uses these values.

```ini
HOST=127.0.0.1
PORT=4173
BEEZERS_DATA_DIR=/var/lib/beezers
BEEZERS_PUBLIC_ORIGIN=https://play.example.org
BEEZERS_PROXY_IP=127.0.0.1
BEEZERS_SMTP_HOST=smtp.example.org
BEEZERS_SMTP_PORT=587
BEEZERS_MAIL_FROM=Beezers <accounts@example.org>
BEEZERS_SMTP_USER=accounts@example.org
BEEZERS_SMTP_PASSWORD=replace-with-the-smtp-secret
```

Use an authorized sender and a real HTTPS origin without a trailing slash. Set the proxy IP to its exact address as seen by the backend. Preserve the public `Host` header, forward the WebSocket upgrade on `/arena` and overwrite `X-Forwarded-Proto` and `X-Real-IP` from the actual connection. Block outside access to the backend. Never trust a public client’s forwarded headers.

SMTP uses implicit TLS on port 465 and requires STARTTLS on other ports. Username and password are optional together for an authorized relay. With no mail service, production registration and resets are disabled. Existing users can sign in. See the [Nodemailer SMTP transport](https://nodemailer.com/smtp). Send an initial registration to your own mailbox after provisioning the sender and its DNS records. Check both entry points before opening the server for players.

Passwords are salted and hashed with scrypt using N = 131072, r = 8 and p = 1, following the [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html). Allow memory for up to two concurrent hashing jobs in addition to the game. Codes are limited to five attempts and session secrets are hashed in the database. Keep the whole data directory private. Stop the service before copying it for a backup, or use SQLite’s online backup functionality. Do not copy test accounts to production.

For the [transactional SES relay](../deploy/mail-relay/README.md), set `BEEZERS_SES_URL` and `BEEZERS_SES_PRIVATE_KEY` in place of SMTP. To enable email, configure one delivery service. The game sends only registration and password reset messages.

## Site access

Before opening a new server, reserve the first owner with both `BEEZERS_OWNER_NAME` and `BEEZERS_OWNER_EMAIL` in the private server environment. Open `/register` on the public site and use exactly that pair. The code sent to the reserved mailbox must be verified before the database records the owner. A matching name on its own grants no privileges. Conflicts with existing accounts cause startup to fail. Back up the original database before changing any owner configuration.

The owner can grant or revoke site admin access for verified players on `/admins`. Site admins can moderate forums and administer public matches. Private hosts keep control of their own groups. The cyan column to the left of the scoreboard callsign shows **@** for a match admin, **+** for other verified players and a blank for guests. The lobby, chat and cockpit display the callsign alone. A display badge by itself never authorizes a command.

For an existing account, omit the reservation pair and first verify the name and email. Look up the exact account in `accounts.sqlite` on the server, for example with `SELECT id, name FROM accounts WHERE handle='yourname'`. Set `BEEZERS_OWNER_ID` to that account’s 24-character ID and restart. This account receives moderator and server owner privileges. You can leave it unset.

## Optional support payments

The **Donate** button goes directly to [Support Beezers](https://donate.stripe.com/aFa28sd199jZ5Yubdnew800) on Stripe. Donors choose a one-time amount in US dollars, with $5 suggested. This works with no pilot sign-in or server key. With the default `BEEZERS_SUPPORT_MODE=off`, `/support` also offers this link. The steps below apply to optional host-managed checkout. Guest tips never change roles, unlock content or affect a match. Supporter tank checkout uses a separate order and requires a verified pilot.

1. Enable card payments on a Stripe account for this project. Follow [Stripe's requirements for tips](https://support.stripe.com/questions/requirements-for-accepting-tips-or-donations). Configure a receipt email in Stripe if desired. [Google Pay](https://docs.stripe.com/google-pay) appears automatically on eligible devices when available for that account.
2. Use `BEEZERS_SUPPORT_MODE=test` with a matching test key in `BEEZERS_STRIPE_KEY`. Prefer a restricted server key with read and write access to Checkout Sessions. Use the canonical HTTPS `BEEZERS_PUBLIC_ORIGIN`. Do not include keys in web builds, installers or repositories.
3. Test payment and cancellation on the site before changing to `BEEZERS_SUPPORT_MODE=live` and the corresponding live key. Restart the host when changing these settings. Test sessions cannot confirm a live payment.

In host-managed checkout, guests can choose $5, $10, $25 or an amount from $1 to $500 in US dollars. The host validates integer cents, keeps an idempotency key for retries and creates a one-time [hosted checkout](https://docs.stripe.com/payments/checkout/custom-success-page). It verifies the returned session with Stripe before displaying a thank you. Stripe keeps the payment records. The site stores no card details. No game action depends on the guest returning from checkout. Use the Stripe dashboard for reconciliation. `npm run test:support` tests the browser flow with a local provider fixture.

## Supporter tanks

Comet is free. The [Beezers.io Garage](https://beezers.io/community/#garage) shows the four optional tank appearances. Osprey costs $5, Badger $10, Bumble $20 and Monarch $100. Each is a one-time purchase in USD. All five share the same hitbox and movement, damage and reload rules.

From the game’s **Garage**, choose a locked model and select **Buy on Beezers.io**. The desktop client opens your system browser. Only the model ID appears in the link. The game never passes credentials to the website or starts a Stripe session. The packaged phone apps support guest previews only.

Sign in on the website, check the displayed pilot name, and confirm the unlock for that pilot before continuing to Stripe. Choose **Switch pilot** if needed. The server rejects a changed session identity at checkout. The receipt checks payment automatically. If you closed checkout, open the same model on the website and choose **Check purchase**. Return to the game, connect to Beezers.io with the same pilot, then choose **Refresh garage** and equip your tank. Independent servers have their own pilot databases.

### Host setup

1. Use `BEEZERS_PUBLIC_ORIGIN=https://beezers.io`, `BEEZERS_SUPPORT_MODE=test` and a matching server-side `BEEZERS_STRIPE_KEY` with Checkout Sessions read and write access. Set the [webhook endpoint](https://docs.stripe.com/webhooks) to `https://beezers.io/api/community/stripe`. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` and `charge.refunded`.
2. Set `BEEZERS_STRIPE_WEBHOOK_SECRET` to this endpoint’s signing secret on the host. Preserve the raw POST body and the `Stripe-Signature` header at the reverse proxy. A missing secret leaves previews available and tank checkout disabled. Using the same origin, create and verify a test pilot and check payment, cancellation, duplicate notifications and a full refund.
3. For a live release, set `BEEZERS_SUPPORT_MODE=live` with a live server key and the corresponding live endpoint signing secret. Restart the host after changing its private configuration. A test order never grants an appearance in live mode. Keep the SQLite store with its order and refund records in backups. No payment keys are included in clients.

The host chooses the price and binds the order to the initiating pilot before opening Stripe. A verified event or a [server lookup of the Checkout Session](https://docs.stripe.com/api/checkout/sessions/retrieve) can [fulfill the same order](https://docs.stripe.com/checkout/fulfillment). A receipt can appear in a signed-out browser. It cannot change the order’s owner. Full refunds revoke access. The server checks the selected model at admission, including after team choice, and periodically during play. Guests and pilots without a valid order use Comet when a locked model is requested.

`npm run test:marketplace` exercises the browser flow with a local payment provider fixture. The [garage tests](../tests/garage.test.ts) cover signatures, retries, race conditions, refunds, session expiry and server enforcement. The [Mod Bank guide](MARKETPLACE.md) explains separate author and reviewer permissions.
