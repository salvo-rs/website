---
title: Trailing slash
description: Redirect URLs to one form, with or without a slash at the end, and choose which paths and which redirect status are used.
---

# Trailing slash

The router ignores a slash at the end of a path: `Router::with_path("articles")` answers both `/articles` and `/articles/`. `add_slash` and `remove_slash` redirect one form to the other, so that each page has a single URL.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["trailing-slash"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

Redirect to the URL without the slash:

```rust
use salvo::prelude::*;
use salvo::trailing_slash::remove_slash;

#[handler]
async fn list_articles() -> &'static str {
    "articles"
}

#[tokio::main]
async fn main() {
    let slash = remove_slash()
        .skipper(|_req: &mut Request, _depot: &Depot| false)
        .redirect_code(StatusCode::PERMANENT_REDIRECT);
    let router = Router::new()
        .hoop(slash)
        .push(Router::with_path("articles").get(list_articles));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -o /dev/null -w "%{http_code} %{redirect_url}\n" "http://127.0.0.1:8698/articles/?page=2"
# 308 http://127.0.0.1:8698/articles?page=2
```

:::warning
The `skipper` line is needed. By default `remove_slash` redirects only paths whose last segment contains a dot, such as `/logo.svg/`, and leaves `/articles/` alone.
:::

## Add a slash

```rust
use salvo::trailing_slash::add_slash;

let router = Router::new()
    .hoop(add_slash())
    .push(Router::with_path("docs").get(show_docs));
```

`/docs` is redirected to `/docs/`. Relative links in a page depend on this: `style.css` on `/docs/` means `/docs/style.css`, on `/docs` it means `/style.css`. Paths with a dot in the last segment, such as `/docs/logo.svg`, are not changed.

## Choose the paths

The skipper returns `true` for requests that should not be redirected. Your own replaces the default:

```rust
use salvo::trailing_slash::add_slash;

let slash = add_slash().skipper(|req: &mut Request, _depot: &Depot| {
    let path = req.uri().path();
    path.starts_with("/api/") || path.rsplit('/').next().is_some_and(|name| name.contains('.'))
});
```

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `skipper(f)` | see below | Requests for which `f` returns `true` are left alone |
| `redirect_code(status)` | `301 Moved Permanently` | Status of the redirect; a status outside 3xx disables it and logs an error |

| Function | Default skipper leaves alone |
| --- | --- |
| `add_slash()` | paths with a dot in the last segment |
| `remove_slash()` | paths **without** a dot in the last segment |

## Behavior

- The query string is kept. `Location` contains only path and query, never a host.
- The root path `/` is never redirected. `remove_slash` removes all slashes at the end at once.
- On a `301`, browsers turn a `POST` into a `GET` and lose the body. Use `308 Permanent Redirect` as above, or `307 Temporary Redirect`, if other methods than `GET` are affected.
- Browsers remember `301` and `308`. Try the setup with `307` first.
- On a `Router`, only paths that match a route are redirected. With `Service::new(router).hoop(...)` unknown paths are redirected first and then answered with `404`.

## Related

- [Router](/guide/concepts/router)
- [Static files](/guide/features/serve-static)
- [Force HTTPS](/guide/features/force-https)
- [Example: trailing-slash](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/trailing-slash)
