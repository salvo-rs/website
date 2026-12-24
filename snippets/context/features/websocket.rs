use salvo::websocket::WebSocket;

#[handler]
pub async fn authenticate(depot: &mut Depot) {
    depot.insert("user_id", 1i64);
}

pub async fn session(_ws: WebSocket, _user_id: i64) {}
