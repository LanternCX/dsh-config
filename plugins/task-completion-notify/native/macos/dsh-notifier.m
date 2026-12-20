#import <Cocoa/Cocoa.h>

static NSString *SanitizeOpenUrl(NSString *rawUrl) {
  if (rawUrl.length == 0) return nil;
  NSURL *parsed = [NSURL URLWithString:rawUrl];
  if (!parsed) return nil;
  NSString *scheme = parsed.scheme.lowercaseString;
  if (![scheme isEqualToString:@"http"] && ![scheme isEqualToString:@"https"]) {
    return nil;
  }
  return parsed.absoluteString;
}

static void PrintJsonString(FILE *stream, NSString *value) {
  fputc('"', stream);
  const char *utf8 = value.UTF8String ?: "";
  for (const unsigned char *p = (const unsigned char *)utf8; *p; p++) {
    switch (*p) {
      case '"':  fputs("\\\"", stream); break;
      case '\\': fputs("\\\\", stream); break;
      case '\b': fputs("\\b", stream); break;
      case '\f': fputs("\\f", stream); break;
      case '\n': fputs("\\n", stream); break;
      case '\r': fputs("\\r", stream); break;
      case '\t': fputs("\\t", stream); break;
      default:
        if (*p < 0x20) {
          fprintf(stream, "\\u%04x", *p);
        } else {
          fputc(*p, stream);
        }
        break;
    }
  }
  fputc('"', stream);
}

@interface DshNotifyDelegate : NSObject <NSApplicationDelegate, NSUserNotificationCenterDelegate>
@property(nonatomic, copy) NSString *openUrl;
@property(nonatomic, copy) NSString *noteIdentifier;
@property(nonatomic, assign) double lingerSeconds;
@property(nonatomic, assign) NSInteger ackAttempts;
@property(nonatomic, assign) BOOL ackSent;
@end

@implementation DshNotifyDelegate

- (void)openValidatedUrl:(NSString *)rawUrl {
  NSString *safeUrl = SanitizeOpenUrl(rawUrl);
  if (safeUrl.length > 0) {
    [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:safeUrl]];
  }
}

