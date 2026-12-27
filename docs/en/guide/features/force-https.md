---
title: Force HTTPS
description: Redirect plain HTTP requests to HTTPS with ForceHttps, choose the host and port of the redirect, and use it behind a proxy.
---

# Force HTTPS

`ForceHttps` is a middleware that answers requests that arrive over plain HTTP with a redirect to the same path over HTTPS. Use it when the application listens on both an HTTP and an HTTPS address.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["force-https", "rustls"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

[TLS and HTTP/3](/guide/topics/tls-and-http3) shows how to create `certs/cert.pem` and `certs/key.pem` for `localhost`.

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello over HTTPS"
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let router = Router::with_path("{*path}").get(hello);
    let service = Service::new(router).hoop(
        ForceHttps::new()
            .canonical_host("localhost")
            .https_port(5443),
    );

    let keycert = Keycert::new()
        .cert_from_path("certs/cert.pem")?
        .key_from_path("certs/key.pem")?;
    let acceptor = TcpListener::new("127.0.0.1:5443")
        .rustls(RustlsConfig::new(keycert))
        .join(TcpListener::new("127.0.0.1:8698"))
        .try_bind()
        .await?;
    Server::new(acceptor).serve(service).await;
    Ok(())
}
```

```bash
curl -i 'http://localhost:8698/articles?page=2'
# HTTP/1.1 308 Permanent Redirect
# location: https://localhost:5443/articles?page=2
```

In production, listen on ports 443 and 80 and leave out `https_port`.

## Choose the host of the redirect

:::warning
`ForceHttps::new()` alone redirects nothing. It logs one warning and serves the requests over HTTP. Set `canonical_host` or `trust_host_header(true)`.
:::

- `canonical_host("example.com")` sends every request to this host. Use it when the application has one public name.
- `trust_host_header(true)` keeps the host of the request. The client controls the `Host` header, so use this only if a proxy or load balancer checks it.

## Behind a proxy that handles TLS

The scheme is that of the connection to Salvo. Behind such a proxy it is always `http`, and `ForceHttps` would redirect forever. Set the scheme from the header of the proxy first:

```rust
use salvo::http::uri::Scheme;

#[handler]
async fn read_forwarded_proto(req: &mut Request) {
    if req.header::<String>("x-forwarded-proto").as_deref() == Some("https") {
        *req.scheme_mut() = Scheme::HTTPS;
    }
}

let service = Service::new(Router::new().get(hello))
    .hoop(read_forwarded_proto)
    .hoop(ForceHttps::new().canonical_host("example.com"));
```

This is safe only if clients cannot reach the application directly and the proxy overwrites `X-Forwarded-Proto`.

## Exclude some requests

Health checks and ACME HTTP-01 challenges have to be answered over HTTP:

```rust
let force_https = ForceHttps::new()
    .canonical_host("example.com")
    .skipper(|req: &mut Request, _depot: &Depot| {
        let path = req.normalized_path().unwrap_or_default();
        path == "/health" || path.starts_with("/.well-known/acme-challenge/")
    });
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `canonical_host(host)` | none | Host of the redirect |
| `trust_host_header(bool)` | `false` | Use the host of the request if there is no `canonical_host` |
| `https_port(port)` | none | Port of the redirect. Replaces the port in the host, if there is one |
| `skipper(closure)` | none | Requests that are not redirected |

## Behavior

- The status is 308, so clients repeat the request with the same method and body. Path and query are kept.
- The rest of the handler chain is skipped.
- Without `https_port`, the port of the host is kept as it is. With `trust_host_header(true)`, a request to `example.com:8698` is redirected to `https://example.com:8698`, so set `https_port(443)` if the ports differ.
- If the target is not a valid URL, for example because of a broken `Host` header, the response is 400. The request is never served over HTTP.
- Add it to the `Service`, so that it also covers paths without a route. On a `Router` it runs only for requests that match.
- It does not send `Strict-Transport-Security`. Add that header yourself if browsers should skip HTTP on later visits.

## Related

- [TLS and HTTP/3](/guide/topics/tls-and-http3)
- [Middleware](/guide/concepts/middleware)
- [Example: force-https](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/force-https)
