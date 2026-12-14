# Sales CRM simplification — tickets 872–875

Source: November 4 Operation Discussion [notes](https://mynotes.zoom.us/Aw2V-gW5R9qGe1d_i-Y66g) and shared recording transcript. The recording's CRM segment runs 00:02–19:54; its elapsed timestamps differ from the full transcript referenced in the tickets. Final decisions at 08:24 remove Pipeline; 08:51–09:30 retain salesperson/team scheduling; 09:48–09:56 retain period reports. The six columns and two detail sections are specified at 11:48–14:01. Notes and the top status control are specified at 14:17–14:50.

Richard confirmed New, Contacted, Qualified, Closed/Lost in this implementation chat on November 5, 2026. The only required capture field is the owner's name; a first name is sufficient. The UI captures it once and creates the linked owner/contact/title without asking for duplicate inputs. Phone, email, address, salesperson, source evidence and internal notes are optional. Manual entry is the default source; New is the default status. Nonempty emails/URLs and supplied property numbers remain validated.

The main list contains exactly Owner's name, Phone number, Email address, Property address, Salesperson, Lead status. Expanded details show owner/contact and property sections; separate append-only notes; retained earlier context; tasks; and activity history. Old property names, markets, additional contacts, source evidence, contract records, permissions and history remain stored. Pipeline and contract controls are hidden from the normal caller flow. No lead records are rewritten by the migration.

Caller statuses use the new nullable `sales.deals.lead_status` column, independent of legacy commercial stages. Existing unsigned records are displayed as New for stages 0–1, Contacted for stage 2, Qualified for stages 3–5, and Closed/Lost for lost/disqualified outcomes. This display mapping makes no database writes. Existing signed leads retain Won / signed and cannot be reclassified by the caller status control. Explicit status changes are version-checked and audited. Closed/Lost closes the lead and cancels its open tasks with history; reopening does not revive cancelled appointments. A follow-up is optional for the caller workflow.

Tasks use the existing Sales timezone (America/Los_Angeles by default). The week calendar filters by task owner and due date, independent of lead creation date, and supports all salespeople. Existing tasks remain. Reports distinguish leads created in the selected period from notes/conversations recorded during that period, including older leads. Existing financial reports remain under Additional reporting and use USD.

## CSV handoff

The authenticated download `/sales/api/import/template.csv` generates the canonical header directly from the importer. `/sales/import-guide` contains the field dictionary and instructions for Usman/Ethan. The standard headers are:

```csv
owner_name,phone,email,property_address,bedrooms,bathrooms,amenities,salesperson,lead_status,lead_source,source_evidence_url,internal_notes
```

Only `owner_name` is required; optional columns can be omitted and unknown values stay blank. A name-only CSV is valid. `salesperson` accepts one exact eligible name or ID; no guessed matches. `lead_status` accepts the four confirmed labels; blank defaults to New. `lead_source` names an active source (created if absent), otherwise the chosen fallback source/Manual entry applies. `amenities` uses `|` separators. Bedrooms are 0–100 integers; bathrooms are 0–100 half-bath increments. Quote commas, newlines and quotes using normal CSV quoting. Preserve phone numbers as text. Nonempty evidence links must be HTTPS. At most 200 rows / 500 KB.

Preview and commit share the same mapping and validation. Preview does not retain test leads. Commit is atomic and protected by a signed one-hour preview proof, actor binding, command replay and source-row replay. Unknown headers and ambiguous salespeople are rejected. Existing title-based CSV files remain supported under the legacy mapping. New research should use the standard template.

## Rollout and review

Run the explicit Sales migration before loading the new application code. It adds a nullable column/index; no data backfill, feature-grant changes or sample leads. A rollback can retain the unused column. Deploy only the Sales file changes after checking live hashes; preserve unrelated deployed overlays.

Usman's usage review and delivery of the template to Usman/Ethan remain human handoff steps. No messages or lead research are sent/executed by this change. Contract automation, external calendars, dialers and a replacement pipeline remain deferred.
