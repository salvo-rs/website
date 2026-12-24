---
title: Router
description: 用 Router 树把路径、请求方法和主机映射到 Handler，并查阅路径语法、匹配顺序以及 404 与 405 规则。
---

# Router

`Router` 决定一个请求由哪个 Handler 处理。每个 Router 可以有过滤条件（路径、请求方法、主机）、中间件、一个可选的 Handler 和若干子 Router，整个应用就是一棵 Router 树。

## 依赖

路由属于默认 Feature：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

```rust
use salvo::prelude::*;

#[handler]
async fn list_users() -> &'static str {
    "all users"
}

#[handler]
async fn create_user() -> (StatusCode, &'static str) {
    (StatusCode::CREATED, "created")
}

#[handler]
async fn show_user(req: &mut Request) -> Result<String, StatusError> {
    let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
    Ok(format!("user {id}"))
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("users")
        .get(list_users)
        .post(create_user)
        .push(Router::with_path("{id:num}").get(show_user));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl http://127.0.0.1:8698/users/7
# user 7
curl -i -X DELETE http://127.0.0.1:8698/users/7
# HTTP/1.1 405 Method Not Allowed
# allow: GET, HEAD
```

## 路径语法

| 写法 | 匹配 | 不匹配 | 参数 |
| --- | --- | --- | --- |
| `users/me` | `/users/me` | `/Users/me` | |
| `users/{id}` | `/users/7`、`/users/ann` | `/users`、`/users/7/posts` | `id` |
| `users/{id:num}` | `/users/7` | `/users/ann`、`/users/-7` | `id`，ASCII 数字 |
| `commits/{sha:hex}` | `/commits/9fceb02` | `/commits/main` | `sha`，ASCII 十六进制数字 |
| `files/{name}.{ext}` | `/files/a.tar.gz` | `/files/readme` | `name` = `a.tar`，`ext` = `gz` |
| `static/{*path}` | `/static`、`/static/css/site.css` | | `path`，任意多段 |

- 路径按 `/` 分段。写法中开头、结尾和重复的斜杠都会被忽略。
- 匹配区分大小写。
- 同一个写法里参数名不能重复。子 Router 使用了与父级相同的参数名时，子级的值会覆盖父级的值。

### 限制长度

`num` 和 `hex` 可以带长度，用圆括号或方括号都行：

| 约束 | 字符数 |
| --- | --- |
| `{id:num(4)}` | 正好 4 个 |
| `{id:num(2..)}` | 至少 2 个 |
| `{id:num(..=6)}` | 1 到 6 个 |
| `{id:num(2..6)}` | 2 到 5 个 |
| `{id:num(2..=6)}` | 2 到 6 个 |

### 正则表达式

`{name|regex}` 必须匹配整个值，不需要写 `^` 和 `$`。正则里有反斜杠，建议用原始字符串：

```rust
let router = Router::with_path(r"archive/{year|\d{4}}/{slug|[a-z0-9-]+}").get(show_article);
```

### 一段中包含多个参数

普通文本、`{name}` 和 `{name|regex}` 可以在同一段里组合。两个参数之间必须隔着文本或正则；`num` 和 `hex` 只有独占一段时才能用。

```rust
let router = Router::with_path(r"images/{id}-{width|\d+}x{height|\d+}.{ext|png|webp}").get(show_file);
```

不带正则的参数会尽可能多地匹配，也可以为空：`file-{id}.txt` 同样匹配 `/file-.txt`。

### 通配符

通配符匹配剩余的全部路径，只能放在最后。

| 写法 | 剩余路径 | `/files` | `/files/a` | `/files/a/b` |
| --- | --- | --- | --- | --- |
| `files/{*rest}` 或 `files/{**rest}` | 任意多段 | 匹配，`""` | 匹配，`"a"` | 匹配，`"a/b"` |
| `files/{*+rest}` | 至少一段 | 不匹配 | 匹配，`"a"` | 匹配，`"a/b"` |
| `files/{*?rest}` | 最多一段 | 匹配，`""` | 匹配，`"a"` | 不匹配 |

参数名不含星号，用 `req.param::<String>("rest")` 读取。值里会保留末尾的斜杠。通配符也可以加正则限制，例如 `{*rest|(css|js)/.+}`。

### 注册自定义约束

`PathFilter::register_wisp_builder` 注册一个可以像 `num` 一样使用的名字。它对整个进程生效，必须在创建用到它的 Router 之前调用。

