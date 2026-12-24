---
title: Server-sent events
description: Push events to browsers over a long-lived HTTP response, with keep-alive, broadcast to many clients and cleanup on disconnect.
---

# Server-sent events

[Server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events) (SSE) push messages from the server to the browser over one long HTTP response. Use them for notifications, progress and token streams. If the client has to send messages on the same connection, use [WebSocket](/guide/features/websocket).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["sse"] }
futures-util = "0.3"
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync", "time"] }
tokio-stream = { version = "0.1", features = ["sync"] }
```

`serde` and the `sync` features are needed only for the broadcast example below.

## Example

A counter that sends one event per second:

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

In the browser:

```js
const source = new EventSource('/ticks');
source.onmessage = (event) => console.log(event.data);
```

The stream yields `Result<SseEvent, E>`. An `Err` is logged and ends the response. `SseKeepAlive` sends an empty comment after 15 seconds without an event; to stream without it, call `salvo::sse::stream(res, events)`.

## Build an event

| Method | Effect |
| --- | --- |
| `text(s)` | The data. Line breaks are kept |
| `json(&value)?` | The data as JSON; returns a `Result` |
| `name(s)` | Event type, received with `source.addEventListener(name, ...)` instead of `onmessage` |
| `id(s)` | Sent back by the browser as `Last-Event-ID` when it reconnects |
| `retry(duration)` | How long the browser waits before it reconnects |
| `comment(s)` | Ignored by the browser |

`name` and `id` **panic** if the value contains a line break (`id` also for a NUL), so do not pass user input to them unchecked. `text` and `json` are safe.

## Broadcast to all clients

A `tokio::sync::broadcast` channel gives every connected client its own copy of each message:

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
        // Err: this client was too slow and missed messages.
        let text = message.ok()?;
        Some(Ok::<_, Infallible>(SseEvent::default().text(text)))
    });
    SseKeepAlive::new(events).stream(res);
}

#[handler]
async fn publish(message: JsonBody<NewMessage>) -> StatusCode {
    // Err: nobody is listening.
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

The channel keeps 100 messages for slow clients and drops older ones, so memory stays bounded. With several server processes, forward the messages through a broker such as Redis or PostgreSQL `LISTEN/NOTIFY`.

## Send events from a task and stop on disconnect

When the client disconnects, the event stream is dropped. With a channel, `send` then fails, which tells the producer to stop:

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
                return; // The client is gone.
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    });
    SseKeepAlive::new(ReceiverStream::new(rx).map(Ok::<_, Infallible>)).stream(res);
}
```

For cleanup without a channel, move a value into the stream that does the work in its `Drop`. A client that vanishes without closing the connection is noticed only when a write fails, so keep `SseKeepAlive` on.

## Resume after a reconnect

The browser reconnects by itself, also when the server ended the stream normally. If the events carry an `id`, it sends the last one it received:

```rust
let last_id: i64 = req.header("last-event-id").unwrap_or(0);
let missed = events_after(last_id).await;
```

To stop the reconnects, let the client call `source.close()` on a final event of yours, or answer the next request with `204 No Content`.

## Run behind a proxy

Proxies may collect a response before they pass it on. Nginx sends events immediately if the response says so:

```rust
use salvo::http::HeaderValue;

res.headers_mut()
    .insert("x-accel-buffering", HeaderValue::from_static("no"));
```

Proxies also close connections that are silent for a while, 60 seconds in Nginx. `SseKeepAlive` stays below that; change the interval with `SseKeepAlive::new(events).max_interval(Duration::from_secs(30))`.

## Behavior

- `stream` sets `Content-Type: text/event-stream` and `Cache-Control: no-cache`.
- [`Timeout`](/guide/features/timeout) does not end a running stream, [`Compression`](/guide/features/compression) does not compress it by default, and [`max_concurrency`](/guide/features/concurrency-limiter) counts it only with `include_body(true)`.
- Open streams delay a [graceful shutdown](/guide/topics/graceful-shutdown) until its timeout. Give it a timeout, or end the streams yourself.
- Over HTTP/1.1, browsers open at most six connections to one host across all tabs, and each `EventSource` takes one. Serve over [HTTPS](/guide/topics/tls-and-http3) so that HTTP/2 is used.
- `EventSource` cannot send custom headers. Authenticate with a cookie or a short-lived token in the query string.

## Related

- [WebSocket](/guide/features/websocket)
- [Graceful shutdown](/guide/topics/graceful-shutdown)
- [Example: sse](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/sse)
- [Example: sse-chat](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/sse-chat)
