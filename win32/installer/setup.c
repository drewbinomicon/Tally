/* SPDX-License-Identifier: GPL-3.0-or-later
 * Tally Win32 Custom Native Installer & Uninstaller (Windows 95 - Windows 11)
 * Copyright (C) 2026 Andrew D. Harris with the help of Gemini
 * Licensed under the GNU General Public License v3.0 or later.
 *
 * Pure C99 Win32 GDI32/User32 standalone setup wizard modeled after Crummium-98:
 *  - Mandatory GPL-3.0-or-later license acceptance before Next/Install enables
 *  - Extracts embedded tally.exe, LICENSE, and README.md from RCDATA resources
 *  - Registers Windows Add/Remove Programs (Apps & Features) with uninstall.exe
 *  - Creates Start Menu & Desktop shortcuts and registers spreadsheet associations
 *  - Built-in /uninstall handler invoked directly from Windows Add/Remove Programs
 */
#include <windows.h>
#include <shlobj.h>
#include <objbase.h>
#include <shellapi.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "setup_res.h"

#define APP_NAME         "Tally"
#define APP_FULL_NAME    "Tally Win32 Spreadsheet"
#define APP_VERSION      "0.2.0"
#define APP_PUBLISHER    "Andrew D. Harris with the help of Gemini"
#define UNINST_SUBKEY    "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TallyWin32"
#define PROGID_NAME      "Tally.Spreadsheet"

#define WIZ_W            520
#define WIZ_H            400

typedef struct {
    HINSTANCE hinst;
    HWND      hwnd;
    HFONT     font_ui;
    HFONT     font_bold;
    HFONT     font_title;
    HFONT     font_mono;

    HWND      lbl_title;
    HWND      lbl_sub;
    HWND      edit_license;
    HWND      chk_accept;

    HWND      lbl_dir;
    HWND      edit_dir;
    HWND      btn_browse;
    HWND      chk_start;
    HWND      chk_desktop;
    HWND      chk_assoc;

    HWND      edit_log;
    HWND      chk_launch;

    HWND      btn_back;
    HWND      btn_next;
    HWND      btn_cancel;

    int       page;        /* 0 = License (mandatory), 1 = Options, 2 = Complete */
    int       accepted;
    int       opt_start;
    int       opt_desktop;
    int       opt_assoc;
    int       opt_launch;
    char      install_dir[MAX_PATH];
} SetupState;

static SetupState g_s;

/* ============================================================================
 * HELPERS: PATHS, RESOURCES, SHORTCUTS, REGISTRY
 * ========================================================================== */

static int get_special_folder(int csidl, char *out, size_t out_sz) {
    LPITEMIDLIST pidl = NULL;
    char buf[MAX_PATH];
    if (!out || out_sz < MAX_PATH) return 0;
    out[0] = '\0';
    if (SUCCEEDED(SHGetSpecialFolderLocation(NULL, csidl, &pidl)) && pidl) {
        BOOL ok = SHGetPathFromIDListA(pidl, buf);
        CoTaskMemFree(pidl);
        if (ok && buf[0]) {
            strncpy(out, buf, out_sz - 1);
            out[out_sz - 1] = '\0';
            return 1;
        }
    }
    return 0;
}

static void get_default_install_dir(char *out, size_t out_sz) {
    char base[MAX_PATH];
    if (GetEnvironmentVariableA("ProgramFiles", base, sizeof(base)) > 0) {
        _snprintf(out, out_sz - 1, "%s\\Tally", base);
        out[out_sz - 1] = '\0';
        return;
    }
    strncpy(out, "C:\\Program Files\\Tally", out_sz - 1);
    out[out_sz - 1] = '\0';
}

static void ensure_dir_recursive(const char *dir) {
    char tmp[MAX_PATH];
    size_t i, len;
    if (!dir || !dir[0]) return;
    strncpy(tmp, dir, sizeof(tmp) - 1);
    tmp[sizeof(tmp) - 1] = '\0';
    len = strlen(tmp);
    while (len > 3 && (tmp[len - 1] == '\\' || tmp[len - 1] == '/')) {
        tmp[--len] = '\0';
    }
    for (i = 3; i < len; ++i) {
        if (tmp[i] == '\\' || tmp[i] == '/') {
            char saved = tmp[i];
            tmp[i] = '\0';
            CreateDirectoryA(tmp, NULL);
            tmp[i] = saved;
        }
    }
    CreateDirectoryA(tmp, NULL);
}

