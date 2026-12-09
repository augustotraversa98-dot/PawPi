// A throwaway iOS app that schedules, reads, cancels and delivers local notifications and prints what iOS reports,
// using expo-notifications' OWN serializer (copied in by run.sh), so the output is exactly what
// getAllScheduledNotificationsAsync() / getPresentedNotificationsAsync() hand to JavaScript. Simulator only; never shipped.
//
//   Probe seed            schedule the sample set, print PENDING <json>
//   Probe read            print PENDING <json>
//   Probe cancel ID...    cancel those identifiers, print PENDING <json>
//   Probe deliver         schedule two repeating copies for the next minute, wait for them, print SHOWN <json>
#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>
#import <EXNotifications/EXNotificationSerializer.h>

static UNUserNotificationCenter *C(void) { return UNUserNotificationCenter.currentNotificationCenter; }

static void add(NSString *ident, NSString *title, NSString *body, NSDictionary *info, UNNotificationTrigger *trg) {
  UNMutableNotificationContent *c = [UNMutableNotificationContent new];
  c.title = title; c.body = body; c.sound = UNNotificationSound.defaultSound;
  if (info) c.userInfo = info;
  dispatch_semaphore_t s = dispatch_semaphore_create(0);
  [C() addNotificationRequest:[UNNotificationRequest requestWithIdentifier:ident content:c trigger:trg]
        withCompletionHandler:^(NSError *e) { if (e) printf("ADD_ERR %s\n", e.description.UTF8String); dispatch_semaphore_signal(s); }];
  dispatch_semaphore_wait(s, DISPATCH_TIME_FOREVER);
}

static UNCalendarNotificationTrigger *repeatingAt(NSInteger hour, NSInteger minute) {
  NSDateComponents *dc = [NSDateComponents new]; dc.hour = hour; dc.minute = minute;
  return [UNCalendarNotificationTrigger triggerWithDateMatchingComponents:dc repeats:YES];
}

static UNTimeIntervalNotificationTrigger *inSeconds(NSTimeInterval s) {
  return [UNTimeIntervalNotificationTrigger triggerWithTimeInterval:s repeats:NO];
}

static NSString *uuid(void) { return NSUUID.UUID.UUIDString.lowercaseString; }

static void print(NSString *label, NSArray *items) {
  NSData *j = [NSJSONSerialization dataWithJSONObject:items options:NSJSONWritingSortedKeys error:nil];
  printf("%s %s\n", label.UTF8String, [[NSString alloc] initWithData:j encoding:NSUTF8StringEncoding].UTF8String);
}

static void dumpPending(void) {
  dispatch_semaphore_t s = dispatch_semaphore_create(0);
  [C() getPendingNotificationRequestsWithCompletionHandler:^(NSArray<UNNotificationRequest *> *reqs) {
    NSMutableArray *out = [NSMutableArray new];
    BOOL repeatsAreBooleans = YES;
    for (UNNotificationRequest *r in reqs) {
      NSDictionary *d = [EXNotificationSerializer serializedNotificationRequest:r];
      id rep = ((NSDictionary *)d[@"trigger"])[@"repeats"];
      // The exact test expo-modules-core applies before it hands a number to JavaScript as a boolean.
      if (![rep isKindOfClass:[@YES class]]) repeatsAreBooleans = NO;
      [out addObject:d];
    }
    printf("REPEATS_ARE_BOOLEANS %d\n", repeatsAreBooleans);
    print(@"PENDING", out);
    dispatch_semaphore_signal(s);
  }];
  dispatch_semaphore_wait(s, DISPATCH_TIME_FOREVER);
}

static void dumpShown(void) {
  dispatch_semaphore_t s = dispatch_semaphore_create(0);
  [C() getDeliveredNotificationsWithCompletionHandler:^(NSArray<UNNotification *> *list) {
    NSMutableArray *out = [NSMutableArray new];
    for (UNNotification *n in list) [out addObject:[EXNotificationSerializer serializedNotification:n]];
    print(@"SHOWN", out);
    dispatch_semaphore_signal(s);
  }];
  dispatch_semaphore_wait(s, DISPATCH_TIME_FOREVER);
}

