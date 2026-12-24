---
title: Response
description: Set status, headers and cookies, render text, HTML, JSON and redirects, stream a body, and know which calls append and which replace.
---

# Response

`Response` is what Salvo sends back. A handler can return a value that knows how to write itself, or take `res: &mut Response` and set the status, headers and body directly.

## Dependencies

Everything on this page is in the default features. `serde` is only needed for JSON:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::http::cookie::Cookie;
use salvo::prelude::*;
use serde::Serialize;

#[derive(Serialize)]
struct Article {
    id: u64,
    title: String,
}

#[handler]
async fn show_article() -> Json<Article> {
    Json(Article {
        id: 1,
        title: "Hello".to_owned(),
    })
}

#[handler]
async fn create_article(res: &mut Response) -> Result<(), salvo::Error> {
    res.status_code(StatusCode::CREATED);
    res.add_header("location", "/articles/1", true)?;
    res.add_cookie(
        Cookie::build(("last_article", "1"))
            .path("/")
            .http_only(true)
            .build(),
    );
    res.render(Text::Plain("created"));
    Ok(())
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id}").get(show_article));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/articles/1
# {"id":1,"title":"Hello"}
curl -i -X POST http://127.0.0.1:8698/articles
# HTTP/1.1 201 Created
# location: /articles/1
# content-type: text/plain; charset=utf-8
# set-cookie: last_article=1; HttpOnly; Path=/
```

## Render a body

`res.render(value)` accepts every type that implements [`Scribe`](/guide/concepts/writer). Returning the same value from the handler does the same.

| Value | Content-Type |
| --- | --- |
| `&str`, `String` | `text/plain; charset=utf-8` |
| `Text::Html(..)`, `Text::Css(..)`, `Text::Js(..)`, `Text::Xml(..)`, `Text::Csv(..)`, `Text::Json(..)` | the matching type, `charset=utf-8` |
| `Json(value)` | `application/json; charset=utf-8` |
| `Vec<u8>`, `&[u8]`, `Bytes` | `application/octet-stream` |
| `StatusCode` | only sets the status |
| `Redirect` | only sets the status and `Location` |
| `StatusError` | an error page, see [Error pages](/guide/concepts/catcher) |

```rust
res.render(Text::Html("<h1>Hello</h1>"));
```

`Text` also has the variants `Plain`, `Atom`, `Rss` and `Rdf`. `Text::Html` does not escape anything; escape values that come from users or use a [template engine](/guide/topics/use-template-engine).

## Set the status

```rust
res.status_code(StatusCode::ACCEPTED);
res.render_with_status(StatusCode::CREATED, Json(article()));
```

From a return value, use a tuple: `(StatusCode::CREATED, Json(article))`.

Without a status, a response of a matched route is 200. An error status without a body gets an [error page](/guide/concepts/catcher). In a middleware, a 3xx, 4xx or 5xx status skips the remaining handlers, and so does a 2xx status set without calling `call_next`, see [Middleware](/guide/concepts/middleware).

## Set headers

```rust
use salvo::http::HeaderValue;
use salvo::http::header::CACHE_CONTROL;

res.headers_mut()
    .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));

res.add_header("x-request-cost", 12, true)?;
```

The last argument of `add_header` is `overwrite`: `true` replaces existing values, `false` adds another one. It returns `Err` if the name or value is not valid in a header, for example if a value contains a line break.

## Set and remove cookies

```rust
use salvo::http::cookie::time::Duration;
use salvo::http::cookie::{Cookie, SameSite};

res.add_cookie(
    Cookie::build(("theme", "dark"))
        .path("/")
        .secure(true)
        .http_only(true)
        .same_site(SameSite::Lax)
        .max_age(Duration::days(30))
        .build(),
);

