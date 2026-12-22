//! # Open-PMI — Solaris Noir (desktop binary)
//!
//! Thin wrapper: all wiring lives in the library crate (`lib.rs`) so
//! the same code builds the desktop binary and — through
//! `mobile_entry_point` — the Android library target.

// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    open_pmi_lib::run()
}
