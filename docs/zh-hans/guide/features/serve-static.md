---
title: 静态文件
description: 用 StaticDir、StaticFile 和 rust-embed 提供目录、单个文件或内嵌资源，涵盖单页应用、预压缩文件与访问控制。
---

# 静态文件

`StaticDir` 提供一个或多个目录中的文件，`StaticFile` 提供单个文件，`StaticEmbed` 提供用 `rust-embed` 编译进二进制的文件。三者都是 Handler，挂到路由上即可使用。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["serve-static"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;
use salvo::serve_static::{StaticDir, StaticFile};

#[tokio::main]
async fn main() {
    let router = Router::new()
        .push(Router::with_path("favicon.ico").get(StaticFile::new("static/favicon.ico")))
        .push(
            Router::with_path("assets/{*path}")
                .get(StaticDir::new("static").defaults("index.html")),
        );

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

`GET /assets/css/app.css` 返回 `static/css/app.css`，`GET /assets/` 返回 `static/index.html`。相对目录以进程的工作目录为基准，与二进制所在位置无关。

挂载 `StaticDir` 或 `StaticEmbed` 的路由必须以 `{*path}` 这样的通配段结尾，它匹配到的部分就是文件路径，名字可以随意取。`{*path}` 也匹配空的剩余路径，所以 `/assets` 同样会进入这个 Handler。

## 在多个目录中查找

按给定顺序查找，先找到的生效：

```rust
use salvo::serve_static::StaticDir;

let router = Router::with_path("{*path}").get(StaticDir::new(["overrides", "static"]));
```

## 单页应用

`fallback` 指定一个相对于该目录的文件。没有匹配到任何文件时，以状态码 200 返回它，之后由前端路由处理 URL。

```rust
use salvo::prelude::*;
use salvo::serve_static::StaticDir;

#[handler]
async fn list_users() -> &'static str {
    "[]"
}

#[handler]
async fn api_not_found() -> StatusError {
    StatusError::not_found()
}

fn app() -> Router {
    Router::new()
        .push(
            Router::with_path("api")
                .push(Router::with_path("users").get(list_users))
                .push(Router::with_path("{**rest}").goal(api_not_found)),
        )
        .push(
            Router::with_path("{*path}").get(
                StaticDir::new("dist")
                    .defaults("index.html")
                    .fallback("index.html"),
            ),
        )
}
```

如果 `api` 下没有 `{**rest}` 路由，请求不存在的 API 路径时会继续匹配到 `{*path}`，得到状态码为 200 的 `index.html`。缺失的静态资源也是如此：`GET /missing.js` 返回的是 HTML 页面。

## 把文件编译进二进制

`StaticEmbed` 从派生了 `RustEmbed` 的类型中读取文件，发布时只需要一个二进制文件。

```toml
[dependencies]
rust-embed = "8"
salvo = { version = "2.0.0-rc.3", features = ["serve-static-embed"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

```rust
use rust_embed::RustEmbed;
use salvo::prelude::*;
use salvo::serve_static::static_embed;

#[derive(RustEmbed)]
#[folder = "static"]
struct Assets;

#[tokio::main]
async fn main() {
    let router = Router::with_path("{*path}")
        .get(static_embed::<Assets>().defaults("index.html"));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

- `folder` 相对于 `Cargo.toml`。在 debug 构建中，`rust-embed` 每次请求都从磁盘读取文件；启用它的 `debug-embed` feature 后，debug 构建也会内嵌。
- `StaticEmbed` 只有 `defaults` 和 `fallback` 两个选项，没有目录列表、预压缩文件和点文件过滤：所有内嵌的文件都能访问到，包括 `.env`。不要把这类文件放进该目录，或者用 `#[exclude = "..."]` 跳过（需要 `rust-embed` 的 `include-exclude` feature）。

要在自己的 Handler 中返回某个内嵌文件，使用 `EmbeddedFileExt` 的 `render`：

```rust
use rust_embed::RustEmbed;
use salvo::prelude::*;
use salvo::serve_static::EmbeddedFileExt;

#[derive(RustEmbed)]
#[folder = "static"]
struct Assets;

#[handler]
async fn serve_file(req: &mut Request, res: &mut Response) {
    let path = req.param::<String>("path").unwrap_or_default();
    match Assets::get(&path) {
        Some(file) => file.render(req, res),
        None => res.render(StatusError::not_found()),
    }
}
```

`render` 根据请求路径的扩展名推断内容类型。如果 URL 没有扩展名，改用 `salvo::serve_static::render_embedded_file(file, req, res, Some(mime))`。

## 列出目录

目录中没有默认文件时，`auto_list(true)` 会返回目录列表。格式由 `Accept` 请求头决定：HTML（没有该请求头时也是它）、JSON、XML 或纯文本，其他类型返回 406。

```rust
use salvo::serve_static::StaticDir;

let router = Router::with_path("files/{*path}")
    .get(StaticDir::new("files").auto_list(true).listing_limits(1_000, 512 * 1024));
```

目录条目数超过第一个上限，或列表的字节数超过第二个上限时，返回 503，而不是截断的列表。隐藏和被排除的条目也计入上限。

## 预压缩文件

如果 `app.js` 旁边有 `app.js.br`、`app.js.zst`、`app.js.gz` 或 `app.js.deflate`，`StaticDir` 会按照 `Accept-Encoding` 选择客户端最优先的一个，并设置 `Content-Encoding`。该行为默认开启，请求时没有压缩开销。这些文件应在构建时生成，例如 `gzip -k -9 dist/*.js`。`StaticDir` 只使用已有的文件，不会实时压缩；需要实时压缩请看[压缩](/guide/features/compression)。

## 限制访问

`authorize` 可以访问请求和 Depot，逐个文件决定是否放行。目录、默认文件、fallback、预压缩文件以及列表中的每个条目都会经过它。返回 `false` 时响应 404。

```rust
use salvo::serve_static::{StaticDir, StaticResource};

let reports = StaticDir::new("reports").authorize(
    |_req: &Request, depot: &Depot, resource: &StaticResource| {
        let Ok(tenant) = depot.get::<String>("tenant") else {
            return false;
        };
        resource.relative_path().starts_with(tenant)
    },
);
let router = Router::with_path("reports/{*path}").get(reports);
```

如果检查过程是异步的，请实现 `StaticResourceAuthorizer` trait。如果只是保护整个目录，在 Router 上挂一个认证 hoop 就够了。

## 设置 Cache-Control

响应带有 `ETag`，但没有 `Cache-Control`。可以用 hoop 添加，例如针对文件名带哈希的资源：

```rust
use salvo::http::header::{CACHE_CONTROL, HeaderValue};
use salvo::prelude::*;
use salvo::serve_static::StaticDir;

#[handler]
async fn cache_for_a_year(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    ctrl.call_next(req, depot, res).await;
    if res.status_code == Some(StatusCode::OK) {
        res.headers_mut().insert(
            CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
}

fn assets() -> Router {
    Router::with_path("assets/{*path}")
        .hoop(cache_for_a_year)
        .get(StaticDir::new("dist/assets"))
}
```

## StaticDir 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `defaults(names)` | 无 | 访问目录时依次尝试的文件名，例如 `"index.html"` 或 `["index.html", "index.htm"]`。 |
| `fallback(path)` | 无 | 没有匹配时返回的文件，必须是目录内的相对路径。 |
| `auto_list(bool)` | `false` | 没有默认文件时列出目录内容。 |
| `listing_limits(entries, bytes)` | 10,000 和 2 MiB | 列表的上限，超出时返回 503。 |
| `include_dot_files(bool)` | `false` | 允许访问和列出以点开头的文件，以及这类目录下的文件。 |
| `exclude(filter)` | 无 | `Fn(&str) -> bool`，返回 `true` 时隐藏该文件。参数是包含根目录的路径，请用 `ends_with` 或 `contains` 判断。可以多次调用。 |
| `authorize(authorizer)` | 无 | 逐个文件的访问判断，见上文。 |
| `symlink_policy(policy)` | `SymlinkPolicy::Deny` | `WithinRoot` 允许目标仍在目录内的链接。无论哪种策略，根目录本身都可以是链接。 |
| `strict_path_check(bool)` | `true` | URL 必须与文件名的拼写和大小写完全一致，在 Windows 和 macOS 上也是如此。 |
| `compressed_variation(algo, exts)` | `br`、`zst`、`gz`、`deflate` | 某个 `CompressionAlgo` 对应的预压缩文件扩展名，多个用逗号分隔。 |
| `disposition_type(type)` | 由内容类型决定 | 对所有文件使用 `"inline"` 或 `"attachment"`。 |
| `use_content_type_options(bool)` | `true` | 发送 `X-Content-Type-Options: nosniff`。 |
| `chunk_size(bytes)` | 1 MiB | 流式发送大文件时每次读取的大小。 |
| `preload_threshold(bytes)` | 1 MiB | 不超过该大小的文件会读入内存后一次发送。 |

`StaticFile` 有 `chunk_size`、`preload_threshold`、`disposition_type`、`use_content_type_options` 和 `attached_name(name)`，最后一个会让浏览器以指定的名字下载文件。

## 行为说明

- 条件请求（`If-None-Match`、`If-Modified-Since`）返回 304；`Range` 请求返回 206，无法满足时返回 416。内嵌文件只有 `ETag`，没有 `Last-Modified`。
- 用 `get` 注册的路由也响应 `HEAD`，其他方法返回 405。
- 访问目录时如果末尾没有斜杠，会以 302 重定向到带斜杠的路径，使页面中的相对链接能正常工作。`StaticEmbed` 对挂载点本身不这样做：访问 `/assets` 直接返回默认文件。
- `..` 在路由匹配之前就已解析，无法跳出目录。路径段中含有编码后的分隔符（`%2F`、`%5C`）时返回 400。
- 点文件、被排除的文件和不存在的文件表现一致：返回 404，设置了 fallback 时返回 fallback。被拒绝的符号链接、拼写不一致和授权被拒则总是返回 404，不会尝试 fallback。
- 文本、图片、音频和视频以 `Content-Disposition: inline` 发送，其他类型以及包括 SVG 在内的 XML 以 `attachment` 发送。这样的 SVG 仍然可以用 `<img>` 标签显示，直接打开它的 URL 则会下载。

:::warning 用户上传的文件
不要让用户向启用了 `disposition_type("inline")` 的目录写入文件：直接打开其中的 SVG 或 HTML 时，脚本会在你的源（origin）下执行。HTML 默认就以 inline 发送，所以存放上传文件的目录应设置 `disposition_type("attachment")`，或使用单独的域名。
:::

## 相关内容

- [发送文件](/guide/topics/send-file)
- [缓存响应头](/guide/features/caching-headers)
- [压缩](/guide/features/compression)
- 示例：[static-dir-list](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/static-dir-list)、[static-embed-files](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/static-embed-files)
