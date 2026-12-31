#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod updater;
mod youtube;

use tauri::{Url, WebviewUrl, WebviewWindowBuilder};

/// The window only ever shows the files bundled with the app.
fn is_app_url(url: &Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost"))
    ) || matches!(url.scheme(), "blob" | "about")
}

fn main() {
    tauri::Builder::default()
        .manage(youtube::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            updater::check_update,
            updater::install_update,
            youtube::youtube_ready,
            youtube::youtube_install,
            youtube::youtube_info,
            youtube::youtube_download,
            youtube::youtube_cancel,
            youtube::youtube_read,
            youtube::youtube_clear
        ])
        .setup(|app| {
            updater::remove_previous_version();
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Capicorte")
                .inner_size(1440.0, 900.0)
                .center()
                // The page draws its own title bar, see title-bar.tsx
                .decorations(false)
                .shadow(true)
                // Below 1024px the editor shows its "desktop only" screen
                .min_inner_size(1040.0, 640.0)
                // Let the page receive files dropped from Explorer
                .disable_drag_drop_handler()
                .on_navigation(is_app_url)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to start Capicorte");
}
