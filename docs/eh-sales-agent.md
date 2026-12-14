# EH owner sales agent

The agent lives in Cotton Candy's existing Sales blueprint. It uses the CRM's authentication, feature checks, command replay protection, lead versions, task records and activity history. The local runner supplies two fictional users only in its own Flask process.

## Live operations

Open [Sales agent](https://yourcottoncandy.com/sales/agent) with an approved Sales session. Today reads open CRM records and tasks on each refresh. The scheduler checks signed website form records and delivery status at 8 AM Pacific, with daylight saving handled by systemd. It checks 48 hours before the previous successful run to catch delayed updates. A first run or invalid input triggers a full read on the following scan. The scanner filters by website reference, keeps held records recoverable and records aggregate results under `agent_daily_scan`. The website function stays in the production Vercel build, including the `/api/internal/owner-sales` route.

Review the last scan in the dashboard. If the time is over 26 hours old or there are invalid records, check `systemctl status hostaway-sales-agent.timer` and `journalctl -u hostaway-sales-agent.service`. After correcting the source, run `systemctl start hostaway-sales-agent.service` and verify the new scan. The daily process uses no AI or outbound messaging service. Existing shared CRM reminders run independently.

Sales staff should check the latest correspondence and contact preferences before replying manually. The agent prepares suggested wording only. A record becomes a lead or links to a deal through explicit team review. Pricing and exceptions require the owner role and sales management permission. The live CRM and website are separate from the dated management evidence. New email, Messenger and call history need manual reconciliation.

Keep the private signing key and approved review files under `/opt/hostaway-messages/owner-sales-pilot` outside the checkout, readable only by the application account and administrators. Keep the dashboard environment drop-in and both hostaway-sales-agent systemd units in sync with the deployment directory. For an emergency pause, stop and disable the timer. To disable the workspace, remove its dashboard drop-in, reload systemd and restart the dashboard. Retain the sales schema and review files for recovery.

## Manager preview

Run `EH_OWNER_SALES_PREVIEW=1 ./scripts/start_sales_preview.command` from the checkout and open [Owner sales](http://127.0.0.1:5281/sales/). The manager preview uses synthetic leads on loopback. No production connection is needed. The Today tab requires the Sales Agent flag and the dashboard routes and assets in the same release. A manager can filter individual actions while the adjacent pipeline counts distinct open leads. Inquiries await explicit review before entering the pipeline. Tasks default to the open agenda. Week remains available for scheduling.

## Try the sample workspace

Open [Sales agent](http://127.0.0.1:5279/sales/agent). After a restart, run `scripts/start_sales_preview.command` from the Cotton Candy checkout on the Mac. This starts a separate disposable PostgreSQL instance on loopback, seeds fictional records and starts the local Flask preview. Each fresh run uses new sample data. Keep personal and real owner information out of the demo.

1. In **Inbox**, check sources twice. The second run recognizes the same message. Review Casey’s failed notification, Jordan’s matching email and the automated-looking website submission. Link Jordan to the existing record, then check that the original salesperson still owns the conversation.
2. In **Today**, choose Avery. Update the follow-up. The unanswered message should stay visible. Use **Log a reply** only to document a response already given elsewhere. The scheduled task remains available in Sales. Times follow the Sales workspace time zone.
3. In **Proposals**, adjust owner nights, nightly rate or costs. Check the effect of Essential and Luxe on supplies. Enter the source of any estimate. A fee exception needs an explanation. Save the revision. Only management can approve the current version. The owner copy omits internal notes and displays draft status until approval. Old links stop working after a new version replaces them.
4. Change roles at the top of the local preview to compare manager and salesperson access. The role switch only exists in the sample runner.

## Integration boundaries

- `EH_SALES_AGENT` is a Flask configuration flag, off by default. The existing explicit Sales migration creates two additive tables. No grants, running jobs, outgoing messages or account connections are created by the new module. Never run the preview server as the production dashboard.
- The existing scoped `POST /sales/api/intake` accepts an `owner_inquiry` object and command UUID when enabled. The new shape queues evidence for human review. Existing CRM imports retain their previous behavior. New agent pages and review endpoints require a human Sales session. A matching email or normalized phone offers an existing record for confirmation. A different message under the same reference raises a conflict. No automatic merges.
- For additional manual sources, select exactly which inboxes and website exports are authorized. Configure the Flask `EH_AGENT_SOURCES` mapping with server-side callables returning iterables of normalized events. The on-demand scan requires a manager and runs in one transaction. The website reader accepts a read-only SQLite snapshot of the EH D1 owner and team delivery tables. The message reader accepts one normalized JSON object per line. Neither reader authenticates to a mailbox or polls a production platform.
- Events require `channel`, `external_id`, `received_at` with an offset, `name` and `message`. Optional fields include `email`, `phone`, `home` and team `delivery`. An email mirroring a website submission must cite the original `website_reference` and use the same normalized owner fields and message. For direct messages without a verified contact, check the originating thread manually before creating a lead.
- The daily queue ranks unresolved inbound messages first, then overdue actions, missing assignees, pricing reviews and missing next steps. Blocked and opted-out contacts are held separately. Suggestions are rules based on CRM activity, tasks and message phrases. Unknown conversations outside the configured sources require manual confirmation.
- Each estimate covers one home and 365 nights in USD. The illustrative net-receipts formula includes guest cleaning charges and deducts platform fees before the management percentage. Actual cleaning costs are separate. Management must review the basis and costs for each home. Approval covers this commercial summary only. It does not change a signed agreement, the older manual proposal workflow or an external document.

## Release checks

Compare the feature branch with the deployed Sales revision, confirm data access and scope, reconcile historical inquiries and opt-outs, and test the selected sources against a controlled export. Confirm a daily owner for exceptions and failed imports. No monitoring schedule is enabled in this preview.

The test suite uses a separate local database named with the `codex_sales_qa_` prefix. Set both `DATABASE_URL` and `SALES_QA_DATABASE_URL` to the same disposable QA instance before running `python -m pytest dashboard/sales/tests`. The QA suite truncates its own fixture data. Never point it at a live or preview database.

## Private management review

The manager-only route `/sales/agent/review` is disabled until both the Sales agent flag and an explicit server-side `EH_AGENT_REVIEW_PATH` are configured. It reads the Sales database through the existing authenticated session. Test leads are excluded. Open tasks, lead status and salesperson are read from the database. A reviewed thread is displayed alongside a CRM lead only if the CRM ID and unique normalized name match. Closed records cannot display an active proposal.

The offline review uses the same template and calculations with the latest staged `leads.csv`. It requires a private folder outside version control with a `sources` subfolder. Sources include the CRM export, reviewed message excerpts and links in `mail.json`, grouped alert metadata in `alerts.json`, reviewed case notes and recorded tasks in `review.json`, and the monthly inventory and amounts in `forecast.json`. The rendered file contains personal information. Keep it on the authorized device. No real data is included in the repository or sample server.

Run `python -m scripts.sales_snapshot /path/to/private-review --quiet` for a single local check. This is suitable for a daily job after approval. It hashes local inputs and render code, skips unchanged files, reconciles monthly lodging against separately booked and linked nights and verifies the annual management fee. The previous output is preserved on validation failure. There is no model call, outbound message, production write or scheduler installation. A local check cannot fetch new mailbox data. Live mail ingestion requires an authorized source and a reliable incremental cursor. Keep source timestamps visible and check failures separately before relying on a recurring job.
