---
title: Upload files
description: Receive single and multiple files from multipart forms, save them safely under your own names, and raise the 64 KiB default size limit.
---

# Upload files

Files in a `multipart/form-data` request are written to temporary files on disk. A handler gets them as `FormFile` parameters or from `req.file(name)`, and copies those it wants to keep.

## Dependencies

Multipart parsing is in the default feature `multipart`. `size-limiter` adds the middleware that raises the size limit:

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["size-limiter"] }
tokio = { version = "1", features = ["fs", "macros", "rt-multi-thread"] }
uuid = { version = "1", features = ["v4"] }
```

## Example

Accept one image of up to 10 MiB and store it under a generated name:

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

The name of the parameter, `file`, is the name of the form field. If the field is missing the client gets 400, and 413 if the request is too large.

## Never trust what the client says about a file

:::danger
Do not use `file.name()` in a path. Salvo removes characters such as `/` and `\` from it, but the client still chooses the name and the extension: it can overwrite an existing file, be `..`, or end in `.html` and run scripts when you serve it.
:::

- Generate the name yourself and take the extension from a fixed list, as in the example. Store the original name in a database if you want to show it, and escape it like any other input.
- `content_type()` is also sent by the client. If it matters that a file really is an image, check its first bytes or decode it.
- Save uploads outside the directory of your static files and source code. Deliver them with [Send files](/guide/topics/send-file).

## Accept several files

`FormFiles` collects all files of one field, for example from `<input type="file" name="photos" multiple>`:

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

## Read files and fields from the request

The methods of `Request` cover optional files and text fields of the same form:

```rust
let title = req.form::<String>("title").await.unwrap_or_default();

if let Some(cover) = req.try_file("cover").await? {
    println!("{title}: {} bytes in {}", cover.size(), cover.path().display());
}
```

| Method | Returns |
| --- | --- |
| `req.try_file("name").await` | `Result<Option<&FilePart>, ParseError>`, the first file of the field |
| `req.try_files("name").await` | `Result<Option<&Vec<FilePart>>, ParseError>`, all files of the field |
| `req.try_first_file().await` | `Result<Option<&FilePart>, ParseError>`, a file of any field |
| `req.try_all_files().await` | `Result<Vec<&FilePart>, ParseError>`, the files of all fields |
| `req.form_data().await` | `Result<&FormData, ParseError>`, with the maps `fields` and `files` |

Without `try_` they return `None` or an empty list for every error, so a file that is too large looks like a missing one.

## FilePart and FormFile

| Method | Returns |
| --- | --- |
| `path()` | the temporary file |
| `size()` | the size in bytes, as received |
| `name()` | `Option<&str>`, the file name sent by the client, without the characters `/ \ < > : " \| ? *` |
| `content_type()` | `Option<Mime>`, sent by the client |
| `headers()` | the headers of this part |
| `do_not_delete_on_drop()` | keeps the temporary file; you have to delete it. `FilePart` only |

The temporary file is deleted when the last clone of the `FilePart` or `FormFile` is dropped, normally at the end of the request. To process a file after the response, move the `FormFile` into the spawned task.

## Limits

| Limit | Default | Change it with | When exceeded |
| --- | --- | --- | --- |
| Size of the whole request | 64 KiB | `max_size(bytes)` or `SecureMaxSize::new(bytes)` as middleware | 413 |
| Number of parts | 128 | `FormLimits::new().max_parts(n)` as middleware | 413 |
| Number of files | 32 | `FormLimits::new().max_files(n)` as middleware | 413 |

```rust
use salvo::http::form::FormLimits;

let router = Router::with_path("photos")
    .hoop(max_size(200 * 1024 * 1024))
    .hoop(FormLimits::new().max_files(100))
    .post(upload);
```

There is no separate limit for one file. Check `size()` in the handler if you need it. [Size limiter](/guide/features/size-limiter) compares the ways to set the size.

## Receive a file without a form

For large files or programs as clients, let the request body be the file. The handler reads it chunk by chunk, and no temporary file is written:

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

It needs `futures-util = "0.3"` and the feature `io-util` of `tokio`. `limit_body` is important here: nothing else limits a body that you read yourself. An upload that breaks off leaves a partial file, so delete it or write to a temporary name first. For uploads that can be resumed use [tus](/guide/features/tus).

## Behavior

- The whole form is received and parsed before the first file is available. Files go to disk, text fields stay in memory.
- Temporary files are in the system's temporary directory (`TMPDIR` on Unix). If that is full or not writable, reading the form fails, and an extractor responds with 400.
- A request that is not a form gives `ParseError::NotFormData`, which is a 400.
- With `#[endpoint]` instead of `#[handler]`, `FormFile` and `FormFiles` appear in the OpenAPI document as a multipart request body.

## Related

- [Size limiter](/guide/features/size-limiter)
- [Resumable uploads with tus](/guide/features/tus)
- [Send files](/guide/topics/send-file)
- [Request](/guide/concepts/request)
- [Example: upload-file](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/upload-file)
