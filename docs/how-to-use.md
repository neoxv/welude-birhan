# How to use the system

[አማርኛ](how-to-use.am.md)

This is a short guide for the staff of the Sunday School: how to sign in, and how to do the most common tasks. Names of pages and buttons are written as the English interface shows them, in "quotes".

For more, see the [walkthrough](walkthrough.md), which shows every feature, and the [glossary](../GLOSSARY.md), which explains words such as Learner, Member and Session.

## Contents

- [Open the system](#open-the-system)
- [Sign in](#sign-in)
- [Find your way](#find-your-way)
- [Find a person](#find-a-person)
- [Register a person](#register-a-person)
- [Change the details of a person](#change-the-details-of-a-person)
- [Print cards](#print-cards)
- [Take attendance](#take-attendance)
- [Look up the numbers](#look-up-the-numbers)
- [Record a decision](#record-a-decision)
- [Add someone who can sign in](#add-someone-who-can-sign-in)
- [If something does not work](#if-something-does-not-work)

## Open the system

**If the school runs the system already**, ask your System Administrator for its address. Open it in Chrome, Edge or Firefox, on a computer or a phone.

**To try it on your own computer**, install and start [Docker Desktop](https://www.docker.com/products/docker-desktop/). Then open the program Terminal in the folder of the project and type these commands, one after the other:

```
docker compose up --detach --wait
```

```
docker compose run --rm fill almaz 500
```

The first one starts the system and takes several minutes the first time. The second one fills it with 500 made-up people. It asks for a password of at least 12 characters, and nothing appears while you type it.

Then open `https://localhost`. The browser warns you, because the certificate was made on your own computer. For a trial, choose "Advanced" and go on.

> **Use only made-up people in a trial.** It is not protected well enough for real ones. The real system is set up as in [running-the-system.md](running-the-system.md).

## Sign in

1. Enter your "Username" and "Password". Tick "Show what I type" if you want to check the password, and nobody is looking.
2. Choose "Sign in".

In the school, a System Administrator gives you both. In a trial, **every user has the password that you typed** while filling it:

| Username            | Role                 | Good for trying                        |
| ------------------- | -------------------- | -------------------------------------- |
| `almaz`             | System Administrator | Users and settings                     |
| `example-records-1` | Records Officer      | Registering people, printing cards     |
| `example-hr-1`      | HR Officer           | Details of people, Sessions, reports   |
| `example-hr-head`   | HR Head              | Decisions about Members                |
| `example-door-1`    | Attendance Operator  | Taking attendance                      |
| `example-auditor`   | Auditor              | Totals without names, and the audit log |

A System Administrator also needs an authenticator app on a phone, such as Google Authenticator. The page explains how to set it up. Keep the recovery codes that it shows: they are the way in if the phone is lost.

To change your password, choose your username at the top (on a phone, choose "Menu" first), and look under "Change your password". When you have finished, choose "Sign out". If you do nothing for 30 minutes, the system signs you out by itself.

## Find your way

- **The home page** asks "What would you like to do?" and offers what you are most likely to need.
- **The menu** is on the left. On a phone, choose "Menu" at the top.
- **You see only what your role allows.** If a page or a button in this guide is missing, your role does not have it.
- **Language and calendar**: at the top, choose English or Amharic, and the Ethiopian or the Gregorian calendar. On a phone they are in the menu. The system remembers your choice.

## Find a person

_Records Officer, HR Officer, HR Head, Section Head, System Administrator_

1. Open "Register of people".
2. Enter a part of the name, a Member Number, an old paper ID or a phone number, and choose "Search". Another spelling of a name is found too.
3. To narrow the list, open "Filters", choose for example a Section, and choose "Show these people".
4. Choose a name to open the profile. Its tabs, such as "Family" and "Attendance", hold the rest.

A Section Head sees only the people of their own Section.

## Register a person

_Records Officer, HR Officer_

1. Open "Register of people" and choose "Register a person".
2. Enter the details. Names are written in English letters. If only the year of birth or an estimated age is known, that is enough.
3. Under "Form", choose the Form that the person hands in. Without one, choose "None: register as a Learner".
4. One phone number is needed, of the person or of the guardian. Anyone under 18 needs a guardian, new or already on record.
5. Choose the button at the end of the page.

If the page asks "Is this the same person?", somebody similar is on record. Compare them, and choose "Same person" or "Not a duplicate". This keeps people from being registered twice.

A Learner who hands in a Form later is not registered again. Open their profile, and on the tab "Membership" use "File a Form".

To bring in many people from Excel, open "Import people". It offers a template to fill in, and checks the file before anything is added.

## Change the details of a person

_Records Officer, HR Officer_

1. Open the profile, and the tab with the details.
2. Choose "Edit".
3. Change them. If the page asks for a reason, say why. Then choose "Save the changes".

The old details are not lost: the tab "Change history" shows them.

## Print cards

_Records Officer, HR Officer_

- **One card:** open the profile, the tab "Card", and choose "Print the card".
- **Many cards:** open "Member Cards", choose a Section and the people, and choose "Print cards".

The cards are a PDF file among your downloads. Print it at actual size (100%), not "fit to page". Delete the file afterwards, because whoever has it can copy the cards.

If a card is lost, choose "The card is lost" on the tab "Card", and then "Cancel the code". The old card no longer works. Then print a new one.

## Take attendance

### Before the day: set up the Session

_HR Officer, Attendance Operator, Section Head_

1. Open "Sessions" and choose "Set up Sessions".
2. Choose the Program, the day, the time and the place. The time is the 24-hour clock: 3 o'clock in the morning on the Ethiopian clock is 09:00.
3. Choose "Once" or "Every week", and then "Set up".

A new kind of gathering is created first, by an HR Officer under "Programs".

### On the day

_Attendance Operator, HR Officer, Section Head_

1. Open "Sessions", and choose the Session of today.
2. Choose "Open the Session". This is possible from 3 hours before it starts until 12 hours after.
3. Choose "Scan cards" and "Start scanning", and allow the camera. Hold each card flat in front of it.
4. Look at the name and the answer:

   | The page says         | It means                                                      |
   | --------------------- | ------------------------------------------------------------- |
   | "Present" or "Late"   | The person is recorded                                        |
   | "Already recorded at" | The card was scanned before. It is not counted twice          |
   | "Not checked in"      | The person is **not** recorded. The page says why             |

5. For someone without a card, choose "Check in by name", find the person, and say why.
6. At the end choose "Close the Session", and then "Close it". Whoever was expected and did not come is now "Absent", or "Excused" if they are on leave.

**A closed Session cannot be opened again**, so close it only when everyone has been recorded.

The scanner works only at an address that begins with `https`, and needs a connection. To try it with a real phone, follow [scanner-trial.md](scanner-trial.md).

### If something was wrong

_HR Officer_

Open the closed Session. Choose "Correct" beside a name, or "Add someone who came", and say why. This is possible for 7 days after the day of the Session. Then it is locked.

If attendance was taken on paper, open the Session within those days and use "Enter the attendance later".

## Look up the numbers

_Records Officer, HR Officer, HR Head, Section Head, Auditor. An Auditor sees only totals without names_

1. Open "Reports" and choose a report, such as "Members and Learners" or "Attendance".
2. Choose the people or the period.
3. To keep the result, look for "Save as a file", and choose Excel, PDF or CSV.

Such a file can hold personal details. Keep it safe, and delete it when you no longer need it.

## Record a decision

_HR Head_

1. Open the profile of the Member, and the tab "Membership".
2. Under "Record a decision", choose what was decided, such as a leave or a move to another Section. Enter the first day and the reason, and choose "Continue".
3. Read "What will be recorded", and choose "Record the decision".

A decision cannot be deleted. A wrong one is put right by another decision. Nobody can record a decision about themselves.

## Add someone who can sign in

_System Administrator_

1. Open "Users" and choose "Add a user".
2. Enter a username and a first password of at least 12 characters, and choose "Add the user".
3. On the page of the user, under "Grant a role", choose a role and "Grant the role". Without a role the user can sign in but not open anything.
4. Tell them the password in person, and ask them to change it.

If somebody leaves, open their page and choose "Deactivate".

## If something does not work

The numbers here, such as 5 attempts and 30 minutes, are those the system starts with. A System Administrator can change them under "Settings".

| What happens                                 | What to do                                                                                                                                                    |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The username or password is refused          | Check for a space before or after it, and for capital letters. After 5 failed attempts the account is locked, even for the right password                       |
| The account is locked                        | A System Administrator opens "Users", the user, and chooses "Unlock"                                                                                          |
| You forgot your password                     | A System Administrator opens "Users", the user, and uses "Reset the password"                                                                                 |
| You lost the phone with the authenticator app | Use one of your recovery codes. Without them, ask another System Administrator                                                                               |
| "No access"                                  | Your role does not open this page. Ask a System Administrator if you need it                                                                                  |
| You have to sign in again                    | You did nothing for 30 minutes, or your roles were changed                                                                                                    |
| The camera does not start                    | Allow the camera for this page in the settings of the browser, and close other programs that use it. Meanwhile, use "Check in by name"                         |
| A trial says that a port is already allocated | See "Initial setup" in the [walkthrough](walkthrough.md#2-initial-setup)                                                                                     |
