# WBSSMS version 1: register and attendance

Status: agreed on 23 December 2026. What the school added on 24 December 2026 is marked so: stories 111 and following, and the rules under "Additions of 24 December 2026".

Sources: SRS v2.0 (27 Oct 2026), the sitemap and the wireframe. Where this spec and the SRS differ, this spec wins; every difference is listed under Further Notes. Terms follow `GLOSSARY.md`.

## Problem Statement

The Welude Birhan Sunday School keeps its people on paper. Nobody can say with confidence how many Members there are, which Section each belongs to, or who came last Sunday. The same person can be written down twice, old values are lost when details change, and children's details have no controlled access. New adults who attend but have not yet filed a Form are not recorded at all.

The full requirements document describes 100 mandatory requirements across 15 modules. That is too much for a small volunteer team to deliver at once, and most of it depends on an accurate register that does not exist yet.

## Solution

A web application for staff that holds one trustworthy record per Person, and records attendance by scanning Member Cards with a phone.

Staff register Learners and Members, or import them in bulk from a spreadsheet, with a duplicate check on both routes. Each Member gets a permanent Member Number, and everyone gets a printable Member Card. Attendance staff open a Session, scan cards and close it. Leaders see membership and attendance reports. Decisions are still made on paper; the HR Head records the outcome. Every change is kept, and every access to sensitive data is logged.

The interface is in English by default, with Amharic as an option, and dates use the Ethiopian calendar.

## User Stories

### Signing in and accounts

1. As a staff user, I want to sign in with a username and password, so that only authorised people reach the register.
2. As a staff user, I want a sign-in error that does not say whether the username exists, so that outsiders cannot discover accounts.
3. As a System Administrator, I want accounts to lock after five failed attempts, so that passwords cannot be guessed.
4. As a System Administrator, I want to unlock an account and reset a password, so that staff can get back to work.
5. As a System Administrator, I want two-step sign-in to be required for my role, so that a stolen password is not enough.
6. As a staff user, I want to turn on two-step sign-in for myself, so that my account is better protected.
7. As a staff user with two-step sign-in, I want recovery codes, so that losing my phone does not lock me out.
8. As a staff user, I want to be signed out after 30 idle minutes, so that an unattended computer does not expose data.
9. As a staff user, I want to change my password, language and calendar, so that the system suits me.
10. As a System Administrator, I want to create and deactivate accounts, so that access follows who is serving.
11. As a System Administrator, I want to link an account to a Person, so that the system knows when someone acts on their own record.
12. As a System Administrator, I want to grant a role with start and end dates, so that temporary access ends by itself.
13. As a System Administrator, I want to limit a Section Head to one Section, so that they see only their own people.
14. As a System Administrator, I want one user to hold several roles, so that a small team can cover all duties.
15. As a staff user, I want a role change to end my session, so that old permissions stop at once.
16. As a staff user, I want menus to show only what I can open, so that I am not distracted by pages I cannot use.
17. As a staff user, I want a clear "no access" page, so that I know whom to ask.

### Setting up the school

18. As a System Administrator, I want to edit the organization tree, so that it survives changes to the bylaw.
19. As a System Administrator, I want to set each Section's name, letter and age band, so that the school can change them without a developer.
20. As a System Administrator, I want overlapping age bands refused, so that everyone fits exactly one Section.
21. As a System Administrator, I want a new age band to apply from a date I choose, so that past records stay correct.
22. As a System Administrator, I want to edit the lists used on forms, such as occupations and termination reasons, so that they match how the school speaks.
23. As a System Administrator, I want to change thresholds such as the late grace period, so that rules can be tuned.
24. As a System Administrator, I want to change the Member Number format for future numbers only, so that issued cards stay valid.
25. As an Auditor, I want to see who changed which setting and when, so that rule changes are accountable.

### Registering people

