// The macOS layer (docs/PLAN.md, Phase 6b, task 6b.11): the status item and
// its menu, Carbon hotkeys (RegisterEventHotKey, CopySymbolicHotKeys), keys
// through CGEventPost with the Accessibility check, the pasteboard with a data
// provider, secure input and AXSecureTextField, and the helper's windows.
// Everything that touches AppKit runs on the main thread.
#import <Cocoa/Cocoa.h>
#import <Carbon/Carbon.h>
#import <ApplicationServices/ApplicationServices.h>
#include <unistd.h>
#include "platform_darwin.h"
#include "_cgo_export.h"

static NSString *const kTransientType = @"org.nspasteboard.TransientType";

static void onMain(dispatch_block_t block) {
	if ([NSThread isMainThread]) {
		block();
	} else {
		dispatch_sync(dispatch_get_main_queue(), block);
	}
}

// laterOnMain runs a block on the main thread in every run loop mode, so it
// also runs while a menu tracks or an alert is modal.
static void laterOnMain(dispatch_block_t block) {
	CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopCommonModes, block);
	CFRunLoopWakeUp(CFRunLoopGetMain());
}

static NSString *str(const char *s) {
	if (s == NULL) return @"";
	NSString *value = [NSString stringWithUTF8String:s];
	return value ? value : @"";
}

static void activateSelf(void) {
	if (@available(macOS 14.0, *)) {
		[NSApp activate];
	} else {
		[NSApp activateIgnoringOtherApps:YES];
	}
}

// --- the status item and its menu ---

static NSData *iconData;
static NSMenu *buildingMenu;

@interface NibDelegate : NSObject <NSApplicationDelegate, NSMenuDelegate>
@property(strong) NSStatusItem *item;
@end

@implementation NibDelegate
- (void)applicationDidFinishLaunching:(NSNotification *)note {
	self.item = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];
	NSImage *image = iconData ? [[NSImage alloc] initWithData:iconData] : nil;
	if (image) {
		image.size = NSMakeSize(18, 18);
		image.template = YES;
		self.item.button.image = image;
	} else {
		self.item.button.title = @"Nib";
	}
	self.item.button.toolTip = @"Nib Helper";
	NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Nib Helper"];
	menu.autoenablesItems = NO;
	menu.delegate = self;
	self.item.menu = menu;
	nibStart();
}
- (void)menuNeedsUpdate:(NSMenu *)menu {
	[menu removeAllItems];
	buildingMenu = menu;
	nibMenuBuild();
	buildingMenu = nil;
}
- (void)menuAction:(NSMenuItem *)item {
	nibMenuAction((int)item.tag);
}
@end

static NibDelegate *delegate;

void nib_set_icon(const void *png, int length) { iconData = [NSData dataWithBytes:png length:length]; }

void nib_menu_add(const char *label, int enabled, int tag) {
	if (!buildingMenu) return;
	NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:str(label) action:@selector(menuAction:) keyEquivalent:@""];
	item.target = delegate;
	item.enabled = enabled != 0;
	item.tag = tag;
	[buildingMenu addItem:item];
}

void nib_menu_separator(void) {
	if (buildingMenu) [buildingMenu addItem:[NSMenuItem separatorItem]];
}

void nib_run(void) {
	@autoreleasepool {
		[NSApplication sharedApplication];
		[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
		delegate = [NibDelegate new];
		NSApp.delegate = delegate;
		[NSApp run];
		if (delegate.item) {
			[[NSStatusBar systemStatusBar] removeStatusItem:delegate.item];
			delegate.item = nil;
		}
	}
}

void nib_quit(void) {
	laterOnMain(^{
		[NSApp stop:nil];
		// stop: ends the loop after the next event: send one.
		NSEvent *wake = [NSEvent otherEventWithType:NSEventTypeApplicationDefined location:NSZeroPoint modifierFlags:0
		                                  timestamp:0 windowNumber:0 context:nil subtype:0 data1:0 data2:0];
		[NSApp postEvent:wake atStart:YES];
	});
}

// --- hotkeys (DSK-02) ---

static EventHotKeyRef hotkeys[4];

static OSStatus hotkeyHandler(EventHandlerCallRef next, EventRef event, void *data) {
	EventHotKeyID id;
	if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL, sizeof(id), NULL, &id) == noErr) {
		nibHotkey((int)id.id);
	}
	return noErr;
}

