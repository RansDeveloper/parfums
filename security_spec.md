# Security Specification — High Parfums

## 1. Data Invariants
1. **Authenticated Identity Sync (`/users/{userId}`)**: A user profile document can only be created or updated by the matching verified Firebase Auth UID (`userId == request.auth.uid`) and must match `request.auth.token.email`. Users cannot inject privilege or role fields (`role`, `isAdmin`) or modify `createdAt` or `uid`.
2. **Admin-Only Catalog Mutations (`/products/{productId}`)**: Public visitors can browse the fragrance catalog (`get`, `list`), while `create`, `update`, and `delete` operations are restricted exclusively to verified admins (`request.auth.token.email_verified == true` and bootstrapped admin email or `/admins/{uid}` marker).
3. **Order Ownership & Integrity (`/orders/{orderId}`)**: Only verified authenticated users may create orders, and `customerUid` must equal `request.auth.uid`, `customerEmail` must equal `request.auth.token.email`, `status` must start at `'Menunggu konfirmasi'`, and `total` must equal `subtotal + shipping`. Only admins can advance order status, and terminal statuses (`'Selesai'`, `'Dibatalkan'`) cannot be altered except by an admin.
4. **PII Isolation & Query Enforcement**: `users` and `orders` contain PII (`email`, `phone`, `address`). `allow get` and `allow list` strictly check `resource.data` ownership (`uid == request.auth.uid` / `customerUid == request.auth.uid`) or `isAdmin()`, never allowing blanket `isSignedIn()` list/get reads.
5. **Path Hardening & Timestamp Integrity**: Every document ID path variable is validated with `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars), every string has explicit `.size()` bounds, and `createdAt`/`updatedAt` must equal `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Order Creation**: Anonymous request creating `/orders/ord1` -> `PERMISSION_DENIED`.
2. **Email Spoofing Admin Bypass**: User with `email: 'rendibanjar3@gmail.com'` and `email_verified: false` trying to write `/products/p1` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection on User Profile**: User creating `/users/u1` with extra `isAdmin: true` field -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: Signed-in user `u2` reading `/users/u1` -> `PERMISSION_DENIED`.
5. **Blanket Order List Scraping**: Signed-in user `u2` listing `/orders` without `customerUid == u2` scope -> `PERMISSION_DENIED`.
6. **Order Identity Spoofing**: User `u1` creating `/orders/o1` with `customerUid: 'u2'` -> `PERMISSION_DENIED`.
7. **Order Status Shortcutting**: User `u1` creating `/orders/o1` with initial `status: 'Selesai'` -> `PERMISSION_DENIED`.
8. **Order Total Manipulation**: User `u1` creating `/orders/o1` with `subtotal: 189000, shipping: 12000, total: 1` -> `PERMISSION_DENIED`.
9. **Customer Modifying Order Status**: User `u1` updating `/orders/o1` status to `'Dikirim'` -> `PERMISSION_DENIED`.
10. **Non-Admin Product Price Tampering**: Regular user `u1` updating `/products/velvet-rose` price to `1` -> `PERMISSION_DENIED`.
11. **ID Poisoning Attack**: Creating `/orders/invalid$id..long` or >128 char ID -> `PERMISSION_DENIED`.
12. **Client Timestamp Forgery**: Creating `/users/u1` or `/orders/o1` with backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
