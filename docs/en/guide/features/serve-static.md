---
title: Static files
description: Serve directories, single files or embedded assets with StaticDir, StaticFile and rust-embed, including single-page apps, precompressed files and access control.
---

# Static files

`StaticDir` serves files from one or more directories, `StaticFile` serves one file, and `StaticEmbed` serves files compiled into the binary with `rust-embed`. All three are handlers that you attach to a route.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["serve-static"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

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

`GET /assets/css/app.css` returns `static/css/app.css`, and `GET /assets/` returns `static/index.html`. Relative directories are resolved from the working directory of the process, not from the location of the binary.

The route of a `StaticDir` or `StaticEmbed` must end in a wildcard such as `{*path}`; the part it matches is the path of the file. The name does not matter. `{*path}` also matches an empty rest, so `/assets` reaches the handler too.

## Search several directories

Directories are searched in the given order and the first match wins:

```rust
use salvo::serve_static::StaticDir;

let router = Router::with_path("{*path}").get(StaticDir::new(["overrides", "static"]));
```

## Serve a single-page app

`fallback` names a file, relative to the directory, that is returned with status 200 when nothing else matches. The client-side router then handles the URL.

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

Without the `{**rest}` route under `api`, a request for an unknown API path would continue to `{*path}` and receive `index.html` with status 200. The same happens to missing assets: `GET /missing.js` returns the HTML page.

## Embed files in the binary

`StaticEmbed` reads from a type that derives `RustEmbed`. The release binary then needs no files next to it.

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

- `folder` is relative to `Cargo.toml`. In debug builds `rust-embed` reads the files from disk on every request; enable its `debug-embed` feature to embed them there too.
- `StaticEmbed` has two options, `defaults` and `fallback`. It has no directory listing, compressed variants or dot-file filter: every embedded file is served, including `.env`. Keep such files out of the folder, or skip them with `#[exclude = "..."]` (feature `include-exclude` of `rust-embed`).

To return one embedded file from your own handler, use `render` from `EmbeddedFileExt`:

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

`render` derives the content type from the extension in the request path. If the URL has no extension, call `salvo::serve_static::render_embedded_file(file, req, res, Some(mime))` instead.

## List directories

`auto_list(true)` returns a listing for a directory that has none of the default files. The format follows the `Accept` header: HTML (also when the header is missing), JSON, XML or plain text; anything else gets 406.

```rust
use salvo::serve_static::StaticDir;

let router = Router::with_path("files/{*path}")
    .get(StaticDir::new("files").auto_list(true).listing_limits(1_000, 512 * 1024));
```

A directory with more entries than the first limit, or a listing larger in bytes than the second, gets 503 instead of a truncated list. Hidden and excluded entries count towards the limit.

## Serve precompressed files

If `app.js.br`, `app.js.zst`, `app.js.gz` or `app.js.deflate` exists next to `app.js`, `StaticDir` picks the one the client prefers according to `Accept-Encoding` and sets `Content-Encoding`. This is on by default and costs no CPU at request time. Create the files in your build, for example with `gzip -k -9 dist/*.js`. A variant is only used when it exists; files are never compressed on the fly (see [Compression](/guide/features/compression) for that).

## Restrict access

`authorize` decides per file with access to the request and the depot. It runs for directories, default files, the fallback, compressed variants and each entry of a listing. Returning `false` gives 404.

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

Implement the `StaticResourceAuthorizer` trait if the check has to be async. To protect the whole directory, an authentication hoop on the router is enough.

## Set Cache-Control

Responses carry `ETag` but no `Cache-Control`. Add it in a hoop, for example for files with a hash in their name:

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

## StaticDir options

| Method | Default | Effect |
| --- | --- | --- |
| `defaults(names)` | none | File names tried for a directory, in order, such as `"index.html"` or `["index.html", "index.htm"]`. |
| `fallback(path)` | none | File returned when nothing matches. Must be a relative path inside the directory. |
| `auto_list(bool)` | `false` | List directories without a default file. |
| `listing_limits(entries, bytes)` | 10,000 and 2 MiB | Limits of a listing; exceeding one gives 503. |
| `include_dot_files(bool)` | `false` | Serve and list names that start with a dot, and files below such directories. |
| `exclude(filter)` | none | `Fn(&str) -> bool` that hides a file when it returns `true`. The argument is the path including the root, so test it with `ends_with` or `contains`. Can be called several times. |
| `authorize(authorizer)` | none | Access decision per file, see above. |
| `symlink_policy(policy)` | `SymlinkPolicy::Deny` | `WithinRoot` follows links whose target stays inside the directory. The directory itself may be a link in either case. |
| `strict_path_check(bool)` | `true` | The URL must use the exact spelling and case of the file name, also on Windows and macOS. |
| `compressed_variation(algo, exts)` | `br`, `zst`, `gz`, `deflate` | Extensions of precompressed files for one `CompressionAlgo`, comma-separated. |
| `disposition_type(type)` | by content type | `"inline"` or `"attachment"` for every file. |
| `use_content_type_options(bool)` | `true` | Send `X-Content-Type-Options: nosniff`. |
| `chunk_size(bytes)` | 1 MiB | Read size when streaming a large file. |
| `preload_threshold(bytes)` | 1 MiB | Files up to this size are read into memory and sent at once. |

`StaticFile` has `chunk_size`, `preload_threshold`, `disposition_type`, `use_content_type_options` and `attached_name(name)`, which sends the file as a download with that name.

## Behavior

- Conditional requests (`If-None-Match`, `If-Modified-Since`) return 304, and a `Range` header returns 206, or 416 if it cannot be satisfied. Embedded files have an `ETag` but no `Last-Modified`.
- `HEAD` works on a route registered with `get`. Other methods get 405.
- A directory requested without a trailing slash is redirected with 302 to the path with one, so that relative links in the page work. `StaticEmbed` does not do this for the mount point itself: `/assets` returns the default file directly.
- `..` is resolved before routing and cannot leave the directory. An encoded separator inside a segment (`%2F`, `%5C`) gives 400.
- Dot files, excluded files and missing files look the same: 404, or the fallback if there is one. A rejected symbolic link, a wrong spelling and a denied authorization always give 404, without trying the fallback.
- Text, images, audio and video are sent with `Content-Disposition: inline`; everything else, and XML including SVG, as `attachment`. An `<img>` tag still shows such an SVG; opening its URL downloads it.

:::warning User uploads
Do not let users write into a directory that is served with `disposition_type("inline")`: an SVG or HTML file opened directly runs its script in your origin. HTML is served inline even by default, so set `disposition_type("attachment")` for uploads or serve them from another domain.
:::

## Related

- [Send a file](/guide/topics/send-file)
- [Caching headers](/guide/features/caching-headers)
- [Compression](/guide/features/compression)
- Examples: [static-dir-list](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/static-dir-list), [static-embed-files](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/static-embed-files)
