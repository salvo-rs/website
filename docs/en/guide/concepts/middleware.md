---
title: Middleware
description: Write middleware as handlers, run code before and after other handlers, stop the chain, and know exactly when Salvo skips the rest.
---

# Middleware

Middleware is a [Handler](/guide/concepts/handler) that is added with `hoop` instead of `get` or `post`. It runs before the handler of the route and can also run code after it, change the response or stop the request.

## Dependencies

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

`log_duration` wraps every route. `require_token` protects `/account` and passes the user on to the handler.

```rust
use std::time::Instant;

use salvo::prelude::*;

#[derive(Clone)]
struct User {
    name: String,
}

#[handler]
async fn log_duration(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    let start = Instant::now();
    ctrl.call_next(req, depot, res).await;
    println!("{} {} took {:?}", req.method(), req.uri().path(), start.elapsed());
}

#[handler]
async fn require_token(req: &mut Request, depot: &mut Depot) -> Result<(), StatusError> {
    match req.header::<String>("authorization").as_deref() {
        Some("Bearer secret") => {
            depot.insert_typed(User {
                name: "Ann".to_owned(),
            });
            Ok(())
        }
        _ => Err(StatusError::unauthorized()),
    }
}

#[handler]
async fn show_account(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot
        .get_typed::<User>()
        .map_err(|_| StatusError::internal_server_error())?;
    Ok(format!("account of {}", user.name))
}

#[handler]
async fn home() -> &'static str {
    "home"
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .hoop(log_duration)
        .get(home)
        .push(
            Router::with_path("account")
                .hoop(require_token)
                .get(show_account),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -i http://127.0.0.1:8698/account
# HTTP/1.1 401 Unauthorized
curl http://127.0.0.1:8698/account -H 'Authorization: Bearer secret'
# account of Ann
```

## Order of execution

For each request Salvo builds one chain: middleware of the `Service`, then of each router from the root to the matched one, in the order the hoops were added, then the handler of the route.

Middleware comes in two forms:

- It returns without calling `call_next`, like `require_token`. The next handler runs automatically after it returns. This is enough for checks and for preparing data.
- It calls `ctrl.call_next(req, depot, res).await`, like `log_duration`. The rest of the chain runs inside that call, and the code after it sees the finished response.

```mermaid
sequenceDiagram
    participant L as log_duration
    participant T as require_token
    participant H as show_account
    L->>T: call_next
    T->>H: returns, chain continues
    H-->>L: call_next returns
```

With two wrapping middleware `a` and `b`, the order is `a` before, `b` before, handler, `b` after, `a` after.

## Where to add middleware

| Call | Runs for |
| --- | --- |
| `Service::new(router).hoop(m)` | Every request, including those that end in 404 or 405 |
| `router.hoop(m)` | Requests that match this router or a router below it, wherever `hoop` is in the chain of calls |
| `handler.hoop(m)` | This handler only |

Each has a `hoop_when` variant that takes a condition. If the condition is false, the middleware is skipped and the chain goes on:

```rust
let service = Service::new(Router::new().get(home)).hoop_when(log_duration, |req, _depot| {
    req.normalized_path().as_deref() != Some("/health")
});
```

## Stop the chain

The handlers that have not run yet are skipped in these cases:

1. The response status is 3xx, 4xx or 5xx. Returning `Err(StatusError)` or `Redirect` from middleware is therefore enough to stop a request.
2. A handler set a 2xx status and returned without calling `call_next`.
3. A handler called `ctrl.skip_rest()` or `ctrl.cease()`.

Writing a body or headers without a status does not stop the chain. To answer from middleware, set a status or call `skip_rest`:

```rust
#[handler]
async fn answer_health_check(req: &mut Request, res: &mut Response, ctrl: &mut FlowCtrl) {
    if req.uri().path() == "/health" {
        res.render("ok");
        ctrl.skip_rest();
    }
}
```

:::warning
Setting a success status "for later" in middleware also ends the request there, with an empty body. To set it and continue, call `ctrl.call_next(req, depot, res).await` after setting the status, or set it once `call_next` has returned.
:::

Skipping only affects handlers that have not started. Middleware that is waiting in `call_next` still runs the code after it, so it also sees error responses.

## FlowCtrl methods

| Method | Effect |
| --- | --- |
| `call_next(req, depot, res).await` | Run the rest of the chain. Returns `false` if there was nothing left to run |
| `skip_rest()` | Skip the handlers that have not run yet |
| `cease()` | The same, and `is_ceased()` becomes `true` |
| `is_ceased()` | Whether `cease` was called. Wrapping middleware can check it after `call_next` to leave the response alone |
| `has_next()` | Whether there are more handlers |
| `is_catching()` | Whether the handler runs inside a [Catcher](/guide/concepts/catcher) |
| `conn()` | The `ConnCtrl` of the connection |

## Change the response

Code after `call_next` can read the status and modify headers:

```rust
use salvo::http::header::{CACHE_CONTROL, HeaderValue};

#[handler]
async fn no_store(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    ctrl.call_next(req, depot, res).await;
    if res.status_code.is_some_and(|status| status.is_success()) {
        res.headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
}
```

`res.status_code` is `Some(200)` at this point if the handler did not set a status. The body of an error response is not there yet: the Catcher writes it after all middleware has finished.

## Configurable middleware

Use a struct when the middleware has settings:

```rust
use std::collections::HashSet;

struct RequireUser {
    names: HashSet<String>,
}

#[handler]
impl RequireUser {
    async fn handle(&self, depot: &mut Depot) -> Result<(), StatusError> {
        match depot.get_typed::<User>() {
            Ok(user) if self.names.contains(&user.name) => Ok(()),
            _ => Err(StatusError::forbidden()),
        }
    }
}

let names = HashSet::from(["Ann".to_owned()]);
let router = Router::with_path("users")
    .hoop(require_token)
    .hoop(RequireUser { names })
    .get(list_users);
```

## Behavior

- Router middleware does not run for requests that match no route. That includes middleware on the root router, so logging, request IDs and CORS usually belong on the `Service`.
- For a request that ends in 404 or 405, the status is already set when `Service` middleware runs. All of it runs, until one changes the status or writes a body.
- Middleware on the `Service` runs after routing. It can read `req.param` and `req.matched_path()`, but changing the URI there does not select another route.
- `FlowCtrl` belongs to one request. Data for later handlers goes into the [Depot](/guide/concepts/depot).

## Related

- [Depot](/guide/concepts/depot)
- [Catcher](/guide/concepts/catcher)
- [Tower compatibility](/guide/features/tower-compat)
- [Example: middleware-add-header](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/middleware-add-header)
