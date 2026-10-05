//! A cap on how many forwarded requests one user may have in flight. The
//! rate limit is per address, and each forwarded request can hold a
//! connection to the outside service for many seconds, so one account could
//! otherwise tie up the server for everyone behind the same address.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

#[derive(Debug, Clone)]
pub struct UserSlots {
    per_user: usize,
    in_flight: Arc<Mutex<HashMap<String, usize>>>,
}

/// One request's place; given back when dropped.
pub struct Slot {
    user: String,
    in_flight: Arc<Mutex<HashMap<String, usize>>>,
}

impl UserSlots {
    pub fn new(per_user: usize) -> UserSlots {
        UserSlots {
            per_user,
            in_flight: Arc::default(),
        }
    }

    /// A place for `user`, or `None` while they already have `per_user`.
    pub fn take(&self, user: &str) -> Option<Slot> {
        let mut in_flight = self.in_flight.lock().unwrap_or_else(|e| e.into_inner());
        let count = in_flight.entry(user.to_string()).or_insert(0);
        if *count >= self.per_user {
            return None;
        }
        *count += 1;
        Some(Slot {
            user: user.to_string(),
            in_flight: Arc::clone(&self.in_flight),
        })
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        let mut in_flight = self.in_flight.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = in_flight.get_mut(&self.user) {
            *count -= 1;
            if *count == 0 {
                in_flight.remove(&self.user); // the map holds only active users
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::UserSlots;

    #[test]
    fn each_user_gets_their_own_places_back_when_done() {
        let slots = UserSlots::new(2);
        let a1 = slots.take("a").unwrap();
        let _a2 = slots.take("a").unwrap();
        assert!(slots.take("a").is_none());
        assert!(slots.take("b").is_some(), "another user is not affected");

        drop(a1);
        assert!(slots.take("a").is_some());
    }

    #[test]
    fn an_idle_user_leaves_nothing_behind() {
        let slots = UserSlots::new(1);
        drop(slots.take("a"));
        assert!(slots.in_flight.lock().unwrap().is_empty());
    }
}
