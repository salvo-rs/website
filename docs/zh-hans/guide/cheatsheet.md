---
title: 速查表
description: 一页看完 Salvo 2.0 的常用 API，代码全部经过编译。建议先读这一页，再按需查看细节。
---

# 速查表

大多数应用要用到的内容都在这一页。代码片段默认已经写了 `use salvo::prelude::*;`。如果你是 AI Agent，读完这一页通常就能写出正确的代码，选项和边界情况再看各处链接。

## 项目配置

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["oapi", "affix-state", "cors", "logging", "test"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing-subscriber = "0.3"
```

- Salvo 2.0.0-rc.3 需要 Rust 1.95 或更高版本。一定要写明版本号，不带版本的 `cargo add salvo` 会装成其他版本。
- 路由、JSON、表单、multipart、Cookie、HTTP/1 和 HTTP/2 都在默认 feature 里。每个中间件都是单独的 feature，见 [Cargo Feature](/guide/cargo-features)。
- API 参考：[docs.rs/salvo/2.0.0-rc.3](https://docs.rs/salvo/2.0.0-rc.3/salvo/)。

## 最小的服务器

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

## 路由

```rust
let router = Router::new()
    .hoop(Logger::new())
    .push(
        Router::with_path("users")
            .get(list_users)
            .post(create_user)
            .push(
                Router::with_path("{id}")
                    .get(show_user)
                    .hoop(require_login)
                    .delete(delete_user),
            ),
    )
    .push(Router::with_path("files/{**path}").get(show_file));
```

| 路径 | 匹配 | 读取方式 |
| --- | --- | --- |
| `users/{id}` | 一段路径 | `req.param::<u64>("id")` |
| `users/{id:num}` | 只匹配数字 | `req.param::<u64>("id")` |
| `{id\|[a-z]+}` | 正则表达式 | `req.param::<String>("id")` |
| `{name}.{ext}` | 一段路径中的多个参数 | 各调用一次 `param` |
| `files/{*path}` 或 `{**path}` | 剩余的全部路径，可以为空 | `req.param::<String>("path")` |
| `files/{*+path}` | 剩余的全部路径，不能为空 | `req.param::<String>("path")` |
| `files/{*?path}` | 为空或再多一段 | `req.param::<String>("path")` |

- `hoop` 给一个 Router 及其所有子级添加中间件，与它在链式调用中的位置无关。上例中 `require_login` 同样会保护 `GET /users/{id}`。只想保护部分方法时，把它们放进另一个路径相同的同级 Router。
- `goal` 处理任意方法。`get`、`post`、`put`、`patch`、`delete`、`head`、`options` 和 `query` 会附加方法过滤。
- 更多内容：[Router](/guide/concepts/router)。

## Handler

Handler 可以按任意顺序使用下面这些参数，用不到的直接省略：

```rust
#[handler]
async fn full(req: &mut Request, depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) {
    res.render(Text::Plain("done"));
}
```

返回值可以没有，也可以是任何实现了 `Writer` 的类型：`&'static str`、`String`、`Text`、`Json<T>`、`Redirect`、`StatusCode`、`StatusError`、`Option<T>`，以及两侧都实现了 `Writer` 的 `Result<T, E>`。更多内容：[Handler](/guide/concepts/handler)。

## 读取请求

```rust
let id = req.param::<u64>("id"); // 路径
let page = req.query::<u32>("page"); // 查询参数
let agent = req.header::<String>("user-agent"); // 请求头
let theme = req.cookie("theme").map(|cookie| cookie.value().to_owned());
let name = req.form::<String>("name").await; // 表单字段
let user = req.parse_json::<CreateUser>().await?; // JSON 请求体
```

这些简写方法返回 `Option`。`try_param`、`try_query` 等带 `try_` 的版本会返回解析错误。JSON 和其他请求体默认限制为 64 KB，见 [请求](/guide/concepts/request)。

## 类型化提取

`Extractible` 把来自多个位置的字段收集到一个结构体中，它可以直接作为 Handler 的参数：

```rust
use serde::Deserialize;

#[derive(Deserialize, Extractible, Debug)]
#[salvo(extract(default_source(from = "body")))]
struct UpdateUser {
    #[salvo(extract(source(from = "param")))]
    id: u64,
    name: String,
    email: Option<String>,
}

#[handler]
async fn update_user(user: UpdateUser) -> String {
    format!("{} is now {}", user.id, user.name)
}
```

请求无法解析时，会在 Handler 运行之前返回 `400 Bad Request`。更多内容：[提取器](/guide/concepts/extractors)。

## 写入响应

```rust
use salvo::http::header::{CACHE_CONTROL, HeaderValue};

res.status_code(StatusCode::CREATED);
res.headers_mut()
    .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
res.render(Json(User { id: 1, name: "Ada".into() }));
```

其他响应体：`Text::Html("<h1>Hi</h1>")`、`Redirect::found("/login")`、`res.stream(stream)`、`res.send_file(path, req.headers()).await`。更多内容：[响应](/guide/concepts/response)。

## 错误处理

返回 `Result`。为应用的错误类型实现一次 `Writer`，之后到处都可以用 `?`：

```rust
use salvo::prelude::*;

#[derive(Debug)]
enum AppError {
    NotFound,
    Internal(String),
}

impl Writer for AppError {
    async fn write(self, _req: &mut Request, _depot: &mut Depot, res: &mut Response) {
        let error = match self {
            Self::NotFound => StatusError::not_found().brief("No such user"),
            Self::Internal(reason) => {
                eprintln!("{reason}");
                StatusError::internal_server_error()
            }
        };
        res.render(error);
    }
}

#[handler]
async fn show(req: &mut Request) -> Result<String, AppError> {
    let id = req.param::<u64>("id").ok_or(AppError::NotFound)?;
    Ok(format!("user {id}"))
}
```

启用 `anyhow` 或 `eyre` feature 后，Handler 可以返回 `anyhow::Result` 或 `eyre::Result`，客户端只会看到普通的 500。`ParseError` 直接返回时是 400 或 413，被 `?` 转换成 `salvo::Error` 后会变成 500，所以请把它映射为自己的错误类型。更多内容：[错误处理](/guide/topics/handle-error)。

## 中间件

中间件就是用 `hoop` 挂载的 Handler。`call_next` 之前的代码在请求进入时执行，之后的代码在响应返回时执行：

```rust
use std::time::Instant;

use salvo::prelude::*;

#[handler]
async fn timing(req: &mut Request, depot: &mut Depot, res: &mut Response, ctrl: &mut FlowCtrl) {
    let start = Instant::now();
    ctrl.call_next(req, depot, res).await;
    println!("{} took {:?}", req.uri().path(), start.elapsed());
}

#[handler]
async fn require_login(req: &mut Request, depot: &mut Depot, res: &mut Response) {
    match req.header::<String>("authorization") {
        Some(token) => {
            depot.insert("token", token);
        }
        None => {
            res.render(StatusError::unauthorized());
        }
    }
}
```

- Handler 不调用 `call_next` 时，返回后调用链仍会继续。
- 出现以下情况时跳过剩余的 Handler：响应状态变成 3xx、4xx 或 5xx；某个 Handler 设置了 2xx 状态且没有调用 `call_next` 就返回；调用了 `ctrl.skip_rest()`。
- 更多内容：[中间件](/guide/concepts/middleware)。

## 状态

| 任务 | 代码 |
| --- | --- |
| 共享连接池或配置 | `router.hoop(affix_state::inject(pool))` |
| 在 Handler 中读取 | `depot.get_typed::<PgPool>()`，返回 `Result<&PgPool, _>` |
| 按类型把值传给后面的 Handler | `depot.insert_typed(user)` |
| 按名称传值 | `depot.insert("user", user)`，再用 `depot.get::<User>("user")` 读取 |

更多内容：[Depot](/guide/concepts/depot)、[共享状态](/guide/features/affix-state)。

## OpenAPI

把 `#[handler]` 换成 `#[endpoint]`，参数使用类型化提取器，文档就会从函数签名生成：

```rust
use salvo::oapi::extract::{JsonBody, PathParam, QueryParam};
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, ToSchema)]
struct Article {
    id: u64,
    title: String,
}

/// 查询一篇文章。
#[endpoint(tags("articles"), status_codes(200, 404))]
async fn show_article(
    id: PathParam<u64>,
    lang: QueryParam<String, false>, // false 表示可选
) -> Result<Json<Article>, StatusError> {
    if *id != 1 {
        return Err(StatusError::not_found());
    }
    let lang = lang.into_inner().unwrap_or_else(|| "en".into());
    Ok(Json(Article { id: *id, title: format!("Hello ({lang})") }))
}

/// 创建文章。
#[endpoint(tags("articles"), status_codes(201, 400))]
async fn create_article(article: JsonBody<Article>, res: &mut Response) -> Json<Article> {
    res.status_code(StatusCode::CREATED);
    Json(article.into_inner())
}

fn routes() -> Router {
    let api = Router::with_path("articles")
        .post(create_article)
        .push(Router::with_path("{id}").get(show_article));
    let doc = OpenApi::new("Blog API", "1.0.0").merge_router(&api);
    Router::new()
        .push(api)
        .push(doc.into_router("/api-doc/openapi.json"))
        .push(SwaggerUi::new("/api-doc/openapi.json").into_router("/swagger-ui"))
}
```

更多内容：[OpenAPI](/guide/features/openapi)、[Schema](/guide/features/openapi-schema)。

## 内置中间件

| 需求 | Feature | 入口 |
| --- | --- | --- |
| [日志](/guide/features/logging) | `logging` | `Logger::new()` |
| [CORS](/guide/features/cors) | `cors` | `salvo::cors::Cors` |
| [JWT](/guide/features/jwt-auth) | `jwt-auth` | `JwtAuth` |
| [Basic 认证](/guide/features/basic-auth) | `basic-auth` | `BasicAuth` |
| [Session](/guide/features/session) | `session` | `SessionHandler` |
| [CSRF](/guide/features/csrf) | `csrf` | `salvo::csrf` |
| [限流](/guide/features/rate-limiter) | `rate-limiter` | `salvo::rate_limiter::RateLimiter` |
| [超时](/guide/features/timeout) | `timeout` | `Timeout::new(duration)` |
| [请求体大小](/guide/features/size-limiter) | `size-limiter` | `max_size(bytes)` |
| [并发数](/guide/features/concurrency-limiter) | `concurrency-limiter` | `max_concurrency(n)` |
| [压缩](/guide/features/compression) | `compression` | `Compression::new()` |
| [响应缓存](/guide/features/cache) | `cache` | `salvo::cache::Cache` |
| [静态文件](/guide/features/serve-static) | `serve-static` | `StaticDir::new(["public"])`，挂在 `{*path}` 上 |
| [反向代理](/guide/features/proxy) | `proxy` | `Proxy` |
| [panic 捕获](/guide/features/catch-panic) | `catch-panic` | `CatchPanic::new()` |
| [请求 ID](/guide/features/request-id) | `request-id` | `RequestId::new()` |
| [SSE](/guide/features/sse) | `sse` | `salvo::sse::stream(res, events)` |
| [WebSocket](/guide/features/websocket) | `websocket` | `WebSocketUpgrade::new().upgrade(req, res, f)` |
| [tower](/guide/features/tower-compat) | `tower-compat` | `layer.compat()` |

## 测试

需要 `test` feature，测试不会打开端口：

```rust
use salvo::prelude::*;
use salvo::test::{ResponseExt, TestClient};

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::test]
async fn says_hello() {
    let service = Service::new(Router::new().get(hello));
    let mut res = TestClient::get("http://127.0.0.1:8698/").send(&service).await;
    assert_eq!(res.status_code, Some(StatusCode::OK));
    assert_eq!(res.take_string().await.unwrap(), "Hello World");
}
```

更多内容：[测试](/guide/topics/testing)。

## TLS、HTTP/3 与关闭

- `TcpListener::new(addr).rustls(config)` 需要 `rustls` feature，`.acme()` 需要 `acme`，`QuinnListener` 需要 `quinn`：[TLS 与 HTTP/3](/guide/topics/tls-and-http3)。
- 先取得 `let handle = server.handle();`，再在另一个任务里调用 `handle.stop_graceful(timeout)`：[优雅停机](/guide/topics/graceful-shutdown)。
