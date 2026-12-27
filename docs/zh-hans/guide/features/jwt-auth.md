---
title: JWT 认证
description: 签发 JSON Web Token，用共享密钥、公钥或 OpenID Connect 提供方校验，并在 Handler 中读取声明。
---

# JWT 认证

`JwtAuth` 是一个中间件，从请求中找出 [JSON Web Token](https://datatracker.ietf.org/doc/html/rfc7519)，校验后把其中的声明（claims）放进 [Depot](/guide/concepts/depot)。没有有效 token 的请求会得到 401。

## 依赖

```toml
[dependencies]
jsonwebtoken = "12"
salvo = { version = "2.0.0-rc.3", features = ["jwt-auth"] }
serde = { version = "1", features = ["derive"] }
tokio = { version = "1", features = ["macros", "rt-multi-thread"] }
```

只有签发 token 时才需要 `jsonwebtoken`。它的主版本要与 Salvo 使用的一致，也就是 12；不要自己启用它的加密库 Feature，Salvo 的 Feature 会负责。

## 示例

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

// 实际项目中应查询用户，并校验保存的密码哈希。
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

声明类型必须实现 `Clone` 和 `Deserialize`。Handler 中 `jwt_auth_data::<Claims>()` 的类型要与中间件一致，换成其他类型会得到 `None`。

## 指定 token 的来源

默认从 `Authorization: Bearer <token>` 读取。要从其他位置读取，就设置 finder；它们按顺序尝试，校验的是最先找到的那个 token。

```rust
use salvo::jwt_auth::{CookieFinder, HeaderFinder};

let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder()).finders(vec![
    Box::new(HeaderFinder::new()),
    Box::new(CookieFinder::new("access_token")),
]);
```

| Finder | 读取位置 |
| --- | --- |
| `HeaderFinder::new()` | `Authorization` 中的 bearer token；`header_names([...])` 可以换成其他请求头 |
| `CookieFinder::new(name)` | Cookie。浏览器会自动携带它，因此要加上 [CSRF 防护](/guide/features/csrf)。 |
| `FormFinder::new(name)` | 表单字段 |
| `QueryFinder::new(name)` | 查询参数。URL 会留在访问日志、浏览器历史和 `Referer` 请求头里，只能用于短期有效的 token。 |

finder 上的 `allowed_methods(vec![...])` 可以限定 HTTP 方法。其他来源可以自己实现 `JwtTokenFinder`。

## 校验签发者、受众和算法

`ConstDecoder::from_secret` 只接受 HS256，并要求 `exp` 声明存在且未过期，允许 60 秒误差。其他要求通过 `Validation` 指定。带有 `aud` 声明的 token 在设置期望的受众之前一律会被拒绝。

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

只有 token 里有相应声明时，`set_issuer` 和 `set_audience` 才会检查。要拒绝缺少声明的 token，需要把它写进 `set_required_spec_claims`。

## 用公钥校验

只负责校验的服务不应该持有能签发 token 的密钥。让签发方用私钥签名，其他服务只拿公钥：

```rust
use salvo::jwt_auth::ConstDecoder;

let public_key = std::fs::read("keys/jwt-public.pem")?;
let auth: JwtAuth<Claims, _> = JwtAuth::new(ConstDecoder::from_rsa_pem(&public_key)?);
```

| 构造函数 | 接受的算法 |
| --- | --- |
| `from_secret(bytes)`、`from_base64_secret(text)` | HS256。空密钥会返回错误；请使用至少 32 字节的随机值。 |
| `from_rsa_pem(bytes)`、`from_rsa_der(bytes)`、`from_rsa_components(n, e)` | RS256 |
| `from_ec_pem(bytes)`、`from_ec_der(bytes)`、`from_ec_components(x, y)` | ES256 |
| `from_ed_pem(bytes)`、`from_ed_der(bytes)`、`from_ed_components(x)` | EdDSA |
| `with_validation(key, validation)` | `validation` 中列出的算法 |

## 接受 OpenID Connect 提供方的 token

`OidcDecoder` 会下载 Keycloak、Auth0、Clerk 等身份提供方的公钥，并保持更新：

```rust
use salvo::jwt_auth::OidcDecoder;

let decoder = OidcDecoder::new("https://auth.example.com", "articles-api").await?;
let auth: JwtAuth<Claims, _> = JwtAuth::new(decoder);
```

- 两个参数分别是签发者和受众。签发者必须与提供方 `/.well-known/openid-configuration` 中的 `issuer` 完全一致，包括末尾有没有斜杠。
- 构建 decoder 时就会访问提供方，连不上时 `new` 返回错误。默认客户端只走 HTTPS，超时时间为 10 秒。
- token 必须带有 `kid` 头，以及 `exp`、`iss`、`aud` 声明。
- 公钥的缓存时间取决于提供方的 `Cache-Control`，没有说明时为一秒。遇到缓存中没有的 `kid` 会重新下载，每秒最多一次。
- 其他需求可以用 `OidcDecoder::builder(issuer)`，它有 `audiences([...])`、`validation(...)` 和 `http_client(...)`，最后调用 `.build().await`。

## 允许未登录访问

设置 `force_passed(true)` 后，所有请求都会到达 Handler，由它根据状态处理：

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

| 状态 | 含义 |
| --- | --- |
| `Authorized` | token 有效 |
| `Unauthorized` | 请求中没有 token，或者该路由没有 `JwtAuth` |
| `Forbidden` | 有 token，但无效或已过期 |

:::warning
设置 `force_passed(true)` 后，中间件不再拦截任何请求，它后面的每个 Handler 都必须自己检查状态。
:::

## 限制角色

`JwtAuth` 只确认调用者是谁，不判断他能做什么。权限检查要再加一个中间件：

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

## 选择加密库

下面两个 Feature 只能启用一个。

| Feature | 签名与校验使用 | `OidcDecoder` 的 HTTPS |
| --- | --- | --- |
| `jwt-auth` | AWS-LC | rustls 搭配 AWS-LC |
| `jwt-auth-ring` | RustCrypto | rustls 搭配 ring |

如果其他依赖启用了 `jsonwebtoken` 的另一个后端，它就无法自行选择，会在首次使用时 panic。这时在 `main` 开头调用 `salvo::jwt_auth::install_crypto_provider()`。

## 行为说明

- 没有 token 时响应 401，带 `WWW-Authenticate: Bearer`；token 无效或过期时响应 401，带 `WWW-Authenticate: Bearer error="invalid_token"`。两种情况下，后续中间件和 Handler 都不会执行。
- 空的 token（例如空 Cookie）视为没有，会继续尝试下一个 finder；无效的 token 则不会，请求直接被拒绝。
- `depot.jwt_auth_token()` 返回 token 原文。校验失败后，`depot.jwt_auth_error()` 返回 `ConstDecoder` 的错误，`depot.jwt_auth_error_typed::<JwtAuthError>()` 返回 `OidcDecoder` 的错误。
- 无法下载 OpenID Connect 提供方的公钥时，请求同样得到 401。想返回 503，可以用 `force_passed(true)`，再对错误调用 `is_transient_upstream_error()` 判断。
- 同一个请求中，每个 `JwtAuth` 都会覆盖前一个的结果。
- token 在 `exp` 之前一直有效，退出登录或修改密码都不影响它。请设置较短的有效期；需要撤销登录时改用 [Session](/guide/features/session)。

## 相关内容

- [Session](/guide/features/session)
- [OpenAPI](/guide/features/openapi)
- [中间件](/guide/concepts/middleware)
- [示例：jwt-auth](https://github.com/salvo-rs/salvo/tree/v2.0.0-rc.3/examples/jwt-auth)
