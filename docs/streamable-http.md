# Streamable HTTP

The HTTP host must support MCP `2026-07-28`.

The CLI uses stdio unless you explicitly select HTTP:

```sh
node dist/index.js --transport http
```

Streamable HTTP listens at `http://127.0.0.1:3000/mcp` by default. Set these environment variables to change the listener and Origin policy:

| Variable                                 | Default                     | Meaning                                                                                                           |
| ---------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ULTRATHINKING_HTTP_HOST`                | `127.0.0.1`                 | Local interface to bind. Use a non-loopback address only when network access is intentional.                      |
| `ULTRATHINKING_HTTP_PORT`                | `3000`                      | TCP port, from 1 to 65535.                                                                                        |
| `ULTRATHINKING_HTTP_ROUTE`               | `/mcp`                      | One absolute URL path for the MCP endpoint.                                                                       |
| `ULTRATHINKING_ALLOWED_ORIGIN_HOSTNAMES` | `localhost,127.0.0.1,[::1]` | Comma-separated hostnames allowed to call from a browser. Use hostnames only: no scheme, port, path, or wildcard. |

For example, a self-hoster may set `ULTRATHINKING_ALLOWED_ORIGIN_HOSTNAMES=chat.example,claude.example`. Matching uses the parsed hostname only. Scheme and port are not restricted by this setting, so an allowed hostname may send an Origin such as `http://chat.example:8443`. Use an explicit list and do not treat this check as authentication.

## Request checks

- A missing `Origin` is allowed for non-browser MCP clients.
- A present `Origin` must be a serialized `http` or `https` origin with no path, query, or fragment. Empty, malformed, opaque (`null`), and unlisted Origins receive `403`.
- `Host` is parsed and validated separately. A missing or malformed authority receives `403`; any syntactically valid Host is accepted, so this is not a Host allowlist and does not authenticate the caller.
- Origin and Host checks run before MCP request handling. They are not a substitute for credentials or TLS.

## Investigation state

The HTTP transport does not keep a transport session between requests. For an Investigation, omit `scopeId` on the first `open` and save the returned handle. Pass it to every later Investigation action, including `list`, `delete`, and additional `open` calls. Each running server keeps isolated scopes in memory and clears them at shutdown. See [Investigation scope limits and behavior](./investigations.md#http-scopes).

Treat `scopeId` as a bearer capability. Anyone who obtains it can access that scope. It does not replace gateway authentication.

## Self-hosted gateway boundary

Chronovex MCP does not provide TLS termination or authentication. Put the HTTP listener behind an authentication gateway operated by the self-hoster:

1. Bind the backend to loopback when the gateway runs on the same machine. Otherwise bind only to a private interface and firewall the backend port from every untrusted network.
2. Terminate TLS at the gateway and require credentials there. Return `401` when credentials are missing and `403` when credentials are present but invalid or unauthorized.
3. Forward requests to the MCP backend only after the gateway verifies credentials. Preserve the MCP path and request body, and pass the caller's `Origin` through so the backend can apply its own Origin policy.
4. Prevent direct access to the backend listener. A gateway is not a protection boundary if clients can reach the backend port around it.