26. As a Records Officer, I want to register a Learner with only essential details, so that a newcomer is recorded on their first day.
27. As a Records Officer, I want to file a Child Form for someone under 18, so that children become Members correctly.
28. As a Records Officer, I want a guardian to be required for anyone under 18, so that every child has a responsible adult on record.
29. As a Records Officer, I want to file a Temporary Form for someone who finished the first semester of Year 1, so that they become a Candidate on Probation.
30. As a Records Officer, I want to file a Temporary Form for a transfer-in with their former school and letter reference, so that their three-month Probation is recorded.
31. As a Records Officer, I want to file a Permanent Form for someone who completed Year 2, so that they become a Regular Member.
32. As a Records Officer, I want to confirm that a required completion was verified, so that eligibility is recorded until the education module exists.
33. As a Records Officer, I want to record clergy and deacons with their proof of church education, so that their six-month Probation applies.
34. As a Records Officer, I want to file an Honorary Form with a decision reference, so that contributors are recognised properly.
35. As a Records Officer, I want a Learner who files a Form to keep the same record, so that their attendance history stays with them.
36. As a Records Officer, I want to enter birth dates in the Ethiopian calendar, so that I can copy them straight from paper.
37. As a Records Officer, I want to enter a birth date as a full date, month, year or estimated age, so that incomplete paper forms can still be used.
38. As a Records Officer, I want optional fields left blank to mark the profile incomplete, so that I can finish it later.
39. As a Records Officer, I want to record guardian consent for a child's data, so that the school can show it was given.
40. As a Records Officer, I want phone numbers put into one format, so that they can be searched and compared.
41. As a Records Officer, I want a Member Number issued automatically with the Membership, so that numbers are never repeated.
42. As a Records Officer, I want to record an old paper ID, so that people can still be found by it.
43. As a Records Officer, I want to link family members, so that siblings share a guardian without retyping.

### Preventing duplicates

44. As a Records Officer, I want a warning when a new person resembles an existing one, so that nobody is registered twice.
45. As a Records Officer, I want "Haile" and "Hayle" treated as possible matches, so that spelling differences do not hide duplicates.
46. As a Records Officer, I want saving blocked until I choose "same person" or "not a duplicate", so that the question is always answered.
47. As a Records Officer, I want "not a duplicate" remembered, so that I am not asked about the same pair again.
48. As a Records Officer, I want to compare two records side by side and merge them, so that one correct record remains.
49. As a Records Officer, I want a merged person findable by either Member Number, so that old cards and papers still lead to them.

### Finding and maintaining people

50. As an HR Officer, I want to search by name, Member Number, old paper ID or phone, so that I find people quickly.
51. As an HR Officer, I want to filter by Section, Category, Status, age, occupation, education and employment, so that I can find people with a given profile.
52. As a Section Head, I want to see only the people in my Section, so that I can care for them without seeing others.
53. As a Section Head, I want Learners clearly marked, so that I can encourage them to join.
54. As an HR Officer, I want to edit a person's details with a reason, so that the change makes sense later.
55. As an HR Officer, I want to see every past value of a field, so that I can undo a mistake.
56. As an HR Officer, I want a timeline of Category, Status and Section, so that I understand someone's history.
57. As an HR Officer, I want to record a confessor father and repentance status, so that spiritual care is supported.
58. As a Member, I want my spiritual details visible only to HR, so that my confidence is respected.
59. As a guardian, I want my child's contact details hidden from staff who do not need them, so that my child is protected.
60. As a System Administrator, I want to see only basic details by default, so that running accounts does not expose private data.

### Recording decisions

61. As an HR Head, I want to record a Status change with its reason, date and minute number, so that the register matches the Council's decisions.
62. As an HR Head, I want only valid Status changes offered, so that I cannot record an impossible one.
63. As an HR Head, I want to record a leave or suspension with an end date, so that the person returns to Active by themselves.
64. As an HR Head, I want to record why a Membership ended using the bylaw's reasons, so that reports are meaningful.
65. As an HR Head, I want to record a readmission, so that a returning Member keeps their number and history.
66. As an HR Head, I want to record a move to another Section, so that people advance as they grow up.
67. As an HR Head, I want to list people whose age is outside their Section, so that I know whose move to consider.
68. As an HR Head, I want to record a move to Special Regular, so that long-serving Members are recognised.
69. As an HR Head, I want to be prevented from recording decisions about myself, so that the record is trusted.
70. As a Records Officer, I want a Child who turns 18 to become a Candidate and stay Active, so that nobody loses their Membership on a birthday.
71. As a Records Officer, I want a list of people who turned 18 and still owe a Permanent Form, so that I can follow up.
72. As an HR Officer, I want a list of Probation periods that are ending, so that each is reviewed on time.

