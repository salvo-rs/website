pub use std::time::Duration;

#[handler]
pub async fn report() -> &'static str {
    "report"
}

#[handler]
pub async fn authenticate(depot: &mut Depot) {
    depot.insert("user_id", "1".to_owned());
}