- (void)emitJsonAckOk:(BOOL)ok
                 mode:(NSString *)mode
                found:(BOOL)found
            delivered:(NSUInteger)deliveredCount
              removed:(NSInteger)removedCount
                error:(NSString *)errorMsg {
  if (self.ackSent) return;
  self.ackSent = YES;

  NSString *bundleId = NSBundle.mainBundle.bundleIdentifier ?: @"";
  fprintf(stdout, "{\"ok\":%s,\"mode\":", ok ? "true" : "false");
  PrintJsonString(stdout, mode ?: @"deliver");
  if ([mode isEqualToString:@"deliver"]) {
    fprintf(stdout, ",\"found\":%s", found ? "true" : "false");
  }
  fprintf(stdout, ",\"delivered\":%lu", (unsigned long)deliveredCount);
  if (removedCount >= 0) {
    fprintf(stdout, ",\"removed\":%ld", (long)removedCount);
  }
  fprintf(stdout, ",\"identifier\":");
  PrintJsonString(stdout, self.noteIdentifier ?: @"");
  fprintf(stdout, ",\"bundleId\":");
  PrintJsonString(stdout, bundleId);
  fprintf(stdout, ",\"pid\":%d,\"lingerSeconds\":%.1f", (int)getpid(), self.lingerSeconds);
  if (errorMsg.length > 0) {
    fprintf(stdout, ",\"error\":");
    PrintJsonString(stdout, errorMsg);
  }
  fprintf(stdout, "}\n");
  fflush(stdout);
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  NSUserNotificationCenter *center = NSUserNotificationCenter.defaultUserNotificationCenter;
  center.delegate = self;

  // Handle activation when macOS relaunches the .app after a user clicks a
  // previously delivered notification in Notification Center.
  NSUserNotification *launchedNote =
      notification.userInfo[NSApplicationLaunchUserNotificationKey];
  if (launchedNote != nil) {
    NSString *urlFromNote = launchedNote.userInfo[@"openUrl"];
    [self openValidatedUrl:urlFromNote];
    [center removeDeliveredNotification:launchedNote];
    [NSApp terminate:nil];
    return;
  }

  NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
  NSString *title = @"DeepSeek Harness";
  NSString *subtitle = nil;
  NSString *body = @"";
  NSString *group = nil;
  NSString *openUrl = nil;
  NSString *removeId = nil;
  BOOL silent = NO;
  BOOL checkOnly = NO;
  BOOL clearDelivered = NO;
  BOOL hasCustomLinger = NO;
  double lingerSeconds = 0.0;

  for (NSUInteger i = 1; i < args.count; i++) {
    NSString *arg = args[i];
    if ([arg isEqualToString:@"--silent"]) {
      silent = YES;
    } else if ([arg isEqualToString:@"--check-only"]) {
      checkOnly = YES;
    } else if ([arg isEqualToString:@"--clear-delivered"]) {
      clearDelivered = YES;
    } else if (i + 1 < args.count) {
      NSString *val = args[i + 1];
      if ([arg isEqualToString:@"--title"]) {
        title = val;
        i++;
      } else if ([arg isEqualToString:@"--subtitle"]) {
        subtitle = val;
        i++;
      } else if ([arg isEqualToString:@"--message"]) {
        body = val;
        i++;
      } else if ([arg isEqualToString:@"--group"]) {
        group = val;
        i++;
      } else if ([arg isEqualToString:@"--open"]) {
        openUrl = SanitizeOpenUrl(val);
        i++;
      } else if ([arg isEqualToString:@"--remove"]) {
        removeId = val;
        i++;
      } else if ([arg isEqualToString:@"--linger"]) {
        lingerSeconds = [val doubleValue];
        if (lingerSeconds < 0.0) lingerSeconds = 0.0;
        if (lingerSeconds > 120.0) lingerSeconds = 120.0;
        hasCustomLinger = YES;
        i++;
      }
    }
  }

  if (clearDelivered) {
    NSArray<NSUserNotification *> *existing = center.deliveredNotifications;
    NSUInteger count = existing.count;
    [center removeAllDeliveredNotifications];
    self.lingerSeconds = 0.0;
    [self emitJsonAckOk:YES
                   mode:@"clear-delivered"
                  found:NO
              delivered:0
                removed:(NSInteger)count
                  error:nil];
    [NSApp terminate:nil];
    return;
  }

  if (removeId.length > 0) {
    NSUInteger removed = 0;
    for (NSUserNotification *item in center.deliveredNotifications) {
      if ([item.identifier isEqualToString:removeId]) {
        [center removeDeliveredNotification:item];
        removed += 1;
      }
    }
    self.noteIdentifier = removeId;
    self.lingerSeconds = 0.0;
    [self emitJsonAckOk:YES
                   mode:@"remove"
                  found:(removed > 0)
              delivered:center.deliveredNotifications.count
                removed:(NSInteger)removed
                  error:nil];
    [NSApp terminate:nil];
    return;
  }

  if (checkOnly) {
    self.lingerSeconds = 0.0;
    [self emitJsonAckOk:YES
                   mode:@"check-only"
                  found:NO
              delivered:center.deliveredNotifications.count
                removed:-1
                  error:nil];
    [NSApp terminate:nil];
    return;
  }

  if (body.length == 0) {
    body = title;
  }
  if (!hasCustomLinger) {
    lingerSeconds = openUrl.length > 0 ? 20.0 : 0.0;
  }

  self.openUrl = openUrl;
  self.lingerSeconds = lingerSeconds;
  self.noteIdentifier =
      group.length > 0 ? group : [[NSUUID UUID] UUIDString];

  // Clear any stale delivered notification with the exact same identifier so
  // delivery confirmation only matches this invocation's notification.
  for (NSUserNotification *existing in center.deliveredNotifications) {
    if ([existing.identifier isEqualToString:self.noteIdentifier]) {
      [center removeDeliveredNotification:existing];
    }
  }

  NSUserNotification *note = [[NSUserNotification alloc] init];
  note.identifier = self.noteIdentifier;
  note.title = title;
  if (subtitle.length > 0) {
    note.subtitle = subtitle;
  }
  note.informativeText = body;
  if (!silent) {
    note.soundName = NSUserNotificationDefaultSoundName;
  }
  if (openUrl.length > 0) {
    note.userInfo = @{ @"openUrl": openUrl };
  }

  [center deliverNotification:note];
  self.ackAttempts = 0;
  [self performSelector:@selector(checkDeliveredAndAck) withObject:nil afterDelay:0.25];
}

- (void)checkDeliveredAndAck {
  NSUserNotificationCenter *center = NSUserNotificationCenter.defaultUserNotificationCenter;
  NSArray<NSUserNotification *> *delivered = center.deliveredNotifications;
  NSUInteger count = delivered.count;
  BOOL found = NO;
  for (NSUserNotification *item in delivered) {
    if ([item.identifier isEqualToString:self.noteIdentifier]) {
      found = YES;
      break;
    }
  }

  // Up to 5 checks total (0.25s * 5 = 1.25s max), well within Node's 5s ack timeout.
  if (!found && self.ackAttempts < 4) {
    self.ackAttempts += 1;
    [self performSelector:@selector(checkDeliveredAndAck) withObject:nil afterDelay:0.25];
    return;
  }

  if (!found) {
    self.lingerSeconds = 0.0;
    [self emitJsonAckOk:NO
                   mode:@"deliver"
                  found:NO
              delivered:count
                removed:-1
                  error:@"delivery-not-confirmed"];
    [NSApp terminate:nil];
    return;
  }

  [self emitJsonAckOk:YES
                 mode:@"deliver"
                found:YES
            delivered:count
              removed:-1
                error:nil];

  if (self.lingerSeconds > 0.0) {
    [self performSelector:@selector(finishLinger) withObject:nil afterDelay:self.lingerSeconds];
  } else {
    [NSApp terminate:nil];
  }
}

- (void)finishLinger {
  [NSApp terminate:nil];
}

- (BOOL)userNotificationCenter:(NSUserNotificationCenter *)center
     shouldPresentNotification:(NSUserNotification *)notification {
  return YES;
}

- (void)userNotificationCenter:(NSUserNotificationCenter *)center
       didActivateNotification:(NSUserNotification *)notification {
  NSString *targetUrl = notification.userInfo[@"openUrl"] ?: self.openUrl;
  [self openValidatedUrl:targetUrl];
  [center removeDeliveredNotification:notification];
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