### Importing paper records

73. As a Records Officer, I want to download a spreadsheet template, so that volunteers can type up paper forms offline.
74. As an HR Officer, I want to upload a filled template for checking, so that nothing enters the register unreviewed.
75. As a Records Officer, I want each row's errors explained, so that I can correct the file.
76. As a Records Officer, I want possible duplicates flagged against the register and within the file, so that bulk entry stays clean.
77. As a Records Officer, I want to approve and commit only the rows I choose, so that good rows are not held up by bad ones.
78. As a Records Officer, I want imported Members numbered by the year they actually joined, so that their numbers are truthful.
79. As an Auditor, I want each imported person traceable to a file and row, so that errors can be investigated.

### Member Cards

80. As a Records Officer, I want to print one card or a sheet of cards, so that a whole Section can be prepared at once.
81. As a Learner, I want a card marked "Learner", so that my attendance counts from the start.
82. As a new Member, I want my Learner card's QR code to keep working, so that I can attend while my new card is printed.
83. As a Records Officer, I want to reprint a damaged card without changing its code, so that replacement is simple.
84. As a Records Officer, I want to cancel a lost card and issue a new code, so that nobody else can use it.
85. As a guardian, I want the QR code to contain no personal details, so that a lost card reveals nothing when scanned.

### Attendance

86. As an HR Officer, I want to create a Program that is open or for chosen Sections, so that the right people are expected.
87. As an Attendance Operator, I want to create one Session or a weekly series, so that I do not set up every Sunday by hand.
88. As an Attendance Operator, I want to open a Session and scan cards with my phone, so that check-in is fast.
89. As an Attendance Operator, I want large success, repeat and error messages with colour, sound and text, so that I can work without studying the screen.
90. As an Attendance Operator, I want to see the scanned person's name, so that I notice a borrowed card.
91. As an Attendance Operator, I want a second scan to say "already recorded" with the time, so that nobody is counted twice.
92. As an Attendance Operator, I want cancelled cards and Terminated Members refused with a reason, so that I know what to say.
93. As an Attendance Operator, I want to check someone in by name with a reason, so that a forgotten card is not a problem.
94. As an Attendance Operator, I want late arrivals marked Late automatically, so that I do not have to judge.
95. As an Attendance Operator, I want closing a Session to mark the missing people on its Roster Absent, so that I do not enter them one by one.
96. As a Member On Leave, I want to be marked Excused instead of Absent, so that my record is fair.
97. As a Section Head, I want to run Sessions for my own Section, so that I do not depend on another operator.
98. As an HR Officer, I want to correct a closed Session with a reason, so that mistakes can be fixed openly.
99. As an HR Officer, I want old Sessions to lock, so that past attendance stops changing.

### Reports and audit

100. As an HR Head, I want counts by Category, Status, Section and gender, so that I can report to the Council.
101. As a Section Head, I want attendance for my Section over a period, so that I can see who is drifting away.
102. As an HR Officer, I want a person's attendance rate, so that later decisions rest on facts.
103. As an HR Officer, I want a list of people matching any filter, so that I can plan activities.
104. As a report user, I want to export to Excel, PDF or CSV, so that I can share results in meetings.
105. As an Auditor, I want totals without names, so that I can oversee without seeing private data.
106. As an Auditor, I want to search the audit log by user, person, record and date, so that I can investigate.
107. As an Auditor, I want views of sensitive data and all exports logged, so that misuse can be found.
108. As an Auditor, I want log entries that nobody can alter, so that the log can be trusted.

### Language

109. As a staff user, I want to switch between English and Amharic, so that I can work in the language I prefer.
110. As a staff user, I want Ethiopian dates in both languages with a Gregorian option, so that dates match the church's calendar.

### Added on 24 December 2026

