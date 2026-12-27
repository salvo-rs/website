---
title: Reverse proxy
description: Forward requests to upstream servers over HTTP, HTTPS or a Unix socket with Proxy, including load balancing, path rewriting, client IP headers and WebSocket.
---

# Reverse proxy

`Proxy` is a handler that forwards a request to an upstream server and returns its response. Bodies are streamed in both directions. Use it for an API gateway, to put a development server behind your API, or to add authentication in front of another service.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["proxy"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::prelude::*;

#[tokio::main]
async fn main() {
    let router = Router::with_path("api/{**rest}")
        .goal(Proxy::use_hyper_client("http://127.0.0.1:3000").client_ip_forwarding(true));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

`GET /api/users/1?full=1` is forwarded as `GET http://127.0.0.1:3000/users/1?full=1`. `goal` accepts every method; `get` would only forward `GET` and `HEAD`.

## Choose the path

By default the part matched by the wildcard (`{**rest}`) is appended to the upstream URL, and the query string is kept.

| Route | Upstream | `/api/users` becomes |
| --- | --- | --- |
| `api/{**rest}` | `http://backend` | `http://backend/users` |
| `api/{**rest}` | `http://backend/api` | `http://backend/api/users` |
| `{**rest}` | `http://backend` | `http://backend/api/users` |

Without a wildcard in the route, every request goes to the upstream URL as written. To strip a fixed prefix on a route whose wildcard you need for something else, use `url_path_prefix`. For anything else, compute the path yourself. Reserved characters in it are encoded for you, except `%`: write a literal percent sign as `%25`.

```rust
let files = Proxy::use_hyper_client("http://127.0.0.1:3000").url_path_prefix("/files");

let search = Proxy::use_hyper_client("http://127.0.0.1:3000")
    .url_path_getter(|_req, _depot| Some("/v2/search".to_owned()))
    .url_query_getter(|req, _depot| req.query::<String>("q").map(|q| format!("query={q}")));

let router = Router::new()
    .push(Router::with_path("files/{**rest}").goal(files))
    .push(Router::with_path("search").goal(search));
```

## Choose between several upstreams

A `Vec` or an array of URLs picks one at random for each request. There are no health checks and no retries. For another strategy implement `Upstreams`, which also has access to the request and the depot:

```rust
use std::convert::Infallible;
use std::sync::atomic::{AtomicUsize, Ordering};

use salvo::prelude::*;
use salvo::proxy::Upstreams;

struct RoundRobin {
    servers: [&'static str; 2],
    next: AtomicUsize,
}

impl Upstreams for RoundRobin {
    type Error = Infallible;

    async fn elect(&self, _req: &Request, _depot: &Depot) -> Result<&str, Self::Error> {
        let index = self.next.fetch_add(1, Ordering::Relaxed) % self.servers.len();
        Ok(self.servers[index])
    }
}

fn router() -> Router {
    Router::with_path("{**rest}").goal(Proxy::use_hyper_client(RoundRobin {
        servers: ["http://10.0.0.11:3000", "http://10.0.0.12:3000"],
        next: AtomicUsize::new(0),
    }))
}
```

:::danger
Do not build the upstream URL from a query parameter, header or body. That lets a client reach internal services through your server (SSRF).
:::

## Choose a client

| Constructor | Feature | Upstream |
| --- | --- | --- |
| `Proxy::use_hyper_client(upstreams)` | `proxy` | `http://` and `https://`, HTTP/1.1 and HTTP/2 |
| `Proxy::use_reqwest_client(upstreams)` | `proxy-reqwest` | The same, with the settings of `reqwest::Client` |
| `Proxy::use_unix_sock_tunnel(upstreams)` | `proxy` | A Unix socket, HTTP/1.1 (Unix only) |
| `Proxy::new(upstreams, client)` | `proxy` | A client you configured or your own `Client` implementation |

The hyper client has no timeouts of its own. Use reqwest to set them:

```toml
[dependencies]
reqwest = "0.13"
salvo = { version = "2.0.0-rc.3", features = ["proxy-reqwest"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

```rust
use std::time::Duration;

use salvo::prelude::*;
use salvo::proxy::ReqwestClient;

fn router() -> Router {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .read_timeout(Duration::from_secs(30))
        .build()
        .expect("failed to build the HTTP client");
    Router::with_path("{**rest}").goal(Proxy::new(
        "https://backend.example.com",
        ReqwestClient::new(client),
    ))
}
```

Keep the redirect policy: a `reqwest` client follows redirects by default, while a proxy should pass them to the browser.

For a Unix socket, name the socket file and use any host in the upstream URL. Connecting is limited to 5 seconds and waiting for the response headers to 30 seconds.

```rust
use salvo::proxy::UnixSockClient;

let router = Router::with_path("{**rest}").goal(Proxy::new(
    "http://localhost",
    UnixSockClient::with_socket_path("/run/app.sock"),
));
```

`use_unix_sock_tunnel("http://localhost/run/app.sock")` also works: it takes the path up to `.sock` as the socket and the rest as the request path.

## Host and client address

The upstream receives its own name in `Host`, including the port if it is not the default one. To pass on the name the client used, for example for virtual hosts:

```rust
use salvo::proxy::preserve_original_host_header_getter;

let proxy = Proxy::use_hyper_client("http://127.0.0.1:3000")
    .host_header_getter(preserve_original_host_header_getter)
    .client_ip_forwarding(true);
```

- `client_ip_forwarding(true)` replaces `X-Forwarded-For` with the address of the connected peer. If another proxy stands in front of Salvo, that is the address of the other proxy.
- It is off by default. An `X-Forwarded-For` header sent by the client then reaches the upstream unchanged, so the upstream must not trust it.
- `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Real-IP` and `Forwarded` are never added, removed or checked. If the upstream uses them, set them in a hoop.

## Change headers

Hoops before the proxy can change the request, and code after `call_next` can change the response:

```rust
use salvo::http::header::{HeaderValue, SERVER};
use salvo::prelude::*;

#[handler]
async fn rewrite_headers(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    req.headers_mut()
        .insert("x-forwarded-proto", HeaderValue::from_static("https"));
    ctrl.call_next(req, depot, res).await;
    res.headers_mut().remove(SERVER);
}

fn router() -> Router {
    Router::with_path("{**rest}")
        .hoop(rewrite_headers)
        .goal(Proxy::use_hyper_client("http://127.0.0.1:3000"))
}
```

## WebSocket

Upgrades are forwarded without configuration, by all three clients. The client has to connect with HTTP/1.1, which browsers do for WebSocket.

If the upstream is `https://` and supports HTTP/2, both default clients negotiate HTTP/2, over which the upgrade fails. Connect to it with plain `http://`, or use a client limited to HTTP/1.1:

```rust
use salvo::proxy::ReqwestClient;

let client = reqwest::Client::builder()
    .redirect(reqwest::redirect::Policy::none())
    .http1_only()
    .build()?;
let router = Router::with_path("ws/{**rest}")
    .goal(Proxy::new("https://backend.example.com", ReqwestClient::new(client)));
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `url_path_getter(f)` | wildcard part of the route | Path sent to the upstream. `None` means the upstream URL as written. |
| `url_path_prefix(prefix)` | none | Use the request path without this prefix. Other paths get 400. |
| `url_query_getter(f)` | query of the request | Query sent to the upstream. |
| `host_header_getter(f)` | host and port of the upstream | Value of `Host`. |
| `client_ip_forwarding(bool)` | `false` | Overwrite `X-Forwarded-For` with the peer address. |
| `strip_authorization_header(bool)` | `false` | Do not forward `Authorization`. Turn it on for upstreams that must not see the credentials. |
| `strict_path_normalization(bool)` | `true` | Reject paths that proxy and upstream could read differently. |
| `allow_path_parameters(bool)` | `false` | Accept `;` in paths although strict normalization is on. |

## Behavior

- Status codes: 502 if the upstream cannot be reached or breaks the connection, 504 if the client reports a timeout, 400 if the path is rejected or the upstream URL is invalid. Statuses of the upstream are passed through. Failures are logged at `error` level without the query string.
- With strict path normalization, 400 is returned for an encoded slash or backslash (`%2F`, `%5C`), for double encoding such as `%252F` and for `;`. This keeps clients from bypassing the access rules on your routes. Turn it off only if the upstream needs such paths, for example names that contain `%2F`. `..` is resolved before routing.
- Hop-by-hop headers (`Connection`, `Keep-Alive`, `TE`, `Transfer-Encoding`, `Proxy-Authorization` and others) are removed in both directions. All other headers, including cookies and `Authorization`, are forwarded.
- Requests with `NTLM` or `Negotiate` authentication get 400 from the hyper and reqwest clients, because upstream connections are shared between clients.
- A hoop may read a JSON or text body before the proxy; the body is kept and forwarded. A multipart form that has been parsed cannot be forwarded and gives 400.
- The [Timeout](/guide/features/timeout) middleware limits the wait for the response headers, not the transfer of the body.

## Related

- [WebSocket](/guide/features/websocket)
- [Timeout](/guide/features/timeout)
- [Deployment](/guide/topics/deployment)
- Examples: [proxy-simple](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/proxy-simple), [proxy-websocket](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/proxy-websocket)
