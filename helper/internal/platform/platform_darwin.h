// The macOS layer's C side (platform_darwin.m), called from platform_darwin.go.
#include <stdint.h>

void nib_set_icon(const void *png, int length);
void nib_run(void);
void nib_quit(void);

// Hotkeys: 0 registered, 1 taken (another app, or a system shortcut), 2 failed.
int nib_register_hotkey(int id, uint32_t code, uint32_t mods);
void nib_unregister_hotkey(int id);

// The app in front: its process and its front window. 0 when none.
int nib_frontmost(int32_t *pid, uint32_t *window);
int nib_secure_input(void);
int nib_focused_secure_field(void);
int nib_trusted(void);
void nib_open_accessibility(void);
int nib_modifiers_held(void);
int nib_send_chord(uint16_t key);
int nib_activate(int32_t pid, uint32_t window);

void *nib_clip_save(void);
void nib_clip_restore(void *snapshot);
void nib_clip_release(void *snapshot);
long nib_clip_seq(void);
char *nib_clip_text(void);
void nib_clip_offer(const char *text);
void nib_clip_put(const char *text);

int nib_choose_mode(const char **labels, int count, int token);
int nib_choose(const char *title, const char *text, const char **buttons, int count, int token);
char *nib_ask(const char *title, const char *label, const char *initial, int token, int *ok);
void nib_cancel(int token);
void nib_progress_show(int id, const char *text);
void nib_progress_update(int id, const char *text);
void nib_progress_close(int id);
void nib_notify(const char *title, const char *text);

void nib_menu_add(const char *label, int enabled, int tag);
void nib_menu_separator(void);

// For the tests on the macOS runner.
int nib_clip_has(const char *type);
int nib_first_symbolic(uint32_t *code, uint32_t *mods);
