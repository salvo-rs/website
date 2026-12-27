---
title: 断点续传
description: 用 tus 协议接收可从中断处继续的大文件上传，配置大小限制、存储、钩子、过期和锁。
---

# 断点续传

`Tus` 实现了 [tus 1.0.0](https://tus.io/protocols/resumable-upload) 协议的服务端。客户端先创建上传，再用一个或多个请求发送文件；中断之后，从最后保存的字节继续。它适合大文件和不稳定的网络，普通表单上传请看[上传文件](/guide/topics/upload-file)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["tus"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;
use salvo::tus::Tus;
use salvo::tus::options::{MaxSize, UploadFinishPatch};

#[tokio::main]
async fn main() {
    let tus = Tus::new()
        .path("/files")
        .storage_root("uploads")
        .max_size(MaxSize::Fixed(5 * 1024 * 1024 * 1024))
        .on_upload_finish(|_req, upload| async move {
            let path = upload.storage.map(|storage| storage.path);
            println!("upload {} finished: {path:?}", upload.id);
            Ok(UploadFinishPatch::default())
        });
    let router = Router::new().push(tus.into_router());

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

在浏览器中使用 [tus-js-client](https://github.com/tus/tus-js-client)：

```js
import * as tus from 'tus-js-client';

export async function uploadFile(file) {
  const upload = new tus.Upload(file, {
    endpoint: '/files',
    chunkSize: 8 * 1024 * 1024,
    retryDelays: [0, 1000, 3000, 5000],
    metadata: { filename: file.name, filetype: file.type },
    onProgress: (sent, total) => console.log(`${sent} / ${total}`),
    onError: (error) => console.error(error),
    onSuccess: () => console.log('stored at', upload.url),
  });

  const previous = await upload.findPreviousUploads();
  if (previous.length > 0) upload.resumeFromPreviousUpload(previous[0]);
  upload.start();
}
```

`parallelUploads` 请保持为 1。它依赖的 concatenation 扩展没有实现，这类请求会得到 501。

用 curl 完成同样的过程：

```bash
curl -i -X POST http://127.0.0.1:8698/files \
  -H 'Tus-Resumable: 1.0.0' -H 'Upload-Length: 5' -H 'Upload-Metadata: filename aGVsbG8udHh0'
# HTTP/1.1 201 Created
# location: /files/2fc21392-c8ae-4ca1-932a-022c4faff170

curl -i -X PATCH http://127.0.0.1:8698/files/2fc21392-c8ae-4ca1-932a-022c4faff170 \
  -H 'Tus-Resumable: 1.0.0' -H 'Upload-Offset: 0' \
  -H 'Content-Type: application/offset+octet-stream' --data-binary hello
# HTTP/1.1 204 No Content
# upload-offset: 5
```

## 路由

`into_router()` 返回的 Router 包含以下路由：

| 方法 | 路径 | 用途 | 成功时 |
| --- | --- | --- | --- |
| `OPTIONS` | `/files` | 查询版本、扩展和大小上限 | 204 |
| `POST` | `/files` | 创建上传，可以同时带上第一部分数据 | 201 和 `Location` |
| `HEAD` | `/files/{id}` | 查询当前偏移量 | 200 和 `Upload-Offset` |
| `PATCH` | `/files/{id}` | 从 `Upload-Offset` 处追加数据 | 204 |
| `DELETE` | `/files/{id}` | 删除上传及其文件 | 204 |
| `GET` | `/files/{id}` | 下载目前已保存的数据 | 200 或 206 |

`Location` 由配置的 `path` 和 ID 组成，不包含父级 Router 的路径。因此要么给 `Tus` 设置完整路径（在根 Router 上用 `.path("/api/files")`），要么自己生成 URL：

```rust
use salvo::tus::Tus;

let tus = Tus::new()
    .path("/files")
    .generate_url_function(|_req, ctx| Ok(format!("/api{}/{}", ctx.path, ctx.id)));
let router = Router::with_path("api").push(tus.into_router());
```

## 校验与处理上传

`on_upload_create` 在保存任何内容之前运行。返回错误可以拒绝上传，返回 `UploadPatch` 可以替换元数据。`on_upload_finish` 在最后一个字节保存之后运行，可以修改该响应的状态码、响应头和响应体。

```rust
use salvo::tus::options::{UploadFinishPatch, UploadPatch};
use salvo::tus::{ProtocolError, Tus, UploadInfo};

fn file_name(upload: &UploadInfo) -> Option<&str> {
    upload.metadata.as_ref()?.get_text("filename").ok()?
}

fn tus() -> Tus {
    Tus::new()
        .on_upload_create(|_req, upload| async move {
            if !file_name(&upload).is_some_and(|name| name.ends_with(".mp4")) {
                return Err(ProtocolError::InvalidMetadata.into()); // 400
            }
            Ok(UploadPatch::default())
        })
        .on_upload_finish(|_req, upload| async move {
            Ok(UploadFinishPatch {
                body: Some(format!(r#"{{"id":"{}"}}"#, upload.id).into_bytes()),
                ..Default::default()
            })
        })
}
```

- 钩子拿到的是 `&Request`，返回的却是 `'static` 的 Future。请在 `async move` 块之前读出请求头或 extensions，再把值移动进去。
- 元数据来自客户端，没有经过校验。值不是 UTF-8 时，`get_text` 返回错误。
- 每个上传最多调用一次 `on_upload_finish`。如果它失败，客户端会收到错误状态码，但文件仍然保留，钩子也不会重试。不能丢失的后续工作，请在数据库中记录任务，并定期与已完成的上传核对。
- `on_incoming_request` 在每个 `POST`、`HEAD`、`PATCH`、`GET` 和 `DELETE` 请求开始时收到 ID，但不能拒绝请求。访问控制请用 Router 上的 hoop 实现。

## 要求认证

知道上传 ID 的人可以读取、续传和删除它。默认的 ID 是随机 UUID，但不能代替登录。请在路由前面加上认证 hoop：

```rust
use salvo::http::Method;
use salvo::prelude::*;
use salvo::tus::Tus;

#[handler]
async fn require_token(req: &mut Request, res: &mut Response, ctrl: &mut FlowCtrl) {
    // 换成你自己的校验逻辑。
    let authorized = req.header::<String>("authorization").as_deref() == Some("Bearer secret");
    // 浏览器发送 CORS 预检请求时不带凭据。
    if !authorized && req.method() != Method::OPTIONS {
        res.render(StatusError::unauthorized());
        ctrl.skip_rest();
    }
}

fn uploads() -> Router {
    Router::new()
        .hoop(require_token)
        .push(Tus::new().path("/files").into_router())
}
```

## 清理未完成的上传

默认情况下，未完成的上传会一直保留。请在存储上设置过期时间，并定期调用 `delete_expired`，Salvo 不会自动执行它。

```rust
use std::time::Duration;

use salvo::tus::{DiskStore, Tus};

let store = DiskStore::new()
    .disk_root("uploads")
    .expiration(Duration::from_secs(24 * 60 * 60));
let tus = Tus::new().path("/files").store(store);

let cleaner = tus.clone();
tokio::spawn(async move {
    let mut interval = tokio::time::interval(Duration::from_secs(60 * 60));
    loop {
        interval.tick().await;
        match cleaner.delete_expired().await {
            Ok(count) => tracing::info!(count, "removed expired uploads"),
            Err(error) => tracing::error!(%error, "failed to remove expired uploads"),
        }
    }
});

let router = Router::new().push(tus.into_router());
```

时间从创建上传时算起，而不是从最后一次发送数据算起。过期后，对未完成的上传发送 `HEAD`、`PATCH` 和 `GET` 会得到 410。已完成的上传不会过期。

## 存储

默认使用 `DiskStore`，它会在根目录下创建三个目录：

- `data` 存放文件。上传过程中文件名是 `<id>.bin`；完成后会按元数据中的 `filename` 重命名，如果重名则使用 `<name>-<id>.<ext>`。元数据中没有文件名时，用 `<id>` 加上 `filetype` 的子类型作为扩展名，否则保持 `<id>.bin`。不安全的文件名会被忽略，所以最终路径应在 `on_upload_finish` 中从 `upload.storage` 读取。
- `metadata` 为每个上传保存一个 JSON 文件，`metadata-tmp` 用于原子地替换这些文件。

要使用其他存储，请实现 `DataStore` trait 并传给 `store`。内置的 `GET` 路由只支持 `StoreInfo::type_name` 为 `"file"` 的上传。

## 多进程部署

对同一个上传的请求由锁保证依次执行。默认的 `MemoryLocker` 只在单个进程内有效。如果多个进程共用一个存储目录，请基于它们共享的服务（例如 Redis 或 PostgreSQL 的 advisory lock）实现 `Locker` trait，并传给 `locker`。等待锁的时间超过 `lock_drain_timeout`（3 秒）时返回 503。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `path(path)` | `/tus-files` | 路由路径。 |
| `max_size(MaxSize)` | `Fixed(2 GiB)` | 单个上传的大小上限，超出返回 413。`Fixed(0)` 表示不限制，`Dynamic` 按请求计算。 |
| `storage_root(path)` | `./tus-upload-files` | 默认存储的目录，会替换之前设置的存储。 |
| `store(store)` | `DiskStore` | 存储后端。 |
| `locker(locker)` | `MemoryLocker` | 锁的实现。 |
| `upload_id_naming_function(f)` | UUID v4 | 生成 ID。只能包含 ASCII 字母、数字、`-` 和 `_`，最多 256 个字符，否则返回 400。 |
| `generate_url_function(f)` | 无 | 生成 `Location` 中的 URL。 |
| `absolute_location(origin)` | 关闭 | 使用指定的源（例如 `https://example.com`）发送绝对地址的 `Location`。 |
| `allowed_origins(list)` | 空，即 `*` | 允许从浏览器上传的源。 |
| `allowed_headers(list)`、`exposed_headers(list)` | tus 协议的头 | 额外的 CORS 头。 |
| `allow_credentials(bool)` | `false` | 对明确列出的源发送 `Access-Control-Allow-Credentials`。 |

还有两个选项是 `TusOptions` 的字段，通过 `options_mut()` 设置：`lock_drain_timeout: Option<u64>`，单位是毫秒；`disable_termination_for_finished_uploads`，开启后删除已完成的上传会得到 403。

## 行为说明

- 除 `OPTIONS` 外，所有请求都需要 `Tus-Resumable: 1.0.0` 请求头，缺少时返回 412。`GET` 也不例外，所以无法直接用链接打开上传的文件。已完成的文件请通过[静态文件](/guide/features/serve-static)或自己的 Handler 提供。
- `PATCH` 的偏移量与已保存的不一致时返回 409，内容类型不对时返回 415。ID 不存在时返回 404。
- 支持的扩展有 `creation`、`creation-with-upload`、`creation-defer-length`、`termination`，设置了过期时间后还有 `expiration`。
- 这些路由会自己发送 CORS 响应头并处理预检请求。请在这里配置允许的源，不要再给它们添加 [CORS](/guide/features/cors) 中间件。
- 请保留默认的 `relative_location`，或使用 `absolute_location`。如果只设置 `relative_location(false)`，URL 会由客户端可控的 `Host` 请求头拼出来。
- 服务器前面的代理必须允许与单个分块一样大的请求体，并且最好不要缓冲它。

## 相关内容

- [上传文件](/guide/topics/upload-file)
- [静态文件](/guide/features/serve-static)
- [示例：upload-files-tus](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/upload-files-tus)
