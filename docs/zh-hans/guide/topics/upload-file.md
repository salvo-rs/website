---
title: 上传文件
description: 从 multipart 表单接收单个或多个文件，用自己生成的名称安全保存，并调高默认 64 KiB 的大小限制。
---

# 上传文件

`multipart/form-data` 请求中的文件会写入磁盘上的临时文件。Handler 通过 `FormFile` 参数或 `req.file(name)` 得到它们，再把需要保留的复制走。

## 依赖

multipart 解析在默认 Feature `multipart` 中。`size-limiter` 提供用来调高大小限制的中间件：

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["size-limiter"] }
tokio = { version = "1", features = ["fs", "macros", "rt-multi-thread"] }
uuid = { version = "1", features = ["v4"] }
```

## 示例

接收一张最大 10 MiB 的图片，以生成的名称保存：

```rust
use std::path::Path;

use salvo::extract::FormFile;
use salvo::prelude::*;
use uuid::Uuid;

const UPLOAD_DIR: &str = "uploads";

#[handler]
async fn upload(file: FormFile) -> Result<(StatusCode, String), StatusError> {
    let content_type = file.content_type();
    let extension = match content_type.as_ref().map(|mime| mime.essence_str()) {
        Some("image/png") => "png",
        Some("image/jpeg") => "jpg",
        _ => {
            return Err(StatusError::unsupported_media_type().brief("send a PNG or JPEG image"));
        }
    };
    let name = format!("{}.{extension}", Uuid::new_v4());
    tokio::fs::copy(file.path(), Path::new(UPLOAD_DIR).join(&name))
        .await
        .map_err(|error| StatusError::internal_server_error().cause(error))?;
    Ok((StatusCode::CREATED, name))
}

