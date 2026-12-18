# Security Policy

## Supported versions

This is a small desktop app project. Security fixes are provided on a best-effort basis for the latest `main` branch.

## Reporting a vulnerability

Please do not report security vulnerabilities through public GitHub issues.

Instead, use GitHub's private vulnerability reporting / Security Advisories for this repository if enabled. If private reporting is not available, open a minimal issue asking for a private contact channel without including exploit details.

When reporting, include:

- affected version/commit
- platform (Windows/macOS/Linux)
- reproduction steps or proof of concept
- impact assessment
- any suggested mitigation

## Scope notes

- Open-PMI is local-first and does not use cloud inference.
- The Diabetes project is educational only and not a medical device.
- Training executes a local Python interpreter by design; do not run untrusted training scripts or datasets.