111. As an HR Head, I want to correct what was copied wrongly from the papers of a Membership, with a reason, so that a slip of the pen does not stay for ever.
112. As a Records Officer, I want to file an old paper Form with the date on it, so that the Member Number and the history are right.
113. As an HR Head, I want a list of old dates that one officer entered alone, so that I can compare them with the papers.
114. As an HR Officer, I want to enter the attendance of a past Session from a paper list, with a reason, so that a power cut does not leave a gap.
115. As an HR Officer, I want to record that a Learner has left the school or died, so that nobody expects them at a Session.
116. As an HR Officer, I want to record that a Learner who had left is back, so that they keep the same record and history.

## Implementation Decisions

### Architecture

- One TypeScript repository holding a NestJS API, a React and Vite web application, and a small shared package for the calendar and shared types. PostgreSQL is the only data store. Everything runs with Docker Compose behind a reverse proxy that provides HTTPS, which phone cameras require.
- The API is a modular monolith. Each module owns its tables in its own database schema and is used by others only through its public interface. An automated check enforces the boundaries.
- Modules: identity and access; organization and settings; people; membership; cards; attendance; import; reports; audit.
- The API is documented with OpenAPI, and the web application is only a client of it.
- Database changes are versioned migrations. The data access library must support exclusion constraints and row locks; Drizzle is the default choice.
- The scanner is a page of the web application, not a separate application.

### Data

- Every record has a UUID. Member Numbers are identifiers for people, never keys.
- Attendance, cards, Section history and contact details belong to the Person (ADR 0001). Category and Status history belong to the Membership.
- Section, Category and Status are stored as dated periods. The database prevents overlapping periods for the same subject. The current value is the period containing today.
- A leave or suspension with an end date is stored together with the following Active period, so no scheduled job is needed to end it.
- Nothing about a person is physically deleted.
- Names are given, father's and grandfather's, in English spelling only (ADR 0003). Each name also has a generated matching key that brings common spelling variants together. Trigram indexes on names and keys support search.
- Dates are stored as Gregorian. One shared calendar service converts them, and calculates age in completed years by Ethiopian birthday.
- Year-only birth dates use a mid-year estimate and are flagged approximate.
- Spiritual details are encrypted by the application before storage, as well as being restricted by role.

### Registration

- Required for everyone: given, father's and grandfather's names, gender, birth date at any precision, and one phone, which may be the guardian's. A primary guardian is also required under 18. Anything else missing marks the profile incomplete.
- Section is suggested from age. The minimum age for a Membership is 4.

| Form | Who | Category | Status |
|---|---|---|---|
| Child | Under 18, with guardian | Child | Active |
| Temporary | Finished Year 1 first semester, or transfer-in | Candidate | Probation |
| Permanent | 18 or over, completed Year 2, believer declaration and bylaws accepted | Regular | Active |
| Permanent, clergy or deacon | As above, with proof of church education | Regular | Probation, six months |
| Honorary | Contributors, with a decision reference | Honorary | Active |

- Transfer-in Probation lasts three months. Probation after the first semester has no fixed end; it ends with the Permanent Form.
- Filing a Form creates the Membership, the Member Number, and a card code if the Person has none, in one transaction.
- A daily, repeatable job moves a Child to Candidate on their 18th birthday and leaves Status unchanged. People with approximate birth dates are listed for manual review instead.

### Member Number

- Format: Section letter when issued, two-digit Ethiopian year joined, four-digit sequence (ADR 0002). Letters are C, J, I, Y and A.
- Sequences are allocated under a row lock for each letter and year. Gaps are acceptable. A full sequence is refused with a clear error.
- The format is a setting that affects future numbers only.

### Status changes

| From | To | Condition |
|---|---|---|
| Probation | Active | Probation ended and Permanent Form filed |
| Active | On Leave | Start date; end date optional |
| On Leave | Active | End date reached, or recorded early |
| Active, On Leave | Suspended | Reason, end date and decision reference |
| Suspended | Active | End date reached, or recorded early |
| Any except Terminated | Terminated | Bylaw reason; decision reference unless death or withdrawal; letter reference for transfer-out |
| Terminated | Probation | Readmission, with decision reference |

