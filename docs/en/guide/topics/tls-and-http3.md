---
title: TLS and HTTP/3
description: Serve HTTPS with rustls, native-tls or OpenSSL, reload certificates, get them from Let's Encrypt, check client certificates, and add HTTP/3.
---

# TLS and HTTP/3

Salvo can terminate TLS itself. The usual choice is `rustls`, which is also the base for HTTP/3 and automatic certificates. If a proxy in front of the application handles TLS, plain HTTP is enough and none of this is needed.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["rustls"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

| Feature | Listener | HTTP versions | Client certificates | `req.tls_info()` |
| --- | --- | --- | --- | --- |
| `rustls` | `TcpListener::rustls` | 1.1 and 2 | yes | yes |
| `quinn` (includes `rustls`) | `QuinnListener` | 3 | yes | yes |
| `acme` | `TcpListener::acme` | 1.1 and 2, 3 with `quinn` | no | yes |
| `openssl` | `TcpListener::openssl` | 1.1 and 2 | with `builder_modifier` | no |
| `native-tls` | `TcpListener::native_tls` | 1.1 | no | no |

## Create a certificate for local tests

This writes a self-signed certificate for `localhost` that is valid for 30 days:

```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 30 \
  -keyout certs/key.pem -out certs/cert.pem -config /dev/stdin <<'EOF'
[req]
prompt = no
distinguished_name = subject
x509_extensions = extensions
[subject]
CN = localhost
[extensions]
subjectAltName = DNS:localhost,IP:127.0.0.1
EOF
```

## Example

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};
use salvo::prelude::*;

#[handler]
async fn hello(req: &mut Request) -> String {
    format!("Hello over {:?}", req.version())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let keycert = Keycert::new()
        .cert_from_path("certs/cert.pem")?
        .key_from_path("certs/key.pem")?;
    let config = RustlsConfig::new(keycert);

    let router = Router::new().get(hello);
    let acceptor = TcpListener::new("127.0.0.1:8698")
        .rustls(config)
        .try_bind()
        .await?;
    Server::new(acceptor).serve(router).await;
    Ok(())
}
```

```bash
curl --cacert certs/cert.pem https://localhost:8698
# Hello over HTTP/2.0
```

The certificate file must contain the whole chain, with the server certificate first. Both files are PEM. `Keycert` also takes the bytes directly with `cert` and `key`, for example from `include_bytes!` or a secret store.

To send visitors of the HTTP address to HTTPS, see [Force HTTPS](/guide/features/force-https).

## Several host names

`keycert` adds a certificate for one or more names. The client's server name (SNI) selects it:

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};

fn load(name: &str) -> std::io::Result<Keycert> {
    Keycert::new()
        .cert_from_path(format!("certs/{name}/cert.pem"))?
        .key_from_path(format!("certs/{name}/key.pem"))
}

let config = RustlsConfig::new(load("default")?)
    .keycert(["example.com", "www.example.com"], load("example.com")?)
    .keycert("*.example.org", load("example.org")?);
```

A wildcard covers one level: `*.example.org` matches `a.example.org` but not `a.b.example.org`. The certificate passed to `new` is used for all other names. With `RustlsConfig::new(None)` the handshake fails for them.

## Reload certificates

A listener also accepts a stream of configurations. Each item replaces the certificate for new connections, without a restart. This example needs the `async-stream` crate.

```rust
use std::time::Duration;

use salvo::conn::rustls::{Keycert, RustlsConfig};

fn load_config() -> std::io::Result<RustlsConfig> {
    let keycert = Keycert::new()
        .cert_from_path("certs/cert.pem")?
        .key_from_path("certs/key.pem")?;
    Ok(RustlsConfig::new(keycert))
}

let first = load_config()?;
let configs = async_stream::stream! {
    yield first;
    loop {
        tokio::time::sleep(Duration::from_secs(3600)).await;
        match load_config() {
            Ok(config) => yield config,
            Err(error) => eprintln!("cannot read the certificate: {error}"),
        }
    }
};
let acceptor = TcpListener::new("0.0.0.0:443").rustls(configs).try_bind().await?;
```

