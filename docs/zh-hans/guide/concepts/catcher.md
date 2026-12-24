---
title: 错误页面
description: 用 Catcher 替换默认错误页面，自定义 404，把所有错误输出为 JSON，并控制客户端能看到多少细节。
---

# 错误页面

请求以 4xx 或 5xx 结束且没有响应体时，Salvo 会按客户端要求的格式写入错误页面。在 `Service` 上设置 `Catcher` 可以替换或扩展它。

## 依赖

默认页面来自默认 Feature `catcher-html`、`catcher-json` 和 `catcher-xml`：

```toml
[dependencies]
salvo = "2.0.0-rc.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## 示例

自定义 404 页面，其他错误仍使用默认页面：

```rust
use salvo::catcher::Catcher;
use salvo::prelude::*;

#[handler]
async fn hello() -> &'static str {
    "Hello"
}

#[handler]
async fn not_found(res: &mut Response, ctrl: &mut FlowCtrl) {
    if res.status_code == Some(StatusCode::NOT_FOUND) {
        res.render(Text::Html("<h1>There is nothing here</h1>"));
        ctrl.skip_rest();
    }
}

#[tokio::main]
async fn main() {
    let router = Router::new().get(hello);
    let service = Service::new(router).catcher(Catcher::default().hoop(not_found));
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(service).await;
}
```

```bash
curl -i http://127.0.0.1:8698/missing
# HTTP/1.1 404 Not Found
# content-type: text/html; charset=utf-8
#
# <h1>There is nothing here</h1>
```

传给 `serve` 的是 `Service`，不是 Router。`skip_rest` 会阻止 Catcher 中后面的 Handler 运行。

## Catcher 何时运行

所有中间件和 Handler 结束后，如果最终状态码是 4xx 或 5xx，并且响应体为空或由 `StatusError` 设置，Catcher 会运行一次。没有经过任何 Handler 的错误也包括在内：未知路径的 404、方法不符的 405，以及路径格式错误的 400。

自带响应体的响应会原样发送：

```rust
#[handler]
async fn no_page(res: &mut Response) {
    res.status_code(StatusCode::NOT_FOUND);
    res.render("sent as it is"); // The Catcher does not run.
}
```

## 把所有错误输出为 JSON

`Catcher::new` 接收负责写响应体的 Handler，称为 goal。如果有错误对象，它就在 `res.body` 中：

```rust
use salvo::catcher::Catcher;
use salvo::http::ResBody;
use serde::Serialize;

#[derive(Serialize)]
struct ErrorBody {
    status: u16,
    message: String,
}

#[handler]
async fn json_error(res: &mut Response) {
    let status = res.status_code.unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let message = match &res.body {
        ResBody::Error(error) => error.brief.clone(),
        _ => status.canonical_reason().unwrap_or("Error").to_owned(),
    };
    res.render(Json(ErrorBody {
        status: status.as_u16(),
        message,
    }));
}

let service = Service::new(router()).catcher(Catcher::new(json_error));
```

这段代码需要启用 `derive` Feature 的 `serde`。如果要用标准格式 `application/problem+json`，请用 `ProblemGoal`，见[错误处理](/guide/topics/handle-error)。

## 为部分路径使用不同页面

`hoop_when` 添加一个带条件的 Handler，条件根据请求判断：

```rust
use salvo::catcher::Catcher;

let catcher = Catcher::default()
    .hoop_when(not_found, |req, _depot| !req.uri().path().starts_with("/api/"));
let service = Service::new(router()).catcher(catcher);
```

一个 `Service` 只有一个 Catcher，再次调用 `catcher` 会替换之前的。Router 不能有自己的 Catcher。

## 默认页面

格式由 `Accept` Header 及其中的 `q` 值决定：

| `Accept` | 格式 | Feature |
| --- | --- | --- |
| `text/html`、`*/*`、没有该 Header，或表中未列出的类型 | HTML | `catcher-html` |
| `application/json`、`application/*` | JSON | `catcher-json` |
| `application/xml`、`text/xml` | XML | `catcher-xml` |
| `text/plain` | 纯文本 | 始终可用 |

```bash
curl -H 'Accept: application/json' http://127.0.0.1:8698/missing
# {"error":{"code":404,"name":"Not Found","brief":"The requested resource could not be found."}}
```

没有启用 `catcher-html` 时，默认格式是纯文本。响应带有 `Vary: accept`。HTML 页面中的文本都经过转义。要修改 HTML 页面底部的链接，可以传入自己的 HTML：

```rust
use salvo::catcher::{Catcher, DefaultGoal};

let goal = DefaultGoal::with_footer("<a href=\"/\">Back to the start page</a>");
let service = Service::new(router()).catcher(Catcher::new(goal));
```

## 开发时显示细节

`StatusError` 有一个总会显示的 `brief`，还有可选的 `detail` 和 `cause`，默认页面不显示后两者。环境变量 `SALVO_STATUS_ERROR` 可以让它们显示出来：

```bash
SALVO_STATUS_ERROR=force_detail,force_cause cargo run
```

| 值 | 作用 |
| --- | --- |
| `force_detail`、`force_cause` | 显示 |
| `debug_detail`、`debug_cause` | 在启用 debug assertions 的构建中显示 |
| `never_detail`、`never_cause` | 不显示，即使其他值要求显示 |

多个值用逗号分隔。该变量只在第一次出错时读取一次。

:::warning
cause 里经常包含 SQL、文件路径或地址，不要在公开的服务器上设置 `force_cause`。
:::

## 行为说明

- Handler 按添加顺序运行，最后是 goal。与 Router 不同，错误状态码不会中断这里的执行。
- `DefaultGoal` 只在仍然没有响应体时写入，所以某个 Handler 已输出内容后，即使没有调用 `skip_rest`，内容也会保留。
- 可以使用当前请求的 [Depot](/guide/concepts/depot)，因此页面能用到中间件写入的值。
- 页面在所有中间件结束后才写入，`call_next` 之后的代码看不到它。要修改最终响应，请用 `res.after_response_hook`，见[响应](/guide/concepts/response)。
- panic 不是错误状态码。没有使用 [`CatchPanic`](/guide/features/catch-panic) 时，客户端收不到任何响应。

## 相关内容

- [错误处理](/guide/topics/handle-error)
- [捕获 panic](/guide/features/catch-panic)
- [响应](/guide/concepts/response)
- [示例：custom-error-page](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/custom-error-page)