```rust
use salvo::routing::PathFilter;
use salvo::routing::filters::CharsWispBuilder;

PathFilter::register_wisp_builder(
    "username",
    CharsWispBuilder::new(|ch| ch.is_ascii_alphanumeric() || ch == '_'),
);
let router = Router::with_path("people/{name:username(3..=20)}").get(show_user);
```

`PathFilter::register_wisp_regex("guid", regex)` 用 `regex::Regex` 做同样的事。

### 写错的路径

遇到无法解析的写法，`Router::with_path` 和 `path` 不会 panic，而是记录一条错误日志，并且这个 Router 永远不匹配，它下面的路由都返回 404。如果写法来自配置等外部输入，请用 `Router::try_with_path` 或 `try_path`，它们返回 `Result`。

## 组织 Router 树

`push` 添加子 Router。子级的路径接在父级路径之后，用 `hoop` 添加的中间件对当前 Router 及其所有子级生效。

```rust
let users = Router::with_path("users")
    .get(list_users)
    .post(create_user)
    .push(
        Router::with_path("{id:num}")
            .get(show_user)
            .patch(update_user)
            .delete(delete_user),
    );

let router = Router::new()
    .get(home)
    .push(Router::with_path("api").hoop(require_login).push(users));
```

没有路径的 Router 不改变路径，可以用它给同一路径下的一部分路由加中间件：

```rust
let router = Router::with_path("articles")
    .push(
        Router::new()
            .get(list_articles)
            .push(Router::with_path("{id}").get(show_article)),
    )
    .push(Router::new().hoop(require_login).post(create_article));
```

`then` 在链式调用中对 Router 执行一个闭包，适合按条件添加路由：

```rust
let debug = std::env::var("DEBUG").is_ok();
let router = Router::new().get(home).then(|router| {
    if debug {
        router.push(Router::with_path("debug").get(list_users))
    } else {
        router
    }
});
```

`println!("{router:?}")` 会打印整棵树，包括路径、请求方法和 Handler。

## 请求方法

`get`、`head`、`post`、`put`、`patch`、`delete`、`options` 和 `query` 各自添加一个只处理该方法的子 Router。同一方法设置了两个 Handler 时，先添加的生效。

`goal` 设置处理所有方法的 Handler。子 Router（包括 `get` 等方法添加的）会先于它尝试，所以 `Router::with_path("x").get(home).goal(show_file)` 中，除 `GET` 以外的方法都由 `show_file` 处理。

其他请求方法通过过滤器添加：

```rust
use salvo::http::Method;
use salvo::routing::filters::MethodFilter;

let purge = Method::from_bytes(b"PURGE")?;
let router = Router::with_path("cache")
    .filter(MethodFilter::new(purge))
    .goal(delete_user);
```

## 匹配顺序

Router 按添加顺序深度优先尝试。第一个设置了 Handler、过滤条件全部通过并且用完整个请求路径的 Router 胜出；一个分支走不通时会回退，再尝试下一个。匹配不会比较哪个写法更具体，因此固定路径要放在参数之前：

```rust
let router = Router::with_path("users")
    .push(Router::with_path("me").get(home))
    .push(Router::with_path("{id}").get(show_user));
```

如果顺序反过来，`/users/me` 会进入 `show_user`，`id` 的值是 `me`。

## 读取路径参数

可以声明一个同名的函数参数，也可以从请求中读取：

```rust
use salvo::extract::PathParam;

#[handler]
async fn show_order(id: PathParam<u64>) -> String {
    format!("order {}", id.into_inner())
}

#[handler]
async fn show_invoice(req: &mut Request) -> Result<String, StatusError> {
    let id = req.param::<u64>("id").ok_or_else(StatusError::not_found)?;
    Ok(format!("invoice {id}"))
}
```

值不存在或无法解析时，`PathParam` 返回 400；`req.param` 在这两种情况下都返回 `None`，`req.try_param` 则返回能区分两者的错误。参数值已经过百分号解码。

`req.matched_path()` 返回匹配到的写法，不含约束，例如 `users/{id}`。它不包含具体的值，适合用作指标标签和日志字段。它需要 `matched-path` Feature，默认已启用。

## 按主机、端口、协议或其他条件匹配