static int extract_rcdata_to_file(int res_id, const char *dest_path, DWORD *out_bytes) {
    HRSRC hr = FindResourceA(g_s.hinst, MAKEINTRESOURCEA(res_id), RT_RCDATA);
    HGLOBAL hg;
    const void *ptr;
    DWORD sz, written = 0;
    HANDLE hf;

    if (!hr) return 0;
    sz = SizeofResource(g_s.hinst, hr);
    hg = LoadResource(g_s.hinst, hr);
    if (!hg) return 0;
    ptr = LockResource(hg);
    if (!ptr) return 0;

    hf = CreateFileA(dest_path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (hf == INVALID_HANDLE_VALUE) return 0;
    WriteFile(hf, ptr, sz, &written, NULL);
    CloseHandle(hf);
    if (out_bytes) *out_bytes = written;
    return (written == sz) ? 1 : 0;
}

static char *load_rcdata_text_crlf(int res_id) {
    HRSRC hr = FindResourceA(g_s.hinst, MAKEINTRESOURCEA(res_id), RT_RCDATA);
    HGLOBAL hg;
    const char *src;
    DWORD sz, i;
    char *dst;
    size_t j = 0;

    if (!hr) return NULL;
    sz = SizeofResource(g_s.hinst, hr);
    hg = LoadResource(g_s.hinst, hr);
    if (!hg) return NULL;
    src = (const char *)LockResource(hg);
    if (!src) return NULL;

    dst = (char *)malloc((size_t)sz * 2 + 1);
    if (!dst) return NULL;
    for (i = 0; i < sz; ++i) {
        if (src[i] == '\n' && (i == 0 || src[i - 1] != '\r')) {
            dst[j++] = '\r';
        }
        dst[j++] = src[i];
    }
    dst[j] = '\0';
    return dst;
}

static int create_shortcut(const char *lnk_path, const char *target_path,
                           const char *args, const char *work_dir, const char *desc) {
    IShellLinkA *psl = NULL;
    IPersistFile *ppf = NULL;
    HRESULT hr;
    int ok = 0;

    hr = CoCreateInstance(&CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER,
                          &IID_IShellLinkA, (void **)&psl);
    if (SUCCEEDED(hr) && psl) {
        psl->lpVtbl->SetPath(psl, target_path);
        if (args && args[0]) psl->lpVtbl->SetArguments(psl, args);
        if (work_dir && work_dir[0]) psl->lpVtbl->SetWorkingDirectory(psl, work_dir);
        if (desc && desc[0]) psl->lpVtbl->SetDescription(psl, desc);
        if (SUCCEEDED(psl->lpVtbl->QueryInterface(psl, &IID_IPersistFile, (void **)&ppf)) && ppf) {
            WCHAR wsz[MAX_PATH];
            MultiByteToWideChar(CP_ACP, 0, lnk_path, -1, wsz, MAX_PATH);
            if (SUCCEEDED(ppf->lpVtbl->Save(ppf, wsz, TRUE))) ok = 1;
            ppf->lpVtbl->Release(ppf);
        }
        psl->lpVtbl->Release(psl);
    }
    return ok;
}

static void reg_set_str(HKEY root, const char *subkey, const char *name, const char *val) {
    HKEY hk;
    if (RegCreateKeyExA(root, subkey, 0, NULL, REG_OPTION_NON_VOLATILE,
                        KEY_WRITE, NULL, &hk, NULL) == ERROR_SUCCESS) {
        RegSetValueExA(hk, name, 0, REG_SZ, (const BYTE *)val, (DWORD)(strlen(val) + 1));
        RegCloseKey(hk);
    }
}

static void reg_set_dword(HKEY root, const char *subkey, const char *name, DWORD val) {
    HKEY hk;
    if (RegCreateKeyExA(root, subkey, 0, NULL, REG_OPTION_NON_VOLATILE,
                        KEY_WRITE, NULL, &hk, NULL) == ERROR_SUCCESS) {
        RegSetValueExA(hk, name, 0, REG_DWORD, (const BYTE *)&val, sizeof(DWORD));
        RegCloseKey(hk);
    }
}

static void reg_delete_tree_simple(HKEY root, const char *subkey) {
    HKEY hk;
    char child[256];
    DWORD len;
    if (RegOpenKeyExA(root, subkey, 0, KEY_READ | KEY_WRITE, &hk) == ERROR_SUCCESS) {
        while (1) {
            len = sizeof(child);
            if (RegEnumKeyExA(hk, 0, child, &len, NULL, NULL, NULL, NULL) != ERROR_SUCCESS) break;
            {
                char full[512];
                _snprintf(full, sizeof(full) - 1, "%s\\%s", subkey, child);
                full[sizeof(full) - 1] = '\0';
                reg_delete_tree_simple(root, full);
            }
        }
        RegCloseKey(hk);
    }
    RegDeleteKeyA(root, subkey);
}

static void append_log(char *log, size_t log_sz, const char *line) {
    size_t cur = strlen(log);
    size_t add = strlen(line);
    if (cur + add + 3 < log_sz) {
        memcpy(log + cur, line, add);
        log[cur + add] = '\r';
        log[cur + add + 1] = '\n';
        log[cur + add + 2] = '\0';
    }
}

/* ============================================================================
 * INSTALL EXECUTION
 * ========================================================================== */

static int perform_install(char *log, size_t log_sz) {
    char exe_path[MAX_PATH], lic_path[MAX_PATH], rdm_path[MAX_PATH], uninst_path[MAX_PATH];
    char self_path[MAX_PATH], uninst_cmd[MAX_PATH + 32], icon_str[MAX_PATH + 8];
    DWORD exe_bytes = 0, lic_bytes = 0, rdm_bytes = 0, total_kb;
    HKEY reg_root = HKEY_LOCAL_MACHINE;
    HKEY test_hk = NULL;
    int is_machine_wide = 0;

    log[0] = '\0';
    ensure_dir_recursive(g_s.install_dir);

    _snprintf(exe_path,    sizeof(exe_path) - 1,    "%s\\tally.exe",     g_s.install_dir);
    _snprintf(lic_path,    sizeof(lic_path) - 1,    "%s\\LICENSE",       g_s.install_dir);
    _snprintf(rdm_path,    sizeof(rdm_path) - 1,    "%s\\README.md",     g_s.install_dir);
    _snprintf(uninst_path, sizeof(uninst_path) - 1, "%s\\uninstall.exe", g_s.install_dir);
    exe_path[sizeof(exe_path) - 1] = '\0';
    lic_path[sizeof(lic_path) - 1] = '\0';
    rdm_path[sizeof(rdm_path) - 1] = '\0';
    uninst_path[sizeof(uninst_path) - 1] = '\0';

    if (!extract_rcdata_to_file(IDR_PAYLOAD_EXE, exe_path, &exe_bytes)) {
        append_log(log, log_sz, "[ERROR] Cannot write tally.exe to destination folder.");
        append_log(log, log_sz, "        Run Setup as Administrator or choose a user-writable folder.");
        return 0;
    }
    append_log(log, log_sz, "[OK] Installed tally.exe");

    if (extract_rcdata_to_file(IDR_PAYLOAD_LICENSE, lic_path, &lic_bytes)) {
        append_log(log, log_sz, "[OK] Installed LICENSE (GPL-3.0-or-later)");
    }
    if (extract_rcdata_to_file(IDR_PAYLOAD_README, rdm_path, &rdm_bytes)) {
        append_log(log, log_sz, "[OK] Installed README.md");
    }

    /* Copy self as uninstall.exe for Windows Add/Remove Programs */
    GetModuleFileNameA(NULL, self_path, sizeof(self_path));
    if (CopyFileA(self_path, uninst_path, FALSE)) {
        append_log(log, log_sz, "[OK] Created uninstall.exe");
    } else {
        append_log(log, log_sz, "[WARN] Could not copy uninstall.exe");
    }

    /* Register in Windows Add/Remove Programs (HKLM if admin, automatic HKCU fallback) */
    if (RegCreateKeyExA(HKEY_LOCAL_MACHINE, UNINST_SUBKEY, 0, NULL, REG_OPTION_NON_VOLATILE,
                        KEY_WRITE, NULL, &test_hk, NULL) == ERROR_SUCCESS) {
        RegCloseKey(test_hk);
        reg_root = HKEY_LOCAL_MACHINE;
        is_machine_wide = 1;
    } else {
        reg_root = HKEY_CURRENT_USER;
        is_machine_wide = 0;
    }

    _snprintf(uninst_cmd, sizeof(uninst_cmd) - 1, "\"%s\" /uninstall", uninst_path);
    _snprintf(icon_str,   sizeof(icon_str) - 1,   "%s,0", exe_path);
    uninst_cmd[sizeof(uninst_cmd) - 1] = '\0';
    icon_str[sizeof(icon_str) - 1] = '\0';
    total_kb = (exe_bytes + lic_bytes + rdm_bytes + 1023) / 1024;
    if (total_kb < 200) total_kb = 200;

    reg_set_str(reg_root, UNINST_SUBKEY, "DisplayName",     APP_FULL_NAME);
    reg_set_str(reg_root, UNINST_SUBKEY, "DisplayVersion",  APP_VERSION);
    reg_set_str(reg_root, UNINST_SUBKEY, "Publisher",       APP_PUBLISHER);
    reg_set_str(reg_root, UNINST_SUBKEY, "InstallLocation", g_s.install_dir);
    reg_set_str(reg_root, UNINST_SUBKEY, "DisplayIcon",     icon_str);
    reg_set_str(reg_root, UNINST_SUBKEY, "UninstallString", uninst_cmd);
    reg_set_str(reg_root, UNINST_SUBKEY, "QuietUninstallString", uninst_cmd);
    reg_set_dword(reg_root, UNINST_SUBKEY, "EstimatedSize", total_kb);
    reg_set_dword(reg_root, UNINST_SUBKEY, "NoModify", 1);
    reg_set_dword(reg_root, UNINST_SUBKEY, "NoRepair", 1);
    append_log(log, log_sz, is_machine_wide
        ? "[OK] Registered in Windows Add/Remove Programs (All Users / HKLM)"
        : "[OK] Registered in Windows Add/Remove Programs (Current User / HKCU)");

    /* Start Menu shortcuts */
    if (g_s.opt_start) {
        char prog_dir[MAX_PATH], sm_dir[MAX_PATH], lnk[MAX_PATH];
        int got = 0;
        if (is_machine_wide) got = get_special_folder(CSIDL_COMMON_PROGRAMS, prog_dir, sizeof(prog_dir));
        if (!got) got = get_special_folder(CSIDL_PROGRAMS, prog_dir, sizeof(prog_dir));
        if (got) {
            _snprintf(sm_dir, sizeof(sm_dir) - 1, "%s\\Tally", prog_dir);
            sm_dir[sizeof(sm_dir) - 1] = '\0';
            ensure_dir_recursive(sm_dir);

            _snprintf(lnk, sizeof(lnk) - 1, "%s\\Tally.lnk", sm_dir);
            lnk[sizeof(lnk) - 1] = '\0';
            create_shortcut(lnk, exe_path, "", g_s.install_dir, APP_FULL_NAME);

            _snprintf(lnk, sizeof(lnk) - 1, "%s\\Uninstall Tally.lnk", sm_dir);
            lnk[sizeof(lnk) - 1] = '\0';
            create_shortcut(lnk, uninst_path, "/uninstall", g_s.install_dir, "Uninstall Tally Win32 Spreadsheet");
            append_log(log, log_sz, "[OK] Created Start Menu shortcuts");
        }
    }

    /* Desktop shortcut */
    if (g_s.opt_desktop) {
        char desk_dir[MAX_PATH], lnk[MAX_PATH];
        int got = 0;
        if (is_machine_wide) got = get_special_folder(CSIDL_COMMON_DESKTOPDIRECTORY, desk_dir, sizeof(desk_dir));
        if (!got) got = get_special_folder(CSIDL_DESKTOPDIRECTORY, desk_dir, sizeof(desk_dir));
        if (got) {
            _snprintf(lnk, sizeof(lnk) - 1, "%s\\Tally.lnk", desk_dir);
            lnk[sizeof(lnk) - 1] = '\0';
            create_shortcut(lnk, exe_path, "", g_s.install_dir, APP_FULL_NAME);
            append_log(log, log_sz, "[OK] Created Desktop shortcut");
        }
    }

    /* File associations (.gnumeric, .xlsx, .ods, .csv, .tsv) */
    if (g_s.opt_assoc) {
        const char *exts[] = { ".gnumeric", ".xlsx", ".ods", ".csv", ".tsv" };
        char cls_prefix[64], cmd_key[128], open_cmd[MAX_PATH + 16];
        size_t i;
        strcpy(cls_prefix, "Software\\Classes");
        _snprintf(cmd_key, sizeof(cmd_key) - 1, "%s\\%s\\shell\\open\\command", cls_prefix, PROGID_NAME);
        _snprintf(open_cmd, sizeof(open_cmd) - 1, "\"%s\" \"%%1\"", exe_path);
        cmd_key[sizeof(cmd_key) - 1] = '\0';
        open_cmd[sizeof(open_cmd) - 1] = '\0';

        {
            char prog_key[128];
            _snprintf(prog_key, sizeof(prog_key) - 1, "%s\\%s", cls_prefix, PROGID_NAME);
            prog_key[sizeof(prog_key) - 1] = '\0';
            reg_set_str(reg_root, prog_key, "", "Tally Spreadsheet");
            reg_set_str(reg_root, cmd_key, "", open_cmd);
        }
        for (i = 0; i < sizeof(exts) / sizeof(exts[0]); ++i) {
            char ext_key[128];
            _snprintf(ext_key, sizeof(ext_key) - 1, "%s\\%s", cls_prefix, exts[i]);
            ext_key[sizeof(ext_key) - 1] = '\0';
            reg_set_str(reg_root, ext_key, "", PROGID_NAME);
        }
        SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL);
        append_log(log, log_sz, "[OK] Registered file associations (.gnumeric, .xlsx, .ods, .csv, .tsv)");
    }

    append_log(log, log_sz, "");
    append_log(log, log_sz, "Tally Win32 Spreadsheet has been installed successfully.");
    append_log(log, log_sz, "You can uninstall it at any time from Windows Add/Remove Programs.");
    return 1;
}

