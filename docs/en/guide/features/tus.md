---
title: Resumable uploads
description: Accept large uploads that survive interruptions with the tus protocol, configuring size limits, storage, hooks, expiration and locking.
---

# Resumable uploads

`Tus` implements the server side of the [tus 1.0.0](https://tus.io/protocols/resumable-upload) protocol. The client creates an upload, sends the file in one or more requests and, after an interruption, continues at the last stored byte. Use it for large files or unreliable networks; for ordinary forms see [Upload files](/guide/topics/upload-file).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["tus"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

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

In the browser, use [tus-js-client](https://github.com/tus/tus-js-client):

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

Leave `parallelUploads` at 1. The concatenation extension it needs is not implemented, and such requests get 501.

The same exchange with curl:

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

## Routes

`into_router()` returns a router with these routes:

| Method | Path | Purpose | Success |
| --- | --- | --- | --- |
| `OPTIONS` | `/files` | Version, extensions and maximum size | 204 |
| `POST` | `/files` | Create an upload, optionally with the first bytes | 201 with `Location` |
| `HEAD` | `/files/{id}` | Current offset | 200 with `Upload-Offset` |
| `PATCH` | `/files/{id}` | Append bytes at `Upload-Offset` | 204 |
| `DELETE` | `/files/{id}` | Remove the upload and its file | 204 |
| `GET` | `/files/{id}` | Download the bytes stored so far | 200 or 206 |

`Location` consists of the configured `path` and the ID. It does not include the path of a parent router, so either give `Tus` the full path (`.path("/api/files")` on the root router) or build the URL yourself:

```rust
use salvo::tus::Tus;

let tus = Tus::new()
    .path("/files")
    .generate_url_function(|_req, ctx| Ok(format!("/api{}/{}", ctx.path, ctx.id)));
let router = Router::with_path("api").push(tus.into_router());
```

## Validate and process uploads

`on_upload_create` runs before anything is stored. Return an error to reject the upload, or an `UploadPatch` to replace the metadata. `on_upload_finish` runs after the last byte is stored and can change the status, headers and body of that response.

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

- The hooks receive `&Request` but return a `'static` future. Read headers or extensions before the `async move` block and move the values into it.
- Metadata comes from the client and is not checked. `get_text` returns an error for values that are not UTF-8.
- `on_upload_finish` is called at most once per upload. If it fails, the client receives the error status, but the file stays and the hook is not repeated. For work that must not be lost, record a job in your database and periodically compare it with the finished uploads.
- `on_incoming_request` receives the ID at the start of every `POST`, `HEAD`, `PATCH`, `GET` and `DELETE` and cannot reject the request. Use a hoop on the router for access control.

## Require authentication

Anyone who knows the ID of an upload can read, continue and delete it. The default IDs are random UUIDs, but they are not a replacement for a login. Put an authentication hoop in front of the routes:

```rust
use salvo::http::Method;
use salvo::prelude::*;
use salvo::tus::Tus;

#[handler]
async fn require_token(req: &mut Request, res: &mut Response, ctrl: &mut FlowCtrl) {
    // Replace this comparison with your own check.
    let authorized = req.header::<String>("authorization").as_deref() == Some("Bearer secret");
    // Browsers send CORS preflight requests without credentials.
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

## Expire unfinished uploads

Unfinished uploads are kept forever by default. Set an expiration on the store and call `delete_expired` regularly; Salvo does not schedule it.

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

The time counts from creation, not from the last chunk. After it, `HEAD`, `PATCH` and `GET` for the unfinished upload get 410. Finished uploads never expire.

## Storage

`DiskStore` is the default. It creates three directories below its root:

- `data` holds the files. While an upload is running the name is `<id>.bin`. When it is complete, the file is renamed to the `filename` from the metadata, or to `<name>-<id>.<ext>` if that name is taken. Without a file name in the metadata it is `<id>` with the subtype of `filetype` as extension, or stays `<id>.bin`. Unsafe names are ignored, so read the final path from `upload.storage` in `on_upload_finish`.
- `metadata` holds one JSON file per upload, and `metadata-tmp` is used to replace those atomically.

For another backend, implement the `DataStore` trait and pass it to `store`. The built-in `GET` route only serves uploads whose `StoreInfo::type_name` is `"file"`.

## Several processes

Requests for the same upload are serialized by a lock. The default `MemoryLocker` works within one process. If several processes share one storage directory, implement the `Locker` trait on something they share, for example Redis or PostgreSQL advisory locks, and pass it to `locker`. A request that waits longer than `lock_drain_timeout` (3 seconds) gets 503.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `path(path)` | `/tus-files` | Path of the routes. |
| `max_size(MaxSize)` | `Fixed(2 GiB)` | Largest upload; more gets 413. `Fixed(0)` removes the limit. `Dynamic` computes it per request. |
| `storage_root(path)` | `./tus-upload-files` | Directory of the default store. Replaces a store set before. |
| `store(store)` | `DiskStore` | Storage backend. |
| `locker(locker)` | `MemoryLocker` | Lock provider. |
| `upload_id_naming_function(f)` | UUID v4 | Creates the ID. Only ASCII letters, digits, `-` and `_`, at most 256 characters; anything else gives 400. |
| `generate_url_function(f)` | none | Builds the `Location` URL. |
| `absolute_location(origin)` | off | Sends absolute `Location` URLs with this origin, such as `https://example.com`. |
| `allowed_origins(list)` | empty: `*` | Origins that may upload from a browser. |
| `allowed_headers(list)`, `exposed_headers(list)` | tus headers | Additional CORS headers. |
| `allow_credentials(bool)` | `false` | Send `Access-Control-Allow-Credentials` to origins listed by name. |

Two options are fields of `TusOptions`, available through `options_mut()`: `lock_drain_timeout: Option<u64>` in milliseconds, and `disable_termination_for_finished_uploads`, which answers `DELETE` for a finished upload with 403.

## Behavior

- Every request except `OPTIONS` needs the header `Tus-Resumable: 1.0.0` and gets 412 without it. That includes `GET`, so a plain link to an upload does not work. Offer finished files through [static files](/guide/features/serve-static) or your own handler.
- `PATCH` with an offset other than the stored one gets 409, with a wrong content type 415. An unknown ID gets 404.
- Supported extensions are `creation`, `creation-with-upload`, `creation-defer-length`, `termination` and, with an expiration, `expiration`.
- The routes send their own CORS headers and answer preflight requests. Configure origins here instead of adding the [CORS](/guide/features/cors) middleware to them.
- Keep `relative_location` on, or use `absolute_location`. With `relative_location(false)` alone, the URL is built from the `Host` header, which the client controls.
- A proxy in front of the server must allow bodies as large as one chunk, and should not buffer them.

## Related

- [Upload files](/guide/topics/upload-file)
- [Static files](/guide/features/serve-static)
- [Example: upload-files-tus](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/upload-files-tus)
