//! Checks a Tickerz receipt on your own machine or in a web page: the publisher's Ed25519 and ML-DSA-65 signatures, the
//! recount's signature, the daily seal and its Bitcoin block. It opens no connection itself. What the checks add up to
//! is decided in one file, verdict.tock, which tock compiles to verdict.rs.
#![deny(unsafe_code)]

pub mod json;
pub mod log;
pub mod ots;
pub mod receipt;
pub mod verdict;
pub mod web;
