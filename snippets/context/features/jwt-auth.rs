use salvo::jwt_auth::ConstDecoder;
use serde::{Deserialize, Serialize};

#[derive(Clone, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub exp: u64,
}

pub fn decoder() -> ConstDecoder {
    ConstDecoder::from_secret(b"secret").expect("the secret is not empty")
}