// symbolicTaken: a system shortcut (Spotlight, input sources, Mission
// Control) that is on uses this key and these modifiers.
static BOOL symbolicTaken(uint32_t code, uint32_t mods) {
	CFArrayRef list = NULL;
	if (CopySymbolicHotKeys(&list) != noErr || list == NULL) return NO;
	const UInt32 mask = cmdKey | shiftKey | optionKey | controlKey;
	BOOL taken = NO;
	for (CFIndex i = 0; i < CFArrayGetCount(list) && !taken; i++) {
		CFDictionaryRef entry = (CFDictionaryRef)CFArrayGetValueAtIndex(list, i);
		CFBooleanRef enabled = (CFBooleanRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyEnabled);
		CFNumberRef codeRef = (CFNumberRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyCode);
		CFNumberRef modsRef = (CFNumberRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyModifiers);
		if (!enabled || !CFBooleanGetValue(enabled) || !codeRef || !modsRef) continue;
		SInt32 c = 0, m = 0;
		CFNumberGetValue(codeRef, kCFNumberSInt32Type, &c);
		CFNumberGetValue(modsRef, kCFNumberSInt32Type, &m);
		taken = (uint32_t)c == code && ((UInt32)m & mask) == (mods & mask);
	}
	CFRelease(list);
	return taken;
}

int nib_register_hotkey(int id, uint32_t code, uint32_t mods) {
	__block int result = 2;
	onMain(^{
		static BOOL handler;
		if (!handler) {
			EventTypeSpec spec = {kEventClassKeyboard, kEventHotKeyPressed};
			InstallApplicationEventHandler(&hotkeyHandler, 1, &spec, NULL, NULL);
			handler = YES;
		}
		if (id < 0 || id >= 4) return;
		if (hotkeys[id]) {
			UnregisterEventHotKey(hotkeys[id]);
			hotkeys[id] = NULL;
		}
		if (mods != 0 && symbolicTaken(code, mods)) {
			result = 1;
			return;
		}
		EventHotKeyID hotkeyID = {'NibH', (UInt32)id};
		EventHotKeyRef ref = NULL;
		OSStatus status = RegisterEventHotKey(code, mods, hotkeyID, GetApplicationEventTarget(), kEventHotKeyExclusive, &ref);
		if (status == noErr) {
			hotkeys[id] = ref;
			result = 0;
		} else {
			result = status == eventHotKeyExistsErr ? 1 : 2;
		}
	});
	return result;
}

void nib_unregister_hotkey(int id) {
	onMain(^{
		if (id >= 0 && id < 4 && hotkeys[id]) {
			UnregisterEventHotKey(hotkeys[id]);
			hotkeys[id] = NULL;
		}
	});
}

// --- the app in front, secure input, Accessibility (DSK-36, DSK-38) ---

static uint32_t frontWindowOf(pid_t pid) {
	uint32_t number = 0;
	CFArrayRef windows = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID);
	if (!windows) return 0;
	for (CFIndex i = 0; i < CFArrayGetCount(windows) && number == 0; i++) {
		NSDictionary *info = (__bridge NSDictionary *)CFArrayGetValueAtIndex(windows, i);
		if ([info[(id)kCGWindowOwnerPID] intValue] == pid && [info[(id)kCGWindowLayer] intValue] == 0) {
			number = [info[(id)kCGWindowNumber] unsignedIntValue];
		}
	}
	CFRelease(windows);
	return number;
}

int nib_frontmost(int32_t *pid, uint32_t *window) {
	__block pid_t front = 0;
	onMain(^{
		front = [[NSWorkspace sharedWorkspace] frontmostApplication].processIdentifier;
	});
	if (front <= 0) return 0;
	*pid = front;
	*window = frontWindowOf(front);
	return 1;
}