- Only the HR Head records these, and never for a Person who is or was linked to their account. An account that is linked to nobody cannot record any.
- A decision may be dated in the past, but not before the last change of the same kind that has begun, or up to 12 months ahead. The last day of a leave, suspension or Probation is at most 5 years ahead.
- A Termination may not be dated before the last change of Category, except the automatic one at 18, which it then replaces, and a Form makes nobody Regular on a day on which they are Terminated. A leave or suspension may be dated before a later Form.
- The HR Head can call off a change that has not begun, with a reason. What was planned stays on record. Until it begins, only HR Officers and HR Heads see it.
- Special Regular requires more than 20 years of prior Regular Membership, in Ethiopian years. The time after a termination does not count. If a later decision leaves too few years for a move that has not begun, that move is called off.

### Additions of 24 December 2026

**Correcting a Membership.** An HR Head can correct, with a reason, what was copied wrongly: the old paper ID, the day of joining, the day since when someone is Regular, what a Form says, including its type and the "not verified" mark, and a change of Category that never happened.

- What follows from the corrected fact is worked out again by the rules for Forms and decisions: Category, Status, Probation and the years for Special Regular. Everything else on record stays.
- Whoever was Regular from the first day stays so if only the day of joining is corrected. If the completed years as a Regular Member change, the page tells the old and the new number before it saves.
- If two Memberships were joined and an HR Head said that the later one is right, the day on which that one began stays. What its Forms say can be corrected.
- The Member Number stays, also if the year of joining changes.
- A correction is refused if something that has begun, such as a leave or Special Regular, would not have been possible. What is only planned is called off instead.
- An old paper ID that somebody else has is accepted once the HR Head confirms that the school gave it twice.
- The old values, the reason and who corrected them stay on record. HR Officers and HR Heads see them on the timeline.
- Nobody corrects their own Membership: the rule is the same as for decisions.

**The date on the paper.** A Form filed by hand counts from the date on the paper. Unless the officer changes it, that is today.

- The year in the Member Number, the Probation and the day since when someone is Regular follow from this date. So does turning 18: an adult can file the Child Form of their childhood.
- The date is never in the future, and not before what is on record for the Membership. The age that a Form needs is the age on that day.
- A date is old if it lies in an earlier Ethiopian year than the day on which it was entered. Old dates count at once. The HR Head has a list of them: of Forms filed by hand, and of imported rows about someone who was a Learner on record already.
- A Form with an old date can be filed without proof of the completion, and then has the "not verified" mark, as in an import. A new Form needs the proof.
- The HR Head marks each one as compared with the paper, or corrects it. Nobody marks their own, and an account that is linked to nobody marks none.

**Attendance entered later.** If a Session was not opened within 12 hours after it began, or was left open, an HR Officer can enter who came from a paper list, with a reason.

- This is possible until the last day on which the Session could be corrected, which counts from its own day: seven days later by default. A closed or Locked Session is never opened again. A month is stored for Auditors only after that day, and once it is stored, nothing in it is entered or corrected any more, whatever the setting says by then.
- The officer says who came, in time or late. Then the Session is closed as usual, and everyone is judged by its own day.
- The page of the Session shows since when and by whom it was entered later. HR Officers also see the reason. The audit log names it.
- Nobody enters their own attendance.

**Learners who leave.** An HR Officer can record that a Learner has left the school or died, with the day and the reason. This is not a Status, because only Members have one.

- From that day on they are a former Learner: on no Roster, in no total or follow-up list, without a card to print, and not checked in. What was recorded before stays, and so does every closed Session.
- The day is not in the future, and not before the registration or before what was recorded last.
- Someone who has left can come back, from a day after they left. Someone who left can be recorded as having died since. Whatever was recorded by mistake can be taken back with a reason, and then counts on no day.
- A former Learner files no Form, by hand or in an import, until it is on record that they are back.
- A guardian who died as a Learner counts like any guardian who has died: the child has nobody who can answer. One who has only left stays a guardian.
- Two records are not joined while one is of a former Learner and the other of somebody who still belongs to the school.
- Everyone who sees the person sees that they are a former Learner. The day, the reason, and whether they died are for those who see the reasons of decisions.
- Nobody records this about themselves.

