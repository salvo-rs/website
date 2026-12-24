---
title: 缓存响应头
description: 给响应加上 ETag，并对条件请求返回 304 Not Modified，客户端不必重复下载已有的内容。
---

# 缓存响应头

`CachingHeaders` 会给响应加上 [`ETag`](https://developer.mozilla.org/zh-CN/docs/Web/HTTP/Reference/Headers/ETag)，如果客户端手里已经是最新版本，就返回不带响应体的 `304 Not Modified`。它节省的是流量，不是计算：Handler 仍然会执行。想跳过 Handler，请用[响应缓存](/guide/features/cache)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["caching-headers"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello World"
}

#[tokio::main]
async fn main() {
    let router = Router::new().hoop(CachingHeaders::new()).get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
etag=$(curl -sD - -o /dev/null http://127.0.0.1:8698 | tr -d '\r' | sed -n 's/^etag: //p')
curl -o /dev/null -w "%{http_code}\n" -H "If-None-Match: $etag" http://127.0.0.1:8698
# 304
```

## 使用 Last-Modified

中间件会判断 `If-Modified-Since`，但它不知道数据是什么时候改的，`Last-Modified` 要由 Handler 设置：

```rust
use std::time::SystemTime;

use salvo::http::headers::{HeaderMapExt, LastModified};

#[handler]
async fn show_article(res: &mut Response) {
    let updated_at: SystemTime = article_updated_at().await;
    res.headers_mut().typed_insert(LastModified::from(updated_at));
    res.render("article");
}
```

## 设置 Cache-Control

`CachingHeaders` 不发送 `Cache-Control`。没有这个头，浏览器会自行决定在多长时间内直接使用本地副本而不询问服务器。`no-cache` 的意思是“可以保存，但每次都要问服务器”：

```rust
use salvo::http::HeaderValue;
use salvo::http::header::CACHE_CONTROL;

#[handler]
async fn revalidate(res: &mut Response) {
    res.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
}

let router = Router::new()
    .hoop(revalidate)
    .hoop(CachingHeaders::new())
    .get(hello);
```

## 与压缩一起使用

[压缩](/guide/features/compression)要加在 `CachingHeaders` 之前，这样标签是根据未压缩的内容计算的：

```rust
let router = Router::new()
    .hoop(Compression::new())
    .hoop(CachingHeaders::new())
    .get(hello);
```

压缩随后会把标签变成弱标签（`W/"..."`），仍然可以匹配。如果顺序反过来，压缩后的响应是流，就不会有 `ETag`。

## 可用的 Handler

| Handler | 设置 | 何时返回 304 |
| --- | --- | --- |
| `CachingHeaders::new()` | `ETag` | `If-None-Match` 和 `If-Modified-Since` |
| `ETag::new()` | `ETag` | `If-None-Match` |
| `ETag::new().strong()` | `ETag` | `If-None-Match`，但弱标签（`W/"..."`）永远不匹配 |
| `Modified::new()` | 无 | `If-Modified-Since` |

`CachingHeaders` 在 prelude 中，其余的从 `salvo::caching_headers` 导入。`strong()` 不要和压缩一起用：客户端拿到的是弱标签，永远得不到 `304`。

## 行为说明

- 只处理响应为 `200 OK` 的 `GET` 和 `HEAD` 请求。
- 标签是整个响应体的哈希。如果 Handler 自己设置了 `ETag`，比如用版本号，就直接用它，不再计算哈希。
- 流式响应体不会生成 `ETag`。如果 Handler 设置了 `ETag` 或 `Last-Modified`，仍然可以返回 `304`。
- 请求带有 `If-None-Match` 时，`If-Modified-Since` 会被忽略。
- `If-Match` 和 `If-Unmodified-Since` 用来防止更新时覆盖别人的修改，这个中间件不处理它们，请在 Handler 写入之前自己检查。
- [静态文件](/guide/features/serve-static)和 [`NamedFile`](/guide/topics/send-file) 会自己发送 `ETag` 和 `Last-Modified` 并处理条件请求，不需要这个中间件。

## 相关内容

- [响应缓存](/guide/features/cache)
- [压缩](/guide/features/compression)
- [示例：caching-headers](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/caching-headers)