Binding waits for the first item. If a later item has an invalid certificate, the error is logged and the current one stays in use. `openssl`, `native_tls` and `QuinnListener` accept streams in the same way.

## Certificates from Let's Encrypt

The `acme` feature requests certificates from an ACME authority and renews them while the server runs.

```rust
let router = Router::new().get(hello);
let acceptor = TcpListener::new("0.0.0.0:443")
    .acme()
    .add_domain("example.com")
    .add_contact("mailto:admin@example.com")
    .cache_path("/var/lib/myapp/acme")
    .bind()
    .await;
Server::new(acceptor).serve(router).await;
```

The domain must point to this machine. By default ownership is proven with TLS-ALPN-01, which only needs port 443.

:::warning
Always set `cache_path` to a directory that survives restarts. Without it, certificates and the account key are kept in memory, every start orders new ones, and Let's Encrypt soon refuses because of its rate limits.
:::

### Use the staging environment

Test with the staging directory first. It has much higher limits, but browsers do not trust its certificates.

```rust
use salvo::acme::LETS_ENCRYPT_STAGING;

let listener = TcpListener::new("0.0.0.0:443")
    .acme()
    .directory("letsencrypt-staging", LETS_ENCRYPT_STAGING)
    .add_domain("example.com")
    .cache_path("/var/lib/myapp/acme-staging");
```

### Use HTTP-01

HTTP-01 answers the challenge on port 80. `http01_challenge` adds the route to a router, which has to be served before the TLS listener is bound, because `bind` waits for the certificate:

```rust
let mut http_router = Router::new();
let listener = TcpListener::new("0.0.0.0:443")
    .acme()
    .add_domain("example.com")
    .cache_path("/var/lib/myapp/acme")
    .http01_challenge(&mut http_router);

let http = TcpListener::new("0.0.0.0:80").bind().await;
tokio::spawn(Server::new(http).serve(http_router));

let acceptor = listener.bind().await;
Server::new(acceptor).serve(Router::new().get(hello)).await;
```

### ACME options

| Method | Default | Effect |
| --- | --- | --- |
| `add_domain(d)`, `domains(list)` | none, required | Names to request certificates for |
| `add_contact(c)`, `contacts(list)` | none | Contact address of the account |
| `cache_path(path)` | in memory | Directory for certificates and the account key |
| `directory(name, url)` | Let's Encrypt production | Directory URL of the ACME authority |
| `tls_alpn01_challenge()` | selected | Prove ownership on port 443 |
| `http01_challenge(&mut router)` | | Prove ownership on port 80 |
| `dns01_challenge(solver)` | | Prove ownership with a DNS record |
| `key_type(KeyType::…)` | `EcdsaP256` | Type of the certificate key |
| `renewal_window_ratio(r)` | one third | Renew when this part of the lifetime is left |
| `check_duration(d)` | 10 minutes | How often to look for certificates to renew |
| `quinn(address)` | | Also serve HTTP/3 on this address. Call it last |

If the first request fails, the error is logged, the server starts anyway and the request is repeated in the background. Until it succeeds, TLS handshakes for that name fail.

## Client certificates

`client_auth_required_path` accepts only clients with a certificate that is signed by the given authority. Others fail the TLS handshake, so no handler runs for them.

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};

let keycert = Keycert::new()
    .cert_from_path("certs/server.pem")?
    .key_from_path("certs/server.key")?;
