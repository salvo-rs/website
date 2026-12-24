---
title: CORS
description: 允许其他源的网页调用你的 API，包括预检请求、携带凭据、源列表以及运行时判断源。
---

# CORS

只有服务器通过 [CORS](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Guides/CORS) 响应头表示允许，浏览器才会让网页读取其他源的响应。`Cors` 中间件负责添加这些响应头，并回答预检请求。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cors"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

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
`Cors` 要加在 `Service` 上，而不是 `Router` 上。预检是一个 `OPTIONS` 请求，Router 的 hoop 只在路由匹配时才执行，而 `Router::get`、`post` 都不匹配 `OPTIONS`，结果浏览器会得到不带 CORS 响应头的 `405 Method Not Allowed`。
:::

把它作为 Service 的第一个 hoop，这样后面的中间件返回错误时也会带上这些响应头。

## 在运行时判断源

`AllowOrigin::dynamic` 会把 `Origin` 请求头传给一个函数，返回该源表示允许，返回 `None` 表示拒绝。下面的例子允许所有子域名：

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

协议以及域名前面的点也要一起比较：只写 `ends_with("example.com")` 会放行 `https://evil-example.com`。需要查询数据库时使用 `AllowOrigin::dynamic_async`。凭据、请求头、方法、暴露的响应头和缓存时间的设置同样有 `dynamic` 和 `dynamic_async`。

## 允许携带 Cookie

默认情况下，浏览器不发送 Cookie；即使发送了，也不让网页读取响应。要允许这两件事，需要写明具体的源，并调用 `allow_credentials(true)`：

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

网页一侧要使用 `fetch(url, { credentials: 'include' })`。`Any` 不能与凭据同时使用，否则 `into_handler()` 会 panic。

## 让网页读取响应头

脚本默认只能读到少数几个标准响应头，其余的需要列出来：

```rust
use salvo::cors::Cors;

let cors = Cors::new()
    .allow_origin("https://www.example.com")
    .expose_headers(vec!["x-request-id", "x-total-count"]);
```

## 只对部分路由生效

如果 Router 下面的路由接受 `OPTIONS`，把 `Cors` 加在 Router 上也能工作。用一个匹配所有路径的路由就能覆盖全部子路由：

```rust
use salvo::cors::{Any, Cors};
use salvo::handler;

let public_api = Cors::new().allow_origin(Any).into_handler();
let router = Router::with_path("public")
    .hoop(public_api)
    .push(Router::with_path("articles").get(list_articles))
    .push(Router::with_path("{**rest}").options(handler::empty()));
```

不要与 Service 级的 `Cors` 同时使用：外层会直接回答预检，并替换内层的响应头。

## 选项

没有配置的项目一律不允许。

| 方法 | 接受的参数 | 响应头 |
| --- | --- | --- |
| `allow_origin` | 一个源、源的数组或 `Vec`、`Any`、`AllowOrigin` | `Access-Control-Allow-Origin` |
| `allow_methods` | 一个 `Method`、数组或 `Vec`、`Any`、`AllowMethods` | `Access-Control-Allow-Methods` |
| `allow_headers` | 一个名称、`HeaderName` 数组、`Vec`、`Any`、`AllowHeaders` | `Access-Control-Allow-Headers` |
| `allow_credentials` | `bool`、`AllowCredentials` | `Access-Control-Allow-Credentials` |
| `expose_headers` | 与 `allow_headers` 相同 | `Access-Control-Expose-Headers` |
| `max_age` | 秒数或 `Duration` | `Access-Control-Max-Age` |
| `allow_private_network` | `bool`、`AllowPrivateNetwork` | `Access-Control-Allow-Private-Network` |
| `vary` | 请求头名称列表 | `Vary`，默认是 `origin`、`access-control-request-method`、`access-control-request-headers` |

源由协议、主机和非默认端口组成，不含路径：应写 `https://www.example.com`，不能写 `https://www.example.com/`。

`Cors::permissive()` 允许所有源、方法和请求头，但不允许凭据，适合公开的只读 API。`Cors::very_permissive()` 还对所有源允许凭据，任何网站都能以已登录用户的身份操作，只能用于本地试验。

## 行为说明

- 预检是指带有 `Origin` 和 `Access-Control-Request-Method` 的 `OPTIONS` 请求，它总是得到 `204 No Content`，后面的中间件和 Handler 都不会执行。因此不存在的路径也得到同样的回答，身份认证也不会拦住预检。源不被允许时，响应中没有 `Access-Control-*` 响应头。
- 其他 `OPTIONS` 请求按普通请求处理。
- CORS 不会拦截请求。即使源不被允许，Handler 仍会执行，浏览器只是不让网页读取响应。会修改数据的路由要用身份认证和 [CSRF token](/guide/features/csrf) 保护。
- 404 等错误页面同样带有 CORS 响应头。
- Handler 自己设置的 `Access-Control-*` 响应头会被中间件的替换。

## 相关内容

- [中间件](/guide/concepts/middleware)
- [CSRF 防护](/guide/features/csrf)
- [Server 与 Listener](/guide/concepts/server)
- [示例：cors](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/cors)
