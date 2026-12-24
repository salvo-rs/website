---
title: JWT authentication
description: Issue JSON Web Tokens, verify them with a shared secret, a public key or an OpenID Connect provider, and read the claims in handlers.
---

# JWT authentication

`JwtAuth` is a middleware that finds a [JSON Web Token](https://datatracker.ietf.org/doc/html/rfc7519) in the request, verifies it and stores the claims in the [Depot](/guide/concepts/depot). Requests without a valid token are answered with 401.

## Dependencies

```toml
[dependencies]
jsonwebtoken = "12"
salvo = { version = "2.0.0-rc.3", features = ["jwt-auth"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

`jsonwebtoken` is needed only to issue tokens. Use the same major version as Salvo, which is 12, and do not select a crypto feature yourself: the Salvo feature does that.

## Example

```rust
use jsonwebtoken::{EncodingKey, Header, encode, get_current_timestamp};
use salvo::jwt_auth::ConstDecoder;
use salvo::prelude::*;
use serde::{Deserialize, Serialize};

const TOKEN_LIFETIME_SECS: u64 = 15 * 60;

#[derive(Clone, Serialize, Deserialize)]
struct Claims {
    sub: String,
    exp: u64,
}

#[derive(Deserialize)]
struct Credentials {
    username: String,
    password: String,
}

#[derive(Serialize)]
struct Token {
    access_token: String,
    token_type: &'static str,
    expires_in: u64,
}

struct Login {
    key: EncodingKey,
}

#[handler]
impl Login {
    async fn handle(&self, req: &mut Request) -> Result<Json<Token>, StatusError> {
        let credentials = req
            .parse_json::<Credentials>()
            .await
            .map_err(|_| StatusError::bad_request())?;
        if !verify_password(&credentials.username, &credentials.password) {
            return Err(StatusError::unauthorized());
        }
        let claims = Claims {
            sub: credentials.username,
            exp: get_current_timestamp() + TOKEN_LIFETIME_SECS,
        };
        let access_token = encode(&Header::default(), &claims, &self.key)
            .map_err(|_| StatusError::internal_server_error())?;
        Ok(Json(Token {
            access_token,
            token_type: "Bearer",
            expires_in: TOKEN_LIFETIME_SECS,
        }))
    }
}

// Replace this with a lookup of the user and a check of the stored password hash.
fn verify_password(username: &str, password: &str) -> bool {
    username == "admin" && std::env::var("ADMIN_PASSWORD").is_ok_and(|value| value == password)
}

#[handler]
async fn profile(depot: &mut Depot) -> Result<String, StatusError> {
    let token = depot
        .jwt_auth_data::<Claims>()
        .ok_or_else(StatusError::unauthorized)?;
    Ok(format!("Hello, {}", token.claims.sub))
}

#[tokio::main]
async fn main() {
    let secret = std::env::var("JWT_SECRET").expect("JWT_SECRET must be set");
    let key = EncodingKey::from_secret(secret.as_bytes()).expect("JWT_SECRET must not be empty");
    let decoder =
        ConstDecoder::from_secret(secret.as_bytes()).expect("JWT_SECRET must not be empty");
    let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder);

    let router = Router::new()
        .push(Router::with_path("login").post(Login { key }))
        .push(Router::with_path("profile").hoop(auth).get(profile));

    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router).await;
}
```

```bash
JWT_SECRET=$(openssl rand -hex 32) ADMIN_PASSWORD=correct-horse cargo run

curl -X POST -H 'content-type: application/json' \
  -d '{"username":"admin","password":"correct-horse"}' http://127.0.0.1:8698/login
# {"access_token":"eyJ0eXAi...","token_type":"Bearer","expires_in":900}

curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8698/profile
# Hello, admin
```

The claims type must implement `Clone` and `Deserialize`. Handlers must name the same type in `jwt_auth_data::<Claims>()` as the middleware; for another type the result is `None`.

## Choose where the token comes from

By default the token is read from `Authorization: Bearer <token>`. Set the finders to look elsewhere; they are tried in order and the first token found is the one that is verified.

```rust
use salvo::jwt_auth::{CookieFinder, HeaderFinder};

let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder()).finders(vec![
    Box::new(HeaderFinder::new()),
    Box::new(CookieFinder::new("access_token")),
]);
```

| Finder | Reads |
| --- | --- |
| `HeaderFinder::new()` | A bearer token from `Authorization`; `header_names([...])` sets other headers |
| `CookieFinder::new(name)` | A cookie. The browser sends it on its own, so add [CSRF protection](/guide/features/csrf). |
| `FormFinder::new(name)` | A form field |
| `QueryFinder::new(name)` | A query parameter. URLs end up in access logs, browser history and `Referer` headers, so use it only for short-lived tokens. |

`allowed_methods(vec![...])` on a finder limits it to these HTTP methods. For any other source, implement `JwtTokenFinder`.

## Check issuer, audience and algorithm

`ConstDecoder::from_secret` accepts HS256 tokens and requires a valid `exp` claim, with 60 seconds of tolerance. Pass a `Validation` for anything else. A token that has an `aud` claim is rejected until you set the expected audience.

```rust
use salvo::jwt_auth::{Algorithm, ConstDecoder, DecodingKey, Validation};

let mut validation = Validation::new(Algorithm::HS512);
validation.set_issuer(&["https://auth.example.com"]);
validation.set_audience(&["articles-api"]);
validation.set_required_spec_claims(&["exp", "iss", "aud"]);
validation.leeway = 10;

