//! One short-lived, muted WebView2 controller in the player's existing environment.
//! No Tauri page, plugin, IPC script, file mapping or HTTP server in this controller.
pub(crate) mod package;
pub mod trace;
use package::Package;
use serde::{Deserialize, Serialize};
use std::{
    cell::{Cell, RefCell},
    rc::Rc,
    sync::atomic::{AtomicU64, Ordering},
};
use tauri::{Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler,
    AddScriptToExecuteOnDocumentCreatedCompletedHandler,
    CallDevToolsProtocolMethodCompletedHandler, CreateCoreWebView2ControllerCompletedHandler,
    DownloadStartingEventHandler, ExecuteScriptCompletedHandler,
    LaunchingExternalUriSchemeEventHandler, Microsoft::Web::WebView2::Win32::*,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler,
    TrySuspendCompletedHandler, WebResourceRequestedEventHandler,
};
use windows::{
    core::{w, Interface, Result as WinResult, HSTRING, PWSTR},
    Win32::{
        Foundation::{HWND, RECT},
        UI::{Shell::SHCreateMemStream, WindowsAndMessaging::{CreateWindowExW, DestroyWindow, SetWindowPos, IsWindowVisible, IsIconic, HWND_TOP, WINDOW_EX_STYLE, WS_CHILD, WS_CLIPSIBLINGS, WS_CLIPCHILDREN, SWP_NOACTIVATE, SWP_SHOWWINDOW, SWP_HIDEWINDOW}},
        System::LibraryLoader::GetModuleHandleW,
    },
};

const UNAVAILABLE: &str = "Сцена недоступна. Проверь WebView2 или открой другую сцену.";
static GENERATION: AtomicU64 = AtomicU64::new(0);
thread_local! { static ACTIVE: RefCell<Option<Rc<Viewport>>> = const { RefCell::new(None) }; }

// A real native container is a sibling *above* WRY_WEBVIEW, not a second Chrome
// widget behind the main WebView. We never guess or reorder Chromium's HWNDs.
struct SceneHost(HWND);
impl SceneHost {
    unsafe fn new(parent: HWND, bounds: Bounds) -> WinResult<Self> {
        let r=bounds.rect();let h=GetModuleHandleW(None)?;
        let child=CreateWindowExW(WINDOW_EX_STYLE(0),w!("STATIC"),w!(""),WS_CHILD|WS_CLIPSIBLINGS|WS_CLIPCHILDREN,
            r.left,r.top,r.right-r.left,r.bottom-r.top,Some(parent),None,Some(h.into()),None)?;
        Ok(Self(child))
    }
    fn place(&self, bounds: Bounds, visible: bool) -> WinResult<()> {
        let r=bounds.rect();let _trace=trace::frequent("host.SetWindowPos");
        unsafe{SetWindowPos(self.0,Some(HWND_TOP),r.left,r.top,r.right-r.left,r.bottom-r.top,SWP_NOACTIVATE|if visible{SWP_SHOWWINDOW}else{SWP_HIDEWINDOW})}
    }
}
impl Drop for SceneHost {fn drop(&mut self){unsafe{let _=DestroyWindow(self.0);}}}
fn active() -> Option<Rc<Viewport>> { ACTIVE.with_borrow(|slot|slot.clone()) }


struct Viewport {
    controller: ICoreWebView2Controller,
    view: ICoreWebView2,
    owner: WebviewWindow,
    generation: u64,
    hidden: Rc<Cell<bool>>,
    busy: Rc<Cell<bool>>,
    imported: bool,
    disc: bool,
    host: Rc<SceneHost>,
    bounds: Cell<Bounds>,
    first_position: Cell<bool>,
    art_revision: Cell<u64>,
}
impl Drop for Viewport {
    fn drop(&mut self) {
        // The controller and every callback live on the owning STA.
        let _trace = trace::span("controller.drop.close");
        let _=self.host.place(self.bounds.get(),false);
        unsafe {
            let _ = self.controller.Close();
        }
    }
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    (window.label() == "main")
        .then_some(())
        .ok_or_else(|| UNAVAILABLE.to_owned())
}
fn save_scene(window: &WebviewWindow, package: &Package) -> Result<(),String> {
    crate::database::with_database(window.app_handle(), |db| {
        let tx = db.transaction()?;
        package.write_scene(&tx)?;
        tx.execute("INSERT OR REPLACE INTO settings VALUES ('scene-filename',?1),('scene-source','imported')", [&package.entry])?;
        crate::database::mark_scene_saved(&tx)?;
        tx.commit()?;
        Ok(())
    })
}

