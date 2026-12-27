---
title: 请求体大小限制
description: 设置路由接受的最大请求体，为上传放宽默认的 64 KiB 上限，超出时返回 413。
---

# 请求体大小限制

`max_size(bytes)` 会拒绝请求体超过指定字节数的请求，返回 `413 Payload Too Large`。它同时会替换 Salvo 读取请求体时默认的 64 KiB 上限，所以上传接口也要用它来**放宽**限制。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["size-limiter"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::http::ParseError;
use salvo::prelude::*;

#[handler]
async fn upload(req: &mut Request) -> Result<String, ParseError> {
    let form = req.form_data().await?;
    Ok(format!("received {} file(s)\n", form.files.len()))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("upload")
        .hoop(max_size(10 * 1024 * 1024))
        .post(upload);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
head -c 1000000 /dev/zero > small.bin && head -c 20000000 /dev/zero > big.bin
curl -F file=@small.bin http://127.0.0.1:8698/upload
# received 1 file(s)
curl -o /dev/null -w "%{http_code}\n" -F file=@big.bin http://127.0.0.1:8698/upload
# 413
```

## 选择设置方式

不做任何设置时，`payload()`、`form_data()`、`parse_json()` 和各种请求体 Extractor 最多读取 64 KiB。可以用下面的方式调整：

| 设置 | 范围 | 作用 |
| --- | --- | --- |
| `max_size(n)` | hoop 下面的路由 | 在 Handler 执行前按 `Content-Length` 拒绝请求，设置读取方法的上限，并限制直接读取请求体流的代码 |
| `SecureMaxSize::new(n)` | hoop 下面的路由 | 只设置读取方法的上限 |
| `req.set_secure_max_size(n)` | 单个请求 | 只设置读取方法的上限 |
| `set_global_secure_max_size(n)` | 整个进程 | 修改 64 KiB 这个默认值 |

```rust
use salvo::http::request::{SecureMaxSize, set_global_secure_max_size};

// 启动时调用：所有路由允许 1 MiB。
set_global_secure_max_size(1024 * 1024);

// 单个路由允许 5 MiB 的 JSON。
let router = Router::with_path("import")
    .hoop(SecureMaxSize::new(5 * 1024 * 1024))
    .post(import);
```

`SecureMaxSize` 和 `set_global_secure_max_size` 属于 Salvo 核心，不需要开启 Feature。建议按路由设置，不要把全局上限调得很大。

## 以流的方式读取请求体

没有 `max_size` 时，自己读取流的 Handler 不受任何限制。有了它，超过上限后流会返回错误，由 Handler 负责响应。这个例子需要 `futures-util`：

```rust
use futures_util::StreamExt;

#[handler]
async fn count_bytes(req: &mut Request) -> Result<String, StatusError> {
    let mut body = req.take_body();
    let mut size = 0;
    while let Some(frame) = body.next().await {
        let frame = frame.map_err(|_| StatusError::payload_too_large())?;
        size += frame.into_data().map_or(0, |data| data.len());
    }
    Ok(size.to_string())
}
```

## 行为说明

- `Content-Length` 超过上限的请求直接得到 `413`，不会读取请求体。长度未知（chunked）时，读到上限就停止，读取方法返回 `ParseError::PayloadTooLarge`，对应的响应也是 `413`。
- 请求体过大时，`req.file("name")` 和 `req.form("name")` 返回 `None`，看起来就像缺少这个字段。先调用 `req.form_data().await?` 才能返回 `413`。
- 上限针对整个请求体。对 multipart 上传来说，包括所有文件、字段和分隔符。
- 嵌套的限制既不累加也不互相覆盖：请求必须满足 Handler 之上的每一个 `max_size`，所以父 Router 上的小上限无法在子级放宽。
- multipart 表单另外还有最多 128 个部分、32 个文件的限制，见[上传文件](/guide/topics/upload-file)。

## 相关内容

- [上传文件](/guide/topics/upload-file)
- [请求](/guide/concepts/request)
- [提取器](/guide/concepts/extractors)
- [示例：size-limiter](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/size-limiter)
