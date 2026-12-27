---
title: Flash messages
description: Show a message such as "Saved" on the page after a redirect, carried in a signed cookie or in the session.
---

# Flash messages

A flash message is written in one request and read in the next, usually on the page a form redirects to. `FlashHandler` is the middleware that carries the messages, in a cookie or in the [session](/guide/features/session).

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["flash"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::flash::{CookieStore, FlashDepotExt};
use salvo::http::cookie::Key;
use salvo::prelude::*;

#[handler]
async fn save_article(depot: &mut Depot) -> Redirect {
    depot.outgoing_flash_mut().success("The article was saved.");
    Redirect::other("/articles")
}

#[handler]
async fn list_articles(depot: &mut Depot) -> String {
    let mut page = String::from("Articles\n");
    if let Some(messages) = depot.incoming_flash() {
        for message in messages.iter() {
            page.push_str(&format!("[{}] {}\n", message.level, message.value));
        }
    }
    page
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("FLASH_SECRET").expect("FLASH_SECRET must be set");
    let flash = CookieStore::new()
        .key(Key::from(secret.as_bytes()))
        .into_handler();

    let router = Router::with_path("articles")
        .hoop(flash)
        .get(list_articles)
        .post(save_article);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
FLASH_SECRET=$(openssl rand -hex 32) cargo run

curl -c cookies.txt -X POST http://127.0.0.1:8698/articles
curl -b cookies.txt -c cookies.txt http://127.0.0.1:8698/articles
# Articles
# [success] The article was saved.
curl -b cookies.txt http://127.0.0.1:8698/articles
# Articles
```

`Key::from` needs at least 64 bytes and panics with fewer. Without `key`, `CookieStore` generates a random key at startup, so messages are lost on restart and other instances do not accept them.

## Write and read messages

`outgoing_flash_mut()` collects messages for the next request, `incoming_flash()` returns those of the previous one. Both are available in handlers and in middleware after the `FlashHandler`.

```rust
use salvo::flash::FlashDepotExt;

depot
    .outgoing_flash_mut()
    .info("Two files were skipped.")
    .error("One file could not be read.");
```

The levels are `debug`, `info`, `success`, `warning` and `error`. Each `FlashMessage` has a `level` and a `value`; use `level` as the CSS class. The value is plain text, so escape it when you put it into HTML.

## Store messages in the session

Enable the `session` feature as well and put the `FlashHandler` after the `SessionHandler`:

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["flash", "session"] }
```

```rust
use salvo::flash::SessionStore;
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes()).build()?;
let router = Router::new()
    .hoop(sessions)
    .hoop(SessionStore::new().into_handler());
```

The messages then stay on the server, are not limited by the size of a cookie and need no key of their own.

## Leave out unimportant messages

```rust
use salvo::flash::{CookieStore, FlashLevel};

let mut flash = CookieStore::new().into_handler();
flash.minimum_level(FlashLevel::Info);
let router = Router::new().hoop(flash);
```

Messages below the level are neither sent nor returned by `incoming_flash()`. `minimum_level` changes the handler in place, so it cannot be chained into `hoop`.

## Options

Methods of `CookieStore`:

| Method | Default | Effect |
| --- | --- | --- |
| `name(name)` | `salvo.flash` | Name of the cookie |
| `key(key)` | Random | Key that signs the cookie |
| `max_age(duration)` | 60 seconds | How long the browser keeps unread messages. The type is `salvo::http::cookie::time::Duration`. |
| `path(path)` | `/` | Path the cookie is sent for |
| `same_site(SameSite)` | `Lax` | `SameSite` attribute. With `SameSite::None` the cookie is always `Secure`. |
| `http_only(bool)` | `true` | Hides the cookie from JavaScript |
| `secure(bool)` | Automatic | By default the cookie is `Secure` if the request came over HTTPS. Set it to `true` behind a proxy that terminates TLS. |

`SessionStore` has only `name(key)`, the key in the session, `salvo.flash` by default.

## Behavior

- Messages are dropped after the first response that is not a redirect, whether or not the handler read them. Redirects, `HEAD` and `OPTIONS` requests keep them. Add the middleware only to the pages that show messages, so that a request for an image or an API call does not use them up.
- If a handler writes new messages, they replace the unread ones.
- The cookie is signed but not encrypted: the user can read it. Browsers limit a cookie to about 4 KB; use the session for more.
- A cookie with a wrong signature is ignored.
- `outgoing_flash_mut()` panics on routes without the middleware. `try_outgoing_flash_mut()` returns `None` instead.
- With `SessionStore` but without `SessionHandler` before it, messages are dropped and an error is logged.

## Related

- [Sessions](/guide/features/session)
- [Response](/guide/concepts/response)
- [Template engines](/guide/topics/use-template-engine)
- [Example: flash-cookie-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/flash-cookie-store)
