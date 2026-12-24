---
title: WebSocket
description: Accept WebSocket connections, authenticate them before the upgrade, broadcast to rooms, limit message sizes and close cleanly.
---

# WebSocket

`WebSocketUpgrade` turns a `GET` request into a [WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API) and passes it to your async function. If only the server sends messages, [server-sent events](/guide/features/sse) are simpler.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["websocket"] }
futures-util = "0.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync", "time"] }
```

`futures-util` is needed only to split a socket.

## Example

An echo server:

```rust
use salvo::prelude::*;
use salvo::websocket::{WebSocket, WebSocketUpgrade};

#[handler]
async fn connect(req: &mut Request, res: &mut Response) -> Result<(), StatusError> {
    let name = req
        .query::<String>("name")
        .ok_or_else(|| StatusError::bad_request().brief("name is missing"))?;
    WebSocketUpgrade::new()
        .upgrade(req, res, |ws| echo(ws, name))
        .await
}

async fn echo(mut ws: WebSocket, name: String) {
    println!("{name} connected");
    while let Some(Ok(message)) = ws.recv().await {
        if (message.is_text() || message.is_binary()) && ws.send(message).await.is_err() {
            break;
        }
    }
    println!("{name} disconnected");
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("ws").get(connect);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```js
const ws = new WebSocket('ws://127.0.0.1:8698/ws?name=ann');
ws.onopen = () => ws.send('hello');
ws.onmessage = (event) => console.log(event.data); // hello
```

The handler still has a normal request: it reads path and query parameters, cookies and the [Depot](/guide/concepts/depot), and can refuse with any status. The function passed to `upgrade` runs in its own task after the handler has returned, so move everything it needs into it.

## Authenticate and check the origin

Do both before the upgrade. Browsers allow any website to open a WebSocket to your server and send the user's cookies along. If you authenticate with cookies, list the origins that may connect:

```rust
use salvo::websocket::WebSocketUpgrade;

#[handler]
async fn connect(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
) -> Result<(), StatusError> {
    let user_id = *depot
        .get::<i64>("user_id")
        .map_err(|_| StatusError::unauthorized())?;
    WebSocketUpgrade::new()
        .allowed_origins(&["https://app.example.com"])
        .upgrade(req, res, move |ws| session(ws, user_id))
        .await
}

let router = Router::with_path("ws").hoop(authenticate).get(connect);
```

A missing or different `Origin` gets `403 Forbidden`. Without `allowed_origins`, no origin is checked. Clients other than browsers usually send no `Origin`; to accept them, decide in a closure: `.check_origin(|origin| origin.is_none_or(|origin| origin == "https://app.example.com"))`.

JavaScript cannot set an `Authorization` header on a WebSocket. Use a cookie, or a short-lived token in the query string; [`JwtAuth`](/guide/features/jwt-auth) can read both.

## Broadcast to a room

Every room has a `tokio::sync::broadcast` channel. Each connection waits for its client and its room at the same time:

```rust
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use salvo::prelude::*;
use salvo::websocket::{Message, WebSocket, WebSocketUpgrade};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::broadcast::{self, Receiver, Sender};

type Rooms = Mutex<HashMap<String, Sender<String>>>;

static ROOMS: LazyLock<Rooms> = LazyLock::new(Rooms::default);

fn join(room: &str) -> (Sender<String>, Receiver<String>) {
    let mut rooms = ROOMS.lock().expect("rooms lock poisoned");
    let tx = rooms
        .entry(room.to_owned())
        .or_insert_with(|| broadcast::channel(100).0);
    (tx.clone(), tx.subscribe())
}

fn leave(room: &str) {
    let mut rooms = ROOMS.lock().expect("rooms lock poisoned");
    if rooms.get(room).is_some_and(|tx| tx.receiver_count() == 0) {
        rooms.remove(room);
    }
}

#[handler]
async fn connect(req: &mut Request, res: &mut Response) -> Result<(), StatusError> {
    let room = req
        .param::<String>("room")
        .ok_or_else(StatusError::bad_request)?;
    WebSocketUpgrade::new()
        .max_message_size(4 * 1024)
        .upgrade(req, res, |ws| chat(ws, room))
        .await
}

async fn chat(mut ws: WebSocket, room: String) {
    let (tx, mut rx) = join(&room);
    loop {
        tokio::select! {
            received = ws.recv() => match received {
                Some(Ok(message)) => {
                    if let Ok(text) = message.as_str() {
                        let _ = tx.send(text.to_owned());
                    }
                }
                Some(Err(_)) | None => break,
            },
            broadcast = rx.recv() => match broadcast {
                Ok(text) => {
                    if ws.send(Message::text(text)).await.is_err() {
                        break;
                    }
                }
                // This client was too slow and missed messages.
                Err(RecvError::Lagged(_)) => {}
                Err(RecvError::Closed) => break,
            },
        }
    }
    drop(rx);
    leave(&room);
}

#[tokio::main]
async fn main() {
    let router = Router::with_path("rooms/{room}").get(connect);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

The rooms exist in one process only. With several servers, forward the messages through a broker such as Redis or PostgreSQL `LISTEN/NOTIFY`.

## Send and receive in separate tasks

`WebSocket` is a `Stream` and a `Sink`, so it can be split into two halves:

```rust
use futures_util::{SinkExt, StreamExt};
use salvo::websocket::{Message, WebSocket};
use tokio::sync::mpsc;

async fn session(ws: WebSocket) {
    let (mut sink, mut stream) = ws.split();
    let (tx, mut rx) = mpsc::channel::<Message>(32);

    let writer = tokio::spawn(async move {
        while let Some(message) = rx.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(message)) = stream.next().await {
        if message.is_text() && tx.send(message).await.is_err() {
            break;
        }
    }
    writer.abort();
}
```

Use a bounded channel. With an unbounded one, a client that reads slowly makes the server's memory grow.

## Close a connection

Send a close frame with a code and a reason, then return:

```rust
use salvo::websocket::{Message, WebSocket};

async fn kick(mut ws: WebSocket) {
    let _ = ws.send(Message::close_with(1008u16, "kicked by a moderator")).await;
}
```

- `ws.close().await` closes without a code; the browser reports `1005`.
- Returning without a close frame just drops the connection; the browser reports `1006`.
- When the client closes, `recv` yields a message for which `is_close()` is true, then `None`. The reply is sent automatically.

## Detect dead connections

The server answers pings but sends none itself. To notice clients that vanished without closing, ping them and check that something comes back:

```rust
use std::time::{Duration, Instant};

use salvo::websocket::{Message, WebSocket};

async fn session(mut ws: WebSocket) {
    let mut heartbeat = tokio::time::interval(Duration::from_secs(30));
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > Duration::from_secs(70)
                    || ws.send(Message::ping("")).await.is_err()
                {
                    return;
                }
            }
            received = ws.recv() => match received {
                // Browsers answer a ping with a pong, which arrives here too.
                Some(Ok(_)) => last_seen = Instant::now(),
                Some(Err(_)) | None => return,
            },
        }
    }
}
```

The pings also keep proxies from closing a silent connection.

## Options

| Method | Default | Effect |
| --- | --- | --- |
| `max_message_size(bytes)` | 64 MiB | A larger message makes `recv` return an error |
| `max_frame_size(bytes)` | 16 MiB | The same for a single frame |
| `write_buffer_size(bytes)` | 128 KiB | How much `feed` collects before it writes; `send` always writes at once |
| `max_write_buffer_size(bytes)` | unlimited | `send` fails when more than this is waiting |
| `protocols(&[..])` | none | Picks the first subprotocol of the client that is in the list |
| `accept_any_protocol()` | off | Accepts the client's first subprotocol |
| `allowed_origins(&[..])`, `check_origin(f)` | not checked | Refuses other origins with `403` |
| `accept_unmasked_frames(bool)` | `false` | Accepts frames that violate the protocol |

Lower `max_message_size` to what your messages need. If the client asks for subprotocols and none is in the list, the server still accepts the connection, but browsers then fail it.

## Behavior

- A handshake that is not valid gets `400 Bad Request`, a version other than 13 `426 Upgrade Required`.
- WebSockets run over HTTP/1.1, which is part of the default features. With `wss://`, browsers open an HTTP/1.1 connection for them even if the site uses HTTP/2.
- [`Timeout`](/guide/features/timeout) and [`max_concurrency`](/guide/features/concurrency-limiter) end with the handshake. `Server::max_connections` counts open sockets.
- A [graceful shutdown](/guide/topics/graceful-shutdown) waits for the sockets, up to its timeout, and then drops them without a close frame.
- A proxy in front of the server has to forward the `Upgrade` and `Connection` headers.

## Related

- [Server-sent events](/guide/features/sse)
- [Graceful shutdown](/guide/topics/graceful-shutdown)
- [Example: websocket](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/websocket)
- [Example: websocket-chat](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/websocket-chat)
