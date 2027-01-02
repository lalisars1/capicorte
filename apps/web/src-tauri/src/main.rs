#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod drive;
mod exports;
mod folders;
mod fonts;
mod job;
#[cfg(target_os = "linux")]
mod linux;
mod mcp;
mod recording;
mod updater;
mod youtube;

use tauri::{AppHandle, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};

/// The window only ever shows the files bundled with the app.
fn is_app_url(url: &Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("http" | "https", Some("tauri.localhost")) | ("tauri", Some("localhost"))
    ) || matches!(url.scheme(), "blob" | "about")
}

fn open_main(app: &AppHandle) -> tauri::Result<()> {
    let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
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
    if let Some(folder) = folders::profile_folder() {
        window = window.data_directory(folder);
    }
    #[cfg(target_os = "linux")]
    linux::finish(&linux::configure(window).build()?)?;
    #[cfg(not(target_os = "linux"))]
    window.build()?;
    Ok(())
}

/// Shows a small window, with a profile of its own, until the projects are in
/// their new folder. Closing it ends the app, and the move starts again later.
fn move_projects(app: &AppHandle) -> tauri::Result<()> {
    let profile = std::env::temp_dir().join("capicorte-mover");
    let window = WebviewWindowBuilder::new(app, "moving", WebviewUrl::App("mover.html".into()))
        .title("Capicorte")
        .inner_size(420.0, 150.0)
        .center()
        .resizable(false)
        .data_directory(profile)
        .on_navigation(is_app_url)
        .build()?;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut shown = 0;
        folders::finish_move(|done, total| {
            let percent = done * 100 / total.max(1);
            if percent > shown {
                shown = percent;
                let _ = window.eval(format!(
                    "document.getElementById('bar').style.width='{percent}%'"
                ));
            }
        });
        // The app ends with its last window, so the other one has to come first
        if let Err(error) = open_main(&app) {
            eprintln!("Could not open the window: {error}");
            app.exit(1);
        }
        let _ = window.destroy();
    });
    Ok(())
}

fn main() {
    if std::env::args_os().nth(1).is_some_and(|argument| argument == "--mcp") {
        return mcp::bridge::run();
    }
    #[cfg(target_os = "linux")]
    linux::prepare();
    folders::adopt_old_folder();
    if !folders::find_projects() {
        return;
    }
    tauri::Builder::default()
        .manage(youtube::Downloads::default())
        .manage(drive::Drive::default())
        .manage(exports::Exports::default())
        .manage(folders::Picked::default())
        .manage(mcp::Mcp::default())
        .manage(recording::Recorder::default())
        .invoke_handler(tauri::generate_handler![
            updater::check_update,
            updater::install_update,
            drive::drive_status,
            drive::drive_connect,
            drive::drive_cancel_connect,
            drive::drive_disconnect,
            drive::drive_call,
            drive::drive_upload_start,
            drive::drive_upload_write,
            drive::drive_upload_cancel,
            drive::drive_read,
            exports::export_start,
            exports::export_write,
            exports::export_finish,
            exports::export_cancel,
            exports::export_show,
            folders::folders_status,
            folders::folders_outcome,
            folders::folders_pick,
            folders::folders_set_exports,
            folders::folders_move_projects,
            folders::folders_delete_previous,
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
            if folders::is_moving() {
                move_projects(app.handle())?;
            } else {
                open_main(app.handle())?;
            }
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
