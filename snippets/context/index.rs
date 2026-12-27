use salvo::http::header::{HeaderValue, X_CONTENT_TYPE_OPTIONS};
use salvo::prelude::*;

#[derive(Clone)]
pub struct User;

pub async fn find_user(_req: &Request) -> Option<User> {
    None
}

#[handler]
pub async fn load_article() {}
#[handler]
pub async fn list_articles() {}
#[handler]
pub async fn create_article() {}
#[handler]
pub async fn show_article() {}
#[handler]
pub async fn delete_article() {}
#[handler]
pub async fn chat() {}

#[handler]
pub async fn log_duration() {}
#[handler]
pub async fn set_nosniff(
    req: &mut Request,
    depot: &mut Depot,
    res: &mut Response,
    ctrl: &mut FlowCtrl,
) {
    ctrl.call_next(req, depot, res).await;
    res.headers_mut()
        .insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
}
#[handler]
pub async fn require_login() -> Result<(), StatusError> {
    Err(StatusError::unauthorized())
}

pub fn app() -> Router {
    Router::with_path("articles")
        .hoop(set_nosniff)
        .hoop(require_login)
        .get(list_articles)
}
