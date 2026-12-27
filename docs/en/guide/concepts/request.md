---
title: Request
description: Read path parameters, queries, headers, cookies, forms, files and JSON from a Request, handle parse errors and set body size limits.
---

# Request

`Request` holds everything the client sent. Take it as `req: &mut Request` in a handler and read values from it by name. To collect many values into one struct, use [Extractors](/guide/concepts/extractors).

## Dependencies

Everything on this page is in the default features:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::http::ParseError;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
struct NewArticle {
    title: String,
}

#[derive(Serialize)]
struct Article {
    id: u64,
    author: u64,
    title: String,
    draft: bool,
}

#[handler]
async fn create_article(req: &mut Request) -> Result<Json<Article>, ParseError> {
    let author = req.try_param::<u64>("user_id")?;
    let draft = req.query::<bool>("draft").unwrap_or(false);
    let input = req.parse_json::<NewArticle>().await?;
    Ok(Json(Article {
        id: 1,
        author,
        title: input.title,
        draft,
    }))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("users/{user_id}/articles").post(create_article);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl --json '{"title":"Hello"}' 'http://127.0.0.1:8698/users/7/articles?draft=true'
# {"id":1,"author":7,"title":"Hello","draft":true}
curl -s --json '{"titel":"Hello"}' -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8698/users/7/articles
# 400
```

## Read one value

`T` is any type that implements `serde::Deserialize`, for example `u64`, `bool`, `String`, `&str`, `Vec<T>` or an enum.

| Method | Reads | Returns |
| --- | --- | --- |
| `req.param::<T>("id")` | a path parameter of the matched route | `Option<T>` |
| `req.query::<T>("page")` | the query string | `Option<T>` |
| `req.header::<T>("user-agent")` | a header, name is case-insensitive | `Option<T>` |
| `req.cookie("theme")` | a cookie | `Option<&Cookie<'static>>`, use `.value()` |
| `req.form::<T>("title").await` | a field of a URL-encoded or multipart form | `Option<T>` |
| `req.form_or_query::<T>("q").await` | the form, then the query string | `Option<T>` |
| `req.query_or_form::<T>("q").await` | the query string, then the form | `Option<T>` |
| `req.file("avatar").await` | an uploaded file, see [Upload files](/guide/topics/upload-file) | `Option<&FilePart>` |

```rust
let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
let page = req.query::<u32>("page").unwrap_or(1);
let agent = req.header::<String>("user-agent");
let theme = req.cookie("theme").map(|cookie| cookie.value().to_owned());
let title = req.form::<String>("title").await;
```

A name that occurs several times, such as `?tag=a&tag=b`, gives the first value for a scalar type and all of them for `Vec<T>`.

## Tell missing from invalid

The methods above return `None` both when the value is missing and when it cannot be converted. Each has a `try_` variant (`try_param`, `try_query`, `try_header`, `try_form`, `try_file`, ...) that returns `Result<T, ParseError>`:

```rust
use salvo::http::ParseError;

let page = match req.try_query::<u32>("page") {
    Ok(page) => page,
    Err(ParseError::NotExist) => 1,
    Err(_) => return Err(StatusError::bad_request().brief("page must be a number").into()),
};
```

| `ParseError` | Cause | Status when returned from a handler |
| --- | --- | --- |
| `NotExist` | no such path parameter, query or form field | 400 |
| `Deserialize` | the value does not convert to `T`; also a missing header with `try_header` | 400 |
| `InvalidContentType` | `parse_json`, `parse_form` or `parse_body` with an unsuitable `Content-Type` | 400 |
| `NotFormData` | `form_data`, `try_form` or `try_file` on a request that is not a form | 400 |
| `SerdeJson` | malformed JSON, or a missing or mistyped member | 400 |
| `PayloadTooLarge` | the body exceeds a size limit, or a form has too many parts | 413 |

`ParseError` has more variants and is `#[non_exhaustive]`. The client sees the fixed text `parse http data failed`, not the details. Converting it into `salvo::Error` with `?` turns every variant into a 500; return `ParseError` itself or map it to your own error type.

## Parse everything into a type

These methods deserialize a whole part of the request with serde and return `ParseResult<T>`, an alias for `Result<T, ParseError>`:

| Method | Reads |
| --- | --- |
| `req.parse_params::<T>()` | all path parameters |
| `req.parse_queries::<T>()` | the query string |
| `req.parse_headers::<T>()` | the headers |
| `req.parse_cookies::<T>()` | the cookies |
| `req.parse_json::<T>().await` | the body; `Content-Type` must be `application/json` or `application/*+json` |
| `req.parse_form::<T>().await` | the body; URL-encoded or multipart |
| `req.parse_body::<T>().await` | JSON or a form, depending on `Content-Type` |
| `req.extract::<T>(depot).await` | several sources, see [Extractors](/guide/concepts/extractors) |

An empty body is read as JSON `null` by `parse_json`, so `parse_json::<Option<T>>()` accepts it. `parse_body` rejects it.

## Read the raw body

`payload()` returns the bytes of the body, whatever its type:

```rust
let body: &[u8] = req.payload().await?;
let size = body.len();
```

To process a large body without holding it in memory, read the frames from `body_mut()`. Call `limit_body` first; it stops the stream after the given number of bytes:

```rust
use futures_util::StreamExt;

req.limit_body(100 * 1024 * 1024);
let mut size = 0;
while let Some(frame) = req.body_mut().next().await {
    if let Ok(chunk) = frame?.into_data() {
        size += chunk.len();
    }
}
```

This needs the crate `futures-util = "0.3"`.

## Limit the body size

At most 64 KiB (65,536 bytes) of a body are read by default. The limit applies to `payload`, JSON, forms and file uploads, and exceeding it gives `ParseError::PayloadTooLarge`. The first one that is set wins:

1. `payload_with_max_size`, `form_data_max_size`, `parse_json_with_max_size` and `parse_body_with_max_size` set it for one call.
2. `SecureMaxSize` as middleware, `req.set_secure_max_size(bytes)` or `req.limit_body(bytes)` set it for one request.
3. `set_global_secure_max_size` changes the default for the process.

```rust
use salvo::http::request::{SecureMaxSize, set_global_secure_max_size};

set_global_secure_max_size(256 * 1024);

let router = Router::with_path("upload")
    .hoop(SecureMaxSize::new(20 * 1024 * 1024))
    .post(upload);
```

`SecureMaxSize` only records the limit for the methods that read the body for you. It does not affect frames read from `body_mut()`. To reject a request by its `Content-Length` before the handler runs, use the [Size limiter](/guide/features/size-limiter).

Multipart forms also have limits on the number of parts (128) and files (32). They too give 413. Change them with `FormLimits`, as middleware or with `req.set_form_limits`:

```rust
use salvo::http::form::FormLimits;

let router = Router::with_path("upload")
    .hoop(FormLimits::new().max_parts(200).max_files(100))
    .post(upload);
```

## Read the body more than once

The network stream can be read only once. What was read is kept, so later calls work:

- `payload()` caches the bytes. JSON and URL-encoded forms are parsed from that cache, so a middleware can parse the body and the handler can parse it again.
- `form_data()` caches the parsed fields and files. A multipart form is parsed straight from the stream, so `payload()` fails after it. Call `payload()` first if you need both; the files are then in memory too.
- After a body exceeded the limit or the connection failed, later calls return an error as well.
- `take_body()` and `body_mut()` drop the caches. After `payload()` the stream is empty; to pass a body on, for example to a proxy, use `take_body_for_forwarding()`, which returns cached bytes.

## Request metadata

| Method | Returns |
| --- | --- |
| `method()`, `uri()`, `version()` | the request line, as types from the `http` crate |
| `scheme()` | `http` or `https`, from the listener; forwarding headers are ignored |
| `matched_path()` | the pattern of the matched route, such as `users/{id}` |
| `params()`, `queries()`, `headers()`, `cookies()` | all values of that kind |
| `content_type()` | `Option<Mime>` |
| `accept()`, `first_accept()` | media types in the `Accept` header, in the order sent, not sorted by `q` |
| `remote_addr()`, `local_addr()` | `&SocketAddr`, a Salvo enum for IPv4, IPv6, Unix sockets and unknown |
| `extensions()`, `extensions_mut()` | typed values attached to the request; use the [Depot](/guide/concepts/depot) for your own data |

```rust
let ip = req.remote_addr().ip();
let wants_json = req.accept().iter().any(|mime| mime.subtype() == "json");
```

`remote_addr()` is the peer of the connection. Behind a reverse proxy that is the proxy. Read `X-Forwarded-For` only if every request passes through a proxy that sets it, because a client can send the header itself.

## Related

- [Extractors](/guide/concepts/extractors)
- [Upload files](/guide/topics/upload-file)
- [Size limiter](/guide/features/size-limiter)
- [Handler](/guide/concepts/handler)
- [Example: extract-data](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/extract-data)
