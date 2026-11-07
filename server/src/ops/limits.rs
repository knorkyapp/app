//! Rate limits for `/mcp` and `/api/v1`, one set for both. Claude's
//! requests for every user arrive from a few shared addresses, so the
//! per-IP limit of the other routes would throttle all users together: a
//! verified caller is limited by `sub`, and only missing or invalid
//! credentials by address.
//!
//! An address that went over its limit for bad tokens is then turned away for
//! a while before its token is even looked at ([`Limits::address_blocked`]),
//! so a right guess from it is refused too. Only `/share` asks that.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::num::NonZeroU32;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use axum::http::HeaderMap;
use governor::{DefaultKeyedRateLimiter, Quota, RateLimiter};

const PER_USER_PER_SECOND: u32 = 10;
const PER_USER_BURST: u32 = 60;
const BAD_TOKEN_PER_SECOND: u32 = 10;
const BAD_TOKEN_BURST: u32 = 100;
/// How long an address that went over its bad-token limit stays turned away.
const BLOCKED_FOR: Duration = Duration::from_secs(60);

pub struct Limits {
    users: DefaultKeyedRateLimiter<String>,
    addresses: DefaultKeyedRateLimiter<IpAddr>,
    /// Addresses over their bad-token limit, and until when.
    blocked: Mutex<HashMap<IpAddr, Instant>>,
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
            blocked: Mutex::new(HashMap::new()),
        }
    }

    fn blocked(&self) -> MutexGuard<'_, HashMap<IpAddr, Instant>> {
        // a panic elsewhere leaves the map as it was: still usable
        self.blocked
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn user_allowed(&self, sub: &str) -> bool {
        self.users.check_key(&sub.to_string()).is_ok()
    }

    /// Counts one bad token from `ip`; false once it is over its limit, which
    /// also blocks it for [`BLOCKED_FOR`].
    pub fn address_allowed(&self, ip: IpAddr) -> bool {
        let allowed = self.addresses.check_key(&ip).is_ok();
        if !allowed {
            self.blocked().insert(ip, Instant::now() + BLOCKED_FOR);
        }
        allowed
    }

    /// Whether `ip` went over its bad-token limit within [`BLOCKED_FOR`].
    pub fn address_blocked(&self, ip: IpAddr) -> bool {
        self.blocked()
            .get(&ip)
            .is_some_and(|until| *until > Instant::now())
    }

    /// Forgets keys that are back to a full bucket; run once a minute so
    /// the maps do not grow with every user ever seen.
    pub fn sweep(&self) {
        self.users.retain_recent();
        self.addresses.retain_recent();
        let now = Instant::now();
        self.blocked().retain(|_, until| *until > now);
    }
}

/// The proxy-forwarded address when `TRUST_PROXY_HEADER` is on (first
/// `X-Forwarded-For` entry), else the TCP peer.
pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_proxy: bool) -> IpAddr {
    if trust_proxy {
        if let Some(ip) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(',').next())
            .and_then(|v| v.trim().parse().ok())
        {
            return ip;
        }
    }
    peer.ip()
}

impl Default for Limits {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_over_its_limit_is_blocked_and_others_are_not() {
        let limits = Limits::new();
        let (bad, other): (IpAddr, IpAddr) = (
            "203.0.113.7".parse().unwrap(),
            "203.0.113.8".parse().unwrap(),
        );
        assert!(!limits.address_blocked(bad));
        while limits.address_allowed(bad) {}
        assert!(limits.address_blocked(bad));
        assert!(!limits.address_blocked(other));
        limits.sweep();
        assert!(limits.address_blocked(bad), "a sweep keeps a live block");
    }
}
