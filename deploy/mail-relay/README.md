# Beezers account mail

This optional relay lets the game send verification and reset messages without AWS credentials on the game host. SMTP remains available. Use one delivery provider per host.

## Set up the relay

1. Verify the sending domain, DKIM and return path in the selected SES Region. Confirm production sending access there. Place the function and its API in that Region. The game can run in another Region.
2. Generate a dedicated Ed25519 key pair outside the repository and outside any web directory. Use standard Base64 of PKCS#8 DER for the private key and standard Base64 of SPKI DER for the public key. Keep the private key only in the game server's protected environment file. Never reuse a directory listing or TLS key.
3. Package `index.js` and `verify.js` as ES modules with `{"type":"module"}` in `package.json`. Use a supported Node.js Lambda runtime with `@aws-sdk/client-sesv2`. Set the handler to `index.handler`. Configure `PUBLIC_KEY`, `SOURCE_IP` (the game server's static egress address) and `FROM` (the verified mailbox). Restrict `ses:SendEmail` to the sending identity and sender address.
4. Use a Regional API Gateway REST API with stage `v1` and just `POST /deliver`. Configure a REQUEST Lambda authorizer reading `X-Beezers-Auth` with caching disabled and a Lambda proxy integration. Restrict invocation to this API, its authorizer and method. Restrict the API resource policy to the game host's egress IP, including an explicit denial outside that address. Apply rate limits. Keep request bodies, authorization headers and recipient data out of logs.
5. Put the generated HTTPS endpoint in `BEEZERS_SES_URL` and the private key in `BEEZERS_SES_PRIVATE_KEY`. Set the canonical HTTPS `BEEZERS_PUBLIC_ORIGIN`. Leave SMTP settings empty and restart the game service. Protect configuration and backups with owner-only access.

The game signs the SHA-256 digest of the message with its timestamp and a random nonce. The authorizer checks that signature, the path and source address. The handler checks the exact request body against the authorized digest, enforces the 45-second clock window, and chooses a fixed text template. Keep both clocks synchronized. The service does not keep a nonce database. Never log signed requests or allow repeated sends outside the game's own registration and reset limits.

## Check deployment

The verification relay has its own deployment. Updating the game ZIP leaves the running relay unchanged. The API Gateway `POST /deliver` method validates the JSON body against the [Notice model](notice.json) before the handler runs. The model and handler require **six digits** for both registration and password resets. The other two templates omit the code.

Coordinate the 2.6.1 host and relay cutover. The 2.6.0 host sends eight digits for registration and its relay rejects six-digit registration codes. New clients can still register on the old host.

When a code format changes, check the model, authorizer and handler before promoting the game host. Deploy model changes to the `v1` stage. Export that stage as OpenAPI and check the schema referenced by the method's JSON request body against `notice.json`. A saved model can differ from the deployed version. Confirm the stage uses the intended function, compare the deployed package digest with the tested ZIP and verify both templates against the deployed files.

Use `node --import tsx --test tests/mail-relay.test.ts` for local signature and template tests. For an end-to-end delivery check use the SES mailbox simulator through the game host. Expect HTTP 202 on provider acceptance. This confirms acceptance only. Check delivery and bounce events separately. Unsigned requests must fail. After rotating a key, replace both ends, restart and repeat the simulator check. Monitor [sending status](https://docs.aws.amazon.com/ses/latest/dg/monitor-sending-activity.html) and [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html) in the sender Region.
