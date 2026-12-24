---
title: Router
description: Map paths, methods and hosts to handlers with a tree of routers, and look up path syntax, matching order, and 404 and 405 rules.
---

# Router

A `Router` decides which handler answers a request. Each router has filters (a path, a method, a host), middleware, an optional handler and child routers, so an application is a tree of routers.

## Dependencies

Routing is part of the default features:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;

#[handler]
async fn list_users() -> &'static str {
    "all users"
}

#[handler]
async fn create_user() -> (StatusCode, &'static str) {
    (StatusCode::CREATED, "created")
}

#[handler]
async fn show_user(req: &mut Request) -> Result<String, StatusError> {
    let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
    Ok(format!("user {id}"))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("users")
        .get(list_users)
        .post(create_user)
        .push(Router::with_path("{id:num}").get(show_user));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/users/7
# user 7
curl -i -X DELETE http://127.0.0.1:8698/users/7
# HTTP/1.1 405 Method Not Allowed
# allow: GET, HEAD
```

## Path syntax

| Pattern | Matches | Does not match | Parameters |
| --- | --- | --- | --- |
| `users/me` | `/users/me` | `/Users/me` | |
| `users/{id}` | `/users/7`, `/users/ann` | `/users`, `/users/7/posts` | `id` |
| `users/{id:num}` | `/users/7` | `/users/ann`, `/users/-7` | `id`, ASCII digits |
| `commits/{sha:hex}` | `/commits/9fceb02` | `/commits/main` | `sha`, ASCII hexadecimal digits |
| `files/{name}.{ext}` | `/files/a.tar.gz` | `/files/readme` | `name` = `a.tar`, `ext` = `gz` |
| `static/{*path}` | `/static`, `/static/css/site.css` | | `path`, any number of segments |

- A path is split at `/`. Leading, trailing and repeated slashes in a pattern are ignored.
- Matching is case-sensitive.
- A parameter name can appear once in a pattern. If a child router uses a name that a parent already uses, the child's value replaces the parent's.

### Limit the length

`num` and `hex` accept a length, in parentheses or square brackets:

| Constraint | Characters |
| --- | --- |
| `{id:num(4)}` | exactly 4 |
| `{id:num(2..)}` | 2 or more |
| `{id:num(..=6)}` | 1 to 6 |
| `{id:num(2..6)}` | 2 to 5 |
| `{id:num(2..=6)}` | 2 to 6 |

### Regular expressions

`{name|regex}` must match the whole value, so `^` and `$` are not needed. Use a raw string because of the backslashes:

```rust
let router = Router::with_path(r"archive/{year|\d{4}}/{slug|[a-z0-9-]+}").get(show_article);
```

### Several parameters in one segment

Text, `{name}` and `{name|regex}` can be combined inside a segment. Two parameters need text or a regular expression between them, and `num` and `hex` only work when they are the whole segment.

```rust
let router = Router::with_path(r"images/{id}-{width|\d+}x{height|\d+}.{ext|png|webp}").get(show_file);
```

A parameter without a regular expression takes as much as it can and may be empty: `file-{id}.txt` also matches `/file-.txt`.

### Wildcards

A wildcard takes the rest of the path and must come last.

| Pattern | Rest of the path | `/files` | `/files/a` | `/files/a/b` |
| --- | --- | --- | --- | --- |
| `files/{*rest}` or `files/{**rest}` | any number of segments | yes, `""` | yes, `"a"` | yes, `"a/b"` |
| `files/{*+rest}` | at least one segment | no | yes, `"a"` | yes, `"a/b"` |
| `files/{*?rest}` | at most one segment | yes, `""` | yes, `"a"` | no |

The name does not include the stars: read it with `req.param::<String>("rest")`. The value keeps a trailing slash. A regular expression restricts what the wildcard accepts, as in `{*rest|(css|js)/.+}`.

### Register a constraint

`PathFilter::register_wisp_builder` adds a name that can be used like `num`. It applies to the whole process and must run before the routers that use it are created.

```rust
use salvo::routing::PathFilter;
use salvo::routing::filters::CharsWispBuilder;

PathFilter::register_wisp_builder(
    "username",
    CharsWispBuilder::new(|ch| ch.is_ascii_alphanumeric() || ch == '_'),
);
let router = Router::with_path("people/{name:username(3..=20)}").get(show_user);
```

`PathFilter::register_wisp_regex("guid", regex)` does the same with a `regex::Regex`.

### Invalid patterns

`Router::with_path` and `path` do not panic on a pattern they cannot parse. They log an error and the router never matches, so its routes return 404. Use `Router::try_with_path` or `try_path` to get a `Result` instead, for example when patterns come from configuration.

## Build a tree

`push` adds a child. The path of a child is appended to the path of its parent, and middleware added with `hoop` applies to the router and everything below it.

```rust
let users = Router::with_path("users")
    .get(list_users)
    .post(create_user)
    .push(
        Router::with_path("{id:num}")
            .get(show_user)
            .patch(update_user)
            .delete(delete_user),
    );

let router = Router::new()
    .get(home)
    .push(Router::with_path("api").hoop(require_login).push(users));
```

A router without a path adds nothing to the path. Use it to give some routes middleware that others at the same path do not have:

```rust
let router = Router::with_path("articles")
    .push(
        Router::new()
            .get(list_articles)
            .push(Router::with_path("{id}").get(show_article)),
    )
    .push(Router::new().hoop(require_login).post(create_article));
```

`then` runs a closure on the router inside a chain, which keeps conditional routes in place:

```rust
let debug = std::env::var("DEBUG").is_ok();
let router = Router::new().get(home).then(|router| {
    if debug {
        router.push(Router::with_path("debug").get(list_users))
    } else {
        router
    }
});
```

`println!("{router:?}")` prints the tree with its paths, methods and handlers.

## Methods

`get`, `head`, `post`, `put`, `patch`, `delete`, `options` and `query` each add a child router for that method. If one method is given two handlers, the first one wins.

`goal` sets a handler for every method. Children, including those added by `get` and the others, are tried before it, so `Router::with_path("x").get(home).goal(show_file)` uses `show_file` for every method except `GET`.

For any other method, add a filter:

```rust
use salvo::http::Method;
use salvo::routing::filters::MethodFilter;

let purge = Method::from_bytes(b"PURGE")?;
let router = Router::with_path("cache")
    .filter(MethodFilter::new(purge))
    .goal(delete_user);
```

## Matching order

Routers are tried in the order they were added, depth first. The first router that has a handler, whose filters pass and whose path uses up the whole request path, wins. If a branch leads nowhere, matching goes back and tries the next one. There is no ranking by how specific a pattern is, so put literal paths before parameters:

```rust
let router = Router::with_path("users")
    .push(Router::with_path("me").get(home))
    .push(Router::with_path("{id}").get(show_user));
```

In the opposite order `/users/me` would reach `show_user` with `id` set to `me`.

## Read path parameters

Either take the parameter as an argument with the same name, or read it from the request:

```rust
use salvo::extract::PathParam;

#[handler]
async fn show_order(id: PathParam<u64>) -> String {
    format!("order {}", id.into_inner())
}

#[handler]
async fn show_invoice(req: &mut Request) -> Result<String, StatusError> {
    let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
    Ok(format!("invoice {id}"))
}
```

`PathParam` answers 400 if the value is missing or cannot be parsed. `req.param` returns `None` in both cases and `req.try_param` returns an error that tells them apart. Values are percent-decoded.

`req.matched_path()` returns the pattern that matched, without constraints, for example `users/{id}`. It suits metric labels and logs because it does not contain the values. It needs the `matched-path` feature, which is on by default.

## Match on host, port, scheme or anything else

```rust
use salvo::http::uri::Scheme;

let api = Router::with_host("api.example.com").get(list_users);
let admin = Router::with_port(9000).get(home);
let secure = Router::new().scheme(Scheme::HTTPS).get(home);
let beta = Router::with_filter_fn(|req, _state| req.headers().contains_key("x-beta")).get(home);

let router = Router::new().push(api).push(admin).push(secure).push(beta);
```

- `host` compares the whole host name without the port, ignoring case. `port` compares the port in the `Host` header (or HTTP/2 authority), not the port the server listens on; a request without one does not match.
- `scheme` compares the scheme of the connection, so behind a proxy that terminates TLS it is `http`.
- Filters from `salvo::routing::filters` can be combined with `.and()` and `.or()`: `Router::with_filter(filters::get().or(filters::post()))`. `or` and the other combinators come from the `salvo::routing::Filter` trait.

## Requests that match no route

| Situation | Response |
| --- | --- |
| No router matches the path | 404 |
| A router matches the path but has no handler | 404 |
| The path matches, but only for other methods | 405 with an `Allow` header such as `GET, HEAD, POST` |
| The path has a literal backslash, `%00` or percent-encoding that is not UTF-8 | 400 |

- Middleware on these routers does not run. Middleware on the `Service` does, see [Middleware](/guide/concepts/middleware).
- A `HEAD` request that no router accepts is matched again as `GET`. The handler runs, `req.method()` is still `HEAD`, and the body is dropped from the response.
- `OPTIONS` has no automatic answer. For CORS preflight requests, see [CORS](/guide/features/cors).
- The response body comes from the [Catcher](/guide/concepts/catcher).

A wildcard in the last child catches the remaining paths:

```rust
let router = Router::new()
    .push(Router::with_path("users").get(list_users))
    .push(Router::with_path("{*path}").get(show_file));
```

With `goal` instead of `get`, it would also answer requests such as `HEAD /users` and `DELETE /users`.

## Path normalization

The request path is normalized before it is matched. The URI in the request is not changed.

- A trailing slash and repeated slashes are ignored: `/users/` and `//users` match `users`. To redirect to one form, see [Trailing slash](/guide/features/trailing-slash).
- `.` and `..` are resolved, also when they are percent-encoded: `/public/%2e%2e/admin` is routed as `/admin`. With `Service::new(router).reject_dot_segments(true)` such requests get 400 instead.
- `%2F` does not separate segments. `/files/a%2Fb` matches `files/{name}` with `name` set to `a/b`.

:::warning
Because of this, `req.uri().path()` can differ from the path that was routed. In middleware that allows or denies by path, use `req.normalized_path()`.
:::

## Router methods

| Method | Effect |
| --- | --- |
| `Router::new()` | A router that matches any request |
| `path(p)`, `Router::with_path(p)` | Match a path pattern |
| `try_path(p)`, `Router::try_with_path(p)` | The same, returning a `Result` |
| `push(router)` | Add a child at the end |
| `unshift(router)`, `insert(index, router)` | Add a child at the start or at a position |
| `append(&mut routers)` | Move all routers out of a `Vec` into the children |
| `hoop(h)`, `Router::with_hoop(h)` | Add middleware |
| `hoop_when(h, condition)` | Add middleware that runs only if the condition is true |
| `goal(h)` | Set the handler for all methods |
| `get(h)`, `head`, `post`, `put`, `patch`, `delete`, `options`, `query` | Add a handler for one method |
| `host(h)`, `port(p)`, `scheme(s)` | Match the host, port or scheme |
| `filter(f)`, `filter_fn(closure)` | Match with a filter or a closure |
| `then(closure)` | Pass the router through a closure |

## Related

- [Handler](/guide/concepts/handler)
- [Middleware](/guide/concepts/middleware)
- [Router in the API documentation](https://docs.rs/salvo/2.0.0-rc.3/salvo/routing/struct.Router.html)
- [Example: routing](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/routing)
