//! What WebKitGTK needs and WebView2 brings along.

use tauri::{
    webview::{DownloadEvent, PermissionKind, PermissionResponse},
    Runtime, WebviewWindow, WebviewWindowBuilder,
};
use webkit2gtk::{SettingsExt, WebViewExt};

/// Has to run before anything else starts.
pub fn prepare() {
    // NVIDIA's driver may close the window on Wayland without this
    let is_nvidia = std::path::Path::new("/proc/driver/nvidia/version").exists();
    if is_nvidia && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none() {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
}

pub fn configure<'a, R: Runtime, M: tauri::Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
) -> WebviewWindowBuilder<'a, R, M> {
    builder
        // The page only asks for the microphone, after a click on record
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Microphone => PermissionResponse::Allow,
            // Keeps the mouse in place while a number is dragged
            PermissionKind::PointerLock => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        // Without a handler nothing is saved. The default is the downloads folder
        .on_download(|_, event| {
            if let DownloadEvent::Requested { destination, .. } = event {
                return destination.parent().is_some_and(|folder| folder.exists());
            }
            true
        })
}

pub fn finish<R: Runtime>(window: &WebviewWindow<R>) -> tauri::Result<()> {
    window.with_webview(|webview| {
        if let Some(settings) = WebViewExt::settings(&webview.inner()) {
            settings.set_enable_media_stream(true);
            settings.set_enable_mediasource(true);
        }
    })
}
