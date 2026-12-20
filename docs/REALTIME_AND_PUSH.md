# Realtime messaging, notifications and Firebase push

How the Zegify API and the Flutter app deliver chat messages, in-app notifications and push notifications.

| Channel | When | Transport |
| --- | --- | --- |
| Realtime (Socket.IO) | App in foreground | `wss://<api>/realtime` |
| Push (Firebase Cloud Messaging) | App in background/closed, or chat not open | FCM → APNs / Android |
| REST | Initial loads, pagination, fallback when the socket is down | `/api/v1/...` |

Every notification is stored in MongoDB (`notifications` collection), emitted to the user's sockets as `notification:new`, and pushed to every registered device. A chat push is skipped while the recipient has that conversation open.

---

## 1. Firebase project setup (once)

1. Create a Firebase project at <https://console.firebase.google.com> and add an **Android** app (`com.zhalen.zegify`) and an **iOS** app (bundle id `com.zhalen.zegify`).
2. **iOS / APNs**: Apple Developer → Keys → create an APNs key (`.p8`). Upload it under Firebase → Project settings → Cloud Messaging → Apple app configuration.
3. **Backend credentials**: Firebase → Project settings → Service accounts → *Generate new private key*. Put the JSON on **one line** in the API `.env`:

   ```env
   FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account","project_id":"...",...}
   ```

   Alternatively set `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` (newlines escaped as `\n`), or `GOOGLE_APPLICATION_CREDENTIALS`. Without credentials the API still stores notifications and delivers them over sockets; only device pushes are skipped (a warning is logged). Production startup requires Firebase credentials.

---

## 2. Backend reference

### REST

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/notifications/fcm-token` | Register device `{ token, platform: android\|ios\|web, device_id? }` |
| `DELETE` | `/notifications/fcm-token` | Unregister `{ token }` (call on logout) |
| `GET` | `/notifications?page&limit` | List, plus `unread` |
| `GET` | `/notifications/unread-count` | `{ unread }` |
| `PATCH` | `/notifications/:id/read`, `/notifications/read-all` | Mark read |
| `DELETE` | `/notifications/:id` | Delete one |
| `POST` | `/notifications` | Admin: send `{ user_id, title, text, type, channels, reference_id? }` |
| `GET` | `/conversations` | Inbox, each with `unread_count` |
| `GET` | `/conversations/unread-count` | `{ unread }` messages |
| `POST` | `/conversations` | Buyer starts a chat `{ seller_id }` |
| `GET` | `/conversations/:id/messages?page&limit` | History (page 1 = newest, returned oldest-first) |
| `POST` | `/conversations/:id/messages` | Send `{ text, client_id? }` (fallback to the socket) |
| `PATCH` | `/conversations/:id/read` | Mark read |

Notifications carry `type` (`order_updated`, `message_received`, `support_updated`, `seller_verification_updated`, `promotion_updated`, `account_created`) and `reference_id` (conversation, order or support ticket id) so the app can deep link.

### Socket.IO (`/realtime` namespace)

Connect with the access token: `io('<origin>/realtime', { auth: { token } })`. Invalid tokens get `auth:error` and are disconnected.

**Client → server** (every event is acknowledged with `{ ok: true, data? }` or `{ ok: false, error, status }`; limit 40 events per 10 s per socket):

| Event | Payload | Ack `data` |
| --- | --- | --- |
| `conversation:join` | `{ conversation_id }` | (none). Marks the chat as open: you receive `typing`, and no push for its messages |
| `conversation:leave` | `{ conversation_id }` | (none) |
| `message:send` | `{ conversation_id, text, client_id? }` | stored message (with `client_id`) |
| `typing` | `{ conversation_id, is_typing }` | (none); requires a joined conversation |
| `message:read` | `{ conversation_id }` | `{ updated }` |
| `presence:query` | `{ user_ids }` | `{ [userId]: online }` (conversation partners only) |

**Server → client**:

| Event | Payload |
| --- | --- |
| `realtime:ready` | `{ connected, user_id }` |
| `message:new` | `{ conversation_id, client_id, sender, message }` (to both participants, all devices) |
| `conversation:read` | `{ conversation_id, read_by, read_at }` |
| `typing` | `{ conversation_id, user_id, is_typing }` |
| `presence:update` | `{ user_id, online, last_seen_at }` (to conversation partners) |
| `notification:new` | `{ id, title, text, type, created_at, conversation_id \| order_id \| ... }` |
| `notification:unread` | `{ unread }` (after read/delete, keeps badges in sync across devices) |

Rooms and presence work across instances only with a shared Socket.IO adapter (e.g. `@socket.io/redis-adapter`); a single API instance needs nothing extra.

---

## 3. Flutter integration

The client code is in `.flutter_auto_publish_stage/` using the app's layout (`package:zegify`), GetX and the existing `ApiClient`:

| File | Purpose |
| --- | --- |
| `lib/core/service/realtime/realtime_service.dart` | Socket connection, token refresh on reconnect, ack requests, room rejoin, background disconnect |
| `lib/core/service/firebase/push_notification_service.dart` | Firebase init, permissions, token registration, foreground display, tap handling |
| `lib/core/service/communication/communication_service.dart` | One-call wiring + `onLogin()` / `onLogout()` |
| `lib/features/common/chat/...` | Models, REST repository, `ChatController` (optimistic send, typing, read receipts, presence, unread) |
| `lib/features/common/notification/...` | Models, repository, `NotificationController` (list, live unread badge) |
| `lib/core/service/api_url.dart` | New endpoints |
| `test/features/common/chat/controller/chat_controller_test.dart` | Controller tests |

These files were checked with `flutter analyze` and the tests pass (Flutter 3.35) against stubs of `ApiClient` (`get/post/put/patch/delete<T>(path, {data, queryParameters})`) and `AppLogger.log(message, type: AppLogType.error)`. Adjust if the real signatures differ.

### 3.1 Dependencies

```bash
flutter pub add firebase_core firebase_messaging flutter_local_notifications socket_io_client
dart pub global activate flutterfire_cli
flutterfire configure --project=<firebase-project-id>   # creates lib/firebase_options.dart
```

Verified with `firebase_core 4.15`, `firebase_messaging 16.7`, `flutter_local_notifications 20.1`, `socket_io_client 3.1`.

### 3.2 Android

`android/app/build.gradle(.kts)`: flutter_local_notifications needs core library desugaring:

```kotlin
android {
    compileOptions {
        isCoreLibraryDesugaringEnabled = true
    }
}
dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}
```

`android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.POST_NOTIFICATIONS"/>
<application ...>
    <!-- Background pushes use the same channel the app creates. -->
    <meta-data
        android:name="com.google.firebase.messaging.default_notification_channel_id"
        android:value="zegify_default" />
