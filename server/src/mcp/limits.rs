//! Rate limits for `/mcp`. Claude's requests for every user arrive from a
//! few shared addresses, so the per-IP limit of the other routes would
//! throttle all users together: a verified caller is limited by `sub`, and
//! only a missing or invalid token by address.

use std::net::IpAddr;
use std::num::NonZeroU32;

use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};

const PER_USER_PER_SECOND: u32 = 10;
const PER_USER_BURST: u32 = 60;
const BAD_TOKEN_PER_SECOND: u32 = 10;
const BAD_TOKEN_BURST: u32 = 100;

pub struct Limits {
    users: DefaultKeyedRateLimiter<String>,
    addresses: DefaultKeyedRateLimiter<IpAddr>,
}

fn quota(per_second: u32, burst: u32) -> Quota {
    Quota::per_second(NonZeroU32::new(per_second).expect("non-zero"))
        .allow_burst(NonZeroU32::new(burst).expect("non-zero"))
}

impl Limits {
    pub fn new() -> Limits {
        Limits {
            users: RateLimiter::keyed(quota(PER_USER_PER_SECOND, PER_USER_BURST)),
            addresses: RateLimiter::keyed(quota(BAD_TOKEN_PER_SECOND, BAD_TOKEN_BURST)),
        }
    }

    pub fn user_allowed(&self, sub: &str) -> bool {
        self.users.check_key(&sub.to_string()).is_ok()
    }

    pub fn address_allowed(&self, ip: IpAddr) -> bool {
        self.addresses.check_key(&ip).is_ok()
    }

    /// Forgets keys that are back to a full bucket; run once a minute so
    /// the maps do not grow with every user ever seen.
    pub fn sweep(&self) {
        self.users.retain_recent();
        self.addresses.retain_recent();
    }
}

impl Default for Limits {
    fn default() -> Self {
        Self::new()
    }
}