let secret = std::env::var("JWT_SECRET")?;
let key = DecodingKey::from_secret(secret.as_bytes())?;
let auth: JwtAuth<Claims, _> = JwtAuth::new(ConstDecoder::with_validation(key, validation));
```

`set_issuer` and `set_audience` check the claim only if the token has it. List it in `set_required_spec_claims` to reject tokens without it.

## Verify with a public key

A service that only verifies tokens should not hold a key that can sign them. Let the issuer sign with a private key and give the other services the public key:

```rust
use salvo::jwt_auth::ConstDecoder;

let public_key = std::fs::read("keys/jwt-public.pem")?;
let auth: JwtAuth<Claims, _> = JwtAuth::new(ConstDecoder::from_rsa_pem(&public_key)?);
```

| Constructor | Accepts |
| --- | --- |
| `from_secret(bytes)`, `from_base64_secret(text)` | HS256. An empty secret is an error; use at least 32 random bytes. |
| `from_rsa_pem(bytes)`, `from_rsa_der(bytes)`, `from_rsa_components(n, e)` | RS256 |
| `from_ec_pem(bytes)`, `from_ec_der(bytes)`, `from_ec_components(x, y)` | ES256 |
| `from_ed_pem(bytes)`, `from_ed_der(bytes)`, `from_ed_components(x)` | EdDSA |
| `with_validation(key, validation)` | The algorithms in `validation` |

## Accept tokens from an OpenID Connect provider

`OidcDecoder` downloads the public keys of an identity provider such as Keycloak, Auth0 or Clerk and keeps them up to date:

```rust
use salvo::jwt_auth::OidcDecoder;

let decoder = OidcDecoder::new("https://auth.example.com", "articles-api").await?;
let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder);
```

- The arguments are the issuer and the audience. The issuer must be exactly the `issuer` value in the provider's `/.well-known/openid-configuration`, including a trailing slash if it has one.
- The provider is contacted while the decoder is built, so `new` fails if it cannot be reached. The default client uses HTTPS only and gives up after 10 seconds.
- Tokens need a `kid` header, and the claims `exp`, `iss` and `aud`.
- Keys are cached as long as the provider's `Cache-Control` header allows, one second if it does not say. A key that is not in the cache causes a new download, at most once per second.
- `OidcDecoder::builder(issuer)` has `audiences([...])`, `validation(...)` and `http_client(...)` for other cases. Finish with `.build().await`.

## Make the login optional

With `force_passed(true)` every request reaches the handler, which decides by the state:

```rust
use salvo::jwt_auth::ConstDecoder;

#[handler]
async fn home(depot: &mut Depot) -> Result<String, StatusError> {
    match depot.jwt_auth_state() {
        JwtAuthState::Authorized => {
            let token = depot
                .jwt_auth_data::<Claims>()
                .ok_or_else(StatusError::internal_server_error)?;
            Ok(format!("Hello, {}", token.claims.sub))
        }
        JwtAuthState::Unauthorized => Ok("Hello, guest".to_owned()),
        JwtAuthState::Forbidden => Err(StatusError::unauthorized()),
    }
}

fn routes(decoder: ConstDecoder) -> Router {
    let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder).force_passed(true);
    Router::new().hoop(auth).get(home)
}
```

| State | Meaning |
| --- | --- |
| `Authorized` | The token is valid |
| `Unauthorized` | The request has no token, or the route has no `JwtAuth` |
| `Forbidden` | There is a token, but it is invalid or expired |

:::warning
With `force_passed(true)` the middleware protects nothing. Every handler behind it has to check the state.
:::

## Restrict a route to a role

`JwtAuth` checks who the caller is, not what they may do. Add a second middleware for that:

```rust
use serde::Deserialize;

#[derive(Clone, Deserialize)]
struct Claims {
    sub: String,
    role: String,
}

#[handler]
async fn require_admin(depot: &mut Depot) -> Result<(), StatusError> {
    match depot.jwt_auth_data::<Claims>() {
        Some(token) if token.claims.role == "admin" => Ok(()),
        _ => Err(StatusError::forbidden()),
    }
}

let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder());
let router = Router::with_path("admin").hoop(auth).hoop(require_admin);
```

## Choose the crypto library

Enable exactly one of the two features.

| Feature | Signs and verifies with | HTTPS for `OidcDecoder` |
| --- | --- | --- |
| `jwt-auth` | AWS-LC | rustls with AWS-LC |
| `jwt-auth-ring` | RustCrypto | rustls with ring |

If another dependency enables the other backend of `jsonwebtoken`, it cannot choose on its own and panics on first use. Call `salvo::jwt_auth::install_crypto_provider()` at the start of `main` in that case.

## Behavior

- Without a token, the response is 401 with `WWW-Authenticate: Bearer`. With an invalid or expired token, it is 401 with `WWW-Authenticate: Bearer error="invalid_token"`. In both cases neither later middleware nor the handler runs.
- An empty token, such as an empty cookie, counts as missing and the next finder is tried. An invalid one does not: the request is rejected.
- `depot.jwt_auth_token()` returns the token itself. After a failure, `depot.jwt_auth_error()` returns the error of `ConstDecoder`, and `depot.jwt_auth_error_typed::<JwtAuthError>()` that of `OidcDecoder`.
- If the keys of an OpenID Connect provider cannot be downloaded, the request fails with 401 as well. To answer 503, use `force_passed(true)` and check `is_transient_upstream_error()` on the error.
- Every `JwtAuth` replaces the result of the previous one in the same request.
- A token stays valid until `exp`, also after a logout or a password change. Keep the lifetime short, or use [sessions](/guide/features/session) if you have to revoke logins.

## Related

- [Sessions](/guide/features/session)
- [OpenAPI](/guide/features/openapi)
- [Middleware](/guide/concepts/middleware)
- [Example: jwt-auth](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/jwt-auth)
