---
title: 强制 HTTPS
description: 用 ForceHttps 把 HTTP 请求重定向到 HTTPS，指定重定向的主机和端口，并在代理后面正确使用。
---

# 强制 HTTPS

`ForceHttps` 是一个中间件，把通过普通 HTTP 到达的请求重定向到同一路径的 HTTPS 地址。应用同时监听 HTTP 和 HTTPS 地址时使用它。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["force-https", "rustls"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

为 `localhost` 创建 `certs/cert.pem` 和 `certs/key.pem` 的方法见 [TLS 与 HTTP/3](/guide/topics/tls-and-http3)。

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

生产环境监听 443 和 80 端口，不需要设置 `https_port`。

## 指定重定向的主机

:::warning
只写 `ForceHttps::new()` 不会重定向任何请求，它会记录一条警告，并照常通过 HTTP 处理请求。必须设置 `canonical_host` 或 `trust_host_header(true)`。
:::

- `canonical_host("example.com")` 把所有请求重定向到这个主机，适合只有一个公开域名的应用。
- `trust_host_header(true)` 沿用请求中的主机。`Host` 请求头由客户端控制，只有代理或负载均衡会校验它时才能使用。

## 在处理 TLS 的代理后面使用

这里判断的是到达 Salvo 的那段连接的协议。在这类代理后面它始终是 `http`，`ForceHttps` 会造成无限重定向。需要先根据代理设置的请求头修改协议：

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

只有客户端无法直接访问应用，并且代理会覆盖 `X-Forwarded-Proto` 时，这样做才是安全的。

## 排除部分请求

健康检查和 ACME HTTP-01 验证必须通过 HTTP 响应：

```rust
let force_https = ForceHttps::new()
    .canonical_host("example.com")
    .skipper(|req: &mut Request, _depot: &Depot| {
        let path = req.normalized_path().unwrap_or_default();
        path == "/health" || path.starts_with("/.well-known/acme-challenge/")
    });
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `canonical_host(host)` | 无 | 重定向使用的主机 |
| `trust_host_header(bool)` | `false` | 没有设置 `canonical_host` 时，使用请求中的主机 |
| `https_port(port)` | 无 | 重定向使用的端口。主机中已有端口时会替换它 |
| `skipper(closure)` | 无 | 不需要重定向的请求 |

## 行为说明

- 状态码是 308，客户端会用同样的方法和请求体重新发送请求。路径和查询参数保持不变。
- 后续的 Handler 会被跳过。
- 没有设置 `https_port` 时，主机中的端口保持原样。使用 `trust_host_header(true)` 时，对 `example.com:8698` 的请求会重定向到 `https://example.com:8698`；两个端口不同时请设置 `https_port(443)`。
- 目标地址不合法时（例如 `Host` 请求头损坏）返回 400，绝不会改为通过 HTTP 处理请求。
- 请加在 `Service` 上，这样没有对应路由的路径也会重定向。加在 `Router` 上时，只对匹配到的请求执行。
- 它不会发送 `Strict-Transport-Security`。如果希望浏览器以后直接使用 HTTPS，请自行添加这个响应头。

## 相关内容

- [TLS 与 HTTP/3](/guide/topics/tls-and-http3)
- [中间件](/guide/concepts/middleware)
- [示例：force-https](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/force-https)