### Duplicates and merging

- Matching uses the name key, birth year, and own or guardian phone. A probable match blocks saving until resolved.
- A merge asks which value to keep for each field, moves all history to the surviving Person, and keeps the other Member Number as a searchable alias. Where both attended the same Session, one record is kept.

### Access

Permissions combine role, scope, action and field group. The API enforces them and leaves restricted fields out of its responses. Refused attempts are logged. New roles start with no permissions.

| | Sys Admin | Records | HR Officer | HR Head | Attendance | Section Head | Auditor |
|---|---|---|---|---|---|---|---|
| Basic details | View | Edit | Edit | View | During Session | View, Section | – |
| Contact, family, education, work | – | Edit | Edit | View | – | View, Section | – |
| Spiritual details | – | – | Edit | View | – | – | – |
| Register and file Forms | – | Yes | Yes | – | – | – | – |
| Resolve and merge duplicates | – | Yes | – | – | – | – | – |
| Import | – | Upload, commit | Upload | – | – | – | – |
| Record decisions | – | – | – | Yes | – | – | – |
| Correct a Membership | – | – | – | Yes | – | – | – |
| Check old dates of Forms | – | – | – | Yes | – | – | – |
| Record that Learners leave | – | – | Yes | – | – | – | – |
| Reasons and references of decisions | – | – | View | View | – | – | – |
| Cards | – | Yes | Yes | – | – | – | – |
| Programs | – | – | Yes | – | – | – | – |
| Sessions and check-in | – | – | Yes | – | Yes | Section | – |
| Enter past attendance | – | – | Yes | – | – | – | – |
| Reports and export | – | Yes | Yes | Yes | – | Section | Totals only |
| Audit log | – | – | – | – | – | – | View |
| Users and settings | Yes | – | – | – | – | – | Setting history |

- An Attendance Operator's name search returns only name, Member Number and Section, and only while a Session is open.
- A user with several roles gets the combined access of all of them.
- Passwords are hashed with Argon2id. Sessions are held on the server so they can be ended at once. The first System Administrator is created by a setup command.

### Cards and attendance

- A card's code is a random token with no personal data. It is stored hashed for lookup and encrypted for reprinting.
- A Program is either open or for chosen Sections. Only Section Programs have a Roster, made of Learners and Members in those Sections on the Session date, excluding Terminated, Special Regular and Honorary Members. Special Regular and Honorary Members are never marked Absent, and can still be checked in if they come.
- A Session moves from Scheduled to Open to Closed to Locked. Locking happens a configurable number of days after the day of the Session, seven by default, however late it was closed: one that is closed later than that is Locked at once. The number is fixed when the Session closes, so a change of the setting applies only to Sessions that are closed after it.
- Attendance is Present, Late, Excused or Absent. Late applies after a configurable grace period, 15 minutes by default.
- On closing, people on the Roster with no record become Excused if they are On Leave that day, and otherwise Absent.
- The database allows one attendance record per Person per Session. Repeat scans return the original time.
- Scanning needs a connection. If a scan cannot reach the server, the operator sees a failure, never a success.

### Import

- One spreadsheet row is one person. Rows go to a holding area, are checked individually, and enter the register only when a Records Officer commits them.
- The template includes Category, year joined and old paper ID, so existing Members keep their standing. Unproven completions import with a "not verified" flag.
- The original file, batch and row-to-person links are kept permanently, in the database.

### Audit

- Each change and its audit entry are saved in one transaction. The application's database account can add and read audit entries but not change or delete them.
- Logged: every change, sign-in, failed sign-in, refused access, export, and view of sensitive or child-protected details.

### Interface

- Page structure and navigation follow the wireframe, showing only version 1 pages. The visual style is new: green from the school's logo as the main colour, gold sparingly, red only for errors.
- All interface text lives in translation files, English first. Amharic appears only there and in no code, setting or identifier.
- The Amharic name is written ውሉደ, as in the logo.
- Works on current Chrome, Edge and Firefox, meets WCAG 2.1 AA, and is comfortable one-handed on a mid-range Android phone.

### Performance

