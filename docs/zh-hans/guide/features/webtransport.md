---
title: WebTransport
description: 通过 HTTP/3 与浏览器交换数据流和不可靠数据报，并说明本地开发时的证书配置。
---

# WebTransport

[WebTransport](https://developer.mozilla.org/en-US/docs/Web/API/WebTransport_API) 在 HTTP/3 上建立会话，双方可以创建任意数量的独立数据流，也可以发送可能丢失或乱序的数据报。当一个丢失的包不能拖住后面的数据时用它，例如游戏和直播。普通消息用 [WebSocket](/guide/features/websocket) 更简单，而且基于 HTTP/1.1。

## 要求

- `quinn` Feature、`QuinnListener`，以及一个开放的 **UDP** 端口。多数反向代理不转发 WebTransport，所以客户端必须能直接连到服务器。
- 浏览器信任的 TLS 证书。本地开发时可以用哈希指定证书，见下文。
- [支持 `WebTransport`](https://developer.mozilla.org/zh-CN/docs/Web/API/WebTransport#浏览器兼容性) 的浏览器。页面必须来自 HTTPS 或 `localhost`。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["quinn"] }
tokio = { version = "1", features = ["io-util", "macros", "rt-multi-thread"] }
```

## 创建开发证书

自签名证书只要满足三个条件，浏览器就会接受：页面传入它的 SHA-256 哈希，密钥是 ECDSA，有效期不超过 14 天：

```bash
mkdir -p certs
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 13 \
  -subj "/CN=localhost" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1" \
  -keyout certs/key.pem -out certs/cert.pem
# 供客户端使用的哈希：
openssl x509 -in certs/cert.pem -outform der | openssl dgst -sha256 -binary | openssl base64
```

生产环境使用正常的证书，例如通过 [ACME](/guide/topics/tls-and-http3) 获取，客户端也就不需要哈希了。

## 示例

服务器把收到的内容原样发回：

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
                // Err：连接已关闭。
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
        // 告诉客户端这个流已经结束。
        let _ = send.shutdown().await;
    }
}

#[tokio::main]
async fn main() {
    let cert = std::fs::read("certs/cert.pem").expect("read certs/cert.pem");
    let key = std::fs::read("certs/key.pem").expect("read certs/key.pem");
    let config = RustlsConfig::new(Keycert::new().cert(cert).key(key));

    // Router 没有专门对应 CONNECT 的方法，所以用 `goal`。
    let router = Router::with_path("echo").goal(echo);

    // UDP 上是 HTTP/3，其他请求走 TCP 上的 HTTP/1.1 和 HTTP/2。
    let tcp = TcpListener::new("127.0.0.1:8698").rustls(config.clone());
    let acceptor = QuinnListener::new(config, "127.0.0.1:8698")
        .join(tcp)
        .bind()
        .await;
    Server::new(acceptor).serve(router).await;
}
```

在 `http://localhost` 页面的 module 脚本或控制台中运行：

```js
const hash = 'PASTE THE HASH HERE';
const transport = new WebTransport('https://127.0.0.1:8698/echo', {
  serverCertificateHashes: [
    { algorithm: 'sha-256', value: Uint8Array.from(atob(hash), (c) => c.charCodeAt(0)) },
  ],
});
await transport.ready;

// 可靠且有序：每条消息一个流。
const stream = await transport.createBidirectionalStream();
const writer = stream.writable.getWriter();
await writer.write(new TextEncoder().encode('hello'));
await writer.close();
console.log(await new Response(stream.readable).text()); // hello

// 可能丢失或乱序到达。
await transport.datagrams.writable.getWriter().write(new TextEncoder().encode('ping'));
const { value } = await transport.datagrams.readable.getReader().read();
console.log(new TextDecoder().decode(value)); // ping
```

## 会话的方法

`req.web_transport_mut()` 接受会话。会话有这些方法：

| 方法 | 用途 |
| --- | --- |
| `incoming().accept_bi()` | 等待客户端打开的双向流 |
| `incoming().accept_uni()` | 等待客户端打开的单向流 |
| `open_bi()`、`open_uni()` | 向客户端打开流 |
| `datagram_reader()`、`datagram_sender()` | 读取和发送数据报 |
| `session_id()` | 与接收到的流的 ID 比较 |

这些流实现了 Tokio 的 `AsyncRead` 和 `AsyncWrite`。

## 行为说明

- 在 `web_transport_mut()` 之前，它就是一个普通请求。要拒绝会话就在这时返回错误，比如 [`Origin`](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Reference/Headers/Origin) 请求头或查询参数里的 token 不对，`transport.ready` 随即会失败。
- 会话与 Handler 的执行时间一样长。Handler 返回后，客户端的连接就断开了。
- 客户端调用 `transport.close()` 时，Handler 不会得到通知，要等 QUIC 连接超时后读取才会失败，大约是 30 秒。如果服务器需要马上响应，请自己发送一条结束消息。
- 等待中的 `accept_bi()` future 要像示例那样在循环中一直保留。如果在每一轮 `select!` 里丢弃并重新创建，可能会丢失流。
- 每个连接支持一个会话。
- 一个数据报必须放进一个 QUIC 包，大约 1200 字节，浏览器中的 `transport.datagrams.maxDatagramSize` 是准确的上限。
- `Timeout` 会中断会话，不要把它加在这个路由上面。

## 相关内容

- [TLS 与 HTTP/3](/guide/topics/tls-and-http3)
- [WebSocket](/guide/features/websocket)
- [示例：webtransport](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/webtransport)
- [示例：webtransport-acme-http01](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/webtransport-acme-http01)