#[tokio::main]
async fn main() {
    tokio::fs::create_dir_all(UPLOAD_DIR)
        .await
        .expect("cannot create the upload directory");

    let router = Router::with_path("upload")
        .hoop(max_size(10 * 1024 * 1024))
        .post(upload);
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -F file=@photo.png http://127.0.0.1:8698/upload
# 3f0c5b7e-6f3b-4f0e-9d43-0a6c1a7c2b11.png
```

参数名 `file` 就是表单字段名。缺少该字段时客户端得到 400，请求过大时得到 413。

## 不要相信客户端对文件的描述

:::danger
不要把 `file.name()` 用在路径中。Salvo 会去掉其中的 `/` 和 `\` 等字符，但名称和扩展名仍由客户端决定：它可能覆盖已有文件，可能就是 `..`，也可能以 `.html` 结尾，在你提供访问时执行脚本。
:::

- 像示例那样自己生成名称，并从固定列表中选取扩展名。需要显示原始文件名时，把它存入数据库，输出时与其他用户输入一样转义。
- `content_type()` 同样由客户端发送。如果必须确认文件确实是图片，请检查文件开头的字节或直接解码。
- 把上传的文件保存在静态文件目录和源代码目录之外，用[发送文件](/guide/topics/send-file)提供下载。

## 接收多个文件

`FormFiles` 收集同一字段的所有文件，例如来自 `<input type="file" name="photos" multiple>` 的文件：

```rust
use salvo::extract::FormFiles;

#[handler]
async fn upload_photos(photos: FormFiles) -> String {
    let bytes: u64 = photos.iter().map(|photo| photo.size()).sum();
    format!("{} photos, {bytes} bytes", photos.len())
}
```

```bash
curl -F photos=@a.png -F photos=@b.png http://127.0.0.1:8698/photos
```

## 从请求中读取文件和字段

`Request` 的方法适合读取可选的文件，以及同一表单中的文本字段：

```rust
let title = req.form::<String>("title").await.unwrap_or_default();

if let Some(cover) = req.try_file("cover").await? {
    println!("{title}: {} bytes in {}", cover.size(), cover.path().display());
}
```

| 方法 | 返回值 |
| --- | --- |
| `req.try_file("name").await` | `Result<Option<&FilePart>, ParseError>`，该字段的第一个文件 |
| `req.try_files("name").await` | `Result<Option<&Vec<FilePart>>, ParseError>`，该字段的所有文件 |
| `req.try_first_file().await` | `Result<Option<&FilePart>, ParseError>`，任意字段的一个文件 |
| `req.try_all_files().await` | `Result<Vec<&FilePart>, ParseError>`，所有字段的文件 |
| `req.form_data().await` | `Result<&FormData, ParseError>`，包含 `fields` 和 `files` 两个映射 |

不带 `try_` 的版本遇到任何错误都返回 `None` 或空列表，所以文件过大看起来就像没有上传。

## FilePart 与 FormFile

| 方法 | 返回值 |
| --- | --- |
| `path()` | 临时文件的路径 |
| `size()` | 实际接收到的字节数 |
| `name()` | `Option<&str>`，客户端发送的文件名，已去掉 `/ \ < > : " \| ? *` 这些字符 |
| `content_type()` | `Option<Mime>`，由客户端发送 |
| `headers()` | 该 part 的 Header |
| `do_not_delete_on_drop()` | 保留临时文件，之后需要自己删除。仅 `FilePart` 提供 |

`FilePart` 或 `FormFile` 的最后一个克隆被 drop 时，临时文件会被删除，通常是在请求结束时。如果要在响应之后继续处理文件，把 `FormFile` 移动到 spawn 出去的任务中。

## 限制

| 限制 | 默认值 | 修改方式 | 超过时 |
| --- | --- | --- | --- |
| 整个请求的大小 | 64 KiB | 中间件 `max_size(bytes)` 或 `SecureMaxSize::new(bytes)` | 413 |
| part 数量 | 128 | 中间件 `FormLimits::new().max_parts(n)` | 413 |
| 文件数量 | 32 | 中间件 `FormLimits::new().max_files(n)` | 413 |

```rust
use salvo::http::form::FormLimits;

let router = Router::with_path("photos")
    .hoop(max_size(200 * 1024 * 1024))
    .hoop(FormLimits::new().max_files(100))
    .post(upload);
```

没有针对单个文件的限制，需要时在 Handler 中检查 `size()`。各种大小设置的区别见[请求体大小限制](/guide/features/size-limiter)。

## 不使用表单接收文件

对于大文件，或者客户端是程序时，可以让请求体就是文件本身。Handler 逐块读取，不会产生临时文件：

```rust
use futures_util::StreamExt;
use tokio::io::AsyncWriteExt;

#[handler]
async fn put_backup(req: &mut Request) -> Result<StatusCode, StatusError> {
    let failed = |error| StatusError::internal_server_error().cause(error);
    let path = format!("uploads/{}.bin", uuid::Uuid::new_v4());
    let mut file = tokio::fs::File::create(path).await.map_err(failed)?;

    req.limit_body(1024 * 1024 * 1024);
    while let Some(frame) = req.body_mut().next().await {
        let frame = frame.map_err(|error| StatusError::payload_too_large().cause(error))?;
        if let Ok(chunk) = frame.into_data() {
            file.write_all(&chunk).await.map_err(failed)?;
        }
    }
    file.flush().await.map_err(failed)?;
    Ok(StatusCode::CREATED)
}
```

它需要 `futures-util = "0.3"` 和 `tokio` 的 `io-util` Feature。这里的 `limit_body` 很重要：自己读取请求体时，没有其他限制。上传中断会留下不完整的文件，需要删除，或者先写入临时名称。支持断点续传的上传请用 [tus](/guide/features/tus)。

## 行为说明

- 整个表单接收并解析完成后，才能得到第一个文件。文件写入磁盘，文本字段保存在内存中。
- 临时文件位于系统临时目录（Unix 上为 `TMPDIR`）。目录已满或不可写时，读取表单会失败，提取器返回 400。
- 请求不是表单时得到 `ParseError::NotFormData`，对应 400。
- 用 `#[endpoint]` 代替 `#[handler]` 时，`FormFile` 和 `FormFiles` 会作为 multipart 请求体出现在 OpenAPI 文档中。

## 相关内容

- [请求体大小限制](/guide/features/size-limiter)
- [用 tus 断点续传](/guide/features/tus)
- [发送文件](/guide/topics/send-file)
- [请求](/guide/concepts/request)
- [示例：upload-file](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/upload-file)
