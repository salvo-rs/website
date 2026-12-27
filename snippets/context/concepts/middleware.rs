#[derive(Clone)]
pub struct User {
    pub name: String,
    pub is_admin: bool,
}

#[handler]
pub async fn log_duration() {}
#[handler]
pub async fn require_token() {}
#[handler]
pub async fn load_article() {}
#[handler]
pub async fn list_users() {}
#[handler]
pub async fn home() {}
