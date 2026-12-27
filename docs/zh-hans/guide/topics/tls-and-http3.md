---
title: TLS 与 HTTP/3
description: 用 rustls、native-tls 或 OpenSSL 提供 HTTPS，重载证书、自动申请证书、校验客户端证书，并启用 HTTP/3。
---

# TLS 与 HTTP/3

Salvo 可以自己终结 TLS。通常选择 `rustls`，HTTP/3 和自动证书也以它为基础。如果应用前面的代理已经处理了 TLS，使用普通 HTTP 即可，不需要本页的内容。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["rustls"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

| Feature | Listener | HTTP 版本 | 客户端证书 | `req.tls_info()` |
| --- | --- | --- | --- | --- |
| `rustls` | `TcpListener::rustls` | 1.1 和 2 | 支持 | 支持 |
| `quinn`（包含 `rustls`） | `QuinnListener` | 3 | 支持 | 支持 |
| `acme` | `TcpListener::acme` | 1.1 和 2，加上 `quinn` 支持 3 | 不支持 | 支持 |
| `openssl` | `TcpListener::openssl` | 1.1 和 2 | 通过 `builder_modifier` | 不支持 |
| `native-tls` | `TcpListener::native_tls` | 1.1 | 不支持 | 不支持 |

## 创建本地测试证书

下面的命令为 `localhost` 生成一个有效期 30 天的自签名证书：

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

## 示例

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

证书文件必须包含完整的证书链，服务器证书放在最前面。两个文件都是 PEM 格式。`Keycert` 的 `cert` 和 `key` 也可以直接接受字节，例如来自 `include_bytes!` 或密钥管理服务的内容。

要把 HTTP 地址的访问者转到 HTTPS，见[强制 HTTPS](/guide/features/force-https)。

## 多个域名

`keycert` 为一个或多个域名添加证书，按客户端请求的服务器名称（SNI）选择：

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

通配符只覆盖一级：`*.example.org` 匹配 `a.example.org`，不匹配 `a.b.example.org`。其他域名使用传给 `new` 的证书；如果写的是 `RustlsConfig::new(None)`，这些域名的握手会失败。

## 重新加载证书

Listener 也接受由配置组成的 Stream。每产生一项，新连接就改用新的证书，不需要重启。这个例子需要 `async-stream` crate。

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

绑定时会等待第一项。之后如果某一项的证书无效，会记录错误并继续使用当前证书。`openssl`、`native_tls` 和 `QuinnListener` 同样接受 Stream。

## 使用 Let's Encrypt 证书

`acme` Feature 会向 ACME 证书机构申请证书，并在服务器运行期间自动续期。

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

域名必须解析到这台机器。默认使用 TLS-ALPN-01 验证域名所有权，只需要 443 端口。

:::warning
务必把 `cache_path` 设为重启后仍然保留的目录。否则证书和账户密钥只保存在内存中，每次启动都会重新申请，很快就会触发 Let's Encrypt 的频率限制而被拒绝。
:::

### 使用测试环境

先用测试环境（staging）的目录地址调试。它的限制宽松得多，但签发的证书不受浏览器信任。

```rust
use salvo::acme::LETS_ENCRYPT_STAGING;

let listener = TcpListener::new("0.0.0.0:443")
    .acme()
    .directory("letsencrypt-staging", LETS_ENCRYPT_STAGING)
    .add_domain("example.com")
    .cache_path("/var/lib/myapp/acme-staging");
```

### 使用 HTTP-01

HTTP-01 在 80 端口响应验证。`http01_challenge` 会把验证用的路由加到一个 Router 上。`bind` 会等待证书签发，所以必须在绑定 TLS Listener 之前先让这个 Router 开始服务：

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

### ACME 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `add_domain(d)`、`domains(list)` | 无，必填 | 要申请证书的域名 |
| `add_contact(c)`、`contacts(list)` | 无 | 账户的联系方式 |
| `cache_path(path)` | 只保存在内存 | 保存证书和账户密钥的目录 |
| `directory(name, url)` | Let's Encrypt 正式环境 | ACME 证书机构的目录地址 |
| `tls_alpn01_challenge()` | 默认选用 | 通过 443 端口验证所有权 |
| `http01_challenge(&mut router)` | | 通过 80 端口验证所有权 |
| `dns01_challenge(solver)` | | 通过 DNS 记录验证所有权 |
| `key_type(KeyType::…)` | `EcdsaP256` | 证书密钥的类型 |
| `renewal_window_ratio(r)` | 三分之一 | 剩余有效期达到这个比例时续期 |
| `check_duration(d)` | 10 分钟 | 检查是否需要续期的间隔 |
| `quinn(address)` | | 同时在该地址提供 HTTP/3，需要最后调用 |

首次申请失败时会记录错误，服务器照常启动，并在后台重试。成功之前，对应域名的 TLS 握手会失败。

## 客户端证书

`client_auth_required_path` 只接受持有指定机构签发的证书的客户端。其他客户端在 TLS 握手时就会失败，不会执行任何 Handler。

```rust
use salvo::conn::rustls::{Keycert, RustlsConfig};

let keycert = Keycert::new()
    .cert_from_path("certs/server.pem")?
    .key_from_path("certs/server.key")?;
let config = RustlsConfig::new(keycert).client_auth_required_path("certs/ca.pem")?;
let acceptor = TcpListener::new("0.0.0.0:8698").rustls(config).try_bind().await?;
```

`client_auth_optional_path` 允许客户端不带证书，由 Handler 决定如何处理；带了无效证书的，握手仍会失败。证书通过 `req.tls_info()` 读取：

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

| `TlsInfo` 的方法 | 返回值 |
| --- | --- |
| `peer_certificates()` | 客户端的证书链，DER 格式，客户端自己的证书在最前面。客户端没有发送证书时为空 |
| `server_name()` | 客户端请求的服务器名称（SNI） |
| `alpn_protocol()` | 协商出的协议，例如 `b"h2"` |

证书有效只说明客户端是谁，不代表它有权做什么。请用证书的 subject 或 subject alternative name 与自己的规则比较，[mtls-rustls 示例](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/mtls-rustls)用 `x509-parser` 读取了这些字段。

## HTTP/3

HTTP/3 运行在 QUIC 之上，使用 UDP。浏览器会先用 TCP 连接，所以要在同一端口上同时提供两者。需要 `features = ["quinn"]`。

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

- 每个响应都会带上 `alt-svc: h3=":8698"; ma=2592000`，告诉客户端可以使用 HTTP/3。如果对外端口不同（例如做了端口映射），用 `server.quinn_mut().auto_alt_svc_header(false)` 关闭它，再自己设置这个响应头。Handler 设置的值会保留。
- 防火墙和容器配置中除了 TCP，还要开放该端口的 UDP。
- 需要重新加载证书时，两个 Listener 各用一个 Stream。
- 如果你的 curl 支持，可以用 `curl --http3-only` 检查。
- [WebTransport](/guide/features/webtransport) 使用同样的 Listener。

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

它链接系统的 OpenSSL 库。`OpensslConfig::builder_modifier` 可以访问 `SslAcceptorBuilder`。

## native-tls

`native-tls` 使用操作系统的 TLS 实现，读取 PKCS #12 文件：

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

## 行为说明

- 没有启用 `tls12` Feature 时，`rustls` 只支持 TLS 1.3。需要接受只支持 TLS 1.2 的客户端时请启用它。`acme`、`proxy` 和 `jwt-auth` 这几个 Feature 也会带来 TLS 1.2 支持。
- 客户端在握手时选择 HTTP/2 或 HTTP/1.1（ALPN）。`RustlsConfig::alpn_protocols` 可以修改提供的协议。
- 握手最多 10 秒，超时后关闭连接。修改方法见 [Server 与 Listener](/guide/concepts/server)。
- `rustls` 默认使用 `aws-lc-rs` 加密库。改用 `ring` 的方法见 [Cargo Feature](/guide/cargo-features)。

## 相关内容

- [强制 HTTPS](/guide/features/force-https)
- [Server 与 Listener](/guide/concepts/server)
- [示例：tls-rustls-reload](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/tls-rustls-reload)
- [示例：hello-h3](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/hello-h3)
