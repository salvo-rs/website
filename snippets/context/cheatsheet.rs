use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct User {
    pub id: u64,
    pub name: String,
}

#[derive(Deserialize)]
pub struct CreateUser {
    pub name: String,
}

#[handler]
pub async fn list_users() {}
#[handler]
pub async fn create_user() {}
#[handler]
pub async fn show_user() {}
#[handler]
pub async fn delete_user() {}
#[handler]
pub async fn show_file() {}
#[handler]
pub async fn require_login() {}
