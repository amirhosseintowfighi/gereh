/* How long personal records are kept. The daily cleanup (src/server/worker/ops.ts, purgeOld) and the privacy policy
   (src/content/legal.ts) both read these numbers, so the text always says what the code does. */
export const RETENTION = {
  /** the account's activity log, IP addresses included */
  activityDays: 365,
  /** notifications already read */
  notificationDays: 90,
  /** live chats, counted from the last message of a closed one */
  chatDays: 180,
  /** DevOps requests that never became a contract */
  devopsLeadMonths: 24,
  /** AI request logs unless the customer picks another period in the panel */
  aiLogDays: 30,
  /** a sign-in that is not used */
  sessionDays: 30,
};
/** most months staff may set for identity documents (settings.kycRetentionMonths; 0 = no scheduled deletion) */
export const KYC_RETENTION_MAX_MONTHS = 120;
