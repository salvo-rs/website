---
title: 压缩
description: 根据 Accept-Encoding 用 zstd、gzip、brotli 或 deflate 压缩响应，并设置级别、最小长度和内容类型。
---

# 压缩

`Compression` 用客户端支持的算法压缩响应体，并设置 `Content-Encoding`。如果服务器前面的代理或 CDN 没有压缩，就用它处理 HTML、JSON、CSS 和 JavaScript。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["compression"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`compression` 包含全部四种算法。只想编译其中几种时，换成 `compression-gzip`、`compression-brotli`、`compression-zstd` 或 `compression-deflate`。

## 示例

```rust
use salvo::prelude::*;

#[handler]
async fn hello() -> String {
    "Hello World\n".repeat(200)
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .hoop(Compression::new().force_priority(true))
        .get(hello);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -sD - -o /dev/null -H "Accept-Encoding: gzip, deflate, br, zstd" http://127.0.0.1:8698
# content-encoding: zstd
```

## 选择算法

默认启用所有算法，顺序是 zstd、gzip、deflate、brotli。不开启 `force_priority` 时由客户端的偏好决定：取 `q` 值最高的，相同时取排在最前面的。浏览器发送的是不带 `q` 值的 `gzip, deflate, br, zstd`，所以得到的是 gzip。

开启 `force_priority(true)` 后，按服务器的顺序选用客户端接受的第一种算法。`enable_*` 只修改算法的级别，不改变它的位置。要自己定顺序，请从空列表开始：

```rust
let compression = Compression::new()
    .disable_all()
    .enable_brotli(CompressionLevel::Default)
    .enable_gzip(CompressionLevel::Fastest)
    .force_priority(true);
```

## 选择级别

| `CompressionLevel` | brotli | gzip、deflate | zstd |
| --- | --- | --- | --- |
| `Fastest` | 0 | 1 | 1 |
| `Default` | 4 | 6 | 3 |
| `Minsize` | 11 | 9 | 21 |
| `Precise(n)` | 最高 11 | 最高 10 | 最高 21 |

`Minsize` 会慢很多倍。每个请求都要重新压缩，所以只有当服务器前面有 CDN 之类的缓存时才值得用它。

## 选择内容类型

默认压缩这些类型：除 `text/event-stream` 以外的 `text/*`、`application/javascript`、`application/json`、`application/xml`、`application/rss+xml`、`application/wasm` 和 `image/svg+xml`。其他 JSON 类型不在其中，比如 `application/problem+json`。`content_types` 会替换整个列表；要在默认列表上追加，直接 push 到这个字段：

```rust
let mut compression = Compression::new();
compression
    .content_types
    .push("application/problem+json".parse().expect("valid MIME type"));
```

没有 `Content-Type` 的响应不会压缩。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `enable_gzip(level)`、`enable_brotli`、`enable_zstd`、`enable_deflate` | 全部启用，级别 `Default` | 启用算法或修改级别 |
| `disable_gzip()`、`disable_brotli`、`disable_zstd`、`disable_deflate`、`disable_all` | | 移除算法 |
| `force_priority(bool)` | `false` | 使用服务器的顺序，而不是客户端的 |
| `min_length(bytes)` | `1024` | 更小的响应体不压缩 |
| `content_types(&[Mime])` | 见上文 | 替换列表；空列表表示所有类型 |

## 行为说明

- 以下响应保持原样：已经有 `Content-Encoding` 的响应，`206 Partial Content` 和带 `Content-Range` 的响应，`204`，`304`，以及请求或响应带有 `Cache-Control: no-transform` 的情况。
- `min_length` 只在长度已知时有效。没有 `Content-Length` 的流，只要类型匹配就会压缩。
- [服务器推送事件](/guide/features/sse)默认不压缩，因为压缩可能让事件延迟到达。确实需要时，在 `content_types` 中写明 `text/event-stream`。
- 只要响应自己没有 `Content-Encoding`，就会加上 `Vary: accept-encoding`，即使没有压缩。压缩后的响应会去掉 `Content-Length` 和摘要类响应头，强 `ETag` 会变成弱标签。
- 客户端用 `identity;q=0` 拒绝未压缩的响应，而又没有合适的算法时，返回 `406 Not Acceptable`。
- 压缩要加在[响应缓存](/guide/features/cache)和[缓存响应头](/guide/features/caching-headers)**之前**。
- 如果页面里既有 CSRF token 之类的机密，又有来自请求的文本，就不要压缩。攻击者可以根据响应大小猜出机密（[BREACH](https://en.wikipedia.org/wiki/BREACH)）。

## 相关内容

- [响应缓存](/guide/features/cache)
- [缓存响应头](/guide/features/caching-headers)
- [静态文件](/guide/features/serve-static)
- [示例：compression](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/compression)