let config = RustlsConfig::new(keycert).client_auth_required_path("certs/ca.pem")?;
let acceptor = TcpListener::new("0.0.0.0:8698").rustls(config).try_bind().await?;
```

With `client_auth_optional_path`, clients without a certificate are accepted and the handler decides. An invalid certificate still fails the handshake. `req.tls_info()` gives access to the certificate:

```rust
#[handler]
async fn show_client(req: &mut Request) -> Result<String, StatusError> {
    let certificate = req
        .tls_info()
        .and_then(|tls| tls.peer_certificates().first())
        .ok_or_else(StatusError::unauthorized)?;
    Ok(format!("client certificate of {} bytes", certificate.len()))
}
```

| Method of `TlsInfo` | Returns |
| --- | --- |
| `peer_certificates()` | The client's certificate chain in DER, its own certificate first. Empty if it sent none |
| `server_name()` | The name the client asked for (SNI) |
| `alpn_protocol()` | The negotiated protocol, such as `b"h2"` |

A valid certificate says who the client is, not what it may do. Compare its subject or subject alternative name with your own rules; the [mtls-rustls example](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mtls-rustls) reads them with `x509-parser`.

## HTTP/3

HTTP/3 runs over QUIC, which uses UDP. Browsers connect over TCP first, so serve both on the same port. It needs `features = ["quinn"]`.

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};

let keycert = Keycert::new()
    .cert_from_path("certs/cert.pem")?
    .key_from_path("certs/key.pem")?;
let config = RustlsConfig::new(keycert);

let tcp = TcpListener::new("0.0.0.0:8698").rustls(config.clone());
let acceptor = QuinnListener::new(config, "0.0.0.0:8698")
    .join(tcp)
    .try_bind()
    .await?;
Server::new(acceptor).serve(Router::new().get(hello)).await;
```

- Every response gets the header `alt-svc: h3=":8698"; ma=2592000`, which tells clients that HTTP/3 is available. If the public port differs, for example behind port mapping, turn it off with `server.quinn_mut().auto_alt_svc_header(false)` and set the header yourself. A header set by a handler is kept.
- Open the port for UDP as well as TCP in firewalls and container settings.
- To reload certificates, give each of the two listeners its own stream.
- To check the server, use `curl --http3-only` if your build of curl supports it.
- [WebTransport](/guide/features/webtransport) uses the same listener.

## OpenSSL

```rust
use salvo::conn::openssl::{Keycert, OpensslConfig};

let keycert = Keycert::new()
    .cert_from_path("certs/cert.pem")?
    .key_from_path("certs/key.pem")?;
let acceptor = TcpListener::new("0.0.0.0:8698")
    .openssl(OpensslConfig::new(keycert))
    .try_bind()
    .await?;
```

It links to the OpenSSL library of the system. `OpensslConfig::builder_modifier` gives access to the `SslAcceptorBuilder`.

## native-tls

`native-tls` uses the TLS implementation of the operating system and reads a PKCS #12 file:

```rust
use salvo::conn::native_tls::NativeTlsConfig;

let config = NativeTlsConfig::new()
    .pkcs12_path("certs/identity.p12")
    .password("secret");
let acceptor = TcpListener::new("0.0.0.0:8698")
    .native_tls(config)
    .try_bind()
    .await?;
```

## Behavior

- `rustls` supports only TLS 1.3 unless the `tls12` feature is on. Add it if clients that are limited to TLS 1.2 have to connect. The features `acme`, `proxy` and `jwt-auth` turn on TLS 1.2 support too.
- The client chooses HTTP/2 or HTTP/1.1 during the handshake (ALPN). `RustlsConfig::alpn_protocols` changes the offer.
- A handshake may take 10 seconds, then the connection is closed. [Server and listeners](/guide/concepts/server) describes how to change it.
- `rustls` uses the `aws-lc-rs` cryptography library by default. To use `ring`, see [Cargo features](/guide/cargo-features).

## Related

- [Force HTTPS](/guide/features/force-https)
- [Server and listeners](/guide/concepts/server)
- [Example: tls-rustls-reload](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/tls-rustls-reload)
- [Example: hello-h3](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/hello-h3)
