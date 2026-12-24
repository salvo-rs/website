---
title: 发送文件
description: 从 Handler 发送供查看或下载的文件，支持 Range 和缓存 Header，自动识别内容类型，并避免路径穿越。
---

# 发送文件

`NamedFile` 从磁盘发送文件，附带内容类型和缓存 Header，并支持 Range 请求。它适合由 Handler 决定发送哪个文件的场景。要公开整个目录，请用[静态文件](/guide/features/serve-static)。

## 依赖

本页的内容都在默认 Feature `fs` 中：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

一个路由在浏览器中显示文件，另一个以易读的名称提供下载：

```rust
use salvo::fs::NamedFile;
use salvo::prelude::*;

#[handler]
async fn show_photo(req: &mut Request, res: &mut Response) {
    match req.param::<u64>("id") {
        Some(id) => {
            res.send_file(format!("data/photos/{id}.jpg"), req.headers())
                .await;
        }
        None => res.render(StatusError::not_found()),
    }
}

#[handler]
async fn download_report(req: &mut Request, res: &mut Response) {
    match req.param::<u32>("year") {
        Some(year) => {
            NamedFile::builder(format!("data/reports/{year}.csv"))
                .attached_name(format!("Report {year}.csv"))
                .send(req.headers(), res)
                .await;
        }
        None => res.render(StatusError::not_found()),
    }
}

#[tokio::main]
async fn main() {
    let router = Router::new()
        .push(Router::with_path("photos/{id}").get(show_photo))
        .push(Router::with_path("reports/{year}").get(download_report));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -i http://127.0.0.1:8698/reports/2026
# HTTP/1.1 200 OK
# content-disposition: attachment; filename="Report 2026.csv"
# content-type: text/csv; charset=utf-8
# etag: "..."
# last-modified: ...
# accept-ranges: bytes
```

文件不存在时返回 404。路径是目录或文件无法读取时返回 500。

## 三种发送方式

| 调用 | 文件不存在时 | 用途 |
| --- | --- | --- |
| `res.send_file(path, req.headers()).await` | 404 | 不需要选项 |
| `NamedFile::builder(path)...send(req.headers(), res).await` | 404 | 需要选项 |
| 把 `NamedFile::open(path).await` 或 `builder(path).build().await` 作为 `Result<NamedFile, salvo::Error>` 返回 | 500 | 自行处理文件不存在的情况 |

```rust
use salvo::fs::NamedFile;

#[handler]
async fn terms() -> Result<NamedFile, StatusError> {
    NamedFile::open("data/terms.html")
        .await
        .map_err(|error| StatusError::not_found().cause(error))
}
```

`req.headers()` 要原样传入，Range 和条件请求都依赖它。

## 显示还是下载

默认情况下，文本、图片、音频、视频、JavaScript 和 JSON 以 `Content-Disposition: inline` 发送。其他类型（例如 PDF）都是 `attachment`，浏览器会保存它。SVG 和 XML 可能包含脚本，因此也是 `attachment`。

| Builder 的方法 | 作用 |
| --- | --- |
| `attached_name("Report.csv")` | 总是下载，并使用这个名称 |
| `disposition_type("inline")` | 在浏览器中显示，例如 PDF |
| `disposition_type("attachment")` | 以磁盘上的文件名下载 |

名称中含有非 ASCII 字符时会使用 `filename*` 形式发送，引号会被转义。

:::warning
HTML 属于文本，因此是 `inline`。如果用户可以上传文件，发送时要使用 `attached_name`，否则上传的网页会在你的域名下执行脚本。
:::

## 安全地选择文件

路径参数可以包含任何内容：请求 `/files/..%2fsecret.txt` 时，`req.param::<String>("name")` 得到 `../secret.txt`。最好像示例那样用数字或 UUID 作参数，自己拼出路径，或者从数据库查询路径。如果必须由客户端发送文件名，只接受单个普通的路径组件：

```rust
use std::ffi::OsStr;
use std::path::{Component, Path};

fn is_file_name(name: &str) -> bool {
    let mut components = Path::new(name).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(part)), None) => part == OsStr::new(name),
        _ => false,
    }
}

#[handler]
async fn show_document(req: &mut Request, res: &mut Response) {
    match req.param::<String>("name").filter(|name| is_file_name(name)) {
        Some(name) => {
            res.send_file(Path::new("data/documents").join(name), req.headers())
                .await;
        }
        None => res.render(StatusError::not_found()),
    }
}
```

这样目录中的所有文件都可以访问，包括隐藏文件，并且会跟随符号链接。需要子目录时请用 `StaticDir`，它内置了这些检查。

## 发送生成的或远程的内容

`ReadSeeker` 让任何实现了 `AsyncRead` 和 `AsyncSeek` 的 reader 同样支持 Range。内容类型需要自己设置：

```rust
use std::io::Cursor;

use salvo::writing::ReadSeeker;

#[handler]
async fn export(req: &mut Request, res: &mut Response) -> Result<(), salvo::Error> {
    let data = b"id,name\n1,ann\n".to_vec();
    let length = data.len() as u64;
    res.add_header("content-type", "text/csv; charset=utf-8", true)?;
    ReadSeeker::new(Cursor::new(data), length)
        .send(req.headers(), res)
        .await;
    Ok(())
}
```

`last_modified(time)` 和 `etag(tag)` 会添加条件请求所需的 Header。长度未知的内容请用[流式响应](/guide/concepts/response)。

## 选项

`NamedFile::builder(path)` 的方法：

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `content_type(mime)` | 由扩展名决定 | `Content-Type` |
| `content_encoding(name)` | 无，`.svgz` 为 `gzip` | 用于已经压缩的文件 |
| `attached_name(name)`、`disposition_type(kind)` | 见上文 | `Content-Disposition` |
| `use_etag(bool)` | `true` | 发送 `ETag` |
| `use_last_modified(bool)` | `true` | 发送 `Last-Modified` |
| `use_content_type_options(bool)` | `true` | 发送 `X-Content-Type-Options: nosniff` |
| `preload_threshold(bytes)` | 1 MiB | 不超过此大小的文件一次性读入内存，0 表示关闭 |
| `buffer_size(bytes)` | 1 MiB | 读取较大文件时每块的大小 |
| `max_length(bytes)` | 整个文件 | 最多发送文件开头的这么多字节 |

## 行为说明

| 请求 | 响应 |
| --- | --- |
| `If-None-Match` 或 `If-Modified-Since`，文件未变 | 304，没有响应体 |
| `If-Match` 或 `If-Unmodified-Since` 不满足 | 412 |
| `Range: bytes=0-999` | 206，带 `Content-Range` |
| `Range` 包含多个范围 | 200，返回整个文件 |
| `Range` 超出文件范围 | 416，带 `Content-Range: bytes */<length>` |
| `Range` 附带不匹配的 `If-Range` | 200，返回整个文件 |

- 内容类型由扩展名决定，未知扩展名为 `application/octet-stream`。没有扩展名的文件，以及文本文件的字符集，会根据前 1024 字节判断。
- 响应上已有的 `Content-Type` 会保留。
- 不会发送 `Cache-Control`。如果不希望浏览器每次都重新验证文件，请用 `res.add_header` 添加。

## 相关内容

- [静态文件](/guide/features/serve-static)
- [上传文件](/guide/topics/upload-file)
- [响应](/guide/concepts/response)
- [缓存响应头](/guide/features/caching-headers)
