#import <Cocoa/Cocoa.h>
#import <UserNotifications/UserNotifications.h>

static NSString *SanitizeUrl(NSString *raw) {
  if (raw.length == 0) return nil;
  NSURL *url = [NSURL URLWithString:raw];
  NSString *scheme = url.scheme.lowercaseString;
  return (url && ([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) ? url.absoluteString : nil;
}

@interface DshNotifyDelegate : NSObject <NSApplicationDelegate, UNUserNotificationCenterDelegate>
@property(nonatomic, copy) NSString *titleText;
@property(nonatomic, copy) NSString *bodyText;
@property(nonatomic, copy) NSString *openUrl;
@property(nonatomic, copy) NSString *noteId;
@property(nonatomic, assign) BOOL checkAuthOnly;
@property(nonatomic, assign) BOOL hasDeliveryArgs;
@property(nonatomic, assign) BOOL acked;
@end

@implementation DshNotifyDelegate

- (void)openSafeUrl:(NSString *)raw {
  NSString *safe = SanitizeUrl(raw);
  if (safe.length > 0) [NSWorkspace.sharedWorkspace openURL:[NSURL URLWithString:safe]];
}

- (void)emitAck:(BOOL)ok auth:(NSInteger)auth alert:(NSInteger)alert style:(NSInteger)style error:(NSString *)err {
  if (self.acked) return;
  self.acked = YES;
  BOOL alertEnabled = (alert == UNNotificationSettingEnabled);
  BOOL authorized = (auth == UNAuthorizationStatusAuthorized);
  if (ok) {
    fprintf(stdout, "{\"ok\":true,\"authorized\":%s,\"alertEnabled\":%s,\"authStatus\":%ld,\"alertSetting\":%ld,\"alertStyle\":%ld}\n",
            authorized ? "true" : "false", alertEnabled ? "true" : "false", (long)auth, (long)alert, (long)style);
  } else {
    fprintf(stdout, "{\"ok\":false,\"authorized\":%s,\"alertEnabled\":%s,\"authStatus\":%ld,\"alertSetting\":%ld,\"alertStyle\":%ld,\"error\":\"%s\"}\n",
            authorized ? "true" : "false", alertEnabled ? "true" : "false", (long)auth, (long)alert, (long)style,
            (err ?: @"failed").UTF8String);
  }
  fflush(stdout);
}

- (void)terminateSoon {
  dispatch_async(dispatch_get_main_queue(), ^{ [NSApp terminate:nil]; });
}

- (void)deliverWithSettings:(UNNotificationSettings *)s center:(UNUserNotificationCenter *)center {
  BOOL authorized = (s.authorizationStatus == UNAuthorizationStatusAuthorized);
  BOOL alertEnabled = (s.alertSetting == UNNotificationSettingEnabled);
  if (!authorized) {
    [self emitAck:NO auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:@"not-authorized"];
    [self terminateSoon];
    return;
  }
  if (!alertEnabled) {
    [self emitAck:NO auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:@"alerts-disabled"];
    [self terminateSoon];
    return;
  }

  UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
  content.title = self.titleText ?: @"DeepSeek Harness";
  content.body = self.bodyText.length > 0 ? self.bodyText : content.title;
  content.sound = [UNNotificationSound defaultSound];
  if (self.openUrl.length > 0) content.userInfo = @{ @"openUrl": self.openUrl };

  UNNotificationRequest *req = [UNNotificationRequest requestWithIdentifier:self.noteId content:content trigger:nil];
  [center addNotificationRequest:req withCompletionHandler:^(NSError *err) {
    if (err != nil) {
      [self emitAck:NO auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:@"add-request-failed"];
      [self terminateSoon];
      return;
    }
    [self emitAck:YES auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:nil];
    dispatch_async(dispatch_get_main_queue(), ^{
      if (self.openUrl.length > 0) {
        [self performSelector:@selector(finishLinger) withObject:nil afterDelay:15.0];
      } else {
        [NSApp terminate:nil];
      }
    });
  }];
}

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
  UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
  center.delegate = self;

  NSArray<NSString *> *args = NSProcessInfo.processInfo.arguments;
  self.titleText = @"DeepSeek Harness";
  self.bodyText = @"";
  NSString *group = nil;
  for (NSUInteger i = 1; i < args.count; i++) {
    NSString *arg = args[i];
    if ([arg isEqualToString:@"--check-auth"]) { self.checkAuthOnly = YES; continue; }
    if (i + 1 >= args.count) break;
    NSString *val = args[i + 1];
    if ([arg isEqualToString:@"--title"]) { self.titleText = val; self.hasDeliveryArgs = YES; i++; }
    else if ([arg isEqualToString:@"--message"]) { self.bodyText = val; self.hasDeliveryArgs = YES; i++; }
    else if ([arg isEqualToString:@"--group"]) { group = val; i++; }
    else if ([arg isEqualToString:@"--open"]) { self.openUrl = SanitizeUrl(val); i++; }
  }
  self.noteId = group.length > 0 ? group : [[NSUUID UUID] UUIDString];

  // Launched by macOS Notification Center click (no CLI delivery flags): wait briefly for didReceiveNotificationResponse.
  if (!self.hasDeliveryArgs && !self.checkAuthOnly) {
    [self performSelector:@selector(finishLinger) withObject:nil afterDelay:3.0];
    return;
  }

  [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *s) {
    if (self.checkAuthOnly) {
      BOOL ready = (s.authorizationStatus == UNAuthorizationStatusAuthorized && s.alertSetting == UNNotificationSettingEnabled);
      [self emitAck:ready auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:ready ? nil : @"not-authorized"];
      [self terminateSoon];
      return;
    }
    if (s.authorizationStatus == UNAuthorizationStatusNotDetermined) {
      NSString *bid = NSBundle.mainBundle.bundleIdentifier;
      NSArray<NSRunningApplication *> *running = bid ? [NSRunningApplication runningApplicationsWithBundleIdentifier:bid] : @[];
      if (running.count > 1) {
        [self emitAck:NO auth:s.authorizationStatus alert:s.alertSetting style:s.alertStyle error:@"permission-pending"];
        [self terminateSoon];
        return;
      }
      dispatch_async(dispatch_get_main_queue(), ^{
        [self performSelector:@selector(finishLinger) withObject:nil afterDelay:600.0];
      });
      [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound)
                            completionHandler:^(BOOL granted, NSError *err) {
        [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *s2) {
          if (!granted || err != nil) {
            [self emitAck:NO auth:s2.authorizationStatus alert:s2.alertSetting style:s2.alertStyle error:@"not-authorized"];
            [self terminateSoon];
            return;
          }
          [self deliverWithSettings:s2 center:center];
        }];
      }];
      return;
    }
    [self deliverWithSettings:s center:center];
  }];
}

- (void)finishLinger { [NSApp terminate:nil]; }

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
  completionHandler(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
  [self openSafeUrl:(response.notification.request.content.userInfo[@"openUrl"] ?: self.openUrl)];
  completionHandler();
  [self terminateSoon];
}

@end

int main(int argc, const char *argv[]) {
  @autoreleasepool {
    NSApplication *app = NSApplication.sharedApplication;
    DshNotifyDelegate *delegate = [[DshNotifyDelegate alloc] init];
    app.delegate = delegate;
    [app setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [app run];
  }
  return 0;
}
