#[handler]
pub async fn hello() -> &'static str {
    "Hello"
}

#[handler]
pub async fn authenticate(depot: &mut Depot) {
    depot.insert("user_id", "1".to_owned());
}
