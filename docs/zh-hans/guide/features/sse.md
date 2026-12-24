---
title: 服务器推送事件
description: 通过一个长时间打开的 HTTP 响应向浏览器推送事件，包括保活、向多个客户端广播和断开后的清理。
---

# 服务器推送事件

[服务器推送事件](https://developer.mozilla.org/zh-CN/docs/Web/API/Server-sent_events)（SSE）让服务器通过一个长时间打开的 HTTP 响应向浏览器推送消息，适合通知、进度和 token 流。如果客户端也要在同一个连接上发送消息，请用 [WebSocket](/guide/features/websocket)。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["sse"] }
futures-util = "0.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync", "time"] }
tokio-stream = { version = "0.1", features = ["sync"] }
```

只有下面的广播示例才需要 `serde` 和 `sync` Feature。

## 示例

每秒发送一个事件的计数器：

```rust
use std::convert::Infallible;
use std::time::Duration;

use futures_util::StreamExt;
use salvo::prelude::*;
use tokio_stream::wrappers::IntervalStream;

#[handler]
async fn ticks(res: &mut Response) {
    let mut count = 0;
    let events = IntervalStream::new(tokio::time::interval(Duration::from_secs(1))).map(move |_| {
        count += 1;
        Ok::<_, Infallible>(SseEvent::default().text(count.to_string()))
    });
    SseKeepAlive::new(events).stream(res);
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("ticks").get(ticks);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -N http://127.0.0.1:8698/ticks
# data: 1
#
# data: 2
```

在浏览器中：

```js
const source = new EventSource('/ticks');
source.onmessage = (event) => console.log(event.data);
```

流的元素是 `Result<SseEvent, E>`，遇到 `Err` 会记录日志并结束响应。连续 15 秒没有事件时，`SseKeepAlive` 会发送一个空注释；不需要保活时，直接调用 `salvo::sse::stream(res, events)`。

## 构造事件

| 方法 | 作用 |
| --- | --- |
| `text(s)` | 数据，换行会保留 |
| `json(&value)?` | 以 JSON 表示的数据，返回 `Result` |
| `name(s)` | 事件类型，用 `source.addEventListener(name, ...)` 接收，不会触发 `onmessage` |
| `id(s)` | 浏览器重连时通过 `Last-Event-ID` 发回 |
| `retry(duration)` | 浏览器重连前等待的时间 |
| `comment(s)` | 浏览器会忽略 |

如果值里有换行，`name` 和 `id` 会 **panic**（`id` 遇到 NUL 也会），所以不要把未经检查的用户输入传给它们。`text` 和 `json` 没有这个问题。

## 向所有客户端广播

通过 `tokio::sync::broadcast` channel，每个已连接的客户端都会得到每条消息的一份副本：

```rust
use std::convert::Infallible;
use std::sync::LazyLock;

use futures_util::StreamExt;
use salvo::extract::JsonBody;
use salvo::prelude::*;
use serde::Deserialize;
use tokio::sync::broadcast;
use tokio_stream::wrappers::BroadcastStream;

static CHAT: LazyLock<broadcast::Sender<String>> = LazyLock::new(|| broadcast::channel(100).0);

#[derive(Deserialize)]
struct NewMessage {
    text: String,
}

#[handler]
async fn subscribe(res: &mut Response) {
    let events = BroadcastStream::new(CHAT.subscribe()).filter_map(|message| async move {
        // Err：这个客户端太慢，漏掉了消息。
        let text = message.ok()?;
        Some(Ok::<_, Infallible>(SseEvent::default().text(text)))
    });
    SseKeepAlive::new(events).stream(res);
}

#[handler]
async fn publish(message: JsonBody<NewMessage>) -> StatusCode {
    // Err：没有人在监听。
    let _ = CHAT.send(message.into_inner().text);
    StatusCode::NO_CONTENT
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("chat").get(subscribe).post(publish);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
curl -N http://127.0.0.1:8698/chat &
curl -d '{"text":"hello"}' -H "Content-Type: application/json" http://127.0.0.1:8698/chat
# data: hello
```

channel 为较慢的客户端保留 100 条消息，更早的会丢弃，因此内存不会无限增长。有多个服务器进程时，需要通过 Redis 或 PostgreSQL `LISTEN/NOTIFY` 之类的消息通道转发。

## 在任务中发送事件，断开后停止

客户端断开时，事件流会被丢弃。使用 channel 的话，之后的 `send` 会失败，生产者由此知道该停止了：

```rust
use std::convert::Infallible;
use std::time::Duration;

use futures_util::StreamExt;
use tokio::sync::mpsc;
use tokio_stream::wrappers::ReceiverStream;

#[handler]
async fn progress(res: &mut Response) {
    let (tx, rx) = mpsc::channel(16);
    tokio::spawn(async move {
        for percent in (0..=100).step_by(10) {
            let event = SseEvent::default().name("progress").text(percent.to_string());
            if tx.send(event).await.is_err() {
                return; // 客户端已经断开。
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    });
    SseKeepAlive::new(ReceiverStream::new(rx).map(Ok::<_, Infallible>)).stream(res);
}
```

没有 channel 时，可以把一个值移动到流里，在它的 `Drop` 中做清理。如果客户端没有关闭连接就消失了，要等写入失败才能发现，所以请保留 `SseKeepAlive`。

## 重连后继续

浏览器会自动重连，服务器正常结束流时也一样。如果事件带有 `id`，浏览器会发回最后收到的那个：

```rust
let last_id: i64 = req.header("last-event-id").unwrap_or(0);
let missed = events_after(last_id).await;
```

要阻止重连，可以让客户端在收到你约定的结束事件后调用 `source.close()`，或者对下一次请求返回 `204 No Content`。

## 在代理后面运行

代理可能会先攒齐响应再转发。对 Nginx，响应里加上这个头就会立即发送：

```rust
use salvo::http::HeaderValue;

res.headers_mut()
    .insert("x-accel-buffering", HeaderValue::from_static("no"));
```

代理还会关闭一段时间没有数据的连接，Nginx 是 60 秒。`SseKeepAlive` 的间隔小于这个值，可以用 `SseKeepAlive::new(events).max_interval(Duration::from_secs(30))` 修改。

## 行为说明

- `stream` 会设置 `Content-Type: text/event-stream` 和 `Cache-Control: no-cache`。
- [`Timeout`](/guide/features/timeout) 不会中断正在发送的流，[`Compression`](/guide/features/compression) 默认不压缩它，[`max_concurrency`](/guide/features/concurrency-limiter) 只有在 `include_body(true)` 时才把它计算在内。
- 打开的流会让[优雅停机](/guide/topics/graceful-shutdown)一直等到超时。请给停机设置超时，或者自己结束这些流。
- 使用 HTTP/1.1 时，浏览器对同一主机最多打开六个连接（所有标签页合计），每个 `EventSource` 占一个。通过 [HTTPS](/guide/topics/tls-and-http3) 提供服务，浏览器就会使用 HTTP/2。
- `EventSource` 不能发送自定义请求头，请用 cookie 或查询参数里的短期 token 做认证。

## 相关内容

- [WebSocket](/guide/features/websocket)
- [优雅停机](/guide/topics/graceful-shutdown)
- [示例：sse](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/sse)
- [示例：sse-chat](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/sse-chat)
