# Admin roles and permissions

The table below is generated from `src/lib/rbac.ts`, the single source the server enforces (`needPerm`, `src/server/ctx.ts`) and the admin menu follows. Hiding a page or button is never the access control: every RPC method and `/api/admin/*` route checks the permission again, and the admin state (`/api/state?scope=admin`) carries only the data the role may view.

Rules:

- Nothing is granted by default. A missing or unknown role holds no permission.
- `manage` implies `view` in the same area. The special permissions (last rows) are never implied by anything except `owner`.
- Pages not listed in `PAGE_PERM` need `owner`.
- Only `owner` manages staff, changes system settings and reads the audit log. Nobody changes their own role, disables or removes themselves; at least one active owner always remains.
- Changing a role or disabling a staff account ends all of that person's sessions at once. A disabled account cannot sign in.
- A staff account is always a separate account: `admin.addStaff` refuses an email that belongs to a customer.

To change what a role may do, edit `ROLE_PERMS` in `src/lib/rbac.ts`; the tests in `tests/server/admin-rbac.test.ts` pin the important refusals.

| بخش | مدیر کل (`owner`) | مدیر عملیات سرویس (`ops`) | پشتیبانی فنی (`support`) | مالی (`finance`) | فروش (`sales`) | فقط مشاهده (`viewer`) |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| کاربران (`users`) | مدیریت | مشاهده | مدیریت | مشاهده | مشاهده | مشاهده |
| سرویس‌ها و سرورها (`services`) | مدیریت | مدیریت | مشاهده | مشاهده | — | مشاهده |
| مالی و صورتحساب (`billing`) | مدیریت | مشاهده | مشاهده | مدیریت | — | مشاهده |
| تیکت و گفتگو (`tickets`) | مدیریت | مدیریت | مدیریت | — | مدیریت | مشاهده |
| محصولات و قیمت (`products`) | مدیریت | مشاهده | — | مشاهده | مدیریت | مشاهده |
| کد تخفیف (`coupons`) | مدیریت | — | — | مدیریت | مدیریت | — |
| اطلاعیه‌ها و کمپین‌ها (`announcements`) | مدیریت | — | — | — | مدیریت | — |
| زیرساخت و وضعیت (`infra`) | مدیریت | مدیریت | — | — | — | مشاهده |
| Virtualizor (`virtualizor`) | مدیریت | مدیریت | — | — | — | — |
| تنظیمات سیستم (`settings`) | مدیریت | — | — | — | — | — |
| مدیران (`staff`) | مدیریت | — | — | — | — | — |
| گزارش‌ها (`reports`) | مدیریت | مشاهده | — | مشاهده | مشاهده | مشاهده |
| بلاگ (`content`) | مدیریت | — | — | — | مدیریت | — |
| دواپس (`devops`) | مدیریت | — | — | — | مدیریت | — |
| API استعلام (`inquiry`) | مدیریت | — | — | — | مدیریت | — |
| Geo DNS (`geo`) | مدیریت | مدیریت | مدیریت | — | مدیریت | — |
| API هوش مصنوعی (`ai`) | مدیریت | — | — | — | مدیریت | — |
| سرویس ایمیل (`mail`) | مدیریت | مدیریت | مدیریت | — | مدیریت | — |
| گزارش ممیزی (`audit`) | مدیریت | — | — | — | — | — |
| دیدن ایمیل و شماره تماس مشتری (`users:pii`) | ✓ | ✓ | ✓ | ✓ | — | — |
| ورود به‌جای کاربر (`users:impersonate`) | ✓ | — | ✓ | — | — | — |
| بازنشانی ورود دومرحله‌ای مشتری (`users:security`) | ✓ | — | ✓ | — | — | — |
| حذف سرور مشتری (`services:terminate`) | ✓ | ✓ | — | — | — | — |
| بازگشت وجه (`billing:refund`) | ✓ | — | — | ✓ | — | — |
| اصلاح دستی موجودی و ثبت پرداخت دستی (`billing:adjust`) | ✓ | — | — | ✓ | — | — |

- **مدیر کل** (`owner`): همه کارها، از جمله مدیریت مدیران، تنظیمات سیستم و گزارش ممیزی.
- **مدیر عملیات سرویس** (`ops`): سرویس‌ها و سرورها: تعلیق، رفع تعلیق، تحویل سفارش، حذف سرور، زیرساخت و Virtualizor.
- **پشتیبانی فنی** (`support`): تیکت‌ها و حساب مشتری: وضعیت حساب، احراز هویت، ورود به‌جای کاربر و بازنشانی ورود دومرحله‌ای. سرویس‌ها و مالی را فقط می‌بیند.
- **مالی** (`finance`): صورتحساب، بازگشت وجه، اصلاح دستی موجودی و ثبت پرداخت دستی، کدهای تخفیف و گزارش‌ها.
- **فروش** (`sales`): محصولات و قیمت، کدهای تخفیف، اطلاعیه‌ها، بلاگ، دواپس و تیکت‌ها. نام مشتریان را می‌بیند، ایمیل و شماره تماس و مالی آن‌ها را نه.
- **فقط مشاهده** (`viewer`): تحلیل‌گر: فقط مشاهده، بدون ایمیل و شماره تماس مشتریان و بدون هیچ تغییری.


## What needs a reason, and what applies only once

| Action | Permission | Reason | Repeated request |
|---|---|---|---|
| Wallet correction (`admin.adjustBalance`) | `billing:adjust` | required | idempotency key: applied once |
| Manual payment outside the gateway (`billing.markPaid`) | `billing:adjust` | required (bank reference) | invoice row locked; a paid invoice is refused |
| Refund to wallet (`billing.refund`, `provisioning.refund`) | `billing:refund` | required | invoice row locked / order closed once |
| Manual invoice (`billing.createInvoice`) | `billing:manage` | — | idempotency key: one invoice |
| Suspend / unsuspend a server or hosting | `services:manage` | required | no change and no audit row if already in that state; conditional update |
| Delete a customer's server (staff) | `services:terminate` | required | the row is gone after the first call |
| Suspend a customer account | `users:manage` | required | no change if already suspended; the customer's sessions end |
| Reset a customer's 2FA | `users:security` | required | refused once 2FA is off |
| Disable a staff account | `staff:manage` | required | no change if already disabled |

Every one of these writes an audit row with the staff member's name and id, the target, the reason, non-secret before/after values, the IP and a request id. The `audit` table is append-only: a trigger refuses UPDATE, DELETE and TRUNCATE (`drizzle/0046_admin_audit.sql`). The only exception is the owner's typed-confirmation removal of the old demo seed's fake rows, which opens it inside its own transaction.