int nib_secure_input(void) { return IsSecureEventInputEnabled() ? 1 : 0; }

int nib_focused_secure_field(void) {
	if (!AXIsProcessTrusted()) return 0;
	AXUIElementRef system = AXUIElementCreateSystemWide();
	CFTypeRef focused = NULL;
	int secure = 0;
	if (AXUIElementCopyAttributeValue(system, kAXFocusedUIElementAttribute, &focused) == kAXErrorSuccess && focused) {
		CFTypeRef subrole = NULL;
		if (AXUIElementCopyAttributeValue((AXUIElementRef)focused, kAXSubroleAttribute, &subrole) == kAXErrorSuccess && subrole) {
			secure = CFGetTypeID(subrole) == CFStringGetTypeID() && CFStringCompare((CFStringRef)subrole, kAXSecureTextFieldSubrole, 0) == kCFCompareEqualTo;
			CFRelease(subrole);
		}
		CFRelease(focused);
	}
	CFRelease(system);
	return secure;
}

int nib_trusted(void) { return AXIsProcessTrusted() ? 1 : 0; }

void nib_open_accessibility(void) {
	onMain(^{
		NSDictionary *options = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
		AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
		NSURL *url = [NSURL URLWithString:@"x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"];
		[[NSWorkspace sharedWorkspace] openURL:url];
	});
}

int nib_modifiers_held(void) {
	CGEventFlags flags = CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState);
	return (flags & (kCGEventFlagMaskCommand | kCGEventFlagMaskShift | kCGEventFlagMaskControl | kCGEventFlagMaskAlternate)) ? 1 : 0;
}

int nib_send_chord(uint16_t key) {
	if (!AXIsProcessTrusted()) return 1;
	CGEventSourceRef source = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
	CGEventRef down = CGEventCreateKeyboardEvent(source, key, true);
	CGEventRef up = CGEventCreateKeyboardEvent(source, key, false);
	if (!down || !up) {
		if (down) CFRelease(down);
		if (up) CFRelease(up);
		if (source) CFRelease(source);
		return 2;
	}
	CGEventSetFlags(down, kCGEventFlagMaskCommand);
	CGEventSetFlags(up, kCGEventFlagMaskCommand);
	CGEventPost(kCGHIDEventTap, down);
	CGEventPost(kCGHIDEventTap, up);
	CFRelease(down);
	CFRelease(up);
	if (source) CFRelease(source);
	return 0;
}

int nib_activate(int32_t pid, uint32_t window) {
	__block BOOL ok = NO;
	onMain(^{
		NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
		if (!app || app.terminated) return;
		if (@available(macOS 14.0, *)) {
			[NSApp yieldActivationToApplication:app];
			ok = [app activateWithOptions:0];
		} else {
			ok = [app activateWithOptions:NSApplicationActivateIgnoringOtherApps];
		}
	});
	if (!ok) return 0;
	for (int i = 0; i < 50; i++) {
		__block pid_t front = 0;
		onMain(^{
			front = [[NSWorkspace sharedWorkspace] frontmostApplication].processIdentifier;
		});
		if (front == pid) return 1;
		usleep(10000);
	}
	return 1;
}

// --- the pasteboard (DSK-08, DSK-11, DSK-13) ---

static NSArray<NSPasteboardItem *> *copyItems(NSArray<NSPasteboardItem *> *items) {
	NSMutableArray *copies = [NSMutableArray array];
	for (NSPasteboardItem *item in items) {
		NSPasteboardItem *copy = [NSPasteboardItem new];
		for (NSPasteboardType type in item.types) {
			NSData *data = [item dataForType:type];
			if (data) [copy setData:data forType:type];
		}
		[copies addObject:copy];
	}
	return copies;
}

void *nib_clip_save(void) {
	__block NSArray *items = nil;
	onMain(^{
		items = copyItems([[NSPasteboard generalPasteboard] pasteboardItems] ?: @[]);
	});
	return (__bridge_retained void *)items;
}

