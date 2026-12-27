---
title: Error pages
description: Replace the default error pages with a Catcher, add a custom 404, return all errors as JSON, and control how much detail clients see.
---

# Error pages

When a request ends with a 4xx or 5xx status and no body, Salvo writes an error page in the format the client asks for. A `Catcher` on the `Service` replaces or extends that page.

## Dependencies

The default pages come from the default features `catcher-html`, `catcher-json` and `catcher-xml`:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

A custom page for 404. All other errors keep the default page:

```rust
use salvo::catcher::Catcher;
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[handler]
async fn not_found(res: &mut Response, ctrl: &mut FlowCtrl) {
    if res.status_code == Some(StatusCode::NOT_FOUND) {
        res.render(Text::Html("<h1>There is nothing here</h1>"));
        ctrl.skip_rest();
    }
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);
    let service = Service::new(router).catcher(Catcher::default().hoop(not_found));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl -i http://127.0.0.1:8698/missing
# HTTP/1.1 404 Not Found
# content-type: text/html; charset=utf-8
#
# <h1>There is nothing here</h1>
```

Pass the `Service` to `serve`, not the router. `skip_rest` keeps later handlers of the Catcher from running.

## When a Catcher runs

It runs once, after all middleware and handlers, if the final status is 4xx or 5xx and the body is empty or was set by a `StatusError`. This includes errors that no handler produced: 404 for an unknown path, 405 for a wrong method and 400 for a malformed path.

A response with a body of its own is sent unchanged:

```rust
#[handler]
async fn no_page(res: &mut Response) {
    res.status_code(StatusCode::NOT_FOUND);
    res.render("sent as it is"); // The Catcher does not run.
}
```

## Return every error as JSON

`Catcher::new` takes the handler that writes the body, called the goal. The error, if there is one, is in `res.body`:

```rust
use salvo::catcher::Catcher;
use salvo::http::ResBody;
use serde::Serialize;

#[derive(Serialize)]
struct ErrorBody {
    status: u16,
    message: String,
}

#[handler]
async fn json_error(res: &mut Response) {
    let status = res.status_code.unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let message = match &res.body {
        ResBody::Error(error) => error.brief.clone(),
        _ => status.canonical_reason().unwrap_or("Error").to_owned(),
    };
    res.render(Json(ErrorBody {
        status: status.as_u16(),
        message,
    }));
}

let service = Service::new(router()).catcher(Catcher::new(json_error));
```

This needs `serde` with the feature `derive`. For the standard format `application/problem+json` use `ProblemGoal`, see [Error handling](/guide/topics/handle-error).

## Use another page for some paths

`hoop_when` adds a handler with a condition on the request:

```rust
use salvo::catcher::Catcher;

let catcher = Catcher::default()
    .hoop_when(not_found, |req, _depot| !req.uri().path().starts_with("/api/"));
let service = Service::new(router()).catcher(catcher);
```

A `Service` has one Catcher; a second call of `catcher` replaces the first. Routers cannot have their own.

## Default pages

The format follows the `Accept` header, with its `q` values:

| `Accept` | Format | Feature |
| --- | --- | --- |
| `text/html`, `*/*`, none, or a type not listed here | HTML | `catcher-html` |
| `application/json`, `application/*` | JSON | `catcher-json` |
| `application/xml`, `text/xml` | XML | `catcher-xml` |
| `text/plain` | plain text | always available |

```bash
curl -H 'Accept: application/json' http://127.0.0.1:8698/missing
# {"error":{"code":404,"name":"Not Found","brief":"The requested resource could not be found."}}
```

Without `catcher-html` the fallback is plain text. The response has `Vary: accept`. Text in the HTML page is escaped. To change the link at the bottom of the HTML page, pass your own HTML:

```rust
use salvo::catcher::{Catcher, DefaultGoal};

let goal = DefaultGoal::with_footer("<a href=\"/\">Back to the start page</a>");
let service = Service::new(router()).catcher(Catcher::new(goal));
```

## Show details during development

A `StatusError` has a `brief`, which is always shown, and an optional `detail` and `cause`, which the default pages hide. The environment variable `SALVO_STATUS_ERROR` reveals them:

```bash
SALVO_STATUS_ERROR=force_detail,force_cause cargo run
```

| Value | Effect |
| --- | --- |
| `force_detail`, `force_cause` | show it |
| `debug_detail`, `debug_cause` | show it in builds with debug assertions |
| `never_detail`, `never_cause` | hide it, also when another value would show it |

Separate several values with commas. The variable is read once, at the first error.

:::warning
A cause often contains SQL, file paths or addresses. Do not set `force_cause` on a public server.
:::

## Behavior

- Handlers run in the order they were added, then the goal. Unlike in a router, an error status does not stop the chain.
- `DefaultGoal` writes only if there is still no body, so a handler that rendered something keeps its output even without `skip_rest`.
- The [Depot](/guide/concepts/depot) of the request is available, so a page can use values set by middleware.
- The page is written after all middleware has finished, so code after `call_next` does not see it. To change the final response, use `res.after_response_hook`, see [Response](/guide/concepts/response).
- A panic is not an error status. Without [`CatchPanic`](/guide/features/catch-panic) the client gets no response at all.

## Related

- [Error handling](/guide/topics/handle-error)
- [Catch panics](/guide/features/catch-panic)
- [Response](/guide/concepts/response)
- [Example: custom-error-page](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/custom-error-page)
