#[derive(serde::Serialize, serde::Deserialize, Debug, Clone)]
pub struct Article {
    pub id: u64,
    pub title: String,
}

pub async fn find_article(_id: u64) -> Option<Article> {
    None
}
#[handler]
pub async fn show_article() {}
#[handler]
pub async fn require_login() {}
#[handler]
pub async fn load_article() {}
