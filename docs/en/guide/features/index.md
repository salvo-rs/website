---
title: Features
description: Find the built-in middleware or module for a job, with the Cargo feature that enables it.
---

# Features

Find what you need, enable the Cargo feature in the last column, and open the page. None of these features is on by default.

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cors", "jwt-auth", "logging"] }
```

## OpenAPI and state

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Generate API documentation and serve Swagger UI or Scalar | [OpenAPI](/guide/features/openapi) | `oapi` |
| Describe your types in that documentation | [OpenAPI schemas](/guide/features/openapi-schema) | `oapi` |
| Use methods of a struct as handlers | [Handlers from methods](/guide/features/craft) | `craft` |
| Share a database pool or configuration with all handlers | [Shared state](/guide/features/affix-state) | `affix-state` |

## Security

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Ask for a username and password in the browser | [Basic authentication](/guide/features/basic-auth) | `basic-auth` |
| Authenticate API clients with tokens or an OpenID Connect provider | [JWT authentication](/guide/features/jwt-auth) | `jwt-auth` |
| Keep users of a website logged in | [Sessions](/guide/features/session) | `session` |
| Show a message once after a redirect | [Flash messages](/guide/features/flash) | `flash` |
| Reject forged form posts | [CSRF protection](/guide/features/csrf) | `csrf` |
| Let pages from other origins call the API | [CORS](/guide/features/cors) | `cors` |
| Redirect HTTP to HTTPS | [Force HTTPS](/guide/features/force-https) | `force-https` |

## Traffic control

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Limit requests per client and period | [Rate limiter](/guide/features/rate-limiter) | `rate-limiter` |
| Limit requests processed at the same time | [Concurrency limiter](/guide/features/concurrency-limiter) | `concurrency-limiter` |
| Cancel handlers that take too long | [Timeout](/guide/features/timeout) | `timeout` |
| Limit or raise the size of request bodies | [Size limiter](/guide/features/size-limiter) | `size-limiter` |

## Caching and compression

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Keep responses in memory on the server | [Response cache](/guide/features/cache) | `cache` |
| Answer 304 when the client already has the content | [Caching headers](/guide/features/caching-headers) | `caching-headers` |
| Send smaller responses | [Compression](/guide/features/compression) | `compression` |

## Real-time

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Push events from the server to the browser | [Server-sent events](/guide/features/sse) | `sse` |
| Send messages in both directions | [WebSocket](/guide/features/websocket) | `websocket` |
| Use several streams and datagrams over HTTP/3 | [WebTransport](/guide/features/webtransport) | `quinn` |

## Files and proxying

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Serve a directory, a single-page app or embedded files | [Static files](/guide/features/serve-static) | `serve-static` |
| Accept large uploads that can be resumed | [Resumable uploads](/guide/features/tus) | `tus` |
| Forward requests to other servers | [Reverse proxy](/guide/features/proxy) | `proxy` |

For single files and ordinary uploads, see [Send files](/guide/topics/send-file) and [Upload files](/guide/topics/upload-file).

## Observability

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Log every request | [Logging](/guide/features/logging) | `logging` |
| Find all log lines of one request | [Request ID](/guide/features/request-id) | `request-id` |
| Export traces and metrics | [OpenTelemetry](/guide/features/open-telemetry) | `otel` |
| Answer 500 when a handler panics | [Catch panics](/guide/features/catch-panic) | `catch-panic` |

## Integration

| You want to | Page | Cargo feature |
| --- | --- | --- |
| Use Tower layers and services | [Tower compatibility](/guide/features/tower-compat) | `tower-compat` |
| Redirect URLs to one form of the trailing slash | [Trailing slash](/guide/features/trailing-slash) | `trailing-slash` |
| Find middleware from the community | [Third-party middleware](/guide/features/third-party) | none |

## Related

- [Cargo features](/guide/cargo-features): every feature with the types it provides
- [Middleware](/guide/concepts/middleware): how to add middleware to a route, and how to write your own
