---
title: 反向代理
description: 用 Proxy 通过 HTTP、HTTPS 或 Unix socket 把请求转发到上游，涵盖负载均衡、路径改写、客户端 IP 和 WebSocket。
---

# 反向代理

`Proxy` 是一个 Handler，把请求转发给上游服务器，再返回它的响应，两个方向的消息体都以流的方式传输。它适合用作 API 网关，把前端开发服务器接到 API 后面，或者给另一个服务加上认证。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["proxy"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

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

`GET /api/users/1?full=1` 会转发为 `GET http://127.0.0.1:3000/users/1?full=1`。`goal` 接受所有方法，而 `get` 只会转发 `GET` 和 `HEAD`。

## 确定转发路径

默认把通配段（`{**rest}`）匹配到的部分接到上游 URL 后面，并保留查询字符串。

| 路由 | 上游 | `/api/users` 转发为 |
| --- | --- | --- |
| `api/{**rest}` | `http://backend` | `http://backend/users` |
| `api/{**rest}` | `http://backend/api` | `http://backend/api/users` |
| `{**rest}` | `http://backend` | `http://backend/api/users` |

如果路由中没有通配段，所有请求都转发到上游 URL 本身。只想去掉固定前缀、而通配段另有用途时，使用 `url_path_prefix`。其他情况可以自己计算路径，其中的保留字符会自动编码，但 `%` 除外：字面的百分号要写成 `%25`。

```rust
let files = Proxy::use_hyper_client("http://127.0.0.1:3000").url_path_prefix("/files");

let search = Proxy::use_hyper_client("http://127.0.0.1:3000")
    .url_path_getter(|_req, _depot| Some("/v2/search".to_owned()))
    .url_query_getter(|req, _depot| req.query::<String>("q").map(|q| format!("query={q}")));

let router = Router::new()
    .push(Router::with_path("files/{**rest}").goal(files))
    .push(Router::with_path("search").goal(search));
```

## 在多个上游之间选择

传入由 URL 组成的 `Vec` 或数组时，每个请求随机选一个，没有健康检查，也不会重试。需要其他策略时请实现 `Upstreams`，它可以访问请求和 Depot：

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
不要用查询参数、请求头或请求体拼出上游 URL，否则客户端可以借助你的服务器访问内部服务（SSRF）。
:::

## 选择客户端

| 构造方式 | Feature | 上游 |
| --- | --- | --- |
| `Proxy::use_hyper_client(upstreams)` | `proxy` | `http://` 和 `https://`，支持 HTTP/1.1 和 HTTP/2 |
| `Proxy::use_reqwest_client(upstreams)` | `proxy-reqwest` | 同上，可以使用 `reqwest::Client` 的各项设置 |
| `Proxy::use_unix_sock_tunnel(upstreams)` | `proxy` | Unix socket，HTTP/1.1（仅限 Unix 系统） |
| `Proxy::new(upstreams, client)` | `proxy` | 自己配置的客户端，或自己的 `Client` 实现 |

hyper 客户端本身没有超时设置。需要超时时请使用 reqwest：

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

请保留重定向策略这一行：`reqwest` 默认会跟随重定向，而代理应该把重定向交给浏览器处理。

转发到 Unix socket 时指定 socket 文件，上游 URL 的主机名可以随意填写。连接最多等待 5 秒，响应头最多等待 30 秒。

```rust
use salvo::proxy::UnixSockClient;

let router = Router::with_path("{**rest}").goal(Proxy::new(
    "http://localhost",
    UnixSockClient::with_socket_path("/run/app.sock"),
));
```

也可以写成 `use_unix_sock_tunnel("http://localhost/run/app.sock")`：到 `.sock` 为止的部分是 socket 路径，其余部分是请求路径。

## Host 与客户端地址

上游收到的 `Host` 是它自己的主机名，端口不是默认端口时会带上端口。如果要传递客户端使用的主机名，例如上游按虚拟主机区分站点：

```rust
use salvo::proxy::preserve_original_host_header_getter;

let proxy = Proxy::use_hyper_client("http://127.0.0.1:3000")
    .host_header_getter(preserve_original_host_header_getter)
    .client_ip_forwarding(true);
```

- `client_ip_forwarding(true)` 会用直接连接方的地址替换 `X-Forwarded-For`。如果 Salvo 前面还有一层代理，得到的就是那层代理的地址。
- 该选项默认关闭。此时客户端自己发送的 `X-Forwarded-For` 会原样到达上游，所以上游不能信任它。
- `X-Forwarded-Proto`、`X-Forwarded-Host`、`X-Real-IP` 和 `Forwarded` 不会被添加、删除或检查。如果上游要用它们，请在 hoop 中设置。

## 修改请求头和响应头

代理之前的 hoop 可以修改请求，`call_next` 之后的代码可以修改响应：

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

三种客户端都会直接转发协议升级，无需配置。客户端必须使用 HTTP/1.1 连接，浏览器建立 WebSocket 时正是如此。

如果上游是 `https://` 且支持 HTTP/2，两个默认客户端都会协商使用 HTTP/2，协议升级会因此失败。请改用 `http://` 连接上游，或使用只支持 HTTP/1.1 的客户端：

```rust
use salvo::proxy::ReqwestClient;

let client = reqwest::Client::builder()
    .redirect(reqwest::redirect::Policy::none())
    .http1_only()
    .build()?;
let router = Router::with_path("ws/{**rest}")
    .goal(Proxy::new("https://backend.example.com", ReqwestClient::new(client)));
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `url_path_getter(f)` | 路由通配段匹配的部分 | 发给上游的路径。返回 `None` 表示使用上游 URL 本身。 |
| `url_path_prefix(prefix)` | 无 | 使用去掉该前缀后的请求路径，其他路径返回 400。 |
| `url_query_getter(f)` | 请求的查询字符串 | 发给上游的查询字符串。 |
| `host_header_getter(f)` | 上游的主机名和端口 | `Host` 的值。 |
| `client_ip_forwarding(bool)` | `false` | 用直接连接方的地址覆盖 `X-Forwarded-For`。 |
| `strip_authorization_header(bool)` | `false` | 不转发 `Authorization`。上游不应看到凭据时请开启。 |
| `strict_path_normalization(bool)` | `true` | 拒绝代理与上游可能解读不一致的路径。 |
| `allow_path_parameters(bool)` | `false` | 在严格模式下仍然允许路径中出现 `;`。 |

## 行为说明

- 状态码：无法连接上游或连接中断时返回 502，客户端报告超时时返回 504，路径被拒绝或上游 URL 无效时返回 400。上游返回的状态码原样传回。失败会以 `error` 级别记录日志，其中不包含查询字符串。
- 严格路径模式下，编码后的斜杠和反斜杠（`%2F`、`%5C`）、`%252F` 这样的双重编码以及 `;` 都会得到 400，以免客户端绕过路由上的访问规则。只有上游确实需要这类路径（例如名称中含有 `%2F`）时才关闭它。`..` 在路由匹配之前就已解析。
- 逐跳头（`Connection`、`Keep-Alive`、`TE`、`Transfer-Encoding`、`Proxy-Authorization` 等）在两个方向上都会去掉。其他头全部转发，包括 Cookie 和 `Authorization`。
- 由于上游连接由多个客户端共用，使用 `NTLM` 或 `Negotiate` 认证的请求会被 hyper 和 reqwest 客户端拒绝，返回 400。
- hoop 可以先读取 JSON 或文本请求体，内容会保留下来继续转发。已经解析过的 multipart 表单无法再转发，返回 400。
- [超时](/guide/features/timeout)中间件只限制等待响应头的时间，不限制消息体的传输时间。

## 相关内容

- [WebSocket](/guide/features/websocket)
- [超时](/guide/features/timeout)
- [部署](/guide/topics/deployment)
- 示例：[proxy-simple](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/proxy-simple)、[proxy-websocket](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/proxy-websocket)