```rust
use salvo::http::uri::Scheme;

let api = Router::with_host("api.example.com").get(list_users);
let admin = Router::with_port(9000).get(home);
let secure = Router::new().scheme(Scheme::HTTPS).get(home);
let beta = Router::with_filter_fn(|req, _state| req.headers().contains_key("x-beta")).get(home);

let router = Router::new().push(api).push(admin).push(secure).push(beta);
```

- `host` 比较完整的主机名，不含端口，忽略大小写。`port` 比较的是 `Host` 请求头（或 HTTP/2 authority）中的端口，不是服务器监听的端口；请求中没有端口时不匹配。
- `scheme` 比较连接的协议，所以在负责终结 TLS 的代理后面它是 `http`。
- `salvo::routing::filters` 中的过滤器可以用 `.and()` 和 `.or()` 组合：`Router::with_filter(filters::get().or(filters::post()))`。`or` 等组合方法来自 trait `salvo::routing::Filter`。

## 没有匹配到路由的请求

| 情况 | 响应 |
| --- | --- |
| 没有 Router 匹配该路径 | 404 |
| 有 Router 匹配该路径，但没有设置 Handler | 404 |
| 路径匹配，但只支持其他方法 | 405，并带有 `Allow` 响应头，例如 `GET, HEAD, POST` |
| 路径含有未编码的反斜杠、`%00` 或不是 UTF-8 的百分号编码 | 400 |

- 这些 Router 上的中间件不会执行，`Service` 上的中间件会执行，见[中间件](/guide/concepts/middleware)。
- 没有 Router 接受某个 `HEAD` 请求时，会按 `GET` 再匹配一次。Handler 会执行，`req.method()` 仍是 `HEAD`，响应体会被丢弃。
- `OPTIONS` 没有自动响应。CORS 预检请求见 [CORS](/guide/features/cors)。
- 响应体由 [Catcher](/guide/concepts/catcher) 生成。

在最后一个子 Router 上使用通配符，可以接住其余路径：

```rust
let router = Router::new()
    .push(Router::with_path("users").get(list_users))
    .push(Router::with_path("{*path}").get(show_file));
```

如果把 `get` 换成 `goal`，它还会接住 `HEAD /users` 和 `DELETE /users` 这样的请求。

## 路径规范化

请求路径在匹配之前会先规范化，请求中的 URI 不会改变。

- 忽略末尾的斜杠和重复的斜杠：`/users/` 和 `//users` 都匹配 `users`。需要重定向到统一形式时，见[末尾斜杠](/guide/features/trailing-slash)。
- `.` 和 `..` 会被解析，百分号编码的也一样：`/public/%2e%2e/admin` 按 `/admin` 路由。设置 `Service::new(router).reject_dot_segments(true)` 后，这类请求改为返回 400。
- `%2F` 不会分段。`/files/a%2Fb` 匹配 `files/{name}`，`name` 的值是 `a/b`。

:::warning
因此 `req.uri().path()` 可能与实际用于路由的路径不同。中间件需要按路径放行或拦截时，请使用 `req.normalized_path()`。
:::

## Router 的方法

| 方法 | 作用 |
| --- | --- |
| `Router::new()` | 匹配任意请求的 Router |
| `path(p)`、`Router::with_path(p)` | 匹配路径 |
| `try_path(p)`、`Router::try_with_path(p)` | 同上，返回 `Result` |
| `push(router)` | 在末尾添加子 Router |
| `unshift(router)`、`insert(index, router)` | 在开头或指定位置添加子 Router |
| `append(&mut routers)` | 把 `Vec` 中的所有 Router 移为子 Router |
| `hoop(h)`、`Router::with_hoop(h)` | 添加中间件 |
| `hoop_when(h, condition)` | 添加只在条件成立时执行的中间件 |
| `goal(h)` | 设置处理所有方法的 Handler |
| `get(h)`、`head`、`post`、`put`、`patch`、`delete`、`options`、`query` | 添加处理某个方法的 Handler |
| `host(h)`、`port(p)`、`scheme(s)` | 匹配主机、端口或协议 |
| `filter(f)`、`filter_fn(closure)` | 用过滤器或闭包匹配 |
| `then(closure)` | 用闭包处理 Router |

## 相关内容

- [Handler](/guide/concepts/handler)
- [中间件](/guide/concepts/middleware)
- [Router 的 API 文档](https://docs.rs/salvo/2.0.0-rc.3/salvo/routing/struct.Router.html)
- [示例：routing](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/routing)