void nib_clip_restore(void *snapshot) {
	NSArray *saved = (__bridge NSArray *)snapshot;
	onMain(^{
		NSPasteboard *board = [NSPasteboard generalPasteboard];
		// An item can be written once: write fresh copies.
		NSArray<NSPasteboardItem *> *items = copyItems(saved ?: @[]);
		[board prepareForNewContentsWithOptions:NSPasteboardContentsCurrentHostOnly];
		if (items.count > 0) {
			[items[0] setData:[NSData data] forType:kTransientType];
			[board writeObjects:items];
		}
	});
}

void nib_clip_release(void *snapshot) {
	if (snapshot) CFRelease(snapshot);
}

long nib_clip_seq(void) {
	__block long count = 0;
	onMain(^{
		count = (long)[[NSPasteboard generalPasteboard] changeCount];
	});
	return count;
}

char *nib_clip_text(void) {
	__block char *text = NULL;
	onMain(^{
		NSString *s = [[NSPasteboard generalPasteboard] stringForType:NSPasteboardTypeString];
		if (s) text = strdup(s.UTF8String ?: "");
	});
	return text;
}

@interface NibProvider : NSObject <NSPasteboardItemDataProvider>
@property(copy) NSString *text;
@end

@implementation NibProvider
- (void)pasteboard:(NSPasteboard *)pasteboard item:(NSPasteboardItem *)item provideDataForType:(NSPasteboardType)type {
	[item setString:self.text ?: @"" forType:type];
	nibClipboardRead();
}
- (void)pasteboardFinishedWithDataProvider:(NSPasteboard *)pasteboard {
}
@end

static NibProvider *provider;

void nib_clip_offer(const char *text) {
	NSString *s = str(text);
	onMain(^{
		NSPasteboard *board = [NSPasteboard generalPasteboard];
		[board prepareForNewContentsWithOptions:NSPasteboardContentsCurrentHostOnly];
		provider = [NibProvider new];
		provider.text = s;
		NSPasteboardItem *item = [NSPasteboardItem new];
		[item setDataProvider:provider forTypes:@[NSPasteboardTypeString]];
		[item setData:[NSData data] forType:kTransientType];
		[board writeObjects:@[item]];
	});
}

void nib_clip_put(const char *text) {
	NSString *s = str(text);
	onMain(^{
		NSPasteboard *board = [NSPasteboard generalPasteboard];
		[board prepareForNewContentsWithOptions:NSPasteboardContentsCurrentHostOnly];
		NSPasteboardItem *item = [NSPasteboardItem new];
		[item setString:s forType:NSPasteboardTypeString];
		[item setData:[NSData data] forType:kTransientType];
		[board writeObjects:@[item]];
	});
}

// --- the helper's windows ---

static int currentToken;
static NSMenu *currentMenu;
static BOOL currentModal;

@interface NibChoice : NSObject <NSMenuDelegate>
@property NSInteger chosen;
@property NSInteger highlighted;
@end

@implementation NibChoice
- (void)choose:(NSMenuItem *)item {
	self.chosen = item.tag;
}
- (void)menu:(NSMenu *)menu willHighlightItem:(NSMenuItem *)item {
	self.highlighted = item ? item.tag : 0;
}
@end

int nib_choose_mode(const char **labels, int count, int token) {
	NSMutableArray<NSString *> *names = [NSMutableArray array];
	for (int i = 0; i < count; i++) [names addObject:str(labels[i])];
	__block int chosen = 0;
	onMain(^{
		NSMenu *menu = [[NSMenu alloc] initWithTitle:@"Nib"];
		menu.autoenablesItems = NO;
		NibChoice *choice = [NibChoice new];
		menu.delegate = choice;
		for (int i = 0; i < count; i++) {
			NSString *key = i < 9 ? [NSString stringWithFormat:@"%d", i + 1] : @"";
			NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:names[i] action:@selector(choose:) keyEquivalent:key];
			item.keyEquivalentModifierMask = 0;
			item.target = choice;
			item.tag = i + 1;
			[menu addItem:item];
		}
		activateSelf();
		currentToken = token;
		currentMenu = menu;
		BOOL selected = [menu popUpMenuPositioningItem:nil atLocation:[NSEvent mouseLocation] inView:nil];
		currentMenu = nil;
		currentToken = 0;
		chosen = (int)choice.chosen;
		if (chosen == 0 && selected) chosen = (int)choice.highlighted;
	});
	return chosen;
}

