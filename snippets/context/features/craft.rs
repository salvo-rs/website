use std::sync::Arc;

use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize, ToSchema)]
pub struct Article {
    pub id: u64,
    pub title: String,
}

pub struct ArticleService;

impl ArticleService {
    pub fn list_articles(self: &Arc<Self>) -> impl Handler + use<> {
        list_articles
    }
    pub fn create_article(self: &Arc<Self>) -> impl Handler + use<> {
        list_articles
    }
    pub fn show_article(self: &Arc<Self>) -> impl Handler + use<> {
        list_articles
    }
}

#[endpoint]
async fn list_articles() {}