@interface D : UIResponder <UIApplicationDelegate, UNUserNotificationCenterDelegate> @end
@implementation D
// In the foreground iOS only puts a notification in the list when the app asks it to.
- (void)userNotificationCenter:(UNUserNotificationCenter *)c willPresentNotification:(UNNotification *)n withCompletionHandler:(void (^)(UNNotificationPresentationOptions))h {
  h(UNNotificationPresentationOptionList | UNNotificationPresentationOptionBanner);
}
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)o {
  NSArray *args = NSProcessInfo.processInfo.arguments;
  NSString *phase = args.count > 1 ? args[1] : @"read";
  C().delegate = self;
  dispatch_async(dispatch_get_global_queue(0, 0), ^{
    dispatch_semaphore_t s = dispatch_semaphore_create(0);
    // Provisional authorization: no permission prompt, notifications are delivered quietly to the list.
    [C() requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionProvisional)
                       completionHandler:^(BOOL g, NSError *e) { printf("AUTH granted=%d\n", g); dispatch_semaphore_signal(s); }];
    dispatch_semaphore_wait(s, DISPATCH_TIME_FOREVER);

    if ([phase isEqualToString:@"seed"]) {
      [C() removeAllPendingNotificationRequests];
      NSString *named = @"A Mango le encantaría verte hoy 🐾";
      NSString *generic = @"A tu mascota le encantaría verte hoy 🐾";
      // Builds up to 1.0.5 (build 32): a random id, no data, a DAILY 10:00 trigger. Two copies, plus one with the generic text.
      add(uuid(), @"PawPi", named, nil, repeatingAt(10, 0));
      add(uuid(), @"PawPi", named, nil, repeatingAt(10, 0));
      add(uuid(), @"PawPi", generic, nil, repeatingAt(10, 0));
      // Build 33 and later: the fixed id and the daily_return marker.
      add(@"pawpi-daily-return", @"PawPi", named, @{@"kind": @"daily_return"}, repeatingAt(10, 0));
      // A repeating notification of a kind we do not know about, twice with the same text.
      add(uuid(), @"Stretch time", @"Five minutes of stretching", nil, repeatingAt(20, 30));
      add(uuid(), @"Stretch time", @"Five minutes of stretching", nil, repeatingAt(20, 30));
      // Two dogs with the same name: identical one-off reminders that must never be treated as copies.
      add(@"reminder_1_m_2026-12-02", @"🍽️ Breakfast", @"Time for Mango's breakfast", @{@"reminderId": @"reminder_1_m_2026-12-02", @"petId": @1, @"type": @"feeding"}, inSeconds(86400));
      sleep(2);
      add(@"reminder_2_m_2026-12-02", @"🍽️ Breakfast", @"Time for Mango's breakfast", @{@"reminderId": @"reminder_2_m_2026-12-02", @"petId": @2, @"type": @"feeding"}, inSeconds(86400));
      // A streak-save and a setup nudge.
      add(uuid(), @"PawPi", @"Keep the streak going", @{@"category": @"streak", @"petId": @1}, inSeconds(172800));
      add(uuid(), @"PawPi", @"Want a hand setting a reminder?", @{@"category": @"care", @"nudge": @"reminder_setup", @"petId": @1}, inSeconds(259200));
      dumpPending();
    } else if ([phase isEqualToString:@"cancel"]) {
      NSMutableArray *ids = [NSMutableArray new];
      for (NSUInteger i = 2; i < args.count; i++) [ids addObject:args[i]];
      [C() removePendingNotificationRequestsWithIdentifiers:ids];
      sleep(1);
      dumpPending();
    } else if ([phase isEqualToString:@"deliver"]) {
      [C() removeAllPendingNotificationRequests];
      [C() removeAllDeliveredNotifications];
      NSCalendar *cal = NSCalendar.currentCalendar;
      NSDate *next = [NSDate dateWithTimeIntervalSinceNow:60];
      NSDateComponents *t = [cal components:(NSCalendarUnitHour | NSCalendarUnitMinute) fromDate:next];
      // Two repeating copies with different ids and the same text, firing at the next minute.
      add(uuid(), @"PawPi", @"A Mango le encantaría verte hoy 🐾", nil, repeatingAt(t.hour, t.minute));
      add(@"pawpi-daily-return", @"PawPi", @"A Mango le encantaría verte hoy 🐾", @{@"kind": @"daily_return"}, repeatingAt(t.hour, t.minute));
      NSDateComponents *sec = [cal components:NSCalendarUnitSecond fromDate:NSDate.date];
      sleep(MAX(1, 60 - sec.second) + 6);
      dumpShown();
    } else {
      dumpPending();
    }
    exit(0);
  });
  return YES;
}
@end
int main(int argc, char **argv) { @autoreleasepool { return UIApplicationMain(argc, argv, nil, @"D"); } }
