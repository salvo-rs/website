use askama::Template;
use salvo::prelude::*;
use salvo::session::{CookieStore, Session, SessionDepotExt, SessionHandler};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().init();
    let secret = std::env::var("SESSION_SECRET").expect("Set SESSION_SECRET before starting");
    assert!(
        secret.len() >= 64,
        "SESSION_SECRET must be at least 64 bytes"
    );
    let acceptor = TcpListener::new("127.0.0.1:8698").bind().await;
    Server::new(acceptor).serve(router(secret.as_bytes())).await;
}

fn router(secret: &[u8]) -> Router {
    let sessions = SessionHandler::builder(CookieStore::new(), secret)
        .build()
        .expect("invalid session configuration");
    Router::new()
        .hoop(sessions)
        .get(home)
        .push(Router::with_path("login").post(save_name))
        .push(Router::with_path("logout").post(forget_name))
}

// A display name is a user preference. This example does not verify identity.
#[handler]
async fn save_name(req: &mut Request, depot: &mut Depot) -> Result<Redirect, StatusError> {
    let name = req.form::<String>("username").await.unwrap_or_default();
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(StatusError::bad_request().brief("Enter a name of 1 to 80 characters."));
    }
    let mut session = Session::new();
    session
        .insert("username", name)
        .map_err(|_| StatusError::internal_server_error())?;
    depot.set_session(session);
    Ok(Redirect::other("/"))
}

#[handler]
async fn forget_name(depot: &mut Depot) -> Redirect {
    if let Some(session) = depot.session_mut() {
        session.remove("username");
    }
    Redirect::other("/")
}

#[derive(Template)]
#[template(
    ext = "html",
    source = r#"<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Session preferences</title></head>
<body>
  {% match name %}
  {% when Some with (value) %}
    <p>Hello, {{ value }}.</p>
    <form action="/logout" method="post"><button>Forget my name</button></form>
  {% when None %}
    <form action="/login" method="post">
      <label for="username">Display name</label>
      <input id="username" name="username" maxlength="80" required>
      <button>Remember my name</button>
    </form>
  {% endmatch %}
</body>
</html>"#
)]
struct Home {
    name: Option<String>,
}

#[handler]
async fn home(depot: &mut Depot) -> Result<Text<String>, StatusError> {
    let name = depot.session().and_then(|session| session.get("username"));
    Home { name }
        .render()
        .map(Text::Html)
        .map_err(|_| StatusError::internal_server_error())
}

#[cfg(test)]
mod tests;
