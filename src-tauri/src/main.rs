#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod attachments;
mod avatars;
#[cfg(test)]
mod bindings;
mod commands;
mod github;
mod models;
mod settings;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let directory = app.path().home_dir()?.join(".packview");
            settings::window_size::restore(app.handle(), &directory);
            app.manage(avatars::AvatarCache(directory.join("avatars")));
            app.manage(attachments::AttachmentCache::new(
                directory.join("attachments"),
            ));
            app.manage(settings::SettingsStore::new(directory));
            app.manage(std::sync::Arc::new(commands::SyncService::default()));
            app.set_theme(Some(tauri::Theme::Dark));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            attachments::load_attachment,
            avatars::load_avatar,
            commands::load_workspace,
            commands::update_preferences,
            commands::check_cli,
            commands::refresh_github_login,
            commands::list_repositories,
            commands::add_repository,
            commands::prepare_repository_sync,
            commands::sync_repository,
            commands::get_rate_limits,
            commands::refresh_pull_request_checks,
            commands::refresh_repository_participants,
            commands::remove_repository,
            commands::load_issue_details,
            commands::refresh_issue_details,
            commands::load_issue_relationships_batch,
            commands::refresh_issue_relationships_batch,
            commands::load_pull_development,
            commands::refresh_pull_development,
            commands::pull_merge::load_pull_merge_options,
            commands::pull_merge::merge_pull_request,
            commands::load_discussion_markers,
            commands::refresh_discussion_markers,
            commands::load_pull_request_reviews,
            commands::refresh_pull_request_comments,
            commands::comment_issue,
            commands::open_web_url,
            commands::open_markdown_url,
        ])
        .build(tauri::generate_context!())
        .expect("Could not build Packview")
        .run(settings::window_size::handle_event);
}
