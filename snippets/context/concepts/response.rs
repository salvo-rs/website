use serde::Serialize;

#[derive(Serialize)]
pub struct Article {
    pub id: u64,
    pub title: String,
}

pub fn article() -> Article {
    Article {
        id: 1,
        title: "Hello".to_owned(),
    }
}
