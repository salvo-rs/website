---
title: 简介
description: Salvo 是什么、应用长什么样、包含哪些功能，以及本文档对应的 Salvo 与 Rust 版本。
---

# 简介

Salvo 是一个 Rust Web 框架，支持 HTTP/1.1、HTTP/2 和 HTTP/3，内置路由、请求解析、中间件和 OpenAPI 支持，基于 Tokio 和 hyper 构建。应用由普通的异步函数组成，用一棵 Router 树连接起来。

本文档对应 **Salvo 2.0.0-rc.3**。这是一个候选版本，需要 Rust 1.95 或更高版本。Cargo 不会自动选择候选版本，请在 `Cargo.toml` 中写明版本号。

## 一个小型应用

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["logging"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
tracing-subscriber = "0.3"
```

```rust
use salvo::extract::PathParam;
use salvo::prelude::*;
use serde::Serialize;

#[derive(Serialize)]
struct User {
    id: u64,
    name: String,
}

#[handler]
async fn show_user(id: PathParam<u64>) -> Result<Json<User>, StatusError> {
    match id.into_inner() {
        1 => Ok(Json(User {
            id: 1,
            name: "Ann".to_owned(),
        })),
        _ => Err(StatusError::not_found().brief("no such user")),
    }
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();

    let router = Router::with_path("users/{id:num}").get(show_user);
    let service = Service::new(router).hoop(Logger::new());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl http://127.0.0.1:8698/users/1
# {"id":1,"name":"Ann"}
```

`show_user` 是一个 Handler，参数来自路径，返回值就是响应。`Logger` 是中间件，中间件同样是 Handler。

## 包含的功能

| 类别 | 页面 |
| --- | --- |
| 基础 | [Router](/guide/concepts/router)、[Handler](/guide/concepts/handler)、[中间件](/guide/concepts/middleware)、[请求](/guide/concepts/request)、[响应](/guide/concepts/response)、[Server 与 Listener](/guide/concepts/server) |
| 输入与输出 | [提取器](/guide/concepts/extractors)、[Writer](/guide/concepts/writer)、[错误处理](/guide/topics/handle-error)、[上传文件](/guide/topics/upload-file)、[静态文件](/guide/features/serve-static) |
| API 描述 | [OpenAPI](/guide/features/openapi)，支持 Swagger UI、Scalar、RapiDoc 和 ReDoc |
| 安全 | [JWT](/guide/features/jwt-auth)、[Basic Auth](/guide/features/basic-auth)、[Session](/guide/features/session)、[CSRF](/guide/features/csrf)、[CORS](/guide/features/cors)、[限流](/guide/features/rate-limiter) |
| 实时通信 | [WebSocket](/guide/features/websocket)、[SSE](/guide/features/sse)、[WebTransport](/guide/features/webtransport) |
| 传输 | [TLS、HTTP/3 与 ACME 证书](/guide/topics/tls-and-http3)、[压缩](/guide/features/compression)、[缓存](/guide/features/cache)、[代理](/guide/features/proxy) |
| 运维 | [日志](/guide/features/logging)、[OpenTelemetry](/guide/features/open-telemetry)、[优雅停机](/guide/topics/graceful-shutdown)、[测试](/guide/topics/testing)、[部署](/guide/topics/deployment) |

其中大部分是默认关闭的 Cargo Feature。[Cargo Feature](/guide/cargo-features) 列出了每个类型属于哪个 Feature。

## 适用场景

- 运行在 Tokio 上的 JSON API、服务端渲染网站、文件服务器、代理和实时应用。
- 需要自己处理 TLS、证书或 HTTP/3，前面不放代理的服务。
- 希望路由、文档、认证和限流来自同一个 crate、使用同一个版本号的项目。

Salvo 不包含数据库层和模板引擎，可以搭配你选择的 crate 使用，见[数据库](/guide/topics/working-with-database)和[模板](/guide/topics/use-template-engine)。也可以使用 [Tower](/guide/features/tower-compat) 的 Service 和 Layer。Salvo 需要 Tokio 运行时。

## 接下来

- [快速开始](/guide/quick-start)：创建项目并编写一个小型 API
- [速查表](/guide/cheatsheet)：在一页中查看最常用的代码
- [与 AI 配合使用](/guide/ai)：让编程 Agent 使用本文档
- [生态](/guide/ecosystem)：相关的 crate 和工具
