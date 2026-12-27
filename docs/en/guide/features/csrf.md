---
title: CSRF protection
description: Reject forged form posts and API calls with a CSRF token, stored in a cookie or in the session and sent back in a form field or header.
---

# CSRF protection

`Csrf` is a middleware that protects against [cross-site request forgery](https://developer.mozilla.org/en-US/docs/Web/Security/Attacks/CSRF). It issues a token for `GET` requests, and rejects a `POST`, `PUT`, `PATCH` or `DELETE` that does not send it back. You need it when the browser authenticates requests on its own, with a session cookie or HTTP authentication, and not when clients send an `Authorization: Bearer` header.

## Dependencies

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["csrf"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

## Example

```rust
use salvo::csrf::{CookieStore, FormFinder, HeaderFinder, hmac_csrf};
use salvo::prelude::*;

#[handler]
async fn show_form(depot: &mut Depot) -> Text<String> {
    let token = depot.csrf_token().unwrap_or_default();
    Text::Html(format!(
        r#"<!DOCTYPE html>
<title>Feedback</title>
<form method="post">
  <input type="hidden" name="csrf_token" value="{token}">
  <input name="message">
  <button>Send</button>
</form>"#
    ))
}

#[handler]
async fn submit_form(req: &mut Request) -> Result<String, StatusError> {
    let message = req
        .form::<String>("message")
        .await
        .ok_or_else(StatusError::bad_request)?;
    Ok(format!("Received: {message}"))
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("CSRF_SECRET").expect("CSRF_SECRET must be set");
    let key: [u8; 32] = secret
        .as_bytes()
        .try_into()
        .expect("CSRF_SECRET must have 32 characters");

    // The cookie of `CookieStore::new()` needs HTTPS, so use another one for local development.
    let store = if cfg!(debug_assertions) {
        CookieStore::unprefixed()
    } else {
        CookieStore::new()
    };
    let csrf = hmac_csrf(key, store, HeaderFinder::new("x-csrf-token"))
        .add_finder(FormFinder::new("csrf_token"));

    let router = Router::with_path("feedback")
        .hoop(csrf)
        .get(show_form)
        .post(submit_form);

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
CSRF_SECRET=$(openssl rand -hex 16) cargo run

curl -s -o /dev/null -w '%{http_code}\n' -d 'message=hi' http://127.0.0.1:8698/feedback
# 403

TOKEN=$(curl -s -c cookies.txt http://127.0.0.1:8698/feedback | sed -n 's/.*value="\([^"]*\)".*/\1/p')
curl -b cookies.txt -d "message=hi&csrf_token=$TOKEN" http://127.0.0.1:8698/feedback
# Received: hi
```

Put the middleware on the router that has both the page and the route it posts to, since the `GET` request is what creates the token.

## Send the token with JavaScript

Write the token into the page and send it in the header that `HeaderFinder` reads:

```html
<meta name="csrf-token" content="{token}">
<script>
  const token = document.querySelector('meta[name="csrf-token"]').content;
  fetch('/feedback', {
    method: 'POST',
    headers: { 'x-csrf-token': token },
    body: new URLSearchParams({ message: 'hi' }),
  });
</script>
```

A single-page app can fetch the token from a `GET` route whose handler returns `depot.csrf_token()`. Reading it from the cookie does not work: the cookie is `HttpOnly`, and its value is not the token.

| Finder | Reads |
| --- | --- |
| `HeaderFinder::new(name)` | A request header |
| `FormFinder::new(name)` | A field of a URL-encoded or multipart form |
| `JsonFinder::new(name)` | A string field at the top level of a JSON body |

Finders are tried in the order they were added. The first token found is checked, the others are ignored. For another source, implement `CsrfTokenFinder`.

## Keep the token in the session

`CookieStore` proves that the page came from your site, but the token is not tied to a login. If the site has [sessions](/guide/features/session), keep the token there. `csrf_key` stands for the 32-byte key from the example.

```toml
[dependencies]
salvo = { version = "2.0.0-rc.3", features = ["csrf", "session"] }
```

```rust
use salvo::csrf::{FormFinder, hmac_session_csrf};
use salvo::session::MemoryStore;

let secret = std::env::var("SESSION_SECRET")?;
let sessions = SessionHandler::builder(MemoryStore::new(), secret.as_bytes()).build()?;
let router = Router::with_path("feedback")
    .hoop(sessions)
    .hoop(hmac_session_csrf(csrf_key, FormFinder::new("csrf_token")))
    .get(show_form)
    .post(submit_form);
```

`session.regenerate()` keeps the token. Call `session.remove("salvo.csrf")` as well when a user logs in, so that they get a new one.

## Leave out some requests

Do not add the middleware to routes that other servers call, such as webhooks:

```rust
use salvo::csrf::{FormFinder, hmac_cookie_csrf};

let router = Router::new()
    .push(Router::with_path("webhooks/payment").post(payment_webhook))
    .push(
        Router::with_path("feedback")
            .hoop(hmac_cookie_csrf(csrf_key, FormFinder::new("csrf_token")))
            .get(show_form)
            .post(submit_form),
    );
```

If the routes cannot be separated, set a skipper. It replaces the default one, so it has to let the safe methods through itself:

```rust
use salvo::csrf::{FormFinder, hmac_cookie_csrf};

let csrf = hmac_cookie_csrf(csrf_key, FormFinder::new("csrf_token")).skipper(
    |req: &mut Request, _depot: &Depot| {
        req.method().is_safe() || req.uri().path().starts_with("/webhooks/")
    },
);
```

## Choose a cipher

The cipher proves that a stored token was issued by this server. Use HMAC unless a policy requires something else.

| Cipher | Functions | Feature |
| --- | --- | --- |
| `HmacCipher` (HMAC-SHA256) | `hmac_csrf`, `hmac_cookie_csrf`, `hmac_session_csrf` | `csrf` |
| `AesGcmCipher` (AES-256-GCM) | `aes_gcm_csrf`, `aes_gcm_cookie_csrf`, `aes_gcm_session_csrf` | `csrf-aes-gcm` |
| `CcpCipher` (ChaCha20-Poly1305) | `ccp_csrf`, `ccp_cookie_csrf`, `ccp_session_csrf` | `csrf-ccp` |
| `BcryptCipher` | `bcrypt_csrf`, `bcrypt_cookie_csrf`, `bcrypt_session_csrf` | `csrf-bcrypt` |

All of them take a 32-byte key. `*_csrf(key, store, finder)` takes a store, `*_cookie_csrf(key, finder)` uses `CookieStore::new()`, and `*_session_csrf(key, finder)` uses `SessionStore::new()` and needs the `session` feature. `BcryptCipher` costs noticeable CPU time on every request. All instances of the application need the same key; when it changes, open pages have to be reloaded.

## Options

Methods of `Csrf`:

| Method | Default | Effect |
| --- | --- | --- |
| `add_finder(finder)` | The finder from the constructor | Adds another place to look for the token |
| `skipper(skipper)` | Skips `GET`, `HEAD`, `OPTIONS`, `TRACE` and `QUERY` | Requests that need no token |
| `rotation_policy(policy)` | `CsrfRotationPolicy::PerSession` | `PerRequest` replaces the token on every accepted request. Pages open in other tabs stop working then. |
| `token_masking(bool)` | `true` | Returns a different token for every response |

Methods of `CookieStore`:

| Method | `new()` | `unprefixed()` |
| --- | --- | --- |
| `name(name)` | `__Host-salvo.csrf` | `salvo.csrf` |
| `ttl(duration)` | One day | One day |
| `path(path)` | `/` | `/` |
| `domain(domain)` | Not set | Not set |
| `secure(bool)` | `true` | `true` if the request came over HTTPS |

Browsers accept a `__Host-` cookie only over HTTPS, with the path `/` and without a domain, which keeps other subdomains from overwriting it. To change one of these, start from `unprefixed()`; with `new()`, requests fail with 500.

## Behavior

- A request with a missing or wrong token, or without the cookie or session the token belongs to, gets `403 Forbidden`, and neither later middleware nor the handler runs.
- If the token cannot be stored, for example with `SessionStore` but without `SessionHandler` before it, the response is `500 Internal Server Error`.
- The cookie is always `HttpOnly` and `SameSite=Strict`.
- `depot.csrf_token()` returns a string that starts with `m.` and differs from one response to the next. All of them are valid as long as the stored token is. The masking keeps attackers from guessing the token from the size of [compressed](/guide/features/compression) responses.
- `depot.csrf_token()` returns `None` on routes without the middleware.
- The middleware does not check the `Origin` header, and it does not help if the site has a cross-site scripting hole.

## Related

- [Sessions](/guide/features/session)
- [CORS](/guide/features/cors)
- [Example: csrf-cookie-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/csrf-cookie-store)
- [Example: csrf-session-store](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/csrf-session-store)
