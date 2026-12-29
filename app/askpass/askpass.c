// What ssh runs on Windows to ask a question, as askpass.sh is elsewhere.
//
// ssh starts SSH_ASKPASS with the question as its argument, and only a real
// program will do: a .cmd would hand the question to cmd.exe, which cuts it at
// a line break and could run what a hostile server put in it. This starts
//   OWL_ASKPASS_NODE OWL_ASKPASS_JS <the rest of our command line, unchanged>
// as Node. The question is never looked at here: it goes on as ssh quoted it,
// so Node reads the same argument.
//
// This program also holds the tab's console for the helper. Electron, which is
// the Node of the app, does not take its parent's console when its output is a
// pipe, as it is for ssh. So the helper asks for it, one line each:
//   ?H<hex>  show the prompt, read a line without showing it, send it back
//   ?S<hex>  the same, shown as it is typed
//   !<hex>   only show it
//   =<text>  the answer, for ssh
// The hex is of UTF-8. What is typed goes back as UTF-8 and a line break.
//
// Only Windows itself is used, without the C runtime, so it needs nothing
// installed. Built by scripts/askpass.js.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <tlhelp32.h>

#pragma function(memset)
void *memset(void *d, int c, size_t n) {
  unsigned char *p = (unsigned char *)d;
  while (n--) *p++ = (unsigned char)c;
  return d;
}

static HANDLE heap;
static size_t len(const wchar_t *s) { size_t n = 0; while (s[n]) n++; return n; }
static wchar_t *put(wchar_t *to, const wchar_t *s) { while (*s) *to++ = *s++; return to; }

// After the program's own name, as Windows parses it: quoted, or up to a space.
static const wchar_t *rest(const wchar_t *c) {
  if (*c == L'"') { c++; while (*c && *c != L'"') c++; if (*c) c++; }
  else while (*c && *c != L' ' && *c != L'\t') c++;
  while (*c == L' ' || *c == L'\t') c++;
  return c;
}

// The process that started this one: the ssh that asks, or what LocalCommand
// went through. The helper says it, as it says its parent elsewhere.
static DWORD parentOf(DWORD pid) {
  DWORD found = 0;
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  PROCESSENTRY32W e;
  if (snap == INVALID_HANDLE_VALUE) return 0;
  e.dwSize = sizeof e;
  if (Process32FirstW(snap, &e)) do {
    if (e.th32ProcessID == pid) { found = e.th32ParentProcessID; break; }
  } while (Process32NextW(snap, &e));
  CloseHandle(snap);
  return found;
}

static void putNumber(const wchar_t *name, DWORD n) {
  wchar_t text[12], *p = text + 11;
  *p = 0;
  do { *--p = (wchar_t)(L'0' + n % 10); n /= 10; } while (n);
  SetEnvironmentVariableW(name, p);
}

static void writeAll(HANDLE h, const char *s, DWORD n) {
  DWORD done;
  while (n && WriteFile(h, s, n, &done, NULL) && done) { s += done; n -= done; }
}

// ---- one line at a time from the helper
typedef struct { char *text; DWORD size, used; } Line;

// False at the end of what the helper says. The line has no line break.
static BOOL readLine(HANDLE from, Line *l) {
  char c;
  DWORD got;
  l->used = 0;
  for (;;) {
    if (!ReadFile(from, &c, 1, &got, NULL) || !got) return l->used > 0;
    if (c == '\n') return TRUE;
    if (l->used + 1 >= l->size) {
      DWORD size = l->size ? l->size * 2 : 256;
      char *bigger = (char *)(l->text ? HeapReAlloc(heap, 0, l->text, size) : HeapAlloc(heap, 0, size));
      if (!bigger) return FALSE;
      l->text = bigger;
      l->size = size;
    }
    l->text[l->used++] = c;
  }
}