/* ============================================================================
 * UNINSTALL EXECUTION (CALLED BY WINDOWS ADD/REMOVE PROGRAMS)
 * ========================================================================== */

static int run_uninstaller(void) {
    char self_path[MAX_PATH], inst_dir[MAX_PATH], path[MAX_PATH];
    char *slash;
    int csidls_sm[2] = { CSIDL_COMMON_PROGRAMS, CSIDL_PROGRAMS };
    int csidls_dk[2] = { CSIDL_COMMON_DESKTOPDIRECTORY, CSIDL_DESKTOPDIRECTORY };
    HKEY roots[2] = { HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER };
    int i;

    if (MessageBoxA(NULL,
                    "Are you sure you want to completely uninstall Tally Win32 Spreadsheet\n"
                    "and remove all program files, shortcuts, and file associations?",
                    "Uninstall Tally Win32 Spreadsheet",
                    MB_YESNO | MB_ICONQUESTION) != IDYES) {
        return 0;
    }

    GetModuleFileNameA(NULL, self_path, sizeof(self_path));
    strncpy(inst_dir, self_path, sizeof(inst_dir) - 1);
    inst_dir[sizeof(inst_dir) - 1] = '\0';
    slash = strrchr(inst_dir, '\\');
    if (slash) *slash = '\0';

    /* Remove installed payload files */
    _snprintf(path, sizeof(path) - 1, "%s\\tally.exe", inst_dir); DeleteFileA(path);
    _snprintf(path, sizeof(path) - 1, "%s\\LICENSE",   inst_dir); DeleteFileA(path);
    _snprintf(path, sizeof(path) - 1, "%s\\README.md", inst_dir); DeleteFileA(path);

    /* Remove Start Menu & Desktop shortcuts (both Common and User scopes) */
    for (i = 0; i < 2; ++i) {
        char base[MAX_PATH], sm_dir[MAX_PATH];
        if (get_special_folder(csidls_sm[i], base, sizeof(base))) {
            _snprintf(sm_dir, sizeof(sm_dir) - 1, "%s\\Tally", base);
            sm_dir[sizeof(sm_dir) - 1] = '\0';
            _snprintf(path, sizeof(path) - 1, "%s\\Tally.lnk", sm_dir);           DeleteFileA(path);
            _snprintf(path, sizeof(path) - 1, "%s\\Uninstall Tally.lnk", sm_dir); DeleteFileA(path);
            RemoveDirectoryA(sm_dir);
        }
        if (get_special_folder(csidls_dk[i], base, sizeof(base))) {
            _snprintf(path, sizeof(path) - 1, "%s\\Tally.lnk", base);
            DeleteFileA(path);
        }
    }

    /* Remove Add/Remove Programs entry & file associations */
    for (i = 0; i < 2; ++i) {
        const char *exts[] = { ".gnumeric", ".xlsx", ".ods", ".csv", ".tsv" };
        size_t e;
        reg_delete_tree_simple(roots[i], UNINST_SUBKEY);
        reg_delete_tree_simple(roots[i], "Software\\Classes\\" PROGID_NAME);
        for (e = 0; e < sizeof(exts) / sizeof(exts[0]); ++e) {
            HKEY hk;
            char ext_key[128], val[128];
            DWORD sz = sizeof(val), type = 0;
            _snprintf(ext_key, sizeof(ext_key) - 1, "Software\\Classes\\%s", exts[e]);
            ext_key[sizeof(ext_key) - 1] = '\0';
            if (RegOpenKeyExA(roots[i], ext_key, 0, KEY_READ | KEY_WRITE, &hk) == ERROR_SUCCESS) {
                if (RegQueryValueExA(hk, "", NULL, &type, (BYTE *)val, &sz) == ERROR_SUCCESS &&
                    strcmp(val, PROGID_NAME) == 0) {
                    RegDeleteValueA(hk, "");
                }
                RegCloseKey(hk);
            }
        }
    }
    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, NULL, NULL);

    /* Schedule self-deletion of uninstall.exe and empty install folder after exit */
    {
        char cmd[MAX_PATH * 3 + 128];
        STARTUPINFOA si;
        PROCESS_INFORMATION pi;
        memset(&si, 0, sizeof(si));
        memset(&pi, 0, sizeof(pi));
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_HIDE;
        _snprintf(cmd, sizeof(cmd) - 1,
                  "cmd.exe /C ping -n 2 127.0.0.1 >nul & del /F /Q \"%s\" & rd \"%s\"",
                  self_path, inst_dir);
        cmd[sizeof(cmd) - 1] = '\0';
        if (CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) {
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
        }
    }

    MessageBoxA(NULL,
                "Tally Win32 Spreadsheet has been uninstalled from your computer.",
                "Uninstall Complete",
                MB_OK | MB_ICONINFORMATION);
    return 0;
}