static NSInteger runAlert(NSAlert *alert, int token) {
	activateSelf();
	alert.window.level = NSFloatingWindowLevel;
	currentToken = token;
	currentModal = YES;
	NSInteger response = [alert runModal];
	currentModal = NO;
	currentToken = 0;
	return response;
}

int nib_choose(const char *title, const char *text, const char **buttons, int count, int token) {
	NSString *t = str(title), *x = str(text);
	NSMutableArray<NSString *> *names = [NSMutableArray array];
	for (int i = 0; i < count; i++) [names addObject:str(buttons[i])];
	__block int result = -1;
	onMain(^{
		NSAlert *alert = [NSAlert new];
		alert.messageText = t;
		alert.informativeText = x;
		for (NSString *name in names) [alert addButtonWithTitle:name];
		NSInteger response = runAlert(alert, token);
		if (response >= NSAlertFirstButtonReturn && response < NSAlertFirstButtonReturn + count) {
			result = (int)(response - NSAlertFirstButtonReturn);
		}
	});
	return result;
}

char *nib_ask(const char *title, const char *label, const char *initial, int token, int *ok) {
	NSString *t = str(title), *l = str(label), *v = str(initial);
	__block char *text = NULL;
	__block int accepted = 0;
	onMain(^{
		NSAlert *alert = [NSAlert new];
		alert.messageText = t;
		alert.informativeText = l;
		[alert addButtonWithTitle:@"OK"];
		[alert addButtonWithTitle:@"Cancel"];
		NSTextField *field = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 320, 24)];
		field.stringValue = v;
		alert.accessoryView = field;
		[alert layout];
		alert.window.initialFirstResponder = field;
		if (runAlert(alert, token) == NSAlertFirstButtonReturn) {
			accepted = 1;
			text = strdup(field.stringValue.UTF8String ?: "");
		}
	});
	*ok = accepted;
	return text;
}

void nib_cancel(int token) {
	laterOnMain(^{
		if (token == 0 || token != currentToken) return;
		if (currentMenu) [currentMenu cancelTracking];
		if (currentModal) [NSApp abortModal];
	});
}

@interface NibProgress : NSObject
@property(strong) NSPanel *panel;
@property(strong) NSTextField *label;
@property int ident;
- (void)cancel:(id)sender;
@end

@implementation NibProgress
- (void)cancel:(id)sender {
	nibProgressCancel(self.ident);
}
@end

static NSMutableDictionary<NSNumber *, NibProgress *> *progresses;

void nib_progress_show(int ident, const char *text) {
	NSString *s = str(text);
	onMain(^{
		if (!progresses) progresses = [NSMutableDictionary dictionary];
		NibProgress *p = [NibProgress new];
		p.ident = ident;
		NSRect frame = NSMakeRect(0, 0, 300, 84);
		p.panel = [[NSPanel alloc] initWithContentRect:frame
		                                    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskUtilityWindow | NSWindowStyleMaskNonactivatingPanel
		                                      backing:NSBackingStoreBuffered
		                                        defer:NO];
		p.panel.title = @"Nib";
		p.panel.level = NSFloatingWindowLevel;
		p.panel.hidesOnDeactivate = NO;
		p.panel.releasedWhenClosed = NO;
		p.label = [NSTextField labelWithString:s];
		p.label.frame = NSMakeRect(16, 46, 268, 20);
		NSButton *cancel = [NSButton buttonWithTitle:@"Cancel" target:p action:@selector(cancel:)];
		cancel.frame = NSMakeRect(196, 10, 92, 28);
		[p.panel.contentView addSubview:p.label];
		[p.panel.contentView addSubview:cancel];
		NSRect area = [NSScreen mainScreen].visibleFrame;
		NSRect outer = p.panel.frame;
		[p.panel setFrameOrigin:NSMakePoint(NSMaxX(area) - outer.size.width - 16, NSMinY(area) + 16)];
		[p.panel orderFrontRegardless];
		progresses[@(ident)] = p;
	});
}

