---
title: WebTransport
description: Exchange streams and unreliable datagrams with browsers over HTTP/3, including the certificate setup for local development.
---

# WebTransport

[WebTransport](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport_API) opens a session over HTTP/3 in which both sides can create any number of independent streams and send datagrams that may be lost or arrive out of order. Use it when a lost packet must not delay later data, as in games or live media. For ordinary messages, [WebSocket](/guide/features/websocket) is simpler and works over HTTP/1.1.

## Requirements

- The `quinn` feature, a `QuinnListener` and an open **UDP** port. Most reverse proxies do not forward WebTransport, so clients have to reach the server directly.
- A TLS certificate the browser trusts. For local development it can be pinned by its hash, see below.
- A browser with [`WebTransport` support](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport#browser_compatibility). The page must come from HTTPS or `localhost`.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["quinn"] }
tokio = { version = "1", features = ["io-util", "macros", "rt-multi-thread"] }
```

## Create a certificate for development

A browser accepts a self-signed certificate if the page passes its SHA-256 hash, the key is ECDSA and it is valid for at most 14 days:

```bash
mkdir -p certs
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 13 \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -keyout certs/key.pem -out certs/cert.pem
# Hash for the client:
openssl x509 -in certs/cert.pem -outform der | openssl dgst -sha256 -binary | openssl base64
```

In production, use a normal certificate, for example from [ACME](/guide/topics/tls-and-http3); the client then needs no hash.

## Example

The server sends back everything it receives:

```rust
use std::pin::pin;

use salvo::conn::rustls::{Keycert, RustlsConfig};
use salvo::http::Method;
use salvo::prelude::*;
use salvo::proto::quic::BidiStream;
use salvo::proto::webtransport::server::AcceptedBi;
use tokio::io::{AsyncRead, AsyncWrite, AsyncWriteExt};

#[handler]
async fn echo(req: &mut Request) -> Result<(), salvo::Error> {
    if req.method() != Method::CONNECT {
        return Err(StatusError::method_not_allowed().into());
    }
    let session = req.web_transport_mut().await?;
    let session_id = session.session_id();
    let mut datagrams = session.datagram_reader();
    let mut datagram_sender = session.datagram_sender();
    let mut next_stream = pin!(session.incoming().accept_bi());

    loop {
        tokio::select! {
            datagram = datagrams.read_datagram() => {
                // Err: the connection is closed.
                let Ok(datagram) = datagram else { break };
                datagram_sender.send_datagram(datagram.into_payload())?;
            }
            stream = &mut next_stream => {
                match stream {
                    Ok(Some(AcceptedBi::BidiStream(id, stream))) if id == session_id => {
                        let (send, recv) = stream.split();
                        tokio::spawn(copy(recv, send));
                    }
                    Ok(Some(_)) => {}
                    Ok(None) | Err(_) => break,
                }
                next_stream.set(session.incoming().accept_bi());
            }
        }
    }
    Ok(())
}

async fn copy(mut recv: impl AsyncRead + Unpin, mut send: impl AsyncWrite + Unpin) {
    if tokio::io::copy(&mut recv, &mut send).await.is_ok() {
        // Tells the client that the stream is complete.
        let _ = send.shutdown().await;
    }
}

#[tokio::main]
async fn main() {
    let cert = std::fs::read("certs/cert.pem").expect("read certs/cert.pem");
    let key = std::fs::read("certs/key.pem").expect("read certs/key.pem");
    let config = RustlsConfig::new(Keycert::new().cert(cert).key(key));

    // CONNECT has no router method of its own, so use `goal`.
    let router = Router::with_path("echo").goal(echo);

    // HTTP/3 over UDP, and HTTP/1.1 and HTTP/2 over TCP for everything else.
    let tcp = TcpListener::new("127.0.0.1:8698").rustls(config.clone());
    let acceptor = QuinnListener::new(config, "127.0.0.1:8698")
        .join(tcp)
        .bind()
        .await;
    Server::new(acceptor).serve(router).await;
}
```

Run this in a module script or in the console of a page on `http://localhost`:

```js
const hash = 'PASTE THE HASH HERE';
const transport = new WebTransport('https://127.0.0.1:8698/echo', {
  serverCertificateHashes: [
    { algorithm: 'sha-256', value: Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)) },
  ],
});
await transport.ready;

// Reliable and in order: one stream per message.
const stream = await transport.createBidirectionalStream();
const writer = stream.writable.getWriter();
await writer.write(new TextEncoder().encode('hello'));
await writer.close();
console.log(await new Response(stream.readable).text()); // hello

// May be lost or arrive out of order.
await transport.datagrams.writable.getWriter().write(new TextEncoder().encode('ping'));
const { value } = await transport.datagrams.readable.getReader().read();
console.log(new TextDecoder().decode(value)); // ping
```

## Session methods

`req.web_transport_mut()` accepts the session. The session has these methods:

| Method | Use |
| --- | --- |
| `incoming().accept_bi()` | Wait for a two-way stream of the client |
| `incoming().accept_uni()` | Wait for a one-way stream of the client |
| `open_bi()`, `open_uni()` | Open a stream to the client |
| `datagram_reader()`, `datagram_sender()` | Read and send datagrams |
| `session_id()` | Compare with the ID of an accepted stream |

Streams implement `AsyncRead` and `AsyncWrite` of Tokio.

## Behavior

- Everything before `web_transport_mut()` is a normal request. Return an error there to refuse the session, for example if the [`Origin`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Origin) header or a token in the query is wrong; `transport.ready` then rejects.
- The session lasts as long as the handler runs. When the handler returns, the client loses the connection.
- The handler is not told when the client calls `transport.close()`. Reads fail only after the QUIC connection has timed out, about 30 seconds later. Send a message of your own if the server has to react at once.
- Keep the future of a waiting `accept_bi()` across the loop, as the example does. Dropping and recreating it in every `select!` round can lose a stream.
- One session per connection is supported.
- A datagram has to fit into one QUIC packet, roughly 1200 bytes; `transport.datagrams.maxDatagramSize` has the exact limit in the browser.
- `Timeout` would end the session, so do not add it above this route.

## Related

- [TLS and HTTP/3](/guide/topics/tls-and-http3)
- [WebSocket](/guide/features/websocket)
- [Example: webtransport](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/webtransport)
- [Example: webtransport-acme-http01](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/webtransport-acme-http01)