res.remove_cookie_with(Cookie::build(("cart", "")).path("/").build());
```

A browser removes a cookie only if path and domain are the same as when it was set. `remove_cookie("cart")` sends neither. Values are percent-encoded. For login state use [Session](/guide/features/session).

## Redirect

| Constructor | Status | Use |
| --- | --- | --- |
| `Redirect::other(uri)` | 303 | after a form submission; the browser continues with GET |
| `Redirect::found(uri)` | 302 | temporary; browsers usually change POST to GET |
| `Redirect::temporary(uri)` | 307 | temporary, keeps method and body |
| `Redirect::permanent(uri)` | 308 | permanent, keeps method and body |
| `Redirect::with_status_code(code, uri)?` | any 3xx | returns `Err` for an invalid target |

The first four panic when the target is not a valid header value. Use `with_status_code` for a target that is not a constant, and accept only local paths from the client:

```rust
fn is_local_path(target: &str) -> bool {
    target.starts_with('/')
        && !target.starts_with("//")
        && !target.contains(|c: char| c == '\\' || c.is_control())
}

#[handler]
async fn after_login(req: &mut Request) -> Result<Redirect, StatusError> {
    let target = req
        .query::<String>("next")
        .filter(|target| is_local_path(target))
        .unwrap_or_else(|| "/".to_owned());
    Redirect::with_status_code(StatusCode::SEE_OTHER, target)
        .map_err(|_| StatusError::bad_request())
}
```

## Append or replace

| Call | Effect on bytes written earlier |
| --- | --- |
| `render` with text or bytes, `write_body(bytes)` | appends |
| `render(Json(..))` | replaces |
| `render(StatusError)`, or returning it as `Err` | discards them |
| `body(value)`, `replace_body(value)`, `stream(..)`, `channel()` | replaces |

:::warning
`render` sets `Content-Type` only if there is none yet. If a middleware has rendered text before the handler renders `Json`, the JSON is sent as `text/plain`. Remove the header first: `res.headers_mut().remove("content-type");`.
:::

`write_body` returns `Err` when the body is a stream.

## Stream a body

`stream` sends the items of a `Stream` as they are produced. It needs a `Stream` implementation, here from `futures-util = "0.3"`, and `bytes = "1"`:

```rust
use std::convert::Infallible;

use bytes::Bytes;
use futures_util::{StreamExt, stream};

#[handler]
async fn export(res: &mut Response) -> Result<(), salvo::Error> {
    res.add_header("content-type", "text/csv; charset=utf-8", true)?;
    let rows = stream::iter(1..=1000)
        .map(|id| Ok::<_, Infallible>(Bytes::from(format!("{id}\n"))));
    res.stream(rows);
    Ok(())
}
```

`channel` returns a sender for a task that produces the body:

```rust
use std::time::Duration;

#[handler]
async fn progress(res: &mut Response) -> Result<(), salvo::Error> {
    res.add_header("content-type", "text/plain; charset=utf-8", true)?;
    let mut sender = res.channel();
    tokio::spawn(async move {
        for step in 1..=3 {
            if sender.send_data(format!("step {step}\n")).await.is_err() {
                return; // The client is gone.
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    });
    Ok(())
}
```

- The body ends when the stream ends or the sender is dropped.
- `send_data` waits when the client reads slowly.
- Neither sets a `Content-Type`.
- The status is sent before the first item. An `Err` in the stream, or `sender.send_error(..)`, can only cut the connection.
- For files use [Send files](/guide/topics/send-file), for events [Server-sent events](/guide/features/sse).

## Change the final response

`after_response_hook` registers a function that sees the response after all handlers and the error page. It runs synchronously, in the order of registration:

```rust
#[handler]
async fn no_store_errors(res: &mut Response) {
    res.after_response_hook(|_req, res| {
        if res.status_code.is_some_and(|code| code.is_client_error()) {
            res.headers_mut()
                .insert("cache-control", "no-store".parse().expect("valid header"));
        }
    });
}
```

A hook can change status, headers and body, but a new error status does not produce an error page anymore.

## Behavior

- `Option<T>` as a return value sends 404 for `None`.
- The body is removed for `HEAD` requests and for the statuses 1xx, 204, 205 and 304.
- `Json` responds with 500 and logs the error if serialization fails.
- `StatusError` also removes headers that describe the old body, such as `Content-Type`, `Content-Length`, `Content-Disposition` and `ETag`.
- `res.status_code` without parentheses is the field, an `Option<StatusCode>`. It is `None` until something sets it.

## Related

- [Writer and Scribe](/guide/concepts/writer)
- [Error pages](/guide/concepts/catcher)
- [Send files](/guide/topics/send-file)
- [Error handling](/guide/topics/handle-error)
- [Example: body-channel](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/body-channel)
