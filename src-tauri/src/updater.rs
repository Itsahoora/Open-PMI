//! # Desktop update channels — Stable / Development
//!
//! Real channel plumbing, not a UI preference that only writes
//! localStorage:
//!
//! * `check_channel_update(channel)` resolves the channel's actual
//!   GitHub release (stable = latest non-prerelease, development =
//!   latest `-dev.N` prerelease) over the GitHub REST API and compares
//!   it with the installed version using real semver ordering.
//! * `install_channel_update(channel)` re-resolves the same release and
//!   drives the Tauri updater against THAT release's signed update
//!   manifest (`latest-stable.json` / `latest-dev.json`), so a stable
//!   installation can never consume a development manifest and vice
//!   versa — the endpoint is derived from the channel's release
//!   server-side, never trusted from the frontend.
//! * Install progress is streamed to the webview as
//!   `channel-update-progress` events.
//!
//! The plugin's static configuration in `tauri.conf.json` stays
//! endpoint-free (signing keys are not configured in this repository
//! yet); these commands construct the updater per check with the
//! channel's endpoint via `UpdaterExt::updater_builder().endpoints(...)`.
//!
//! On mobile builds the commands exist (the Android app calls into the
//! same command surface) but answer that the desktop update system is
//! unavailable; the web UI never exposes the selector there.

use serde::Serialize;

/// Answer returned by the channel commands on mobile builds, where the
/// desktop updater does not exist.
pub const CHANNELS_ERROR_MOBILE: &str = "update channels are only available in the desktop build";

/// Event name for install progress streamed to the webview.
pub const PROGRESS_EVENT: &str = "channel-update-progress";

/// The channel-resolved release the frontend is told about.
#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct ChannelUpdateReport {
    pub channel: String,
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_tag: String,
    pub release_url: String,
    pub release_name: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    /// Where the updater will look for this release's signed manifest.
    pub updater_manifest_url: String,
}

/// Install progress event payload.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "snake_case")]
pub struct InstallProgress {
    pub received: u64,
    pub total: Option<u64>,
}

/// Check the selected channel for a newer release. The report is
/// derived from the real GitHub release list; nothing is assumed.
///
/// The command lives at the module top level (not behind a re-export)
/// so the `generate_handler!` registration in `lib.rs` resolves the
/// command macro's generated helpers on every platform.
#[tauri::command]
pub async fn check_channel_update(channel: String) -> Result<ChannelUpdateReport, String> {
    #[cfg(desktop)]
    {
        imp::check_impl(channel).await
    }
    #[cfg(not(desktop))]
    {
        let _ = channel;
        Err(CHANNELS_ERROR_MOBILE.to_string())
    }
}

/// Download and install the selected channel's update through the
/// Tauri updater. The updater endpoint is derived from the channel's
/// actual release — a UI preference alone can never redirect a stable
/// install onto a development manifest.
#[tauri::command]
pub async fn install_channel_update(
    app: tauri::AppHandle,
    channel: String,
) -> Result<ChannelUpdateReport, String> {
    #[cfg(desktop)]
    {
        let _ = app;
        imp::install_impl(app, channel).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, channel);
        Err(CHANNELS_ERROR_MOBILE.to_string())
    }
}

/* ------------------------------------------------------------------ */
/* Desktop implementation                                              */
/* ------------------------------------------------------------------ */

#[cfg(desktop)]
mod imp {
    use super::{ChannelUpdateReport, InstallProgress, PROGRESS_EVENT};

    use serde::Deserialize;
    use tauri::{AppHandle, Emitter};

    /// Releases are listed newest-first; a page of 30 is far more than
    /// channel resolution ever needs while staying in one API call.
    const RELEASES_URL: &str =
        "https://api.github.com/repos/Itsahoora/Open-PMI/releases?per_page=30";
    const RELEASE_ASSET_BASE: &str = "https://github.com/Itsahoora/Open-PMI/releases/download";

