---
title: Size limiter
description: Set the largest request body a route accepts, raise the 64 KiB default for uploads, and answer 413 for bigger ones.
---

# Size limiter

`max_size(bytes)` rejects requests whose body is larger than the given number of bytes with `413 Payload Too Large`. It also replaces the default limit of 64 KiB that Salvo applies when it reads a body, so use it on upload routes to **raise** the limit as well.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["size-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::http::ParseError;
use salvo::prelude::*;

#[handler]
async fn upload(req: &mut Request) -> Result<String, ParseError> {
    let form = req.form_data().await?;
    Ok(format!("received {} file(s)\n", form.files.len()))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("upload")
        .hoop(max_size(10 * 1024 * 1024))
        .post(upload);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
head -c 1000000 /dev/zero > small.bin && head -c 20000000 /dev/zero > big.bin
curl -F file=@small.bin http://127.0.0.1:8698/upload
# received 1 file(s)
curl -o /dev/null -w "%{http_code}\n" -F file=@big.bin http://127.0.0.1:8698/upload
# 413
```

## Choose how to set the limit

Without any setting, `payload()`, `form_data()`, `parse_json()` and the body extractors read at most 64 KiB. These change the limit:

| Setting | Scope | Effect |
| --- | --- | --- |
| `max_size(n)` | routes below the hoop | Rejects by `Content-Length` before the handler runs, sets the limit for body helpers, and limits direct reads of the body stream |
| `SecureMaxSize::new(n)` | routes below the hoop | Sets the limit for body helpers only |
| `req.set_secure_max_size(n)` | one request | Sets the limit for body helpers only |
| `set_global_secure_max_size(n)` | the whole process | Changes the 64 KiB default |

```rust
use salvo::http::request::{SecureMaxSize, set_global_secure_max_size};

// At startup: allow 1 MiB everywhere.
set_global_secure_max_size(1024 * 1024);

// Allow 5 MiB of JSON on one route.
let router = Router::with_path("import")
    .hoop(SecureMaxSize::new(5 * 1024 * 1024))
    .post(import);
```

`SecureMaxSize` and `set_global_secure_max_size` are part of Salvo's core and need no feature. Prefer a limit per route over a large global one.

## Read the body as a stream

Without `max_size`, a handler that reads the stream itself has no limit at all. With it, the stream returns an error once the limit is passed, and the handler has to answer. This example needs the `futures-util` crate:

```rust
use futures_util::StreamExt;

#[handler]
async fn count_bytes(req: &mut Request) -> Result<String, StatusError> {
    let mut body = req.take_body();
    let mut size = 0;
    while let Some(frame) = body.next().await {
        let frame = frame.map_err(|_| StatusError::payload_too_large())?;
        size += frame.into_data().map_or(0, |data| data.len());
    }
    Ok(size.to_string())
}
```

## Behavior

- A request whose `Content-Length` is over the limit gets `413` without the body being read. If the length is unknown (chunked), reading stops at the limit and the body helper returns `ParseError::PayloadTooLarge`, which renders as `413`.
- `req.file("name")` and `req.form("name")` return `None` when the body is too large, which looks like a missing field. Call `req.form_data().await?` first to answer `413`.
- The limit counts the whole body. For a multipart upload that includes all files, fields and boundaries.
- Nested limits do not add up or override each other: a request has to pass every `max_size` above the handler, so a small limit on a parent router cannot be raised further down.
- Multipart forms are also limited to 128 parts and 32 files. See [file uploads](/guide/topics/upload-file).

## Related

- [File uploads](/guide/topics/upload-file)
- [Request](/guide/concepts/request)
- [Extractors](/guide/concepts/extractors)
- [Example: size-limiter](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/size-limiter)
