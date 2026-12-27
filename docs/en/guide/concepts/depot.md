---
title: Depot
description: Pass values such as the current user from middleware to handlers within one request, by type or by name, and read them safely.
---

# Depot

A `Depot` stores values of any type for the duration of one request. Middleware puts a value in, and the handlers that run after it read it.

## Dependencies

`Depot` is part of the core and is in `salvo::prelude`:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

A middleware stores the current user, and an extension trait gives handlers a typed way to read it:

```rust
use salvo::prelude::*;

struct User {
    name: String,
}

fn find_user(token: &str) -> Option<User> {
    (token == "Bearer secret").then(|| User {
        name: "ann".to_owned(),
    })
}

#[handler]
async fn authenticate(req: &mut Request, depot: &mut Depot) -> Result<(), StatusError> {
    let user = req
        .header::<String>("authorization")
        .and_then(|token| find_user(&token))
        .ok_or_else(StatusError::unauthorized)?;
    depot.insert_typed(user);
    Ok(())
}

trait CurrentUser {
    fn current_user(&self) -> Result<&User, StatusError>;
}

impl CurrentUser for Depot {
    fn current_user(&self) -> Result<&User, StatusError> {
        self.get_typed::<User>()
            .map_err(|_| StatusError::unauthorized())
    }
}

#[handler]
async fn show_profile(depot: &mut Depot) -> Result<String, StatusError> {
    let user = depot.current_user()?;
    Ok(format!("Hello, {}", user.name))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("profile")
        .hoop(authenticate)
        .get(show_profile);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -H 'Authorization: Bearer secret' http://127.0.0.1:8698/profile
# Hello, ann
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8698/profile
# 401
```

`Err(StatusError)` in the middleware ends the request, so `show_profile` runs only for a known user. The second check in `current_user` covers a route that lacks the middleware.

## Store by type or by name

Use the type when there is one value of that type. Use a name when there are several, or when the value is a common type such as `String`:

```rust
depot.insert_typed(User {
    name: "ann".to_owned(),
});
depot.insert("tenant", "acme".to_owned());

let name = depot.get_typed::<User>().map(|user| user.name.as_str());
let tenant = depot.get::<String>("tenant").map(String::as_str);
```

The two kinds are separate: a value stored with `insert_typed` cannot be read with `get`, and the reverse.

## Change or take a value

```rust
if let Ok(user) = depot.get_typed_mut::<User>() {
    user.name.push_str(" (admin)");
}

if let Ok(user) = depot.remove_typed::<User>() {
    let name: String = user.name;
}

let tenant: Option<String> = depot
    .remove("tenant")
    .and_then(|value| value.downcast::<String>().ok())
    .map(|value| *value);
```

Taking a value out gives you ownership without `Clone`.

## Methods

| By type | By name | Returns |
| --- | --- | --- |
| `insert_typed(value)` | `insert(name, value)` | `&mut Depot`; replaces an existing value |
| `get_typed::<T>()` | `get::<T>(name)` | `Result<&T, Option<&Box<dyn Any + Send + Sync>>>` |
| `get_typed_mut::<T>()` | `get_mut::<T>(name)` | `Result<&mut T, Option<&mut Box<dyn Any + Send + Sync>>>` |
| `remove_typed::<T>()` | | `Result<T, Option<Box<dyn Any + Send + Sync>>>` |
| | `remove(name)` | `Option<Box<dyn Any + Send + Sync>>`, needs `downcast` |
| `contains_typed::<T>()` | `contains_key(name)` | `bool` |

The `Err` tells the two failures apart: `Err(None)` means there is no such value, `Err(Some(value))` means the name holds a value of another type. The error type does not implement `std::error::Error`, so convert it before using `?`, for example with `.map_err(|_| StatusError::internal_server_error())`.

## Behavior

- Every request has its own Depot. It exists from the first middleware to the [Catcher](/guide/concepts/catcher) and is dropped when the response is ready, so nothing carries over to the next request on the same connection.
- Values must be `Send + Sync + 'static`. To use one in a spawned task or in a streaming body, clone it or take it out.
- Types must match exactly. `insert("n", 1)` stores an `i32` that `get::<i64>("n")` does not find; `insert("s", "a")` stores a `&'static str`, not a `String`; `Arc<User>` is not found as `User`.
- Values stored by name can also be read by an [extractor](/guide/concepts/extractors) with `source(from = "depot")`.

## Share state between requests

The Depot starts empty for each request. To make a database pool or configuration available everywhere, use [`affix_state`](/guide/features/affix-state), a middleware that puts a clone of the value into every Depot.

## Values set by Salvo's middleware

Several features store their results in the Depot and add methods to read them. The traits are in `salvo::prelude`:

| Feature | Trait | Methods |
| --- | --- | --- |
| [`basic-auth`](/guide/features/basic-auth) | `BasicAuthDepotExt` | `basic_auth_username()` |
| [`jwt-auth`](/guide/features/jwt-auth) | `JwtAuthDepotExt` | `jwt_auth_state()`, `jwt_auth_data::<C>()`, `jwt_auth_token()` |
| [`session`](/guide/features/session) | `SessionDepotExt` | `session()`, `session_mut()` |
| [`csrf`](/guide/features/csrf) | `CsrfDepotExt` | `csrf_token()` |

## Related

- [Shared state](/guide/features/affix-state)
- [Middleware](/guide/concepts/middleware)
- [Extractors](/guide/concepts/extractors)
- [Example: use-depot](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/use-depot)
