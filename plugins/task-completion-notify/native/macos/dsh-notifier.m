#import <Cocoa/Cocoa.h>

static NSString *SanitizeUrl(NSString *raw) {
  if (raw.length == 0) return nil;
  NSURL *url = [NSURL URLWithString:raw];
  NSString *scheme = url.scheme.lowercaseString;
  return (url && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) ? url.absoluteString : nil;
}

@interface DshNotifyDelegate : NSObject <NSApplicationDelegate, NSUserNotificationCenterDelegate>
@property(nonatomic, copy) NSString *openUrl;
@property(nonatomic, copy) NSString *noteId;
@property(nonatomic, assign) NSInteger checks;
@property(nonatomic, assign) BOOL acked;
@end

@implementation DshNotifyDelegate

- (void)openSafeUrl:(NSString *)raw {
  NSString *safe = SanitizeUrl(raw);
  if (safe.length > 0) [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:safe]];
}

- (void)emitAck:(BOOL)ok error:(NSString *)err {
  if (self.acked) return;
  self.acked = YES;
  if (ok) {
    fprintf(stdout, "{\"ok\":true}\n");
  } else {
    fprintf(stdout, "{\"ok\":false,\"error\":\"%s\"}\n", (err ?: @"failed").UTF8String);
  }
  fflush(stdout);
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSUserNotificationCenter *center = NSUserNotificationCenter.defaultUserNotificationCenter;
  center.delegate = self;

  NSUserNotification *launched = notification.userInfo[NSApplicationLaunchUserNotificationKey];
  if (launched != nil) {
    [self openSafeUrl:launched.userInfo[@"openUrl"]];
    [center removeDeliveredNotification:launched];
    [NSApp terminate:nil];
    return;
  }

  NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
  NSString *title = @"DeepSeek Harness", *body = @"", *group = nil, *openUrl = nil;
  for (NSUInteger i = 1; i + 1 < args.count; i++) {
    NSString *arg = args[i], *val = args[i + 1];
    if ([arg isEqualToString:@"--title"]) { title = val; i++; }
    else if ([arg isEqualToString:@"--message"]) { body = val; i++; }
    else if ([arg isEqualToString:@"--group"]) { group = val; i++; }
    else if ([arg isEqualToString:@"--open"]) { openUrl = SanitizeUrl(val); i++; }
  }
  if (body.length == 0) body = title;

  self.openUrl = openUrl;
  self.noteId = group.length > 0 ? group : [[NSUUID UUID] UUIDString];
  for (NSUserNotification *n in center.deliveredNotifications) {
    if ([n.identifier isEqualToString:self.noteId]) [center removeDeliveredNotification:n];
  }

  NSUserNotification *note = [[NSUserNotification alloc] init];
  note.identifier = self.noteId;
  note.title = title;
  note.informativeText = body;
  note.soundName = NSUserNotificationDefaultSoundName;
  if (openUrl.length > 0) note.userInfo = @{ @"openUrl": openUrl };

  [center deliverNotification:note];
  self.checks = 0;
  [self performSelector:@selector(confirmDelivery) withObject:nil afterDelay:0.25];
}

- (void)confirmDelivery {
  NSUserNotificationCenter *center = NSUserNotificationCenter.defaultUserNotificationCenter;
  BOOL found = NO;
  for (NSUserNotification *n in center.deliveredNotifications) {
    if ([n.identifier isEqualToString:self.noteId]) { found = YES; break; }
  }
  if (!found && self.checks < 4) {
    self.checks += 1;
    [self performSelector:@selector(confirmDelivery) withObject:nil afterDelay:0.25];
    return;
  }
  [self emitAck:found error:found ? nil : @"delivery-not-confirmed"];
  if (found && self.openUrl.length > 0) {
    [self performSelector:@selector(finishLinger) withObject:nil afterDelay:15.0];
  } else {
    [NSApp terminate:nil];
  }
}

- (void)finishLinger { [NSApp terminate:nil]; }

- (BOOL)userNotificationCenter:(NSUserNotificationCenter *)center shouldPresentNotification:(NSUserNotification *)note {
  return YES;
}

- (void)userNotificationCenter:(NSUserNotificationCenter *)center didActivateNotification:(NSUserNotification *)note {
  [self openSafeUrl:(note.userInfo[@"openUrl"] ?: self.openUrl)];
  [center removeDeliveredNotification:note];
  [NSApp terminate:nil];
}

@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    DshNotifyDelegate *delegate = [[DshNotifyDelegate alloc] init];
    app.delegate = delegate;
    [app setActivationPolicy:NSApplicationActivationPolicyProhibited];
    [app run];
  }
  return 0;
}
