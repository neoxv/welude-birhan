# Walkthrough of WBSSMS version 1

This document shows everything that version 1 does, and how to try each part yourself. It is for the school and for developers who are new to the project. You need about two hours for all of it.

- What the system must do is in [specs/version-1.md](specs/version-1.md). The numbers in brackets, such as (stories 1–17), are the user stories there.
- The words of the school, such as Learner, Member, Form, Section and Session, are explained in [`GLOSSARY.md`](../GLOSSARY.md).
- The guide for whoever runs the real system is [running-the-system.md](running-the-system.md).

Names of pages and buttons are written as the English interface shows them, in "quotes".

**Use made-up people only.** The trial system below has public passwords and a public key. Never enter a real person into it.

## Contents

1. [What version 1 contains](#1-what-version-1-contains)
2. [Initial setup](#2-initial-setup)
3. [Who can do what](#3-who-can-do-what)
4. [The features, and how to test each](#4-the-features-and-how-to-test-each)
5. [What the system does by itself](#5-what-the-system-does-by-itself)
6. [The automated checks](#6-the-automated-checks)
7. [What nobody has tried yet](#7-what-nobody-has-tried-yet)

## 1. What version 1 contains

A web application for the staff of the Sunday School. It holds one record for each Person, and records attendance by scanning Member Cards with a phone.

| Area                          | In short                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| Signing in and accounts       | Users, seven roles, two-step sign-in, locking after failed attempts, sign-out when idle                  |
| Setting up the school         | Organization, Sections with letters and age bands, lists for forms, thresholds, the Member Number format |
| Registering people            | Learners, the four Forms, guardians and family, Member Numbers, incomplete profiles                      |
| Preventing duplicates         | A check at registration, a page to compare and join two records                                          |
| Finding and maintaining       | Search, filters, profile with tabs, editing with a reason, change history, spiritual details             |
| Decisions                     | Status, leave, suspension, Termination, readmission, Section moves, Special Regular; follow-up lists     |
| Import                        | An Excel template, a check of each row, entering chosen rows into the register                           |
| Member Cards                  | Cards with a QR code that holds no personal data; print, reprint, cancel                                 |
| Attendance                    | Programs, Sessions, scanning, check-in by name, closing, corrections, locking, entering later            |
| Reports and audit             | Counts and lists of people, attendance reports, files in Excel, PDF and CSV, the audit log               |
| Language                      | English and Amharic, Ethiopian and Gregorian dates                                                       |
| Running it                    | Docker Compose with HTTPS, backup and restore, commands for the first user and for lost access           |

Not in version 1, among others: education (courses, classes, results), approvals, notifications, scanning without a connection, photos, Amharic names, pages for Members and parents, and finance. The spec lists all of it under "Out of Scope".

## 2. Initial setup

### What you need

- A computer with **Docker Desktop** installed and running (on Linux: Docker Engine with Compose).
- The folder of the project.
- Chrome, Edge or Firefox.
- An authenticator app on your phone, such as Google Authenticator. Only the System Administrator needs it.

All commands are typed in the program Terminal, in the folder of the project.

### A. A trial system with a made-up school (use this for the walkthrough)

This fills an empty system with 5,000 made-up people, 20 members of staff and 12 weeks of attendance.

1. Start the system. The first time takes several minutes.

   ```
   docker compose up --detach --wait
   ```

2. Fill it. Put a name of your own in place of `almaz`. It asks for a password of at least 12 characters; nothing appears while you type. A number after the name makes fewer people and is faster, from 100 to 5000.

   ```
   docker compose run --rm fill almaz 500
   ```

   At the end it lists the users. **All of them have the password that you typed.**

3. Open `https://localhost`. The browser warns, because this computer vouches for itself. For a trial, choose "Advanced" and go on.

4. Sign in with your own name. The page asks you to set up two-step sign-in: scan the code with the authenticator app and type the 6 digits. Then it shows recovery codes.

The users of the made-up school:

| Username                                                                        | Role                                  |
| ------------------------------------------------------------------------------- | ------------------------------------- |
| the name that you chose                                                         | System Administrator                  |
| `example-records-1`, `-2`, `-3`                                                 | Records Officer                       |
| `example-hr-1`, `-2`                                                            | HR Officer                            |
| `example-hr-head`                                                               | HR Head (linked to a made-up Person)  |
| `example-door-1` to `example-door-7`                                            | Attendance Operator                   |
| `example-head-of-children`, `-juniors`, `-intermediates`, `-youth`, `-adults`   | Section Head of that Section          |
| `example-auditor`                                                               | Auditor                               |

The made-up school has a "Lesson" Program for each Section every Sunday at 09:00, a "Sunday liturgy" every fourth Sunday, and an "Open evening" that is open to everyone. Sessions are planned for four more weeks.

If the start says that a **port is already allocated**, another program uses port 80 or 443. Copy `.env.example` to `.env`, set for example `HTTP_PORT=8080` and `HTTPS_PORT=8443`, start again, and open `https://localhost:8443`.

To use two users at once, open a private window or a second browser for the second one.

When you are done, delete the trial. **This deletes everything in the system.**

```
docker compose down --volumes
```

### B. An empty system

Use this to see what the school sees on the first day.

```
docker compose up --detach --wait
docker compose run --rm setup almaz
```

Then sign in, set up two-step sign-in, open "Users", and add the other users with their roles. The register is empty; a Records Officer registers the first people.

### C. The real system

Follow [running-the-system.md](running-the-system.md), "Start the real system". It adds what a trial leaves out: passwords and an encryption key of your own, a second System Administrator, linking officers to their own Person, backups, and the list "Before real data is entered".

### D. For developers

Needs Node 24.12 or later, and Docker.

```
npm ci
npm run dev
```

`npm run dev` starts a throwaway system with one administrator and prints the address and the password. The commands for all checks are in [section 6](#6-the-automated-checks) and in [`CONTRIBUTING.md`](../CONTRIBUTING.md).

## 3. Who can do what

A user sees only the menu items that their roles open. The home page offers the most common ones once more, as cards that say what can be done there. One user can have several roles.

| Role                 | Does                                                                                              | Main menu items                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| System Administrator | Users and roles, all settings. Sees only basic details of people                                  | "Users", "Organization", "Sections", "Member Number format", "Lists", "Settings"             |
| Records Officer      | Registers people, files Forms, resolves duplicates, imports, prints cards                         | "Register of people", "Duplicates", "Import people", "Follow-up lists", "Member Cards"       |
| HR Officer           | Edits people, spiritual details, Programs and Sessions, corrections of attendance, Learners who leave | "Register of people", "Sessions", "Programs", "Follow-up lists", "Reports"               |
| HR Head              | Records decisions and corrects Memberships                                                        | "Register of people", "Follow-up lists", "Reports"                                           |
| Attendance Operator  | Runs Sessions: opens, scans, checks in by name, closes                                            | "Sessions"                                                                                   |
| Section Head         | Sees the people of one Section, runs its Sessions, reads its reports                              | "Register of people", "Sessions", "Reports"                                                  |
| Auditor              | Totals without names, the audit log, the history of settings                                      | "Reports", "Audit log", "Setting history"                                                    |

The profile of a Person has tabs. Who sees which tab depends on the role: "Overview", "Family", "Contact", "Education and work", "Membership", "Attendance", "Card", "Spiritual" and "Change history".

## 4. The features, and how to test each

Each part says what the system does, and then gives steps with what should happen. Sign in as the user that is named. Where the steps say "a Person", open "Register of people" and choose anybody.

### 4.1 Signing in and accounts (stories 1–17)

**What it does**

- Sign-in with a username and password. The error is the same for a wrong password and for a username that does not exist.
- After five failed attempts the account is locked, until a System Administrator unlocks it. The page never says that an account is locked.
- A System Administrator must use two-step sign-in. Every other user can turn it on. Recovery codes replace a lost phone.
- After 30 idle minutes the user is signed out.
- A System Administrator creates and deactivates users, resets passwords, grants roles with a first and a last day, limits a role to one Section, and links a user to a Person.
- A change of roles ends the session of that user.

**How to test**

| Sign in as              | Do this                                                                                          | This should happen                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| nobody                  | Sign in with a wrong password, then with a username that does not exist                          | The same error both times                                                                           |
| nobody                  | Type a wrong password for `example-door-7` five times, then the right one                        | The right password is refused too                                                                   |
| System Administrator    | "Users", open `example-door-7`, choose "Unlock"                                                  | "The user is unlocked and can try again." The right password works again                            |
| System Administrator    | "Users", "Add a user". Then on the page of the new user, "Grant a role": Section Head            | The form requires a Section. With a "Last day", the role stops by itself after that day             |
| the new user            | Sign in before and after the role is granted                                                     | Before: "You have no role yet". After: the menu of a Section Head                                   |
| System Administrator    | Grant `example-door-1` a second role while that user is signed in elsewhere                      | That user is signed out at the next click, and has both menus after signing in again                |
| System Administrator    | On the page of a user: "Reset the password", "Deactivate", and under "Who this is" choose "Link" | Each is confirmed on the page. A deactivated user cannot sign in                                    |
| `example-hr-1`          | Choose your username in the bar at the top. On "Your account": "Change your password", and under "Two-step sign-in" choose "Set it up" | The next sign-in asks for a code. The recovery codes are shown once |
| `example-door-1`        | Type the address `https://localhost/admin/users`                                                 | The page "No access", which says whom to ask                                                        |
| System Administrator    | "Settings": set the idle minutes to 5, save, and leave a signed-in window alone for 5 minutes    | The window asks to sign in again. Set the value back to 30                                          |

### 4.2 Setting up the school (stories 18–25)

**What it does**

- "Organization": the tree of the school's units, with a first day for each.
- "Sections": name, letter and age band of each Section. Bands may not overlap, and new ages apply from a day that you choose, so the past stays as it was. The first set is Children 4–10, Juniors 11–14, Intermediates 15–18, Youth 19–30, Adults 31 and older.
- "Lists": the values that forms offer, such as occupations and reasons for a Termination.
- "Settings": failed attempts before an account locks (5), idle minutes (30), minutes before someone is Late (15), days after which a Session locks (7).
- "Member Number format": a number looks like `C190001`: the letter of the Section, the two-digit Ethiopian year of joining, and four digits. A change applies to future numbers only.
- "Setting history": who changed which setting, and when.

**How to test**

| Sign in as           | Do this                                                                       | This should happen                                                                     |
| -------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| System Administrator | "Sections": change the ages so that two bands overlap, and "Save the ages"    | Refused, with the reason                                                               |
| System Administrator | "Sections": move the border between two Sections by one year, from tomorrow   | Saved. People keep their Section; see the list "Section does not fit" in 4.6          |
| System Administrator | "Lists": "Add an item" to the occupations                                     | The new value is offered in the form "Register a person"                               |
| System Administrator | "Settings": change the minutes before someone is Late                         | Saved. See 4.9 for the effect                                                          |
| System Administrator | "Member Number format": change it                                             | People who have a number keep it. The next new Member gets a number in the new format  |
| `example-auditor`    | "Setting history"                                                             | Each change from above, with the user, the time, and the old and new value             |

Set everything back afterwards.

### 4.3 Registering people (stories 26–43, 112)

**What it does**

- "Register a person" needs only a few details. Without a Form the Person is a **Learner**.
- With a Form the Person becomes a **Member** and gets a Member Number at once:
  - **Child Form**: under 18. Category Child.
  - **Temporary Form**: after the first semester of Year 1, or as a transfer from another Sunday school with the letter reference. Category Candidate, on Probation.
  - **Permanent Form**: after Year 2. Category Regular.
  - **Honorary Form**: with the reference of the decision.
- Clergy and deacons are recorded with the proof of their church education.
- Anyone under 18 needs a guardian. Consent of the guardian can be recorded.
- A birth date can be a full date, a month, a year or an estimated age, in the Ethiopian calendar.
- Phone numbers are put into one format. Names are in English letters.
- Details that are left empty mark the profile as incomplete.
- A Learner who files a Form later keeps the same record and history.
- A Form counts from the **date on the paper**. A Form of an earlier year can say that its proof is missing; it is then "not verified". A Form of this year needs the proof.
- An old paper ID can be recorded, and the Person can be found by it.
- Family members can be linked, so that brothers and sisters share a guardian.

**How to test**

| Sign in as          | Do this                                                                                               | This should happen                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `example-records-1` | "Register of people", "Register a person": an adult, "Form": "None: register as a Learner"            | "The Learner is registered." The profile opens, marked as a Learner and as incomplete                      |
| `example-records-1` | On that profile, tab "Membership", "File a Form": Temporary Form, with the proof seen                 | The same Person is now a Candidate on Probation, with a Member Number such as `Y190001`                    |
| `example-records-1` | Register a child of 9 years with a Child Form, without a guardian                                     | Refused: a guardian is required                                                                            |
| `example-records-1` | The same with a guardian, new or found by name. Then on tab "Family", "Record consent"                | The child is a Member of the Children with a number that begins with C. The consent is on the tab          |
| `example-records-1` | Register someone and give only the year of birth, or an estimated age                                 | Accepted. The profile shows how much of the date is known                                                  |
| `example-records-1` | Type a phone as `0911 23 45 67`, and for another person as `+251911234567`                            | Both are shown in the same format                                                                          |
| `example-records-1` | File a Permanent Form with a "Date on the paper" three years ago, and choose that the proof is missing | Accepted and marked as not verified. The Member Number has the year of that date. See "Old dates to check" in 4.6 |
| `example-records-1` | File a Permanent Form with today's date and without the proof                                         | Refused: this year's Form needs the proof                                                                  |
| `example-records-1` | On a profile, tab "Family", "Add a family member": find a brother or sister by name                   | Both profiles show each other and the same guardian                                                        |

### 4.4 Preventing duplicates (stories 44–49)

**What it does**

- When a new Person resembles one on record, the page asks "Is this the same person?" before it saves. Names that sound the same count, such as "Haile" and "Hayle", and so do the birth year and the phone.
- The officer must answer "Same person" or "Not a duplicate". "Not a duplicate" is remembered for that pair.
- The page "Duplicates" lists people who may be the same, compares two records side by side, and joins them into one. The joined Person is found by either Member Number.
- Some joins need an HR Head, for example two ordinary records of one Regular Member. Nobody joins their own record.

**How to test**

| Sign in as          | Do this                                                                                          | This should happen                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `example-records-1` | Register someone with the name, birth year and phone of a Person on record, spelled a bit differently | "Is this the same person?" with the Person on record and the reasons. Nothing is saved yet |
| `example-records-1` | Choose "Same person"                                                                             | The record that is there opens. Nobody new is registered                                        |
| `example-records-1` | Do it again and choose "Not a duplicate". Then register the same details once more               | The first time a new Person is registered. The pair is not asked about again                    |
| `example-records-1` | "Duplicates": open a pair under "People who may be the same", or "Compare two other people"      | The two records side by side                                                                    |
| `example-records-1` | Choose which record goes on, read "What will be kept", and "Join the records for good"           | One Person remains. A search for the other Member Number finds them                             |
| `example-records-1` | On another pair choose "Not the same person"                                                     | The pair leaves the list                                                                        |

A join cannot be undone, so use people that you registered yourself.

### 4.5 Finding and maintaining people (stories 50–60)

**What it does**

- "Register of people" searches by name, Member Number, old paper ID or phone, and filters by Section, Category, Status, age, occupation, education and employment. A name is found with another spelling too.
- A Section Head sees only the people of their own Section. Learners are marked.
- Details are edited with a reason. "Change history" shows every past value. The tab "Membership" shows the timeline of Category, Status and Section.
- **Spiritual details** (confessor father, repentance) are seen only by HR Officers and HR Heads, and every view is logged.
- Contact details of children are hidden from roles that do not need them. A System Administrator sees only basic details.

**How to test**

| Sign in as                 | Do this                                                                          | This should happen                                                                    |
| -------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `example-hr-1`             | Search a name, then the Member Number, then the phone of the same Person         | Found each time                                                                       |
| `example-hr-1`             | Search a name with another spelling, such as "Hayle" for "Haile"                 | Found                                                                                 |
| `example-hr-1`             | Filter by a Section and a Status                                                 | Only people who fit, with the number of results                                       |
| `example-hr-1`             | Open a profile, change the phone, give a reason, "Save the changes"              | Saved. The tab "Change history" shows the old value, the new one, the user and the reason |
| `example-hr-1`             | Tab "Spiritual": enter a confessor father                                        | Saved. "Only HR Officers and HR Heads see these details, and every view is logged."   |
| `example-head-of-youth`    | "Register of people", and search for someone of the Adults                       | Only Youth are listed. The other Person is not found                                  |
| `example-records-1`        | Open the same profile as the HR Officer did                                      | No tab "Spiritual"                                                                    |
| your System Administrator  | Open a profile                                                                   | Only the tabs "Overview", "Membership" and "Change history". No contact, family or spiritual details |
| `example-auditor`          | "Audit log": filter by the Person from above                                     | The change and the views of the spiritual details, with user and time                 |

### 4.6 Decisions and follow-up lists (stories 61–72, 113)

**What it does**

- An HR Head records what the Council decided, on the tab "Membership" under "Record a decision", with the first day, the reason and the minute number. Only changes that are possible for that Person are offered.
- The decisions: a change of Status, a leave or a suspension with a last day (the Person is Active again by themselves afterwards), a Termination with a reason from the bylaw, a readmission (the Member Number and the history stay), a move to another Section, and Special Regular.
- A planned change that has not begun can be called off. A decision cannot be deleted; a wrong one is put right by another decision.
- Nobody records a decision about themselves.
- "Follow-up lists" show who needs attention. Each role sees its own lists:

  | List                           | For                               | Shows                                                         |
  | ------------------------------ | --------------------------------- | ------------------------------------------------------------- |
  | "Turned 18"                    | Records Officer                   | Former Children who still owe a Permanent Form                |
  | "Birth date to review"         | Records Officer                   | People whose birth date is not fully known and who may be 18  |
  | "Age does not fit the Category"| Records Officer, HR Officer       | For example a Child Member who is an adult                    |
  | "No guardian"                  | Records Officer, HR Officer       | Children without a guardian who can answer                    |
  | "Probation ending"             | HR Officer                        | Probations that end soon                                      |
  | "Section does not fit"         | HR Head                           | People whose age is outside the band of their Section         |
  | "Old dates to check"           | HR Head                           | Forms with a date of an earlier year, to compare with the paper |

**How to test**

| Sign in as        | Do this                                                                                       | This should happen                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `example-hr-head` | Open an Active Member, tab "Membership", "Record a decision": a leave from today for two weeks | "What will be recorded" shows it first. After "Record the decision" the Status is On Leave, with the last day |
| `example-hr-head` | Look at the choices for a Terminated Member                                                   | Only a readmission is offered                                                                   |
| `example-hr-head` | Record a Termination with a reason, then a readmission                                        | The Member Number is the same, and the timeline shows both                                      |
| `example-hr-head` | Record a move to another Section from a day next month, then "Call off a planned change"      | The move is listed as planned, then as "Called off before it began"                             |
| `example-hr-head` | Open the Person that this user is linked to, and try to record a decision                     | "This is your own record. Another HR Head records decisions about you."                         |
| `example-hr-head` | "Follow-up lists": "Section does not fit" and "Old dates to check"                            | The people from 4.2 and 4.3. A date that was compared with the paper can be confirmed there     |
| `example-hr-1`    | "Follow-up lists": "Probation ending"                                                         | Candidates whose Probation ends soon                                                            |
| `example-records-1` | "Follow-up lists": "Turned 18"                                                              | People who became Candidates on their 18th birthday                                             |
| `example-records-1` | Open a profile on which a decision was recorded                                             | The change is shown, but not its reason: reasons are for HR Officers and HR Heads               |

### 4.7 Importing people from Excel (stories 73–79)

**What it does**

- "Import people" offers a template: an Excel file with an explanation of each column in English and Amharic, and the allowed values.
- An HR Officer or a Records Officer uploads the filled-in file to have it **checked**. Nothing enters the register yet. Each row gets its errors, and possible duplicates in the register and in the file itself.
- A Records Officer chooses the rows and enters them into the register, all of them or none. Pressing twice adds nobody twice.
- Imported Members get a number of the year in which they really joined.
- Every imported Person can be traced to the file and the row.
- A row comes back with the reason if it no longer fits: it is about the officer themselves, two rows contradict each other, the guardian has died, or it needs a decision of the HR Head.
- An import cannot be undone.

**How to test**

| Sign in as          | Do this                                                                                               | This should happen                                                                            |
| ------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `example-records-1` | "Import people", "Download the template", and open it in Excel                                        | Sheets "People", "Explanations" and "Allowed values"                                          |
| —                   | Fill in five rows: two good adults, a child with a guardian, a row with a wrong date, and a copy of a Person who is in the register | —                                                             |
| `example-hr-1`      | "Check a file": upload it                                                                             | The checked file with its rows: the errors beside the wrong row, "May be …, who is in the register" beside the copy. The HR Officer has no button to enter rows |
| `example-records-1` | Open the file under "Checked files", answer the duplicate, choose the good rows, "Enter into the register" | The rows are "In the register", each with a link to the Person. The wrong row stays behind |
| `example-records-1` | Upload a file with a heading that is not in the template                                              | Refused, and the page names the column                                                        |
| `example-auditor`   | "Audit log": filter by one of the new people                                                          | "Person imported", with the file and the number of the row. The check of the file is logged too |

The rules for the officers who import are in [running-the-system.md](running-the-system.md), "Import people from Excel".

### 4.8 Member Cards (stories 80–85)

**What it does**

- Every Learner and Member can have a card, as a PDF to print. The card of a Learner says "Learner".
- The QR code is a random code without any personal data.
- When a Learner becomes a Member, the old card keeps working.
- A reprint has the same code. For a lost card the code is cancelled; the next print has a new code, and the old card is refused at the door.
- "Member Cards" prints the cards of many people at once, for example a whole Section.

**How to test**

| Sign in as          | Do this                                                                                   | This should happen                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `example-records-1` | Open a Person, tab "Card", "Print the card"                                               | A PDF among the downloads, with name, number or "Learner", Section and a QR code   |
| `example-records-1` | Read the QR code with the camera app of a phone                                           | A random code. No name and no number                                               |
| `example-records-1` | "Print the card" again                                                                    | The same QR code                                                                   |
| `example-records-1` | "The card is lost", "Cancel the code", then "Print the card"                              | "The code no longer works." The new card has another QR code                       |
| `example-records-1` | "Member Cards": choose a Section, choose the people, "Print cards"                        | One PDF with ten cards on an A4 page and lines to cut along. For many people there are several files |

Keep two printed cards, and the cancelled one, for 4.9. Print at actual size (100%), not "fit to page".

### 4.9 Attendance (stories 86–99, 114)

**What it does**

- A **Program** is open to everyone, or for chosen Sections. Only a Program for Sections has a **Roster**: the Learners and Members of those Sections on the day, without Terminated, Special Regular and Honorary Members.
- A **Session** is one date of a Program. Sessions are set up one by one or as a weekly series. The time is the 24-hour clock of Addis Ababa.
- A Session can be opened from 3 hours before its start until 12 hours after it. Then the operator scans cards with a phone, or checks someone in by name with a reason.
- Each scan answers with a colour, a sign, words and a sound of its own: Present, Late, "Already recorded at" with the first time, or "Not checked in" with the reason. The name is shown, so that a borrowed card is noticed.
- Whoever comes after the grace period (15 minutes) is Late.
- Closing a Session records everyone on the Roster who did not come as Absent, or as Excused if they are On Leave that day.
- An HR Officer corrects a closed Session with a reason, and never their own attendance.
- A Session **locks** after 7 days, counted from the day of the Session, however late it was closed. The number is fixed when the Session closes, so a change of the setting never unlocks a Session. Once the month is stored for the Auditors, nothing in it changes any more.
- If a Session was not opened in time, or was left open, an HR Officer enters the attendance later from a paper list, with a reason, until the day on which it would lock.
- A Section Head runs the Sessions of their own Section.

**How to test**

The scanner needs a camera. On a computer with a camera, `https://localhost` should be enough: hold the printed card to it. Nobody has tried that yet with a real camera; the automated tests use a made-up one. For a real phone, follow [scanner-trial.md](scanner-trial.md), which also has a table with every scan result.

| Sign in as        | Do this                                                                                              | This should happen                                                                                     |
| ----------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `example-hr-1`    | "Programs", "Create a Program": a name, one Section (use the Section of your two cards)              | The Program is listed                                                                                  |
| `example-hr-1`    | "Sessions", "Set up Sessions": that Program, today, a time 20 minutes ago in Addis Ababa, a place    | The Session is listed. With "Every week" and a last day, a whole series is set up                      |
| `example-door-1`  | "Sessions", open it, "Open the Session", "Scan cards", "Start scanning", and allow the camera        | The camera picture, and "Show a card."                                                                 |
| `example-door-1`  | Hold up the first card                                                                               | "Late", because the Session began 20 minutes ago, with the name and a sound                            |
| `example-door-1`  | Hold up the same card again                                                                          | Amber, "Already recorded at" with the first time. The count stays                                      |
| `example-door-1`  | Hold up the cancelled card from 4.8                                                                  | Red, "Not checked in", with the reason                                                                 |
| `example-door-1`  | "Check in by name": find the second Person, give a reason                                            | Checked in. The Session shows the count of Present and Late                                            |
| `example-door-1`  | "Close the Session", "Close it"                                                                      | "Closed on …". The list "Did not come" has everyone else on the Roster, Absent or Excused              |
| `example-hr-1`    | On the closed Session, "Corrections": "Correct" someone from Absent to Present, with a reason        | Saved. The correction is listed with the user and the reason                                           |
| `example-hr-1`    | "Add someone who came"                                                                               | The Person is added as Present or Late                                                                 |
| `example-hr-1`    | Open a Session of more than 7 days ago                                                               | "It could be corrected until … and is now locked." No button to correct                                |
| your System Administrator | "Settings": raise the days after which a Session locks to 30, and look at that Session again | Still locked. The page says that a new number applies only to Sessions closed from then on. Set it back |
| `example-head-of-youth` | "Sessions"                                                                                     | The Sessions of the Programs for the Youth, with the same buttons as an operator. No Sessions of other Sections |
| `example-hr-1`    | Open a Session of the last days that says "Not opened", "Enter the attendance later", give a reason, "Begin", enter two people, close it | The Session shows "Entered later by …". Everyone else on the Roster is Absent or Excused |

For the last row you need a Session whose time to open has passed. In the made-up school, wait until a planned Sunday is over, or set up a Session today for 00:10 and try after 12:10 in Addis Ababa.

To see a Member who is Excused: record a leave for someone on the Roster (4.6) before you close the Session.

### 4.10 Reports and the audit log (stories 100–108)

**What it does**

- "Reports", "Members and Learners": a summary with counts by Category, Status, Section and gender, and a list of the people who match any filter.
- "Reports", "Attendance": a summary, the people with their attendance rate, and the Sessions, for a period. The page explains how the rate is calculated. The tab "Attendance" of a profile shows one Person.
- A Section Head gets the same for their own Section only.
- "Totals of the school" and "Attendance of the school" give counts **without names**. An Auditor sees only these. A month of attendance appears there once it is over and all its Sessions are Locked, and never changes afterwards.
- Every report can be saved as a file in Excel, PDF or CSV. Every file is logged. With personal details, a view of each child in it is logged too.
- "Audit log": every change, every view of sensitive details and every file, with the user and the time. It is searched by user, Person, record and date. Nobody can change or delete an entry, not even the application itself.

**How to test**

| Sign in as              | Do this                                                                                   | This should happen                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `example-hr-head`       | "Reports", "Members and Learners", "Summary"                                              | Counts by Category, Status, Section and gender that add up to the same total                  |
| `example-hr-1`          | "List" with a filter, such as Youth who are Candidates                                    | The people who fit. Compare the number with the search in 4.5                                 |
| `example-hr-1`          | "Save as a file": the list as Excel, then as PDF, then as CSV                             | "The file is among your downloads." Each opens with the same rows                             |
| `example-hr-1`          | "Reports", "Attendance": the last 12 weeks, order the people by rate                      | The people who come least are on top. Open one: the tab "Attendance" lists each Session       |
| `example-head-of-youth` | "Reports", "Attendance"                                                                   | Only the Youth                                                                                |
| `example-auditor`       | "Reports"                                                                                 | Only "Totals of the school" and "Attendance of the school". No names anywhere                 |
| `example-auditor`       | "Audit log": filter by `example-hr-1` and today                                           | The files that were saved, the views and the changes. An entry opens with its details         |
| `example-auditor`       | Type the address `https://localhost/members`                                              | "No access"                                                                                   |

### 4.11 Language and calendar (stories 109–110)

**What it does**

- Every user chooses English or Amharic, and the Ethiopian or the Gregorian calendar, with the two switches in the bar at the top (on a phone: in the menu). The language can also be chosen on the page for signing in. The choice stays with the user.
- Dates are entered and shown in the chosen calendar. Names of people stay in English letters.

**How to test**

| Sign in as     | Do this                                                              | This should happen                                                          |
| -------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| any user       | In the bar at the top, switch "Language" to Amharic                  | Menus, pages, errors and dates are in Amharic at once, and after signing in again |
| any user       | Switch "Calendar" to Gregorian, then open a profile and a Session    | The same days in the other calendar                                         |
| `example-records-1` | Register someone with a birth date in the Ethiopian calendar, then switch to Gregorian | The birth date is the same day, shown as a Gregorian date     |

All of the Amharic is a draft until a fluent speaker has read it. The list for that reader is [amharic-review.xlsx](amharic-review.xlsx).

### 4.12 What the school added on 24 December 2026 (stories 111–116)

**What it does**

- **Corrections of a Membership** (111). An HR Head puts right what was copied wrongly from the papers: the old paper ID, the day of joining, since when someone is Regular, what a Form says, or a Category that was recorded by mistake. A reason is required, the old value stays in the history, the Member Number never changes, and nobody corrects their own record. If the completed years as a Regular Member change, the page says so before it saves.
- **Old Forms** (112, 113). See 4.3 and the list "Old dates to check" in 4.6.
- **Attendance entered later** (114). See 4.9.
- **Learners who leave** (115, 116). An HR Officer records that a Learner has left the school or has died, and later that they are back or that it was a mistake. Such a "Former Learner" is on no Roster and is never Absent.

**How to test**

| Sign in as        | Do this                                                                                                   | This should happen                                                                                  |
| ----------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `example-hr-head` | A Regular Member, tab "Membership", "Correct the Membership": "The day of joining, or since when Regular", two years earlier, with a reason | The page shows the completed years now and after the correction, and asks again. "The Membership is corrected." |
| `example-hr-head` | Look at the Member Number, and at "Corrections" on the same tab                                           | The number is unchanged. The correction is listed with the old value and the reason                 |
| `example-hr-head` | "Correct the Membership": "The old paper ID", with an ID that another Person has                          | "Somebody else has this ID", unless you confirm that the school gave it twice                       |
| `example-hr-1`    | A Learner, tab "Membership", "Record that this Learner leaves or comes back": left the school             | The Person is a "Former Learner"                                                                    |
| `example-hr-1`    | Set up and close a Session for that Section (4.9)                                                         | The Former Learner is not among those who did not come                                              |
| `example-hr-1`    | Record on the same form that the Learner is back                                                          | A Learner again, with the same record and history                                                   |

### 4.13 Backup, restore and lost access

**What it does**

- `docker compose run --rm back-up` writes everything into one file in the folder `backups`.
- `docker compose run --rm restore <file>` puts the system back to that moment, and keeps what was there before under another name.
- `docker compose run --rm restore-access <name>` gives a System Administrator a new password when nobody can sign in. The audit log shows it.

**How to test**

1. `mkdir -p backups`, then `docker compose run --rm back-up`. It answers `Backed up to wbssms-…`.
2. Register one more Person.
3. `docker compose stop api`, then `docker compose run --rm restore` with the name of the file. It answers `Restored`.
4. `docker compose up --detach --wait`, sign in, and search for that Person: they are gone, and everything else is there.

The steps for the real system, also on a new computer, are in [running-the-system.md](running-the-system.md).

## 5. What the system does by itself

Each night after midnight in Addis Ababa, and when it starts after it was off, the system does what is due:

- A Child who turns 18 becomes a Candidate and stays Active.
- A leave or a suspension that has ended makes the Person Active again, and a planned change begins on its day.
- A role with a last day stops.
- A Session locks after its last day to correct.
- A month of attendance is stored for the Auditors, once it is over and nothing in it can change.

Always, without anybody doing anything:

- Every change, view of sensitive details and file is written to the audit log, which cannot be changed.
- Passwords, card codes, the secrets of authenticator apps and the spiritual details are stored so that a copy of the database does not reveal them. That needs an `ENCRYPTION_KEY` of your own.
- The system is reached over HTTPS only. Browsers are told to load scripts only from the system itself.
- A scan is answered within a second, also while large reports are made.

To see the nightly work in a trial, leave the system on over midnight, or stop and start it the next day: `docker compose stop`, then `docker compose up --detach --wait`.

## 6. The automated checks

Developers run these in the folder of the project, after `npm ci`. Each starts its own database in Docker and removes it. GitHub runs all of them for every change.

| Command                    | Checks                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run lint`             | The rules for the code and its format                                                               |
| `npm run typecheck`        | TypeScript in every package                                                                         |
| `npm run check:boundaries` | That each module uses only what another module offers                                               |
| `npm run test:web`         | Calendar, contracts, translations and checks of the repository                                      |
| `npm run test:api`         | Every rule of the spec through the API, against a real PostgreSQL. About 1,800 tests                |
| `npm run test:speed`       | That scans, searches, reports and imports are fast enough with 5,000 people                         |
| `npm run test:browser`     | The pages in Chromium on a computer and a phone, and in Firefox. About 470 tests                    |
| `npm run check:compose`    | That the whole system starts from nothing over HTTPS, with its security headers                     |
| `npm run check:restore`    | That a backup of a filled system is restored exactly                                                |

One file only: `npm run test:api -- sign-in`. One browser only: `npm run test:browser -- --project=firefox`.

The browser tests play no sound in Firefox, because its project is muted in `playwright.config.ts`.

## 7. What nobody has tried yet

The automated checks cannot replace these. Do them before real data is entered:

- The scanner with a **real Android phone** and printed cards: [scanner-trial.md](scanner-trial.md).
- Cards from a **real printer**, at actual size.
- A **screen reader**, and **Microsoft Edge**.
- The saved files in real **Excel**, LibreOffice and Google Sheets.
- The nightly backup with `crontab`, and a **restore on a second computer**.
- A fluent speaker reads all of the **Amharic**.

The full list is "Before real data is entered" at the end of [running-the-system.md](running-the-system.md).
