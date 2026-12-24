---
title: 末尾斜杠
description: 把 URL 重定向到统一的形式（末尾带或不带斜杠），并选择哪些路径参与以及使用哪个重定向状态码。
---

# 末尾斜杠

Router 会忽略路径末尾的斜杠：`Router::with_path("articles")` 同时响应 `/articles` 和 `/articles/`。`add_slash` 和 `remove_slash` 会把其中一种重定向到另一种，让每个页面只有一个 URL。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["trailing-slash"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

重定向到不带斜杠的 URL：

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
`skipper` 这一行不能省。`remove_slash` 默认只重定向最后一段含有点号的路径，例如 `/logo.svg/`，而 `/articles/` 会原样放过。
:::

## 添加斜杠

```rust
use salvo::trailing_slash::add_slash;

let router = Router::new()
    .hoop(add_slash())
    .push(Router::with_path("docs").get(show_docs));
```

`/docs` 会重定向到 `/docs/`。页面里的相对链接取决于这一点：在 `/docs/` 上，`style.css` 指的是 `/docs/style.css`；在 `/docs` 上则是 `/style.css`。最后一段含有点号的路径不变，例如 `/docs/logo.svg`。

## 选择路径

skipper 对不需要重定向的请求返回 `true`。自己写的 skipper 会替换默认的：

```rust
use salvo::trailing_slash::add_slash;

let slash = add_slash().skipper(|req: &mut Request, _depot: &Depot| {
    let path = req.uri().path();
    path.starts_with("/api/") || path.rsplit('/').next().is_some_and(|name| name.contains('.'))
});
```

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `skipper(f)` | 见下表 | `f` 返回 `true` 的请求保持原样 |
| `redirect_code(status)` | `301 Moved Permanently` | 重定向的状态码；设为 3xx 以外的值时不会重定向，并记录一条错误日志 |

| 函数 | 默认 skipper 放过的路径 |
| --- | --- |
| `add_slash()` | 最后一段含有点号的路径 |
| `remove_slash()` | 最后一段**不含**点号的路径 |

## 行为说明

- 查询参数会保留。`Location` 只包含路径和查询参数，不包含主机。
- 根路径 `/` 不会重定向。末尾有多个斜杠时，`remove_slash` 会一次全部去掉。
- 遇到 `301`，浏览器会把 `POST` 改成 `GET` 并丢掉请求体。如果涉及 `GET` 以外的方法，请像上面那样用 `308 Permanent Redirect`，或者用 `307 Temporary Redirect`。
- 浏览器会记住 `301` 和 `308`，调试时先用 `307`。
- 挂在 `Router` 上时，只重定向匹配到路由的路径。用 `Service::new(router).hoop(...)` 时，不存在的路径也会先重定向，然后才返回 `404`。

## 相关内容

- [Router](/guide/concepts/router)
- [静态文件](/guide/features/serve-static)
- [强制 HTTPS](/guide/features/force-https)
- [示例：trailing-slash](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/trailing-slash)
