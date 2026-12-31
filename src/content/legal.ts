/* Terms, privacy policy and SLA in Persian and English: the only place these texts live. Keep the two languages
   section for section (tests/unit/legal.test.ts). The periods come from src/lib/retention.ts, which the cleanup job
   also uses; services and cookies named here must match the code.
   NEEDS OWNER: a lawyer has not reviewed these texts. */
import { fa } from "@/lib/format";
import { RETENTION as R } from "@/lib/retention";

export const LEGAL_DOCS = ["terms", "privacy", "sla"] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];
export type LegalLang = "fa" | "en";
/** a paragraph, or a list */
type Section = readonly [heading: string, body: string | readonly string[]];
export const LEGAL_UPDATED = { fa: "دی ۱۴۰۵", en: "December 2026" };

export const LEGAL: Record<LegalLang, Record<LegalDoc, { title: string; path: string; sections: readonly Section[] }>> = {
  fa: {
    terms: { title: "قوانین استفاده", path: "/terms", sections: [
      ["پذیرش قوانین", "استفاده از خدمات گره به معنی پذیرش این قوانین است. حساب کاربری شخصی است و مسئولیت فعالیت‌های آن با دارنده حساب است."],
      ["استفاده مجاز", "هرگونه فعالیت مغایر با قوانین جمهوری اسلامی ایران، ارسال اسپم، حملات شبکه و استخراج رمزارز روی سرورهای ابری ممنوع است و به تعلیق سرویس منجر می‌شود."],
      ["پرداخت و تمدید", [
        "سرویس‌ها پیش‌پرداخت هستند و سرویس‌های ساعتی از کیف پول پرداخت می‌شوند.",
        "سرور ماهانه، اگر تمدید نشود، ۷ روز پس از پایان دوره معلق و ۱۴ روز پس از تعلیق حذف می‌شود.",
        "هاست، اگر تمدید نشود، ۷ روز پس از پایان دوره معلق می‌شود.",
        "سرویس ساعتی با تمام شدن موجودی کیف پول متوقف می‌شود.",
      ]],
      ["ضمانت بازگشت وجه", "تا ۷ روز پس از اولین خرید، کل مبلغ سرورهای ابری و هاست بازگردانده می‌شود. ثبت دامنه شامل این ضمانت نیست."],
    ] },
    privacy: { title: "حریم خصوصی", path: "/privacy", sections: [
      ["اطلاعاتی که جمع می‌کنیم", [
        "حساب: نام، ایمیل، شماره موبایل و نام شرکت.",
        "احراز هویت: تصویر مدرکی که خودتان بارگذاری می‌کنید. فقط کارکنان مجاز آن را می‌بینند و هر بار مشاهده ثبت می‌شود.",
        "مالی: صورتحساب‌ها، تراکنش‌ها و مشخصات فاکتور رسمی. اطلاعات کارت را در صفحه درگاه بانکی وارد می‌کنید و گره آن را دریافت نمی‌کند.",
        "امنیت: IP، نوع مرورگر و زمان ورودها و کارهای مهم حساب.",
        "پشتیبانی: متن تیکت‌ها، گفتگوی آنلاین و پیام‌های فرم تماس.",
      ]],
      ["محتوای سرورهای شما", "گره به محتوای سرورها و هاست‌های شما دسترسی ندارد، مگر با درخواست صریح شما در تیکت پشتیبانی."],
      ["درخواست‌های خدمات دواپس", "اطلاعاتی که در فرم مشاوره دواپس وارد می‌کنید (نام، شرکت، راه تماس و شرح نیاز) فقط برای پاسخ به همان درخواست و تهیه پیشنهاد استفاده می‌شود و اگر قراردادی بسته نشود، پس از " + fa(R.devopsLeadMonths) + " ماه یا هر زمان که درخواست کنید حذف می‌شود. دسترسی مهندسان گره به زیرساخت مشتریان دواپس فقط پس از امضای قرارداد و توافق‌نامه محرمانگی، با حساب‌های نام‌دار و ثبت‌شده و در حدود همان قرارداد است."],
      ["سرویس‌های بیرونی", [
        "درگاه پرداخت (زرین‌پال، IDPay یا آی‌سانی‌مانی): مبلغ، شرح و شماره سفارش، و در صورت وجود، موبایل و ایمیل شما برای انجام پرداخت.",
        "پیامک (کاوه‌نگار یا اوتی‌پای): شماره موبایل و متن پیام یا کد ورود.",
        "هوش مصنوعی (OpenRouter و ارائه‌دهنده مدل): متنی که به API هوش مصنوعی، دستیار یا سازنده اپ می‌فرستید. اگر پاسخ هوشمند پشتیبانی روشن باشد، متن تیکت یا گفتگو هم پس از پوشاندن رمزها و کلیدهای شناخته‌شده فرستاده می‌شود. اطلاعات حساس را در این متن‌ها ننویسید.",
        "Google: فقط اگر ورود با گوگل را انتخاب کنید؛ نام و ایمیل حساب گوگل را می‌گیریم.",
        "تلگرام و بله: فقط اگر اعلان یا دستیار را به آن‌ها وصل کنید؛ متن اعلان‌ها و گفتگو از آن پیام‌رسان می‌گذرد.",
        "مرجع ثبت دامنه: مشخصاتی که برای ثبت یا انتقال دامنه لازم است.",
        "اینماد: نشان پایین سایت از سرور اینماد بارگذاری می‌شود و آن سرور IP شما را می‌بیند.",
      ]],
      ["کوکی‌ها و حافظه مرورگر", [
        "کوکی ورود: شما را وارد نگه می‌دارد و پس از " + fa(R.sessionDays) + " روز استفاده نکردن منقضی می‌شود.",
        "کوکی‌های کوتاه‌مدت: برای ورود با گوگل و نمایش یک پیام خطا؛ حداکثر ۱۰ دقیقه.",
        "کوکی‌های کمپین: فقط اگر لینک یک کمپین گره را باز کنید؛ شناسه بازدید تا یک سال، کمپین و کد تخفیف تا ۳۰ روز.",
        "حافظه مرورگر: سبد خرید و شناسه گفتگوی آنلاین.",
        "کوکی تبلیغاتی یا ابزار آمار شخص ثالث نداریم.",
      ]],
      ["مدت نگهداری", [
        "حساب، صورتحساب، تراکنش و تیکت: تا وقتی حساب وجود دارد؛ اسناد مالی تا زمانی که قانون لازم بداند.",
        "مدارک هویتی: مدت نگهداری آن‌ها در پنل، تنظیمات حساب، بخش احراز هویت نوشته شده است.",
        "گزارش فعالیت حساب: " + fa(R.activityDays) + " روز.",
        "اعلان‌های خوانده‌شده: " + fa(R.notificationDays) + " روز.",
        "گفتگوی آنلاین بسته‌شده: " + fa(R.chatDays) + " روز.",
        "گزارش درخواست‌های API هوش مصنوعی: " + fa(R.aiLogDays) + " روز یا مدتی که در پنل انتخاب می‌کنید، و دست‌کم تا پایان همان ماه. متن درخواست‌ها فقط با روشن کردن گزینه آن ذخیره می‌شود.",
        "نسخه‌های پشتیبان: داده حذف‌شده تا پایان دوره نگهداری نسخه‌های پشتیبان در آن‌ها می‌ماند.",
      ]],
      ["اشتراک‌گذاری", "اطلاعات شما به هیچ شخص ثالثی فروخته نمی‌شود. جز سرویس‌های بالا که برای انجام خدمت لازم‌اند، اطلاعات فقط در موارد قانونی و با حکم مرجع قضایی ارائه می‌شود."],
      ["حقوق شما", "مشخصات حساب را در پنل می‌بینید و اصلاح می‌کنید. برای دریافت نسخه‌ای از اطلاعات، حذف مدارک هویتی یا حذف حساب، از پنل تیکت ثبت کنید؛ کارشناسان پس از اطمینان از هویت شما درخواست را بررسی می‌کنند. آنچه قانون نگهداری‌اش را لازم می‌داند حذف نمی‌شود."],
    ] },
    sla: { title: "توافق سطح خدمات", path: "/sla", sections: [
      ["تعهد آپتایم", "گره آپتایم ۹۹٫۹٪ ماهانه را برای همه سرویس‌ها تضمین می‌کند."],
      ["جبران خسارت", "به ازای هر ۰٫۱٪ کاهش آپتایم، ۱۰٪ هزینه ماه آن سرویس به کیف پول بازگردانده می‌شود؛ حداکثر تا ۱۰۰٪. جبران با درخواست شما انجام می‌شود."],
      ["نحوه درخواست جبران", "از پنل یک تیکت مالی ثبت کنید و نام سرویس و زمان قطعی را بنویسید. کارشناس قطعی را بررسی می‌کند و پس از تأیید، مبلغ را به کیف پول شما برمی‌گرداند."],
      ["نگهداری برنامه‌ریزی‌شده", "عملیات نگهداری حداقل ۴۸ ساعت قبل اطلاع‌رسانی می‌شود و در محاسبه آپتایم لحاظ نمی‌شود."],
    ] },
  },
  en: {
    terms: { title: "Terms of service", path: "/en/terms", sections: [
      ["Accepting the terms", "Using Gereh's services means accepting these terms. An account is personal, and its holder is responsible for what happens in it."],
      ["Acceptable use", "Anything against the laws of the Islamic Republic of Iran, sending spam, network attacks and mining cryptocurrency on cloud servers are forbidden and lead to suspension."],
      ["Payment and renewal", [
        "Services are prepaid, and hourly services are paid from the wallet.",
        "A monthly server that is not renewed is suspended 7 days after its period ends and deleted 14 days after suspension.",
        "Web hosting that is not renewed is suspended 7 days after its period ends.",
        "An hourly service stops when the wallet runs out of credit.",
      ]],
      ["Money-back guarantee", "For 7 days after your first purchase, cloud servers and web hosting are refunded in full. Domain registration is not covered."],
    ] },
    privacy: { title: "Privacy policy", path: "/en/privacy", sections: [
      ["What we collect", [
        "Account: name, email address, mobile number and company name.",
        "Identity verification: the image of the document you upload. Only authorised staff can open it, and every view is recorded.",
        "Billing: invoices, transactions and the details for official invoices. You enter card details on the payment gateway's page; Gereh does not receive them.",
        "Security: IP address, browser type and time of sign-ins and important account actions.",
        "Support: tickets, live chats and contact form messages.",
      ]],
      ["The content of your servers", "Gereh does not access the content of your servers and hosting accounts unless you explicitly ask for it in a support ticket."],
      ["DevOps service requests", "What you enter in the DevOps form (name, company, contact details and needs) is used only to answer that request and prepare a proposal. Without a contract it is deleted after " + R.devopsLeadMonths + " months, or whenever you ask. Gereh's engineers access a DevOps customer's infrastructure only after a contract and a non-disclosure agreement are signed, with named and logged accounts and within that contract."],
      ["Outside services", [
        "Payment gateways (Zarinpal, IDPay or iSunnyMoney): the amount, description and order number, and your mobile number and email address if you have given them, to take the payment.",
        "SMS (Kavenegar or OTPy): your mobile number and the message or sign-in code.",
        "AI (OpenRouter and the model's provider): the text you send to the AI API, the assistant or the app builder. If AI support replies are on, tickets or chats are sent too, after known passwords and keys are masked. Do not put sensitive information in these texts.",
        "Google: only if you choose to sign in with Google; we receive the name and email address of your Google account.",
        "Telegram and Bale: only if you connect notifications or the assistant to them; those messages pass through that messenger.",
        "Domain registries: the details needed to register or transfer a domain.",
        "Enamad: the trust seal on the Persian site loads from Enamad's server, which sees your IP address.",
      ]],
      ["Cookies and browser storage", [
        "Sign-in cookie: keeps you signed in and expires after " + R.sessionDays + " days without use.",
        "Short-lived cookies: for signing in with Google and showing an error message; 10 minutes at most.",
        "Campaign cookies: only if you open a Gereh campaign link; a visit identifier for up to a year, the campaign and its discount code for up to 30 days.",
        "Browser storage: your cart and the identifier of your live chat.",
        "We use no advertising cookies and no third-party analytics.",
      ]],
      ["How long we keep it", [
        "Account, invoices, transactions and tickets: as long as the account exists; financial records as long as the law requires.",
        "Identity documents: the period is shown in the panel, under account settings, identity verification.",
        "Account activity log: " + R.activityDays + " days.",
        "Notifications you have read: " + R.notificationDays + " days.",
        "Closed live chats: " + R.chatDays + " days.",
        "AI API request logs: " + R.aiLogDays + " days or the period you choose in the panel, and at least until the end of the month. The text of requests is stored only if you turn that option on.",
        "Backups: deleted data stays in backup copies until those copies expire.",
      ]],
      ["Sharing", "Your information is never sold. Apart from the services above, which are needed to provide the service, it is disclosed only where the law requires it and by court order."],
      ["Your rights", "You can see and correct your account details in the panel. To receive a copy of your information, or to have identity documents or your account deleted, open a ticket in the panel; staff review the request after confirming your identity. Information the law requires us to keep is not deleted."],
    ] },
    sla: { title: "Service level agreement", path: "/en/sla", sections: [
      ["Uptime commitment", "Gereh guarantees 99.9% monthly uptime for all services."],
      ["Compensation", "For every 0.1% of uptime below the commitment, 10% of that service's monthly fee is returned to your wallet, up to 100%. Compensation is given on request."],
      ["How to request it", "Open a billing ticket in the panel with the name of the service and the time of the outage. Staff check the outage and, once confirmed, return the amount to your wallet."],
      ["Planned maintenance", "Maintenance is announced at least 48 hours in advance and is not counted in uptime."],
    ] },
  },
};
