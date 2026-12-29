# Private issue reports

Choose **Report issue** when a failure appears. The bug icon on the home screen and **Report issue** on the match menu also accept a short description of something that went wrong. Guests can report problems. A report goes to Beezers.io only when you press the send button. Close the prompt to skip it. Save the receipt if you want to help an administrator find it later.

The [public feedback board](https://beezers.io/feedback) is separate. A diagnostic report never creates a public post.

## What gets sent

A report includes the game build, time, client, platform, stage, error and available diagnostics. Those can include the OS release, architecture, runtime, GPU, Vulkan loader and device versions, adapter selection results, numeric or symbolic failure code and up to 12 stack locations. Desktop diagnostics can say whether a bundled library is present or a driver override is set. They omit the paths and values of those overrides. The browser and game menu let you preview the details.

Reports omit session credentials, account identifiers, chat history, command lines, environment dumps, log files, screenshots and memory dumps. The client and server filter common sensitive strings in messages. Keep names, passwords, chat and personal details out of anything you type. A report is untrusted user input, including its diagnostic fields.

A desktop supervisor starts before the game loads its graphics libraries. It can report the last known stage and device if the game process stops before it can explain the error. The Windows launcher can offer a minimal report even if the bundled runtime fails to start. A machine shutdown, a killed browser process or a missing system dialog provider can prevent a prompt. The reporting service does not retry in the background. If delivery fails, you can choose **Retry report**.

## Local desktop logs

A fatal game error replaces the most recent `last-error.log` when the profile is writable. A normal quit leaves it alone. The default locations are

| Platform | File |
| --- | --- |
| Windows | `%LOCALAPPDATA%\Beezers\last-error.log` |
| macOS | `~/Library/Logs/Beezers/last-error.log` |
| Linux | `~/.local/state/Beezers/last-error.log` |

If set, `XDG_STATE_HOME` replaces the parent of the Beezers directory. Unattended tests can set `BEEZERS_NO_DIALOG=1`. A hard process exit may have only an exit code or signal and the supervisor's last snapshot. An error before the Windows runtime starts has no JavaScript stack.

If the Windows installer finishes and no game opens, try opening **Beezers** from Start. Check the timestamp in `%LOCALAPPDATA%\Beezers\last-error.log` against the latest launch. An older entry can survive a successful upgrade. If there is no new entry, check Windows Security's Protection history for a blocked launch. Leave protection enabled.

Starting with 2.6.3 the installer includes the x64 Visual C++ runtime needed by SDL and the keyring. On 2.6.2, a missing runtime can produce `ERR_DLOPEN_FAILED` at the module stage before the first window. Install the updated game or use [Microsoft's supported x64 redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist). A process that closes with status zero before the menu opens now reports `ERR_EARLY_EXIT`.

## Review as a site administrator

Sign in to [Community](https://beezers.io/community/) with the owner or an existing site admin account and open [Reports](https://beezers.io/issues). Search by receipt, message, adapter or version. Choose a report to inspect the details, copy it, mark it resolved, reopen it or permanently delete it. Treat copied reports as private and never run commands supplied in player text. Granting and revoking site administrators follows the [account guide](ACCOUNTS.md).

For a Windows launch problem, check the stage and code together. A module load failure can occur before Vulkan initialization. At the graphics stage, check which loader version was seen, which adapters were enumerated and any recorded reason for rejecting an adapter. A runtime device loss is a different failure from a missing dependency.

## Read-only tool access

The site owner can create a non-person entity (NPE) credential under **Community → Admins → Issue readers**. Give each tool a separate name. Copy the token when it appears and store it in a secret manager. Only its digest is stored on the server. A reader can list and fetch reports. It cannot change them, sign into the game, manage users or grant access to another tool. It expires after 90 days and the owner can revoke it immediately. The page lists the last use of each reader.

From a source checkout with dependencies installed, read a token into a temporary Bash environment without putting it in shell history. The output contains private reports.

```bash
read -rs -p 'Issue reader token ' BEEZERS_REPORTS_TOKEN
export BEEZERS_REPORTS_TOKEN
npm run --silent reports
npm run --silent reports -- --state all --search Vulkan --full
unset BEEZERS_REPORTS_TOKEN
```

Pass a receipt as the sole positional argument for one report. List results are newest first, 25 at a time. Pass the returned `next` value with `--before` to fetch the next page. The client uses HTTPS, rejects redirects and sends the credential only to the official report endpoint. Keep the token out of chat, source control and command arguments.

## Hosting and verification

Deploy the matching server and site for the inbox and intake route. The community database adds two tables on startup. Back up that database before rolling out an update, and account for the retention of backups. Normal installed clients send to the official service independently of the multiplayer server.

- `POST /api/issues` accepts a validated JSON object up to 16 KiB with `X-Beezers: issue`. A random retry identifier deduplicates repeated sends. The response contains only a receipt.
- The service allows six submissions per IP address per ten minutes and 120 submissions per minute overall. These limits are independent of sign-in and password reset limits. The issue table does not store the sender’s IP address. Reverse proxies may have their own access logs.
- A maximum of 5,000 reports are kept. Reports expire from the inbox after 30 days and are pruned on startup, on submission and hourly. Resolution does not extend retention.
- `GET /api/community/issues` and `GET /api/community/issues/<receipt>` require an admin session or an issue-reader bearer token. Admin sessions handle triage. Only the site owner can manage readers under `/api/community/issue-readers`.
- Run `npm run build`, `npm test` and `npm run test:issues` for local verification. The browser test intercepts the official submission URL and routes it to a disposable local database. It creates no production reports or credentials.
