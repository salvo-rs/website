---
title: Caching headers
description: Add ETag to responses and answer conditional requests with 304 Not Modified, so clients do not download what they already have.
---

# Caching headers

`CachingHeaders` adds an [`ETag`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/ETag) to responses and answers `304 Not Modified` without a body when the client already has the current version. It saves bandwidth, not work: the handler still runs. To skip the handler, use the [response cache](/guide/features/cache).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["caching-headers"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::main]
async fn main() {
    let router = Router::new().hoop(CachingHeaders::new()).get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
etag=$(curl -sD - -o /dev/null http://127.0.0.1:8698 | tr -d '\r' | sed -n 's/^etag: //p')
curl -o /dev/null -w "%{http_code}\n" -H "If-None-Match: $etag" http://127.0.0.1:8698
# 304
```

## Use Last-Modified

The middleware evaluates `If-Modified-Since` but does not know when your data changed. Set `Last-Modified` in the handler:

```rust
use std::time::SystemTime;

use salvo::http::headers::{HeaderMapExt, LastModified};

#[handler]
async fn show_article(res: &mut Response) {
    let updated_at: SystemTime = article_updated_at().await;
    res.headers_mut().typed_insert(LastModified::from(updated_at));
    res.render("article");
}
```

## Set Cache-Control

`CachingHeaders` does not send `Cache-Control`. Without it, browsers decide on their own how long to use their copy without asking. `no-cache` means "store it, but ask the server every time":

```rust
use salvo::http::HeaderValue;
use salvo::http::header::CACHE_CONTROL;

#[handler]
async fn revalidate(res: &mut Response) {
    res.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
}

let router = Router::new()
    .hoop(revalidate)
    .hoop(CachingHeaders::new())
    .get(hello);
```

## Combine with compression

Add [compression](/guide/features/compression) before `CachingHeaders`, so that the tag is calculated from the uncompressed body:

```rust
let router = Router::new()
    .hoop(Compression::new())
    .hoop(CachingHeaders::new())
    .get(hello);
```

Compression then turns the tag into a weak one (`W/"..."`), which still matches. In the opposite order, compressed responses are streams and get no `ETag`.

## Handlers

| Handler | Sets | Answers 304 for |
| --- | --- | --- |
| `CachingHeaders::new()` | `ETag` | `If-None-Match` and `If-Modified-Since` |
| `ETag::new()` | `ETag` | `If-None-Match` |
| `ETag::new().strong()` | `ETag` | `If-None-Match`, but weak tags (`W/"..."`) never match |
| `Modified::new()` | nothing | `If-Modified-Since` |

`CachingHeaders` is in the prelude; import the others from `salvo::caching_headers`. Do not use `strong()` together with compression: clients then hold weak tags and never get a `304`.

## Behavior

- Only `GET` and `HEAD` requests with a `200 OK` response are handled.
- The tag is a hash of the whole body. If the handler has set an `ETag` itself, for example from a version number, that one is used and no hash is calculated.
- Streaming bodies get no `ETag`. They can still be answered with `304` if the handler sets `ETag` or `Last-Modified`.
- If the request has `If-None-Match`, `If-Modified-Since` is ignored.
- `If-Match` and `If-Unmodified-Since`, which guard updates against overwriting someone else's change, are not evaluated. Check them in the handler before writing.
- [Static files](/guide/features/serve-static) and [`NamedFile`](/guide/topics/send-file) send `ETag` and `Last-Modified` and answer conditional requests by themselves; they do not need this middleware.

## Related

- [Response cache](/guide/features/cache)
- [Compression](/guide/features/compression)
- [Example: caching-headers](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/caching-headers)
