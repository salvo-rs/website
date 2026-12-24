---
title: WebSocket
description: 接受 WebSocket 连接，在升级前完成认证，向房间广播消息，限制消息大小并正常关闭连接。
---

# WebSocket

`WebSocketUpgrade` 把一个 `GET` 请求升级为 [WebSocket](https://developer.mozilla.org/zh-CN/docs/Web/API/WebSockets_API)，再交给你的异步函数处理。如果只有服务器发送消息，用[服务器推送事件](/guide/features/sse)更简单。

## 依赖

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["websocket"] }
futures-util = "0.3"
tokio = { version = "1", features = ["macros", "rt-multi-thread", "sync", "time"] }
```

只有拆分 socket 时才需要 `futures-util`。

## 示例

回显服务器：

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

Handler 收到的仍是普通请求：可以读取路径参数、查询参数、cookie 和 [Depot](/guide/concepts/depot)，也可以用任意状态码拒绝。传给 `upgrade` 的函数在 Handler 返回之后才运行，而且在单独的任务里，所以要把它需要的数据都移动进去。

## 认证与 Origin 检查

两者都要在升级之前完成。浏览器允许任何网站向你的服务器打开 WebSocket，并且会带上用户的 cookie。如果用 cookie 认证，就要列出允许连接的来源：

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

`Origin` 缺失或不匹配时返回 `403 Forbidden`。不调用 `allowed_origins` 就不会检查来源。浏览器以外的客户端通常不发送 `Origin`，要接受它们，请用闭包判断：`.check_origin(|origin| origin.is_none_or(|origin| origin == "https://app.example.com"))`。

JavaScript 无法给 WebSocket 设置 `Authorization` 请求头。请使用 cookie，或者在查询参数中传递短期 token，[`JwtAuth`](/guide/features/jwt-auth) 两种都能读取。

## 向房间广播

每个房间有一个 `tokio::sync::broadcast` channel，每个连接同时等待自己的客户端和所在的房间：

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
                // 这个客户端太慢，漏掉了消息。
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

房间只存在于一个进程中。有多台服务器时，需要通过 Redis 或 PostgreSQL `LISTEN/NOTIFY` 之类的消息通道转发。

## 在不同任务中收发

`WebSocket` 既是 `Stream` 也是 `Sink`，可以拆成两半：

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

请使用有界 channel。如果用无界的，读取慢的客户端会让服务器内存不断增长。

## 关闭连接

发送带状态码和原因的关闭帧，然后返回：

```rust
use salvo::websocket::{Message, WebSocket};

async fn kick(mut ws: WebSocket) {
    let _ = ws.send(Message::close_with(1008u16, "kicked by a moderator")).await;
}
```

- `ws.close().await` 关闭时不带状态码，浏览器得到 `1005`。
- 不发关闭帧就返回，连接会直接断开，浏览器得到 `1006`。
- 客户端关闭时，`recv` 先返回一条 `is_close()` 为真的消息，然后返回 `None`。关闭的应答会自动发送。

## 检测失效的连接

服务器会应答 ping，但不会主动发送。要发现没有关闭就消失的客户端，可以定期发送 ping，并检查是否有数据回来：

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
                // 浏览器会用 pong 应答 ping，它也会到达这里。
                Some(Ok(_)) => last_seen = Instant::now(),
                Some(Err(_)) | None => return,
            },
        }
    }
}
```

ping 还能避免代理关闭长时间没有数据的连接。

## 选项

| 方法 | 默认值 | 作用 |
| --- | --- | --- |
| `max_message_size(bytes)` | 64 MiB | 消息超过这个大小时，`recv` 返回错误 |
| `max_frame_size(bytes)` | 16 MiB | 同上，针对单个帧 |
| `write_buffer_size(bytes)` | 128 KiB | `feed` 积累多少数据后写出；`send` 总是立即写出 |
| `max_write_buffer_size(bytes)` | 无限制 | 等待写出的数据超过这个值时 `send` 失败 |
| `protocols(&[..])` | 无 | 从客户端提出的子协议中选择第一个在列表里的 |
| `accept_any_protocol()` | 关闭 | 接受客户端的第一个子协议 |
| `allowed_origins(&[..])`、`check_origin(f)` | 不检查 | 用 `403` 拒绝其他来源 |
| `accept_unmasked_frames(bool)` | `false` | 接受违反协议的未掩码帧 |

`max_message_size` 应该调低到业务消息实际需要的大小。客户端要求了子协议而列表里一个都没有时，服务器仍会接受连接，但浏览器会判定连接失败。

## 行为说明

- 握手无效时返回 `400 Bad Request`，版本不是 13 时返回 `426 Upgrade Required`。
- WebSocket 基于 HTTP/1.1，它包含在默认 Feature 中。即使网站使用 HTTP/2，浏览器也会为 `wss://` 单独建立 HTTP/1.1 连接。
- [`Timeout`](/guide/features/timeout) 和 [`max_concurrency`](/guide/features/concurrency-limiter) 只作用到握手结束。`Server::max_connections` 会计算打开的 socket。
- [优雅停机](/guide/topics/graceful-shutdown)会等待 socket 关闭，到超时后直接断开，不发送关闭帧。
- 服务器前面的代理必须转发 `Upgrade` 和 `Connection` 请求头。

## 相关内容

- [服务器推送事件](/guide/features/sse)
- [优雅停机](/guide/topics/graceful-shutdown)
- [示例：websocket](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/websocket)
- [示例：websocket-chat](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/websocket-chat)
