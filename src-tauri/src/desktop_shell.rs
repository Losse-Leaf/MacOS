use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct DesktopPrefs {
    pub close_to_tray: bool,
    pub global_shortcut_enabled: bool,
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            global_shortcut_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct WindowGeometry {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub maximized: bool,
}

pub struct DesktopShellState {
    pub quitting: AtomicBool,
    pub geometry_dirty: AtomicBool,
    pub prefs: Mutex<DesktopPrefs>,
    pub geometry: Mutex<WindowGeometry>,
}

impl Default for DesktopShellState {
    fn default() -> Self {
        Self {
            quitting: AtomicBool::new(false),
            geometry_dirty: AtomicBool::new(false),
            prefs: Mutex::new(DesktopPrefs::default()),
            geometry: Mutex::new(WindowGeometry::default()),
        }
    }
}

pub fn quick_capture_shortcut() -> Shortcut {
    #[cfg(target_os = "macos")]
    let mods = Modifiers::SUPER | Modifiers::SHIFT;
    #[cfg(not(target_os = "macos"))]
    let mods = Modifiers::CONTROL | Modifiers::SHIFT;
    Shortcut::new(Some(mods), Code::KeyL)
}

fn shell_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve app data dir: {e}"))?;
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    }
    Ok(dir)
}

fn read_json_file<T: for<'de> Deserialize<'de> + Default>(path: &PathBuf) -> T {
    let Ok(raw) = fs::read_to_string(path) else {
        return T::default();
    };
    serde_json::from_str::<T>(&raw).unwrap_or_default()
}

fn write_json_file<T: Serialize>(path: &PathBuf, value: &T) -> Result<(), String> {
    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize desktop state: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &json).map_err(|e| format!("Failed to write temp file: {e}"))?;
    fs::rename(&tmp, path).map_err(|e| format!("Failed to rename desktop state file: {e}"))?;
    Ok(())
}

pub fn summon_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn emit_menu_action(app: &AppHandle, action: &str) {
    summon_main_window(app);
    let _ = app.emit("menu-action", action);
}

fn persist_geometry(app: &AppHandle) {
    let state = app.state::<DesktopShellState>();
    if !state.geometry_dirty.swap(false, Ordering::SeqCst) {
        return;
    }
    let snapshot = state.geometry.lock().unwrap_or_else(|e| e.into_inner()).clone();
    if let Ok(dir) = shell_data_dir(app) {
        let _ = write_json_file(&dir.join("window_state.json"), &snapshot);
    }
}

fn apply_saved_geometry(app: &AppHandle, geom: &WindowGeometry) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    if let (Some(w), Some(h)) = (geom.width, geom.height) {
        if (760..=6000).contains(&w) && (520..=4000).contains(&h) {
            let _ = win.set_size(PhysicalSize::new(w, h));
        }
    }
    if let (Some(x), Some(y)) = (geom.x, geom.y) {
        let on_connected_monitor = win
            .available_monitors()
            .map(|monitors| {
                monitors.into_iter().any(|m| {
                    let pos = m.position();
                    let size = m.size();
                    let mx2 = pos.x + size.width as i32;
                    let my2 = pos.y + size.height as i32;
                    x >= pos.x - 100 && x < mx2 - 80 && y >= pos.y - 40 && y < my2 - 80
                })
            })
            .unwrap_or(false);
        if on_connected_monitor {
            let _ = win.set_position(PhysicalPosition::new(x, y));
        }
    }
    if geom.maximized {
        let _ = win.maximize();
    }
}

