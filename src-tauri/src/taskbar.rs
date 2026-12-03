use std::cell::{Cell, RefCell};
use tauri::{Manager, WebviewWindow};
use windows::{
    core::w,
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER},
        UI::{
            Shell::{
                DefSubclassProc, ITaskbarList3, RemoveWindowSubclass, SetWindowSubclass,
                TaskbarList, THBF_ENABLED, THBN_CLICKED, THB_FLAGS, THB_ICON, THB_TOOLTIP,
                THUMBBUTTON,
            },
            WindowsAndMessaging::{
                CreateIcon, DestroyIcon, RegisterWindowMessageW, WM_COMMAND, WM_NCDESTROY,
            },
        },
    },
};

struct Toolbar {
    window: WebviewWindow,
    ready_message: u32,
    playing: bool,
    installed: bool,
    hover_hook: Option<windows::Win32::UI::WindowsAndMessaging::HHOOK>,
    mouse_hook: Option<windows::Win32::UI::WindowsAndMessaging::HHOOK>,
}

#[derive(serde::Deserialize)]
pub struct PopupShortcut {
    vk: u32,
    mask: u8,
    action: String,
}

#[tauri::command]
pub fn set_popup_shortcuts(window: WebviewWindow, bindings: Vec<PopupShortcut>) {
    if window.label() == "main" {
        let _ = window.run_on_main_thread(move || {
            POPUP_KEYS.with(|keys| { keys.replace(bindings); });
        });
    }
}

fn dispatch_hover(vk: u32, allow_main: bool) -> bool {
    use windows::Win32::UI::{Input::KeyboardAndMouse::GetAsyncKeyState, WindowsAndMessaging::*};
    let held = |key| unsafe { GetAsyncKeyState(key) } < 0;
    let mask = u8::from(held(0x11)) | (u8::from(held(0x12)) << 1)
        | (u8::from(held(0x10)) << 2) | (u8::from(held(0x5b) || held(0x5c)) << 3);
    let target = TOOLBAR.with(|state| {
        let state = state.try_borrow().ok()?;
        let main = &state.as_ref()?.window;
        let mut cursor = windows::Win32::Foundation::POINT::default();
        unsafe { GetCursorPos(&mut cursor).ok()?; }
        let hovered = unsafe { GetAncestor(WindowFromPoint(cursor), GA_ROOT) };
        let popup = main.get_webview_window("now-playing");
        let hwnd = main.hwnd().ok()?;
        let popup_hovered = popup.and_then(|window| window.hwnd().ok()) == Some(hovered);
        if (popup_hovered || unsafe { GetForegroundWindow() } != hwnd)
            && POPUP_KEYS.with(|keys| keys.borrow().iter().any(|key| {
                key.vk == vk && key.mask == mask && key.action == "status-popup"
            }))
        {
            return Some((main.clone(), "window.showStatusPopup?.()"));
        }
        if popup_hovered {
            let command = POPUP_KEYS.with(|keys| keys.borrow().iter().find_map(|key| {
                if key.vk != vk || key.mask != mask { return None; }
                match key.action.as_str() {
                    "play" => Some("window.dispatchEvent(new Event('popup-toggle'))"),
                    "previous" => Some("document.getElementById('previous')?.click()"),
                    "next" => Some("document.getElementById('next')?.click()"),
                    _ => None,
                }
            }))?;
            return Some((main.clone(), command));
        }
        (allow_main && vk == 0x20 && mask == 0 && hovered == hwnd && unsafe { GetForegroundWindow() } != hwnd)
            .then(|| (main.clone(), "window.dispatchEvent(new Event('hover-space'))"))
    });
    if let Some((main, command)) = target {
        let target = main.clone();
        main.run_on_main_thread(move || { let _ = target.eval(command); }).is_ok()
    } else { false }
}

fn capture_hover(vk: u32, down: bool, allow_main: bool) -> bool {
    CONSUMED.with(|consumed| {
        let mut keys = consumed.get();
        let Some(key) = keys.get_mut(vk as usize) else { return false };
        if !down {
            let previous = *key;
            *key = false;
            consumed.set(keys);
            return previous;
        }
        if *key { return true; }
        if !dispatch_hover(vk, allow_main) { return false; }
        *key = true;
        consumed.set(keys);
        true
    })
}

