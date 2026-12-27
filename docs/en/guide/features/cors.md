---
title: CORS
description: Let web pages from other origins call your API, including preflight requests, credentials, origin lists and origins decided at runtime.
---

# CORS

Browsers let a page read responses from another origin only if that server allows it with [CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS) headers. The `Cors` middleware adds them and answers preflight requests.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cors"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use std::time::Duration;

use salvo::cors::Cors;
use salvo::http::Method;
use salvo::http::header::{AUTHORIZATION, CONTENT_TYPE};
use salvo::prelude::*;

#[handler]
async fn list_articles() -> &'static str {
    "[]"
}

#[tokio::main]
async fn main() {
    let cors = Cors::new()
        .allow_origin(["https://www.example.com", "http://localhost:3000"])
        .allow_methods([Method::GET, Method::POST, Method::DELETE])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE])
        .max_age(Duration::from_secs(3600))
        .into_handler();

    let router = Router::with_path("articles").get(list_articles);
    let service = Service::new(router).hoop(cors);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl -i -X OPTIONS http://127.0.0.1:8698/articles \
  -H 'Origin: http://localhost:3000' -H 'Access-Control-Request-Method: GET'
# HTTP/1.1 204 No Content
# access-control-allow-origin: http://localhost:3000
# access-control-allow-methods: GET,POST,DELETE
# access-control-allow-headers: authorization,content-type
# access-control-max-age: 3600
```

:::warning
Add `Cors` to the `Service`, not to a `Router`. A preflight is an `OPTIONS` request. The hoops of a router run only if a route matches, and `Router::get` or `post` do not match `OPTIONS`, so the browser would get `405 Method Not Allowed` without CORS headers.
:::

Make it the first hoop of the service, so that errors produced by later middleware carry the headers too.

## Decide the origin at runtime

`AllowOrigin::dynamic` calls a function with the `Origin` header. Return the origin to allow it and `None` to refuse. This allows all subdomains:

```rust
use salvo::cors::{AllowOrigin, Cors};
use salvo::http::HeaderValue;

let cors = Cors::new().allow_origin(AllowOrigin::dynamic(
    |origin: Option<&HeaderValue>, _req: &Request, _depot: &Depot| {
        let origin = origin?;
        let host = origin.to_str().ok()?.strip_prefix("https://")?;
        host.ends_with(".example.com").then(|| origin.clone())
    },
));
```

Compare the scheme and the dot before the domain as well: `ends_with("example.com")` alone would allow `https://evil-example.com`. For a lookup in a database, use `AllowOrigin::dynamic_async`. The settings for credentials, headers, methods, exposed headers and maximum age have `dynamic` and `dynamic_async` as well.

## Allow cookies

By default the browser neither sends cookies nor lets the page read the response when it does. To allow both, name the origins and call `allow_credentials(true)`:

```rust
use salvo::cors::Cors;
use salvo::http::Method;

let cors = Cors::new()
    .allow_origin("https://www.example.com")
    .allow_methods([Method::GET, Method::POST])
    .allow_headers("content-type")
    .allow_credentials(true)
    .into_handler();
```

The page has to use `fetch(url, { credentials: 'include' })`. `Any` cannot be combined with credentials: `into_handler()` panics.

## Let the page read response headers

Scripts see only a few standard response headers. List the others:

```rust
use salvo::cors::Cors;

let cors = Cors::new()
    .allow_origin("https://www.example.com")
    .expose_headers(vec!["x-request-id", "x-total-count"]);
```

## Use a policy for some routes only

A router-level `Cors` works if the routes below it accept `OPTIONS`. A catch-all route does that for all of them:

```rust
use salvo::cors::{Any, Cors};
use salvo::handler;

let public_api = Cors::new().allow_origin(Any).into_handler();
let router = Router::with_path("public")
    .hoop(public_api)
    .push(Router::with_path("articles").get(list_articles))
    .push(Router::with_path("{**rest}").options(handler::empty()));
```

Do not combine it with a service-level `Cors`: the outer one answers the preflight and replaces the headers of the inner one.

## Options

Nothing is allowed until you configure it.

| Method | Accepts | Header |
| --- | --- | --- |
| `allow_origin` | One origin, an array or `Vec` of origins, `Any`, `AllowOrigin` | `Access-Control-Allow-Origin` |
| `allow_methods` | A `Method`, an array or `Vec`, `Any`, `AllowMethods` | `Access-Control-Allow-Methods` |
| `allow_headers` | A name, an array of `HeaderName`, a `Vec`, `Any`, `AllowHeaders` | `Access-Control-Allow-Headers` |
| `allow_credentials` | `bool`, `AllowCredentials` | `Access-Control-Allow-Credentials` |
| `expose_headers` | As `allow_headers` | `Access-Control-Expose-Headers` |
| `max_age` | Seconds or a `Duration` | `Access-Control-Max-Age` |
| `allow_private_network` | `bool`, `AllowPrivateNetwork` | `Access-Control-Allow-Private-Network` |
| `vary` | A list of header names | `Vary`; the default is `origin`, `access-control-request-method`, `access-control-request-headers` |

An origin has a scheme and, if it is not the default one, a port, but no path: `https://www.example.com`, not `https://www.example.com/`.

`Cors::permissive()` allows every origin, method and header without credentials, which suits public read-only APIs. `Cors::very_permissive()` also allows credentials for every origin, so any website could act as the logged-in user; it is for local experiments only.

## Behavior

- A preflight, meaning `OPTIONS` with `Origin` and `Access-Control-Request-Method`, is always answered with `204 No Content`. The rest of the chain does not run, so the answer is the same for paths that do not exist, and authentication does not get in the way. For an origin that is not allowed, the response has no `Access-Control-*` headers.
- Other `OPTIONS` requests are handled like any request.
- CORS does not block requests. The handler also runs for origins that are not allowed; the browser only keeps the page from reading the response. Protect routes that change data with authentication and [CSRF tokens](/guide/features/csrf).
- Error pages such as 404 have the CORS headers too.
- `Access-Control-*` headers set by a handler are replaced by those of the middleware.

## Related

- [Middleware](/guide/concepts/middleware)
- [CSRF protection](/guide/features/csrf)
- [Server](/guide/concepts/server)
- [Example: cors](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/cors)
