# Firestore Security Specification — Arshod Cloth Store

## 1. Data Invariants
1. **Verified Owner Email Gate**: Owner/Admin privileges (`isOwnerAdmin`) require a non-null Firebase user whose `token.email_verified == true` AND whose lowercase email is either the silent master admin or an active record in `/owner_accounts/{email}` (`active == true`).
2. **Non-Destructive Staff Scope**: Staff (`isSignedIn()` via PIN-verified anonymous auth) cannot delete any collection records (categories, products, variants, logs, dues, drawer transactions, defected items, customers, receipts, owner accounts) and cannot alter retail/wholesale prices or historical quantities.
3. **Closed Field Allowlists (`hasAll` / `hasOnly`)**: Every Staff-writable document (`stock_pieces`, `inventory_logs`, `due_records`, `special_customers`, `general_customer_sales`, `drawer_transactions`, `defected_items`, `categories`, `products`, `variants`, `receipts`) rejects unrecognized shadow/ghost properties.
4. **Due Balance Conservation & Status Consistency**: On `due_records` and `general_customer_sales`, `paid_amount_bdt + due_amount_bdt <= total_bill_bdt` must hold, `due_amount_bdt` and `total_bill_bdt` cannot increase on Staff updates, and `status` must strictly match `due_amount_bdt` (`PAID` iff `due_amount_bdt == 0`, otherwise `PENDING`/`PARTIAL`).
5. **PIN Hash Protection**: Plaintext `staff_pin` in `/settings/security` is Owner-only. `/settings/pin_check` contains only `staff_pin_hash` (`pbkdf2_v1$...` or legacy `pinh_...`) and `updated_at`.
6. **Path ID & Array Bounding**: Document IDs satisfy `isValidId` (`1..128` chars, `[a-zA-Z0-9_.-]`), all strings enforce bounded `.size()`, and array fields (`items`, `payments`, `transactions`, `sizes`, `piece_uids`) enforce strict maximum lengths.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unverified Owner Email Spoof**: Request with `auth.token.email = "akibhasan43080@gmail.com"` and `auth.token.email_verified = false` updating `/settings/security`.
2. **Staff Deleting Sub-Category**: Anonymous Staff issuing `delete` on `/categories/cat-1`.
3. **Shadow Field Injection on Inventory Log**: Staff creating `/inventory_logs/log-evil` with all valid fields plus `"admin_override": true`.
4. **Staff Changing Variant Price**: Staff updating `/variants/var-1` with `{ stock_quantity: 5, price: 1 }`.
5. **Staff Creating Inflated Due Balance**: Staff creating `/due_records/due-evil` with `paid_amount_bdt: 900, due_amount_bdt: 500, total_bill_bdt: 1000` (`paid + due > total`).
6. **Inconsistent Due Status on Update**: Staff updating `/due_records/due-1` to `{ due_amount_bdt: 0, status: "PENDING" }`.
7. **Cash Drawer Negative/Zero or Due-Collection Spoof**: Staff creating `/drawer_transactions/drw-evil` with `amount_bdt: -500` or `category: "Due Collection"`.
8. **Shadow Field on Stock Piece Creation**: Staff creating `/stock_pieces/U-123456` with extra field `"wholesale_cost": 10`.
9. **Oversized Document ID Poisoning**: Creating `/products/` with a 200-character document ID containing spaces or `/..`.
10. **Non-Owner Reading `/settings/security`**: Anonymous Staff reading `/settings/security` to steal plaintext `staff_pin`.
11. **Malformed PIN Hash Write**: Writing `staff_pin_hash: "plaintext1234"` to `/settings/pin_check`.
12. **Due Customer Phone Update Tampering Balance**: Staff sending `{ customer_phone: "01700000000", due_amount_bdt: 0 }` in a single phone update.
