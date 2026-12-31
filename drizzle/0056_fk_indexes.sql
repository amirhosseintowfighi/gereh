-- ARCH-02: foreign keys without an index made deleting a user, app or invoice scan every row of these tables
CREATE INDEX IF NOT EXISTS "ai_kb_chunks_doc_id_idx" ON "ai_kb_chunks" USING btree ("doc_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "api_tokens_user_id_idx" ON "api_tokens" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_actions_account_id_idx" ON "assistant_actions" USING btree ("account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_actions_user_id_idx" ON "assistant_actions" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_bot_buttons_account_id_idx" ON "assistant_bot_buttons" USING btree ("account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_bot_buttons_user_id_idx" ON "assistant_bot_buttons" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_bot_chats_account_id_idx" ON "assistant_bot_chats" USING btree ("account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_bot_chats_notify_channel_id_idx" ON "assistant_bot_chats" USING btree ("notify_channel_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_bot_chats_thread_id_idx" ON "assistant_bot_chats" USING btree ("thread_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_threads_account_id_idx" ON "assistant_threads" USING btree ("account_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "backups_server_id_idx" ON "backups" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "builder_projects_db_id_idx" ON "builder_projects" USING btree ("db_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "builder_runs_user_id_idx" ON "builder_runs" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chats_user_id_idx" ON "chats" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "devops_leads_user_id_idx" ON "devops_leads" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "devops_projects_lead_id_idx" ON "devops_projects" USING btree ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dns_records_domain_id_idx" ON "dns_records" USING btree ("domain_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "firewall_rules_server_id_idx" ON "firewall_rules" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "incident_updates_incident_id_idx" ON "incident_updates" USING btree ("incident_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "inquiry_grants_service_id_idx" ON "inquiry_grants" USING btree ("service_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "invoice_items_invoice_id_idx" ON "invoice_items" USING btree ("invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paas_apps_plan_id_idx" ON "paas_apps" USING btree ("plan_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paas_dbs_plan_id_idx" ON "paas_dbs" USING btree ("plan_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paas_domains_app_id_idx" ON "paas_domains" USING btree ("app_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "paas_links_db_id_idx" ON "paas_links" USING btree ("db_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_invoice_id_idx" ON "payments" USING btree ("invoice_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payments_user_id_idx" ON "payments" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_acting_as_idx" ON "sessions" USING btree ("acting_as");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "snapshots_server_id_idx" ON "snapshots" USING btree ("server_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ssh_keys_user_id_idx" ON "ssh_keys" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "support_ai_threads_chat_id_idx" ON "support_ai_threads" USING btree ("chat_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_invites_owner_id_idx" ON "team_invites" USING btree ("owner_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_member_roles_role_id_idx" ON "team_member_roles" USING btree ("role_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ticket_messages_ticket_id_idx" ON "ticket_messages" USING btree ("ticket_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vps_ips_user_id_idx" ON "vps_ips" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "wallet_links_wallet_id_idx" ON "wallet_links" USING btree ("wallet_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "watch_checks_user_id_idx" ON "watch_checks" USING btree ("user_id");
