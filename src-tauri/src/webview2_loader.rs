//! Windows GNU builds cannot directly import WebView2Loader.dll from the
//! application directory: existing portable updaters replace room-runtime,
//! not new root-level files. Resolve the matching SDK loader from that
//! existing, versioned resource directory instead. MSVC links the loader
//! statically and does not use this shim.
#![allow(non_snake_case, non_upper_case_globals)]
use std::{ffi::c_void, os::windows::ffi::OsStrExt, sync::OnceLock};
use windows::{
    core::{HRESULT, PCSTR, PCWSTR, PWSTR},
    Win32::{Foundation::HMODULE, System::LibraryLoader::{
        GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR,
        LOAD_LIBRARY_SEARCH_SYSTEM32,
    }},
};

fn loader() -> Result<HMODULE, HRESULT> {
    static MODULE: OnceLock<Result<usize, HRESULT>> = OnceLock::new();
    let result = MODULE.get_or_init(|| {
        let path = std::env::current_exe()
            .ok().and_then(|exe| exe.parent().map(|dir|
                dir.join("room-runtime").join("WebView2Loader.dll")))
            .ok_or(HRESULT(0x8007007e_u32 as i32))?;
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            LoadLibraryExW(PCWSTR(path.as_ptr()), None,
                LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32)
        }.map(|module| module.0 as usize).map_err(|error| error.code())
    });
    result.map(|module| HMODULE(module as *mut c_void))
}

macro_rules! forward {
    ($name:ident, $imp:ident, ($($arg:ident: $type:ty),*)) => {
        #[no_mangle]
        pub unsafe extern "system" fn $name($($arg: $type),*) -> HRESULT {
            let module = match loader() { Ok(m) => m, Err(e) => return e };
            let address = match GetProcAddress(module,
                PCSTR(concat!(stringify!($name), "\0").as_ptr())) {
                Some(address) => address,
                None => return HRESULT(0x8007007f_u32 as i32),
            };
            let function: unsafe extern "system" fn($($type),*) -> HRESULT =
                std::mem::transmute(address);
            function($($arg),*)
        }
        // Cover both ordinary external calls and GNU import-pointer references.
        #[no_mangle]
        #[used]
        pub static $imp: unsafe extern "system" fn($($type),*) -> HRESULT = $name;
    };
}

forward!(CompareBrowserVersions, __imp_CompareBrowserVersions,
    (left: PCWSTR, right: PCWSTR, result: *mut i32));
forward!(CreateCoreWebView2Environment, __imp_CreateCoreWebView2Environment,
    (handler: *mut c_void));
forward!(CreateCoreWebView2EnvironmentWithOptions, __imp_CreateCoreWebView2EnvironmentWithOptions,
    (browser: PCWSTR, data: PCWSTR, options: *mut c_void, handler: *mut c_void));
forward!(GetAvailableCoreWebView2BrowserVersionString, __imp_GetAvailableCoreWebView2BrowserVersionString,
    (browser: PCWSTR, version: *mut PWSTR));
forward!(GetAvailableCoreWebView2BrowserVersionStringWithOptions, __imp_GetAvailableCoreWebView2BrowserVersionStringWithOptions,
    (browser: PCWSTR, options: *mut c_void, version: *mut PWSTR));

/// Packaging-only diagnostic: validates the same loader/version entry point
/// without opening or migrating any user profile.
pub fn verify() -> bool {
    let mut version = PWSTR::null();
    let result = unsafe {
        GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut version)
    };
    if !version.is_null() {
        unsafe { windows::Win32::System::Com::CoTaskMemFree(Some(version.0.cast())) }
    }
    result.is_ok()
}