void nib_progress_update(int ident, const char *text) {
	NSString *s = str(text);
	laterOnMain(^{
		progresses[@(ident)].label.stringValue = s;
	});
}

void nib_progress_close(int ident) {
	onMain(^{
		NibProgress *p = progresses[@(ident)];
		[p.panel orderOut:nil];
		[progresses removeObjectForKey:@(ident)];
	});
}

static NSMutableArray<NSPanel *> *toasts;

void nib_notify(const char *title, const char *text) {
	NSString *t = str(title), *x = str(text);
	laterOnMain(^{
		if (!toasts) toasts = [NSMutableArray array];
		NSTextField *heading = [NSTextField labelWithString:t];
		heading.font = [NSFont boldSystemFontOfSize:[NSFont systemFontSize]];
		NSTextField *body = [NSTextField wrappingLabelWithString:x];
		CGFloat width = 300;
		NSSize bodySize = [body.cell cellSizeForBounds:NSMakeRect(0, 0, width, 10000)];
		CGFloat height = 16 + 18 + 4 + bodySize.height + 16;
		NSPanel *panel = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, width + 32, height)
		                                            styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
		                                              backing:NSBackingStoreBuffered
		                                                defer:NO];
		panel.level = NSStatusWindowLevel;
		panel.hidesOnDeactivate = NO;
		panel.releasedWhenClosed = NO;
		panel.backgroundColor = [NSColor windowBackgroundColor];
		panel.hasShadow = YES;
		heading.frame = NSMakeRect(16, height - 16 - 18, width, 18);
		body.frame = NSMakeRect(16, 16, width, bodySize.height);
		[panel.contentView addSubview:heading];
		[panel.contentView addSubview:body];
		NSRect area = [NSScreen mainScreen].visibleFrame;
		[panel setFrameOrigin:NSMakePoint(NSMaxX(area) - panel.frame.size.width - 16, NSMaxY(area) - panel.frame.size.height - 16 - 90 * (CGFloat)toasts.count)];
		[panel orderFrontRegardless];
		[toasts addObject:panel];
		double seconds = MIN(12.0, 4.0 + x.length * 0.04);
		dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(seconds * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
			[panel orderOut:nil];
			[toasts removeObject:panel];
		});
	});
}

// --- for the tests on the macOS runner ---

int nib_clip_has(const char *type) {
	NSString *t = str(type);
	__block int has = 0;
	onMain(^{
		for (NSPasteboardItem *item in [[NSPasteboard generalPasteboard] pasteboardItems]) {
			if ([item.types containsObject:t]) has = 1;
		}
	});
	return has;
}

int nib_first_symbolic(uint32_t *code, uint32_t *mods) {
	CFArrayRef list = NULL;
	if (CopySymbolicHotKeys(&list) != noErr || list == NULL) return 0;
	int found = 0;
	for (CFIndex i = 0; i < CFArrayGetCount(list) && !found; i++) {
		CFDictionaryRef entry = (CFDictionaryRef)CFArrayGetValueAtIndex(list, i);
		CFBooleanRef enabled = (CFBooleanRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyEnabled);
		CFNumberRef codeRef = (CFNumberRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyCode);
		CFNumberRef modsRef = (CFNumberRef)CFDictionaryGetValue(entry, kHISymbolicHotKeyModifiers);
		if (!enabled || !CFBooleanGetValue(enabled) || !codeRef || !modsRef) continue;
		SInt32 c = 0, m = 0;
		CFNumberGetValue(codeRef, kCFNumberSInt32Type, &c);
		CFNumberGetValue(modsRef, kCFNumberSInt32Type, &m);
		if (c >= 0 && c < 0x80 && (m & (cmdKey | shiftKey | optionKey | controlKey)) != 0) {
			*code = (uint32_t)c;
			*mods = (uint32_t)m & (cmdKey | shiftKey | optionKey | controlKey);
			found = 1;
		}
	}
	CFRelease(list);
	return found;
}