fn build_app_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let app_submenu = SubmenuBuilder::new(app, "散页")
        .item(&PredefinedMenuItem::about(app, Some("关于散页"), None)?)
        .separator()
        .item(
            &MenuItemBuilder::with_id("open_settings", "偏好设置…")
                .accelerator("CmdOrCtrl+,")
                .build(app)?,
        )
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, Some("隐藏散页"))?)
        .item(&PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?)
        .item(&PredefinedMenuItem::show_all(app, Some("全部显示"))?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, Some("退出散页"))?)
        .build()?;

    let file_submenu = SubmenuBuilder::new(app, "文件")
        .item(
            &MenuItemBuilder::with_id("new_entry", "新建")
                .accelerator("CmdOrCtrl+N")
                .build(app)?,
        )
        .item(&MenuItemBuilder::with_id("quick_capture", "速记 (⌘⇧L)").build(app)?)
        .item(
            &MenuItemBuilder::with_id("new_ledger", "记一笔")
                .accelerator("CmdOrCtrl+Shift+T")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("sync_now", "同步")
                .accelerator("CmdOrCtrl+R")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("close_window", "关闭")
                .accelerator("CmdOrCtrl+W")
                .build(app)?,
        )
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "编辑")
        .item(&PredefinedMenuItem::undo(app, Some("撤销"))?)
        .item(&PredefinedMenuItem::redo(app, Some("重做"))?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, Some("剪切"))?)
        .item(&PredefinedMenuItem::copy(app, Some("拷贝"))?)
        .item(&PredefinedMenuItem::paste(app, Some("粘贴"))?)
        .item(&PredefinedMenuItem::select_all(app, Some("全选"))?)
        .build()?;

    let view_submenu = SubmenuBuilder::new(app, "视图")
        .item(
            &MenuItemBuilder::with_id("space_overview", "概览")
                .accelerator("CmdOrCtrl+1")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("space_stream", "生命流")
                .accelerator("CmdOrCtrl+2")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("space_ledger", "账单")
                .accelerator("CmdOrCtrl+3")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("space_wishes", "心愿")
                .accelerator("CmdOrCtrl+4")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("open_search", "搜索")
                .accelerator("CmdOrCtrl+K")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("toggle_sidebar", "切换侧栏")
                .accelerator("CmdOrCtrl+\\")
                .build(app)?,
        )
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "窗口")
        .item(&PredefinedMenuItem::minimize(app, Some("最小化"))?)
        .item(&PredefinedMenuItem::maximize(app, Some("缩放"))?)
        .separator()
        .item(&MenuItemBuilder::with_id("show_main", "显示散页").build(app)?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&file_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&window_submenu)
        .build()
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let tray_menu = MenuBuilder::new(app)
        .item(&MenuItemBuilder::with_id("tray_show", "显示散页").build(app)?)
        .item(&MenuItemBuilder::with_id("tray_new_entry", "新建散页").build(app)?)
        .item(&MenuItemBuilder::with_id("tray_new_ledger", "记一笔").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("tray_quit", "退出散页").build(app)?)
        .build()?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&tray_menu)
        .tooltip("散页 · Loose-Leaf")
        .show_menu_on_left_click(false)
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            "tray_show" => summon_main_window(app_handle),
            "tray_new_entry" => emit_menu_action(app_handle, "new-entry"),
            "tray_new_ledger" => {
                summon_main_window(app_handle);
                let _ = app_handle.emit("open-quick-ledger", ());
            }
            "tray_quit" => {
                let state = app_handle.state::<DesktopShellState>();
                state.quitting.store(true, Ordering::SeqCst);
                persist_geometry(app_handle);
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                summon_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon).icon_as_template(cfg!(target_os = "macos"));
    }

    builder.build(app)?;
    Ok(())
}

pub fn setup_desktop_shell(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle();
    if let Ok(dir) = shell_data_dir(handle) {
        let prefs: DesktopPrefs = read_json_file(&dir.join("desktop_prefs.json"));
        let geom: WindowGeometry = read_json_file(&dir.join("window_state.json"));
        let state = handle.state::<DesktopShellState>();
        *state.prefs.lock().unwrap_or_else(|e| e.into_inner()) = prefs.clone();
        *state.geometry.lock().unwrap_or_else(|e| e.into_inner()) = geom.clone();
        apply_saved_geometry(handle, &geom);
        if prefs.global_shortcut_enabled {
            let _ = handle.global_shortcut().register(quick_capture_shortcut());
        }
    }

    let menu = build_app_menu(handle)?;
    let _ = app.set_menu(menu);

    app.on_menu_event(|app_handle, event| match event.id().as_ref() {
        "open_settings" => emit_menu_action(app_handle, "open-settings"),
        "new_entry" => emit_menu_action(app_handle, "primary-create"),
        "quick_capture" => {
            summon_main_window(app_handle);
            let _ = app_handle.emit("open-quick-capture", ());
        }
        "new_ledger" => {
            summon_main_window(app_handle);
            let _ = app_handle.emit("open-quick-ledger", ());
        }
        "sync_now" => emit_menu_action(app_handle, "sync-now"),
        "close_window" => {
            // 关闭窗口不再预先拉起已隐藏窗口，只在当前可见或弹窗开启时通知前端执行关闭
            let _ = app_handle.emit("menu-action", "close-window");
        }
        "space_overview" => emit_menu_action(app_handle, "space-overview"),
        "space_stream" => emit_menu_action(app_handle, "space-stream"),
        "space_ledger" => emit_menu_action(app_handle, "space-ledger"),
        "space_wishes" => emit_menu_action(app_handle, "space-wishes"),
        "space_settings" => emit_menu_action(app_handle, "space-settings"),
        "open_search" => emit_menu_action(app_handle, "open-search"),
        "toggle_sidebar" => emit_menu_action(app_handle, "toggle-sidebar"),
        "show_main" => summon_main_window(app_handle),
        _ => {}
    });

    if let Err(err) = setup_tray(handle) {
        eprintln!("[looseleaf] failed to setup tray icon: {err}");
    }

    Ok(())
}

