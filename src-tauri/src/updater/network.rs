use std::{
    ffi::c_void,
    io::{self, Read},
    mem::size_of_val,
    ptr,
};
use tauri::Url;
use windows::{
    core::{w, PCWSTR},
    Win32::Networking::WinHttp::{
        WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders,
        WinHttpReadData, WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption,
        WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_DISABLE_REDIRECTS,
        WINHTTP_FLAG_SECURE, WINHTTP_OPTION_DISABLE_FEATURE, WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_QUERY_LOCATION, WINHTTP_QUERY_STATUS_CODE,
    },
};

struct InternetHandle(*mut c_void);

impl InternetHandle {
    fn new(raw: *mut c_void) -> io::Result<Self> {
        if raw.is_null() {
            Err(io::Error::last_os_error())
        } else {
            Ok(Self(raw))
        }
    }
}

impl Drop for InternetHandle {
    fn drop(&mut self) {
        let _ = unsafe { WinHttpCloseHandle(self.0) };
    }
}

pub(super) struct Response {
    request: InternetHandle,
    _connection: InternetHandle,
    _session: InternetHandle,
}

impl Response {
    pub fn get(url: &str, asset: bool) -> io::Result<Self> {
        let mut url = Url::parse(url).map_err(io::Error::other)?;
        for _ in 0..=5 {
            let allowed = if asset {
                matches!(
                    url.host_str(),
                    Some(
                        "github.com"
                            | "release-assets.githubusercontent.com"
                            | "objects.githubusercontent.com"
                    )
                )
            } else {
                url.host_str() == Some("api.github.com")
            };
            if !allowed
                || url.scheme() != "https"
                || url.port_or_known_default() != Some(443)
                || !url.username().is_empty()
                || url.password().is_some()
            {
                return Err(io::Error::other("unexpected update server"));
            }
            let response = Self::request(&url, asset)?;
            match response.status()? {
                200 => return Ok(response),
                301 | 302 | 303 | 307 | 308 if asset => {
                    let location = response.location()?;
                    url = url.join(&location).map_err(io::Error::other)?;
                }
                status => return Err(io::Error::other(format!("GitHub HTTP {status}"))),
            }
        }
        Err(io::Error::other("too many update redirects"))
    }

    fn request(url: &Url, asset: bool) -> io::Result<Self> {
        let host: Vec<u16> = url
            .host_str()
            .expect("checked server")
            .encode_utf16()
            .chain([0])
            .collect();
        let target = match url.query() {
            Some(query) => format!("{}?{query}", url.path()),
            None => url.path().to_owned(),
        };
        let target: Vec<u16> = target.encode_utf16().chain([0]).collect();
        let headers: Vec<u16> = if asset {
            "Accept: application/octet-stream\r\n"
        } else {
            "Accept: application/vnd.github+json\r\nCache-Control: no-cache\r\n"
        }
        .encode_utf16()
        .collect();

        // WinHTTP uses Windows proxy and certificate settings. Redirects are checked in get().
        unsafe {
            let session = InternetHandle::new(WinHttpOpen(
                w!("Krutoy-Player-Updater"),
                WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                PCWSTR::null(),
                PCWSTR::null(),
                0,
            ))?;
            WinHttpSetTimeouts(session.0, 5000, 8000, 10000, 15000).map_err(io::Error::other)?;
            let connection =
                InternetHandle::new(WinHttpConnect(session.0, PCWSTR(host.as_ptr()), 443, 0))?;
            let request = InternetHandle::new(WinHttpOpenRequest(
                connection.0,
                w!("GET"),
                PCWSTR(target.as_ptr()),
                PCWSTR::null(),
                PCWSTR::null(),
                ptr::null(),
                WINHTTP_FLAG_SECURE,
            ))?;
            WinHttpSetOption(
                Some(request.0),
                WINHTTP_OPTION_DISABLE_FEATURE,
                Some(&WINHTTP_DISABLE_REDIRECTS.to_ne_bytes()),
            )
            .map_err(io::Error::other)?;
            WinHttpSendRequest(request.0, Some(&headers), None, 0, 0, 0)
                .map_err(io::Error::other)?;
            WinHttpReceiveResponse(request.0, ptr::null_mut()).map_err(io::Error::other)?;
            Ok(Self {
                request,
                _connection: connection,
                _session: session,
            })
        }
    }

    fn status(&self) -> io::Result<u32> {
        let mut status = 0u32;
        let mut length = size_of_val(&status) as u32;
        unsafe {
            WinHttpQueryHeaders(
                self.request.0,
                WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                PCWSTR::null(),
                Some((&mut status as *mut u32).cast()),
                &mut length,
                ptr::null_mut(),
            )
        }
        .map_err(io::Error::other)?;
        Ok(status)
    }

    fn location(&self) -> io::Result<String> {
        let mut buffer = vec![0u16; 8192];
        let mut length = size_of_val(buffer.as_slice()) as u32;
        unsafe {
            WinHttpQueryHeaders(
                self.request.0,
                WINHTTP_QUERY_LOCATION,
                PCWSTR::null(),
                Some(buffer.as_mut_ptr().cast()),
                &mut length,
                ptr::null_mut(),
            )
        }
        .map_err(io::Error::other)?;
        String::from_utf16(&buffer[..length as usize / 2]).map_err(io::Error::other)
    }
}

impl Read for Response {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        if buffer.is_empty() {
            return Ok(0);
        }
        let mut count = 0;
        unsafe {
            WinHttpReadData(
                self.request.0,
                buffer.as_mut_ptr().cast(),
                buffer.len().min(u32::MAX as usize) as u32,
                &mut count,
            )
        }
        .map_err(io::Error::other)?;
        Ok(count as usize)
    }
}
