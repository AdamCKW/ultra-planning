# Streamable HTTP Origin validation policy

Type: grilling
Status: resolved
Blocked by: 09

## Question

Given the SDK v2 decision in "Which MCP SDK: stay on v1.32 or move to v2?", what Origin validation policy should the Streamable HTTP server use? Decide how it handles missing, malformed, and untrusted Origin values, how allowed origins are configured, and how local development and expected host deployments fit the policy.

## Answer

- **Missing Origin:** allow it so non-browser MCP clients can interoperate. This does not bypass authentication or any other security checks.
- **Present Origin:** reject empty, malformed, opaque (`null`), or non-allowlisted values with HTTP 403. Distinguish an absent header from an explicitly empty value. Rejecting empty is a deliberate stricter policy: SDK v2 treats empty the same as missing and allows it.
- **Remote allowlist:** configure explicit browser-caller hostnames and avoid broad wildcards. Follow SDK v2 hostname-only matching unless a deployment explicitly needs stricter matching. Hostname-only matching does not enforce HTTPS or port restrictions.
- **Parsing:** accept only a valid serialized Origin before applying the hostname allowlist. Verify the SDK helper rejects non-Origin URL forms; its `URL` parsing and hostname comparison may need an application-level syntax check to meet this rule.
- **Local development:** allow trusted localhost-class origins and bind to `127.0.0.1` or `::1`. Avoid binding to `0.0.0.0` unless network access is intended.
- **Host and authentication:** validate `Host` separately and reject invalid values with 403. Require authentication independently on protected endpoints, returning 401/403 for missing or invalid credentials. Origin and Host checks are not authentication.

The MCP specification requires Origin validation and a 403 response for a present invalid Origin, but does not define the allowlist format or missing-header behavior. SDK v2 accepts missing and empty values and checks hostnames without enforcing scheme or port. The chosen policy follows its missing-header and hostname matching behavior, while deliberately rejecting an explicitly empty value.