static int hexValue(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

// The prompt, from hex of UTF-8, onto the console.
static void show(HANDLE out, const char *hex, DWORD n) {
  DWORD bytes = n / 2, i, wrote;
  char *utf8 = (char *)HeapAlloc(heap, 0, bytes + 1);
  if (!utf8) return;
  for (i = 0; i < bytes; i++) {
    int hi = hexValue(hex[2 * i]), lo = hexValue(hex[2 * i + 1]);
    if (hi < 0 || lo < 0) { bytes = i; break; }
    utf8[i] = (char)(hi * 16 + lo);
  }
  int wide = MultiByteToWideChar(CP_UTF8, 0, utf8, (int)bytes, NULL, 0);
  wchar_t *w = wide > 0 ? (wchar_t *)HeapAlloc(heap, 0, wide * sizeof(wchar_t)) : NULL;
  if (w) {
    MultiByteToWideChar(CP_UTF8, 0, utf8, (int)bytes, w, wide);
    // A lone \n is a line break on the console too.
    for (int k = 0; k < wide; k++) {
      if (w[k] == L'\n') WriteConsoleW(out, L"\r\n", 2, &wrote, NULL);
      else WriteConsoleW(out, w + k, 1, &wrote, NULL);
    }
    HeapFree(heap, 0, w);
  }
  HeapFree(heap, 0, utf8);
}

// A line typed in the console, as UTF-8 with a line break, to the helper.
static void ask(HANDLE in, HANDLE out, BOOL shown, HANDLE to) {
  DWORD mode = 0, got = 0, wrote;
  BOOL console = GetConsoleMode(in, &mode);
  // The console's own line editing, without showing what is typed.
  if (console) SetConsoleMode(in, (mode | ENABLE_LINE_INPUT | ENABLE_PROCESSED_INPUT) & ~(shown ? 0 : ENABLE_ECHO_INPUT));
  // On the heap: more than a page on the stack needs the C runtime.
  wchar_t *typed = (wchar_t *)HeapAlloc(heap, HEAP_ZERO_MEMORY, 1024 * sizeof(wchar_t));
  char *utf8 = (char *)HeapAlloc(heap, HEAP_ZERO_MEMORY, 4096 + 1);
  if (!typed || !utf8) { writeAll(to, "\n", 1); return; }
  if (!console || !ReadConsoleW(in, typed, 1023, &got, NULL)) got = 0;
  if (console) SetConsoleMode(in, mode);
  if (!shown) WriteConsoleW(out, L"\r\n", 2, &wrote, NULL);
  while (got && (typed[got - 1] == L'\n' || typed[got - 1] == L'\r')) got--;
  int n = got ? WideCharToMultiByte(CP_UTF8, 0, typed, (int)got, utf8, 4096, NULL, NULL) : 0;
  SecureZeroMemory(typed, 1024 * sizeof(wchar_t));
  if (n < 0) n = 0;
  utf8[n] = '\n';
  writeAll(to, utf8, (DWORD)n + 1);
  SecureZeroMemory(utf8, 4096 + 1);
  HeapFree(heap, 0, typed);
  HeapFree(heap, 0, utf8);
}

void start(void) {
  heap = GetProcessHeap();
  wchar_t node[MAX_PATH * 2], js[MAX_PATH * 2];
  DWORD n1 = GetEnvironmentVariableW(L"OWL_ASKPASS_NODE", node, MAX_PATH * 2);
  DWORD n2 = GetEnvironmentVariableW(L"OWL_ASKPASS_JS", js, MAX_PATH * 2);
  if (!n1 || n1 >= MAX_PATH * 2 || !n2 || n2 >= MAX_PATH * 2) ExitProcess(1);

  const wchar_t *args = rest(GetCommandLineW());
  wchar_t *line = (wchar_t *)HeapAlloc(heap, 0, (len(node) + len(js) + len(args) + 8) * sizeof(wchar_t)), *p = line;
  if (!line) ExitProcess(1);
  p = put(p, L"\""); p = put(p, node); p = put(p, L"\" \""); p = put(p, js); p = put(p, L"\"");
  if (*args) { p = put(p, L" "); p = put(p, args); }
  *p = 0;

  DWORD parent = parentOf(GetCurrentProcessId());
  putNumber(L"OWL_ASKPASS_ASKER", parent);
  putNumber(L"OWL_ASKPASS_ASKER_UP", parent ? parentOf(parent) : 0);
  SetEnvironmentVariableW(L"ELECTRON_RUN_AS_NODE", L"1");

  // The helper's input and output are ours alone.
  SECURITY_ATTRIBUTES sa;
  memset(&sa, 0, sizeof sa);
  sa.nLength = sizeof sa;
  sa.bInheritHandle = TRUE;
  HANDLE inRead, inWrite, outRead, outWrite;
  if (!CreatePipe(&inRead, &inWrite, &sa, 0) || !CreatePipe(&outRead, &outWrite, &sa, 0)) ExitProcess(1);
  SetHandleInformation(inWrite, HANDLE_FLAG_INHERIT, 0);
  SetHandleInformation(outRead, HANDLE_FLAG_INHERIT, 0);

  STARTUPINFOW si;
  PROCESS_INFORMATION pi;
  memset(&si, 0, sizeof si);
  si.cb = sizeof si;
  si.dwFlags = STARTF_USESTDHANDLES;
  si.hStdInput = inRead;
  si.hStdOutput = outWrite;
  si.hStdError = GetStdHandle(STD_ERROR_HANDLE);
  // The helper ends with us: ssh ends us when it no longer waits for an answer.
  HANDLE job = CreateJobObjectW(NULL, NULL);
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limit;
  memset(&limit, 0, sizeof limit);
  limit.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
  if (job) SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limit, sizeof limit);
  if (!CreateProcessW(node, line, NULL, NULL, TRUE, CREATE_SUSPENDED, NULL, NULL, &si, &pi)) ExitProcess(1);
  if (job) AssignProcessToJobObject(job, pi.hProcess);
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  CloseHandle(inRead);
  CloseHandle(outWrite);

  // The tab's console, which is ssh's and so ours.
  HANDLE conIn = CreateFileW(L"CONIN$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
  HANDLE conOut = CreateFileW(L"CONOUT$", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
  HANDLE answer = GetStdHandle(STD_OUTPUT_HANDLE);
  Line said = { 0, 0, 0 };
  while (readLine(outRead, &said)) {
    char kind = said.used ? said.text[0] : 0;
    if (kind == '=') {
      writeAll(answer, said.text + 1, said.used - 1);
      writeAll(answer, "\n", 1);
    } else if ((kind == '?' || kind == '!') && conOut != INVALID_HANDLE_VALUE) {
      BOOL asking = kind == '?', shown = !asking || (said.used > 1 && said.text[1] == 'S');
      DWORD from = asking ? 2 : 1;
      if (said.used >= from) show(conOut, said.text + from, said.used - from);
      if (asking) {
        if (conIn != INVALID_HANDLE_VALUE) ask(conIn, conOut, shown, inWrite);
        else writeAll(inWrite, "\n", 1);
      }
    } else if (kind == '?') {
      writeAll(inWrite, "\n", 1);                  // no console: nothing typed
    }
    if (said.text) SecureZeroMemory(said.text, said.size);
  }
  CloseHandle(inWrite);
  WaitForSingleObject(pi.hProcess, INFINITE);
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  ExitProcess(code);
}
