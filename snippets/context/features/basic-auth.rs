pub fn verify_password(_password: &str, _hash: &str) -> bool {
    false
}

#[handler]
pub async fn list_users() {}

#[handler]
pub async fn health() -> &'static str {
    "ok"
}

pub struct Admin;

impl BasicAuthValidator for Admin {
    async fn validate(&self, _username: &str, _password: &str, _depot: &mut Depot) -> bool {
        false
    }
}

#[allow(non_upper_case_globals)]
pub const validator: Admin = Admin;
