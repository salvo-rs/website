use salvo::prelude::*;

#[derive(Clone)]
pub struct User;

pub async fn find_user(_req: &Request) -> Option<User> {
    None
}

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
async fn require_login() -> Result<(), StatusError> {
    Err(StatusError::unauthorized())
}

pub fn app() -> Router {
    Router::with_path("articles")
        .hoop(require_login)
        .get(list_articles)
}
