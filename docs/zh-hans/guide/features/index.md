---
title: 功能
description: 按需求查找内置中间件或模块，以及启用它的 Cargo Feature。
---

# 功能

找到需要的功能，启用最后一列的 Cargo Feature，再打开对应页面。这些 Feature 默认都不启用。

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["cors", "jwt-auth", "logging"] }
```

## OpenAPI 与状态

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 生成 API 文档，并提供 Swagger UI 或 Scalar 页面 | [OpenAPI](/guide/features/openapi) | `oapi` |
| 在 API 文档中描述自己的类型 | [OpenAPI Schema](/guide/features/openapi-schema) | `oapi` |
| 把结构体的方法用作 Handler | [用方法编写 Handler](/guide/features/craft) | `craft` |
| 让所有 Handler 共享数据库连接池或配置 | [共享状态](/guide/features/affix-state) | `affix-state` |

## 安全

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 在浏览器中要求输入用户名和密码 | [Basic 认证](/guide/features/basic-auth) | `basic-auth` |
| 用 token 或 OpenID Connect 提供方认证 API 客户端 | [JWT 认证](/guide/features/jwt-auth) | `jwt-auth` |
| 让网站用户保持登录 | [Session](/guide/features/session) | `session` |
| 重定向之后显示一次性消息 | [Flash 消息](/guide/features/flash) | `flash` |
| 拒绝伪造的表单提交 | [CSRF 防护](/guide/features/csrf) | `csrf` |
| 允许其他源的网页调用 API | [CORS](/guide/features/cors) | `cors` |
| 把 HTTP 重定向到 HTTPS | [强制 HTTPS](/guide/features/force-https) | `force-https` |

## 流量控制

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 限制每个客户端一段时间内的请求次数 | [限流](/guide/features/rate-limiter) | `rate-limiter` |
| 限制同时处理的请求数 | [并发限制](/guide/features/concurrency-limiter) | `concurrency-limiter` |
| 取消执行时间过长的 Handler | [超时](/guide/features/timeout) | `timeout` |
| 限制或放宽请求体大小 | [请求体大小限制](/guide/features/size-limiter) | `size-limiter` |

## 缓存与压缩

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 在服务器内存中保留响应 | [响应缓存](/guide/features/cache) | `cache` |
| 客户端已有内容时返回 304 | [缓存响应头](/guide/features/caching-headers) | `caching-headers` |
| 减小响应体积 | [压缩](/guide/features/compression) | `compression` |

## 实时通信

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 从服务器向浏览器推送事件 | [服务器推送事件](/guide/features/sse) | `sse` |
| 双向收发消息 | [WebSocket](/guide/features/websocket) | `websocket` |
| 通过 HTTP/3 使用多个流和数据报 | [WebTransport](/guide/features/webtransport) | `quinn` |

## 文件与代理

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 提供目录、单页应用或内嵌文件 | [静态文件](/guide/features/serve-static) | `serve-static` |
| 接收可以续传的大文件 | [断点续传](/guide/features/tus) | `tus` |
| 把请求转发到其他服务器 | [反向代理](/guide/features/proxy) | `proxy` |

发送单个文件和普通上传见[发送文件](/guide/topics/send-file)与[上传文件](/guide/topics/upload-file)。

## 可观测性

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 记录每个请求 | [日志](/guide/features/logging) | `logging` |
| 找出同一个请求的所有日志 | [请求 ID](/guide/features/request-id) | `request-id` |
| 导出链路和指标 | [OpenTelemetry](/guide/features/open-telemetry) | `otel` |
| Handler panic 时返回 500 | [捕获 panic](/guide/features/catch-panic) | `catch-panic` |

## 集成

| 需求 | 页面 | Cargo Feature |
| --- | --- | --- |
| 使用 Tower 的 Layer 和 Service | [Tower 兼容](/guide/features/tower-compat) | `tower-compat` |
| 统一 URL 末尾是否带斜杠 | [末尾斜杠](/guide/features/trailing-slash) | `trailing-slash` |
| 查找社区提供的中间件 | [第三方中间件](/guide/features/third-party) | 无 |

## 相关内容

- [Cargo Feature](/guide/cargo-features)：全部 Feature 及其提供的类型
- [中间件](/guide/concepts/middleware)：如何把中间件加到路由上，以及如何编写自己的中间件