#[tauri::command]
pub async fn import_scene(window: WebviewWindow, single: bool) -> Result<Option<String>, String> {
    main_only(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let picker = window.dialog().file().set_parent(&window);
        let selected = if single {
            picker
                .set_title("Самодостаточная HTML-сцена")
                .add_filter("HTML", &["html", "htm"])
                .blocking_pick_file()
        } else {
            picker
                .set_title("Отдельная папка сцены с index.html и ресурсами")
                .blocking_pick_folder()
        };
        let Some(file) = selected else {
            return Ok(None);
        };
        let root = file.into_path().map_err(|e| e.to_string())?;
        let package = Package::read(&root, single)?;
        save_scene(&window, &package)?;
        Ok(Some(package.entry))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Clone, Copy, Deserialize)]
pub struct Bounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
}
impl Bounds {
    fn rect(self) -> RECT {
        let left = self.x.clamp(0, 16384);
        let top = self.y.clamp(0, 16384);
        RECT {
            left,
            top,
            right: left + self.width.clamp(1, 16384),
            bottom: top + self.height.clamp(1, 16384),
        }
    }
    fn local_rect(self) -> RECT {let r=self.rect();RECT{left:0,top:0,right:r.right-r.left,bottom:r.bottom-r.top}}
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Signal {
    playing: bool,
    position: f64,
    level: f32,
    quality: u8,
    light: f32,
    reset: u32,
    #[serde(default)]
    blur: bool,
}

fn announce(window: &WebviewWindow, id: u64, event: &'static str) {
    if GENERATION.load(Ordering::Relaxed) == id {
        trace::record(&format!("scene_status {id} {event}"));
        let _trace = trace::span("scene_status.emit");
        let _ = window.emit_to("main", "scene-status", event);
    }
}

fn clear() {
    let _trace = trace::span("clear.active");
    let old = ACTIVE.with_borrow_mut(|slot|slot.take());
    drop(old);
}
pub fn destroy() {
    GENERATION.fetch_add(1, Ordering::Relaxed);
    clear();
}

#[tauri::command]
pub async fn close_scene(window: WebviewWindow) -> Result<(), String> {
    main_only(&window)?;
    trace::record("close_scene requested");
    let id = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    window.run_on_main_thread(move || {
        if GENERATION.load(Ordering::Relaxed) == id { clear(); }
    }).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_scene(
    window: WebviewWindow,
    imported: bool,
    disc: Option<bool>,
    bounds: Bounds,
) -> Result<(), String> {
    main_only(&window)?;
    let disc = !imported && disc.unwrap_or(false);
    trace::record(if imported { "open_scene imported" } else if disc {"open_scene disc"} else { "open_scene builtin" });
    let id = GENERATION.fetch_add(1, Ordering::Relaxed) + 1;
    window
        .run_on_main_thread(move || {
            if GENERATION.load(Ordering::Relaxed) == id { clear(); }
        })
        .map_err(|e| e.to_string())?;
    let package = if imported {
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || crate::database::with_database(&app,|db|Ok(Package::read_scene(db)?)))
            .await
            .map_err(|e| e.to_string())??
    } else if disc { Package::disc() } else {
        Package::builtin()
    };
    let base = package.origin();
    let owner = window.clone();
    window
        .with_webview(move |platform| {
            let _trace = trace::span("open_scene.with_webview");
            if GENERATION.load(Ordering::Relaxed) != id {
                return;
            }
            let env = platform.environment();
            let create = || -> WinResult<()> {
                let env2 = env.clone();
                let callback = owner.clone();
                // The untrusted document has a private profile and no access to the host controller.
                unsafe {
                    let parent = owner.hwnd().map_err(|_| windows::core::Error::empty())?;
                    let host = Rc::new(SceneHost::new(parent,bounds)?);
                    let hwnd=host.0;
                    let factory = env.cast::<ICoreWebView2Environment10>()?;
                    let options = factory.CreateCoreWebView2ControllerOptions()?;
                    options.SetProfileName(w!("PlayerVisuals"))?;
                    // Dedicated persisted profile. The content-addressed origin isolates each snapshot.
                    options.SetIsInPrivateModeEnabled(false)?;
                    let handler = CreateCoreWebView2ControllerCompletedHandler::create(Box::new(
                        move |result, ctrl| {
                            let _trace = trace::span("controller.created.callback");
                            let Some(controller) = ctrl else {
                                announce(&callback, id, "recover:controller-create");
                                return Ok(());
                            };
                            if GENERATION.load(Ordering::Relaxed) != id { return controller.Close(); }
                            if result.is_err() {
                                let _ = controller.Close();
                                announce(&callback, id, "recover:controller-create");
                                return Ok(());
                            }
                            match configure(&controller, env2, package, base, &callback, id, bounds, imported, disc, host)
                            {
                                Ok(view) => {let old=ACTIVE.with_borrow_mut(|slot|slot.replace(Rc::new(view)));drop(old);},
                                Err(_) => {
                                    let _ = controller.Close();
                                    announce(&callback, id, "failed:controller-security");
                                }
                            }
                            Ok(())
                        },
                    ));
                    let _trace = trace::span("controller.create_async");
                    factory.CreateCoreWebView2ControllerWithOptions(hwnd, &options, &handler)
                }
            };
            if create().is_err() {
                announce(&owner, id, "recover:controller-create");
            }
        })
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn position_scene(window: WebviewWindow, bounds: Bounds, hidden: bool) -> Result<(), String> {
    main_only(&window)?;
    let id = GENERATION.load(Ordering::Relaxed);
    window
        .run_on_main_thread(move || {
            if let Some(viewport) = active().filter(|v| v.generation == id && GENERATION.load(Ordering::Relaxed) == id) {
                let hidden = hidden || viewport.owner.hwnd().map(|h| unsafe {!IsWindowVisible(h).as_bool() || IsIconic(h).as_bool()}).unwrap_or(true);
                viewport.bounds.set(bounds);
                let result = (|| -> WinResult<()> {
                    viewport.host.place(bounds,!hidden)?;
                    let _trace = trace::frequent("position.SetBounds");
                    unsafe { viewport.controller.SetBounds(bounds.local_rect())?; viewport.controller.NotifyParentWindowPositionChanged()?; }
                    if viewport.first_position.replace(false) && !hidden {unsafe{viewport.controller.SetIsVisible(true)?;}}
                    Ok(())
                })();
                if result.is_err(){announce(&viewport.owner,id,"recover:host-position");return;}
                viewport.suspend(hidden);
            }
        })
        .map_err(|e| e.to_string())
}

pub fn suspend() {
    let _trace = trace::span("suspend.external");
    if let Some(viewport)=active(){viewport.suspend(true); }
}

impl Viewport {
    fn suspend(&self, hidden: bool) {
        if self.hidden.replace(hidden) == hidden {
            if hidden { let _=self.host.place(self.bounds.get(),false); }
            return;
        }
        let _trace = trace::span(if hidden {"suspend.viewport"} else {"resume.viewport"});
        unsafe {
            if let Ok(memory) = self.view.cast::<ICoreWebView2_19>() {
                let mode = if hidden {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _trace = trace::span("suspend.SetMemoryUsageTargetLevel");
                let _ = memory.SetMemoryUsageTargetLevel(mode);
            }
            let Ok(v) = self.view.cast::<ICoreWebView2_3>() else {
                return;
            };
            let owner = self.owner.clone();
            let id = self.generation;
            if hidden {
                let _=self.host.place(self.bounds.get(),false);
                { let _trace=trace::span("suspend.SetIsVisibleFalse"); let _ = self.controller.SetIsVisible(false); }
                let sleeping = self.hidden.clone();
                let ctrl = self.controller.clone();
                let callback = owner.clone();
                let resume = v.clone();
                let complete = TrySuspendCompletedHandler::create(Box::new(move |result, ok| {
                    let _trace=trace::span("suspend.TrySuspend.callback");
                    if GENERATION.load(Ordering::Relaxed) != id {
                        return Ok(());
                    }
                    if !sleeping.get() {
                        let _ = resume.Resume();
                        let _ = ctrl.SetIsVisible(true);
                    } else if result.is_err() || !ok {
                        let _ = ctrl.Close();
                        announce(&callback, id, "discarded");
                    } else {
                        announce(&callback, id, "suspended");
                    }
                    Ok(())
                }));
                let notify = owner.clone();
                let still_hidden = self.hidden.clone();
                let terminate = self.controller.clone();
                let paused =
                    ExecuteScriptCompletedHandler::create(Box::new(move |result, response| {
                        let _trace=trace::span("suspend.script.callback");
                        if GENERATION.load(Ordering::Relaxed) != id || !still_hidden.get() {
                            return Ok(());
                        }
                        if result.is_err() || response != "true" || v.TrySuspend(&complete).is_err()
                        {
                            let _ = terminate.Close();
                            announce(&notify, id, "discarded");
                        }
                        Ok(())
                    }));
                if self
                    .view
                    .ExecuteScript(w!("window.__kpSleep?.(true)"), &paused)
                    .is_err()
                {
                    let _ = self.controller.Close();
                    announce(&owner, id, "discarded");
                }
            } else if v.Resume().is_err()
                || self.host.place(self.bounds.get(),true).is_err()
                || self.controller.SetIsVisible(true).is_err()
                || self
                    .view
                    .ExecuteScript(w!("window.__kpSleep?.(false)"), None)
                    .is_err()
            {
                announce(&owner, id, "discarded");
            }
        }
    }
}

#[tauri::command]
pub async fn scene_signal(window: WebviewWindow, signal: Option<Signal>) -> Result<(), String> {
    main_only(&window)?;
    // Only numeric playback state crosses this boundary. Coalesce if a renderer stalls.
    let json = serde_json::to_string(&signal).map_err(|e| e.to_string())?;
    let id = GENERATION.load(Ordering::Relaxed);
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            {
                let Some(stage) = active().filter(|v| v.generation == id && GENERATION.load(Ordering::Relaxed) == id) else {
                    return;
                };
                if stage.hidden.get() || stage.busy.replace(true) {
                    return;
                }
                let busy = stage.busy.clone();
                let report = owner.clone();
                let imported = stage.imported;
                let callback =
                    ExecuteScriptCompletedHandler::create(Box::new(move |result, value| {
                        busy.set(false);
                        let event = if result.is_err() { Some("recover:signal-execute") } else {
                            match value.as_str() {
                                "\"context-lost\"" => Some("recover:webgl-context"),
                                "\"script-error\"" => Some("failed:script-error"),
                                "\"empty-scene\"" => Some("failed:empty-scene"),
                                "\"script-warning\"" if imported => Some("notice:script-error"),
                                "\"script-warning\"" => Some("failed:script-error"),
                                "null" => Some("recover:bridge-unavailable"),
                                _ => None,
                            }
                        };
                        if let Some(event) = event {
                            announce(&report, id, event);
                        } else if result.is_ok() && GENERATION.load(Ordering::Relaxed) == id {
                            // Fixed physical button/key + modifiers only. Imported pages
                            // can forward side/middle clicks and Escape, never key text.
                            if let Ok(code) = value.parse::<u8>() {
                                let key = code & 15;
                                if key == 1 {
                                    announce(&report, id, "escape");
                                } else if matches!(key, 3..=5) || (!imported && matches!(key, 2 | 6..=13)) {
                                    let _ = report.emit_to("main", "scene-input", code);
                                }
                            }
                        }
                        Ok(())
                    }));
                let script = HSTRING::from(format!("this.__kpScene?.({json}, {})", !imported));
                let _trace = trace::frequent("signal.ExecuteScript");
                if unsafe { stage.view.ExecuteScript(&script, &callback) }.is_err() {
                    stage.busy.set(false);
                    announce(&owner, id, "recover:signal-execute");
                }
            }
        })
        .map_err(|e| e.to_string())
}

// Artwork is not a filesystem capability. Only the trusted main UI may send
// a bounded already-decoded/re-encoded raster, and only the bundled disc sees it.
#[tauri::command]
pub async fn scene_artwork(window: WebviewWindow, artwork: Option<String>, revision: u64) -> Result<(),String> {
    main_only(&window)?;
    if let Some(image)=&artwork {
        let data=image.strip_prefix("data:image/jpeg;base64,").ok_or("Invalid artwork encoding")?;
        if image.len()>1_000_000 || data.is_empty() || !data.bytes().all(|b|b.is_ascii_alphanumeric()||matches!(b,b'+'|b'/'|b'=')) {return Err("Invalid artwork size/encoding".into());}
    }
    let id=GENERATION.load(Ordering::Relaxed);
    let json=serde_json::to_string(&serde_json::json!({"url":artwork})).map_err(|e|e.to_string())?;
    window.run_on_main_thread(move||{
        let Some(stage)=active().filter(|v|v.disc && v.generation==id && GENERATION.load(Ordering::Relaxed)==id) else{return;};
        if revision<stage.art_revision.get(){return;}
        stage.art_revision.set(revision);
        let script=HSTRING::from(format!("window.dispatchEvent(new CustomEvent('krutoy:artwork',{{detail:{json}}}))"));
        let _trace=trace::span("disc.artwork.ExecuteScript");
        if unsafe{stage.view.ExecuteScript(&script,None)}.is_err(){announce(&stage.owner,id,"recover:artwork-ipc");}
    }).map_err(|e|e.to_string())
}

fn headers(mime: &str) -> HSTRING {
    HSTRING::from(format!(
        "Content-Type: {mime}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\nX-DNS-Prefetch-Control: off\r\n\
         Permissions-Policy: camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), hid=(), payment=(), clipboard-read=(), clipboard-write=(), fullscreen=(), autoplay=()\r\n\
         Content-Security-Policy: sandbox allow-scripts allow-same-origin; default-src 'none'; \
         base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline'; \
         style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; \
         connect-src 'self' blob: data:; object-src 'none'; frame-src 'none'; worker-src 'none'; media-src 'none'\r\n"
    ))
}

// All calls below run in the WebView2 callback on the window thread. Install every
// mandatory restriction *before* navigation. Missing API support fails closed.
unsafe fn configure(
    controller: &ICoreWebView2Controller,
    env: ICoreWebView2Environment,
    package: Package,
    base: String,
    owner: &WebviewWindow,
    id: u64,
    bounds: Bounds,
    imported: bool,
    disc: bool,
    host: Rc<SceneHost>,
) -> WinResult<Viewport> {
    let _trace = trace::span("controller.configure");
    {let _trace=trace::span("configure.visibility_bounds");controller.SetIsVisible(false)?;controller.SetBounds(bounds.local_rect())?;}
    controller
        .cast::<ICoreWebView2Controller4>()?
        .SetAllowExternalDrop(false)?;
    controller
        .cast::<ICoreWebView2Controller2>()?
        .SetDefaultBackgroundColor(COREWEBVIEW2_COLOR{A:255,R:12,G:16,B:25})?;
    let view = controller.CoreWebView2()?;
    view.cast::<ICoreWebView2_8>()?.SetIsMuted(true)?;
    let settings = view.Settings()?;
    settings.SetAreHostObjectsAllowed(false)?;
    settings.SetIsWebMessageEnabled(false)?;
    settings.SetAreDefaultContextMenusEnabled(false)?;
    settings.SetAreDefaultScriptDialogsEnabled(false)?;
    settings.SetAreDevToolsEnabled(false)?;
    settings.SetIsStatusBarEnabled(false)?;
    settings.SetIsZoomControlEnabled(false)?;
    settings.SetIsBuiltInErrorPageEnabled(false)?;
    settings
        .cast::<ICoreWebView2Settings3>()?
        .SetAreBrowserAcceleratorKeysEnabled(false)?;
    let privacy = settings.cast::<ICoreWebView2Settings4>()?;
    privacy.SetIsPasswordAutosaveEnabled(false)?;
    privacy.SetIsGeneralAutofillEnabled(false)?;
    settings
        .cast::<ICoreWebView2Settings5>()?
        .SetIsPinchZoomEnabled(false)?;
    settings
        .cast::<ICoreWebView2Settings6>()?
        .SetIsSwipeNavigationEnabled(false)?;
    let mut token = 0;
    view.add_PermissionRequested(
        &PermissionRequestedEventHandler::create(Box::new(|_, a| {
            if let Some(a) = a {
                a.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.add_NewWindowRequested(
        &NewWindowRequestedEventHandler::create(Box::new(|_, a| {
            if let Some(a) = a {
                a.SetHandled(true)?;
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.cast::<ICoreWebView2_4>()?.add_DownloadStarting(
        &DownloadStartingEventHandler::create(Box::new(|_, a| {
            if let Some(a) = a {
                a.SetCancel(true)?;
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.cast::<ICoreWebView2_18>()?
        .add_LaunchingExternalUriScheme(
            &LaunchingExternalUriSchemeEventHandler::create(Box::new(|_, a| {
                if let Some(a) = a {
                    a.SetCancel(true)?;
                }
                Ok(())
            })),
            &mut token,
        )?;
    view.add_FrameNavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(|_, a| {
            if let Some(a) = a {
                a.SetCancel(true)?;
            }
            Ok(())
        })),
        &mut token,
    )?;
    let mut url = tauri::Url::parse(&base).unwrap();
    url.set_path(&package.entry);
    let expected = url.to_string();
    let mut started = false;
    view.add_NavigationStarting(
        &NavigationStartingEventHandler::create(Box::new(move |_, a| {
            if let Some(a) = a {
                let mut s = PWSTR::null();
                a.Uri(&mut s)?;
                let valid = take_pwstr(s) == expected && !started;
                a.SetCancel(!valid)?;
                started |= valid;
            }
            Ok(())
        })),
        &mut token,
    )?;
    view.cast::<ICoreWebView2_22>()?
        .AddWebResourceRequestedFilterWithRequestSourceKinds(
            w!("*"),
            COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL,
            COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
        )?;
    let blocked =
        env.CreateWebResourceResponse(None, 403, w!("Forbidden"), &headers("text/plain"))?;
    view.add_WebResourceRequested(
        &WebResourceRequestedEventHandler::create(Box::new(move |_, a| {
            let Some(a) = a else {
                return Ok(());
            };
            a.SetResponse(&blocked)?;
            let request = a.Request()?;
            let mut s = PWSTR::null();
            request.Method(&mut s)?;
            if take_pwstr(s) != "GET" {
                return Ok(());
            }
            request.Uri(&mut s)?;
            let uri = take_pwstr(s);
            let Some(path) = uri.strip_prefix(&base) else {
                return Ok(());
            };
            let Some((mime, bytes)) = package.resource(path.split(['?', '#']).next().unwrap())
            else {
                return Ok(());
            };
            let stream = SHCreateMemStream(Some(bytes));
            let response =
                env.CreateWebResourceResponse(stream.as_ref(), 200, w!("OK"), &headers(mime))?;
            a.SetResponse(&response)
        })),
        &mut token,
    )?;
    let callback = owner.clone();
    view.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(move |_, args| {
            let _trace=trace::span("controller.process_failed");
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args { args.ProcessFailedKind(&mut kind)?; }
            // GPU/utility/helper processes are restarted by WebView2; a reported
            // process exit alone does not mean the child document has failed. If
            // graphics are really lost the bridge reports context loss separately.
            let event = match kind {
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED => "recover:renderer-exited",
                COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE => "recover:renderer-unresponsive",
                COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED => "recover:browser-exited",
                COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED => "recover:frame-renderer-exited",
                COREWEBVIEW2_PROCESS_FAILED_KIND_GPU_PROCESS_EXITED => "notice:gpu-process-exited",
                _ => "notice:auxiliary-process-exited",
            };
            announce(&callback, id, event);
            Ok(())
        })),
        &mut token,
    )?;
    let callback = owner.clone();
    view.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |sender, a| {
            let _trace=trace::span("controller.navigation_completed");
            let (Some(a), Some(sender)) = (a, sender) else {
                return Ok(());
            };
            let mut success = windows::core::BOOL::default();
            a.IsSuccess(&mut success)?;
            if !success.as_bool() {
                announce(&callback, id, "recover:navigation");
                return Ok(());
            }
            // Navigation can swap the renderer. Reassert interception on the
            // actual scene before enabling user input, independently of DOM guards.
            let ready = callback.clone();
            let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, _| {
                announce(&ready, id, if result.is_ok() { "ready" } else { "failed:chooser-interception" });
                Ok(())
            }));
            if sender.CallDevToolsProtocolMethod(
                w!("Page.setInterceptFileChooserDialog"),
                w!(r#"{"enabled":true,"cancel":true}"#),
                &done,
            ).is_err() {
                announce(&callback, id, "failed:chooser-interception");
            }
            Ok(())
        })),
        &mut token,
    )?;
    let callback = owner.clone();
    controller.add_AcceleratorKeyPressed(
        &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, a| {
            if let Some(a) = a {
                let mut key = 0;
                let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                a.VirtualKey(&mut key)?;
                a.KeyEventKind(&mut kind)?;
                if key == 27 && kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    a.SetHandled(true)?;
                    announce(&callback, id, "escape");
                }
            }
            Ok(())
        })),
        &mut token,
    )?;
    let callback = owner.clone();
    let next = view.clone();
    view.AddScriptToExecuteOnDocumentCreated(
        &HSTRING::from(include_str!("bridge.js")),
        &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |result, _| {
            let _trace=trace::span("controller.script_injected");
            if GENERATION.load(Ordering::Relaxed) != id {
                return Ok(());
            }
            if result.is_err() {
                announce(&callback, id, "failed");
                return Ok(());
            }
            // Browser-level denial also covers detached file inputs during a genuine click.
            let navigate = next.clone();
            let error = callback.clone();
            let done =
                CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |status, _| {
                    let _trace=trace::span("controller.first_intercept_callback");
                    if GENERATION.load(Ordering::Relaxed) != id {
                        return Ok(());
                    }
                    if status.is_err()
                        || navigate.Navigate(&HSTRING::from(url.as_str())).is_err()
                    {
                        announce(&callback, id, "failed");
                    }
                    Ok(())
                }));
            if next
                .CallDevToolsProtocolMethod(
                    w!("Page.setInterceptFileChooserDialog"),
                    w!(r#"{"enabled":true,"cancel":true}"#),
                    &done,
                )
                .is_err()
            {
                announce(&error, id, "failed");
            }
            Ok(())
        })),
    )?;
    Ok(Viewport {
        controller: controller.clone(),
        view,
        owner: owner.clone(),
        generation: id,
        hidden: Rc::new(Cell::new(false)),
        busy: Rc::new(Cell::new(false)),
        imported,
        disc,
        host,
        bounds: Cell::new(bounds),
        first_position: Cell::new(true),
        art_revision: Cell::new(0),
    })
}