/* ============================================================================
 * WIZARD UI LAYOUT & WINDOW PROCEDURE
 * ========================================================================== */

static void show_page(int page) {
    int p0 = (page == 0) ? SW_SHOW : SW_HIDE;
    int p1 = (page == 1) ? SW_SHOW : SW_HIDE;
    int p2 = (page == 2) ? SW_SHOW : SW_HIDE;
    g_s.page = page;

    ShowWindow(g_s.edit_license, p0);
    ShowWindow(g_s.chk_accept,   p0);

    ShowWindow(g_s.lbl_dir,      p1);
    ShowWindow(g_s.edit_dir,     p1);
    ShowWindow(g_s.btn_browse,   p1);
    ShowWindow(g_s.chk_start,    p1);
    ShowWindow(g_s.chk_desktop,  p1);
    ShowWindow(g_s.chk_assoc,    p1);

    ShowWindow(g_s.edit_log,     p2);
    ShowWindow(g_s.chk_launch,   p2);

    if (page == 0) {
        SetWindowTextA(g_s.lbl_title, "GNU General Public License v3.0 Agreement");
        SetWindowTextA(g_s.lbl_sub,   "You must read and accept the GPL-3.0-or-later license to install Tally Win32.");
        SetWindowTextA(g_s.btn_next,  "Next >");
        EnableWindow(g_s.btn_back, FALSE);
        EnableWindow(g_s.btn_next, g_s.accepted ? TRUE : FALSE);
        EnableWindow(g_s.btn_cancel, TRUE);
    } else if (page == 1) {
        SetWindowTextA(g_s.lbl_title, "Choose Install Location & Components");
        SetWindowTextA(g_s.lbl_sub,   "Select where to install Tally Win32 and which Windows integrations to enable.");
        SetWindowTextA(g_s.btn_next,  "Install");
        EnableWindow(g_s.btn_back, TRUE);
        EnableWindow(g_s.btn_next, TRUE);
        EnableWindow(g_s.btn_cancel, TRUE);
    } else {
        SetWindowTextA(g_s.lbl_title, "Installation Complete");
        SetWindowTextA(g_s.lbl_sub,   "Tally Win32 Spreadsheet is ready to use and registered in Add/Remove Programs.");
        SetWindowTextA(g_s.btn_next,  "Finish");
        EnableWindow(g_s.btn_back, FALSE);
        EnableWindow(g_s.btn_next, TRUE);
        EnableWindow(g_s.btn_cancel, FALSE);
    }
    InvalidateRect(g_s.hwnd, NULL, TRUE);
}

