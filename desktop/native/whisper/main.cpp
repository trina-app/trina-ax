// Voice input transcribed on this computer, the Windows app's worker (docs/decisions/20261203-on-device-dictation-windows.md):
// whisper.cpp (the same pinned v1.9.5 source as the server, scripts/linux/downloads.ts) linked into this one program, CPU
// only, no plugins, no DLLs of its own. The desktop app (desktop/src/main/whisper-dictation.ts) runs one per recording:
//   mycel-whisper probe                 one line: whether this processor runs it (AVX2, FMA, F16C)
//   mycel-whisper serve --model <file> --language ko --threads 4
//       loads the model once and says ready; then per request on stdin a line "<samples> <guess 0|1>\n" followed by that
//       many 16 kHz mono signed 16-bit little-endian samples, and per request one line on stdout:
//       {"event":"text","text":…,"p":<first word's probability>,"ms":<time>}; it ends at the end of stdin.
// Every stdout line is one JSON object. Errors are {"event":"error","code":…} and exit 1. Sound is only read from stdin
// and kept in memory for the request; this program opens no microphone, no network and writes no file.
#include "whisper.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#include <shellapi.h>
#endif

static void line(const std::string & s) {
  fwrite(s.data(), 1, s.size(), stdout);
  fputc('\n', stdout);
  fflush(stdout);
}

static std::string json_str(const std::string & s) {
  std::string o = "\"";
  for (unsigned char c : s) {
    if (c == '"') o += "\\\"";
    else if (c == '\\') o += "\\\\";
    else if (c == '\n') o += "\\n";
    else if (c == '\r') o += "\\r";
    else if (c == '\t') o += "\\t";
    else if (c < 0x20) { char b[8]; snprintf(b, sizeof b, "\\u%04x", c); o += b; }
    else o += (char) c;
  }
  return o + "\"";
}

[[noreturn]] static void fail(const char * code) {
  line(std::string("{\"event\":\"error\",\"code\":") + json_str(code) + "}");
  exit(1);
}

static bool cpu_ok() {
#if defined(__x86_64__) || defined(_M_X64)
  __builtin_cpu_init();
  return __builtin_cpu_supports("avx2") && __builtin_cpu_supports("fma") && __builtin_cpu_supports("f16c");
#else
  return true;
#endif
}

static void quiet(enum ggml_log_level, const char *, void *) {}

// the model file, opened by its wide name on Windows (a user folder outside the ANSI code page)
struct Model { FILE * f; };
static size_t m_read(void * c, void * out, size_t n) { return fread(out, 1, n, ((Model *) c)->f); }
static bool m_eof(void * c) { return feof(((Model *) c)->f) != 0; }
static void m_close(void * c) { fclose(((Model *) c)->f); }

static bool read_all(void * buf, size_t n) {
  char * p = (char *) buf;
  while (n > 0) {
    size_t r = fread(p, 1, n, stdin);
    if (r == 0) return false;
    p += r;
    n -= r;
  }
  return true;
}

int main(int argc, char ** argv) {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
#endif
  whisper_log_set(quiet, nullptr);
  std::string command = argc > 1 ? argv[1] : "";
  if (command == "probe") {
    line(std::string("{\"event\":\"probe\",\"cpu\":") + (cpu_ok() ? "true" : "false") + "}");
    return 0;
  }
  if (command != "serve") fail("usage");
  if (!cpu_ok()) fail("cpu");

  std::string language = "en";
  int threads = 4;
  int model_at = -1;
  for (int i = 2; i + 1 < argc; i++) {
    std::string a = argv[i];
    if (a == "--language") language = argv[++i];
    else if (a == "--threads") threads = std::max(1, std::min(16, atoi(argv[++i])));
    else if (a == "--model") model_at = ++i;
  }
  if (model_at < 0) fail("usage");
  if (language.size() < 2 || language.size() > 3 || whisper_lang_id(language.c_str()) < 0) fail("language");

  FILE * f = nullptr;
#ifdef _WIN32
  int wargc = 0;
  LPWSTR * wargv = CommandLineToArgvW(GetCommandLineW(), &wargc);
  if (wargv && model_at < wargc) f = _wfopen(wargv[model_at], L"rb");
  if (wargv) LocalFree(wargv);
#else
  f = fopen(argv[model_at], "rb");
#endif
  if (!f) fail("model");
  Model m{f};
  whisper_model_loader loader{&m, m_read, m_eof, m_close};
  whisper_context_params cp = whisper_context_default_params();
  cp.use_gpu = false;
  cp.flash_attn = false;
  whisper_context * ctx = whisper_init_with_params(&loader, cp);
  if (!ctx) fail("model");
  line("{\"event\":\"ready\"}");

  std::vector<int16_t> pcm;
  std::vector<float> samples;
  char head[64];
  // at most 10 minutes per request
  const long max_samples = 16000L * 600;
  while (fgets(head, sizeof head, stdin)) {
    long n = 0;
    int guess = 0;
    if (sscanf(head, "%ld %d", &n, &guess) != 2 || n < 0 || n > max_samples) fail("request");
    pcm.resize((size_t) n);
    if (n > 0 && !read_all(pcm.data(), (size_t) n * 2)) fail("request");
    samples.resize((size_t) n);
    for (long i = 0; i < n; i++) samples[(size_t) i] = pcm[(size_t) i] / 32768.0f;
    // whisper's window: as long as the sound and a little more, not 30 s (the encoder's time follows it)
    const int audio_ctx = std::min(1500, std::max(256, (int) std::ceil(n / 16000.0 * 50.0) + 64));
    whisper_full_params p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    p.n_threads = threads;
    p.language = language.c_str();
    p.translate = false;
    p.no_context = true;
    p.no_timestamps = true;
    p.single_segment = false;
    p.print_special = false;
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.suppress_nst = true;
    p.audio_ctx = audio_ctx;
    // a guess is redone soon anyway: no slower second tries at a higher temperature
    if (guess) p.temperature_inc = 0.0f;
    // whisper writes Chinese in traditional characters unless told the text is Mandarin
    if (language == "zh") p.initial_prompt = "以下是普通话的句子。";
    const auto t0 = std::chrono::steady_clock::now();
    std::string text;
    double first_p = 1.0;
    bool have_p = false;
    if (n >= 1600 && whisper_full(ctx, p, samples.data(), (int) n) != 0) fail("whisper");
    if (n >= 1600) {
      const int segs = whisper_full_n_segments(ctx);
      const whisper_token eot = whisper_token_eot(ctx);
      for (int s = 0; s < segs; s++) {
        text += whisper_full_get_segment_text(ctx, s);
        for (int t = 0; !have_p && t < whisper_full_n_tokens(ctx, s); t++) {
          if (whisper_full_get_token_id(ctx, s, t) >= eot) continue;
          first_p = whisper_full_get_token_p(ctx, s, t);
          have_p = true;
        }
      }
    }
    const long ms = (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    char tail[96];
    snprintf(tail, sizeof tail, ",\"p\":%.3f,\"ms\":%ld}", first_p, ms);
    line("{\"event\":\"text\",\"text\":" + json_str(text) + tail);
  }
  whisper_free(ctx);
  return 0;
}