    /// The user-selectable release channel. Unknown strings are rejected.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub(super) enum UpdateChannel {
        Stable,
        Development,
    }

    impl UpdateChannel {
        fn parse(raw: &str) -> Result<Self, String> {
            match raw.trim().to_ascii_lowercase().as_str() {
                "stable" => Ok(UpdateChannel::Stable),
                "development" | "dev" => Ok(UpdateChannel::Development),
                other => Err(format!(
                    "unknown update channel '{other}' (expected 'stable' or 'development')"
                )),
            }
        }

        fn manifest_file(self) -> &'static str {
            match self {
                UpdateChannel::Stable => "latest-stable.json",
                UpdateChannel::Development => "latest-dev.json",
            }
        }

        fn label(self) -> &'static str {
            match self {
                UpdateChannel::Stable => "stable",
                UpdateChannel::Development => "development",
            }
        }
    }

    /// One GitHub release as returned by the REST API (only the fields used).
    #[derive(Debug, Deserialize)]
    struct GhRelease {
        tag_name: String,
        prerelease: bool,
        name: Option<String>,
        body: Option<String>,
        published_at: Option<String>,
        html_url: String,
    }

    /// Pick the newest release belonging to the channel:
    /// * stable — the newest release NOT flagged as a prerelease;
    /// * development — the newest release tagged `…-dev.N`.
    ///
    /// Development releases are also flagged as GitHub prereleases by
    /// the release workflow, so the two channels can never resolve to
    /// the same release.
    fn channel_release(channel: UpdateChannel, releases: &[GhRelease]) -> Option<&GhRelease> {
        match channel {
            UpdateChannel::Stable => releases.iter().find(|release| !release.prerelease),
            UpdateChannel::Development => releases
                .iter()
                .find(|release| release.tag_name.contains("-dev.")),
        }
    }

    /// `v3.1.0`, `v3.1.0-build.7` and `v3.1.0-dev.3` all describe version
    /// `3.1.0` (with differing pre-release/build metadata).
    fn parse_release_version(tag: &str) -> Result<semver::Version, String> {
        let trimmed = tag.trim_start_matches('v');
        semver::Version::parse(trimmed)
            .map_err(|error| format!("release tag '{tag}' does not carry a valid version: {error}"))
    }

    fn http_client() -> Result<reqwest::Client, String> {
        reqwest::Client::builder()
            .user_agent(concat!("Open-PMI-Updater/", env!("CARGO_PKG_VERSION")))
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|error| format!("could not build the update-check HTTP client: {error}"))
    }

    async fn fetch_releases() -> Result<Vec<GhRelease>, String> {
        let response = http_client()?
            .get(RELEASES_URL)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|error| format!("could not reach the GitHub releases API: {error}"))?;
        if !response.status().is_success() {
            return Err(format!(
                "the GitHub releases API answered {} — retry in a moment",
                response.status()
            ));
        }
        response
            .json::<Vec<GhRelease>>()
            .await
            .map_err(|error| format!("could not parse the GitHub releases response: {error}"))
    }

    async fn build_report(
        channel: UpdateChannel,
        releases: Vec<GhRelease>,
        current_version: &str,
    ) -> Result<ChannelUpdateReport, String> {
        let current = semver::Version::parse(current_version).map_err(|error| {
            format!("installed version '{current_version}' is not valid semver: {error}")
        })?;
        let release = channel_release(channel, &releases).ok_or_else(|| {
            format!(
                "no {} release has been published yet — open https://github.com/Itsahoora/Open-PMI/releases to see what exists",
                channel.label()
            )
        })?;
        let latest = parse_release_version(&release.tag_name)?;
        Ok(ChannelUpdateReport {
            channel: channel.label().to_string(),
            current_version: current_version.to_string(),
            latest_version: latest.to_string(),
            update_available: latest > current,
            release_tag: release.tag_name.clone(),
            release_url: release.html_url.clone(),
            release_name: release.name.clone(),
            release_notes: release.body.clone(),
            published_at: release.published_at.clone(),
            updater_manifest_url: format!(
                "{}/{}/{}",
                RELEASE_ASSET_BASE,
                release.tag_name,
                channel.manifest_file()
            ),
        })
    }

    pub(super) async fn check_impl(channel: String) -> Result<ChannelUpdateReport, String> {
        let channel = UpdateChannel::parse(&channel)?;
        let releases = fetch_releases().await?;
        build_report(channel, releases, open_pmi_core::APP_VERSION).await
    }

    pub(super) async fn install_impl(
        app: AppHandle,
        channel: String,
    ) -> Result<ChannelUpdateReport, String> {
        let channel = UpdateChannel::parse(&channel)?;
        let releases = fetch_releases().await?;
        let report = build_report(channel, releases, open_pmi_core::APP_VERSION).await?;

        if !report.update_available {
            return Ok(report);
        }

        // The updater consumes the release's signed manifest. Until the
        // repository publishes signing keys, that asset does not exist —
        // report it precisely instead of surfacing a raw HTTP failure
        // from inside the updater.
        let manifest_probe = http_client()?
            .head(&report.updater_manifest_url)
            .send()
            .await
            .map_err(|error| format!("could not verify the update manifest: {error}"))?;
        if !manifest_probe.status().is_success() {
            return Err(format!(
                "release {} has no signed updater manifest ({}) — the repository's update \
                 signing keys are not configured yet. Download the installer from {} and \
                 run it; in-app updates activate once the release workflow publishes {} \
                 assets.",
                report.release_tag,
                manifest_probe.status(),
                report.release_url,
                channel.manifest_file()
            ));
        }

        use tauri_plugin_updater::UpdaterExt;
        let endpoint = tauri::Url::parse(&report.updater_manifest_url)
            .map_err(|error| format!("invalid updater endpoint: {error}"))?;
        let updater = app
            .updater_builder()
            .endpoints(vec![endpoint])
            .map_err(|error| format!("could not configure the updater endpoint: {error}"))?
            .build()
            .map_err(|error| format!("could not build the updater: {error}"))?;

        let update = updater
            .check()
            .await
            .map_err(|error| format!("the update check failed: {error}"))?;
        let Some(update) = update else {
            // The manifest exists but its version is not newer than the
            // installed one (e.g. an unsigned republish of the same
            // version) — honest no-op.
            return Ok(report);
        };

        let app_for_progress = app.clone();
        update
            .download_and_install(
                move |received: usize, total: Option<u64>| {
                    let _ = app_for_progress.emit(
                        PROGRESS_EVENT,
                        InstallProgress {
                            received: received as u64,
                            total,
                        },
                    );
                },
                || {},
            )
            .await
            .map_err(|error| format!("downloading or installing the update failed: {error}"))?;
        Ok(report)
    }
}