- Designed for 5,000 people and 20 staff at once. 95% of scans and searches answer within one second, and a 5,000-row report finishes within ten.

## Testing Decisions

A good test describes something a user or the school would notice, and keeps passing when the code behind it is reorganised. Tests do not call internal services, check private methods or replace the database with a stand-in.

**Main seam: the HTTP API, running against a real PostgreSQL.** Nearly every rule is tested here, by signing in as a role, making requests and checking responses. The database must be real because it enforces overlaps, single attendance records, number allocation and audit protection. The clock is the only thing tests control, so that birthdays, late arrivals and locking can be checked.

**Second seam: the browser.** A small set of complete journeys proves that the screens work with the API: register a person through the duplicate check; import and commit a file; open a Session, scan and close it; and switch to Amharic.

**One exception: the shared calendar service** is also tested directly against known dates, because hundreds of conversions, including leap years, are impractical through the API.

Behaviour that must be covered:

- Every cell of the access table, including fields left out of responses.
- Every allowed Status change, and refusal of the others.
- Every Form, with its missing-requirement cases.
- Many simultaneous registrations receiving different Member Numbers.
- The same card scanned by two operators at once giving one record.
- Duplicate detection against a list of common English spellings of Ethiopian names.
- An import of 200 rows with 5 errors and 3 possible duplicates, entering nothing until committed.
- Turning 18, including running the job twice.
- Audit entries that cannot be changed or deleted.

There is no earlier code, so there are no existing tests to follow. SRS acceptance cases AC-01, 02, 03, 08, 09, 10 and 11 apply, adjusted for the differences below.

## Out of Scope

- Approvals engine, and the Management Office role.
- Leave requests, discipline cases and grievances.
- Education: years, courses, classes, enrollment, teachers, schedules and results.
- Automatic Section transitions.
- Department assignments, positions and service letters.
- Song groups, readiness, events and deployments.
- Notifications of any kind.
- Alerts for 3 and 12 months of absence.
- Offline scanning.
- Photos and scanned documents.
- Amharic names.
- Member and parent portals, SMS, Telegram, email and mobile apps.
- Contributions, finance, library, charity and elections.
- Hosting real people's data.

## Further Notes

### Differences from SRS v2.0

| SRS | Version 1 | Reason |
|---|---|---|
| Records keyed to Membership | Keyed to Person | Learners need attendance before joining |
| Amharic is the default language | English is the default | Owner's decision |
| Names in Ge'ez and Latin (MEM-10, L10N-03, AC-02) | English spelling only | Owner's decision |
| Ge'ez prefix and three digits | English letter and four digits | Simpler identifiers, more room |
| Status changes need an approved request | HR Head records paper decisions | Approvals come later |
| Offline scanner (ATT-08) | Online only | The church connection is reliable |
| Photo on the card (ATT-03), scanned form attached (IMP-05) | Neither | Less data about children |
| Conflicting access for System Administrator | Basic details only | Resolves the contradiction |
| Event outbox | Direct calls and shared transactions | Nothing consumes the events yet |
| Database row-level security as a second check | API enforcement only | Few scopes so far; revisit with more roles |

### Choices made while writing this spec

These were not discussed, so correct any that are wrong:

- HR Officers create Programs; Attendance Operators run Sessions.
- A Suspended Member can still be checked in, and the operator sees the Suspended notice.
- The age-18 change happens automatically, except for approximate birth dates.
- Guardian consent is recorded but does not block registration, until the legal wording is settled.

Decided by the owner since:

- Special Regular and Honorary Members are not on the Roster (24 December 2026). The bylaw keeps Special Regular Members from regular programs, so they would have been marked Absent every time, and Honorary Members have a similar problem.

### Before real data is entered

- The school confirms the Member Number format and the age bands (Youth 19–30, Adults 31+).
- The school gets legal advice on where data may be stored and on guardian consent.
- Hosting is chosen, with encrypted storage, off-site backups and a tested restore.
- The fields are compared with the real paper forms, which were not available for this spec.
- A fluent speaker reviews the Amharic.
- The original logo artwork is found for printing; the current file is 640 × 640 pixels.
