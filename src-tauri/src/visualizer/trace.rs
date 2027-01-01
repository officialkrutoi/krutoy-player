//! Production no-op for optional visualizer diagnostic hooks.
pub struct Span;
pub fn enabled() -> bool { false }
pub fn verbose() -> bool { false }
pub fn record(_label: &str) {}
pub fn span(_label: &'static str) -> Span { Span }
pub fn frequent(_label: &'static str) -> Span { Span }
pub fn init(_window: &tauri::WebviewWindow) {}
#[tauri::command]
pub fn visual_trace(window: tauri::WebviewWindow, event: &str) { let _ = (window, event); }
