---
title: Compression
description: Compress responses with zstd, gzip, brotli or deflate, chosen from Accept-Encoding, and control level, minimum size and content types.
---

# Compression

`Compression` compresses response bodies with an algorithm the client accepts and sets `Content-Encoding`. Use it for HTML, JSON, CSS and JavaScript if no proxy or CDN in front of the server already does so.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["compression"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`compression` includes all four algorithms. To compile only some of them, use `compression-gzip`, `compression-brotli`, `compression-zstd` or `compression-deflate` instead.

## Example

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> String {
    "Hello World\n".repeat(200)
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .hoop(Compression::new().force_priority(true))
        .get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -sD - -o /dev/null -H "Accept-Encoding: gzip, deflate, br, zstd" http://127.0.0.1:8698
# content-encoding: zstd
```

## Choose the algorithm

All algorithms are enabled at first, in the order zstd, gzip, deflate, brotli. Without `force_priority`, the client's preference decides: the highest `q` value, and for equal values the one listed first. Browsers send `gzip, deflate, br, zstd` without `q` values, so they get gzip.

With `force_priority(true)`, the first algorithm in the server's order that the client accepts is used. `enable_*` changes the level of an algorithm but not its position. To set your own order, start from an empty list:

```rust
let compression = Compression::new()
    .disable_all()
    .enable_brotli(CompressionLevel::Default)
    .enable_gzip(CompressionLevel::Fastest)
    .force_priority(true);
```

## Choose the level

| `CompressionLevel` | brotli | gzip, deflate | zstd |
| --- | --- | --- | --- |
| `Fastest` | 0 | 1 | 1 |
| `Default` | 4 | 6 | 3 |
| `Minsize` | 11 | 9 | 21 |
| `Precise(n)` | up to 11 | up to 10 | up to 21 |

`Minsize` is many times slower. Responses are compressed on every request, so keep it for responses that a CDN in front of the server caches.

## Choose the content types

These types are compressed by default: `text/*` except `text/event-stream`, `application/javascript`, `application/json`, `application/xml`, `application/rss+xml`, `application/wasm` and `image/svg+xml`. Other JSON types such as `application/problem+json` are not included. `content_types` replaces the list; to extend it, push to the field:

```rust
let mut compression = Compression::new();
compression
    .content_types
    .push("application/problem+json".parse().expect("valid MIME type"));
```

A response without a `Content-Type` header is not compressed.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `enable_gzip(level)`, `enable_brotli`, `enable_zstd`, `enable_deflate` | all enabled, `Default` | Enables an algorithm or changes its level |
| `disable_gzip()`, `disable_brotli`, `disable_zstd`, `disable_deflate`, `disable_all` | | Removes algorithms |
| `force_priority(bool)` | `false` | Uses the server's order instead of the client's |
| `min_length(bytes)` | `1024` | Leaves smaller bodies as they are |
| `content_types(&[Mime])` | see above | Replaces the list; an empty list means every type |

## Behavior

- Left unchanged: responses that already have a `Content-Encoding`, `206 Partial Content` and responses with `Content-Range`, `204`, `304`, and everything where the request or response has `Cache-Control: no-transform`.
- `min_length` applies when the length is known. A stream without `Content-Length` is always compressed if its type matches.
- [Server-sent events](/guide/features/sse) are not compressed, since that could delay events. To compress them anyway, name `text/event-stream` in `content_types`.
- `Vary: accept-encoding` is added to all responses without a `Content-Encoding` of their own, also when they are not compressed. A compressed response loses its `Content-Length` and digest headers, and a strong `ETag` becomes a weak one.
- If the client forbids an uncompressed body with `identity;q=0` and no algorithm fits, the answer is `406 Not Acceptable`.
- Add compression **before** the [response cache](/guide/features/cache) and [caching headers](/guide/features/caching-headers).
- Do not compress pages that contain both a secret, such as a CSRF token, and text from the request. An attacker can guess the secret from the size of the response ([BREACH](https://en.wikipedia.org/wiki/BREACH)).

## Related

- [Response cache](/guide/features/cache)
- [Caching headers](/guide/features/caching-headers)
- [Static files](/guide/features/serve-static)
- [Example: compression](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/compression)
