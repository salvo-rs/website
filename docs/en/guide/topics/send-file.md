---
title: Send files
description: Send files from handlers for display or download, with ranges, caching headers and the right content type, and without path traversal.
---

# Send files

`NamedFile` sends a file from disk with its content type, caching headers and support for ranges. Use it in handlers that decide which file to send. To publish a whole directory, use [Static files](/guide/features/serve-static).

## Dependencies

Everything on this page is in the default feature `fs`:

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

One route shows a file in the browser, the other offers it as a download with a readable name:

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

A missing file is a 404. A directory or a file that cannot be read is a 500.

## Three ways to send a file

| Call | Missing file | Use |
| --- | --- | --- |
| `res.send_file(path, req.headers()).await` | 404 | no options needed |
| `NamedFile::builder(path)...send(req.headers(), res).await` | 404 | with options |
| return `NamedFile::open(path).await` or `builder(path).build().await` as `Result<NamedFile, salvo::Error>` | 500 | when you handle a missing file yourself |

```rust
use salvo::fs::NamedFile;

#[handler]
async fn terms() -> Result<NamedFile, StatusError> {
    NamedFile::open("data/terms.html")
        .await
        .map_err(|error| StatusError::not_found().cause(error))
}
```

Pass `req.headers()` as it is. Ranges and conditional requests depend on it.

## Show or download

By default, text, images, audio, video, JavaScript and JSON are sent with `Content-Disposition: inline`. Everything else, for example PDF, is an `attachment` that the browser saves. SVG and XML are attachments too, because they can contain scripts.

| Method of the builder | Effect |
| --- | --- |
| `attached_name("Report.csv")` | always a download, with this name |
| `disposition_type("inline")` | show the file in the browser, for example a PDF |
| `disposition_type("attachment")` | download under the name of the file on disk |

Names with characters outside ASCII are sent in the `filename*` form, and quotes are escaped.

:::warning
HTML is text and therefore `inline`. If users can upload files, send them with `attached_name`, otherwise an uploaded page runs its scripts on your domain.
:::

## Choose the file safely

A path parameter can contain anything: for `/files/..%2fsecret.txt`, `req.param::<String>("name")` is `../secret.txt`. Prefer a number or UUID and build the path yourself, as in the example, or look up the path in a database. If the client has to send a file name, accept only a single normal component:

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

This allows every file in the directory, including hidden ones, and follows symbolic links. For subdirectories use `StaticDir`, which has these checks built in.

## Send generated or remote content

`ReadSeeker` gives any reader that implements `AsyncRead` and `AsyncSeek` the same support for ranges. Set the content type yourself:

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

`last_modified(time)` and `etag(tag)` add the headers for conditional requests. For content whose length is not known, [stream the body](/guide/concepts/response).

## Options

Methods of `NamedFile::builder(path)`:

| Method | Default | Effect |
| --- | --- | --- |
| `content_type(mime)` | from the file extension | `Content-Type` |
| `content_encoding(name)` | none; `gzip` for `.svgz` | for files that are already compressed |
| `attached_name(name)`, `disposition_type(kind)` | see above | `Content-Disposition` |
| `use_etag(bool)` | `true` | send `ETag` |
| `use_last_modified(bool)` | `true` | send `Last-Modified` |
| `use_content_type_options(bool)` | `true` | send `X-Content-Type-Options: nosniff` |
| `preload_threshold(bytes)` | 1 MiB | files up to this size are read into memory at once; 0 turns it off |
| `buffer_size(bytes)` | 1 MiB | size of the chunks in which larger files are read |
| `max_length(bytes)` | whole file | send at most this many bytes from the start |

## Behavior

| Request | Response |
| --- | --- |
| `If-None-Match` or `If-Modified-Since`, file unchanged | 304 without body |
| `If-Match` or `If-Unmodified-Since` not fulfilled | 412 |
| `Range: bytes=0-999` | 206 with `Content-Range` |
| `Range` with several ranges | 200 with the whole file |
| `Range` outside the file | 416 with `Content-Range: bytes */<length>` |
| `Range` with an `If-Range` that does not match | 200 with the whole file |

- The content type comes from the extension; unknown extensions are `application/octet-stream`. For a file without an extension, and for the charset of text files, the first 1024 bytes are examined.
- A `Content-Type` already set on the response is kept.
- No `Cache-Control` header is sent. Add one with `res.add_header` if browsers should not revalidate the file each time.

## Related

- [Static files](/guide/features/serve-static)
- [Upload files](/guide/topics/upload-file)
- [Response](/guide/concepts/response)
- [Caching headers](/guide/features/caching-headers)
