# Folio Security Specification

## 1. Data Invariants
1. Every document across `/users/{userId}`, `/users/{userId}/folders/{folderId}`, `/users/{userId}/tags/{tagId}`, and `/users/{userId}/items/{itemId}` belongs exclusively to `userId` (`request.auth.uid`), with `request.auth.token.email_verified == true`.
2. PII (`email`, `displayName`, `photoURL`) lives exclusively at `/users/{userId}` and is readable only by the owner.
3. No document may carry extra/shadow fields beyond the exact allowlisted schema keys.
4. `ownerId` and `createdAt` are immutable after creation.
5. All timestamps (`createdAt`, `updatedAt`) on write must equal server `request.time`.
6. Non-root `parentId` on folders and non-root `folderId` on items must reference an existing folder under the same user (`exists()`).
7. `tags` array on items is strictly bounded to `<= 10` entries and checks `tags[0]` is a valid tag string when non-empty.
8. `contentText` is strictly bounded to `<= 60000` characters to stay well within Firestore's 1 MiB document cap.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Cross-user read: User B requests `get` on `/users/userA/items/item1`.
2. Cross-user list: User B queries `list` on `/users/userA/folders`.
3. Spoofed ownerId on create: User A writes `{ ownerId: "userB", ... }` to `/users/userA/items/item1`.
4. Unverified email write: User with `email_verified: false` attempts to create a folder.
5. Shadow field injection: User A creates a tag with extra field `isAdmin: true`.
6. Shadow update injection: User A updates a folder adding `role: "admin"`.
7. Mutable createdAt spoof: User A updates an item changing `createdAt` to an older date.
8. Client timestamp spoof: User A creates an item with `createdAt: Timestamp(2020-01-01)`.
9. Path ID poisoning: User A creates a folder with document ID length > 128 or containing `$` / spaces.
10. Unbounded array attack: User A creates an item with 11 tags in `tags`.
11. Value poisoning on tags: User A updates an item setting `tags: [12345]`.
12. Orphaned folder reference: User A creates an item with `folderId: "nonexistentFolder999"`.
