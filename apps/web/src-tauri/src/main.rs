#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod exports;
mod fonts;
mod job;
#[cfg(target_os = "linux")]
mod linux;
mod mcp;
mod recording;
mod updater;
mod youtube;

use tauri::{RunEvent, Url, WebviewUrl, WebviewWindowBuilder};

/// The window only ever shows the files bundled with the app.
fn is_app_url(url: &Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost"))
    ) || matches!(url.scheme(), "blob" | "about")
}

fn main() {
    if std::env::args_os().nth(1).is_some_and(|argument| argument == "--mcp") {
        return mcp::bridge::run();
    }
    #[cfg(target_os = "linux")]
    linux::prepare();
    tauri::Builder::default()
        .manage(youtube::Downloads::default())
        .manage(exports::Exports::default())
        .manage(mcp::Mcp::default())
        .manage(recording::Recorder::default())
        .invoke_handler(tauri::generate_handler![
            updater::check_update,
            updater::install_update,
            exports::export_start,
            exports::export_write,
            exports::export_finish,
            exports::export_cancel,
            exports::export_show,
            fonts::installed_fonts,
            mcp::mcp_status,
            mcp::mcp_listen,
            mcp::mcp_answer,
            mcp::mcp_enable,
            mcp::mcp_allow_folder,
            mcp::mcp_forget_folder,
            mcp::mcp_files,
            mcp::mcp_read,
            recording::recording_devices,
            recording::recording_start,
            recording::recording_stop,
            recording::recording_read,
            recording::recording_discard,
            youtube::youtube_ready,
            youtube::youtube_install,
            youtube::youtube_info,
            youtube::youtube_download,
            youtube::youtube_cancel,
            youtube::youtube_read,
            youtube::youtube_clear
        ])
        .setup(|app| {
            updater::remove_previous_versions();
            mcp::start_if_enabled(app.handle());
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("Capicorte")
                .inner_size(1440.0, 900.0)
                .center()
                // The page draws its own title bar, see title-bar.tsx
                .decorations(false)
                .shadow(true)
                // Below 1024px the editor shows its "desktop only" screen
                .min_inner_size(1040.0, 640.0)
                // Let the page receive files dropped from the file manager
                .disable_drag_drop_handler()
                .on_navigation(is_app_url);
            #[cfg(target_os = "linux")]
            linux::finish(&linux::configure(window).build()?)?;
            #[cfg(not(target_os = "linux"))]
            window.build()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to start Capicorte")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                mcp::stop(app);
                recording::discard(app);
            }
        });
}
