#[cfg(windows)]
mod win32 {
    // These mirror the Win32 SDK's own spelling; renaming them would make the
    // declarations harder to check against the documentation.
    #![allow(non_snake_case, non_camel_case_types)]
    #![allow(clippy::upper_case_acronyms)]

    use std::ffi::c_void;
    use std::os::raw::c_int;

    pub type HWND = *mut c_void;
    pub type HINSTANCE = *mut c_void;
    pub type HBRUSH = *mut c_void;
    pub type WPARAM = usize;
    pub type LPARAM = isize;
    pub type LRESULT = isize;
    pub type WNDPROC = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT;

    const WS_CHILD: u32 = 0x4000_0000;
    const WS_CLIPCHILDREN: u32 = 0x0200_0000;
    const WS_CLIPSIBLINGS: u32 = 0x0400_0000;

    // Never steal focus, and let every click fall through to the UI underneath.
    const WS_EX_TRANSPARENT: u32 = 0x0000_0020;
    const WS_EX_NOACTIVATE: u32 = 0x0800_0000;

    const SW_HIDE: c_int = 0;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_SHOWWINDOW: u32 = 0x0040;
    const SWP_HIDEWINDOW: u32 = 0x0080;

    const ERROR_CLASS_ALREADY_EXISTS: u32 = 1410;

    const CLASS_NAME: &str = "AnkyloVideoHost";
    const WINDOW_TITLE: &str = "AnkyloVideo";

    #[repr(C)]
    struct WNDCLASSW {
        style: u32,
        lpfnWndProc: WNDPROC,
        cbClsExtra: i32,
        cbWndExtra: i32,
        hInstance: HINSTANCE,
        hIcon: HINSTANCE,
        hCursor: HINSTANCE,
        hbrBackground: HBRUSH,
        lpszMenuName: *const u16,
        lpszClassName: *const u16,
    }

    extern "system" {
        fn GetModuleHandleW(lpmodulename: *const u16) -> HINSTANCE;
        fn GetLastError() -> u32;
        fn RegisterClassW(lpwcx: *const WNDCLASSW) -> u16;
        fn CreateWindowExW(
            dwExStyle: u32,
            lpClassName: *const u16,
            lpWindowName: *const u16,
            dwStyle: u32,
            x: c_int,
            y: c_int,
            nWidth: c_int,
            nHeight: c_int,
            hWndParent: HWND,
            hMenu: *mut c_void,
            hInstance: HINSTANCE,
            lpParam: *mut c_void,
        ) -> HWND;
        fn SetWindowPos(
            hwnd: HWND,
            hWndInsertAfter: HWND,
            x: c_int,
            y: c_int,
            cx: c_int,
            cy: c_int,
            uFlags: u32,
        ) -> bool;
        fn ShowWindow(hwnd: HWND, nCmdShow: c_int) -> bool;
        fn DestroyWindow(hwnd: HWND) -> bool;
        fn DefWindowProcW(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT;
    }

    const WM_NCHITTEST: u32 = 0x0084;
    const WM_MOUSEACTIVATE: u32 = 0x0021;
    const HTTRANSPARENT: isize = -1;
    const MA_NOACTIVATE: isize = 3;

    unsafe extern "system" fn wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_NCHITTEST => return HTTRANSPARENT,
            WM_MOUSEACTIVATE => return MA_NOACTIVATE,
            _ => {}
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub struct VideoWindow {
        hwnd: isize,
    }

    unsafe impl Send for VideoWindow {}
    unsafe impl Sync for VideoWindow {}

    impl VideoWindow {
        pub fn create(parent: isize) -> Self {
            unsafe {
                let hinstance = GetModuleHandleW(std::ptr::null());
                if hinstance.is_null() {
                    return Self { hwnd: 0 };
                }

                let class_name = wide(CLASS_NAME);
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: wnd_proc,
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinstance,
                    hIcon: std::ptr::null_mut(),
                    hCursor: std::ptr::null_mut(),
                    hbrBackground: std::ptr::null_mut(),
                    lpszMenuName: std::ptr::null(),
                    lpszClassName: class_name.as_ptr(),
                };

                if RegisterClassW(&wc) == 0 && GetLastError() != ERROR_CLASS_ALREADY_EXISTS {
                    return Self { hwnd: 0 };
                }

                let title = wide(WINDOW_TITLE);
                let hwnd = CreateWindowExW(
                    WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
                    class_name.as_ptr(),
                    title.as_ptr(),
                    WS_CHILD | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
                    0,
                    0,
                    16,
                    16,
                    parent as HWND,
                    std::ptr::null_mut(),
                    hinstance,
                    std::ptr::null_mut(),
                );

                if hwnd.is_null() {
                    return Self { hwnd: 0 };
                }

                ShowWindow(hwnd, SW_HIDE);

                Self { hwnd: hwnd as isize }
            }
        }

        pub fn hwnd(&self) -> isize {
            self.hwnd
        }

        pub fn move_to(&self, x: i32, y: i32, w: i32, h: i32) {
            if self.hwnd == 0 {
                return;
            }
            if w < 1 || h < 1 {
                self.hide();
                return;
            }
            unsafe {
                // HWND_TOP (null) without SWP_NOZORDER is required so the native
                // mpv surface stays above WebView2's child window instead of
                // being hidden behind its opaque background.
                SetWindowPos(
                    self.hwnd as HWND,
                    std::ptr::null_mut(),
                    x,
                    y,
                    w,
                    h,
                    SWP_NOACTIVATE | SWP_SHOWWINDOW,
                );
            }
        }

        pub fn hide(&self) {
            if self.hwnd == 0 {
                return;
            }
            unsafe {
                let hwnd = self.hwnd as HWND;
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOZORDER | SWP_HIDEWINDOW,
                );
                ShowWindow(hwnd, SW_HIDE);
            }
        }
    }

    impl Drop for VideoWindow {
        fn drop(&mut self) {
            if self.hwnd == 0 {
                return;
            }
            unsafe {
                DestroyWindow(self.hwnd as HWND);
            }
        }
    }
}

#[cfg(windows)]
pub use win32::VideoWindow;

// On Android/Linux/macOS, video rendering is attached to a platform surface
// (e.g., Android SurfaceView via JNI) rather than a Win32 child HWND.
#[cfg(not(windows))]
pub struct VideoWindow;

#[cfg(not(windows))]
impl VideoWindow {
    pub fn create(_parent: isize) -> Self {
        Self
    }

    pub fn hwnd(&self) -> isize {
        0
    }

    pub fn move_to(&self, _x: i32, _y: i32, _w: i32, _h: i32) {}

    pub fn hide(&self) {}
}
