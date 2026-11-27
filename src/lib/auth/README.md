# Cognito adapter boundary

`createCognitoAttempt()` owns one pool, user, disposable cache, challenge and session. Importing the module does not load the SDK. `signIn()` checks the browser and configuration before a lazy SDK import; disposal while loading prevents object construction. No public route imports this adapter yet.

Only the future **private runtime** may consume `PrivateAuthSession`. It is a revocable class-backed handle, not a React snapshot, server prop, public DTO or diagnostic object. Enumeration exposes no credentials and JSON serialization is redacted. Read the access token only for the protected API; never log the result. ID/refresh credentials remain in the private SDK session. Renewal/disposal invalidates old handles.

The SDK resolves the canonical username during SRP. The original user and its explicit memory cache are retained for challenge completion and refresh; no user is reconstructed from the entered email. No implicit restoration, `getSession()`, remote logout or application retry loop is used.

## Challenges

The SDK strips `userAttributes.` from callback names and adds it to completion inputs. The adapter accepts only missing `email`, `name`, `given_name`, `family_name` and `phone_number` attributes. Already-valued attributes are excluded. Unknown/reserved/prefixed names, duplicate names and malformed challenge data fail closed. Raw existing values and Cognito session IDs never leave the adapter.

Local input validation sends no request and allows correction of the same challenge. After **any SDK completion failure**, including password-policy rejection, expiry or transport ambiguity, reuse has not been established safely: retire the attempt and start a fresh sign-in. Unsupported callbacks also retire it. Neither password is stored in adapter fields; the SDK may retain operation inputs until its own work completes.

## Refresh and retirement

`refresh()` calls `refreshSession()` even if the cached token is still valid. The SDK preserves an omitted replacement refresh token. A refresh `NotAuthorizedException` is classified as credential rejection; other/unknown errors are recoverable, not proof of invalid credentials. The SDK's accepted internal retries remain enabled. A completed recoverable refresh failure permits a later explicit retry; there is no automatic loop.

Clock drift is **local epoch seconds minus the earlier access/ID issuance time**, per SDK 6.3.22. Positive drift means local time is ahead. Remaining access validity is `accessExpiresAt - (Date.now() / 1000 - clockDrift)`. The public runtime method `getClockDrift()` is narrowly feature-checked because the SDK declarations omit it. Local claim decoding/shape checks do not verify JWT signatures; exact `teachers` membership is only an untrusted UX hint. ID-token expiration is not the API renewal authority.

The adapter rejects overlapping operations; it does not coalesce refreshes. P5-05.3 owns single-flight orchestration, deadlines, the 60-second safety window, session generations, token revisions and replay policy. **On a deadline or abandoned in-flight operation, synchronously dispose the entire attempt. Never reuse its SDK user or storage.** Late SDK writes happen before callbacks; an ignored callback alone is insufficient. Disposed storage ignores writes, old handles are revoked, and pending operations resolve with a sanitized disposed outcome. Continuing authentication then requires a new isolated attempt. Runtime generation/revision checks must still reject obsolete results already delivered before disposal.

Disposal is local: it does not cancel unsupported SDK transports, revoke JWTs, undo remote side effects or guarantee physical JavaScript memory zeroization.

## Device tracking

ADR-009 requires the deployed pool to retain **Don't remember**, with a P5-09 release verification gate. Application code calls no device APIs and persists no device metadata. The SDK can nevertheless issue device authentication/confirmation requests before callbacks if Cognito supplies device challenges/metadata. The dated ADR accepts that limitation; the adapter does not intercept production transport or override SDK methods. An exposed device-confirmation callback fails safely, but already-issued SDK requests cannot be undone.

Offline tests separate mock-only adapter behavior, real SDK/transport behavior and explicitly named device diagnostics. None establishes live Cognito or production-browser compatibility.
