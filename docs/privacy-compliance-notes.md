# OpenUp: Data Privacy Review Notes

Prepared for the project adviser and whoever acts as Data Protection Officer (DPO).

These notes compare OpenUp with the main requirements of the Philippine Data Privacy Act of 2012 (RA 10173), its Implementing Rules and Regulations (IRR), and the National Privacy Commission (NPC) circulars. **They are a technical self-review, not legal advice, and do not certify compliance.** Items marked **Gap** need a decision or action from the institution, the barangay, or a DPO.

## What OpenUp does today

| Area | What is in place |
|---|---|
| Consent (Sec. 12–13, sensitive information) | Each resident, psychologist, and barangay account must agree before using the service; the server enforces this, not just the screen. Consent is versioned and timestamped, and every decision is kept in a history. Users can withdraw consent in Privacy Settings. |
| Separate, optional consent | Sharing wellness data with psychologists and using the AI Crisis Companion are separate opt-ins, off by default, and each can be changed at any time. |
| Transparency (Sec. 16a) | Plain-language Privacy Policy 2.0 explaining what is collected, why, who sees it, how long it is kept, and the limits of confidentiality. The administrator publishes new versions, and significant changes require users to consent again. |
| Data subject rights (Sec. 16) | Users can download their data, request access, correction, or deletion, or raise a concern. Requests are tracked by an administrator, and the user is notified of each status change. |
| Proportionality, need-to-know access | Every role is checked on the server. Residents reach only their own records. Psychologists reach only their own clients. Barangay staff see only anonymized statistics plus safety alerts. Wellness percentages are hidden for groups smaller than 3 people. |
| Security (Sec. 20) | Passwords are hashed with bcrypt and logins use signed tokens. Traffic uses HTTPS. The database blocks direct public access. Video-call passes are limited to the session's participants. Voice recordings and documents are opened only through short-lived links. |
| Accountability (Sec. 21) | An append-only audit log records staff changes, refused access, failed sign-ins, data exports, and report downloads. The database blocks edits and deletions of log entries. No message or health content is logged. |
| Notifications | Notifications avoid sensitive details; for example, barangay alerts say "a resident may need follow-up" without the reason. |

## Gaps and open questions

1. **Gap: Personal Information Controller and DPO.** The NPC requires a named controller (the barangay/LGU or the operating institution) and a registered DPO. The policy currently points users to "the system administrator". Name the controller and add DPO contact details to the policy before real use.
2. **Gap: NPC registration.** Systems that process sensitive personal information of 1,000 or more people must be registered with the NPC (NPC Circular 2022-04). Check this before any live rollout.
3. **Gap: Privacy Impact Assessment (PIA).** A PIA is expected for a system handling mental-health data. None has been done.
4. **Gap: Data sharing and outsourcing agreements.** These outside services process personal data:
   - Supabase: database and storage
   - Render and Vercel: hosting
   - the AI provider used by the Crisis Companion
   - Mailjet: email
   - Firebase: Google sign-in
   - PayMongo: payments, when enabled

   Contracts or written terms for each, and a note on cross-border transfer (most are hosted outside the Philippines), are needed.
5. **Gap: Retention schedule.** The policy says data is kept while the account is active and then deleted or anonymized. Exact periods are not set, for example how long counseling and payment records are kept. Automatic deletion is not built; deletion is done by an administrator after a request. The institution should approve retention periods.
6. **Gap: Breach procedure.** The NPC requires notice within 72 hours of knowing about a qualifying breach. The policy promises notification, but there is no written incident-response procedure or breach log template yet.
7. **Open question: barangay safety alerts.** Barangay staff receive a named alert when a check-in or AI conversation suggests serious risk. This is disclosed in Policy 2.0 and is justified as protecting life and health. The adviser should confirm it fits the barangay's mandate, the Mental Health Act's confidentiality rules (RA 11036, Sec. 4 and 5), and who at the barangay may receive these alerts.
8. **Open question: minors.** OpenUp does not check age. If residents under 18 may register, parental or guardian consent rules apply.
9. **Limitation: deletion is manual.** A completed deletion request means an administrator removed or anonymized the account using the existing admin tools. There is no one-click "erase everything" by design, because some records (payments, audit log) must be kept.
10. **Limitation: demo payments.** Demo payment mode (`DEMO_PAYMENTS`) must stay off whenever real people use the live site.

## Database changes for this work

- `db/privacy_enhancements.sql` adds:
  - `Privacy_Policy_Version` (policy versions)
  - `User_Consent.optional_consents` (optional permissions)
  - `User_Consent_Event.details` (consent history details)
  - `Data_Request` (data subject requests)
  - `Audit_Log`, append-only, enforced by a database trigger
- On first start after the migration, the server publishes Privacy Policy 2.0 (`server/privacy_policy_v2.md`). Everyone is then asked to review and agree once.