pub fn handle_window_event(window: &tauri::Window, event: &WindowEvent) {
    if window.label() != "main" {
        return;
    }
    let app = window.app_handle();
    let state = app.state::<DesktopShellState>();

    match event {
        WindowEvent::Moved(pos) => {
            let mut guard = state.geometry.lock().unwrap_or_else(|e| e.into_inner());
            guard.x = Some(pos.x);
            guard.y = Some(pos.y);
            state.geometry_dirty.store(true, Ordering::SeqCst);
        }
        WindowEvent::Resized(size) => {
            if size.width >= 760 && size.height >= 520 {
                let is_max = window.is_maximized().unwrap_or(false);
                let mut guard = state.geometry.lock().unwrap_or_else(|e| e.into_inner());
                guard.maximized = is_max;
                if !is_max {
                    guard.width = Some(size.width);
                    guard.height = Some(size.height);
                }
                state.geometry_dirty.store(true, Ordering::SeqCst);
            }
        }
        WindowEvent::Focused(false) => {
            persist_geometry(app);
        }
        WindowEvent::CloseRequested { api, .. } => {
            persist_geometry(app);
            let quitting = state.quitting.load(Ordering::SeqCst);
            let close_to_tray = state
                .prefs
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .close_to_tray;
            if !quitting && close_to_tray {
                api.prevent_close();
                let _ = window.hide();
            }
        }
        _ => {}
    }
}

pub fn handle_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        RunEvent::Reopen {
            has_visible_windows,
            ..
        } => {
            if !has_visible_windows {
                summon_main_window(app);
            }
        }
        RunEvent::ExitRequested { .. } => {
            let state = app.state::<DesktopShellState>();
            state.quitting.store(true, Ordering::SeqCst);
            persist_geometry(app);
        }
        RunEvent::Exit => {
            persist_geometry(app);
        }
        _ => {}
    }
}

pub fn global_shortcut_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let target = quick_capture_shortcut();
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(move |app, shortcut, event| {
            if event.state() == ShortcutState::Pressed && *shortcut == target {
                summon_main_window(app);
                let _ = app.emit("open-quick-capture", ());
            }
        })
        .build()
}

#[tauri::command]
pub fn get_desktop_prefs(app: AppHandle) -> DesktopPrefs {
    let state = app.state::<DesktopShellState>();
    let prefs = state.prefs.lock().unwrap_or_else(|e| e.into_inner()).clone();
    prefs
}

#[tauri::command]
pub fn set_close_to_tray(app: AppHandle, enabled: bool) -> Result<DesktopPrefs, String> {
    let state = app.state::<DesktopShellState>();
    let updated = {
        let mut guard = state.prefs.lock().unwrap_or_else(|e| e.into_inner());
        guard.close_to_tray = enabled;
        guard.clone()
    };
    let dir = shell_data_dir(&app)?;
    write_json_file(&dir.join("desktop_prefs.json"), &updated)?;
    Ok(updated)
}

#[tauri::command]
pub fn set_global_shortcut_enabled(app: AppHandle, enabled: bool) -> Result<DesktopPrefs, String> {
    let shortcut = quick_capture_shortcut();
    if enabled {
        let _ = app.global_shortcut().register(shortcut);
    } else {
        let _ = app.global_shortcut().unregister(shortcut);
    }
    let state = app.state::<DesktopShellState>();
    let updated = {
        let mut guard = state.prefs.lock().unwrap_or_else(|e| e.into_inner());
        guard.global_shortcut_enabled = enabled;
        guard.clone()
    };
    let dir = shell_data_dir(&app)?;
    write_json_file(&dir.join("desktop_prefs.json"), &updated)?;
    Ok(updated)
}