</application>
```

### 3.3 iOS

- Xcode → Runner → Signing & Capabilities: add **Push Notifications** and **Background Modes → Remote notifications**.
- `ios/Runner/AppDelegate.swift`, inside `didFinishLaunchingWithOptions` before `GeneratedPluginRegistrant.register(with: self)`:

  ```swift
  if #available(iOS 10.0, *) {
    UNUserNotificationCenter.current().delegate = self as UNUserNotificationCenterDelegate
  }
  ```

- Pushes only arrive on a real device (or a simulator with a registered APNs environment).

### 3.4 Wiring (`main.dart` and auth)

```dart
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await PushNotificationService.initializeFirebase(
    DefaultFirebaseOptions.currentPlatform,
  );
  CommunicationService.register(
    api: Get.find<ApiClient>(),
    // Return the stored access token; refresh it when forceRefresh is true.
    accessToken: ({bool forceRefresh = false}) =>
        authRepository.accessToken(forceRefresh: forceRefresh),
  );
  runApp(const App());
}

// After the router is built (e.g. in the root widget's initState):
CommunicationService.instance.start(
  onNotificationTap: (data) {
    switch (data['type']) {
      case AppNotificationType.messageReceived:
        router.push(RoutePath.chatInboxScreen, extra: data['conversation_id']);
      case AppNotificationType.orderUpdated:
        router.push(RoutePath.orderDetailsScreen, extra: data['order_id']);
      default:
        router.push(RoutePath.notificationScreen);
    }
  },
);

// Auth flow
await CommunicationService.instance.onLogin();   // after login / session restore
await CommunicationService.instance.onLogout();  // before clearing tokens
```

Use the route names that exist in `core/router/route_path.dart`.

### 3.5 Using the controllers in screens

```dart
final chat = Get.find<ChatController>();

// Inbox
chat.loadConversations();
Obx(() => ListView(children: [
  for (final c in chat.conversations)
    ListTile(
      title: Text(c.partnerFor(chat.currentUserId).fullName),
      subtitle: Text(c.lastMessage?.text ?? ''),
      trailing: c.unreadCount > 0 ? Badge(label: Text('${c.unreadCount}')) : null,
    ),
]));

// Chat screen
initState:  chat.openConversation(conversationId);
dispose:    chat.closeConversation();
composer:   onChanged: chat.onComposerChanged, onSend: chat.sendMessage
list:       chat.messages (oldest first), chat.isMine(m), m.status, m.isRead
header:     chat.isPartnerTyping, chat.isOnline(partnerId)
scroll top: chat.loadOlderMessages()
failed msg: chat.retryMessage(m)

// Notification bell
final notifications = Get.find<NotificationController>();
Obx(() => Badge(label: Text('${notifications.unread}'), child: const Icon(Icons.notifications)));
```

---

## 4. Testing checklist

- [ ] Two devices (buyer + seller) see messages instantly, typing indicators and read ticks.
- [ ] Kill the app on one device: a push arrives; tapping it opens the conversation.
- [ ] Open the chat on the recipient device: no push/heads-up for that chat.
- [ ] Airplane mode → send → reconnect: the message is retried or sent via REST, and the inbox refreshes.
- [ ] Logout: no more pushes to that device.
- [ ] Order status change by a seller: buyer gets an `order_updated` push and badge increment.
