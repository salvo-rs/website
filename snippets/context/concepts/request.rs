use serde::Deserialize;

#[derive(Deserialize)]
pub struct NewArticle {
    pub title: String,
    pub body: String,
}

#[handler]
pub async fn upload() {}