unsafe extern "system" fn hover_space(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::*;
    if code >= 0 {
        let vk = unsafe { (*(lp.0 as *const KBDLLHOOKSTRUCT)).vkCode };
        let result = match wp.0 as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => capture_hover(vk, true, true),
            WM_KEYUP | WM_SYSKEYUP => capture_hover(vk, false, true),
            _ => false,
        };
        if result { return LRESULT(1); }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

unsafe extern "system" fn hover_mouse(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::*;
    if code >= 0 {
        let message = wp.0 as u32;
        let vk = match message {
            WM_MBUTTONDOWN | WM_MBUTTONUP => 258,
            WM_XBUTTONDOWN | WM_XBUTTONUP => 258 + (unsafe { (*(lp.0 as *const MSLLHOOKSTRUCT)).mouseData } >> 16),
            _ => 0,
        };
        if vk != 0 && capture_hover(vk, matches!(message, WM_MBUTTONDOWN | WM_XBUTTONDOWN), false) {
            return LRESULT(1);
        }
    }
    unsafe { CallNextHookEx(None, code, wp, lp) }
}

thread_local! {
    static TOOLBAR: RefCell<Option<Toolbar>> = const { RefCell::new(None) };
    static POPUP_KEYS: RefCell<Vec<PopupShortcut>> = const { RefCell::new(Vec::new()) };
    static CONSUMED: Cell<[bool; 261]> = const { Cell::new([false; 261]) };
}

fn buttons(toolbar: &mut Toolbar, hwnd: HWND) -> windows::core::Result<()> {
    let taskbar: ITaskbarList3 =
        unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER)? };
    unsafe { taskbar.HrInit()? };
    let labels = [
        "Предыдущий трек",
        if toolbar.playing {
            "Пауза"
        } else {
            "Воспроизвести"
        },
        "Следующий трек",
    ];
    let mut buttons = [THUMBBUTTON::default(); 3];
    for (index, button) in buttons.iter_mut().enumerate() {
        let mut and_mask = [255u8; 32];
        let mut xor_mask = [0u8; 32];
        for y in 0usize..16 {
            for x in 0usize..16 {
                let triangle = |x: usize| (4..=11).contains(&x) && y.abs_diff(7) <= (11 - x);
                let on = match index {
                    0 => ((2..=3).contains(&x) && (3..=12).contains(&y)) || triangle(15 - x),
                    1 if toolbar.playing => {
                        ((4..=6).contains(&x) || (9..=11).contains(&x)) && (3..=12).contains(&y)
                    }
                    1 => triangle(x),
                    _ => ((12..=13).contains(&x) && (3..=12).contains(&y)) || triangle(x),
                };
                if on {
                    let offset = y * 2 + x / 8;
                    let bit = 0x80 >> (x % 8);
                    and_mask[offset] &= !bit;
                    xor_mask[offset] |= bit;
                }
            }
        }
        button.dwMask = THB_ICON | THB_TOOLTIP | THB_FLAGS;
        button.dwFlags = THBF_ENABLED;
        button.iId = 9101 + index as u32;
        if let Ok(icon) =
            unsafe { CreateIcon(None, 16, 16, 1, 1, and_mask.as_ptr(), xor_mask.as_ptr()) }
        {
            button.hIcon = icon;
        }
        for (dest, source) in button.szTip.iter_mut().zip(labels[index].encode_utf16()) {
            *dest = source;
        }
    }
    let result = unsafe {
        if toolbar.installed {
            taskbar.ThumbBarUpdateButtons(hwnd, &buttons)
        } else {
            taskbar.ThumbBarAddButtons(hwnd, &buttons)
        }
    };
    for button in buttons {
        if !button.hIcon.is_invalid() {
            unsafe {
                let _ = DestroyIcon(button.hIcon);
            }
        }
    }
    if result.is_ok() {
        toolbar.installed = true;
    }
    result
}

unsafe extern "system" fn subclass(
    hwnd: HWND,
    msg: u32,
    wp: WPARAM,
    lp: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    if msg == WM_NCDESTROY {
        unsafe {
            let _ = RemoveWindowSubclass(hwnd, Some(subclass), id);
        }
        TOOLBAR.with(|state| {
            if let Some(toolbar) = state.borrow_mut().take() {
                for hook in [toolbar.hover_hook, toolbar.mouse_hook].into_iter().flatten() {
                    unsafe { let _ = windows::Win32::UI::WindowsAndMessaging::UnhookWindowsHookEx(hook); }
                }
            }
        });
    } else if msg == WM_COMMAND && ((wp.0 >> 16) & 0xffff) == THBN_CLICKED as usize {
        let command = match wp.0 & 0xffff {
            9101 => Some("document.getElementById('previous')?.click()"),
            9102 => Some("window.dispatchEvent(new Event('taskbar-toggle'))"),
            9103 => Some("document.getElementById('next')?.click()"),
            _ => None,
        };
        if let Some(command) = command {
            TOOLBAR.with(|state| {
                if let Some(toolbar) = &*state.borrow() {
                    let _ = toolbar.window.eval(command);
                }
            });
            return LRESULT(0);
        }
    } else {
        TOOLBAR.with(|state| {
            if let Ok(mut slot) = state.try_borrow_mut() {
                if let Some(toolbar) = slot.as_mut().filter(|toolbar| msg == toolbar.ready_message)
                {
                    toolbar.installed = false;
                    let _ = buttons(toolbar, hwnd);
                }
            }
        });
    }
    unsafe { DefSubclassProc(hwnd, msg, wp, lp) }
}

#[tauri::command]
pub fn update_taskbar(window: WebviewWindow, playing: bool) {
    if window.label() != "main" {
        return;
    }
    let main = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(hwnd) = main.hwnd() else { return };
        TOOLBAR.with(|state| {
            let mut slot = state.borrow_mut();
            if slot.is_none() {
                let ready_message = unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) };
                if !unsafe { SetWindowSubclass(hwnd, Some(subclass), 1, 0) }.as_bool() {
                    return;
                }
                *slot = Some(Toolbar {
                    window: main,
                    ready_message,
                    playing,
                    installed: false,
                    hover_hook: unsafe {
                        use windows::Win32::{
                            System::LibraryLoader::GetModuleHandleW,
                            UI::WindowsAndMessaging::{SetWindowsHookExW, WH_KEYBOARD_LL},
                        };
                        GetModuleHandleW(None).ok().and_then(|module| {
                            SetWindowsHookExW(
                                WH_KEYBOARD_LL,
                                Some(hover_space),
                                Some(module.into()),
                                0,
                            )
                            .ok()
                        })
                    },
                    mouse_hook: unsafe {
                        use windows::Win32::{System::LibraryLoader::GetModuleHandleW,
                            UI::WindowsAndMessaging::{SetWindowsHookExW, WH_MOUSE_LL}};
                        GetModuleHandleW(None).ok().and_then(|module|
                            SetWindowsHookExW(WH_MOUSE_LL, Some(hover_mouse), Some(module.into()), 0).ok())
                    },
                });
            }
            if let Some(toolbar) = slot.as_mut() {
                toolbar.playing = playing;
                let _ = buttons(toolbar, hwnd);
            }
        });
    });
}