static void browse_for_folder(HWND owner) {
    BROWSEINFOA bi;
    LPITEMIDLIST pidl;
    char chosen[MAX_PATH];

    memset(&bi, 0, sizeof(bi));
    bi.hwndOwner = owner;
    bi.lpszTitle = "Select destination folder for Tally Win32 Spreadsheet:";
    bi.ulFlags = BIF_RETURNONLYFSDIRS;
    pidl = SHBrowseForFolderA(&bi);
    if (pidl) {
        if (SHGetPathFromIDListA(pidl, chosen) && chosen[0]) {
            strncpy(g_s.install_dir, chosen, sizeof(g_s.install_dir) - 1);
            g_s.install_dir[sizeof(g_s.install_dir) - 1] = '\0';
            SetWindowTextA(g_s.edit_dir, g_s.install_dir);
        }
        CoTaskMemFree(pidl);
    }
}

static LRESULT CALLBACK setup_wnd_proc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
        case WM_CREATE: {
            char *lic_text;
            g_s.hwnd = hwnd;
            g_s.font_ui    = CreateFontA(-12, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, DEFAULT_QUALITY, DEFAULT_PITCH, "Tahoma");
            g_s.font_bold  = CreateFontA(-12, 0, 0, 0, FW_BOLD,   0, 0, 0, DEFAULT_CHARSET, 0, 0, DEFAULT_QUALITY, DEFAULT_PITCH, "Tahoma");
            g_s.font_title = CreateFontA(-15, 0, 0, 0, FW_BOLD,   0, 0, 0, DEFAULT_CHARSET, 0, 0, DEFAULT_QUALITY, DEFAULT_PITCH, "Tahoma");
            g_s.font_mono  = CreateFontA(-12, 0, 0, 0, FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, 0, 0, DEFAULT_QUALITY, FIXED_PITCH,   "Courier New");

            /* White header labels */
            g_s.lbl_title = CreateWindowExA(0, "STATIC", "", WS_CHILD | WS_VISIBLE,
                                            18, 12, WIZ_W - 44, 22, hwnd, (HMENU)IDC_TITLE_LABEL, g_s.hinst, NULL);
            g_s.lbl_sub   = CreateWindowExA(0, "STATIC", "", WS_CHILD | WS_VISIBLE,
                                            18, 36, WIZ_W - 44, 20, hwnd, (HMENU)IDC_SUBTITLE_LABEL, g_s.hinst, NULL);

            /* Page 0: Mandatory GPL-3.0 License */
            g_s.edit_license = CreateWindowExA(WS_EX_CLIENTEDGE, "EDIT", "",
                                               WS_CHILD | WS_VSCROLL | ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL,
                                               18, 78, WIZ_W - 44, 204, hwnd, (HMENU)IDC_LICENSE_EDIT, g_s.hinst, NULL);
            g_s.chk_accept   = CreateWindowExA(0, "BUTTON",
                                               "I accept the terms of the GNU General Public License v3.0 or later (Required)",
                                               WS_CHILD | BS_AUTOCHECKBOX,
                                               18, 290, WIZ_W - 44, 22, hwnd, (HMENU)IDC_ACCEPT_CHECK, g_s.hinst, NULL);

            lic_text = load_rcdata_text_crlf(IDR_PAYLOAD_LICENSE);
            if (lic_text) {
                SetWindowTextA(g_s.edit_license, lic_text);
                free(lic_text);
            } else {
                SetWindowTextA(g_s.edit_license,
                    "Tally Win32 Spreadsheet\r\n"
                    "Copyright (C) 2026 Andrew D. Harris with the help of Gemini\r\n\r\n"
                    "Licensed under the GNU General Public License v3.0 or later (GPL-3.0-or-later).\r\n"
                    "Official license text: https://www.gnu.org/licenses/gpl-3.0.en.html\r\n");
            }

            /* Page 1: Destination folder & options */
            g_s.lbl_dir     = CreateWindowExA(0, "STATIC", "Destination Folder:", WS_CHILD,
                                              18, 84, 240, 18, hwnd, (HMENU)IDC_DIR_LABEL, g_s.hinst, NULL);
            g_s.edit_dir    = CreateWindowExA(WS_EX_CLIENTEDGE, "EDIT", g_s.install_dir,
                                              WS_CHILD | ES_AUTOHSCROLL,
                                              18, 106, WIZ_W - 134, 24, hwnd, (HMENU)IDC_DIR_EDIT, g_s.hinst, NULL);
            g_s.btn_browse  = CreateWindowExA(0, "BUTTON", "Browse...", WS_CHILD | BS_PUSHBUTTON,
                                              WIZ_W - 108, 106, 82, 24, hwnd, (HMENU)IDC_BROWSE_BTN, g_s.hinst, NULL);
            g_s.chk_start   = CreateWindowExA(0, "BUTTON", "Create Start Menu shortcuts (Tally + Uninstall)",
                                              WS_CHILD | BS_AUTOCHECKBOX,
                                              18, 152, WIZ_W - 44, 22, hwnd, (HMENU)IDC_CHK_STARTMENU, g_s.hinst, NULL);
            g_s.chk_desktop = CreateWindowExA(0, "BUTTON", "Create Desktop shortcut",
                                              WS_CHILD | BS_AUTOCHECKBOX,
                                              18, 180, WIZ_W - 44, 22, hwnd, (HMENU)IDC_CHK_DESKTOP, g_s.hinst, NULL);
            g_s.chk_assoc   = CreateWindowExA(0, "BUTTON", "Register file associations (.gnumeric, .xlsx, .ods, .csv, .tsv)",
                                              WS_CHILD | BS_AUTOCHECKBOX,
                                              18, 208, WIZ_W - 44, 22, hwnd, (HMENU)IDC_CHK_ASSOC, g_s.hinst, NULL);

            SendMessageA(g_s.chk_start,   BM_SETCHECK, BST_CHECKED, 0);
            SendMessageA(g_s.chk_desktop, BM_SETCHECK, BST_CHECKED, 0);
            SendMessageA(g_s.chk_assoc,   BM_SETCHECK, BST_CHECKED, 0);

            /* Page 2: Install log & finish */
            g_s.edit_log   = CreateWindowExA(WS_EX_CLIENTEDGE, "EDIT", "",
                                             WS_CHILD | WS_VSCROLL | ES_MULTILINE | ES_READONLY | ES_AUTOVSCROLL,
                                             18, 78, WIZ_W - 44, 204, hwnd, (HMENU)IDC_STATUS_EDIT, g_s.hinst, NULL);
            g_s.chk_launch = CreateWindowExA(0, "BUTTON", "Launch Tally Win32 Spreadsheet now",
                                             WS_CHILD | BS_AUTOCHECKBOX,
                                             18, 290, WIZ_W - 44, 22, hwnd, (HMENU)IDC_CHK_LAUNCH, g_s.hinst, NULL);
            SendMessageA(g_s.chk_launch, BM_SETCHECK, BST_CHECKED, 0);

            /* Footer buttons */
            g_s.btn_back   = CreateWindowExA(0, "BUTTON", "< Back",  WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                             WIZ_W - 282, WIZ_H - 66, 80, 26, hwnd, (HMENU)IDC_BTN_BACK,   g_s.hinst, NULL);
            g_s.btn_next   = CreateWindowExA(0, "BUTTON", "Next >",  WS_CHILD | WS_VISIBLE | BS_DEFPUSHBUTTON,
                                             WIZ_W - 196, WIZ_H - 66, 80, 26, hwnd, (HMENU)IDC_BTN_NEXT,   g_s.hinst, NULL);
            g_s.btn_cancel = CreateWindowExA(0, "BUTTON", "Cancel",  WS_CHILD | WS_VISIBLE | BS_PUSHBUTTON,
                                             WIZ_W - 106, WIZ_H - 66, 80, 26, hwnd, (HMENU)IDC_BTN_CANCEL, g_s.hinst, NULL);

            SendMessageA(g_s.lbl_title,    WM_SETFONT, (WPARAM)g_s.font_title, TRUE);
            SendMessageA(g_s.lbl_sub,      WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.edit_license, WM_SETFONT, (WPARAM)g_s.font_mono,  TRUE);
            SendMessageA(g_s.chk_accept,   WM_SETFONT, (WPARAM)g_s.font_bold,  TRUE);
            SendMessageA(g_s.lbl_dir,      WM_SETFONT, (WPARAM)g_s.font_bold,  TRUE);
            SendMessageA(g_s.edit_dir,     WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.btn_browse,   WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.chk_start,    WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.chk_desktop,  WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.chk_assoc,    WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.edit_log,     WM_SETFONT, (WPARAM)g_s.font_mono,  TRUE);
            SendMessageA(g_s.chk_launch,   WM_SETFONT, (WPARAM)g_s.font_bold,  TRUE);
            SendMessageA(g_s.btn_back,     WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.btn_next,     WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);
            SendMessageA(g_s.btn_cancel,   WM_SETFONT, (WPARAM)g_s.font_ui,    TRUE);

            show_page(0);
            return 0;
        }

        case WM_CTLCOLORSTATIC: {
            HDC hdc = (HDC)wp;
            HWND ctl = (HWND)lp;
            if (ctl == g_s.lbl_title || ctl == g_s.lbl_sub) {
                SetBkColor(hdc, RGB(255, 255, 255));
                SetTextColor(hdc, ctl == g_s.lbl_title ? RGB(16, 48, 128) : RGB(70, 78, 90));
                return (LRESULT)GetStockObject(WHITE_BRUSH);
            }
            SetBkMode(hdc, TRANSPARENT);
            return (LRESULT)GetSysColorBrush(COLOR_BTNFACE);
        }

        case WM_PAINT: {
            PAINTSTRUCT ps;
            HDC hdc = BeginPaint(hwnd, &ps);
            RECT hdr = { 0, 0, WIZ_W, 64 };
            RECT line1 = { 0, 64, WIZ_W, 66 };
            RECT line2 = { 12, WIZ_H - 78, WIZ_W - 20, WIZ_H - 76 };
            FillRect(hdc, &hdr, (HBRUSH)GetStockObject(WHITE_BRUSH));
            DrawEdge(hdc, &line1, EDGE_ETCHED, BF_TOP);
            DrawEdge(hdc, &line2, EDGE_ETCHED, BF_TOP);
            EndPaint(hwnd, &ps);
            return 0;
        }

        case WM_COMMAND: {
            int id = LOWORD(wp);
            if (id == IDC_ACCEPT_CHECK) {
                g_s.accepted = (SendMessageA(g_s.chk_accept, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 1 : 0;
                EnableWindow(g_s.btn_next, g_s.accepted ? TRUE : FALSE);
                return 0;
            }
            if (id == IDC_BROWSE_BTN) {
                browse_for_folder(hwnd);
                return 0;
            }
            if (id == IDC_BTN_BACK) {
                if (g_s.page > 0) show_page(g_s.page - 1);
                return 0;
            }
            if (id == IDC_BTN_CANCEL) {
                DestroyWindow(hwnd);
                return 0;
            }
            if (id == IDC_BTN_NEXT) {
                if (g_s.page == 0) {
                    if (!g_s.accepted) {
                        MessageBoxA(hwnd,
                                    "You must accept the GNU General Public License v3.0 or later to continue.",
                                    "License Required", MB_OK | MB_ICONWARNING);
                        return 0;
                    }
                    show_page(1);
                } else if (g_s.page == 1) {
                    char log[4096];
                    GetWindowTextA(g_s.edit_dir, g_s.install_dir, sizeof(g_s.install_dir));
                    if (!g_s.install_dir[0]) get_default_install_dir(g_s.install_dir, sizeof(g_s.install_dir));
                    g_s.opt_start   = (SendMessageA(g_s.chk_start,   BM_GETCHECK, 0, 0) == BST_CHECKED) ? 1 : 0;
                    g_s.opt_desktop = (SendMessageA(g_s.chk_desktop, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 1 : 0;
                    g_s.opt_assoc   = (SendMessageA(g_s.chk_assoc,   BM_GETCHECK, 0, 0) == BST_CHECKED) ? 1 : 0;

                    if (perform_install(log, sizeof(log))) {
                        SetWindowTextA(g_s.edit_log, log);
                        show_page(2);
                    } else {
                        MessageBoxA(hwnd, log, "Installation Failed", MB_OK | MB_ICONERROR);
                    }
                } else if (g_s.page == 2) {
                    g_s.opt_launch = (SendMessageA(g_s.chk_launch, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 1 : 0;
                    if (g_s.opt_launch) {
                        char exe_path[MAX_PATH];
                        _snprintf(exe_path, sizeof(exe_path) - 1, "%s\\tally.exe", g_s.install_dir);
                        exe_path[sizeof(exe_path) - 1] = '\0';
                        ShellExecuteA(NULL, "open", exe_path, NULL, g_s.install_dir, SW_SHOWNORMAL);
                    }
                    DestroyWindow(hwnd);
                }
                return 0;
            }
            break;
        }

        case WM_DESTROY:
            if (g_s.font_ui)    DeleteObject(g_s.font_ui);
            if (g_s.font_bold)  DeleteObject(g_s.font_bold);
            if (g_s.font_title) DeleteObject(g_s.font_title);
            if (g_s.font_mono)  DeleteObject(g_s.font_mono);
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcA(hwnd, msg, wp, lp);
}

int WINAPI WinMain(HINSTANCE hInst, HINSTANCE hPrev, LPSTR lpCmdLine, int nShow) {
    WNDCLASSA wc;
    HWND hwnd;
    MSG msg;
    int sx, sy;
    char self_path[MAX_PATH];
    const char *fname;

    (void)hPrev;
    memset(&g_s, 0, sizeof(g_s));
    g_s.hinst = hInst;
    CoInitialize(NULL);

    /* Detect /uninstall switch OR being invoked directly as uninstall.exe */
    GetModuleFileNameA(NULL, self_path, sizeof(self_path));
    fname = strrchr(self_path, '\\');
    fname = fname ? fname + 1 : self_path;
    if ((lpCmdLine && (strstr(lpCmdLine, "/uninstall") || strstr(lpCmdLine, "-uninstall") || strstr(lpCmdLine, "/U"))) ||
        _stricmp(fname, "uninstall.exe") == 0) {
        int rc = run_uninstaller();
        CoUninitialize();
        return rc;
    }

    get_default_install_dir(g_s.install_dir, sizeof(g_s.install_dir));
    g_s.opt_start = 1;
    g_s.opt_desktop = 1;
    g_s.opt_assoc = 1;
    g_s.opt_launch = 1;

    memset(&wc, 0, sizeof(wc));
    wc.lpfnWndProc = setup_wnd_proc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursorA(NULL, IDC_ARROW);
    wc.hIcon = LoadIconA(NULL, IDI_APPLICATION);
    wc.hbrBackground = (HBRUSH)(COLOR_BTNFACE + 1);
    wc.lpszClassName = "TallyWin32SetupClass";
    RegisterClassA(&wc);

    sx = (GetSystemMetrics(SM_CXSCREEN) - WIZ_W) / 2;
    sy = (GetSystemMetrics(SM_CYSCREEN) - WIZ_H) / 2;
    hwnd = CreateWindowExA(0, wc.lpszClassName,
                           "Tally Win32 Spreadsheet 0.2.0 Setup (GPL-3.0-or-later)",
                           WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
                           sx > 0 ? sx : 80, sy > 0 ? sy : 80,
                           WIZ_W, WIZ_H, NULL, NULL, hInst, NULL);
    if (!hwnd) {
        CoUninitialize();
        return 1;
    }

    ShowWindow(hwnd, nShow);
    UpdateWindow(hwnd);

    while (GetMessageA(&msg, NULL, 0, 0) > 0) {
        if (!IsDialogMessageA(hwnd, &msg)) {
            TranslateMessage(&msg);
            DispatchMessageA(&msg);
        }
    }

    CoUninitialize();
    return (int)msg.wParam;
}
